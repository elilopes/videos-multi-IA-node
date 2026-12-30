import { spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';

const workers = new Map();

function terminateChild(child, graceMs = 3000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise(resolve => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(forceTimer);
      resolve();
    };
    child.once('close', finish);
    child.once('error', finish);
    try { child.stdin.end(); } catch {}
    const forceTimer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        if (process.platform === 'win32' && child.pid) {
          try {
            const killer = spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true, stdio: 'ignore' });
            killer.unref?.();
          } catch {}
        }
        try { child.kill('SIGKILL'); } catch {}
      }
    }, graceMs);
    forceTimer.unref?.();
    if (child.exitCode !== null || child.signalCode !== null) finish();
  });
}

function createWorker(key, executable, workerPath, env) {
  const resolvedWorker = path.resolve(workerPath);
  const child = spawn(executable, [resolvedWorker], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } });
  const lines = createInterface({ input: child.stdout });
  const pending = [];
  let stderr = '';
  let closed = false;
  child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-8000); });
  lines.on('line', line => {
    const current = pending.shift();
    if (!current) return;
    clearTimeout(current.timer);
    current.signal?.removeEventListener('abort', current.abort);
    try {
      const result = JSON.parse(line);
      if (!result.ok) current.reject(Object.assign(new Error(result.error || 'Falha no worker Diffusers.'), { status: 422, details: result }));
      else current.resolve(result.data);
    } catch {
      current.reject(Object.assign(new Error('Resposta inválida do worker Diffusers: ' + line.slice(0, 1000)), { status: 502 }));
    }
  });
  const failAll = error => {
    if (closed) return;
    closed = true;
    lines.close();
    if (workers.get(key)?.child === child) workers.delete(key);
    while (pending.length) {
      const item = pending.shift();
      clearTimeout(item.timer);
      item.signal?.removeEventListener('abort', item.abort);
      item.reject(error);
    }
  };
  child.on('error', error => failAll(error));
  child.on('close', (code, signal) => failAll(Object.assign(new Error('Worker Diffusers encerrou (' + (code ?? signal) + '): ' + stderr.slice(-2000)), { status: 503, code: 'WORKER_EXITED', exitCode: code, signal })));
  return {
    key,
    pid: child.pid || null,
    child,
    pending,
    startedAt: new Date().toISOString(),
    request(payload, timeout, signal) {
      return new Promise((resolve, reject) => {
        if (closed || child.exitCode !== null || child.signalCode !== null) {
          return reject(Object.assign(new Error('Worker Diffusers já foi encerrado.'), { status: 503, code: 'WORKER_EXITED' }));
        }
        const item = { resolve, reject, signal, timer: null, abort: null };
        item.abort = () => {
          const index = pending.indexOf(item);
          if (index >= 0) pending.splice(index, 1);
          clearTimeout(item.timer);
          reject(Object.assign(new Error('Execução Diffusers cancelada.'), { status: 499, code: 'WORKFLOW_CANCELLED' }));
          terminateChild(child);
        };
        if (signal?.aborted) return item.abort();
        signal?.addEventListener('abort', item.abort, { once: true });
        item.timer = setTimeout(() => {
          const index = pending.indexOf(item);
          if (index >= 0) pending.splice(index, 1);
          signal?.removeEventListener('abort', item.abort);
          reject(Object.assign(new Error('Tempo limite do worker Diffusers.'), { status: 504, code: 'WORKER_TIMEOUT' }));
          terminateChild(child);
        }, timeout);
        pending.push(item);
        try {
          child.stdin.write(JSON.stringify(payload) + '\n', error => {
            if (!error) return;
            const index = pending.indexOf(item);
            if (index >= 0) pending.splice(index, 1);
            clearTimeout(item.timer);
            signal?.removeEventListener('abort', item.abort);
            reject(error);
          });
        } catch (error) {
          const index = pending.indexOf(item);
          if (index >= 0) pending.splice(index, 1);
          clearTimeout(item.timer);
          signal?.removeEventListener('abort', item.abort);
          reject(error);
        }
      });
    },
    async close() {
      failAll(Object.assign(new Error('Worker Diffusers encerrado pelo runtime.'), { status: 503, code: 'WORKER_CLOSED' }));
      await terminateChild(child);
    }
  };
}

export function invokePersistentPythonWorker({ executable, workerPath, env = {}, payload, timeout = 3600000, signal }) {
  const key = [executable, workerPath].join('::');
  let worker = workers.get(key);
  if (!worker || worker.child.exitCode !== null || worker.child.signalCode !== null) {
    worker = createWorker(key, executable, workerPath, env);
    workers.set(key, worker);
  }
  return worker.request(payload, timeout, signal);
}

export function getActivePythonWorkers() {
  return [...workers.values()].map(worker => ({
    key: worker.key,
    pid: worker.pid,
    pendingRequests: worker.pending.length,
    startedAt: worker.startedAt,
    alive: worker.child.exitCode === null && worker.child.signalCode === null,
  }));
}

export async function closePersistentPythonWorkers() {
  const active = [...workers.values()];
  workers.clear();
  await Promise.allSettled(active.map(worker => worker.close()));
}

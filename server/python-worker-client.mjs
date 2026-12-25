import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const workers = new Map();

function createWorker(key, executable, workerPath, env) {
  const child = spawn(executable, [workerPath], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } });
  const lines = createInterface({ input: child.stdout });
  const pending = [];
  let stderr = '';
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
    } catch (error) {
      current.reject(Object.assign(new Error('Resposta inválida do worker Diffusers: ' + line.slice(0, 1000)), { status: 502 }));
    }
  });
  const failAll = error => {
    workers.delete(key);
    while (pending.length) {
      const item = pending.shift();
      clearTimeout(item.timer);
      item.signal?.removeEventListener('abort', item.abort);
      item.reject(error);
    }
  };
  child.on('error', error => failAll(error));
  child.on('close', code => failAll(Object.assign(new Error('Worker Diffusers encerrou (' + code + '): ' + stderr.slice(-2000)), { status: 503 })));
  return { child, pending, request(payload, timeout, signal) {
    return new Promise((resolve, reject) => {
      const item = { resolve, reject, signal, timer: null, abort: null };
      item.abort = () => {
        const index = pending.indexOf(item);
        if (index >= 0) pending.splice(index, 1);
        clearTimeout(item.timer);
        reject(Object.assign(new Error('Execução Diffusers cancelada.'), { status: 499, code: 'WORKFLOW_CANCELLED' }));\n        child.kill('SIGTERM');
      };
      if (signal?.aborted) return item.abort();
      signal?.addEventListener('abort', item.abort, { once: true });
      item.timer = setTimeout(() => {
        const index = pending.indexOf(item);
        if (index >= 0) pending.splice(index, 1);
        signal?.removeEventListener('abort', item.abort);
        reject(Object.assign(new Error('Tempo limite do worker Diffusers.'), { status: 504 }));
        child.kill('SIGTERM');
      }, timeout);
      pending.push(item);
      child.stdin.write(JSON.stringify(payload) + '\\n', error => {
        if (!error) return;
        const index = pending.indexOf(item);
        if (index >= 0) pending.splice(index, 1);
        clearTimeout(item.timer);
        signal?.removeEventListener('abort', item.abort);
        reject(error);
      });
    });
  }, close() { child.kill('SIGTERM'); } };
}

export function invokePersistentPythonWorker({ executable, workerPath, env = {}, payload, timeout = 3600000, signal }) {
  const key = [executable, workerPath].join('::');
  let worker = workers.get(key);
  if (!worker || worker.child.exitCode !== null) {
    worker = createWorker(key, executable, workerPath, env);
    workers.set(key, worker);
  }
  return worker.request(payload, timeout, signal);
}

export function closePersistentPythonWorkers() {
  for (const worker of workers.values()) worker.close();
  workers.clear();
}

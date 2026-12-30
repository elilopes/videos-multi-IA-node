import { promises as fs } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_ROOT = path.resolve(process.env.MULTIAI_VIDEO_RESTORATION_PATH || path.join(ROOT, 'data', 'video-restoration'));
const COMPONENTS = new Set(['sam2', 'propainter', 'e2fgvi']);
const pythonPath = env => path.join(env, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');

function runProcess(command, args, { cwd, input, signal, timeout = 24 * 60 * 60 * 1000, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(Object.assign(new Error('Restauração cancelada.'), { code: 'WORKFLOW_CANCELLED', status: 499 }));
    const child = spawn(command, args, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', settled = false;
    const finish = (error, value) => { if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); error ? reject(error) : resolve(value); };
    const abort = () => { child.kill('SIGTERM'); const timerKill = setTimeout(() => child.kill('SIGKILL'), 5000); timerKill.unref?.(); finish(Object.assign(new Error('Restauração cancelada.'), { code: 'WORKFLOW_CANCELLED', status: 499 })); };
    const timer = setTimeout(() => { child.kill('SIGTERM'); finish(Object.assign(new Error('Tempo limite excedido na inferência de restauração.'), { code: 'RESTORATION_TIMEOUT', status: 504 })); }, timeout);
    timer.unref?.();
    signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', chunk => { stdout += chunk.toString(); if (stdout.length > 2_000_000) stdout = stdout.slice(-2_000_000); });
    child.stderr.on('data', chunk => { stderr += chunk.toString(); if (stderr.length > 2_000_000) stderr = stderr.slice(-2_000_000); });
    child.on('error', error => finish(error));
    child.on('close', code => {
      if (code !== 0) return finish(Object.assign(new Error((stderr || stdout || 'Worker de restauração falhou.').slice(-8000)), { code: 'RESTORATION_WORKER_FAILED', status: 500, exitCode: code }));
      const lines = stdout.trim().split(/\r?\n/);
      let result;
      try { result = JSON.parse(lines.at(-1) || '{}'); } catch { return finish(Object.assign(new Error('Worker de restauração retornou resposta inválida: ' + stderr.slice(-1000)), { code: 'RESTORATION_PROTOCOL_ERROR', status: 502 })); }
      if (!result.ok) return finish(Object.assign(new Error(result.error || 'Inferência de restauração falhou.'), { code: 'RESTORATION_INFERENCE_FAILED', status: 500 }));
      finish(null, result.data);
    });
    child.stdin.end(JSON.stringify(input) + '\n');
  });
}

export function createVideoRestorationRuntime({ root = DEFAULT_ROOT, projectRoot = ROOT } = {}) {
  const base = path.resolve(root);
  const worker = path.resolve(projectRoot, 'server', 'python', 'video_restoration_worker.py');
  async function invoke(component, payload = {}, { signal, timeout } = {}) {
    if (!COMPONENTS.has(component)) throw Object.assign(new Error('Componente de restauração desconhecido.'), { status: 400 });
    const source = path.join(base, 'sources', component);
    const env = path.join(base, 'venvs', component);
    const executable = pythonPath(env);
    const [sourceReady, pythonReady, workerReady] = await Promise.all([
      fs.access(path.join(source, '.git')).then(() => true).catch(() => false),
      fs.access(executable).then(() => true).catch(() => false),
      fs.access(worker).then(() => true).catch(() => false)
    ]);
    if (!sourceReady || !pythonReady || !workerReady) {
      throw Object.assign(new Error('Runtime ' + component + ' não está instalado. Prepare o código e as dependências no Gerenciador de Restauração.'), { status: 503, code: 'RESTORATION_RUNTIME_NOT_READY', details: { sourceReady, pythonReady, workerReady } });
    }
    return runProcess(executable, [worker], {
      cwd: source, signal, timeout,
      input: { component, payload: { ...payload, root: base } }
    });
  }
  return { invoke, root: base, catalog: () => [...COMPONENTS] };
}

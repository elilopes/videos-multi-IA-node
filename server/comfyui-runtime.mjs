import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OFFICIAL_REPO = 'https://github.com/Comfy-Org/ComfyUI';
const OFFICIAL_ARCHIVE = OFFICIAL_REPO + '/archive/refs/heads/master.zip';
const PYTHON_VERSION = '3.13.17';
const DEFAULT_ROOT = path.resolve(process.env.MULTIAI_COMFYUI_PATH || path.join(os.homedir(), 'MultiAI', 'ComfyUI'));
const API_URL = process.env.MULTIAI_COMFYUI_INTERNAL_URL || 'http://127.0.0.1:8189';
const state = { phase: 'idle', progress: 0, message: 'Aguardando verificação.', logs: [], error: null, root: null, pid: null, accelerator: null };
let child = null;
let installProcess = null;
let installPromise = null;
let cancelRequested = false;
let installAbortController = null;

function log(message) {
  const line = new Date().toISOString() + ' ' + String(message).slice(0, 2000);
  state.logs.push(line);
  if (state.logs.length > 300) state.logs.splice(0, state.logs.length - 300);
  process.stdout.write('[ComfyUI] ' + line + '\n');
}
function candidates() {
  // Only app-managed locations belong to the primary runtime. Existing user
  // installations are deliberately not adopted or modified as a side effect.
  return [...new Set([
    process.env.MULTIAI_COMFYUI_INTERNAL_PATH,
    DEFAULT_ROOT,
    path.join(ROOT, 'ComfyUI')
  ].filter(Boolean))];
}
async function validRoot(root) {
  try {
    const real = await fs.realpath(root);
    const stat = await fs.stat(path.join(real, 'main.py'));
    return stat.isFile() ? real : null;
  } catch { return null; }
}
async function findPython(root) {
  const names = process.platform === 'win32'
    ? ['venv/Scripts/python.exe', '.multiai-runtime/python/python.exe']
    : ['venv/bin/python', '.multiai-runtime/python/bin/python3'];
  for (const name of names) {
    const candidate = path.join(root, ...name.split('/'));
    try { if ((await fs.stat(candidate)).isFile()) return candidate; } catch {}
  }
  return null;
}
async function detect() {
  for (const candidate of candidates()) {
    const root = await validRoot(candidate);
    if (!root) continue;
    const python = await findPython(root);
    state.root = root;
    if (!python) return { installed: false, sourcePresent: true, runtimeProvisioned: false, root, python: null, apiUrl: API_URL, phase: state.phase, setupRequired: 'python' };
    return { installed: true, sourcePresent: true, runtimeProvisioned: true, root, python, apiUrl: API_URL, phase: state.phase };
  }
  return { installed: false, root: null, suggestedRoot: DEFAULT_ROOT, apiUrl: API_URL, phase: state.phase };
}
function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    if (cancelRequested) { reject(new Error('Instalação cancelada pelo usuário.')); return; }
    const proc = spawn(command, args, { cwd: options.cwd || ROOT, windowsHide: true, shell: false, env: { ...process.env, PYTHONUTF8: '1', ...(options.env || {}) } });
    if (options.track) installProcess = proc;
    proc.stdout.on('data', data => { const text = data.toString().trim(); if (text) log(text); });
    proc.stderr.on('data', data => { const text = data.toString().trim(); if (text) log(text); });
    proc.once('error', reject);
    proc.once('close', code => {
      if (options.track && installProcess === proc) installProcess = null;
      if (code === 0) resolve();
      else reject(new Error(command + ' terminou com código ' + code));
    });
  });
}
async function choosePython() {
  if (process.platform === 'win32') {
    try { await run('py', ['-3', '--version']); return { command: 'py', prefix: ['-3'] }; } catch {}
    try { await run('python', ['--version']); return { command: 'python', prefix: [] }; } catch {}
    throw new Error('Python 3 não encontrado. Instale Python 3.10–3.12 e habilite o launcher py.exe; depois tente novamente.');
  }
  try { await run('python3', ['--version']); return { command: 'python3', prefix: [] }; }
  catch { throw new Error('Python 3 não encontrado. Instale Python 3.10–3.12.'); }
}
async function downloadSource(root) {
  try {
    await run('git', ['--version']);
    await run('git', ['clone', '--depth', '1', OFFICIAL_REPO, root], { cwd: path.dirname(root), track: true });
    return;
  } catch (error) {
    if (await validRoot(root)) return;
    await fs.rm(root, { recursive: true, force: true });
    log('Git indisponível ou clone falhou; tentando o arquivo ZIP oficial do GitHub.');
  }
  const response = await fetch('https://github.com/comfyanonymous/ComfyUI/archive/refs/heads/master.zip', { redirect: 'follow', signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error('Download do código oficial ComfyUI falhou (HTTP ' + response.status + ').');
  const zipPath = root + '.zip';
  await fs.mkdir(path.dirname(root), { recursive: true });
  await fs.writeFile(zipPath, Buffer.from(await response.arrayBuffer()), { flag: 'w' });
  try {
    if (process.platform !== 'win32') throw new Error('Extração ZIP automática está disponível nesta rotina somente no Windows.');
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath $args[0] -DestinationPath $args[1] -Force', zipPath, path.dirname(root)], { track: true });
    const extracted = path.join(path.dirname(root), 'ComfyUI-master');
    await fs.rename(extracted, root);
  } finally { await fs.unlink(zipPath).catch(() => {}); }
}
async function installMultiAICharacterNodes(root, python) {
  const source = path.join(ROOT, 'comfyui', 'custom_nodes', 'ComfyUI-MultiAI-MaskSequenceLoader');
  const sourceRoot = await fs.realpath(source).catch(() => null);
  if (!sourceRoot) throw new Error('Pacote oficial de nós MultiAI não encontrado em comfyui/custom_nodes.');
  const comfyRoot = await fs.realpath(root);
  const customNodes = path.join(comfyRoot, 'custom_nodes');
  await fs.mkdir(customNodes, { recursive: true });
  const realCustomNodes = await fs.realpath(customNodes);
  if (!realCustomNodes.startsWith(comfyRoot + path.sep)) throw new Error('A pasta custom_nodes aponta para fora da instalação ComfyUI.');
  const target = path.join(realCustomNodes, 'ComfyUI-MultiAI-MaskSequenceLoader');
  const managedFiles = ['__init__.py', 'mask_sequence_loader.py', 'person_tracking.py', 'requirements.txt'];
  const existing = await fs.lstat(target).catch(() => null);
  if (existing?.isSymbolicLink() || (existing && !existing.isDirectory())) {
    throw new Error('O destino do nó MultiAI já existe como link ou arquivo; instalação recusada para proteger os dados existentes.');
  }
  if (existing) {
    let managed = false;
    try {
      const marker = JSON.parse(await fs.readFile(path.join(target, '.multiai-managed.json'), 'utf8'));
      managed = marker?.owner === 'MultiAI Film Studio';
    } catch {}
    if (!managed) {
      let identical = true;
      for (const file of managedFiles) {
        try {
          const [sourceBytes, targetBytes] = await Promise.all([
            fs.readFile(path.join(sourceRoot, file)),
            fs.readFile(path.join(target, file))
          ]);
          if (!sourceBytes.equals(targetBytes)) { identical = false; break; }
        } catch { identical = false; break; }
      }
      if (!identical) {
        throw new Error('Já existe uma pasta ComfyUI-MultiAI-MaskSequenceLoader com conteúdo diferente. Faça backup e renomeie essa pasta antes de atualizar o nó; nenhum arquivo existente foi sobrescrito.');
      }
    }
  }
  const staging = target + '.multiai-staging';
  await fs.rm(staging, { recursive: true, force: true });
  await fs.cp(sourceRoot, staging, {
    recursive: true,
    filter: sourcePath => !sourcePath.includes(path.sep + '__pycache__' + path.sep) && !sourcePath.endsWith('.pyc')
  });
  await fs.writeFile(path.join(staging, '.multiai-managed.json'), JSON.stringify({
    owner: 'MultiAI Film Studio',
    installedAt: new Date().toISOString(),
    source: 'repository/comfyui/custom_nodes/ComfyUI-MultiAI-MaskSequenceLoader'
  }, null, 2), { mode: 0o600 });
  await fs.rm(target, { recursive: true, force: true });
  await fs.rename(staging, target);
  log('Validando Torch e TorchVision no ambiente Python do ComfyUI.');
  await run(python, ['-c', "import torch, torchvision; print('torch=' + torch.__version__ + ' torchvision=' + torchvision.__version__)",], { cwd: comfyRoot, track: true });
  return { installed: true, path: target, dependency: 'TorchVision (já fornecido pelo ComfyUI)', restartRequired: true };
}

async function install() {
  if (process.platform !== 'win32') throw Object.assign(new Error('A instalação automática solicitada está implementada para Windows. Em outros sistemas, configure MULTIAI_COMFYUI_PATH para uma instalação existente.'), { status: 501 });
  if (installPromise) return installPromise;
  installPromise = (async () => {
    const existing = await detect();
    if (existing.installed) {
      cancelRequested = false;
      state.phase = 'installing'; state.progress = 10; state.error = null;
      state.message = 'Instalando o pacote de rastreamento de personagens no ComfyUI existente';
      try {
        const customNodes = await installMultiAICharacterNodes(existing.root, existing.python);
        state.phase = 'installed'; state.progress = 100; state.message = 'ComfyUI e nós MultiAI instalados. Reinicie o ComfyUI para carregar os nós.';
        return { ...existing, alreadyInstalled: true, customNodes };
      } catch (error) {
        state.phase = 'error'; state.error = error.message; state.message = 'A instalação do nó MultiAI não foi concluída.';
        throw error;
      } finally {
        installPromise = null; installProcess = null;
      }
    }
    cancelRequested = false;
    state.phase = 'installing'; state.progress = 2; state.error = null; state.logs = [];
    state.message = 'Preparando diretório de instalação';
    const root = DEFAULT_ROOT;
    await fs.mkdir(path.dirname(root), { recursive: true });
    try {
      try { await fs.access(path.join(root, 'main.py')); }
      catch {
        try { await fs.access(root); throw new Error('A pasta de destino existe, mas não contém main.py. Renomeie ou remova a pasta incompleta antes de instalar; os arquivos existentes foram preservados.'); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        state.progress = 10; state.message = 'Baixando código oficial'; log('Baixando ComfyUI de ' + OFFICIAL_REPO);
        await downloadSource(root);
      }
      if (!(await validRoot(root))) throw new Error('O código baixado não contém main.py; instalação interrompida.');
      state.root = root; state.progress = 25; state.message = 'Preparando ambiente Python';
      const python = await choosePython();
      const venvPython = path.join(root, 'venv', 'Scripts', 'python.exe');
      try { await fs.access(venvPython); }
      catch { await run(python.command, [...python.prefix, '-m', 'venv', path.join(root, 'venv')], { track: true }); }
      const pip = venvPython;
      state.progress = 35; state.message = 'Atualizando pip'; await run(pip, ['-m', 'pip', 'install', '--upgrade', 'pip'], { cwd: root, track: true });
      state.progress = 48; state.message = 'Instalando PyTorch e dependências de GPU'; log('Instalando PyTorch pelo índice padrão do Python; a compatibilidade CUDA depende dos drivers e da versão disponível.');
      await run(pip, ['-m', 'pip', 'install', 'torch', 'torchvision', 'torchaudio'], { cwd: root, track: true });
      state.progress = 65; state.message = 'Instalando dependências do ComfyUI';
      await run(pip, ['-m', 'pip', 'install', '-r', 'requirements.txt'], { cwd: root, track: true });
      state.progress = 82; state.message = 'Instalando nós MultiAI de rastreamento de personagens';
      const customNodes = await installMultiAICharacterNodes(root, pip);
      await fs.writeFile(path.join(root, '.multiai-install.json'), JSON.stringify({ source: OFFICIAL_REPO, installedAt: new Date().toISOString(), python: venvPython }, null, 2), { mode: 0o600 });
      state.phase = 'installed'; state.progress = 100; state.message = 'ComfyUI instalado e validado.'; log(state.message);
      try { await start(); } catch (startError) { state.phase = 'installed'; state.error = 'ComfyUI foi instalado, mas não iniciou automaticamente: ' + startError.message; state.message = 'Instalação concluída; inicialização requer atenção.'; log(state.error); }
      return { ...(await status()), customNodes };
    } catch (error) {
      state.phase = cancelRequested ? 'cancelled' : 'error'; state.error = cancelRequested ? null : error.message; state.message = cancelRequested ? 'Instalação cancelada.' : 'A instalação não foi concluída.'; log((cancelRequested ? 'CANCELADO: ' : 'ERRO: ') + error.message); throw error;
    } finally { installPromise = null; installProcess = null; }
  })();
  return installPromise;
}
async function hasAccelerator(python, cwd) {
  return await new Promise(resolve => {
    let output = '';
    let settled = false;
    const finish = value => { if (settled) return; settled = true; resolve(value); };
    const probe = spawn(python, ['-c', "import torch; mps = getattr(getattr(torch, 'backends', None), 'mps', None); xpu = getattr(torch, 'xpu', None); print('1' if torch.cuda.is_available() or (mps and mps.is_available()) or (xpu and xpu.is_available()) else '0')"], {
      cwd, windowsHide: true, shell: false, env: { ...process.env, PYTHONUTF8: '1' }, stdio: ['ignore', 'pipe', 'ignore']
    });
    probe.stdout.on('data', chunk => { output += chunk.toString(); });
    probe.once('error', () => finish(false));
    probe.once('close', code => finish(code === 0 && output.trim() === '1'));
  });
}
async function start() {
  const found = await detect();
  if (!found.installed) throw Object.assign(new Error('ComfyUI não está instalado. Execute a instalação primeiro.'), { status: 409 });
  if (child && child.exitCode === null) return { running: true, pid: child.pid, apiUrl: API_URL, external: false };
  try {
    const existing = await fetch(API_URL + '/system_stats', { signal: AbortSignal.timeout(1500) });
    if (existing.ok) {
      state.phase = 'running'; state.root = found.root; state.pid = null;
      state.message = 'Uma instância ComfyUI iniciada externamente já está respondendo.';
      return { running: true, pid: null, apiUrl: API_URL, external: true };
    }
  } catch {}
  const python = found.python;
  const acceleratorAvailable = await hasAccelerator(python, found.root);
  const comfyArgs = ['main.py', '--listen', '127.0.0.1', '--port', String(new URL(API_URL).port || 8188)];
  if (!acceleratorAvailable) { comfyArgs.push('--cpu'); log('Nenhum backend CUDA/MPS/XPU disponível no ambiente Python do ComfyUI; iniciando em modo CPU.'); }
  child = spawn(python, comfyArgs, {
    cwd: found.root, windowsHide: true, shell: false,
    env: { ...process.env, PYTHONUTF8: '1' }, stdio: ['ignore', 'pipe', 'pipe']
  });
  state.phase = 'starting'; state.pid = child.pid; state.root = found.root; state.message = 'Iniciando servidor ComfyUI'; log(state.message + ' (PID ' + child.pid + ')');
  child.stdout.on('data', data => log(data.toString().trim()));
  child.stderr.on('data', data => log(data.toString().trim()));
  child.once('exit', code => { state.phase = code === 0 ? 'stopped' : 'error'; state.pid = null; state.message = 'Servidor ComfyUI encerrado (código ' + code + ').'; log(state.message); child = null; });
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    try { const response = await fetch(API_URL + '/system_stats', { signal: AbortSignal.timeout(2000) }); if (response.ok) { state.phase = 'running'; state.message = 'ComfyUI está respondendo.'; return { running: true, pid: state.pid, apiUrl: API_URL }; } } catch {}
    if (!child) break;
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
  throw Object.assign(new Error('ComfyUI foi iniciado, mas a API não respondeu em 120 segundos. Consulte os logs.'), { status: 504 });
}
async function stop() {
  if (!child) {
    try {
      const response = await fetch(API_URL + '/system_stats', { signal: AbortSignal.timeout(1500) });
      if (response.ok) return { running: true, external: true, message: 'Esta instância foi iniciada fora do MultiAI Film Studio. Encerre-a pelo terminal onde o ComfyUI está sendo executado.' };
    } catch {}
    return { running: false };
  }
  const current = child; child = null;
  current.kill();
  state.phase = 'stopped'; state.pid = null; state.message = 'Solicitado encerramento do ComfyUI.'; log(state.message);
  return { running: false };
}
function cancel() {
  if (state.phase !== 'installing') return { cancelled: false, message: 'Nenhuma etapa de instalação está em execução.' };
  cancelRequested = true;
  installProcess?.kill();
  state.phase = 'cancelled'; state.message = 'Cancelamento solicitado.'; log(state.message);
  return { cancelled: true };
}
async function status() {
  const found = await detect();
  let apiResponding = false;
  try { const response = await fetch(API_URL + '/system_stats', { signal: AbortSignal.timeout(1500) }); apiResponding = response.ok; } catch {}
  if (apiResponding && !child) { state.phase = 'running'; state.message = 'ComfyUI está respondendo (instância externa).'; }
  if (!apiResponding && !child && state.phase === 'running') { state.phase = 'stopped'; state.message = 'A API ComfyUI não está respondendo.'; }
  return { ...found, phase: state.phase, progress: state.progress, message: state.message, error: state.error, logs: state.logs.slice(-80), pid: state.pid, apiResponding };
}
export function createComfyUIRuntime() { return { detect, install, start, stop, cancel, status }; }

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const action = process.argv[2] || 'status';
  const runtime = createComfyUIRuntime();
  if (action === 'install') runtime.install().then(result => process.stdout.write(JSON.stringify(result, null, 2) + '\n')).catch(error => { process.stderr.write(error.message + '\n'); process.exitCode = 1; });
  else if (action === 'status') runtime.status().then(result => process.stdout.write(JSON.stringify(result, null, 2) + '\n'));
  else { process.stderr.write('Uso: node server/comfyui-runtime.mjs [status|install]\n'); process.exitCode = 2; }
}

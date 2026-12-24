import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { probeTorchHardware } from './comfyui-hardware.mjs';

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
    const entry = await fs.lstat(root);
    if (entry.isSymbolicLink() || !entry.isDirectory()) return null;
    const real = await fs.realpath(root);
    const stat = await fs.stat(path.join(real, 'main.py'));
    return stat.isFile() ? real : null;
  } catch { return null; }
}
async function isComfyUIApiResponse(response) {
  if (!response?.ok) return false;
  try {
    const payload = await response.json();
    return Boolean(payload && typeof payload === 'object' && payload.system && Array.isArray(payload.devices));
  } catch { return false; }
}

async function findPython(root) {
  const names = process.platform === 'win32' ? ['venv/Scripts/python.exe'] : ['venv/bin/python'];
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
    let installMetadata = null;
    let managedPython = false;
    try { installMetadata = JSON.parse(await fs.readFile(path.join(root, '.multiai-install.json'), 'utf8')); } catch {}
    try {
      const marker = JSON.parse(await fs.readFile(path.join(root, '.multiai-runtime', 'python', '.multiai-python-managed.json'), 'utf8'));
      managedPython = marker?.owner === 'MultiAI Film Studio';
    } catch {}
    const managedInstallationComplete = Boolean(installMetadata?.owner === 'MultiAI Film Studio' && installMetadata?.pythonVersion && python && managedPython);
    const explicitlyConfigured = Boolean(process.env.MULTIAI_COMFYUI_PATH || process.env.MULTIAI_COMFYUI_INTERNAL_PATH);
    const existingPlatformRuntime = Boolean(python && (process.platform !== 'win32' || (process.arch !== 'x64' && explicitlyConfigured)));
    if (!managedInstallationComplete && !existingPlatformRuntime) return { installed: false, sourcePresent: true, runtimeProvisioned: false, root, python: python || null, apiUrl: API_URL, phase: state.phase, setupRequired: !python ? 'venv' : !managedPython ? 'managed-python' : 'dependencies' };
    return { installed: true, sourcePresent: true, runtimeProvisioned: managedInstallationComplete, root, python, pythonVersion: installMetadata?.pythonVersion || null, accelerator: state.accelerator || installMetadata?.accelerator || null, apiUrl: API_URL, phase: state.phase };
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
export function getPythonInstallerUrl(platform = process.platform, arch = process.arch, version = PYTHON_VERSION) {
  if (platform !== 'win32') throw new Error('O provisionamento automático do Python está disponível nesta etapa somente no Windows.');
  const asset = arch === 'x64' ? 'amd64' : null;
  if (!asset) throw new Error('O provisionamento automático ComfyUI/PyTorch desta versão exige Windows x64. Arquitetura detectada: ' + arch);
  return 'https://www.python.org/ftp/python/' + version + '/python-' + version + '-' + asset + '.exe';
}

async function runCapture(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(command, args, { cwd: options.cwd || ROOT, windowsHide: true, shell: false, env: { ...process.env, PYTHONUTF8: '1', ...(options.env || {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', data => { stdout += data.toString(); });
    proc.stderr.on('data', data => { stderr += data.toString(); });
    proc.once('error', reject);
    proc.once('close', code => code === 0 ? resolve(stdout.trim()) : reject(new Error(command + ' terminou com código ' + code + (stderr.trim() ? ': ' + stderr.trim().slice(-1200) : ''))));
  });
}


async function inspectPythonEnvironment(executable) {
  const script = "import sys, json, platform; d={\"executable\":sys.executable,\"pythonVersion\":platform.python_version(),\"platform\":platform.platform(),\"torchAvailable\":False,\"torchVersion\":None,\"torchvisionAvailable\":False,\"torchvisionVersion\":None,\"torchaudioAvailable\":False,\"torchaudioVersion\":None,\"cudaAvailable\":False,\"cudaVersion\":None};\nfor n,k in [(\"torch\",\"torchVersion\"),(\"torchvision\",\"torchvisionVersion\"),(\"torchaudio\",\"torchaudioVersion\")]:\n try:\n  m=__import__(n); d[k]=str(getattr(m,\"__version__\",\"unknown\")); d[n+\"Available\"]=True\n except Exception as e: d[n+\"Error\"]=str(e)[:300]\ntry: d[\"cudaAvailable\"]=bool(__import__(\"torch\").cuda.is_available()); d[\"cudaVersion\"]=__import__(\"torch\").version.cuda\nexcept Exception: pass\nprint(json.dumps(d))";
  const output = await runCapture(executable, ['-c', script]);
  const result = JSON.parse(output.split(/\r?\n/).at(-1));
  return { ...result, pytorchStackAvailable: Boolean(result.torchAvailable && result.torchvisionAvailable && result.torchaudioAvailable) };
}

async function detectPythonEnvironments(preferredExecutable = '') {
  const candidates = [];
  const add = value => { const candidate = String(value || '').trim().replace(/^"|"$/g, ''); if (candidate && !candidates.includes(candidate) && candidate.length <= 1024) candidates.push(candidate); };
  add(preferredExecutable);
  add(process.env.MULTIAI_COMFYUI_PYTHON);
  if (process.platform === 'win32') {
    try { add(await runCapture('py', ['-3', '-c', 'import sys; print(sys.executable)'])); } catch {}
    try { for (const item of (await runCapture('where.exe', ['python'])).split(/\r?\n/)) add(item); } catch {}
    try { for (const item of (await runCapture('where.exe', ['python3'])).split(/\r?\n/)) add(item); } catch {}
  } else {
    add('python3');
    add('python');
  }
  const environments = [];
  const seen = new Set();
  for (const candidate of candidates) {
    try {
      const result = await inspectPythonEnvironment(candidate);
      const key = path.resolve(result.executable).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const [major, minor] = String(result.pythonVersion).split('.').map(Number);
      environments.push({ ...result, available: true, compatible: major === 3 && minor >= 10 });
    } catch (error) {
      environments.push({ executable: candidate, available: false, compatible: false, error: String(error.message || error).slice(0, 400) });
    }
  }
  const available = environments.filter(item => item.available && item.compatible);
  const recommended = available.find(item => item.pytorchStackAvailable) || available[0] || null;
  return { checkedAt: new Date().toISOString(), environments, recommended, selectedExecutable: preferredExecutable || recommended?.executable || '' };
}

async function downloadArtifact(url, destination, maxBytes) {
  if (cancelRequested || !installAbortController) throw new Error('Instalação cancelada ou download não inicializado.');
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.any([installAbortController.signal, AbortSignal.timeout(180000)]) });
  if (!response.ok) throw new Error('Download falhou (HTTP ' + response.status + '): ' + url);
  const initialHost = new URL(url).hostname.toLowerCase();
  const finalUrl = new URL(response.url);
  const finalHost = finalUrl.hostname.toLowerCase();
  const trustedHost = initialHost === 'www.python.org'
    ? finalHost === 'www.python.org' || finalHost.endsWith('.python.org')
    : initialHost === 'github.com'
      ? ['github.com', 'codeload.github.com'].includes(finalHost)
      : false;
  if (finalUrl.protocol !== 'https:' || !trustedHost) throw new Error('Download recusado: redirecionamento para host não autorizado.');
  const declaredSize = Number(response.headers.get('content-length') || 0);
  if (declaredSize > maxBytes) throw new Error('Download recusado: arquivo excede o limite de segurança.');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > maxBytes) throw new Error('Download incompleto ou acima do limite permitido.');
  await fs.mkdir(path.dirname(destination), { recursive: true });
  const staging = destination + '.download';
  await fs.writeFile(staging, bytes, { flag: 'w' });
  await fs.rename(staging, destination);
  return { bytes: bytes.length, finalUrl: response.url };
}

async function installPython(root, preferredExecutable = '') {
  const detected = await detectPythonEnvironments(preferredExecutable);
  const selected = detected.environments.find(item => item.available && item.compatible && item.executable === (preferredExecutable || detected.recommended?.executable));
  if (selected) {
    log('Reutilizando o interpretador Python existente como base do ambiente virtual isolado: ' + selected.executable + ' (' + selected.pythonVersion + '). O Python global não receberá instalações de pacotes.');
    return selected.executable;
  }
  if (preferredExecutable) throw Object.assign(new Error('O Python selecionado não pôde ser executado ou não atende à versão mínima 3.10. Execute novamente a detecção ou escolha outro interpretador.'), { status: 400 });
  const runtimeDir = path.join(root, '.multiai-runtime');
  const pythonDir = path.join(runtimeDir, 'python');
  const pythonExe = path.join(pythonDir, 'python.exe');
  await fs.mkdir(runtimeDir, { recursive: true });
  const dirStat = await fs.lstat(pythonDir).catch(() => null);
  let managedPython = false;
  if (dirStat) {
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) throw new Error('O destino do Python gerenciado existe como link ou arquivo. Nenhum conteúdo foi alterado.');
    try {
      const marker = JSON.parse(await fs.readFile(path.join(pythonDir, '.multiai-python-managed.json'), 'utf8'));
      managedPython = marker?.owner === 'MultiAI Film Studio';
    } catch {}
    if (!managedPython) throw new Error('A pasta reservada ao Python já existe e não pertence ao MultiAI. Renomeie-a após fazer backup; nenhum arquivo foi sobrescrito.');
    try {
      await fs.access(pythonExe);
      await run(pythonExe, ['--version'], { cwd: runtimeDir });
      log('Python gerenciado já está disponível: ' + pythonExe);
      return pythonExe;
    } catch {
      log('A instalação gerenciada do Python está incompleta; será recriada.');
      await fs.rm(pythonDir, { recursive: true, force: true });
    }
  }
  const installer = path.join(os.tmpdir(), 'multiai-python-' + PYTHON_VERSION + '-' + process.arch + '.exe');
  const installerUrl = getPythonInstallerUrl();
  state.progress = 8;
  state.message = 'Baixando Python oficial ' + PYTHON_VERSION + ' (sem alterar o PATH do Windows)';
  log('Baixando instalador oficial assinado: ' + installerUrl);
  await downloadArtifact(installerUrl, installer, 100 * 1024 * 1024);
  const verifyScript = path.join(os.tmpdir(), 'multiai-verify-python-signature-' + process.pid + '.ps1');
  try {
    await fs.writeFile(verifyScript, [
      'param([string]$Installer)',
      '$ErrorActionPreference = "Stop"',
      '$signature = Get-AuthenticodeSignature -LiteralPath $Installer',
      'if ($signature.Status -ne "Valid") { throw ("Assinatura digital do instalador Python inválida: " + $signature.Status) }',
      'if ($signature.SignerCertificate.Subject -notmatch "Python Software Foundation") { throw "O instalador não foi assinado pela Python Software Foundation." }',
      'Write-Output $signature.SignerCertificate.Subject'
    ].join('\r\n'), { mode: 0o600 });
    const signer = await runCapture('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', verifyScript, installer]);
    log('Assinatura do instalador validada: ' + signer);
    if (cancelRequested) throw new Error('Instalação cancelada pelo usuário.');
    state.progress = 14;
    state.message = 'Instalando Python isolado no diretório do MultiAI';
    await fs.mkdir(pythonDir, { recursive: true });
    await fs.writeFile(path.join(pythonDir, '.multiai-python-managed.json'), JSON.stringify({ owner: 'MultiAI Film Studio', version: PYTHON_VERSION, installedAt: new Date().toISOString(), source: 'python.org' }, null, 2), { mode: 0o600 });
    await run(installer, ['/quiet', 'InstallAllUsers=0', 'TargetDir=' + pythonDir, 'Include_pip=1', 'Include_launcher=0', 'PrependPath=0', 'AppendPath=0', 'AssociateFiles=0', 'RegisterExtensions=0', 'Include_test=0', 'Include_doc=0', 'Shortcuts=0'], { track: true, cwd: runtimeDir });
    await fs.access(pythonExe);
    await run(pythonExe, ['--version'], { cwd: runtimeDir });
    await run(pythonExe, ['-m', 'pip', '--version'], { cwd: runtimeDir });
    return pythonExe;
  } finally {
    await fs.unlink(verifyScript).catch(() => {});
    await fs.unlink(installer).catch(() => {});
  }
}

export function isManagedVenvConfig(configText, managedPythonDir) {
  const home = String(configText || '').match(/^home\s*=\s*(.+)$/mi)?.[1]?.trim();
  return Boolean(home && path.resolve(home).toLowerCase() === path.resolve(managedPythonDir).toLowerCase());
}

async function createPythonEnvironment(root, basePython) {
  const venvDir = path.join(root, 'venv');
  const venvPython = path.join(venvDir, 'Scripts', 'python.exe');
  const managedPythonDir = path.dirname(basePython);
  const existing = await fs.lstat(venvDir).catch(() => null);
  if (existing) {
    if (existing.isSymbolicLink() || !existing.isDirectory()) throw new Error('O ambiente virtual venv existe como link ou arquivo. Nenhum conteúdo foi alterado.');
    let existingIsManaged = false;
    try {
      const config = await fs.readFile(path.join(venvDir, 'pyvenv.cfg'), 'utf8');
      existingIsManaged = isManagedVenvConfig(config, managedPythonDir);
    } catch {}
    if (existingIsManaged) {
      await fs.access(venvPython);
      await run(venvPython, ['-m', 'pip', '--version'], { cwd: root });
      return venvPython;
    }
    const backup = path.join(root, 'venv.legacy-backup-' + Date.now());
    log('Preservando o ambiente Python antigo em ' + backup + ' antes de migrar para o Python gerenciado.');
    await fs.rename(venvDir, backup);
  }
  state.progress = 20;
  state.message = 'Criando ambiente virtual Python exclusivo do ComfyUI';
  await run(basePython, ['-m', 'venv', venvDir], { cwd: root, track: true });
  await fs.access(venvPython);
  return venvPython;
}

async function detectNvidiaGpu() {
  try {
    const devices = await runCapture('nvidia-smi', ['--query-gpu=name,driver_version,compute_cap', '--format=csv,noheader']);
    return devices.split(/\r?\n/).filter(Boolean);
  } catch { return []; }
}

export function getTorchInstallPlan(nvidiaDevices = []) {
  const devices = Array.isArray(nvidiaDevices) ? nvidiaDevices : [];
  if (!devices.length) return { accelerator: 'cpu', indexUrl: 'https://download.pytorch.org/whl/cpu', description: 'CPU (sem aceleração NVIDIA detectada)' };
  const capabilities = devices.map(device => {
    const value = Number(String(device).split(',').at(-1)?.trim());
    return Number.isFinite(value) ? value : 0;
  }).filter(Number.isFinite);
  const minimumCapability = capabilities.length ? Math.min(...capabilities) : 0;
  const cuda = minimumCapability >= 7.5 ? 'cu130' : minimumCapability >= 6 ? 'cu128' : 'cu118';
  return {
    accelerator: 'cuda',
    indexUrl: 'https://download.pytorch.org/whl/' + cuda,
    description: 'NVIDIA ' + cuda.toUpperCase() + (capabilities.length ? ' · compute capability mínima ' + minimumCapability : ' · compatibilidade padrão')
  };
}

async function installPythonDependencies(root, python) {
  state.progress = 28;
  state.message = 'Atualizando pip no ambiente isolado';
  await run(python, ['-m', 'pip', 'install', '--upgrade', 'pip'], { cwd: root, track: true });
  const nvidiaDevices = await detectNvidiaGpu();
  const plan = getTorchInstallPlan(nvidiaDevices);
  state.accelerator = plan.accelerator;
  state.progress = 38;
  state.message = 'Instalando PyTorch ' + plan.description;
  log('Backend PyTorch selecionado: ' + plan.description + (nvidiaDevices.length ? ' · ' + nvidiaDevices.join('; ') : ''));
  await run(python, ['-m', 'pip', 'install', '--index-url', plan.indexUrl, 'torch', 'torchvision', 'torchaudio'], { cwd: root, track: true });
  state.progress = 68;
  state.message = 'Instalando dependências oficiais do ComfyUI';
  await run(python, ['-m', 'pip', 'install', '-r', 'requirements.txt'], { cwd: root, track: true });
  await run(python, ['-c', "import torch, torchvision; print('torch=' + torch.__version__ + ' torchvision=' + torchvision.__version__ + ' cuda=' + str(torch.cuda.is_available()))"], { cwd: root, track: true });
  return plan;
}

async function extractOfficialArchive(zipPath, stagingRoot) {
  const scriptPath = path.join(os.tmpdir(), 'multiai-extract-comfyui-' + process.pid + '.ps1');
  const script = [
    'param([string]$Archive, [string]$Destination)',
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.IO.Compression',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    '$zip = [System.IO.Compression.ZipFile]::OpenRead($Archive)',
    'try {',
    '  $prefix = "ComfyUI-master/"',
    '  $root = [System.IO.Path]::GetFullPath($Destination).TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar',
    '  [long]$totalExpanded = 0',
    '  foreach ($entry in $zip.Entries) {',
    '    $totalExpanded += $entry.Length',
    '    if ($entry.Length -gt 536870912 -or $totalExpanded -gt 2147483648) { throw "O ZIP excede o limite de extração permitido." }',
    '    $name = $entry.FullName.Replace("\\", "/")',
    '    if (-not $name.StartsWith($prefix, [System.StringComparison]::Ordinal)) { throw ("Entrada inesperada no arquivo oficial: " + $name) }',
    '    $relative = $name.Substring($prefix.Length)',
    '    if ([string]::IsNullOrWhiteSpace($relative)) { continue }',
    '    if ([System.IO.Path]::IsPathRooted($relative) -or $relative.Split("/") -contains ".." -or $relative.Contains(":")) { throw ("Caminho inseguro no arquivo: " + $relative) }',
    '    $target = [System.IO.Path]::GetFullPath((Join-Path $Destination ($relative.Replace("/", [System.IO.Path]::DirectorySeparatorChar))))',
    '    if (-not $target.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) { throw ("Entrada fora do diretório de destino: " + $relative) }',
    '    if ($name.EndsWith("/")) { [System.IO.Directory]::CreateDirectory($target) | Out-Null; continue }',
    '    [System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($target)) | Out-Null',
    '    $inputStream = $entry.Open()',
    '    try { $outputStream = [System.IO.File]::Open($target, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None); try { $inputStream.CopyTo($outputStream) } finally { $outputStream.Dispose() } } finally { $inputStream.Dispose() }',
    '  }',
    '} finally { $zip.Dispose() }'
  ].join('\r\n');
  await fs.writeFile(scriptPath, script, { mode: 0o600 });
  try {
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, zipPath, stagingRoot], { track: true });
  } finally { await fs.unlink(scriptPath).catch(() => {}); }
}

async function downloadSource(root) {
  const zipPath = path.join(os.tmpdir(), 'multiai-comfyui-source-' + process.pid + '.zip');
  const stagingRoot = root + '.source-staging';
  await fs.mkdir(path.dirname(root), { recursive: true });
  const existingRoot = await fs.lstat(root).catch(() => null);
  if (existingRoot) {
    if (existingRoot.isSymbolicLink() || !existingRoot.isDirectory()) throw new Error('O diretório reservado ao ComfyUI existe como link ou arquivo.');
    if (await validRoot(root)) return;
    throw new Error('A pasta de destino do ComfyUI já existe e não contém main.py. Renomeie-a após backup; nenhum arquivo foi sobrescrito.');
  }
  const stagingExists = await fs.lstat(stagingRoot).catch(() => null);
  if (stagingExists) throw new Error('A pasta temporária de extração já existe. Renomeie-a após verificar seu conteúdo; nenhum arquivo foi removido.');
  try {
    state.progress = 5;
    state.message = 'Baixando código oficial Comfy-Org/ComfyUI (sem Git)';
    log('Baixando arquivo ZIP oficial: ' + OFFICIAL_ARCHIVE);
    await downloadArtifact(OFFICIAL_ARCHIVE, zipPath, 500 * 1024 * 1024);
    if (cancelRequested) throw new Error('Instalação cancelada pelo usuário.');
    await fs.mkdir(stagingRoot, { recursive: true });
    state.progress = 12;
    state.message = 'Extraindo código oficial do ComfyUI';
    await extractOfficialArchive(zipPath, stagingRoot);
    const extracted = path.join(stagingRoot, 'ComfyUI-master');
    if (!(await validRoot(extracted))) throw new Error('O arquivo oficial extraído não contém main.py; instalação interrompida.');
    await fs.rename(extracted, root);
  } finally {
    await fs.unlink(zipPath).catch(() => {});
    await fs.rm(stagingRoot, { recursive: true, force: true }).catch(() => {});
  }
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
  const staging = target + '.multiai-staging-' + process.pid;
  const stagingExists = await fs.lstat(staging).catch(() => null);
  if (stagingExists) throw new Error('Uma pasta temporária do nó MultiAI já existe. Verifique-a antes de tentar novamente; nenhum arquivo foi removido.');
  await fs.cp(sourceRoot, staging, {
    recursive: true,
    filter: sourcePath => !sourcePath.includes(path.sep + '__pycache__' + path.sep) && !sourcePath.endsWith('.pyc')
  });
  await fs.writeFile(path.join(staging, '.multiai-managed.json'), JSON.stringify({
    owner: 'MultiAI Film Studio',
    installedAt: new Date().toISOString(),
    source: 'repository/comfyui/custom_nodes/ComfyUI-MultiAI-MaskSequenceLoader'
  }, null, 2), { mode: 0o600 });
  let backup = null;
  if (existing) {
    backup = target + '.multiai-backup-' + Date.now();
    await fs.rename(target, backup);
  }
  try {
    await fs.rename(staging, target);
  } catch (error) {
    if (backup) await fs.rename(backup, target).catch(() => {});
    throw error;
  }
  log('Validando Torch e TorchVision no ambiente Python do ComfyUI.');
  await run(python, ['-c', "import torch, torchvision; print('torch=' + torch.__version__ + ' torchvision=' + torchvision.__version__)",], { cwd: comfyRoot, track: true });
  return { installed: true, path: target, dependency: 'TorchVision (já fornecido pelo ComfyUI)', restartRequired: true };
}

async function install(preferredPythonExecutable = '') {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw Object.assign(new Error('O provisionamento autônomo do runtime está disponível nesta etapa para Windows x64. Em Linux/macOS ou outras arquiteturas, configure MULTIAI_COMFYUI_PATH para uma instalação existente.'), { status: 501 });
  if (installPromise) return installPromise;
  cancelRequested = false;
  installAbortController = new AbortController();
  installPromise = (async () => {
    let existing;
    let root;
    state.phase = 'installing';
    state.progress = 2;
    state.error = null;
    state.logs = [];
    state.accelerator = null;
    state.root = root;
    state.message = 'Preparando runtime interno gerenciado';
    try {
      existing = await detect();
      root = existing.root || DEFAULT_ROOT;
      state.root = root;
      if (existing.installed) {
        state.message = 'Atualizando os nós MultiAI da instalação gerenciada';
        const customNodes = await installMultiAICharacterNodes(root, existing.python);
        state.phase = 'installed';
        state.progress = 100;
        state.message = 'ComfyUI e nós MultiAI verificados. Reinicie o runtime para carregar atualizações dos nós.';
        return { ...existing, alreadyInstalled: true, customNodes };
      }
      await fs.mkdir(path.dirname(root), { recursive: true });
      if (!(await validRoot(root))) await downloadSource(root);
      if (!(await validRoot(root))) throw new Error('O código oficial extraído não contém main.py; instalação interrompida.');
      state.root = root;
      const basePython = await installPython(root, preferredPythonExecutable);
      const python = await createPythonEnvironment(root, basePython);
      const plan = await installPythonDependencies(root, python);
      state.progress = 82;
      state.message = 'Instalando nós MultiAI de rastreamento de personagens';
      const customNodes = await installMultiAICharacterNodes(root, python);
      await fs.writeFile(path.join(root, '.multiai-install.json'), JSON.stringify({
        owner: 'MultiAI Film Studio',
        source: OFFICIAL_REPO,
        installedAt: new Date().toISOString(),
        pythonVersion: PYTHON_VERSION,
        python,
        accelerator: plan.accelerator,
        torchIndexUrl: plan.indexUrl
      }, null, 2), { mode: 0o600 });
      state.phase = 'installed';
      state.progress = 100;
      state.message = 'ComfyUI instalado, dependências validadas e nós MultiAI prontos.';
      log(state.message);
      try {
        await start();
      } catch (startError) {
        state.phase = 'installed';
        state.error = 'ComfyUI foi instalado, mas não iniciou automaticamente: ' + startError.message;
        state.message = 'Instalação concluída; inicialização requer atenção.';
        log(state.error);
      }
      return { ...(await status()), customNodes, accelerator: plan.accelerator };
    } catch (error) {
      state.phase = cancelRequested ? 'cancelled' : 'error';
      state.error = cancelRequested ? null : error.message;
      state.message = cancelRequested ? 'Instalação cancelada.' : 'A instalação não foi concluída.';
      log((cancelRequested ? 'CANCELADO: ' : 'ERRO: ') + error.message);
      throw error;
    } finally {
      installPromise = null;
      installProcess = null;
      installAbortController = null;
    }
  })();
  return installPromise;
}

async function autoConfigureAndStart(preferredPythonExecutable = '') {
  const found = await detect();
  if (!found.installed) {
    log('Configuração automática habilitada: iniciando provisionamento do runtime interno.');
    const pythonDetection = await detectPythonEnvironments(preferredPythonExecutable || process.env.MULTIAI_COMFYUI_PYTHON || '');
    await install(pythonDetection.recommended?.executable || '');
    let current = await status();
    if (!current.apiResponding) {
      await start();
      current = await status();
    }
    return current;
  }
  log('Configuração automática habilitada: iniciando a instalação gerenciada existente.');
  await start();
  return await status();
}

async function start() {
  const found = await detect();
  if (!found.installed) throw Object.assign(new Error('ComfyUI não está instalado. Execute a instalação primeiro.'), { status: 409 });
  if (child && child.exitCode === null) return { running: true, pid: child.pid, apiUrl: API_URL, external: false };
  try {
    const existing = await fetch(API_URL + '/system_stats', { signal: AbortSignal.timeout(1500) });
    if (await isComfyUIApiResponse(existing)) {
      state.phase = 'running'; state.root = found.root; state.pid = null;
      state.message = 'Uma instância ComfyUI iniciada externamente já está respondendo.';
      return { running: true, pid: null, apiUrl: API_URL, external: true };
    }
  } catch {}
  const python = found.python;
  const torchHardware = await probeTorchHardware(python, found.root);
  state.accelerator = torchHardware.accelerator;
  log(torchHardware.available ? 'PyTorch GPU ativa: ' + torchHardware.device + ' (' + torchHardware.accelerator + ').' : 'PyTorch sem GPU compatível; execução em CPU. ' + (torchHardware.reason || ''));
  const acceleratorAvailable = torchHardware.available;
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
    try { const response = await fetch(API_URL + '/system_stats', { signal: AbortSignal.timeout(2000) }); if (await isComfyUIApiResponse(response)) { state.phase = 'running'; state.message = 'ComfyUI está respondendo.'; return { running: true, pid: state.pid, apiUrl: API_URL }; } } catch {}
    if (!child) break;
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
  throw Object.assign(new Error('ComfyUI foi iniciado, mas a API não respondeu em 120 segundos. Consulte os logs.'), { status: 504 });
}
async function stop() {
  if (!child) {
    try {
      const response = await fetch(API_URL + '/system_stats', { signal: AbortSignal.timeout(1500) });
      if (await isComfyUIApiResponse(response)) return { running: true, external: true, message: 'Esta instância foi iniciada fora do MultiAI Film Studio. Encerre-a pelo terminal onde o ComfyUI está sendo executado.' };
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
  installAbortController?.abort();
  installProcess?.kill();
  state.phase = 'cancelled'; state.message = 'Cancelamento solicitado.'; log(state.message);
  return { cancelled: true };
}
async function status() {
  const found = await detect();
  const torchHardware = await probeTorchHardware(found.python, found.root);
  let apiResponding = false;
  try { const response = await fetch(API_URL + '/system_stats', { signal: AbortSignal.timeout(1500) }); apiResponding = await isComfyUIApiResponse(response); } catch {}
  if (apiResponding && !child) { state.phase = 'running'; state.message = 'ComfyUI está respondendo (instância externa).'; }
  if (!apiResponding && !child && state.phase === 'running') { state.phase = 'stopped'; state.message = 'A API ComfyUI não está respondendo.'; }
  return { ...found, phase: state.phase, progress: state.progress, message: state.message, error: state.error, logs: state.logs.slice(-80), pid: state.pid, apiResponding, accelerator: torchHardware.accelerator || state.accelerator || found.accelerator || 'cpu', torchHardware, platform: process.platform, architecture: process.arch, provisioningSupported: process.platform === 'win32' && process.arch === 'x64' };
}
export function createComfyUIRuntime() { return { detect, detectPython: detectPythonEnvironments, install, start, stop, cancel, status, autoConfigureAndStart }; }

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const action = process.argv[2] || 'status';
  const runtime = createComfyUIRuntime();
  if (action === 'install') runtime.install().then(result => process.stdout.write(JSON.stringify(result, null, 2) + '\n')).catch(error => { process.stderr.write(error.message + '\n'); process.exitCode = 1; });
  else if (action === 'status') runtime.status().then(result => process.stdout.write(JSON.stringify(result, null, 2) + '\n'));
  else { process.stderr.write('Uso: node server/comfyui-runtime.mjs [status|install]\n'); process.exitCode = 2; }
}

import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { spawnSync } from 'node:child_process';

function detectWindowsRelease(release) {
  const [major, minor, build] = String(release || '').split('.').map(Number);
  if (major === 6 && minor === 1) return { name: 'Windows 7', supportLevel: 'unsupported', experimental: false, eolWarning: true };
  if (major === 6 && minor === 2) return { name: 'Windows 8', supportLevel: 'experimental', experimental: true, eolWarning: true };
  if (major === 6 && minor === 3) return { name: 'Windows 8.1', supportLevel: 'experimental', experimental: true, eolWarning: true };
  if (major === 10 && Number(build) >= 22000) return { name: 'Windows 11', supportLevel: 'supported', experimental: false, eolWarning: false };
  if (major === 10) return { name: 'Windows 10', supportLevel: 'supported-with-warning', experimental: false, eolWarning: true };
  return { name: `Windows (${release})`, supportLevel: 'unverified', experimental: false, eolWarning: false };
}

export function evaluateWindowsPolicy({
  platform = process.platform,
  release = os.release(),
  arch = process.arch,
  nodeVersion = process.versions.node,
  env = process.env,
} = {}) {
  const [nodeMajor] = String(nodeVersion).split('.').map(Number);
  const warnings = [];
  const blockers = [];
  if (platform !== 'win32') {
    return {
      isWindows: false,
      platform,
      release,
      arch,
      nodeVersion,
      supportLevel: 'non-windows-host',
      localAllowed: nodeMajor >= 22,
      experimental: false,
      warnings: ['Host atual não é Windows; executando validação de política em modo multiplataforma.'],
      blockers: nodeMajor >= 22 ? [] : ['Node.js 22 ou superior é obrigatório.'],
    };
  }
  const info = detectWindowsRelease(release);
  if (arch !== 'x64') blockers.push(`Arquitetura não suportada para hospedagem local no Windows: ${arch} (exige x64).`);
  if (nodeMajor < 22) blockers.push(`Node.js ${nodeVersion} é inferior ao mínimo exigido (>=22.0.0).`);
  if (info.supportLevel === 'unsupported') {
    blockers.push('Windows 7 não é suportado pelo MultiAI Film Studio.');
  }
  if (info.experimental) {
    const optIn = env.MULTIAI_ALLOW_LEGACY_WINDOWS === '1';
    const skipCheck = env.NODE_SKIP_PLATFORM_CHECK === '1';
    warnings.push(`${info.name} está classificado como EXPERIMENTAL (fora de suporte oficial do Node.js e da Microsoft).`);
    if (!optIn || !skipCheck) {
      blockers.push(`Para executar localmente em ${info.name}, defina MULTIAI_ALLOW_LEGACY_WINDOWS=1 e NODE_SKIP_PLATFORM_CHECK=1.`);
    }
  }
  if (info.eolWarning && !info.experimental && info.supportLevel !== 'unsupported') {
    warnings.push(`${info.name} encerrou suporte geral da Microsoft; mantenha atualizações de segurança ou prefira Windows 11.`);
  }
  return {
    isWindows: true,
    osName: info.name,
    platform,
    release,
    arch,
    nodeVersion,
    supportLevel: info.supportLevel,
    experimental: info.experimental,
    localAllowed: blockers.length === 0,
    warnings,
    blockers,
  };
}

function probeCommand(command, args = ['--version']) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 10000, windowsHide: true });
  if (result.error || result.status !== 0) return { available: false, version: null };
  const firstLine = String(result.stdout || result.stderr || '').trim().split(/\r?\n/)[0] || null;
  return { available: true, version: firstLine };
}

function probePythonRuntime(pythonBin) {
  const script = [
    'import json, sys',
    'info = {"python": sys.version.split()[0], "executable": sys.executable, "modules": {}}',
    'for name in ["torch", "diffusers", "transformers", "safetensors", "accelerate", "torch_directml"]:',
    '    try:',
    '        mod = __import__(name)',
    '        info["modules"][name] = getattr(mod, "__version__", "installed")',
    '    except Exception:',
    '        info["modules"][name] = None',
    'info["cuda"] = False',
    'info["rocm"] = False',
    'info["xpu"] = False',
    'info["directml"] = False',
    'info["mps"] = False',
    'if info["modules"]["torch"]:',
    '    import torch',
    '    hip = getattr(getattr(torch, "version", None), "hip", None)',
    '    cuda_avail = bool(torch.cuda.is_available())',
    '    info["rocm"] = bool(cuda_avail and hip)',
    '    info["cuda"] = bool(cuda_avail and not hip)',
    '    info["xpu"] = bool(hasattr(torch, "xpu") and torch.xpu.is_available())',
    '    info["mps"] = bool(hasattr(torch.backends, "mps") and torch.backends.mps.is_available())',
    'if info["modules"].get("torch_directml"):',
    '    try:',
    '        import torch_directml',
    '        info["directml"] = int(torch_directml.device_count()) > 0',
    '    except Exception:',
    '        info["directml"] = False',
    'print(json.dumps(info))',
  ].join('\n');
  const result = spawnSync(pythonBin, ['-c', script], { encoding: 'utf8', timeout: 15000, windowsHide: true });
  if (result.error || result.status !== 0) return null;
  try { return JSON.parse(String(result.stdout || '').trim()); } catch { return null; }
}

async function checkWritableDir(dirPath) {
  try {
    await fs.mkdir(dirPath, { recursive: true });
    const probe = path.join(dirPath, `.multiai-write-probe-${process.pid}`);
    await fs.writeFile(probe, 'ok', 'utf8');
    await fs.unlink(probe);
    return { path: dirPath, writable: true };
  } catch (error) {
    return { path: dirPath, writable: false, error: error.message };
  }
}

export async function runWindowsRuntimeDiagnostics({ root = process.cwd() } = {}) {
  const policy = evaluateWindowsPolicy();
  const installerFiles = {};
  for (const rel of ['Instalar-MultiAI-Windows.ps1', 'Iniciar-MultiAI-Windows.bat', 'scripts/setup-libras-environment.ps1']) {
    try {
      await fs.access(path.join(root, rel));
      installerFiles[rel] = true;
    } catch {
      installerFiles[rel] = false;
    }
  }
  const pythonCandidates = [process.env.MULTIAI_PYTHON, process.platform === 'win32' ? 'python' : 'python3', 'py'].filter(Boolean);
  let python = null;
  for (const candidate of pythonCandidates) {
    const probed = probePythonRuntime(candidate);
    if (probed) { python = probed; break; }
  }
  const tools = {
    ffmpeg: probeCommand('ffmpeg', ['-version']),
    ffprobe: probeCommand('ffprobe', ['-version']),
    llamaServer: probeCommand(process.env.MULTIAI_LLAMA_SERVER_PATH || 'llama-server', ['--version']),
  };
  const modelsRoot = path.resolve(process.env.MULTIAI_MODELS_PATH || path.join(root, 'data', 'models'));
  const dataRoot = path.resolve(path.join(root, 'data'));
  const directories = {
    data: await checkWritableDir(dataRoot),
    models: await checkWritableDir(modelsRoot),
  };
  return {
    checkedAt: new Date().toISOString(),
    policy,
    installerFiles,
    python,
    tools,
    directories,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const report = await runWindowsRuntimeDiagnostics();
  if (process.argv.includes('--json')) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    process.stdout.write(`MultiAI Film Studio — Diagnóstico Windows / Runtime\n`);
    process.stdout.write(`Plataforma: ${report.policy.osName || report.policy.platform} (${report.policy.arch}) | Suporte: ${report.policy.supportLevel}\n`);
    process.stdout.write(`Node.js: ${report.policy.nodeVersion} | Local permitido: ${report.policy.localAllowed ? 'sim' : 'não'}\n`);
    process.stdout.write(`Python: ${report.python ? report.python.python + ' (torch=' + (report.python.modules.torch || 'ausente') + ', cuda=' + report.python.cuda + ')' : 'não detectado'}\n`);
    process.stdout.write(`Ferramentas: ffmpeg=${report.tools.ffmpeg.available} ffprobe=${report.tools.ffprobe.available} llama-server=${report.tools.llamaServer.available}\n`);
    process.stdout.write(`Diretórios graváveis: data=${report.directories.data.writable} models=${report.directories.models.writable}\n`);
    for (const w of report.policy.warnings) process.stdout.write(`AVISO: ${w}\n`);
    for (const b of report.policy.blockers) process.stdout.write(`BLOQUEIO: ${b}\n`);
  }
  if (!report.policy.localAllowed) process.exitCode = 1;
}

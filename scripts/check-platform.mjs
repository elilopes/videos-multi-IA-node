import os from 'node:os';

const nodeVersion = process.versions.node;
const [nodeMajor] = nodeVersion.split('.').map(Number);
const release = os.release();
const [osMajor, osMinor, osBuild] = release.split('.').map(Number);

function detectWindowsName() {
  if (osMajor === 6 && osMinor === 2) return 'Windows 8';
  if (osMajor === 6 && osMinor === 3) return 'Windows 8.1';
  if (osMajor === 10 && Number(osBuild) >= 22000) return 'Windows 11';
  if (osMajor === 10) return 'Windows 10';
  return `Windows (versão ${release})`;
}

const isWindows = process.platform === 'win32';
const osName = isWindows ? detectWindowsName() : os.type();
const isX64 = process.arch === 'x64';
const isExperimentalWindows = isWindows && osMajor === 6 && (osMinor === 2 || osMinor === 3);
const isWindows7 = isWindows && osMajor === 6 && osMinor === 1;
const isSupportedWindowsGeneration = isWindows && osMajor === 10;
const nodeIsSupported = nodeMajor >= 22;
const legacyOptIn = process.env.MULTIAI_ALLOW_LEGACY_WINDOWS === '1';
const legacyLocalAllowed = isExperimentalWindows && legacyOptIn && isX64 && nodeIsSupported;
const modernLocalAllowed = isSupportedWindowsGeneration && isX64 && nodeIsSupported;
const localModeSupported = !isWindows || modernLocalAllowed || legacyLocalAllowed;

const report = {
  operatingSystem: osName,
  platform: process.platform,
  osRelease: release,
  architecture: process.arch,
  nodeVersion,
  supportLevel: isExperimentalWindows ? 'experimental' : (isWindows7 ? 'unsupported' : 'supported'),
  executionModes: {
    local: modernLocalAllowed ? 'supported' : (legacyLocalAllowed ? 'experimental' : 'unsupported'),
    remoteBrowser: isExperimentalWindows || isWindows7 ? 'best-effort-only' : 'available',
  },
  reasons: [],
  recommendations: [],
};

if (!isX64) {
  report.reasons.push('Esta distribuição do MultiAI Film Studio exige Windows de 64 bits.');
}
if (isWindows7) {
  report.reasons.push('Windows 7 não faz parte da matriz de compatibilidade do MultiAI.');
  report.recommendations.push('Utilize Windows 8, Windows 8.1, Windows 10 ou Windows 11.');
}
if (isExperimentalWindows) {
  report.reasons.push('Windows 8/8.1 está em modo experimental; Node.js não oferece suporte oficial a essas versões do Windows.');
  if (!legacyOptIn) {
    report.recommendations.push('Para aceitar os riscos e habilitar o teste local, defina MULTIAI_ALLOW_LEGACY_WINDOWS=1 e NODE_SKIP_PLATFORM_CHECK=1 na sessão do terminal.');
  }
  report.recommendations.push('A compatibilidade de módulos nativos, TLS, ferramentas e recursos do sistema deve ser validada nesta máquina.');
  report.recommendations.push('Não utilize este modo para armazenar credenciais ou dados sensíveis em um sistema sem suporte de segurança.');
}
if (isExperimentalWindows && legacyOptIn && !nodeIsSupported) {
  report.reasons.push('O modo experimental requer Node.js 22 ou superior.');
}
if (isWindows && osMajor === 10 && !nodeIsSupported) {
  report.reasons.push('O modo local requer Node.js 22 ou superior.');
  report.recommendations.push('Instale uma versão x64 atual do Node.js LTS e execute novamente o diagnóstico.');
}
if (isWindows && osMajor !== 10 && !isExperimentalWindows && !isWindows7) {
  report.reasons.push('Esta versão do Windows não está na matriz validada para execução local.');
}

if (process.argv.includes('--json')) {
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} else {
  process.stdout.write('MultiAI Film Studio - diagnóstico de plataforma\n');
  process.stdout.write(`Sistema: ${report.operatingSystem}\nArquitetura: ${report.architecture}\nNode.js: ${nodeVersion}\n`);
  process.stdout.write(`Nível de suporte: ${report.supportLevel}\nModo local: ${report.executionModes.local}\nModo servidor via navegador: ${report.executionModes.remoteBrowser}\n`);
  for (const reason of report.reasons) process.stdout.write(`AVISO: ${reason}\n`);
  for (const recommendation of report.recommendations) process.stdout.write(`RECOMENDAÇÃO: ${recommendation}\n`);
}

if (!localModeSupported) process.exitCode = 1;

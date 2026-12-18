import os from 'node:os';

const nodeVersion = process.versions.node;
const [nodeMajor] = nodeVersion.split('.').map(Number);
const release = os.release();
const [osMajor, osMinor, osBuild] = release.split('.').map(Number);

function detectWindowsName() {
  if (osMajor === 6 && osMinor === 1) return 'Windows 7';
  if (osMajor === 6 && osMinor === 2) return 'Windows 8';
  if (osMajor === 6 && osMinor === 3) return 'Windows 8.1';
  if (osMajor === 10 && Number(osBuild) >= 22000) return 'Windows 11';
  if (osMajor === 10) return 'Windows 10';
  return `Windows (versão ${release})`;
}

const isWindows = process.platform === 'win32';
const osName = isWindows ? detectWindowsName() : os.type();
const isX64 = process.arch === 'x64';
const isLegacyWindows = isWindows && osMajor === 6 && osMinor <= 3;
const isSupportedWindowsGeneration = isWindows && osMajor === 10;
const nodeIsSupported = nodeMajor >= 22;
const localModeSupported = !isWindows || (isX64 && isSupportedWindowsGeneration && nodeIsSupported);

const report = {
  operatingSystem: osName,
  platform: process.platform,
  osRelease: release,
  architecture: process.arch,
  nodeVersion,
  executionModes: {
    local: localModeSupported ? 'supported' : 'unsupported',
    remoteBrowser: isLegacyWindows ? 'best-effort-only' : 'available',
  },
  reasons: [],
  recommendations: [],
};

if (!isX64) {
  report.reasons.push('Esta distribuição do MultiAI Film Studio exige Windows de 64 bits.');
}
if (isLegacyWindows) {
  report.reasons.push('Windows 7, Windows 8 e Windows 8.1 não possuem runtime Node.js moderno com suporte oficial.');
  report.recommendations.push('Use o modo servidor em uma máquina atualizada e acesse por um navegador moderno em outro dispositivo.');
  report.recommendations.push('O acesso por navegadores instalados nesses Windows antigos é apenas experimental e não é recomendado para credenciais ou dados sensíveis.');
}
if (isWindows && osMajor === 10 && !nodeIsSupported) {
  report.reasons.push('O modo local requer Node.js 22 ou superior.');
  report.recommendations.push('Instale uma versão x64 atual do Node.js LTS e execute novamente o diagnóstico.');
}
if (isWindows && osMajor !== 10 && !isLegacyWindows) {
  report.reasons.push('Esta versão do Windows não está na matriz validada para execução local.');
}

if (process.argv.includes('--json')) {
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} else {
  process.stdout.write('MultiAI Film Studio - diagnóstico de plataforma\n');
  process.stdout.write(`Sistema: ${report.operatingSystem}\nArquitetura: ${report.architecture}\nNode.js: ${nodeVersion}\n`);
  process.stdout.write(`Modo local: ${report.executionModes.local}\nModo servidor via navegador: ${report.executionModes.remoteBrowser}\n`);
  for (const reason of report.reasons) process.stdout.write(`AVISO: ${reason}\n`);
  for (const recommendation of report.recommendations) process.stdout.write(`RECOMENDAÇÃO: ${recommendation}\n`);
}

if (!localModeSupported) process.exitCode = 1;

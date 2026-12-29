import { spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SUITES = [
  'server/video-capabilities.test.mjs',
  'server/video-jobs.test.mjs',
  'server/aggregator-adapters.test.mjs',
  'server/video-orchestrator.test.mjs',
  'server/provider-continuity.test.mjs',
  'server/external-api.test.mjs',
  'server/external-video-homologation.test.mjs',
];

const testRun = spawnSync(process.execPath, ['--test', ...SUITES], {
  cwd: ROOT,
  encoding: 'utf8',
  windowsHide: true,
});

process.stdout.write(testRun.stdout || '');
process.stderr.write(testRun.stderr || '');

const vaultPath = path.resolve(process.env.MULTIAI_SECRET_STORE_PATH || path.join(ROOT, 'data', 'provider-secrets.enc.json'));
let configuredKeys = [];
try {
  const vault = JSON.parse(await fs.readFile(vaultPath, 'utf8'));
  configuredKeys = ['kling', 'veo', 'runway', 'openai', 'byteplus', 'minimax', 'replicate', 'fal'].filter(id => Boolean(vault[id]));
} catch {}

const driveClientConfigured = Boolean(String(process.env.VITE_GOOGLE_DRIVE_CLIENT_ID || '').trim());

const summary = {
  checkedAt: new Date().toISOString(),
  contractSuitesExitCode: testRun.status ?? 1,
  suitesExecuted: SUITES,
  liveCredentialsPresentInVault: configuredKeys,
  liveApiExecutionNote: configuredKeys.length
    ? 'Credenciais encontradas no cofre para: ' + configuredKeys.join(', ') + '. Nenhuma geração paga externa foi disparada automaticamente neste script.'
    : 'Nenhuma credencial de provedor de vídeo encontrada no cofre local; a homologação automática cobriu contratos HTTP, orquestração, fallback, cancelamento, custos, concorrência e ingestão de mídia em ambiente isolado.',
  googleDriveClientConfigured: driveClientConfigured,
};

process.stdout.write('\n=== Resumo de Homologação de Vídeo Externo ===\n' + JSON.stringify(summary, null, 2) + '\n');
if ((testRun.status ?? 1) !== 0) process.exit(testRun.status ?? 1);

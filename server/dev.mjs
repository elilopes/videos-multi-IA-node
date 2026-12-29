import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { access, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apiHost = process.env.MULTIAI_API_HOST || '127.0.0.1';
const apiPort = Number(process.env.MULTIAI_API_PORT || 8787);
const appOrigin = process.env.APP_ORIGIN || process.env.APP_URL || 'http://localhost:3000';
const envPath = path.join(root, '.env');
try {
  await access(envPath);
} catch {
  const generatedPassword = randomBytes(24).toString('base64url');
  const contents = [
    'NODE_ENV=development',
    'HOST=' + apiHost,
    'PORT=' + apiPort,
    'APP_ORIGIN=' + appOrigin,
    'MULTIAI_LOGIN_PASSWORD=' + generatedPassword,
    'MULTIAI_API_SESSION=' + randomBytes(48).toString('hex'),
    'MULTIAI_MASTER_KEY=' + randomBytes(32).toString('hex'),
    'MULTIAI_SECRET_STORE_PATH=./data/provider-secrets.enc.json',
    '',
  ].join('\n');
  await writeFile(envPath, contents, { mode: 0o600, flag: 'wx' });
  process.stdout.write('\nArquivo .env criado com segredos aleatórios.\n');
  process.stdout.write('Senha inicial do backend (guarde-a; não será exibida novamente): ' + generatedPassword + '\n\n');
}

function waitForPort(host, port, timeoutMs = 5000) {
  const startedAt = Date.now();
  return new Promise(resolve => {
    const attempt = () => {
      const socket = net.createConnection({ host, port });
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() - startedAt >= timeoutMs) return resolve(false);
        setTimeout(attempt, 100);
      });
    };
    attempt();
  });
}

const backendEnv = {
  ...process.env,
  HOST: apiHost,
  PORT: String(apiPort),
  APP_ORIGIN: appOrigin,
};
const children = [];
let shuttingDown = false;
function stop(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) if (child.exitCode === null) child.kill();
  process.exitCode = code;
}
function track(child) {
  children.push(child);
  child.on('error', error => { process.stderr.write(String(error) + '\n'); stop(1); });
  child.on('exit', code => { if (!shuttingDown) stop(code || 0); });
  return child;
}

track(spawn(process.execPath, ['server/index.mjs'], { cwd: root, stdio: 'inherit', env: backendEnv }));
await waitForPort(apiHost, apiPort, 5000);
if (!shuttingDown) {
  track(spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '0.0.0.0', '--port', '3000'], { cwd: root, stdio: 'inherit', env: process.env }));
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

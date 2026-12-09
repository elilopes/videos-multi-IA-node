import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { access, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(root, '.env');
try {
  await access(envPath);
} catch {
  const generatedPassword = randomBytes(24).toString('base64url');
  const contents = [
    'NODE_ENV=development',
    'HOST=127.0.0.1',
    'PORT=8787',
    'APP_ORIGIN=http://localhost:3000',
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
const children = [
  spawn(process.execPath, ['server/index.mjs'], { cwd: root, stdio: 'inherit', env: process.env }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '0.0.0.0', '--port', '3000'], { cwd: root, stdio: 'inherit', env: process.env }),
];
let shuttingDown = false;
function stop(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) if (child.exitCode === null) child.kill();
  process.exitCode = code;
}
for (const child of children) {
  child.on('error', error => { process.stderr.write(String(error) + '\n'); stop(1); });
  child.on('exit', code => { if (!shuttingDown) stop(code || 0); });
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

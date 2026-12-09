import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

test('Node web vault authenticates sessions and encrypts provider credentials', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-vault-test-'));
  const port = 19000 + Math.floor(Math.random() * 10000);
  const origin = 'http://127.0.0.1:' + port;
  const password = 'test-password-long-enough';
  const vaultPath = path.join(dir, 'vault.enc.json');
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: String(port),
      APP_ORIGIN: origin,
      MULTIAI_LOGIN_PASSWORD: password,
      MULTIAI_API_SESSION: randomBytes(48).toString('hex'),
      MULTIAI_MASTER_KEY: randomBytes(32).toString('hex'),
      MULTIAI_SECRET_STORE_PATH: vaultPath,
    },
    stdio: 'ignore',
  });
  const headers = { origin, 'sec-fetch-site': 'same-origin' };
  let cookie = '';
  try {
    let ready = false;
    for (let i = 0; i < 50; i++) {
      try {
        const health = await fetch(origin + '/api/health', { headers });
        if (health.ok) { ready = true; break; }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(ready, true, 'backend should start');

    const denied = await fetch(origin + '/api/provider-credentials/openai', { headers });
    assert.equal(denied.status, 401);

    const login = await fetch(origin + '/api/session', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    assert.equal(login.status, 200);
    cookie = (login.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(cookie.includes('multiai_session='));

    const apiKey = 'sk-test-never-store-in-browser';
    const save = await fetch(origin + '/api/provider-credentials/openai', {
      method: 'PUT',
      headers: { ...headers, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ apiKey }),
    });
    assert.equal(save.status, 200);
    const stored = await readFile(vaultPath, 'utf8');
    assert.equal(stored.includes(apiKey), false, 'vault file must not contain plaintext API key');

    const status = await fetch(origin + '/api/provider-credentials/openai', { headers: { ...headers, cookie } });
    assert.deepEqual(await status.json(), { configured: true });

    const remove = await fetch(origin + '/api/provider-credentials/openai', {
      method: 'DELETE', headers: { ...headers, cookie },
    });
    assert.equal(remove.status, 200);
    const after = await fetch(origin + '/api/provider-credentials/openai', { headers: { ...headers, cookie } });
    assert.deepEqual(await after.json(), { configured: false });

    const badOrigin = await fetch(origin + '/api/session', {
      method: 'POST',
      headers: { origin: 'https://attacker.invalid', 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    assert.equal(badOrigin.status, 403);
  } finally {
    child.kill('SIGTERM');
    await rm(dir, { recursive: true, force: true });
  }
});

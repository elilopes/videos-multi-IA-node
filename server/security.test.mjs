import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, generateKeyPairSync } from 'node:crypto';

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
      MULTIAI_LOGIN_CONFIG_PATH: path.join(dir, 'login-password.json'),
      MULTIAI_API_SESSION: randomBytes(48).toString('hex'),
      MULTIAI_MASTER_KEY: randomBytes(32).toString('hex'),
      MULTIAI_SECRET_STORE_PATH: vaultPath,
      MULTIAI_VIDEO_JOBS_PATH: path.join(dir, 'jobs.json'),
    },
    stdio: ['ignore','pipe','pipe'],
  });
  let startupOutput='';
  child.stdout.on('data',chunk=>startupOutput+=chunk.toString());
  child.stderr.on('data',chunk=>startupOutput+=chunk.toString());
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
    assert.equal(ready, true, 'backend should start: '+startupOutput);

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

    const runwayKey = 'runway-test-key-encrypted';
    const runwayBaseUrl = 'https://api.dev.runwayml.com/v1';
    const runwaySave = await fetch(origin + '/api/provider-credentials/runway', {
      method: 'PUT',
      headers: { ...headers, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ apiKey: runwayKey, baseUrl: runwayBaseUrl, model: 'Gen-4.5' }),
    });
    assert.equal(runwaySave.status, 200);
    const runwayStatus = await fetch(origin + '/api/provider-credentials/runway', { headers: { ...headers, cookie } });
    assert.deepEqual(await runwayStatus.json(), { configured: true, baseUrl: runwayBaseUrl, model: 'Gen-4.5' });
    const unsafeEndpoint = await fetch(origin + '/api/provider-credentials/runway', {
      method: 'PUT',
      headers: { ...headers, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ apiKey: runwayKey, baseUrl: 'https://attacker.invalid', model: 'Gen-4.5' }),
    });
    assert.equal(unsafeEndpoint.status, 400, 'provider endpoint must not allow arbitrary external hosts');
    const storedWithRunway = await readFile(vaultPath, 'utf8');
    assert.equal(storedWithRunway.includes(runwayKey), false, 'Runway API key must remain encrypted');

    const status = await fetch(origin + '/api/provider-credentials/openai', { headers: { ...headers, cookie } });
    assert.deepEqual(await status.json(), { configured: true });

    const remove = await fetch(origin + '/api/provider-credentials/openai', {
      method: 'DELETE', headers: { ...headers, cookie },
    });
    assert.equal(remove.status, 200);
    const after = await fetch(origin + '/api/provider-credentials/openai', { headers: { ...headers, cookie } });
    assert.deepEqual(await after.json(), { configured: false });

    const klingSave = await fetch(origin + '/api/provider-credentials/kling', {
      method: 'PUT',
      headers: { ...headers, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'kling-ak-sk', accessKey: 'test-access-id', secretKey: 'test-secret-key' }),
    });
    assert.equal(klingSave.status, 200, 'Kling legacy Access Key + Secret Key should be accepted');
    const { privateKey: googlePrivateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const googleServiceAccount = {
      type: 'service_account',
      project_id: 'test-project-123',
      private_key_id: 'test-key-id',
      private_key: googlePrivateKey.export({ type: 'pkcs8', format: 'pem' }),
      client_email: 'video-worker@test-project-123.iam.gserviceaccount.com',
      token_uri: 'https://oauth2.googleapis.com/token',
    };
    const veoSave = await fetch(origin + '/api/provider-credentials/veo', {
      method: 'PUT',
      headers: { ...headers, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ serviceAccount: googleServiceAccount, location: 'us-central1' }),
    });
    assert.equal(veoSave.status, 200, 'Google service-account JSON should be accepted');
    const veoStatus = await fetch(origin + '/api/provider-credentials/veo', { headers: { ...headers, cookie } });
    assert.deepEqual(await veoStatus.json(), { configured: true });
    const secureVault = await readFile(vaultPath, 'utf8');
    assert.equal(secureVault.includes('test-access-id'), false, 'Kling Access Key must not be stored in plaintext');
    assert.equal(secureVault.includes('test-secret-key'), false, 'Kling Secret Key must not be stored in plaintext');
    assert.equal(secureVault.includes(googleServiceAccount.client_email), false, 'Service account identity must be encrypted');
    assert.equal(secureVault.includes('BEGIN PRIVATE KEY'), false, 'Google private key must not be stored in plaintext');

    const invalidServiceAccount = await fetch(origin + '/api/provider-credentials/veo', {
      method: 'PUT',
      headers: { ...headers, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ serviceAccount: { type: 'user', project_id: 'bad' }, location: 'us-central1' }),
    });
    assert.equal(invalidServiceAccount.status, 400, 'non-service-account JSON must be rejected');

    const retiredCredential = await fetch(origin + '/api/comfyui/credential', {
      method: 'PUT',
      headers: { ...headers, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ apiKey: 'retired-workflow-test-key-never-store' }),
    });
    assert.ok([404, 410].includes(retiredCredential.status), 'retired external credential endpoint must remain unavailable');
    const retiredProxy = await fetch(origin + '/api/comfyui/proxy/upload/image', {
      method: 'POST',
      headers: { ...headers, cookie, 'content-type': 'application/json' },
      body: new FormData(),
    });
    assert.ok([404, 410].includes(retiredProxy.status), 'retired external proxy endpoint must remain unavailable');

    const retiredWorkflowValidation = await fetch(origin + '/api/video-restoration-dependencies/validate-workflow', {
      method: 'POST',
      headers: { ...headers, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ workflow: { nodes: [] } }),
    });
    assert.equal(retiredWorkflowValidation.status, 404, 'retired external workflow validation endpoint must remain unavailable');
    const retiredPipelineValidation = await fetch(origin + '/api/video-restoration-dependencies/validate-pipeline', {
      method: 'POST',
      headers: { ...headers, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ workflow: { nodes: [] } }),
    });
    assert.equal(retiredPipelineValidation.status, 404, 'retired external pipeline validation endpoint must remain unavailable');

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

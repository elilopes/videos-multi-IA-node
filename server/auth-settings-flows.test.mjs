import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

test('Auth, password change, recovery vault and Google OAuth configuration endpoints work end-to-end', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-auth-flows-'));
  const port = 20000 + Math.floor(Math.random() * 10000);
  const origin = 'http://127.0.0.1:' + port;
  const vaultPath = path.join(dir, 'vault.enc.json');
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: String(port),
      APP_ORIGIN: origin,
      MULTIAI_LOGIN_PASSWORD: '',
      MULTIAI_LOGIN_CONFIG_PATH: path.join(dir, 'login-password.json'),
      MULTIAI_LOGIN_RESET_PATH: path.join(dir, 'login-reset.json'),
      MULTIAI_API_SESSION: randomBytes(48).toString('hex'),
      MULTIAI_MASTER_KEY: randomBytes(32).toString('hex'),
      MULTIAI_SECRET_STORE_PATH: vaultPath,
      MULTIAI_VIDEO_JOBS_PATH: path.join(dir, 'jobs.json'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let startupOutput = '';
  child.stdout.on('data', chunk => { startupOutput += chunk.toString(); });
  child.stderr.on('data', chunk => { startupOutput += chunk.toString(); });
  const headers = { origin, 'sec-fetch-site': 'same-origin' };

  try {
    let ready = false;
    for (let i = 0; i < 50; i++) {
      try {
        const health = await fetch(origin + '/api/health', { headers });
        if (health.ok) { ready = true; break; }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(ready, true, 'backend should start: ' + startupOutput);

    // 1. Initial setup status -> setupRequired: true
    const initialStatus = await fetch(origin + '/api/session/status', { headers });
    assert.equal(initialStatus.status, 200);
    assert.deepEqual(await initialStatus.json(), { configured: false, authenticated: false, setupRequired: true });

    // 2. First-run password setup creates session
    const initialPass = 'InitialPass!2026';
    const setupRes = await fetch(origin + '/api/session/setup', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ password: initialPass }),
    });
    assert.equal(setupRes.status, 200);
    let cookie = (setupRes.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(cookie.includes('multiai_session='));

    const postSetupStatus = await fetch(origin + '/api/session/status', { headers: { ...headers, cookie } });
    assert.deepEqual(await postSetupStatus.json(), { configured: true, authenticated: true, setupRequired: false });

    // 3. Duplicate setup must be rejected
    const dupSetup = await fetch(origin + '/api/session/setup', {
      method: 'POST',
      headers: { ...headers, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'AnotherPassword123' }),
    });
    assert.equal(dupSetup.status, 409);

    // 4. Password rotation validates current password and updates credential
    const wrongCurrent = await fetch(origin + '/api/session/password', {
      method: 'PUT',
      headers: { ...headers, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'wrong-password', newPassword: 'NewStrongPass!2026' }),
    });
    assert.equal(wrongCurrent.status, 401);

    const nextPass = 'UpdatedPass!2026';
    const rotateRes = await fetch(origin + '/api/session/password', {
      method: 'PUT',
      headers: { ...headers, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ currentPassword: initialPass, newPassword: nextPass }),
    });
    assert.equal(rotateRes.status, 200);
    cookie = (rotateRes.headers.get('set-cookie') || '').split(';')[0];

    // 5. Logout and verify old password fails while new password succeeds
    const logoutRes = await fetch(origin + '/api/session', { method: 'DELETE', headers: { ...headers, cookie } });
    assert.equal(logoutRes.status, 200);

    const oldLogin = await fetch(origin + '/api/session', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ password: initialPass }),
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await fetch(origin + '/api/session', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ password: nextPass }),
    });
    assert.equal(newLogin.status, 200);
    cookie = (newLogin.headers.get('set-cookie') || '').split(';')[0];

    // 6. Password recovery vault configuration (encrypted, secrets never returned)
    const resendKey = 're_test_secret_never_leaked_123';
    const saveRecovery = await fetch(origin + '/api/session/recovery/config', {
      method: 'PUT',
      headers: { ...headers, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        resendApiKey: resendKey,
        resendFrom: 'Studio <noreply@example.com>',
        recoveryEmail: 'admin@example.com',
      }),
    });
    assert.equal(saveRecovery.status, 200);
    const getRecovery = await fetch(origin + '/api/session/recovery/config', { headers: { ...headers, cookie } });
    const recoveryJson = await getRecovery.json();
    assert.equal(recoveryJson.resendConfigured, true);
    assert.equal(recoveryJson.recoveryEmail, 'admin@example.com');
    assert.equal('resendApiKey' in recoveryJson, false);

    const publicMethods = await fetch(origin + '/api/session/recovery/methods', { headers });
    assert.deepEqual(await publicMethods.json(), { resendConfigured: true, smtpConfigured: false });

    const rawVaultRecovery = await readFile(vaultPath, 'utf8');
    assert.equal(rawVaultRecovery.includes(resendKey), false);

    const delRecovery = await fetch(origin + '/api/session/recovery/config', { method: 'DELETE', headers: { ...headers, cookie } });
    assert.equal(delRecovery.status, 200);

    // 7. Google OAuth settings configuration & authorize start URL
    const googleSecret = 'GOCSPX-test-secret-do-not-leak';
    const googleClientId = '1234567890-test.apps.googleusercontent.com';
    const saveGoogle = await fetch(origin + '/api/auth/google/config', {
      method: 'PUT',
      headers: { ...headers, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ clientId: googleClientId, clientSecret: googleSecret, allowedEmail: 'admin@example.com' }),
    });
    assert.equal(saveGoogle.status, 200);

    const googleStatus = await fetch(origin + '/api/auth/google/status', { headers });
    assert.deepEqual(await googleStatus.json(), { configured: true });

    const googleStart = await fetch(origin + '/api/auth/google/start', { headers });
    assert.equal(googleStart.status, 200);
    const startPayload = await googleStart.json();
    assert.ok(startPayload.url.startsWith('https://accounts.google.com/o/oauth2/v2/auth?'));
    assert.ok(startPayload.url.includes(encodeURIComponent(googleClientId)));
    assert.ok((googleStart.headers.get('set-cookie') || '').includes('multiai_google_state='));

    const rawVaultGoogle = await readFile(vaultPath, 'utf8');
    assert.equal(rawVaultGoogle.includes(googleSecret), false);

    const delGoogle = await fetch(origin + '/api/auth/google/config', { method: 'DELETE', headers: { ...headers, cookie } });
    assert.equal(delGoogle.status, 200);
    const googleStatusAfter = await fetch(origin + '/api/auth/google/status', { headers });
    assert.deepEqual(await googleStatusAfter.json(), { configured: false });
  } finally {
    child.kill('SIGTERM');
    await new Promise(resolve => child.once('exit', resolve));
    await rm(dir, { recursive: true, force: true });
  }
});

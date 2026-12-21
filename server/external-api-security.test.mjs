import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createExternalApiSecurity } from './external-api-security.mjs';

const scopes = ['projects:read', 'generation:create'];
const projectAccess = { project_alpha: ['read'], project_beta: ['read', 'write'] };

test('external client tokens are returned once and only hashes are persisted', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-api-auth-'));
  const storePath = path.join(dir, 'clients.json');
  try {
    const security = createExternalApiSecurity({ storePath });
    const created = await security.createClient({ name: 'Mobile App', scopes, projectAccess });
    assert.match(created.token, /^mfs_[A-Za-z0-9_-]{40,}$/);
    const stored = await readFile(storePath, 'utf8');
    assert.equal(stored.includes(created.token), false);
    assert.equal(stored.includes('tokenHash'), true);

    const principal = await security.authenticateClient({ headers: { authorization: 'Bearer ' + created.token } });
    assert.equal(principal.clientId, created.clientId);
    assert.deepEqual(principal.scopes, scopes);
    assert.equal(await security.authenticateClient({ headers: {} }), null);
    assert.equal(await security.authenticateClient({ headers: { authorization: 'Bearer mfs_invalidtoken' } }), null);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('project ACL is isolated and write grants read but read does not grant write', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-api-acl-'));
  try {
    const security = createExternalApiSecurity({ storePath: path.join(dir, 'clients.json') });
    const created = await security.createClient({ name: 'Scoped Client', scopes, projectAccess });
    const principal = await security.authenticateClient({ headers: { authorization: 'Bearer ' + created.token } });
    assert.equal(await security.authorizeProject(principal, 'project_alpha', 'read'), true);
    assert.equal(await security.authorizeProject(principal, 'project_alpha', 'write'), false);
    assert.equal(await security.authorizeProject(principal, 'project_beta', 'write'), true);
    assert.equal(await security.authorizeProject(principal, 'project_beta', 'read'), true);
    assert.equal(await security.authorizeProject(principal, 'project_other', 'read'), false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('project ACL grants are restricted to projects:write and persist across reload', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-api-acl-grant-'));
  const storePath = path.join(dir, 'clients.json');
  try {
    const security = createExternalApiSecurity({ storePath });
    const created = await security.createClient({ name: 'Project Creator', scopes: ['projects:write'], projectAccess: {} });
    const principal = await security.authenticateClient({ headers: { authorization: 'Bearer ' + created.token } });
    const grant = await security.grantProjectAccess(principal, 'created_project', ['read', 'write']);
    assert.deepEqual(grant.actions, ['read', 'write']);
    assert.equal(await security.authorizeProject(principal, 'created_project', 'write'), true);
    const restored = createExternalApiSecurity({ storePath });
    assert.equal(await restored.authorizeProject(principal, 'created_project', 'read'), true);

    const readOnly = await security.createClient({ name: 'Read Only', scopes: ['projects:read'], projectAccess: {} });
    const readPrincipal = await security.authenticateClient({ headers: { authorization: 'Bearer ' + readOnly.token } });
    await assert.rejects(() => security.grantProjectAccess(readPrincipal, 'created_project', ['read']), error => error.status === 403);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('revocation and rotation invalidate old tokens and survive reload', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-api-rotate-'));
  const storePath = path.join(dir, 'clients.json');
  try {
    const security = createExternalApiSecurity({ storePath });
    const created = await security.createClient({ name: 'Rotating Client', scopes, projectAccess });
    const rotated = await security.rotateClient(created.clientId);
    assert.notEqual(rotated.token, created.token);
    assert.equal(await security.authenticateClient({ headers: { authorization: 'Bearer ' + created.token } }), null);
    const reloaded = createExternalApiSecurity({ storePath });
    assert.equal((await reloaded.authenticateClient({ headers: { authorization: 'Bearer ' + rotated.token } })).clientId, created.clientId);
    assert.equal(await reloaded.revokeClient(created.clientId), true);
    assert.equal(await createExternalApiSecurity({ storePath }).authenticateClient({ headers: { authorization: 'Bearer ' + rotated.token } }), null);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('rate limit is applied per external client', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-api-rate-'));
  try {
    const security = createExternalApiSecurity({ storePath: path.join(dir, 'clients.json'), rateLimit: 1, rateWindowMs: 60_000 });
    const created = await security.createClient({ name: 'Rate Limited', scopes, projectAccess });
    const req = { headers: { authorization: 'Bearer ' + created.token } };
    assert.ok(await security.authenticateClient(req));
    await assert.rejects(() => security.authenticateClient(req), error => error.status === 429 && error.code === 'rate_limit_exceeded');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('invalid scopes and project ACL are rejected', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-api-invalid-'));
  try {
    const security = createExternalApiSecurity({ storePath: path.join(dir, 'clients.json') });
    await assert.rejects(() => security.createClient({ name: 'Bad', scopes: ['admin:*'], projectAccess }));
    await assert.rejects(() => security.createClient({ name: 'Bad', scopes, projectAccess: { '../escape': ['read'] } }));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('expired credentials are rejected and malformed persisted records fail closed', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-api-expiry-'));
  const storePath = path.join(dir, 'clients.json');
  try {
    let current = 1_000;
    const security = createExternalApiSecurity({ storePath, clock: () => current });
    const created = await security.createClient({
      name: 'Temporary Client', scopes, projectAccess,
      expiresAt: new Date(2_000).toISOString(),
    });
    const req = { headers: { authorization: 'Bearer ' + created.token } };
    assert.ok(await security.authenticateClient(req));
    current = 2_001;
    assert.equal(await security.authenticateClient(req), null);

    await rm(storePath, { force: true });
    const malformed = {
      version: 1,
      clients: [{
        clientId: 'cli_' + 'a'.repeat(24),
        tokenHash: 'not-a-valid-sha256-hash',
        name: 'Corrupted',
        scopes: ['projects:read'],
        projectAccess: {},
        createdAt: new Date().toISOString(),
        expiresAt: null,
        revokedAt: null
      }]
    };
    const { writeFile } = await import('node:fs/promises');
    await writeFile(storePath, JSON.stringify(malformed));
    await assert.rejects(
      () => createExternalApiSecurity({ storePath }).listClients(),
      /Registro de cliente externo inválido/
    );
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('security configuration rejects unsafe rate-limit values', () => {
  assert.throws(() => createExternalApiSecurity({ storePath: '/tmp/clients.json', rateLimit: 0 }), /rateLimit/);
  assert.throws(() => createExternalApiSecurity({ storePath: '/tmp/clients.json', rateWindowMs: 10 }), /rateWindowMs/);
});

test('per-source route limit throttles unauthenticated attempts without trusting forwarded headers', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-api-ip-rate-'));
  try {
    const security = createExternalApiSecurity({
      storePath: path.join(dir, 'clients.json'),
      ipRateLimit: 1,
      rateLimit: 100,
      rateWindowMs: 60_000,
    });
    const req = {
      url: '/api/v1/providers',
      headers: { authorization: 'Bearer invalid', 'x-forwarded-for': '203.0.113.9' },
      socket: { remoteAddress: '192.0.2.10' },
    };
    assert.equal(await security.authenticateClient(req), null);
    await assert.rejects(
      () => security.authenticateClient(req),
      error => error.status === 429 && error.code === 'rate_limit_exceeded'
    );
    const otherRoute = { ...req, url: '/api/v1/health' };
    await assert.rejects(
      () => security.authenticateClient(otherRoute),
      error => error.status === 429 && error.code === 'rate_limit_exceeded'
    );
  } finally { await rm(dir, { recursive: true, force: true }); }
});

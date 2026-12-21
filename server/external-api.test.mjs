import test from 'node:test';
import assert from 'node:assert/strict';
import { createExternalApiFacade } from './external-api.mjs';
import { createExternalApiSecurity } from './external-api-security.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

function response() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    writeHead(status, headers) { this.statusCode = status; this.headers = headers; },
    end(value = '') { this.body = value; },
    json() { return JSON.parse(this.body); },
  };
}

function fixture(overrides = {}) {
  const principal = overrides.principal || { clientId: 'client-test', scopes: ['projects:read', 'context:read', 'providers:read', 'generation:estimate', 'generation:create', 'generation:read'] };
  const job = { id: '123e4567-e89b-42d3-a456-426614174000', projectId: 'project_1', videoId: 'video_1', status: 'queued', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
  const facade = createExternalApiFacade({
    authenticateClient: overrides.authenticateClient || (async () => principal),
    authorizeProject: overrides.authorizeProject || (async (_principal, projectId) => projectId === 'project_1'),
    projectData: {
      projectIds: () => ['project_1', 'project_2'],
      snapshot: projectId => ({ projectId, updatedAt: '2026-12-21T00:00:00.000Z', collections: { scenes: [{ id: 'scene_1' }], characters: [{ id: 'character_1' }] } }),
      timeline: (projectId, options) => ({ events: [], nextCursor: null, projectId, options }),
    },
    buildContext: input => ({ projectId: input.projectId, sceneId: input.sceneId, characterIds: input.characterIds, environmentId: input.environmentId }),
    videoOrchestrator: {
      enqueue: async input => ({ jobs: [{ ...job, projectId: input.projectId }], queuePosition: 1, plan: { selected: { providerId: 'veo', model: 'veo-3.1' }, fallback: null, estimatedCost: 0.25 } }),
      list: () => [job],
    },
    listVideoModelCapabilities: () => [{ providerId: 'veo', models: ['veo-3.1'] }],
    estimateVideoGeneration: input => ({ providerId: input.providerId, model: input.model, estimatedCost: 1 }),
  });
  return facade;
}

async function invoke(facade, method, path, body) {
  const req = { method, headers: {}, readJson: async () => body || {} };
  const res = response();
  await facade(req, res, new URL(path, 'http://localhost'));
  return res;
}

test('external facade requires explicit authentication and project authorization dependencies', () => {
  assert.throws(() => createExternalApiFacade({}), /authenticateClient and authorizeProject/);
});

test('health endpoint is public and reports v1', async () => {
  const res = await invoke(fixture(), 'GET', '/api/v1/health');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { status: 'ok', apiVersion: 'v1' });
});

test('project snapshot requires scope and project access', async () => {
  const ok = await invoke(fixture(), 'GET', '/api/v1/projects/project_1/snapshot');
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.json().projectId, 'project_1');

  const denied = await invoke(fixture({ authorizeProject: async () => false }), 'GET', '/api/v1/projects/project_1/snapshot');
  assert.equal(denied.statusCode, 404);
  assert.equal(denied.json().error.code, 'project_not_found');

  const noScope = await invoke(fixture({ principal: { clientId: 'limited', scopes: [] } }), 'GET', '/api/v1/projects/project_1/snapshot');
  assert.equal(noScope.statusCode, 403);
  assert.equal(noScope.json().error.code, 'insufficient_scope');
});

test('project listing filters by ACL and returns only collection counts', async () => {
  const res = await invoke(fixture(), 'GET', '/api/v1/projects');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().projects.map(item => item.projectId), ['project_1']);
  assert.equal(res.json().projects[0].collections.scenes, 1);
  assert.equal('events' in res.json().projects[0], false);
});

test('scene and character collection reads require project ACL', async () => {
  const scenes = await invoke(fixture(), 'GET', '/api/v1/projects/project_1/scenes');
  assert.equal(scenes.statusCode, 200);
  assert.deepEqual(scenes.json().scenes, [{ id: 'scene_1' }]);

  const characters = await invoke(fixture(), 'GET', '/api/v1/projects/project_1/characters');
  assert.equal(characters.statusCode, 200);
  assert.deepEqual(characters.json().characters, [{ id: 'character_1' }]);

  const denied = await invoke(fixture({ authorizeProject: async () => false }), 'GET', '/api/v1/projects/project_1/characters');
  assert.equal(denied.statusCode, 404);
});

test('context and timeline adapters validate bounded input', async () => {
  const context = await invoke(fixture(), 'POST', '/api/v1/projects/project_1/context', { sceneId: 'scene_1', characterIds: ['char_1'] });
  assert.equal(context.statusCode, 200);
  assert.deepEqual(context.json().context.characterIds, ['char_1']);

  const invalid = await invoke(fixture(), 'GET', '/api/v1/projects/project_1/timeline?limit=999');
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.json().error.code, 'invalid_limit');
});

test('generation adapter returns normalized jobs and never leaks internal payload', async () => {
  const res = await invoke(fixture(), 'POST', '/api/v1/generation/jobs', { projectId: 'project_1', videoId: 'video_1' });
  assert.equal(res.statusCode, 202);
  const data = res.json();
  assert.equal(data.jobs[0].id, '123e4567-e89b-42d3-a456-426614174000');
  assert.equal(data.jobs[0].status, 'queued');
  assert.equal(data.jobs[0].cancellable, false);
  assert.equal('payload' in data.jobs[0], false);
  assert.equal(data.selectedPlan.selected.providerId, 'veo');
});

test('invalid or unauthorized clients cannot read protected resources', async () => {
  const unauthenticated = await invoke(fixture({ authenticateClient: async () => null }), 'GET', '/api/v1/providers');
  assert.equal(unauthenticated.statusCode, 401);
  assert.equal(unauthenticated.json().error.code, 'unauthorized');

  const noProviderScope = await invoke(fixture({ principal: { clientId: 'client', scopes: [] } }), 'GET', '/api/v1/providers');
  assert.equal(noProviderScope.statusCode, 403);
});

test('external facade integrates bearer authentication, scopes and project ACL without workspace cookies', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-api-integration-'));
  try {
    const security = createExternalApiSecurity({ storePath: path.join(dir, 'clients.json'), rateLimit: 20 });
    const created = await security.createClient({
      name: 'Integration Client',
      scopes: ['projects:read'],
      projectAccess: { project_1: ['read'] },
    });
    const facade = createExternalApiFacade({
      authenticateClient: security.authenticateClient,
      authorizeProject: security.authorizeProject,
      projectData: {
        projectIds: () => ['project_1'],
        snapshot: projectId => ({ projectId, updatedAt: '2026-12-21T00:00:00.000Z', collections: {} }),
        timeline: () => ({ events: [], nextCursor: null }),
      },
      buildContext: () => ({}),
      videoOrchestrator: { enqueue: async () => ({ jobs: [], queuePosition: 0 }), list: () => [] },
      listVideoModelCapabilities: () => [],
      estimateVideoGeneration: () => ({}),
    });
    async function request(headers = {}, pathname = '/api/v1/projects/project_1/snapshot') {
      const res = response();
      await facade({ method: 'GET', headers }, res, new URL(pathname, 'http://localhost'), { readJson: async () => ({}) });
      return res;
    }
    const authorized = await request({ authorization: 'Bearer ' + created.token });
    assert.equal(authorized.statusCode, 200);
    assert.equal(authorized.json().projectId, 'project_1');

    const cookieOnly = await request({ cookie: 'multiai_session=workspace-session' });
    assert.equal(cookieOnly.statusCode, 401);

    const outsideAcl = await request({ authorization: 'Bearer ' + created.token }, '/api/v1/projects/project_2/snapshot');
    assert.equal(outsideAcl.statusCode, 404);

    const forbiddenScope = await request({ authorization: 'Bearer ' + created.token }, '/api/v1/providers');
    assert.equal(forbiddenScope.statusCode, 403);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('facade exposes rate-limit violations as normalized HTTP 429 responses', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-api-facade-rate-'));
  try {
    const security = createExternalApiSecurity({
      storePath: path.join(dir, 'clients.json'),
      rateLimit: 1,
      ipRateLimit: 20,
    });
    const created = await security.createClient({
      name: 'Rate Limited Integration',
      scopes: ['providers:read'],
      projectAccess: {},
    });
    const facade = createExternalApiFacade({
      authenticateClient: security.authenticateClient,
      authorizeProject: security.authorizeProject,
      projectData: { snapshot: () => ({}), timeline: () => ({ events: [] }) },
      buildContext: () => ({}),
      videoOrchestrator: { enqueue: async () => ({ jobs: [], queuePosition: 0 }), list: () => [] },
      listVideoModelCapabilities: () => [],
      estimateVideoGeneration: () => ({}),
    });
    const req = { method: 'GET', url: '/api/v1/providers', headers: { authorization: 'Bearer ' + created.token }, socket: { remoteAddress: '127.0.0.1' } };
    const first = response();
    await facade(req, first, new URL('http://localhost/api/v1/providers'), { readJson: async () => ({}) });
    assert.equal(first.statusCode, 200);
    const second = response();
    await facade(req, second, new URL('http://localhost/api/v1/providers'), { readJson: async () => ({}) });
    assert.equal(second.statusCode, 429);
    assert.equal(second.json().error.code, 'rate_limit_exceeded');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

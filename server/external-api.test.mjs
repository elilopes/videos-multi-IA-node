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
  const principal = overrides.principal || { clientId: 'client-test', scopes: ['projects:read', 'projects:write', 'context:read', 'providers:read', 'credentials:read', 'generation:estimate', 'generation:create', 'generation:read', 'media:read', 'media:write', 'postproduction:run'] };
  const job = { id: '123e4567-e89b-42d3-a456-426614174000', projectId: 'project_1', videoId: 'video_1', status: 'queued', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
  const facade = createExternalApiFacade({
    authenticateClient: overrides.authenticateClient || (async () => principal),
    authorizeProject: overrides.authorizeProject || (async (_principal, projectId) => projectId === 'project_1'),
    projectData: overrides.projectData || {
      projectIds: () => ['project_1', 'project_2'],
      snapshot: projectId => ({ projectId, updatedAt: '2026-12-21T00:00:00.000Z', collections: { projects: [{ id: projectId, name: 'Projeto ' + projectId, description: 'Descrição', archived: false }], scenes: [{ id: 'scene_1' }], characters: [{ id: 'character_1' }] } }),
      timeline: (projectId, options) => ({ events: [], nextCursor: null, projectId, options }),
      sync: async () => ({ accepted: 1 }),
    },
    buildContext: input => ({ projectId: input.projectId, sceneId: input.sceneId, characterIds: input.characterIds, environmentId: input.environmentId, includeContinuity: input.includeContinuity, includeReferenceImages: input.includeReferenceImages }),
    videoOrchestrator: {
      enqueue: async input => ({ jobs: [{ ...job, projectId: input.projectId }], queuePosition: 1, plan: { selected: { providerId: 'veo', model: 'veo-3.1' }, fallback: null, estimatedCost: 0.25 } }),
      list: () => [job],
    },
    listVideoModelCapabilities: () => [{ providerId: 'veo', model: 'veo-3.1', label: 'Veo 3.1', adapterReady: true }],
    listConfiguredProviders: overrides.listConfiguredProviders || (() => ['veo']),
    getProviderAccountStatuses: overrides.getProviderAccountStatuses || (async () => ({ providers: [{ providerId: 'veo', status: 'not_supported' }] })),
    listProviderCredentialMetadata: overrides.listProviderCredentialMetadata || (async () => [{ providerId: 'veo', configured: true, credentialType: 'google-service-account', region: 'us-central1', privateKey: 'never-return' }]),
    saveProviderCredential: overrides.saveProviderCredential || (async () => ({ configured: true })),
    deleteProviderCredential: overrides.deleteProviderCredential || (async () => {}),
    testProviderCredential: overrides.testProviderCredential || (async () => ({ status: 'not_supported', message: 'Not supported.' })),
    estimateVideoGeneration: input => ({ providerId: input.providerId, model: input.model, estimatedCost: 1 }),
    objectStorage: overrides.objectStorage,
    videoPostProduction: overrides.videoPostProduction,
  });
  return facade;
}

async function invoke(facade, method, path, body, io = {}) {
  const req = { method, headers: {}, readJson: async () => body || {} };
  const res = response();
  await facade(req, res, new URL(path, 'http://localhost'), { readJson: req.readJson, ...io });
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
  assert.equal(res.json().projects[0].name, 'Projeto project_1');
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

test('project creation grants the creating client read/write ACL and rolls back on grant failure', async () => {
  let removed = false;
  const facade = createExternalApiFacade({
    authenticateClient: async () => ({ clientId: 'client-writer', scopes: ['projects:write'] }),
    authorizeProject: async () => true,
    projectData: {
      projectIds: () => [],
      snapshot: () => ({ collections: {} }),
      timeline: () => ({ events: [] }),
      createProject: async ({ name, description, ownerClientId }) => ({ projectId: 'new_project', project: { id: 'new_project', name, description, ownerClientId } }),
      removeProject: async id => { removed = id === 'new_project'; },
    },
    buildContext: () => ({}),
    videoOrchestrator: { enqueue: async () => ({ jobs: [], queuePosition: 0 }), list: () => [] },
    listVideoModelCapabilities: () => [],
    estimateVideoGeneration: () => ({}),
  });
  const created = await invoke(facade, 'POST', '/api/v1/projects', { name: 'Novo projeto', description: 'Descrição' }, {
    grantProjectAccess: async (_principal, id, actions) => {
      assert.equal(id, 'new_project');
      assert.deepEqual(actions, ['read', 'write']);
    },
  });
  assert.equal(created.statusCode, 201);
  assert.equal(created.json().project.ownerClientId, 'client-writer');

  const deniedFacade = createExternalApiFacade({
    authenticateClient: async () => ({ clientId: 'client-writer', scopes: ['projects:write'] }),
    authorizeProject: async () => true,
    projectData: {
      projectIds: () => [],
      snapshot: () => ({ collections: {} }),
      timeline: () => ({ events: [] }),
      createProject: async () => ({ projectId: 'new_project', project: { id: 'new_project' } }),
      removeProject: async () => { removed = true; },
    },
    buildContext: () => ({}),
    videoOrchestrator: { enqueue: async () => ({ jobs: [], queuePosition: 0 }), list: () => [] },
    listVideoModelCapabilities: () => [],
    estimateVideoGeneration: () => ({}),
  });
  const failed = await invoke(deniedFacade, 'POST', '/api/v1/projects', { name: 'Rollback' }, {
    grantProjectAccess: async () => { throw Object.assign(new Error('ACL persistence failed'), { status: 500 }); },
  });
  assert.equal(failed.statusCode, 500);
  assert.equal(removed, true);
});

test('project metadata can be read and updated only with project ACL', async () => {
  let record = { id: 'project_1', name: 'Inicial', description: '', archived: false };
  const projectData = {
    projectIds: () => ['project_1'],
    snapshot: () => ({ projectId: 'project_1', updatedAt: '2026-12-21T00:00:00.000Z', collections: { projects: [record] } }),
    timeline: () => ({ events: [] }),
    sync: async ({ collections }) => { record = collections.projects[0]; return { accepted: 1 }; },
  };
  const reader = fixture({ projectData });
  const read = await invoke(reader, 'GET', '/api/v1/projects/project_1');
  assert.equal(read.statusCode, 200);
  assert.equal(read.json().project.name, 'Inicial');

  const writer = fixture({ principal: { clientId: 'writer', scopes: ['projects:read', 'projects:write'] }, projectData });
  const updated = await invoke(writer, 'PATCH', '/api/v1/projects/project_1', { name: 'Atualizado', archived: true });
  assert.equal(updated.statusCode, 200);
  assert.equal(updated.json().project.name, 'Atualizado');
  assert.equal(updated.json().project.archived, true);
  const blockedWrite = await invoke(writer, 'POST', '/api/v1/projects/project_1/scenes', { title: 'Blocked while archived' });
  assert.equal(blockedWrite.statusCode, 409);
  assert.equal(blockedWrite.json().error.code, 'project_archived');
  const restored = await invoke(writer, 'PATCH', '/api/v1/projects/project_1', { archived: false });
  assert.equal(restored.statusCode, 200);
  assert.equal(restored.json().project.archived, false);

  const noAcl = fixture({ authorizeProject: async () => false, principal: { clientId: 'writer', scopes: ['projects:write'] }, projectData });
  const denied = await invoke(noAcl, 'PATCH', '/api/v1/projects/project_1', { name: 'Não autorizado' });
  assert.equal(denied.statusCode, 404);
});

test('scene and character writes enforce write scope, project ACL and record validation', async () => {
  const state = { scenes: [], characters: [] };
  const projectData = {
    projectIds: () => ['project_1'],
    snapshot: () => ({ projectId: 'project_1', collections: { scenes: [...state.scenes], characters: [...state.characters] } }),
    timeline: () => ({ events: [] }),
    sync: async ({ projectId, collections = {}, deletions = [] }) => {
      for (const [name, records] of Object.entries(collections)) for (const record of records) {
        const list = state[name];
        const index = list.findIndex(item => item.id === record.id);
        if (index >= 0) list[index] = record; else list.push(record);
      }
      for (const item of deletions) state[item.collection] = state[item.collection].filter(record => record.id !== item.id);
      return { projectId, accepted: Object.values(collections).reduce((sum, list) => sum + list.length, 0) + deletions.length };
    },
  };
  const facade = fixture({
    principal: { clientId: 'writer', scopes: ['projects:read', 'projects:write', 'context:read'] },
    projectData,
  });
  const createdScene = await invoke(facade, 'POST', '/api/v1/projects/project_1/scenes', { title: 'Cena 1' });
  assert.equal(createdScene.statusCode, 201);
  const sceneId = createdScene.json().scene.id;
  const sceneDetail = await invoke(facade, 'GET', '/api/v1/projects/project_1/scenes/' + sceneId);
  assert.equal(sceneDetail.statusCode, 200);
  assert.equal(sceneDetail.json().scene.id, sceneId);
  const listed = await invoke(facade, 'GET', '/api/v1/projects/project_1/scenes?limit=10&offset=0');
  assert.equal(listed.statusCode, 200);
  assert.equal(listed.json().page.total, 1);
  const invalidCharacter = await invoke(facade, 'POST', '/api/v1/projects/project_1/characters', { appearance: 'Sem nome' });
  assert.equal(invalidCharacter.statusCode, 400);
  const character = await invoke(facade, 'POST', '/api/v1/projects/project_1/characters', { name: 'Lia', appearance: 'Cabelo preto' });
  assert.equal(character.statusCode, 201);
  const characterId = character.json().character.id;
  const characterDetail = await invoke(facade, 'GET', '/api/v1/projects/project_1/characters/' + characterId);
  assert.equal(characterDetail.statusCode, 200);
  assert.equal(characterDetail.json().character.name, 'Lia');
  const updated = await invoke(facade, 'PUT', '/api/v1/projects/project_1/scenes/' + sceneId, { title: 'Cena revisada', characterIds: [characterId] });
  assert.equal(updated.statusCode, 200);
  const referencedDelete = await invoke(facade, 'DELETE', '/api/v1/projects/project_1/characters/' + characterId);
  assert.equal(referencedDelete.statusCode, 409);
  const deleted = await invoke(facade, 'DELETE', '/api/v1/projects/project_1/scenes/' + sceneId);
  assert.equal(deleted.statusCode, 200);
  const deleteCharacter = await invoke(facade, 'DELETE', '/api/v1/projects/project_1/characters/' + characterId);
  assert.equal(deleteCharacter.statusCode, 200);
  const noWrite = fixture({ principal: { clientId: 'reader', scopes: ['projects:read'] }, projectData });
  const denied = await invoke(noWrite, 'POST', '/api/v1/projects/project_1/scenes', { title: 'Negada' });
  assert.equal(denied.statusCode, 403);
  const noAcl = fixture({ authorizeProject: async () => false, principal: { clientId: 'writer', scopes: ['projects:write'] }, projectData });
  const aclDenied = await invoke(noAcl, 'POST', '/api/v1/projects/project_1/characters', { name: 'Bloqueada' });
  assert.equal(aclDenied.statusCode, 404);
});

test('project context search is scoped to authorized project and bounded', async () => {
  const projectData = {
    projectIds: () => ['project_1'],
    snapshot: projectId => ({ projectId, collections: {} }),
    timeline: () => ({ events: [] }),
    retrieve: (projectId, query, options) => ({ results: [{ collection: 'characters', record: { id: 'c1', name: 'Lia' }, relevance: 2 }], total: 1, strategy: 'lexical-bm25-lite', projectId, query, options }),
  };
  const ok = await invoke(fixture({ projectData }), 'GET', '/api/v1/projects/project_1/search?q=Lia&limit=5');
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.json().strategy, 'lexical-bm25-lite');
  assert.equal(ok.json().options.limit, 5);
  const invalid = await invoke(fixture({ projectData }), 'GET', '/api/v1/projects/project_1/search?q=');
  assert.equal(invalid.statusCode, 400);
  const denied = await invoke(fixture({ projectData, authorizeProject: async () => false }), 'GET', '/api/v1/projects/project_1/search?q=Lia');
  assert.equal(denied.statusCode, 404);
});

test('context and timeline adapters validate bounded input', async () => {
  const context = await invoke(fixture(), 'POST', '/api/v1/projects/project_1/context', { sceneId: 'scene_1', characterIds: ['char_1'] });
  assert.equal(context.statusCode, 200);
  assert.deepEqual(context.json().context.characterIds, ['char_1']);
  assert.equal(context.json().context.includeContinuity, false);
  assert.equal(context.json().context.includeReferenceImages, false);
  const optedIn = await invoke(fixture(), 'POST', '/api/v1/projects/project_1/context', { includeContinuity: true, includeReferenceImages: true });
  assert.equal(optedIn.json().context.includeContinuity, true);
  assert.equal(optedIn.json().context.includeReferenceImages, true);
  const tooManyCharacters = await invoke(fixture(), 'POST', '/api/v1/projects/project_1/context', { characterIds: Array.from({ length: 21 }, (_, i) => 'c' + i) });
  assert.equal(tooManyCharacters.statusCode, 400);
  const invalidFlag = await invoke(fixture(), 'POST', '/api/v1/projects/project_1/context', { includeContinuity: 'yes' });
  assert.equal(invalidFlag.statusCode, 400);

  const invalid = await invoke(fixture(), 'GET', '/api/v1/projects/project_1/timeline?limit=999');
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.json().error.code, 'invalid_limit');
});

test('provider catalog, per-provider models and account status are exposed without secrets', async () => {
  const facade = fixture();
  const catalog = await invoke(facade, 'GET', '/api/v1/providers');
  assert.equal(catalog.statusCode, 200);
  assert.equal(catalog.json().providers.find(item => item.providerId === 'veo').configured, true);
  assert.equal(catalog.json().models[0].model, 'veo-3.1');

  const models = await invoke(facade, 'GET', '/api/v1/providers/veo/models');
  assert.equal(models.statusCode, 200);
  assert.equal(models.json().models[0].model, 'veo-3.1');

  const accounts = await invoke(facade, 'GET', '/api/v1/providers/accounts');
  assert.equal(accounts.statusCode, 200);
  assert.equal(accounts.json().providers[0].status, 'not_supported');
});

test('credential metadata requires credentials:read and never returns secret fields', async () => {
  const allowed = await invoke(fixture(), 'GET', '/api/v1/providers/credentials');
  assert.equal(allowed.statusCode, 200);
  assert.deepEqual(allowed.json().credentials[0], {
    providerId: 'veo', configured: true, credentialType: 'google-service-account', region: 'us-central1',
  });
  assert.equal(JSON.stringify(allowed.json()).includes('never-return'), false);

  const denied = await invoke(fixture({ principal: { clientId: 'reader', scopes: ['providers:read'] } }), 'GET', '/api/v1/providers/credentials');
  assert.equal(denied.statusCode, 403);
  assert.equal(denied.json().error.code, 'insufficient_scope');
});

test('provider account lookup failures are normalized and do not leak provider errors', async () => {
  const facade = fixture({ getProviderAccountStatuses: async () => { throw new Error('private upstream response'); } });
  const result = await invoke(facade, 'GET', '/api/v1/providers/accounts');
  assert.equal(result.statusCode, 502);
  assert.equal(result.json().error.code, 'provider_account_status_unavailable');
  assert.equal(JSON.stringify(result.json()).includes('private upstream'), false);
});

test('credential write, delete and connection test require credentials:write and never echo secrets', async () => {
  const calls = [];
  const facade = fixture({
    principal: { clientId: 'credential-admin', scopes: ['providers:read', 'credentials:read', 'credentials:write'] },
    saveProviderCredential: async args => { calls.push(['save', args]); return { configured: true }; },
    deleteProviderCredential: async args => { calls.push(['delete', args]); },
    testProviderCredential: async args => { calls.push(['test', args]); return { status: 'authenticated', message: 'Credencial aceita.', checkedAt: '2026-12-21T00:00:00.000Z', secret: 'must-not-leak' }; },
  });
  const saved = await invoke(facade, 'PUT', '/api/v1/providers/runway/credentials', { apiKey: 'top-secret' });
  assert.equal(saved.statusCode, 200);
  assert.deepEqual(saved.json(), { providerId: 'runway', configured: true });
  assert.equal(JSON.stringify(saved.json()).includes('top-secret'), false);

  const tested = await invoke(facade, 'POST', '/api/v1/providers/runway/credentials/test', {});
  assert.equal(tested.statusCode, 200);
  assert.equal(tested.json().status, 'authenticated');
  assert.equal(JSON.stringify(tested.json()).includes('must-not-leak'), false);

  const deleted = await invoke(facade, 'DELETE', '/api/v1/providers/runway/credentials');
  assert.equal(deleted.statusCode, 200);
  assert.deepEqual(deleted.json(), { providerId: 'runway', configured: false });
  assert.deepEqual(calls.map(call => call[0]), ['save', 'test', 'delete']);
});

test('credential mutation and connection test are denied without credentials:write', async () => {
  const facade = fixture({
    principal: { clientId: 'read-only', scopes: ['providers:read', 'credentials:read'] },
    saveProviderCredential: async () => { throw new Error('must not execute'); },
    deleteProviderCredential: async () => { throw new Error('must not execute'); },
    testProviderCredential: async () => { throw new Error('must not execute'); },
  });
  for (const [method, path, body] of [
    ['PUT', '/api/v1/providers/runway/credentials', { apiKey: 'x' }],
    ['DELETE', '/api/v1/providers/runway/credentials'],
    ['POST', '/api/v1/providers/runway/credentials/test', {}],
  ]) {
    const result = await invoke(facade, method, path, body);
    assert.equal(result.statusCode, 403);
    assert.equal(result.json().error.code, 'insufficient_scope');
  }
});

test('provider connection test rejects unexpected payload fields and normalizes unsupported status', async () => {
  const facade = fixture({
    principal: { clientId: 'credential-admin', scopes: ['credentials:write'] },
    testProviderCredential: async () => ({ status: 'not_supported', message: 'Sem probe seguro.' }),
  });
  const invalid = await invoke(facade, 'POST', '/api/v1/providers/fal/credentials/test', { apiKey: 'secret' });
  assert.equal(invalid.statusCode, 400);
  const unsupported = await invoke(facade, 'POST', '/api/v1/providers/fal/credentials/test', {});
  assert.equal(unsupported.statusCode, 501);
  assert.equal(unsupported.json().status, 'not_supported');
});

test('generation adapter returns normalized jobs and never leaks internal payload', async () => {
  const res = await invoke(fixture(), 'POST', '/api/v1/generation/jobs', { projectId: 'project_1', videoId: 'video_1' });
  assert.equal(res.statusCode, 202);
  const data = res.json();
  assert.equal(data.jobs[0].id, '123e4567-e89b-42d3-a456-426614174000');
  assert.equal(data.jobs[0].status, 'queued');
  assert.equal(data.jobs[0].cancellable, true);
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

test('project media listing and details require project ACL and report missing bytes',async()=>{
 const projectData={snapshot:()=>({collections:{assets:[{id:'asset_1',projectId:'project_1',kind:'media',filename:'clip.mp4'}]}})};
 const facade=fixture({projectData,objectStorage:{maxBytes:1024,get:async()=>{throw Object.assign(new Error('missing'),{status:404});}}});
 const listed=await invoke(facade,'GET','/api/v1/projects/project_1/media');assert.equal(listed.statusCode,200);assert.equal(listed.json().media[0].available,false);
 const detail=await invoke(facade,'GET','/api/v1/projects/project_1/media/asset_1');assert.equal(detail.statusCode,200);assert.equal(detail.json().media.available,false);
 const denied=fixture({principal:{clientId:'reader',scopes:['media:read']},authorizeProject:async()=>false,projectData,objectStorage:{maxBytes:1024}});
 assert.equal((await invoke(denied,'GET','/api/v1/projects/project_1/media')).statusCode,404);
});
test('media upload streams bytes and registers checksum metadata',async()=>{
 const assets=[];const projectData={snapshot:()=>({collections:{assets}}),sync:async({collections})=>{assets.push(...collections.assets);return {accepted:collections.assets.length};}};
 const objectStorage={maxBytes:1024,put:async(stream,options)=>{let size=0;for await(const c of stream)size+=c.length;return{id:options.objectId,projectId:options.projectId,size,filename:options.filename,mimeType:options.mimeType,sha256:'a'.repeat(64),createdAt:'2026-12-21T00:00:00.000Z'};},remove:async()=>{}};
 const facade=fixture({projectData,objectStorage}),req={method:'PUT',headers:{'content-type':'video/mp4','x-file-name':'clip.mp4'},async *[Symbol.asyncIterator](){yield Buffer.from('video');}},res=response();
 await facade(req,res,new URL('/api/v1/projects/project_1/media/asset_1/content','http://localhost'),{readJson:async()=>({})});
 assert.equal(res.statusCode,201);assert.equal(res.json().media.sha256,'a'.repeat(64));assert.equal(assets[0].id,'asset_1');
});
test('media deletion rejects referenced assets and blocks ordinary deletion of exports',async()=>{
 const projectData={snapshot:()=>({collections:{assets:[{id:'asset_1',projectId:'project_1',kind:'media'}],scenes:[{id:'s1',sourceObjectId:'asset_1'}]}}),sync:async()=>({accepted:1})};
 const storage={maxBytes:1024,get:async()=>({metadata:{},path:'/tmp/asset'}),remove:async()=>{throw Error('must not run');}};
 const facade=fixture({projectData,objectStorage:storage}),result=await invoke(facade,'DELETE','/api/v1/projects/project_1/media/asset_1');
 assert.equal(result.statusCode,409);assert.equal(result.json().error.code,'media_in_use');
});
test('post-production render is project-bound and stores an export record',async()=>{
 const assets=[];const projectData={snapshot:()=>({collections:{assets}}),sync:async({collections})=>{assets.push(...collections.assets);return{accepted:1};}};
 const storage={maxBytes:1024,get:async()=>({metadata:{size:2048},path:'/tmp/export.mp4'})};
 const videoPostProduction={render:async input=>({id:'123e4567-e89b-42d3-a456-426614174000',storageObjectId:'123e4567-e89b-42d3-a456-426614174000',filename:'timeline.mp4',format:'mp4',codec:'h264',width:854,height:480,durationSeconds:2,sizeBytes:2048,audioPresent:true,visualEditsRendered:0,pixelMasksRendered:0,stabilizedClips:0,enhancedClips:0,projectId:input.projectId})};
 const facade=fixture({projectData,objectStorage:storage,videoPostProduction});
 const rendered=await invoke(facade,'POST','/api/v1/projects/project_1/post-production/renders',{projectId:'project_2',clips:[{objectId:'clip_1'}]});
 assert.equal(rendered.statusCode,201);assert.equal(assets[0].projectId,'project_1');
 const detail=await invoke(facade,'GET','/api/v1/projects/project_1/post-production/exports/123e4567-e89b-42d3-a456-426614174000');
 assert.equal(detail.statusCode,200);assert.equal(detail.json().export.kind,'export');
 const cross=await invoke(facade,'GET','/api/v1/projects/project_2/post-production/exports/123e4567-e89b-42d3-a456-426614174000');assert.equal(cross.statusCode,404);
});


test('external API security uses a bounded token index and rejects excess client registrations', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-api-client-cap-'));
  try {
    const storePath = path.join(dir, 'clients.json');
    const security = createExternalApiSecurity({ storePath, maxClients: 1 });
    const first = await security.createClient({ name: 'First', scopes: ['projects:read'], projectAccess: {} });
    assert.equal((await security.authenticateClient({ headers: { authorization: 'Bearer ' + first.token } })).clientId, first.clientId);
    await assert.rejects(
      () => security.createClient({ name: 'Second', scopes: ['projects:read'], projectAccess: {} }),
      error => error.status === 429 && error.code === 'client_capacity_reached'
    );
    const rotated = await security.rotateClient(first.clientId);
    assert.equal(await security.authenticateClient({ headers: { authorization: 'Bearer ' + first.token } }), null);
    assert.equal((await security.authenticateClient({ headers: { authorization: 'Bearer ' + rotated.token } })).clientId, first.clientId);
    assert.equal(await security.revokeClient(first.clientId), true);
    assert.equal(await security.authenticateClient({ headers: { authorization: 'Bearer ' + rotated.token } }), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('external API IP rate limit is global per source and does not trust forwarded headers', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-api-ip-global-'));
  try {
    const security = createExternalApiSecurity({
      storePath: path.join(dir, 'clients.json'),
      ipRateLimit: 1,
      rateLimit: 20,
      rateWindowMs: 60_000,
    });
    const req = {
      headers: { 'x-forwarded-for': '203.0.113.77' },
      socket: { remoteAddress: '192.0.2.15' },
      url: '/api/v1/projects',
    };
    assert.equal(await security.authenticateClient(req), null);
    await assert.rejects(
      () => security.authenticateClient({ ...req, url: '/api/v1/providers' }),
      error => error.status === 429 && error.code === 'rate_limit_exceeded'
    );
    assert.equal(await security.authenticateClient({
      headers: { 'x-forwarded-for': '192.0.2.15' },
      socket: { remoteAddress: '192.0.2.16' },
      url: '/api/v1/providers',
    }), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('external API rate limiter fails closed when its bounded key capacity is exhausted', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-api-rate-cap-'));
  try {
    const security = createExternalApiSecurity({
      storePath: path.join(dir, 'clients.json'),
      maxRateLimitKeys: 2,
      rateLimit: 20,
      ipRateLimit: 20,
    });
    const first = { headers: {}, socket: { remoteAddress: '192.0.2.20' }, url: '/api/v1/health' };
    assert.equal(await security.authenticateClient(first), null);
    assert.equal(await security.authenticateClient({ headers: {}, socket: { remoteAddress: '192.0.2.21' }, url: '/api/v1/health' }), null);
    await assert.rejects(
      () => security.authenticateClient({ headers: {}, socket: { remoteAddress: '192.0.2.22' }, url: '/api/v1/health' }),
      error => error.status === 429 && error.code === 'rate_limit_capacity'
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('external API security rejects invalid resource limits at startup', () => {
  assert.throws(() => createExternalApiSecurity({ storePath: '/tmp/clients.json', maxClients: 0 }), /maxClients/);
  assert.throws(() => createExternalApiSecurity({ storePath: '/tmp/clients.json', maxRateLimitKeys: 1 }), /maxRateLimitKeys/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createExternalApiFacade } from './external-api.mjs';
import { createExternalApiHttpHandler } from './external-api-http.mjs';
import { createExternalApiSecurity } from './external-api-security.mjs';

async function readJson(req, limit = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('Payload too large'), { status: 413, code: 'payload_too_large' });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('Invalid JSON'), { status: 400, code: 'invalid_json' }); }
}

test('external API production HTTP mount enforces bearer, scopes, project ACL and normalized jobs', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-api-http-'));
  const security = createExternalApiSecurity({ storePath: path.join(dir, 'clients.json'), rateLimit: 50, ipRateLimit: 300 });
  const allScopes = [
    'projects:read', 'projects:write', 'context:read', 'providers:read', 'credentials:read', 'credentials:write',
    'generation:estimate', 'generation:create', 'generation:read',
  ];
  const authorized = await security.createClient({
    name: 'HTTP Integration',
    scopes: allScopes,
    projectAccess: { project_1: ['read', 'write'] },
  });
  const readOnly = await security.createClient({
    name: 'Read Only Integration',
    scopes: ['projects:read'],
    projectAccess: { project_1: ['read'] },
  });
  const job = {
    id: '123e4567-e89b-42d3-a456-426614174000',
    projectId: 'project_1',
    videoId: 'video_1',
    sceneId: 'scene_1',
    status: 'queued',
    createdAt: '2026-12-21T10:00:00.000Z',
    updatedAt: '2026-12-21T10:00:00.000Z',
    payload: { secretPrompt: 'must not be returned' },
    providerId: 'veo',
    model: 'veo-3.1',
  };
  const projectState = {
    project_1: { collections: { projects: [{ id: 'project_1', name: 'Existing', description: '', createdAt: '2026-12-21T10:00:00.000Z', updatedAt: '2026-12-21T10:00:00.000Z' }], scenes: [{ id: 'scene_1', title: 'Cena inicial' }], characters: [] }, events: [] },
  };
  const projectData = {
    projectIds: () => Object.keys(projectState),
    snapshot: projectId => projectState[projectId] ? ({ projectId, collections: Object.fromEntries(Object.entries(projectState[projectId].collections).map(([key, records]) => [key, Array.isArray(records) ? records : Object.values(records)])), events: projectState[projectId].events }) : ({ projectId, collections: {} }),
    timeline: (_projectId, options) => ({ events: [], nextCursor: null, options }),
    sync: async ({ projectId, collections = {}, deletions = [] }) => {
      const project = projectState[projectId] ||= { collections: {}, events: [] };
      for (const [name, records] of Object.entries(collections)) {
        const current = project.collections[name] ||= [];
        for (const record of records) {
          const index = current.findIndex(item => item.id === record.id);
          if (index >= 0) current[index] = record; else current.push(record);
        }
      }
      for (const deletion of deletions) project.collections[deletion.collection] = (project.collections[deletion.collection] || []).filter(item => item.id !== deletion.id);
      return { accepted: Object.values(collections).reduce((sum, list) => sum + list.length, 0) + deletions.length };
    },
    createProject: async ({ name, description, ownerClientId }) => {
      const projectId = 'created_project';
      const createdAt = new Date().toISOString();
      const project = { id: projectId, name, description, ownerClientId, createdAt, updatedAt: createdAt, archived: false };
      projectState[projectId] = { collections: { projects: [project] }, events: [] };
      return { projectId, project };
    },
    removeProject: async projectId => { delete projectState[projectId]; },
  };
  const facade = createExternalApiFacade({
    authenticateClient: security.authenticateClient,
    authorizeProject: security.authorizeProject,
    projectData,
    buildContext: input => ({ projectId: input.projectId, sceneId: input.sceneId, characterIds: input.characterIds, environmentId: input.environmentId, includeContinuity: input.includeContinuity, includeReferenceImages: input.includeReferenceImages }),
    videoOrchestrator: {
      enqueue: async input => ({
        jobs: [{ ...job, projectId: input.projectId, videoId: input.videoId }],
        queuePosition: 1,
        plan: { selected: { providerId: 'veo', model: 'veo-3.1' }, fallback: null, estimatedCost: 0.25 },
      }),
      list: () => [job],
    },
    listVideoModelCapabilities: () => [{ providerId: 'veo', model: 'veo-3.1' }],
    estimateVideoGeneration: input => ({ valid: true, providerId: input.providerId, model: input.model }),
    listConfiguredProviders: () => ['veo'],
    listProviderCredentialMetadata: async () => [{ providerId: 'veo', configured: true, credentialType: 'google-service-account', region: 'us-central1' }],
    saveProviderCredential: async ({ providerId }) => ({ configured: true, providerId }),
    deleteProviderCredential: async () => {},
    testProviderCredential: async ({ providerId }) => ({ status: 'authenticated', checkedAt: '2026-12-21T10:00:00.000Z', message: 'Probe de teste aceito.' }),
  });
  const handler = createExternalApiHttpHandler({ facade, readJson, grantProjectAccess: security.grantProjectAccess });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (!await handler(req, res, url)) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'not found' }));
      }
    } catch (error) {
      if (!res.headersSent) res.writeHead(error.status || 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code: error.code || 'internal_error', message: error.message } }));
    }
  });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const base = 'http://127.0.0.1:' + address.port;
    const call = (pathname, { method = 'GET', token, cookie, body } = {}) => fetch(base + pathname, {
      method,
      headers: {
        ...(token ? { authorization: 'Bearer ' + token } : {}),
        ...(cookie ? { cookie } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

    const health = await call('/api/v1/health');
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: 'ok', apiVersion: 'v1' });

    const cookieOnly = await call('/api/v1/projects/project_1/snapshot', { cookie: 'multiai_session=workspace-cookie' });
    assert.equal(cookieOnly.status, 401);

    const snapshot = await call('/api/v1/projects/project_1/snapshot', { token: authorized.token });
    assert.equal(snapshot.status, 200);
    assert.equal((await snapshot.json()).projectId, 'project_1');

    const createdProjectResponse = await call('/api/v1/projects', { method: 'POST', token: authorized.token, body: { name: 'Created over HTTP', description: 'API project' } });
    assert.equal(createdProjectResponse.status, 201);
    const createdProject = await createdProjectResponse.json();
    assert.equal(await security.authorizeProject({ clientId: authorized.clientId }, createdProject.projectId, 'write'), true);

    const projectPatch = await call('/api/v1/projects/' + createdProject.projectId, { method: 'PATCH', token: authorized.token, body: { name: 'Renamed over HTTP', archived: true } });
    assert.equal(projectPatch.status, 200);
    assert.equal((await projectPatch.json()).project.archived, true);

    const sceneCreated = await call('/api/v1/projects/project_1/scenes', { method: 'POST', token: authorized.token, body: { title: 'New HTTP scene' } });
    assert.equal(sceneCreated.status, 201);
    const sceneId = (await sceneCreated.json()).scene.id;
    const characterCreated = await call('/api/v1/projects/project_1/characters', { method: 'POST', token: authorized.token, body: { name: 'Lia' } });
    assert.equal(characterCreated.status, 201);
    const sceneUpdated = await call('/api/v1/projects/project_1/scenes/' + sceneId, { method: 'PUT', token: authorized.token, body: { title: 'Updated HTTP scene' } });
    assert.equal(sceneUpdated.status, 200);
    const sceneDeleted = await call('/api/v1/projects/project_1/scenes/' + sceneId, { method: 'DELETE', token: authorized.token });
    assert.equal(sceneDeleted.status, 200);

    const outsideAcl = await call('/api/v1/projects/project_2/snapshot', { token: authorized.token });
    assert.equal(outsideAcl.status, 404);

    const missingScope = await call('/api/v1/providers', { token: readOnly.token });
    assert.equal(missingScope.status, 403);

    const deniedCredentialWrite = await call('/api/v1/providers/runway/credentials', {
      method: 'PUT', token: readOnly.token, body: { apiKey: 'must-not-be-stored' },
    });
    assert.equal(deniedCredentialWrite.status, 403);

    const providers = await call('/api/v1/providers', { token: authorized.token });
    assert.equal(providers.status, 200);
    assert.equal((await providers.json()).models[0].providerId, 'veo');

    const credentialMetadata = await call('/api/v1/providers/credentials', { token: authorized.token });
    assert.equal(credentialMetadata.status, 200);
    assert.equal((await credentialMetadata.json()).credentials[0].configured, true);

    const credentialSaved = await call('/api/v1/providers/runway/credentials', {
      method: 'PUT', token: authorized.token, body: { apiKey: 'http-secret-must-not-echo' },
    });
    assert.equal(credentialSaved.status, 200);
    assert.equal((await credentialSaved.text()).includes('http-secret-must-not-echo'), false);

    const credentialTest = await call('/api/v1/providers/runway/credentials/test', {
      method: 'POST', token: authorized.token, body: {},
    });
    assert.equal(credentialTest.status, 200);
    assert.equal((await credentialTest.json()).status, 'authenticated');

    const credentialDelete = await call('/api/v1/providers/runway/credentials', {
      method: 'DELETE', token: authorized.token,
    });
    assert.equal(credentialDelete.status, 200);
    assert.equal((await credentialDelete.json()).configured, false);

    const estimate = await call('/api/v1/generation/estimates', {
      method: 'POST', token: authorized.token,
      body: { providerId: 'veo', model: 'veo-3.1', durationSeconds: 8 },
    });
    assert.equal(estimate.status, 200);
    assert.equal((await estimate.json()).estimate.valid, true);

    const timeline = await call('/api/v1/projects/project_1/timeline?limit=10', { token: authorized.token });
    assert.equal(timeline.status, 200);
    assert.equal((await timeline.json()).options.limit, 10);

    const context = await call('/api/v1/projects/project_1/context', {
      method: 'POST', token: authorized.token,
      body: { sceneId: 'scene_1', characterIds: ['character_1'] },
    });
    assert.equal(context.status, 200);
    const contextBody = await context.json();
    assert.deepEqual(contextBody.context.characterIds, ['character_1']);
    assert.equal(contextBody.context.includeContinuity, false);
    assert.equal(contextBody.context.includeReferenceImages, false);
    const contextOptIn = await call('/api/v1/projects/project_1/context', {
      method: 'POST', token: authorized.token,
      body: { sceneId: 'scene_1', includeContinuity: true, includeReferenceImages: true },
    });
    assert.equal(contextOptIn.status, 200);
    assert.equal((await contextOptIn.json()).context.includeContinuity, true);

    const accepted = await call('/api/v1/generation/jobs', {
      method: 'POST', token: authorized.token,
      body: { projectId: 'project_1', videoId: 'video_1' },
    });
    assert.equal(accepted.status, 202);
    const acceptedBody = await accepted.json();
    assert.equal(acceptedBody.jobs[0].id, job.id);
    assert.equal('payload' in acceptedBody.jobs[0], false);
    assert.equal(acceptedBody.selectedPlan.selected.providerId, 'veo');

    const listedJobs = await call('/api/v1/generation/jobs?projectId=project_1', { token: authorized.token });
    assert.equal(listedJobs.status, 200);
    assert.equal((await listedJobs.json()).jobs[0].id, job.id);

    const fetchedJob = await call('/api/v1/generation/jobs/' + job.id, { token: authorized.token });
    assert.equal(fetchedJob.status, 200);
    assert.equal((await fetchedJob.json()).job.id, job.id);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});

test('production HTTP mount returns normalized 429 for a client over its rate limit', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-api-http-rate-'));
  const security = createExternalApiSecurity({
    storePath: path.join(dir, 'clients.json'),
    rateLimit: 1,
    ipRateLimit: 20,
  });
  const client = await security.createClient({
    name: 'HTTP Rate Limit',
    scopes: ['providers:read'],
    projectAccess: {},
  });
  const facade = createExternalApiFacade({
    authenticateClient: security.authenticateClient,
    authorizeProject: security.authorizeProject,
    projectData: { snapshot: () => ({}), timeline: () => ({ events: [], nextCursor: null }) },
    buildContext: () => ({}),
    videoOrchestrator: { enqueue: async () => ({ jobs: [], queuePosition: 0 }), list: () => [] },
    listVideoModelCapabilities: () => [],
    estimateVideoGeneration: () => ({}),
  });
  const handler = createExternalApiHttpHandler({ facade, readJson });
  const server = http.createServer(async (req, res) => handler(req, res, new URL(req.url, 'http://127.0.0.1')));
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = 'http://127.0.0.1:' + server.address().port + '/api/v1/providers';
    const headers = { authorization: 'Bearer ' + client.token };
    assert.equal((await fetch(url, { headers })).status, 200);
    const limited = await fetch(url, { headers });
    assert.equal(limited.status, 429);
    assert.equal((await limited.json()).error.code, 'rate_limit_exceeded');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});

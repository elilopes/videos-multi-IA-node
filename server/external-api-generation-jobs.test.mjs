import test from 'node:test';
import assert from 'node:assert/strict';
import { createExternalApiFacade } from './external-api.mjs';

const id = '123e4567-e89b-42d3-a456-426614174000';
const jobs = [
  { id, projectId: 'project_1', videoId: 'video_1', status: 'queued', createdAt: '2026-12-21T00:00:00.000Z', updatedAt: '2026-12-21T00:00:00.000Z' },
  { id: '123e4567-e89b-42d3-a456-426614174001', projectId: 'project_1', videoId: 'video_2', status: 'queued', createdAt: '2026-12-21T00:00:00.000Z', updatedAt: '2026-12-21T00:00:00.000Z' }
];
function fixture(scopes = ['generation:read', 'generation:cancel']) {
  const orchestrator = {
    list: () => jobs,
    cancel: async jobId => ({ ...jobs.find(job => job.id === jobId), status: 'cancelled' })
  };
  return createExternalApiFacade({
    authenticateClient: async () => ({ clientId: 'sdk-test', scopes }),
    authorizeProject: async () => true,
    projectData: { snapshot: () => ({ collections: {} }), projectIds: () => [] },
    buildContext: () => ({}),
    videoOrchestrator: orchestrator,
    listVideoModelCapabilities: () => [],
    estimateVideoGeneration: () => ({})
  });
}
async function invoke(facade, method, path) {
  const req = { method, headers: {} };
  const res = { statusCode: 0, writeHead(status) { this.statusCode = status; }, end(body) { this.body = body; } };
  await facade(req, res, new URL(path, 'http://localhost'), { readJson: async () => ({}) });
  return { status: res.statusCode, body: JSON.parse(res.body) };
}

test('generation jobs support bounded offset pagination', async () => {
  const result = await invoke(fixture(), 'GET', '/api/v1/generation/jobs?projectId=project_1&limit=1&offset=1');
  assert.equal(result.status, 200);
  assert.equal(result.body.jobs.length, 1);
  assert.equal(result.body.page.total, 2);
  assert.equal(result.body.page.hasMore, false);
});

test('generation job cancellation requires scope and project write ACL', async () => {
  const denied = await invoke(fixture(['generation:read']), 'DELETE', '/api/v1/generation/jobs/' + id);
  assert.equal(denied.status, 403);
  const allowed = await invoke(fixture(), 'DELETE', '/api/v1/generation/jobs/' + id);
  assert.equal(allowed.status, 200);
  assert.equal(allowed.body.job.status, 'cancelled');
});

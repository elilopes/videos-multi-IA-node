import test from 'node:test';
import assert from 'node:assert/strict';
import { MultiAIClient, MultiAIAPIError } from '../src/index.js';

function response(body, { status = 200, contentType = 'application/json', headers = {} } = {}) {
  return new Response(contentType === 'application/json' ? JSON.stringify(body) : body, {
    status, headers: { 'content-type': contentType, ...headers }
  });
}

test('client sends Bearer token and encodes project identifiers', async () => {
  let captured;
  const client = new MultiAIClient({
    token: 'mfs_test-token',
    fetch: async (url, init) => { captured = { url, init }; return response({ project: true }); }
  });
  await client.getProject('project / 1');
  assert.equal(captured.url, 'http://127.0.0.1:8787/api/v1/projects/project%20%2F%201');
  assert.equal(captured.init.headers.get('authorization'), 'Bearer mfs_test-token');
});

test('client serializes JSON and forwards idempotency key', async () => {
  let captured;
  const client = new MultiAIClient({ token: 'mfs_test', fetch: async (_url, init) => { captured = init; return response({ jobs: [] }); } });
  await client.createGenerationJob({ projectId: 'p1' }, { idempotencyKey: 'request-123' });
  assert.equal(captured.headers.get('content-type'), 'application/json');
  assert.equal(captured.headers.get('idempotency-key'), 'request-123');
  assert.deepEqual(JSON.parse(captured.body), { projectId: 'p1' });
});

test('client uploads binary without JSON serialization and downloads bytes', async () => {
  const calls = [];
  const client = new MultiAIClient({
    token: 'mfs_test',
    fetch: async (url, init) => {
      calls.push({ url, init });
      return init.method === 'PUT' ? response({ media: { id: 'asset_1' } }) : response(new Uint8Array([1, 2, 3]), { contentType: 'application/octet-stream' });
    }
  });
  await client.uploadMedia('p1', 'asset_1', new Uint8Array([4, 5]), { filename: 'clip.mp4', mimeType: 'video/mp4' });
  const bytes = await client.downloadMedia('p1', 'asset_1');
  assert.equal(calls[0].init.headers.get('content-type'), 'video/mp4');
  assert.equal(calls[0].init.headers.get('x-file-name'), 'clip.mp4');
  assert.deepEqual([...bytes], [1, 2, 3]);
});

test('API errors preserve HTTP status and structured error code', async () => {
  const client = new MultiAIClient({ token: 'mfs_test', fetch: async () => response({ error: { code: 'forbidden', message: 'Denied' } }, { status: 403 }) });
  await assert.rejects(client.listProjects(), error => error instanceof MultiAIAPIError && error.status === 403 && error.code === 'forbidden');
});

test('client rejects missing credentials and invalid URLs', () => {
  assert.throws(() => new MultiAIClient({}), /token Bearer obrigatório/);
  assert.throws(() => new MultiAIClient({ token: 'x', baseUrl: 'file:///tmp' }), /URL HTTP/);
});

test('scene and character updates use the OpenAPI PUT contract', async () => {
  const methods = [];
  const client = new MultiAIClient({ token: 'mfs_test', fetch: async (_url, init) => { methods.push(init.method); return response({ ok: true }); } });
  await client.updateScene('p1', 's1', { title: 'Scene' });
  await client.updateCharacter('p1', 'c1', { name: 'Character' });
  assert.deepEqual(methods, ['PUT', 'PUT']);
});

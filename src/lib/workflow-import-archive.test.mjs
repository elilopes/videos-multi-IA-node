import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveLegacyWorkflowStores, LEGACY_WORKFLOW_STORES } from './workflow-import-archive.mjs';

test('archives every legacy workflow store without mutating its source records', async () => {
  const source = new Map([
    ['comfyRuns', [{ id: 'run-1', status: 'completed', output: ['video.mp4'] }]],
    ['comfySettings', [{ id: 'settings-1', workflow: { nodes: [1, 2] } }]],
    ['comfyWorkflows', [{ id: 'workflow-1', projectId: 'project-1', json: { nodes: [] } }]],
    ['workflowImportArchive', []]
  ]);
  const tx = {
    table(name) {
      return {
        toArray: async () => source.get(name) || [],
        bulkPut: async records => source.set(name, [...(source.get(name) || []), ...records])
      };
    }
  };
  const before = new Map([...source.entries()].map(([name, rows]) => [name, structuredClone(rows)]));
  await archiveLegacyWorkflowStores(tx, '2026-12-26T12:00:00.000Z');
  const archived = source.get('workflowImportArchive');
  assert.equal(archived.length, 3);
  assert.deepEqual(archived.map(item => item.sourceStore), [...LEGACY_WORKFLOW_STORES]);
  assert.deepEqual(archived.map(item => item.id), [
    'comfyRuns:run-1',
    'comfySettings:settings-1',
    'comfyWorkflows:workflow-1'
  ]);
  assert.deepEqual(archived.map(item => item.payload), [
    before.get('comfyRuns')[0],
    before.get('comfySettings')[0],
    before.get('comfyWorkflows')[0]
  ]);
  assert.ok(archived.every(item => item.archivedAt === '2026-12-26T12:00:00.000Z'));
  for (const store of LEGACY_WORKFLOW_STORES) assert.deepEqual(source.get(store), before.get(store));
});

test('uses stable source-store/index keys for records without an id', async () => {
  const source = new Map([
    ['comfyRuns', [{ status: 'queued' }, { status: 'failed' }]],
    ['comfySettings', []],
    ['comfyWorkflows', []],
    ['workflowImportArchive', []]
  ]);
  const tx = { table(name) { return {
    toArray: async () => source.get(name) || [],
    bulkPut: async records => source.set(name, [...(source.get(name) || []), ...records])
  }; } };
  await archiveLegacyWorkflowStores(tx, '2026-12-26T00:00:00.000Z');
  assert.deepEqual(source.get('workflowImportArchive').map(item => item.id), ['comfyRuns:0', 'comfyRuns:1']);
});

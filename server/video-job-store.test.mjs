import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPersistentVideoJobStore } from './video-job-store.mjs';

test('unified video job store persists provider and orchestrator records atomically', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'multiai-video-jobs-'));
  const filePath = path.join(root, 'jobs.json');
  try {
    const store = createPersistentVideoJobStore({ filePath });
    await store.write('providers', { version: 1, jobs: [{ id: 'remote-1', providerId: 'fal', status: 'running' }] });
    await store.write('orchestrator', { version: 2, jobs: [{ id: 'local-1', providerId: 'local', status: 'queued' }], budgets: {}, idempotency: {} });
    const stored = JSON.parse(await readFile(filePath, 'utf8'));
    assert.equal(stored.providers.jobs[0].id, 'remote-1');
    assert.equal(stored.orchestrator.jobs[0].id, 'local-1');
    const restarted = createPersistentVideoJobStore({ filePath });
    assert.equal((await restarted.read('providers')).jobs[0].status, 'running');
    assert.equal((await restarted.read('orchestrator')).jobs[0].status, 'queued');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('unified video job store imports both legacy stores on first boot', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'multiai-video-jobs-'));
  const filePath = path.join(root, 'unified', 'jobs.json');
  const legacyOrchestratorPath = path.join(root, 'video-orchestrator.json');
  const legacyProvidersPath = path.join(root, 'video-jobs.json');
  try {
    await mkdir(root, { recursive: true });
    await writeFile(legacyOrchestratorPath, JSON.stringify({ version: 2, jobs: [{ id: 'local-old' }] }));
    await writeFile(legacyProvidersPath, JSON.stringify({ version: 1, jobs: [{ id: 'remote-old' }] }));
    const store = createPersistentVideoJobStore({ filePath, legacyOrchestratorPath, legacyProvidersPath });
    assert.equal((await store.read('orchestrator')).jobs[0].id, 'local-old');
    assert.equal((await store.read('providers')).jobs[0].id, 'remote-old');
    await store.write('providers', { version: 1, jobs: [{ id: 'remote-new' }] });
    const persisted = JSON.parse(await readFile(filePath, 'utf8'));
    assert.equal(persisted.orchestrator.jobs[0].id, 'local-old');
    assert.equal(persisted.providers.jobs[0].id, 'remote-new');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

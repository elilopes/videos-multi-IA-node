import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createVideoOrchestrator } from './video-orchestrator.mjs';

test('orchestrator cancels a queued job without cancelling the active job', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-orchestrator-cancel-'));
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const orchestrator = createVideoOrchestrator({
    statePath: path.join(dir, 'jobs.json'),
    runLocalVideo: async () => { await gate; return { resultUrl: 'file:///test.mp4' }; },
    isConfigured: () => false,
    maxConcurrent: 1,
    maxProjectConcurrent: 1
  });
  try {
    await orchestrator.recover();
    const input = { projectId: 'project_1', videoId: 'video_1', providerId: 'local', offlineModelId: 'model_1', localRuntime: 'native' };
    const active = await orchestrator.enqueue(input, { clientId: 'sdk-test', idempotencyKey: 'request-001' });
    const replay = await orchestrator.enqueue(input, { clientId: 'sdk-test', idempotencyKey: 'request-001' });
    assert.equal(replay.idempotentReplay, true);
    assert.equal(replay.jobs[0].id, active.jobs[0].id);
    await assert.rejects(() => orchestrator.enqueue({ ...input, prompt: 'different' }, { clientId: 'sdk-test', idempotencyKey: 'request-001' }), /payload diferente/);
    const queued = await orchestrator.enqueue({ ...input, videoId: 'video_2' });
    assert.equal(orchestrator.list().find(job => job.id === active.jobs[0].id).status, 'submitting');
    assert.equal(orchestrator.list().find(job => job.id === queued.jobs[0].id).status, 'queued');
    const cancelled = await orchestrator.cancel(queued.jobs[0].id);
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(orchestrator.list().find(job => job.id === queued.jobs[0].id).status, 'cancelled');
    await assert.rejects(() => orchestrator.cancel('00000000-0000-4000-8000-000000000000'), /Job não encontrado/);
  } finally {
    release();
    await orchestrator.close();
    await rm(dir, { recursive: true, force: true });
  }
});


test('failed job payload survives restart and can be retried', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-orchestrator-retry-'));
  const statePath = path.join(dir, 'jobs.json');
  const input = { projectId: 'project_1', videoId: 'video_1', providerId: 'local', offlineModelId: 'model_1', localRuntime: 'native', prompt: 'retry me' };
  const first = createVideoOrchestrator({ statePath, runLocalVideo: async () => { throw new Error('simulated failure'); }, isConfigured: () => false });
  let originalId;
  try {
    await first.recover();
    const created = await first.enqueue(input);
    originalId = created.jobs[0].id;
    await first.close();
    assert.equal(first.list().find(job => job.id === originalId).status, 'failed');
  } finally {
    await first.close();
  }
  const second = createVideoOrchestrator({ statePath, runLocalVideo: async () => { throw new Error('simulated retry failure'); }, isConfigured: () => false });
  try {
    await second.recover();
    const retried = await second.retry(originalId);
    assert.equal(retried.jobs.length, 1);
    assert.notEqual(retried.jobs[0].id, originalId);
  } finally {
    await second.close();
    await rm(dir, { recursive: true, force: true });
  }
});

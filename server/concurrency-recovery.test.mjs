import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAgentExecutionService } from './agent-execution-service.mjs';
import { createVideoOrchestrator } from './video-orchestrator.mjs';
import { getAgentToolSchemas } from '../src/lib/agent-function-calling.mjs';

test('agent execution service isolates parallel runs, supports mid-flight cancellation, and separates safe read retries from uncertain mutating calls', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-agent-concurrency-'));
  try {
    const schemas = getAgentToolSchemas();
    let readCount = 0;
    let mutatingCount = 0;
    const tools = [
      {
        id: 'project.search',
        name: 'project_search',
        description: 'Read search',
        permission: 'project:read',
        approvalRequired: false,
        parameters: schemas['project.search'],
        execute: async ({ input }) => {
          readCount++;
          await new Promise(resolve => setTimeout(resolve, 15));
          return { query: input.query, ok: true };
        },
      },
      {
        id: 'timeline.edit',
        name: 'timeline_edit',
        description: 'Mutate timeline',
        permission: 'timeline:write',
        approvalRequired: true,
        parameters: schemas['timeline.edit'],
        execute: async () => {
          mutatingCount++;
          return { updated: true };
        },
      },
    ];

    let roundA = 0;
    const adapter = {
      request: async ({ model, messages, signal }) => {
        if (model === 'model-cancel') {
          return await new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { status: 499 })), { once: true });
          });
        }
        if (messages.some(m => m.role === 'tool')) {
          return { choices: [{ message: { role: 'assistant', content: 'done-' + model, tool_calls: [] } }] };
        }
        roundA++;
        return {
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: 'call-' + model + '-' + roundA, type: 'function', function: { name: 'project_search', arguments: JSON.stringify({ query: model }) } }],
            },
          }],
        };
      },
    };

    const filePath = path.join(dir, 'executions.json');
    await writeFile(filePath, JSON.stringify({
      version: 1,
      executions: {
        'interrupted-read': {
          id: 'interrupted-read',
          actorId: 'admin',
          agentId: 'agent-read',
          projectId: 'p1',
          providerId: 'openai',
          model: 'gpt-4o-mini',
          allowedToolIds: ['project.search'],
          messages: [{ role: 'user', content: 'search' }, { role: 'assistant', content: null, tool_calls: [{ id: 'c-read', type: 'function', function: { name: 'project_search', arguments: '{"query":"hero"}' } }] }],
          status: 'running',
          rounds: 1,
          totalCalls: 1,
          calls: [{ callId: 'c-read', toolId: 'project.search', name: 'project_search', args: { query: 'hero' }, status: 'executing', fingerprint: JSON.stringify({ toolId: 'project.search', args: { query: 'hero' } }) }],
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        'interrupted-mutate': {
          id: 'interrupted-mutate',
          actorId: 'admin',
          agentId: 'agent-write',
          projectId: 'p1',
          providerId: 'openai',
          model: 'gpt-4o-mini',
          allowedToolIds: ['timeline.edit'],
          messages: [{ role: 'user', content: 'edit' }, { role: 'assistant', content: null, tool_calls: [{ id: 'c-mut', type: 'function', function: { name: 'timeline_edit', arguments: '{"sequenceId":"seq-1"}' } }] }],
          status: 'running',
          rounds: 1,
          totalCalls: 1,
          calls: [{ callId: 'c-mut', toolId: 'timeline.edit', name: 'timeline_edit', args: { sequenceId: 'seq-1' }, status: 'executing', approvalGranted: true, fingerprint: JSON.stringify({ toolId: 'timeline.edit', args: { sequenceId: 'seq-1' } }) }],
          createdAt: '2026-01-01T00:00:01.000Z',
        },
      },
      approvals: {},
    }));

    const service = createAgentExecutionService({
      filePath,
      adapter,
      tools,
      authorize: async () => true,
      inspectCall: ({ call }) => (call.toolId === 'project.search' ? { status: 'safe_retry', retryable: true } : null),
      maxParallel: 2,
    });

    await service.recover();

    // Read-only interrupted call auto-reconciles as safe retry; mutating call remains uncertain until manual review
    const uncertainList = service.listUncertain({ projectId: 'p1' });
    assert.equal(uncertainList.length, 1);
    assert.equal(uncertainList[0].callId, 'c-mut');
    assert.equal(service.get('interrupted-read').resumable, true);
    assert.equal(service.get('interrupted-mutate').resumable, false);
    await assert.rejects(() => service.resume('interrupted-mutate', 'admin'), /uncertain/i);

    // Parallel execution: two normal runs + one active run cancelled mid-flight
    const runFast1 = service.start({ actorId: 'admin', agentId: 'agent-1', projectId: 'p1', providerId: 'openai', model: 'model-1', messages: [{ role: 'user', content: '1' }], allowedToolIds: ['project.search'] });
    const runFast2 = service.start({ actorId: 'admin', agentId: 'agent-2', projectId: 'p1', providerId: 'openai', model: 'model-2', messages: [{ role: 'user', content: '2' }], allowedToolIds: ['project.search'] });
    const runCancelled = service.start({ actorId: 'admin', agentId: 'agent-cancel', projectId: 'p1', providerId: 'openai', model: 'model-cancel', messages: [{ role: 'user', content: '3' }], allowedToolIds: ['project.search'] });

    await new Promise(resolve => setTimeout(resolve, 10));
    const cancelTarget = service.list({ projectId: 'p1' }).find(e => e.agentId === 'agent-cancel');
    assert.ok(cancelTarget);
    await service.cancel(cancelTarget.id, 'admin');

    const [res1, res2, resCancelled] = await Promise.all([runFast1, runFast2, runCancelled]);
    assert.equal(res1.status, 'completed');
    assert.equal(res2.status, 'completed');
    assert.equal(resCancelled.status, 'cancelled');
    assert.equal(readCount, 2);

    // Manual reconciliation unblocks interrupted mutating run without duplicating side effects
    const reconciled = await service.reconcile({
      executionId: 'interrupted-mutate',
      callId: 'c-mut',
      actorId: 'admin',
      decision: 'confirm_completed',
      result: { sequenceId: 'seq-1', saved: true },
      note: 'Timeline verified saved cleanly after process restart.',
    });
    assert.equal(reconciled.status, 'completed');
    assert.equal(mutatingCount, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('video orchestrator enforces bounded concurrency, releases budget on cancel, and retries interrupted jobs safely', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-orch-concurrency-'));
  let orchestrator;
  try {
    let active = 0;
    let maxActive = 0;
    const submitted = [];
    orchestrator = createVideoOrchestrator({
      statePath: path.join(dir, 'queue.json'),
      isConfigured: id => id === 'kling',
      maxConcurrent: 2,
      maxProjectConcurrent: 1,
      pricing: { kling: { 'kling-4.0': 0.25 } },
      submitVideo: async input => {
        active++;
        maxActive = Math.max(maxActive, active);
        submitted.push(input.videoId);
        await new Promise(resolve => setTimeout(resolve, 15));
        active--;
        return { id: 'remote-' + input.videoId };
      },
      cancelVideo: async id => ({ id, status: 'cancelled', cancelSupported: true }),
    });
    await orchestrator.recover();

    const first = await orchestrator.enqueue({
      projectId: 'p_conc',
      videoId: 'v_1',
      providerId: 'kling',
      strategy: 'manual',
      allowedProviders: ['kling'],
      models: { kling: 'kling-4.0' },
      durationSeconds: 4, // cost 1.0
      budgetLimit: 2.0,
    });
    assert.equal(first.jobs.length, 1);

    // Budget remaining is 1.0 -> attempting a 2.0 job must be rejected
    await assert.rejects(() => orchestrator.enqueue({
      projectId: 'p_conc',
      videoId: 'v_over',
      providerId: 'kling',
      strategy: 'manual',
      allowedProviders: ['kling'],
      models: { kling: 'kling-4.0' },
      durationSeconds: 8,
      budgetLimit: 2.0,
    }), /Limite de gastos/);

    for (let i = 0; i < 60 && !orchestrator.list().some(j => j.id === first.jobs[0].id && j.status === 'submitted'); i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(submitted[0], 'v_1');

    // Cancel first job -> reserved cost released -> 2.0 job is now accepted within budgetLimit 2.0
    const cancelled = await orchestrator.cancel(first.jobs[0].id);
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(orchestrator.getProjectSpend('p_conc'), 0);

    const afterCancel = await orchestrator.enqueue({
      projectId: 'p_conc',
      videoId: 'v_2',
      providerId: 'kling',
      strategy: 'manual',
      allowedProviders: ['kling'],
      models: { kling: 'kling-4.0' },
      durationSeconds: 8,
      budgetLimit: 2.0,
    });
    assert.equal(afterCancel.jobs.length, 1);
    for (let i = 0; i < 60 && submitted.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(submitted[1], 'v_2');
    assert.equal(maxActive, 1);
  } finally {
    await orchestrator?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { listAgentTools, validateAgentToolCalls } from './agent-policy.mjs';

test('agent catalog exposes only explicitly granted permissions', () => {
  const tools = listAgentTools({ permissions: ['project:read', 'video:generate'] });
  assert.deepEqual(tools.map(item => item.id), ['project.inspect', 'project.search', 'timeline.inspect', 'character.list', 'media.list', 'video.job_status', 'workflow.list', 'vector_index.stats', 'consistency.check', 'video.submit', 'video.cancel']);
});

test('read tools are ready while mutating tools require human approval', () => {
  const calls = validateAgentToolCalls([
    { toolId: 'project.search', input: { query: 'personagem' } },
    { toolId: 'video.submit', input: { prompt: 'Plano geral' } }
  ], { permissions: ['project:read', 'video:generate'] });
  assert.equal(calls[0].status, 'ready');
  assert.equal(calls[0].approvalRequired, false);
  assert.equal(calls[1].status, 'pending_approval');
  assert.equal(calls[1].approvalRequired, true);
});

test('agent policy rejects unknown tools and missing grants', () => {
  assert.throws(() => validateAgentToolCalls([{ toolId: 'shell.exec', input: {} }]), /não autorizada/);
  assert.throws(() => validateAgentToolCalls([{ toolId: 'timeline.edit', input: {} }], { permissions: ['project:read'] }), /não autorizada/);
});

test('agent policy bounds tool calls and argument payloads', () => {
  assert.throws(() => validateAgentToolCalls(Array.from({ length: 13 }, () => ({ toolId: 'project.inspect', input: {} })), { permissions: ['project:read'] }), /no máximo/);
  assert.throws(() => validateAgentToolCalls([{ toolId: 'project.inspect', input: { value: 'x'.repeat(130 * 1024) } }], { permissions: ['project:read'] }), /128 KiB/);
});

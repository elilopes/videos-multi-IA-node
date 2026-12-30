import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAgentExecutionService } from './agent-execution-service.mjs';

test('agent execution publishes persisted state changes for SSE consumers', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-agent-events-'));
  const filePath = path.join(dir, 'executions.json');
  const tool = {
    id: 'project.inspect',
    name: 'project_inspect',
    permission: 'project:read',
    approvalRequired: false,
    execute: async () => ({ ok: true }),
  };
  const service = createAgentExecutionService({
    filePath,
    adapter: { request: async () => ({ choices: [{ message: { role: 'assistant', content: 'Agent ready', tool_calls: [] } }] }) },
    tools: [tool],
    authorize: async () => true,
  });
  const events = [];
  const unsubscribe = service.subscribe(event => events.push(event));
  try {
    await service.recover();
    const execution = await service.start({
      actorId: 'admin-session',
      agentId: 'default',
      projectId: 'project-1',
      providerId: 'openai',
      model: 'test-model',
      messages: [{ role: 'user', content: 'Inspect this project.' }],
      allowedToolIds: ['project.inspect'],
    });
    assert.equal(execution.status, 'completed');
    assert.ok(events.length >= 2, 'start and completion should both publish updates');
    assert.ok(events.every(event => event.type === 'execution.updated' && typeof event.at === 'string'));
    const persisted = JSON.parse(await readFile(filePath, 'utf8'));
    assert.equal(persisted.executions[execution.id].status, 'completed');
  } finally {
    unsubscribe();
    await rm(dir, { recursive: true, force: true });
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { createComfyWorkflowStorage } from './comfyui-workflow-storage.mjs';

test('ComfyUI workflow folder storage configures, saves, lists and deletes project workflows', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'multiai-comfy-workflows-'));
  try {
    const storage = createComfyWorkflowStorage({ configPath: path.join(root, 'data', 'settings.json') });
    assert.equal((await storage.getSettings()).configured, false);
    await assert.rejects(() => storage.setDirectory('relative-folder'), /caminho absoluto/i);
    const folder = path.join(root, 'library');
    await storage.setDirectory(folder);
    const record = { id: 'wf_123', projectId: 'project_1', name: 'Teste', format: 'api', workflowJson: '{"1":{}}', workflowSourceJson: '', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), revision: 1 };
    await storage.save(record);
    const listed = await storage.list('project_1');
    assert.equal(listed.length, 1);
    assert.equal(listed[0].name, 'Teste');
    assert.deepEqual(await storage.remove('project_1', 'wf_123'), { deleted: true, id: 'wf_123' });
    assert.equal((await storage.list('project_1')).length, 0);
    const reloaded = createComfyWorkflowStorage({ configPath: path.join(root, 'data', 'settings.json') });
    assert.equal((await reloaded.getSettings()).directory, folder);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createTransformersRuntime } from './transformers-runtime.mjs';

test('registers, inventories and validates local Transformers checkpoints', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'multiai-transformers-'));
  const modelPath = path.join(root, 'checkpoint');
  try {
    await mkdir(modelPath);
    await writeFile(path.join(modelPath, 'config.json'), JSON.stringify({ model_type: 'llama', architectures: ['LlamaForCausalLM'], torch_dtype: 'bfloat16' }));
    await writeFile(path.join(modelPath, 'model.safetensors'), Buffer.from('weights-fixture'));
    const runtime = createTransformersRuntime({ pythonRuntimeManager: {}, modelsRoot: path.join(root, 'library') });
    const model = await runtime.registerLocal({ id: 'tiny-transformer', modelPath, name: 'Tiny Transformer' });
    assert.equal(model.modelType, 'llama');
    assert.equal(model.weightFormat, 'safetensors');
    assert.equal(model.sizeBytes, Buffer.byteLength('weights-fixture'));
    assert.equal((await runtime.validateModel('tiny-transformer')).valid, true);
    assert.match(model.weightFiles[0].sha256, /^[a-f0-9]{64}$/);
    assert.equal((await runtime.listModels())[0].installed, true);
    await writeFile(path.join(modelPath, 'model.safetensors'), Buffer.from('tampered-weights'));
    const integrity = await runtime.validateModel('tiny-transformer');
    assert.equal(integrity.valid, false);
    assert.equal(integrity.integrity, 'failed');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('rejects unsafe IDs and model folders without valid weights', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'multiai-transformers-invalid-'));
  try {
    const modelPath = path.join(root, 'empty'); await mkdir(modelPath);
    await writeFile(path.join(modelPath, 'config.json'), JSON.stringify({ model_type: 'bert' }));
    const runtime = createTransformersRuntime({ pythonRuntimeManager: {}, modelsRoot: path.join(root, 'library') });
    await assert.rejects(() => runtime.registerLocal({ id: '../escape', modelPath }), /ID de modelo Transformers inválido/);
    await assert.rejects(() => runtime.registerLocal({ id: 'no-weights', modelPath }), /Nenhum peso/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

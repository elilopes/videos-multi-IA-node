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

test('never reserves an artificial 1-byte estimate when registry sizeBytes is unavailable', async () => {
  const { readFile, writeFile: write } = await import('node:fs/promises');
  const { createResourceManager } = await import('./resource-manager.mjs');
  const root = await mkdtemp(path.join(os.tmpdir(), 'multiai-transformers-est-'));
  const modelPath = path.join(root, 'checkpoint');
  const libPath = path.join(root, 'library');
  try {
    await mkdir(modelPath);
    await writeFile(path.join(modelPath, 'config.json'), JSON.stringify({ model_type: 'llama' }));
    await writeFile(path.join(modelPath, 'model.safetensors'), Buffer.from('weights-data'));
    const resourceManager = createResourceManager({ budgets: { ramBytes: 10000 } });
    const pythonRuntimeManager = {
      provisionProfile: async () => ({ pythonPath: '/nonexistent/python' }),
      runProfile: async () => { throw new Error('worker unavailable'); },
      getProfile: async () => null
    };
    const runtime = createTransformersRuntime({ pythonRuntimeManager, resourceManager, modelsRoot: libPath });
    await runtime.registerLocal({ id: 'unknown-size', modelPath });
    const registryFile = path.join(libPath, 'registry.json');
    const registry = JSON.parse(await readFile(registryFile, 'utf8'));
    registry.models[0].sizeBytes = null;
    await write(registryFile, JSON.stringify(registry, null, 2));
    const originalReserve = resourceManager.reserve;
    let captured = null;
    resourceManager.reserve = async args => { captured = args; return originalReserve(args); };
    await assert.rejects(() => runtime.load({ id: 'unknown-size', task: 'text-generation', device: 'cpu' }));
    assert.equal(captured.estimatedBytes, null);
    assert.equal(captured.estimationStatus, 'unavailable');
    assert.equal((await resourceManager.snapshot()).reservations.length, 0, 'failed load must release reservation');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('transformers worker tracks estimatedWeightBytes, validates MPS, and clears caches on unload', async () => {
  const { readFile } = await import('node:fs/promises');
  const worker = await readFile(new URL('./python/transformers_llm_worker.py', import.meta.url), 'utf8');
  assert.ok(worker.includes('torch.mps.empty_cache()'));
  assert.ok(worker.includes('gc.collect()'));
  assert.ok(worker.includes('Apple MPS foi solicitado, mas não está disponível'));
  assert.ok(!worker.includes('CACHE[key] = {"model": model, "tokenizer": tokenizer, "task": task, "lastUsed"'));
  assert.ok(worker.includes('current_allocated_memory'));
  assert.ok(worker.includes('measurementScope'));
});


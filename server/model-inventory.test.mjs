import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createModelInventoryService } from './model-inventory.mjs';

const sha256 = value => createHash('sha256').update(value).digest('hex');

test('unified inventory consolidates Diffusers, LoRAs, GGUF, Transformers, integrity and compatibility', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'multiai-inv-'));
  try {
    const modelDir = path.join(root, 'cog5');
    const loraDir = path.join(modelDir, 'loras');
    await fs.mkdir(loraDir, { recursive: true });
    const weights = Buffer.from('diffusers-weights-data');
    const weightsHash = sha256(weights);
    await fs.writeFile(path.join(modelDir, 'model.safetensors'), weights);
    await fs.writeFile(path.join(modelDir, 'model_index.json'), JSON.stringify({ _class_name: 'CogVideoXPipeline' }));
    await fs.writeFile(path.join(modelDir, 'multiai-model.json'), JSON.stringify({
      schemaVersion: 1,
      modelId: 'cog5',
      modelVersion: 'CogVideoX 5B',
      repository: 'THUDM/CogVideoX-5b',
      revision: 'a'.repeat(40),
      totalBytes: weights.length,
      files: [{ path: 'model.safetensors', size: weights.length, sha256: weightsHash, sourceSha256: weightsHash }],
    }));

    const goodLora = Buffer.from('good-lora-bytes');
    const badLora = Buffer.from('corrupt-lora-bytes');
    await fs.writeFile(path.join(loraDir, 'style.safetensors'), goodLora);
    await fs.writeFile(path.join(loraDir, 'tampered.safetensors'), badLora);
    await fs.writeFile(path.join(loraDir, 'multiai-loras.json'), JSON.stringify({
      schemaVersion: 1,
      files: {
        'style.safetensors': { expectedSha256: sha256(goodLora), version: '1.0' },
        'tampered.safetensors': { expectedSha256: '0'.repeat(64) },
      },
    }));

    const inventory = createModelInventoryService({
      modelsRoot: root,
      localModelManager: {
        async list() {
          return [{ id: 'cog5', name: 'CogVideoX 5B', path: 'cog5', totalBytes: weights.length, files: 1, revision: 'a'.repeat(40), repository: 'THUDM/CogVideoX-5b' }];
        },
      },
      nativeLlmRuntime: {
        async status() { return { available: true, version: 'b5000' }; },
        async listModels() {
          return [{ id: 'llama-3', name: 'Llama 3 GGUF', quantization: 'Q4_K_M', sizeBytes: 4096, loaded: true, expectedSha256: 'b'.repeat(64) }];
        },
      },
      transformersRuntime: {
        async status() { return { torch: '2.6.0', transformers: '4.49.0', cudaAvailable: false, mpsAvailable: false }; },
        async listModels() {
          return [{ id: 'qwen-text', name: 'Qwen Text', installed: true, loaded: false, revision: 'c'.repeat(40), tasks: ['text-generation'], sizeBytes: 2048 }];
        },
      },
      pythonRuntimeManager: {
        async detect() { return { selected: { executable: '/usr/bin/python3', python: '3.11.2', torch: '2.6.0', diffusers: '0.32.2', modules: { torch: true, diffusers: true }, cuda: { available: false }, mps: { available: false } } }; },
      },
      resourceManager: {
        async snapshot() { return { reservations: [{ id: 'r1', runtime: 'gguf' }] }; },
      },
    });

    const report = await inventory.build({ verifyChecksums: true });
    assert.equal(report.summary.totalItems, 5);
    assert.equal(report.summary.byRuntime.diffusers, 3);
    assert.equal(report.summary.byRuntime.gguf, 1);
    assert.equal(report.summary.byRuntime.transformers, 1);
    assert.equal(report.summary.byKind.model, 3);
    assert.equal(report.summary.byKind.lora, 2);
    assert.equal(report.summary.byIntegrity.verified, 4);
    assert.equal(report.summary.byIntegrity.tampered, 1);
    assert.equal(report.summary.overallIntegrity, 'tampered');
    assert.equal(report.summary.loadedItems, 1);
    const tampered = report.items.find(item => item.name === 'tampered.safetensors');
    assert.equal(tampered.installState, 'error');
    assert.equal(report.resources.reservations.length, 1);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('unified inventory flags incomplete partial downloads without failing', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'multiai-inv-part-'));
  try {
    const modelDir = path.join(root, 'wan21');
    await fs.mkdir(modelDir, { recursive: true });
    await fs.writeFile(path.join(modelDir, 'weights.safetensors.partial'), Buffer.from('abc'));
    const inventory = createModelInventoryService({
      modelsRoot: root,
      localModelManager: { async list() { return [{ id: 'wan21', name: 'Wan 2.1' }]; } },
    });
    const report = await inventory.build();
    assert.equal(report.items[0].integrity, 'incomplete');
    assert.equal(report.items[0].installState, 'incomplete');
    assert.equal(report.items[0].partialFileCount, 1);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createModelInventoryService } from './model-inventory.mjs';

const sha256 = value => createHash('sha256').update(value).digest('hex');

test('unified inventory consolidates runtimes, forbids Diffusers FP8 claim, and verifies actual files on disk', async () => {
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

    const ggufPath = path.join(root, 'llama-3.gguf');
    const ggufBytes = Buffer.from('GGUF-dummy-content');
    await fs.writeFile(ggufPath, ggufBytes);

    const tfDir = path.join(root, 'qwen-text');
    await fs.mkdir(tfDir, { recursive: true });
    const tfBytes = Buffer.from('tf-weights-bytes');
    await fs.writeFile(path.join(tfDir, 'model.safetensors'), tfBytes);

    const inventory = createModelInventoryService({
      modelsRoot: root,
      localModelManager: {
        async list() {
          return [{ id: 'cog5', name: 'CogVideoX 5B', path: 'cog5', totalBytes: weights.length, files: 1, revision: 'a'.repeat(40), repository: 'THUDM/CogVideoX-5b' }];
        },
      },
      nativeLlmRuntime: {
        async status() { return { executableAvailable: true, version: 'b5000', modelsRoot: root }; },
        async listModels() {
          return [{ id: 'llama-3', name: 'Llama 3 GGUF', path: ggufPath, quantization: 'Q4_K_M', sizeBytes: ggufBytes.length, loaded: true, expectedSha256: sha256(ggufBytes) }];
        },
      },
      transformersRuntime: {
        async status() { return { torch: '2.6.0', transformers: '4.49.0', cudaAvailable: false, mpsAvailable: false }; },
        async listModels() {
          return [{
            id: 'qwen-text',
            name: 'Qwen Text',
            installed: true,
            loaded: false,
            modelPath: tfDir,
            revision: 'c'.repeat(40),
            tasks: ['text-generation'],
            sizeBytes: tfBytes.length,
            weightFiles: [{ path: 'model.safetensors', sizeBytes: tfBytes.length, sha256: sha256(tfBytes) }],
          }];
        },
      },
      pythonRuntimeManager: {
        async detect() { return { selected: { executable: '/usr/bin/python3', python: '3.11.2', torch: '2.6.0', diffusers: '0.32.2', modules: { torch: true, diffusers: true, bitsandbytes: false }, cuda: { available: false }, mps: { available: false } } }; },
      },
      resourceManager: {
        async snapshot() { return { reservations: [{ id: 'r1', runtime: 'gguf' }] }; },
      },
    });

    // Without verifyChecksums: manifest presence MUST report "declared", never "verified".
    const fastReport = await inventory.build({ verifyChecksums: false });
    assert.equal(fastReport.summary.byIntegrity.verified, 0);
    assert.equal(fastReport.summary.byIntegrity.declared, 5);
    assert.equal(fastReport.summary.overallIntegrity, 'declared');
    const cogFast = fastReport.items.find(item => item.id === 'cog5');
    assert.ok(!cogFast.compatibility.quantizations.includes('fp8'), 'Diffusers must NOT claim FP8 support');
    assert.ok(cogFast.compatibility.tasks.includes('text-to-video'));
    assert.ok(cogFast.compatibility.tasks.includes('image-to-video'));
    assert.equal(cogFast.checksumChecked, false);

    // With verifyChecksums: actual SHA-256 verification on disk separates verified vs tampered.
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
    assert.equal(tampered.checksumChecked, true);
    assert.equal(report.resources.reservations.length, 1);
    assert.ok(report.compatibilityMatrix.summary.totalModels >= 20);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('unified inventory flags incomplete partial downloads and native-only CUDA requirements', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'multiai-inv-part-'));
  try {
    const modelDir = path.join(root, 'wan21');
    await fs.mkdir(modelDir, { recursive: true });
    await fs.writeFile(path.join(modelDir, 'weights.safetensors.partial'), Buffer.from('abc'));
    const inventory = createModelInventoryService({
      modelsRoot: root,
      localModelManager: { async list() { return [{ id: 'wan21', name: 'Wan 2.1' }]; } },
      pythonRuntimeManager: { async getProfile() { return { pythonPath: '/profiles/native-wan21/bin/python', pythonVersion: '3.12.4', modules: { torch: true, torchvision: true, diffusers: true, transformers: true, accelerate: true, safetensors: true, peft: true }, versions: { torch: '2.7.1', diffusers: '0.35.1', peft: '0.17.0' }, validation: { ok: true, pipCheckOk: true, validatedAt: '2026-12-30T00:00:00.000Z' } }; } },
    });
    const report = await inventory.build();
    assert.equal(report.items[0].runtime, 'native');
    assert.equal(report.items[0].integrity, 'incomplete');
    assert.equal(report.items[0].installState, 'incomplete');
    assert.equal(report.items[0].partialFileCount, 1);
    assert.equal(report.items[0].compatibility.requiresCuda, true);
    assert.equal(report.items[0].compatibility.hostCompatible, false);
    assert.equal(report.items[0].dependencies.find(item => item.name === 'python').available, true);
    assert.equal(report.items[0].dependencies.find(item => item.name === 'peft').available, true);
    assert.equal(report.items[0].compatibility.homologationStatus, 'dependencies-validated');
    assert.equal(report.items[0].compatibility.dependencyValidation.pipCheckOk, true);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

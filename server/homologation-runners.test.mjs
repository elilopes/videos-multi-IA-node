import test from 'node:test';
import assert from 'node:assert/strict';
import { createResourceManager } from './resource-manager.mjs';
import { runSimultaneousResidencyCheck } from '../scripts/test-real-simultaneous-residency.mjs';
import { runQuantizationMatrix, checkPrecisionSupport } from '../scripts/test-real-quantization-matrix.mjs';
import { runOffloadRecoverySuite } from '../scripts/test-real-offload-recovery.mjs';

test('simultaneous residency check proves distinct runtimes under shared budget and zero leaks', async () => {
  const rm = createResourceManager({ budgets: { ramBytes: 10000, vramBytes: 10000, mpsBytes: 0 } });
  const report = await runSimultaneousResidencyCheck({
    resourceManager: rm,
    loaders: [
      {
        runtime: 'gguf',
        id: 'chat',
        load: () => rm.reserve({ id: 'gguf:chat', runtime: 'gguf', modelId: 'chat', device: 'cpu', estimatedBytes: 3000 }),
        infer: async () => 'ok-gguf',
        unload: () => rm.release('gguf:chat'),
      },
      {
        runtime: 'transformers',
        id: 'embed',
        load: () => rm.reserve({ id: 'tf:embed', runtime: 'transformers', modelId: 'embed', device: 'gpu', estimatedBytes: 4000 }),
        infer: async () => 'ok-tf',
        unload: () => rm.release('tf:embed'),
      },
    ],
  });
  assert.equal(report.ok, true);
  assert.deepEqual(report.distinctRuntimes.sort(), ['gguf', 'transformers']);
  assert.equal(report.peakReservations, 2);
  assert.equal(report.leakedReservations, 0);
});

test('simultaneous residency check fails cleanly when single runtime leaks or budget is exceeded', async () => {
  const rm = createResourceManager({ budgets: { ramBytes: 5000, vramBytes: 5000, mpsBytes: 0 } });
  const report = await runSimultaneousResidencyCheck({
    resourceManager: rm,
    loaders: [
      {
        runtime: 'gguf',
        id: 'a',
        load: () => rm.reserve({ id: 'gguf:a', runtime: 'gguf', modelId: 'a', device: 'cpu', estimatedBytes: 4000 }),
        infer: async () => 'ok',
        unload: () => rm.release('gguf:a'),
      },
      {
        runtime: 'transformers',
        id: 'b',
        load: () => rm.reserve({ id: 'tf:b', runtime: 'transformers', modelId: 'b', device: 'cpu', estimatedBytes: 4000 }),
        infer: async () => 'ok',
        unload: () => rm.release('tf:b'),
      },
    ],
  });
  assert.equal(report.ok, false);
  assert.equal(report.leakedReservations, 0);
});

test('quantization matrix skips unsupported precisions transparently and validates supported ones', async () => {
  const rm = createResourceManager({ budgets: { ramBytes: 10000, vramBytes: 10000, mpsBytes: 0 } });
  assert.equal(checkPrecisionSupport({ mode: { id: 'fp16', label: 'FP16' }, device: 'cpu' }).supported, false);
  assert.equal(checkPrecisionSupport({ mode: { id: 'bf16', label: 'BF16' }, device: 'cuda', bf16Supported: false }).supported, false);
  assert.equal(checkPrecisionSupport({ mode: { id: 'int4', label: 'INT4' }, device: 'cuda', intQuantSupported: false }).supported, false);

  const report = await runQuantizationMatrix({
    resourceManager: rm,
    capabilities: { device: 'cuda', bf16Supported: true, intQuantSupported: false },
    runCase: async mode => {
      await rm.reserve({ id: `q:${mode.id}`, runtime: 'transformers', modelId: mode.id, device: 'gpu', estimatedBytes: 1000 });
      await rm.release(`q:${mode.id}`);
      return { output: 'QUANT_OK' };
    },
  });
  assert.equal(report.ok, true);
  assert.equal(report.passed, 3); // fp16, bf16, fp32
  assert.equal(report.skipped, 2); // int4, int8
  assert.equal(report.leakedReservations, 0);
});

test('offload and recovery suite validates offload modes, rollback, and restart resumption', async () => {
  const rm = createResourceManager({ budgets: { ramBytes: 10000, vramBytes: 10000, mpsBytes: 0 } });
  const seen = [];
  const report = await runOffloadRecoverySuite({
    resourceManager: rm,
    testOffloadMode: async mode => {
      seen.push(mode);
      await rm.reserve({ id: `offload:${mode}`, runtime: 'diffusers', modelId: 'cog5', device: 'gpu', estimatedBytes: 2000 });
      await rm.release(`offload:${mode}`);
      return { offload: mode };
    },
    testFailureRollback: async () => {
      await rm.reserve({ id: 'fail:1', runtime: 'diffusers', modelId: 'cog5', device: 'gpu', estimatedBytes: 2000 });
      await rm.release('fail:1');
      return { rollbackVerified: true };
    },
    testRestartRecovery: async () => ({ resumed: true }),
  });
  assert.equal(report.ok, true);
  assert.deepEqual(seen, ['model', 'sequential', 'none']);
  assert.equal(report.leakedReservations, 0);
});

test('windows policy enforces Windows 11/10 support, 8/8.1 experimental opt-in, and blocks Windows 7/x86', async () => {
  const { evaluateWindowsPolicy } = await import('../scripts/check-windows-runtime.mjs');
  const win11 = evaluateWindowsPolicy({ platform: 'win32', release: '10.0.22631', arch: 'x64', nodeVersion: '22.14.0', env: {} });
  assert.equal(win11.supportLevel, 'supported');
  assert.equal(win11.localAllowed, true);

  const win10 = evaluateWindowsPolicy({ platform: 'win32', release: '10.0.19045', arch: 'x64', nodeVersion: '22.14.0', env: {} });
  assert.equal(win10.supportLevel, 'supported-with-warning');
  assert.equal(win10.localAllowed, true);

  const win81Blocked = evaluateWindowsPolicy({ platform: 'win32', release: '6.3.9600', arch: 'x64', nodeVersion: '22.14.0', env: {} });
  assert.equal(win81Blocked.experimental, true);
  assert.equal(win81Blocked.localAllowed, false);

  const win81OptIn = evaluateWindowsPolicy({
    platform: 'win32',
    release: '6.3.9600',
    arch: 'x64',
    nodeVersion: '22.14.0',
    env: { MULTIAI_ALLOW_LEGACY_WINDOWS: '1', NODE_SKIP_PLATFORM_CHECK: '1' },
  });
  assert.equal(win81OptIn.experimental, true);
  assert.equal(win81OptIn.localAllowed, true);

  const win7 = evaluateWindowsPolicy({ platform: 'win32', release: '6.1.7601', arch: 'x64', nodeVersion: '22.14.0', env: {} });
  assert.equal(win7.supportLevel, 'unsupported');
  assert.equal(win7.localAllowed, false);

  const winX86 = evaluateWindowsPolicy({ platform: 'win32', release: '10.0.22631', arch: 'ia32', nodeVersion: '22.14.0', env: {} });
  assert.equal(winX86.localAllowed, false);
});

test('video models homologation honestly skips unavailable CUDA/checkpoints and passes validated tasks with zero leaks', async () => {
  const { runVideoModelsHomologation } = await import('../scripts/test-real-video-models.mjs');
  const rm = createResourceManager({ budgets: { ramBytes: 10000, vramBytes: 10000, mpsBytes: 0 } });
  const report = await runVideoModelsHomologation({
    modelIds: ['wan21', 'cog5', 'svd'],
    hostCapabilities: { platform: 'linux', cudaAvailable: false, mpsAvailable: false, pythonVersion: '3.11.2' },
    resourceManager: rm,
    validateModel: async ({ modelId }) => ({ ready: modelId === 'cog5', notes: 'checkpoint ausente' }),
    runGeneration: async ({ modelId, task }) => {
      await rm.reserve({ id: `${modelId}:${task}`, runtime: 'diffusers', modelId, device: 'cpu', estimatedBytes: 1000 });
      rm.release(`${modelId}:${task}`);
      return { outputPath: `/tmp/${modelId}-${task}.mp4` };
    },
    verifyVideo: async () => ({ valid: true, durationSeconds: 1 }),
  });
  assert.equal(report.ok, true);
  assert.equal(report.leakedReservations, 0);
  // wan21 skipped (requires CUDA), svd skipped (not ready), cog5 T2V passed, cog5 I2V skipped (no image)
  assert.equal(report.passed, 1);
  assert.equal(report.skipped, 3);
  assert.equal(report.failed, 0);
});

test('GGUF multi-instance stress validates simultaneous tasks and crash recovery without leaks', async () => {
  const { runGgufMultiInstanceStress } = await import('../scripts/test-real-gguf-multimodal.mjs');
  const rm = createResourceManager({ budgets: { ramBytes: 10000, vramBytes: 10000, mpsBytes: 0 } });
  const active = new Map();
  const fakeRuntime = {
    async loadModel({ id, task }) {
      const key = `${id}:${task}`;
      active.set(key, { id, task });
      await rm.reserve({ id: `llama.cpp:${key}`, runtime: 'llama.cpp', modelId: id, device: 'cpu', estimatedBytes: 2000 });
    },
    async status() {
      return { instances: [...active.values()] };
    },
    async chat() { return { choices: [{ message: { content: 'OK' } }] }; },
    async embeddings() { return { data: [{ embedding: [0.1, 0.2] }] }; },
    async unloadModel() {
      for (const key of active.keys()) rm.release(`llama.cpp:${key}`);
      active.clear();
    },
  };
  const report = await runGgufMultiInstanceStress({
    runtime: fakeRuntime,
    resourceManager: rm,
    chatModel: 'chat-a',
    embeddingModel: 'embed-a',
    simulateCrash: async () => {
      for (const key of active.keys()) rm.release(`llama.cpp:${key}`);
      active.clear();
    },
  });
  assert.equal(report.ok, true);
  assert.equal(report.passed, 2);
  assert.equal(report.leakedReservations, 0);
});

test('integrated production flow executes all 7 stages and verifies zero leaks', async () => {
  const { runIntegratedProductionFlow } = await import('../scripts/test-integrated-production.mjs');
  const rm = createResourceManager();
  const report = await runIntegratedProductionFlow({
    modelId: 'cog5',
    runtime: 'diffusers',
    resourceManager: rm,
    getInventory: async () => ({
      items: [{ id: 'cog5', runtime: 'diffusers', installState: 'installed', integrity: 'declared', compatibility: { hostCompatible: true, tasks: ['text-to-video'] } }],
    }),
    verifyChecksums: async () => ({ valid: true, integrity: 'verified', filesChecked: 2 }),
    generateVideo: async () => ({ outputPath: '/tmp/out.mp4' }),
    validateMediaFile: async () => ({ valid: true, durationSeconds: 2, video: { codec_name: 'h264' } }),
    registerResult: async () => ({ id: 'asset-1' }),
    unloadRuntime: async () => {},
  });
  assert.equal(report.ok, true);
  assert.equal(report.passedStages, 7);
  assert.equal(report.leakedReservations, 0);
});

test('localModelManager verify, cleanupPartials, remove and restore lifecycle + telemetry helper', async () => {
  const { mkdtemp, mkdir, writeFile, rm: rmDir } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const { createHash } = await import('node:crypto');
  const { createLocalModelManager } = await import('./local-model-manager.mjs');
  const { readProcessRss, collectHostMemoryTelemetry } = await import('./memory-telemetry.mjs');

  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-lifecycle-'));
  try {
    const modelDir = path.join(dir, 'cog5');
    await mkdir(modelDir, { recursive: true });
    const content = Buffer.from('weights-ok');
    const digest = createHash('sha256').update(content).digest('hex');
    await writeFile(path.join(modelDir, 'model.safetensors'), content);
    await writeFile(path.join(modelDir, 'model.safetensors.partial'), Buffer.from('part'));
    await writeFile(path.join(modelDir, 'multiai-model.json'), JSON.stringify({
      schemaVersion: 1,
      revision: 'a'.repeat(40),
      files: [{ path: 'model.safetensors', size: content.length, sha256: digest }],
    }));

    const manager = createLocalModelManager({ modelsRoot: dir });
    const incomplete = await manager.verify({ modelId: 'cog5' });
    assert.equal(incomplete.integrity, 'incomplete');
    assert.equal(incomplete.partialFiles.length, 1);

    const cleaned = await manager.cleanupPartials({ modelId: 'cog5' });
    assert.equal(cleaned.removedCount, 1);

    const verified = await manager.verify({ modelId: 'cog5' });
    assert.equal(verified.valid, true);
    assert.equal(verified.integrity, 'verified');

    const removed = await manager.remove({ modelId: 'cog5' });
    assert.equal(removed.removed, true);
    assert.equal(removed.restorable, true);

    const restored = await manager.restore({ modelId: 'cog5', backupId: removed.backupId });
    assert.equal(restored.restored, true);

    const rss = await readProcessRss(process.pid);
    if (process.platform === 'linux') {
      assert.ok(rss.bytes > 0);
      assert.equal(rss.source, 'proc-vmrss');
    }
    const host = await collectHostMemoryTelemetry();
    assert.equal(host.ram.measured, true);
    assert.ok(host.ram.totalBytes > 0);
  } finally {
    await rmDir(dir, { recursive: true, force: true });
  }
});

test('video models homologation rejects all-skipped runs and enforces requiredFamilies + categorization', async () => {
  const { runVideoModelsHomologation } = await import('../scripts/test-real-video-models.mjs');
  const rm = createResourceManager({ budgets: { ramBytes: 10000, vramBytes: 10000, mpsBytes: 0 } });
  const allSkipped = await runVideoModelsHomologation({
    modelIds: ['wan21', 'cog5'],
    hostCapabilities: { platform: 'linux', cudaAvailable: false, mpsAvailable: false },
    resourceManager: rm,
    validateModel: async () => ({ ready: false, notes: 'Pesos locais ausentes.' }),
  });
  assert.equal(allSkipped.passed, 0);
  assert.ok(allSkipped.skipped >= 2);
  assert.equal(allSkipped.ok, false);
  assert.ok(allSkipped.missingHardware.some(item => item.modelId === 'wan21'));
  assert.ok(allSkipped.incompatibilities.some(item => item.modelId === 'cog5'));
  assert.ok(allSkipped.approvalCriteria.rejectionReasons.some(r => /totalmente ignorada/i.test(r)));

  const missingFamily = await runVideoModelsHomologation({
    modelIds: ['cog5'],
    hostCapabilities: { platform: 'linux', cudaAvailable: true },
    resourceManager: rm,
    validateModel: async () => ({ ready: true }),
    runGeneration: async () => ({ outputPath: '/tmp/cog5.mp4' }),
    verifyVideo: async () => ({ valid: true }),
    requiredFamilies: ['wan'],
  });
  assert.equal(missingFamily.passed, 1);
  assert.equal(missingFamily.ok, false);
  assert.deepEqual(missingFamily.approvalCriteria.missingRequiredFamilies, ['wan']);
});

test('integrated production flow fails on orphan workers and verifies independent ffprobe parsing', async () => {
  const { mkdtemp, writeFile, rm: rmDir } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const { runIntegratedProductionFlow, verifyMediaWithFfprobe } = await import('../scripts/test-integrated-production.mjs');

  const rm = createResourceManager();
  const orphanReport = await runIntegratedProductionFlow({
    modelId: 'cog5',
    resourceManager: rm,
    getInventory: async () => ({
      items: [{ id: 'cog5', runtime: 'diffusers', installState: 'installed', integrity: 'verified', compatibility: { hostCompatible: true, tasks: ['text-to-video'] } }],
    }),
    verifyChecksums: async () => ({ valid: true, integrity: 'verified', filesChecked: 1 }),
    generateVideo: async () => ({ outputPath: '/tmp/out.mp4' }),
    validateMediaFile: async () => ({ valid: true, durationSeconds: 2, video: { codec_name: 'h264' } }),
    registerResult: async () => ({ id: 'asset-1' }),
    unloadRuntime: async () => {},
    getActiveWorkers: () => [{ workerPath: 'diffusers_worker.py', pid: 99999 }],
  });
  assert.equal(orphanReport.ok, false);
  assert.equal(orphanReport.activeWorkers.length, 1);

  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-ffprobe-test-'));
  try {
    const mp4 = path.join(dir, 'sample.mp4');
    await writeFile(mp4, Buffer.alloc(1024, 1));
    const probeOk = await verifyMediaWithFfprobe(mp4, {
      execImpl: async () => ({
        stdout: JSON.stringify({
          format: { duration: '2.5' },
          streams: [{ codec_type: 'video', codec_name: 'h264', width: 512, height: 512, avg_frame_rate: '24/1' }],
        }),
      }),
    });
    assert.equal(probeOk.valid, true);
    assert.equal(probeOk.video.codec_name, 'h264');
    assert.equal(probeOk.durationSeconds, 2.5);
  } finally {
    await rmDir(dir, { recursive: true, force: true });
  }
});

test('concurrency stress, comparative benchmark, multi-gpu, certification matrix, and multi-accelerator telemetry', async () => {
  const { mkdtemp, mkdir, writeFile, rm: rmDir } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const { runConcurrencyStressSuite } = await import('../scripts/test-real-concurrency-stress.mjs');
  const { runRuntimeBenchmark } = await import('../scripts/benchmark-runtimes.mjs');
  const { runMultiGpuHomologation } = await import('../scripts/test-real-multi-gpu.mjs');
  const { buildCertificationMatrix } = await import('./certification-matrix.mjs');
  const { collectHostMemoryTelemetry } = await import('./memory-telemetry.mjs');

  // Concurrency stress
  const rmStress = createResourceManager({ budgets: { ramBytes: 100000, vramBytes: 100000, mpsBytes: 0 } });
  const stressReport = await runConcurrencyStressSuite({
    resourceManager: rmStress,
    runTask: async () => { await new Promise(r => setTimeout(r, 10)); },
    concurrentCount: 4,
    queueMaxActive: 2,
    timeoutMs: 40,
    rounds: 2,
  });
  assert.equal(stressReport.ok, true);
  assert.equal(stressReport.passedStages, 4);
  assert.equal(stressReport.leakedReservations, 0);

  // Benchmarks
  const rmBench = createResourceManager({ budgets: { ramBytes: 100000, vramBytes: 100000, mpsBytes: 0 } });
  const emptyBench = await runRuntimeBenchmark({ cases: [], resourceManager: rmBench });
  assert.equal(emptyBench.ok, false);
  const benchReport = await runRuntimeBenchmark({
    resourceManager: rmBench,
    collectMemory: async () => ({
      ram: { usedBytes: 1024 * 1024 },
      processMemory: { rssBytes: 512 * 1024 },
      gpu: { source: 'rocm-smi', devices: [{ usedBytes: 4096 }] },
    }),
    cases: [{
      id: 'diffusers:cog5:rocm',
      runtime: 'diffusers',
      modelId: 'cog5',
      device: 'rocm',
      dtype: 'float16',
      width: 512,
      height: 512,
      fps: 24,
      frames: 24,
      infer: async () => ({ ok: true, frames: 24, fps: 24 }),
    }],
  });
  assert.equal(benchReport.ok, true);
  assert.equal(benchReport.results[0].memory.vramPeakBytes, 4096);
  assert.equal(benchReport.results[0].memory.gpuSource, 'rocm-smi');

  // Multi-GPU
  const rmGpu = createResourceManager({ budgets: { ramBytes: 100000, vramBytes: 100000, mpsBytes: 0 } });
  const singleGpuRejected = await runMultiGpuHomologation({
    detectDevices: async () => ({ devices: [{ index: 0, backend: 'cuda' }] }),
    resourceManager: rmGpu,
    runOnDevice: async () => ({ device: 'cuda:0' }),
  });
  assert.equal(singleGpuRejected.ok, false);

  const multiGpuPassed = await runMultiGpuHomologation({
    detectDevices: async () => ({ devices: [{ index: 0, backend: 'cuda' }, { index: 1, backend: 'cuda' }] }),
    resourceManager: rmGpu,
    runOnDevice: async ({ device }) => ({ device }),
  });
  assert.equal(multiGpuPassed.ok, true);
  assert.equal(multiGpuPassed.passed, 4);
  assert.equal(multiGpuPassed.leakedReservations, 0);

  // Certification matrix honestly tracks declared vs contract-tested vs hardware-certified
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-cert-'));
  try {
    const reportsDir = path.join(dir, 'reports');
    await mkdir(reportsDir, { recursive: true });
    await writeFile(path.join(reportsDir, 'video-report.json'), JSON.stringify({
      suite: 'real-video-models',
      executedAt: '2026-12-29T00:00:00.000Z',
      host: { platform: 'linux', cudaAvailable: true },
      results: [{ modelId: 'cog5', task: 'text-to-video', runtime: 'diffusers', status: 'passed', durationMs: 1200, verification: { valid: true } }],
    }));
    const cert = await buildCertificationMatrix({ reportDirs: [reportsDir] });
    const cog5 = cert.models.find(m => m.modelId === 'cog5');
    const wan21 = cert.models.find(m => m.modelId === 'wan21');
    assert.equal(cog5.taskEvidence['text-to-video'].tier, 'hardware-certified');
    assert.equal(cog5.taskEvidence['image-to-video'].tier, 'contract-tested');
    assert.equal(cog5.certificationTier, 'partially-hardware-certified');
    assert.equal(wan21.certificationTier, 'declared');
  } finally {
    await rmDir(dir, { recursive: true, force: true });
  }

  // Multi-accelerator telemetry parsing
  const rocmAndXpuHost = await collectHostMemoryTelemetry({
    platform: 'linux',
    execImpl: async (cmd) => {
      if (cmd === 'rocm-smi') {
        return { stdout: JSON.stringify({ card0: { 'Card Series': 'Radeon RX 7900 XTX', 'VRAM Total Memory (B)': '25769803776', 'VRAM Total Used Memory (B)': '1073741824' } }) };
      }
      if (cmd === 'xpu-smi') {
        return { stdout: JSON.stringify({ device_list: [{ device_id: 0, device_name: 'Intel Arc A770', memory_physical_size_byte: 17179869184 }] }) };
      }
      throw new Error('unavailable');
    },
  });
  assert.equal(rocmAndXpuHost.gpu.available, true);
  assert.equal(rocmAndXpuHost.gpu.multiGpu, true);
  assert.ok(rocmAndXpuHost.gpu.devices.some(d => d.backend === 'rocm' && d.vendor === 'AMD'));
  assert.ok(rocmAndXpuHost.gpu.devices.some(d => d.backend === 'xpu' && d.vendor === 'Intel'));
});




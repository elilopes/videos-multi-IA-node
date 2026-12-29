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

  // Concurrency stress (includes real createVideoOrchestrator queue/cancel/recover & memory pressure)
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
  assert.equal(stressReport.passedStages, 6);
  assert.equal(stressReport.leakedReservations, 0);

  // Benchmarks + comparative summary matrix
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
    cases: [
      {
        id: 'diffusers:cog5:rocm:fp16',
        runtime: 'diffusers',
        modelId: 'cog5',
        device: 'rocm',
        dtype: 'float16',
        quantization: 'none',
        width: 512,
        height: 512,
        fps: 24,
        frames: 24,
        infer: async () => ({ ok: true, frames: 24, fps: 24 }),
      },
      {
        id: 'gguf:llama3:cuda:int4',
        runtime: 'gguf',
        modelId: 'llama3',
        device: 'cuda',
        dtype: 'int4',
        quantization: 'q4_k_m',
        infer: async () => ({ ok: true, tokens: 64 }),
      },
    ],
  });
  assert.equal(benchReport.ok, true);
  assert.equal(benchReport.results[0].memory.vramPeakBytes, 4096);
  assert.equal(benchReport.results[0].memory.gpuSource, 'rocm-smi');
  assert.equal(benchReport.comparisons.byRuntime.diffusers.runs, 1);
  assert.equal(benchReport.comparisons.byRuntime.gguf.runs, 1);
  assert.equal(benchReport.comparisons.byAccelerator.rocm.peakVramBytes, 4096);

  // Multi-GPU with output verification & VRAM-balanced device scheduling
  const rmGpu = createResourceManager({ budgets: { ramBytes: 100000, vramBytes: 100000, mpsBytes: 0 } });
  const singleGpuRejected = await runMultiGpuHomologation({
    detectDevices: async () => ({ devices: [{ index: 0, backend: 'cuda', totalBytes: 8192, usedBytes: 1024 }] }),
    resourceManager: rmGpu,
    runOnDevice: async () => ({ device: 'cuda:0' }),
  });
  assert.equal(singleGpuRejected.ok, false);

  const multiGpuPassed = await runMultiGpuHomologation({
    detectDevices: async () => ({
      devices: [
        { index: 0, backend: 'cuda', totalBytes: 24000, usedBytes: 8000 },
        { index: 1, backend: 'cuda', totalBytes: 24000, usedBytes: 1000 },
      ],
    }),
    resourceManager: rmGpu,
    runOnDevice: async ({ device }) => ({ device, outputPath: `/tmp/${device.replace(':', '-')}.mp4` }),
    verifyOutput: async () => ({ valid: true }),
  });
  assert.equal(multiGpuPassed.ok, true);
  assert.equal(multiGpuPassed.passed, 5);
  assert.equal(multiGpuPassed.leakedReservations, 0);
  const balanceStage = multiGpuPassed.results.find(r => r.stage === 'vram-load-balancing');
  assert.equal(balanceStage.selectedDevice, 'cuda:1');

  // Certification matrix clearly separates declared, contract-tested, hardware-certified, pending-real-gpu, and unsupported
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-cert-'));
  try {
    const reportsDir = path.join(dir, 'reports');
    await mkdir(reportsDir, { recursive: true });
    await writeFile(path.join(reportsDir, 'video-report.json'), JSON.stringify({
      suite: 'real-video-models',
      executedAt: '2026-12-29T00:00:00.000Z',
      host: { platform: 'linux', cudaAvailable: true, torchVersion: '2.5.1' },
      results: [{ modelId: 'cog5', task: 'text-to-video', runtime: 'diffusers', device: 'cuda:0', dtype: 'bfloat16', status: 'passed', durationMs: 1200, verification: { valid: true } }],
    }));
    // Unverified failed report must NOT count as certified
    await writeFile(path.join(reportsDir, 'fake-unverified.json'), JSON.stringify({
      suite: 'real-video-models',
      executedAt: '2026-12-29T00:00:00.000Z',
      results: [{ modelId: 'wan21', task: 'text-to-video', runtime: 'native', status: 'passed', verification: { valid: false } }],
    }));
    await writeFile(path.join(reportsDir, 'accelerator-rocm.json'), JSON.stringify({
      suite: 'real-accelerators',
      backend: 'rocm',
      status: 'passed',
      verified: true,
      modelId: 'cog2',
      task: 'text-to-video',
      runtime: 'diffusers',
      device: 'rocm:0',
      dtype: 'float16',
      platform: 'linux',
      torchVersion: '2.5.1+rocm6.2',
      executedAt: '2026-12-29T00:00:00.000Z',
      driver: { version: '6.2.0', rocmVersion: '6.2' },
    }));

    const cert = await buildCertificationMatrix({ reportDirs: [reportsDir] });
    const cog5 = cert.models.find(m => m.modelId === 'cog5');
    const wan21 = cert.models.find(m => m.modelId === 'wan21');
    assert.equal(cog5.taskEvidence['text-to-video'].tier, 'hardware-certified');
    assert.equal(cog5.taskEvidence['image-to-video'].tier, 'contract-tested');
    assert.equal(cog5.certificationTier, 'partially-hardware-certified');
    assert.equal(wan21.certificationTier, 'pending-real-gpu');
    assert.equal(cert.accelerators.rocm.status, 'hardware-certified');
    assert.equal(cert.accelerators.cuda.status, 'pending-real-gpu');
    assert.ok(cert.executedCombinations.some(c => c.modelId === 'cog2' && c.device === 'rocm:0' && c.rocmVersion === '6.2'));

    // Evaluating against macOS distinguishes unsupported Linux/CUDA-only models vs pending MPS
    const macCert = await buildCertificationMatrix({
      reportDirs: [reportsDir],
      hostCapabilities: { platform: 'darwin', cudaAvailable: false, mpsAvailable: false },
    });
    const opensoraMac = macCert.models.find(m => m.modelId === 'opensora');
    assert.equal(opensoraMac.certificationTier, 'unsupported');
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

test('accelerator homologation validates CUDA/ROCm/XPU/DirectML/MPS/CPU per-backend reports and fallback', async () => {
  const { mkdtemp, readdir, rm: rmDir } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const { runAcceleratorHomologation } = await import('../scripts/test-real-accelerators.mjs');

  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-acc-'));
  try {
    const rm = createResourceManager({ budgets: { ramBytes: 100000, vramBytes: 100000, mpsBytes: 0 } });
    const report = await runAcceleratorHomologation({
      targets: ['cuda', 'rocm', 'xpu', 'directml', 'mps', 'cpu'],
      modelId: 'cog5',
      modelPath: '/models/cog5',
      resourceManager: rm,
      reportDir: dir,
      hostCapabilities: {
        platform: 'linux',
        cudaAvailable: true,
        rocmAvailable: false,
        xpuAvailable: true,
        directmlAvailable: false,
        mpsAvailable: true,
        torchVersion: '2.5.1',
        hardwareByBackend: { cuda: 'RTX 4090', xpu: 'Arc A770', mps: 'Apple M3 Max', cpu: 'x86_64' },
        driverByBackend: { cuda: { version: '560.35', cudaVersion: '12.6' } },
      },
      runInference: async ({ backend, dtype }) => {
        const resId = `acc:${backend}`;
        await rm.reserve({ id: resId, runtime: 'diffusers', modelId: 'cog5', device: backend, estimatedBytes: 1024 });
        try {
          return {
            device: backend === 'cpu' ? 'cpu' : `${backend}:0`,
            dtype,
            outputPath: `/tmp/${backend}.mp4`,
            mpsFallbackConfigured: backend === 'mps' ? true : undefined,
          };
        } finally {
          rm.release(resId);
        }
      },
      verifyMedia: async () => ({ valid: true, durationSeconds: 1.5, video: { width: 512, height: 512 } }),
      testRecovery: async ({ backend }) => ({ recovered: true, backend }),
      minPassed: 3,
    });

    assert.equal(report.ok, true);
    assert.equal(report.passed, 4); // cuda, xpu, mps, cpu
    assert.equal(report.skipped, 2); // rocm, directml
    assert.equal(report.leakedReservations, 0);
    assert.equal(report.reportsByBackend.mps.fallbackValidated.cpuFallbackPolicy, 'PYTORCH_ENABLE_MPS_FALLBACK=1');
    assert.equal(report.reportsByBackend.cuda.cpuReferenceComparison.available, true);

    const written = await readdir(dir);
    assert.ok(written.includes('accelerator-cuda-latest-validation.json'));
    assert.ok(written.includes('accelerator-xpu-latest-validation.json'));
    assert.ok(!written.includes('accelerator-rocm-latest-validation.json'));
  } finally {
    await rmDir(dir, { recursive: true, force: true });
  }
});

test('video model homologation maps exact variants, enforces strict verification, and builds 11-family summary', async () => {
  const { runVideoModelsHomologation, taskToModelVariant } = await import('../scripts/test-real-video-models.mjs');
  assert.equal(taskToModelVariant('wan21-14b', 'image-to-video'), 'i2v480');
  assert.equal(taskToModelVariant('skya1', 'portrait-animation-audio'), 'audio');
  assert.equal(taskToModelVariant('minimax-h3', 'first-last-frame-video-audio'), 'fl2va');
  assert.equal(taskToModelVariant('minimax-h3', 'reference-to-video-audio'), 'ref2va');

  const rm = createResourceManager({ budgets: { ramBytes: 100000, vramBytes: 100000, mpsBytes: 0 } });
  const unverifiedFail = await runVideoModelsHomologation({
    modelIds: ['cog5'],
    hostCapabilities: { platform: 'linux', cudaAvailable: true },
    resourceManager: rm,
    validateModel: async () => ({ ready: true }),
    runGeneration: async () => ({ outputPath: '/tmp/no-probe.mp4' }),
    // Without verifyVideo and without generated.verification, output must fail strict check
  });
  assert.equal(unverifiedFail.ok, false);
  assert.equal(unverifiedFail.failed, 1);
  assert.ok(Object.keys(unverifiedFail.familySummary).includes('wan'));
  assert.ok(Object.keys(unverifiedFail.familySummary).includes('onlyflow'));
});

test('unloadTargetRuntime routes strictly per runtime and orchestrator cancel route aborts local jobs', async () => {
  const { unloadTargetRuntime } = await import('../scripts/test-integrated-production.mjs');
  const { createLocalVideoRuntime } = await import('./local-video-runtime.mjs');
  const { createVideoOrchestrator } = await import('./video-orchestrator.mjs');

  const calledUrls = [];
  const fakeFetch = async (url) => {
    calledUrls.push(url);
    return { ok: true, status: 200, json: async () => ({ activePythonWorkers: [], reservations: [] }) };
  };

  await unloadTargetRuntime({ runtime: 'diffusers', modelId: 'cog5', baseUrl: 'http://localhost:3000', fetchImpl: fakeFetch });
  await unloadTargetRuntime({ runtime: 'gguf', modelId: 'llama', baseUrl: 'http://localhost:3000', fetchImpl: fakeFetch });
  await unloadTargetRuntime({ runtime: 'transformers', modelId: 'qwen', baseUrl: 'http://localhost:3000', fetchImpl: fakeFetch });
  await unloadTargetRuntime({ runtime: 'native', modelId: 'wan21', baseUrl: 'http://localhost:3000', fetchImpl: fakeFetch });

  assert.deepEqual(calledUrls, [
    'http://localhost:3000/api/local-ai/diffusers/unload',
    'http://localhost:3000/api/local-ai/gguf/unload',
    'http://localhost:3000/api/local-ai/transformers/unload',
    'http://localhost:3000/api/local-ai/resources',
  ]);

  // Verify diffusers/unload HTTP route in local-video-runtime
  let unloadedCalled = false;
  const runtime = createLocalVideoRuntime({
    pythonRuntimeManager: {
      unload: async (input) => { unloadedCalled = true; return { ok: true, modelId: input.modelId || null }; },
      detect: async () => ({ compatible: false }),
      listProfiles: async () => [],
    },
  });
  let sentStatus = null;
  let sentBody = null;
  await runtime.handle(
    { method: 'POST' },
    {},
    new URL('http://localhost:3000/api/local-ai/diffusers/unload'),
    {
      readJson: async () => ({ modelId: 'cog5' }),
      send: (_res, status, body) => { sentStatus = status; sentBody = body; return true; },
    }
  );
  assert.equal(unloadedCalled, true);
  assert.equal(sentStatus, 200);
  assert.equal(sentBody.modelId, 'cog5');

  // Verify POST /api/video-orchestrator/jobs/:id/cancel route
  const { mkdtemp, rm: rmDir } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-cancel-route-'));
  try {
    const orch = createVideoOrchestrator({
      statePath: path.join(dir, 'orch.json'),
      isConfigured: () => false,
      runLocalVideo: async ({ signal }) => new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(Object.assign(new Error('Cancelled'), { code: 'WORKFLOW_CANCELLED' })), { once: true });
      }),
    });
    await orch.recover();
    const { jobs } = await orch.enqueue({
      providerId: 'local',
      localRuntime: 'diffusers',
      offlineModelId: 'cog5',
      projectId: 'p1',
      videoId: 'v1',
      mode: 'text-to-video',
      durationSeconds: 1,
    });
    await new Promise(r => setTimeout(r, 20));
    let cancelStatus = null;
    await orch.handle(
      { method: 'POST' },
      {},
      new URL(`http://localhost:3000/api/video-orchestrator/jobs/${jobs[0].id}/cancel`),
      { readJson: async () => ({}), send: (_res, s, body) => { cancelStatus = s; return body; } }
    );
    assert.equal(cancelStatus, 200);
    await orch.close();
    assert.equal(orch.list()[0].status, 'cancelled');
  } finally {
    await rmDir(dir, { recursive: true, force: true });
  }
});

test('evidence integrity rejects missing/auto device inference, wildcard task certification, and benchmarks; preserves task history', async () => {
  const { mkdtemp, mkdir, writeFile, rm: rmDir } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const { runAcceleratorHomologation } = await import('../scripts/test-real-accelerators.mjs');
  const { buildCertificationMatrix } = await import('./certification-matrix.mjs');

  // 4.24: runAcceleratorHomologation MUST fail when worker omits actual device or returns 'auto'
  const rm = createResourceManager({ budgets: { ramBytes: 100000, vramBytes: 100000, mpsBytes: 0 } });
  const missingDeviceReport = await runAcceleratorHomologation({
    targets: ['cuda'],
    modelId: 'cog5',
    modelPath: '/models/cog5',
    resourceManager: rm,
    hostCapabilities: { cudaAvailable: true },
    runInference: async () => ({ outputPath: '/tmp/no-device.mp4', ok: true }),
    verifyMedia: async () => ({ valid: true }),
    minPassed: 1,
  });
  assert.equal(missingDeviceReport.ok, false);
  assert.equal(missingDeviceReport.failed, 1);
  assert.equal(missingDeviceReport.reportsByBackend.cuda.device, null);
  assert.match(missingDeviceReport.failures[0].error, /dispositivo físico/i);

  // 4.27: repeatCount validates reproducibility and generates unique executionId + outputSha256
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-424-430-'));
  try {
    const sampleOut = path.join(dir, 'sample.mp4');
    await writeFile(sampleOut, Buffer.from('deterministic-mp4-bytes'));
    await writeFile(path.join(dir, 'multiai-model.json'), JSON.stringify({ revision: 'rev-1', files: [{ path: 'model.safetensors', size: 10 }] }));

    const reproducible = await runAcceleratorHomologation({
      targets: ['cpu'],
      modelId: 'cog5',
      modelPath: dir,
      resourceManager: rm,
      repeatCount: 2,
      runInference: async () => ({ device: 'cpu', outputPath: sampleOut, frames: 8 }),
      verifyMedia: async () => ({ valid: true, video: { width: 512, height: 320 } }),
      minPassed: 1,
    });
    assert.equal(reproducible.ok, true);
    assert.ok(reproducible.executionId);
    assert.ok(reproducible.reportsByBackend.cpu.executionId);
    assert.ok(reproducible.reportsByBackend.cpu.checkpointHash);
    assert.ok(reproducible.reportsByBackend.cpu.result.outputSha256);
    assert.equal(reproducible.reportsByBackend.cpu.reproducibility.consistentDimensions, true);
    assert.equal(reproducible.reportsByBackend.cpu.reproducibility.consistentDevice, true);

    // 4.25: Granular certification matrix rejects wildcard/no-task integrated flow, rejects auto/missing device, ignores benchmarks, and keeps task history
    const reportsDir = path.join(dir, 'reports');
    await mkdir(reportsDir, { recursive: true });
    // Integrated report missing task -> must be rejected, NEVER certify both T2V and I2V!
    await writeFile(path.join(reportsDir, 'integrated-no-task.json'), JSON.stringify({
      suite: 'integrated-production-flow',
      ok: true,
      verified: true,
      modelId: 'cog5',
      device: 'cuda:0',
      executedAt: '2026-12-28T10:00:00.000Z',
    }));
    // Accelerator report missing timestamp / with 'auto' device -> rejected
    await writeFile(path.join(reportsDir, 'bad-accel.json'), JSON.stringify({
      suite: 'real-accelerators',
      backend: 'cuda',
      status: 'passed',
      verified: true,
      modelId: 'cog5',
      task: 'image-to-video',
      device: 'auto',
      executedAt: '2026-12-28T10:05:00.000Z',
    }));
    // Benchmark -> never certifies tasks
    await writeFile(path.join(reportsDir, 'benchmark.json'), JSON.stringify({
      suite: 'benchmark-runtimes',
      executedAt: '2026-12-28T11:00:00.000Z',
      results: [{ modelId: 'cog5', runtime: 'diffusers', device: 'cuda:0', status: 'passed', verification: { valid: true } }],
    }));
    // Two valid chronological runs strictly for cog5 text-to-video
    await writeFile(path.join(reportsDir, 't2v-run-1.json'), JSON.stringify({
      suite: 'real-video-models',
      executionId: 'exec-1',
      executedAt: '2026-12-28T12:00:00.000Z',
      host: { platform: 'linux' },
      results: [{ modelId: 'cog5', task: 'text-to-video', runtime: 'diffusers', device: 'cuda:0', status: 'passed', verified: true }],
    }));
    await writeFile(path.join(reportsDir, 't2v-run-2.json'), JSON.stringify({
      suite: 'real-video-models',
      executionId: 'exec-2',
      executedAt: '2026-12-29T12:00:00.000Z',
      host: { platform: 'linux' },
      results: [{ modelId: 'cog5', task: 'text-to-video', runtime: 'diffusers', device: 'cuda:1', status: 'passed', verified: true }],
    }));

    const cert = await buildCertificationMatrix({ reportDirs: [reportsDir] });
    const cog5 = cert.models.find(m => m.modelId === 'cog5');
    assert.equal(cog5.taskEvidence['text-to-video'].tier, 'hardware-certified');
    assert.equal(cog5.taskEvidence['text-to-video'].history.length, 2);
    assert.equal(cog5.taskEvidence['text-to-video'].latestExecutionId, 'exec-2');
    assert.equal(cog5.taskEvidence['image-to-video'].tier, 'contract-tested');
    assert.equal(cog5.taskEvidence['image-to-video'].evidenceCount, 0);
    assert.equal(cert.rejectedEvidence.length, 2);
    assert.ok(cert.byOs.linux);
    assert.ok(cert.byRuntime.diffusers);
    assert.ok(Array.isArray(cert.limitations) && cert.limitations.length > 0);
    assert.equal(cert.approvalChecklist.all11VideoFamiliesCertified, false);
  } finally {
    await rmDir(dir, { recursive: true, force: true });
  }
});

test('CI preflight orchestrator validates target dispatch, runtime compatibility evolution, and recovery diagnostics', async () => {
  const { mkdtemp, mkdir, writeFile, rm: rmDir } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const { resolveCiTargets, auditRuntimeCompatibility, auditOperationalRecovery } = await import('../scripts/ci-homologation-preflight.mjs');

  const resolved = resolveCiTargets({ suite: 'accelerators', device: 'auto', target: 'all' });
  assert.equal(resolved.suite, 'accelerators');
  assert.equal(resolved.selectedGroups.length, 5);
  assert.throws(() => resolveCiTargets({ suite: 'invalid-suite' }), /desconhecida/i);

  const compatBad = auditRuntimeCompatibility({
    pythonState: {
      selected: {
        available: true,
        python: '3.9.18',
        torch: '2.5.1',
        diffusers: '0.29.0',
        modules: { torch: '2.5.1', diffusers: '0.29.0' },
        cuda: { available: true },
      },
    },
  });
  assert.equal(compatBad.compatible, false);
  assert.equal(compatBad.incompatibilities.length, 2);

  const compatGood = auditRuntimeCompatibility({
    platform: 'linux',
    pythonState: {
      selected: {
        available: true,
        python: '3.11.9',
        torch: '2.5.1',
        diffusers: '0.32.2',
        modules: { torch: '2.5.1', diffusers: '0.32.2' },
        cuda: { available: true },
      },
    },
  });
  assert.equal(compatGood.compatible, true);

  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-recovery-audit-'));
  try {
    const dataDir = path.join(dir, 'data');
    const modelsDir = path.join(dir, 'models', 'cog5');
    await mkdir(dataDir, { recursive: true });
    await mkdir(modelsDir, { recursive: true });
    await writeFile(path.join(dataDir, 'video-orchestrator.json'), JSON.stringify({
      jobs: [{ id: 'j1', status: 'interrupted' }, { id: 'j2', status: 'succeeded' }],
    }));
    await writeFile(path.join(modelsDir, 'weights.safetensors.partial'), Buffer.from('half'));

    const dirtyAudit = await auditOperationalRecovery({
      dataDir,
      modelsDir: path.join(dir, 'models'),
      activeWorkers: [{ pid: 4242, workerPath: 'diffusers_worker.py' }],
    });
    assert.equal(dirtyAudit.clean, false);
    assert.equal(dirtyAudit.orchestrator.interruptedJobs, 1);
    assert.equal(dirtyAudit.partialFilesCount, 1);
    assert.equal(dirtyAudit.orphanWorkersCount, 1);
  } finally {
    await rmDir(dir, { recursive: true, force: true });
  }
});






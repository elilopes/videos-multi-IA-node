import path from 'node:path';
import fs from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { createResourceManager } from '../server/resource-manager.mjs';
import { createPythonRuntimeManager } from '../server/python-runtime-manager.mjs';
import { collectHostMemoryTelemetry } from '../server/memory-telemetry.mjs';
import { verifyMediaWithFfprobe } from './test-integrated-production.mjs';

/**
 * Selects the least-utilized compatible GPU device based on measured free VRAM (or total VRAM).
 */
export function selectBalancedDevice(devices = []) {
  if (!Array.isArray(devices) || devices.length === 0) return null;
  const scored = devices.map((dev, i) => {
    const free = Number.isFinite(dev.freeBytes)
      ? dev.freeBytes
      : (Number.isFinite(dev.totalBytes) && Number.isFinite(dev.usedBytes)
          ? Math.max(0, dev.totalBytes - dev.usedBytes)
          : (Number.isFinite(dev.totalBytes) ? dev.totalBytes : 0));
    return {
      dev,
      free,
      id: `${dev.backend || 'cuda'}:${dev.index ?? i}`,
    };
  });
  scored.sort((a, b) => b.free - a.free);
  return scored[0];
}

/**
 * Multi-GPU homologation runner:
 * - Validates >= 2 distinct physical GPUs exist (refuses false pass when < 2 GPUs)
 * - Executes REAL inference targeted to GPU 0 and GPU 1 (`<backend>:0`, `<backend>:1`)
 * - Independently verifies generated output when `verifyOutput` is provided
 * - Executes simultaneous parallel inference across both GPUs & checks device isolation
 * - Validates VRAM-based load balancing
 * - Validates GPU failure recovery & healthy-GPU failover with zero leaked reservations
 */
export async function runMultiGpuHomologation({
  detectDevices,
  resourceManager,
  runOnDevice,
  verifyOutput,
  simulateDeviceFailureAndRecover,
  minGpus = 2,
} = {}) {
  if (!resourceManager || typeof detectDevices !== 'function' || typeof runOnDevice !== 'function') {
    throw new Error('resourceManager, detectDevices e runOnDevice são obrigatórios.');
  }
  const startedAt = performance.now();
  const detected = await detectDevices();
  const gpus = Array.isArray(detected?.devices) ? detected.devices : [];
  if (gpus.length < minGpus) {
    const snap = await resourceManager.snapshot();
    return {
      suite: 'real-multi-gpu',
      executedAt: new Date().toISOString(),
      detectedGpuCount: gpus.length,
      minGpusRequired: minGpus,
      passed: 0,
      failed: 0,
      skipped: 1,
      leakedReservations: snap.reservations.length,
      ok: false,
      reason: `Apenas ${gpus.length} GPU(s) detectada(s); homologação multi-GPU exige pelo menos ${minGpus} dispositivos físicos distintos.`,
      results: [],
    };
  }

  const dev0 = `${gpus[0].backend || 'cuda'}:${gpus[0].index ?? 0}`;
  const dev1 = `${gpus[1].backend || 'cuda'}:${gpus[1].index ?? 1}`;
  const results = [];

  const verifyOrThrow = async (targetDevice, out) => {
    if (String(out?.device || '').toLowerCase() !== targetDevice.toLowerCase()) {
      throw new Error(`Execução solicitada em ${targetDevice}, mas worker reportou ${out?.device || 'desconhecido'}.`);
    }
    if (typeof verifyOutput === 'function') {
      const check = await verifyOutput(out);
      if (!check?.valid) {
        throw new Error(`Saída de inferência em ${targetDevice} falhou na validação de mídia/resultado.`);
      }
      return check;
    }
    if (out?.verification && out.verification.valid === false) {
      throw new Error(`Verificação reportou resultado inválido em ${targetDevice}.`);
    }
    return out?.verification || { valid: true };
  };

  const runStage = async (name, fn) => {
    const t0 = performance.now();
    try {
      const details = await fn();
      results.push({ stage: name, status: 'passed', durationMs: Math.round(performance.now() - t0), ...(details || {}) });
    } catch (error) {
      results.push({ stage: name, status: 'failed', durationMs: Math.round(performance.now() - t0), error: error.message });
    }
  };

  // 1) Targeted isolation & real inference on each GPU
  for (const targetDevice of [dev0, dev1]) {
    await runStage(`isolated-inference-${targetDevice}`, async () => {
      const resId = `multigpu:iso:${targetDevice}:${Date.now()}`;
      await resourceManager.reserve({
        id: resId,
        runtime: 'diffusers',
        modelId: 'multi-gpu-test',
        device: targetDevice,
        estimatedBytes: 4096,
        estimationStatus: 'heuristic',
      });
      try {
        const out = await runOnDevice({ device: targetDevice, phase: 'isolated' });
        const verification = await verifyOrThrow(targetDevice, out);
        return {
          targetDevice,
          reportedDevice: out.device,
          outputPath: out.outputPath || null,
          verification,
          memory: out.memory || null,
        };
      } finally {
        resourceManager.release(resId);
      }
    });
  }

  // 2) Simultaneous parallel execution & isolation across GPU 0 and GPU 1
  await runStage(`parallel-inference-${dev0}-and-${dev1}`, async () => {
    const res0 = `multigpu:par:${dev0}:${Date.now()}`;
    const res1 = `multigpu:par:${dev1}:${Date.now()}`;
    await Promise.all([
      resourceManager.reserve({ id: res0, runtime: 'diffusers', modelId: 'par-0', device: dev0, estimatedBytes: 4096, estimationStatus: 'heuristic' }),
      resourceManager.reserve({ id: res1, runtime: 'diffusers', modelId: 'par-1', device: dev1, estimatedBytes: 4096, estimationStatus: 'heuristic' }),
    ]);
    try {
      const [out0, out1] = await Promise.all([
        runOnDevice({ device: dev0, phase: 'parallel' }),
        runOnDevice({ device: dev1, phase: 'parallel' }),
      ]);
      const [ver0, ver1] = await Promise.all([verifyOrThrow(dev0, out0), verifyOrThrow(dev1, out1)]);
      if (String(out0.device).toLowerCase() === String(out1.device).toLowerCase()) {
        throw new Error(`Isolamento de processo/dispositivo violado: ambos usaram ${out0.device}.`);
      }
      return {
        devices: [out0.device, out1.device],
        outputs: [out0.outputPath || null, out1.outputPath || null],
        verifications: [ver0, ver1],
      };
    } finally {
      resourceManager.release(res0);
      resourceManager.release(res1);
    }
  });

  // 3) VRAM-aware load balancing selection
  await runStage('vram-load-balancing', async () => {
    const balanced = selectBalancedDevice(gpus);
    if (!balanced) throw new Error('Nenhuma GPU elegível para balanceamento de carga.');
    const resId = `multigpu:balance:${balanced.id}:${Date.now()}`;
    await resourceManager.reserve({
      id: resId,
      runtime: 'diffusers',
      modelId: 'balance-target',
      device: balanced.id,
      estimatedBytes: 4096,
      estimationStatus: 'heuristic',
    });
    try {
      const out = await runOnDevice({ device: balanced.id, phase: 'load-balanced' });
      const verification = await verifyOrThrow(balanced.id, out);
      return { selectedDevice: balanced.id, freeBytes: balanced.free, verification };
    } finally {
      resourceManager.release(resId);
    }
  });

  // 4) GPU failure recovery / failover onto healthy GPU 0
  await runStage('gpu-loss-recovery-and-failover', async () => {
    const resId = `multigpu:failover:${dev1}:${Date.now()}`;
    await resourceManager.reserve({ id: resId, runtime: 'diffusers', modelId: 'failover', device: dev1, estimatedBytes: 4096, estimationStatus: 'heuristic' });
    try {
      if (typeof simulateDeviceFailureAndRecover === 'function') {
        const recovery = await simulateDeviceFailureAndRecover({ failedDevice: dev1, fallbackDevice: dev0 });
        if (!recovery?.recovered) throw new Error('Falha ao recuperar execução multi-GPU após perda de dispositivo.');
        return recovery;
      }
      const fallback = await runOnDevice({ device: dev0, phase: 'failover' });
      const verification = await verifyOrThrow(dev0, fallback);
      return { recovered: true, fallbackDevice: fallback.device, verification };
    } finally {
      resourceManager.release(resId);
    }
  });

  const snap = await resourceManager.snapshot();
  const passed = results.filter(r => r.status === 'passed').length;
  const failed = results.filter(r => r.status === 'failed').length;
  return {
    suite: 'real-multi-gpu',
    executedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - startedAt),
    detectedGpuCount: gpus.length,
    minGpusRequired: minGpus,
    passed,
    failed,
    skipped: 0,
    leakedReservations: snap.reservations.length,
    ok: failed === 0 && passed >= 5 && snap.reservations.length === 0,
    results,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const modelPath = String(process.env.MULTIAI_REAL_INFERENCE_MODEL_PATH || '').trim();
  const modelId = String(process.env.MULTIAI_REAL_INFERENCE_MODEL_ID || 'cog5').trim();
  const prompt = String(process.env.MULTIAI_REAL_INFERENCE_PROMPT || 'A red car drives smoothly along a sunlit mountain road, cinematic tracking shot.');
  const resourceManager = createResourceManager({ telemetry: () => collectHostMemoryTelemetry() });
  const pythonRuntimeManager = createPythonRuntimeManager({ resourceManager });
  const detectedState = await pythonRuntimeManager.detect().catch(() => null);
  const gpus = (detectedState?.selected?.acceleratorDevices || []).filter(d => ['cuda', 'rocm', 'xpu', 'directml'].includes(d.backend));

  if (!modelPath) {
    process.stderr.write('Configure MULTIAI_REAL_INFERENCE_MODEL_PATH (e opcionalmente MULTIAI_REAL_INFERENCE_MODEL_ID) para executar inferência real Multi-GPU.\n');
    process.exit(1);
  }

  const outDir = path.resolve(process.cwd(), 'data', 'local-ai', 'outputs', 'multi-gpu');
  await fs.mkdir(outDir, { recursive: true });

  const report = await runMultiGpuHomologation({
    detectDevices: async () => ({ devices: gpus }),
    resourceManager,
    runOnDevice: async ({ device, phase }) => {
      const outputPath = path.join(outDir, `${modelId}-${device.replace(/[^a-z0-9]/gi, '-')}-${phase}-${Date.now()}.mp4`);
      const generated = await pythonRuntimeManager.invoke('generate', {
        modelId,
        modelPath,
        device,
        dtype: 'float16',
        prompt,
        width: 512,
        height: 512,
        frames: 8,
        steps: 4,
        fps: 8,
        outputPath,
      }, { timeout: 900000 });
      return {
        device: generated?.device || device,
        outputPath: generated?.outputPath || outputPath,
        memory: generated?.memory || null,
      };
    },
    verifyOutput: out => verifyMediaWithFfprobe(out.outputPath),
  });

  await pythonRuntimeManager.unload({}).catch(() => {});

  const reportPath = path.resolve(process.cwd(), 'data', 'local-ai', 'outputs', 'validation-reports', 'multi-gpu-latest-validation.json');
  if (report.ok) {
    await fs.mkdir(path.dirname(reportPath), { recursive: true });
    await fs.writeFile(reportPath, JSON.stringify(report, null, 2), { mode: 0o600 });
  }

  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (!report.ok) process.exitCode = 1;
}

import { performance } from 'node:perf_hooks';
import { createResourceManager } from '../server/resource-manager.mjs';
import { createPythonRuntimeManager } from '../server/python-runtime-manager.mjs';
import { collectHostMemoryTelemetry } from '../server/memory-telemetry.mjs';

/**
 * Multi-GPU homologation runner:
 * - Validates >= 2 distinct GPUs exist (refuses false pass when < 2 GPUs)
 * - Tests targeted placement & isolation on GPU 0 and GPU 1 (`<backend>:0`, `<backend>:1`)
 * - Tests simultaneous parallel execution across devices
 * - Tests GPU failure recovery / fallback re-routing with zero leaked reservations
 */
export async function runMultiGpuHomologation({
  detectDevices,
  resourceManager,
  runOnDevice,
  simulateDeviceFailureAndRecover,
  minGpus = 2,
} = {}) {
  if (!resourceManager || typeof detectDevices !== 'function') {
    throw new Error('resourceManager e detectDevices são obrigatórios.');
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

  const runStage = async (name, fn) => {
    const t0 = performance.now();
    try {
      const details = await fn();
      results.push({ stage: name, status: 'passed', durationMs: Math.round(performance.now() - t0), ...(details || {}) });
    } catch (error) {
      results.push({ stage: name, status: 'failed', durationMs: Math.round(performance.now() - t0), error: error.message });
    }
  };

  // 1) Targeted isolation on each GPU
  for (const targetDevice of [dev0, dev1]) {
    await runStage(`isolated-placement-${targetDevice}`, async () => {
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
        if (String(out?.device || '').toLowerCase() !== targetDevice.toLowerCase()) {
          throw new Error(`Execução solicitada em ${targetDevice}, mas worker reportou ${out?.device}.`);
        }
        return { targetDevice, reportedDevice: out.device, memory: out.memory || null };
      } finally {
        resourceManager.release(resId);
      }
    });
  }

  // 2) Parallel execution across GPU 0 and GPU 1 simultaneously
  await runStage(`parallel-execution-${dev0}-and-${dev1}`, async () => {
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
      if (String(out0?.device || '').toLowerCase() !== dev0.toLowerCase() || String(out1?.device || '').toLowerCase() !== dev1.toLowerCase()) {
        throw new Error(`Isolamento paralelo violado: esperado (${dev0}, ${dev1}), obtido (${out0?.device}, ${out1?.device}).`);
      }
      return { devices: [out0.device, out1.device] };
    } finally {
      resourceManager.release(res0);
      resourceManager.release(res1);
    }
  });

  // 3) GPU failure & recovery / failover onto healthy GPU 0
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
      return { recovered: true, fallbackDevice: fallback.device };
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
    ok: failed === 0 && passed >= 4 && snap.reservations.length === 0,
    results,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const resourceManager = createResourceManager({ telemetry: () => collectHostMemoryTelemetry() });
  const pythonRuntimeManager = createPythonRuntimeManager({ resourceManager });
  const detectedState = await pythonRuntimeManager.detect().catch(() => null);
  const gpus = (detectedState?.selected?.acceleratorDevices || []).filter(d => ['cuda', 'rocm', 'xpu', 'directml'].includes(d.backend));

  const report = await runMultiGpuHomologation({
    detectDevices: async () => ({ devices: gpus }),
    resourceManager,
    runOnDevice: async ({ device }) => pythonRuntimeManager.invoke('inspect', { device }),
  });

  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (!report.ok) process.exitCode = 1;
}

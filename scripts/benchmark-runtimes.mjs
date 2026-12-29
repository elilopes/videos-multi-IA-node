import path from 'node:path';
import fs from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { createResourceManager } from '../server/resource-manager.mjs';
import { collectHostMemoryTelemetry } from '../server/memory-telemetry.mjs';
import { createPythonRuntimeManager } from '../server/python-runtime-manager.mjs';

/**
 * Reproducible comparative benchmark across runtimes and models, capturing:
 * - loadMs, inferMs, unloadMs, totalMs
 * - measured RAM / process RSS / VRAM peak (explicitly tagging unavailable when absent)
 * - throughput (framesPerSecond or tokensPerSecond), resolution, FPS, and verification
 */
export async function runRuntimeBenchmark({
  cases = [],
  resourceManager,
  collectMemory = () => collectHostMemoryTelemetry(),
  minPassed = 1,
} = {}) {
  if (!resourceManager) throw new Error('resourceManager é obrigatório.');
  if (!Array.isArray(cases) || cases.length === 0) {
    return {
      suite: 'benchmark-runtimes',
      executedAt: new Date().toISOString(),
      passed: 0,
      failed: 0,
      skipped: 0,
      leakedReservations: 0,
      ok: false,
      reason: 'Nenhum caso de benchmark configurado ou disponível neste host.',
      results: [],
    };
  }

  const results = [];
  for (const item of cases) {
    const id = String(item.id || `${item.runtime}:${item.modelId}`);
    const tTotal0 = performance.now();
    const reservationId = `bench:${id}:${Date.now()}`;
    let loadMs = null;
    let inferMs = null;
    let unloadMs = null;
    let memBefore = null;
    let memPeak = null;
    let memAfter = null;

    try {
      memBefore = await collectMemory();
      await resourceManager.reserve({
        id: reservationId,
        runtime: item.runtime,
        modelId: item.modelId,
        device: item.device || 'auto',
        estimatedBytes: item.estimatedBytes ?? null,
        estimationStatus: item.estimatedBytes ? 'heuristic' : 'unavailable',
      });

      const tLoad0 = performance.now();
      if (item.load) await item.load();
      loadMs = Math.round(performance.now() - tLoad0);

      const tInfer0 = performance.now();
      const output = await item.infer();
      inferMs = Math.round(performance.now() - tInfer0);
      memPeak = await collectMemory();

      const tUnload0 = performance.now();
      if (item.unload) await item.unload();
      unloadMs = Math.round(performance.now() - tUnload0);
      resourceManager.release(reservationId);
      memAfter = await collectMemory();

      const verified = item.verifyOutput ? await item.verifyOutput(output) : { valid: Boolean(output?.ok ?? true) };
      if (!verified?.valid) {
        throw new Error(`Validação do resultado do benchmark falhou para ${id}.`);
      }

      const frames = Number(output?.frames || item.frames || 0) || null;
      const tokens = Number(output?.tokens || output?.completionTokens || 0) || null;
      const inferSeconds = inferMs > 0 ? inferMs / 1000 : null;
      const beforeRam = memBefore?.ram?.usedBytes ?? null;
      const peakRam = memPeak?.ram?.usedBytes ?? null;
      const ramDeltaBytes = (Number.isFinite(beforeRam) && Number.isFinite(peakRam)) ? Math.max(0, peakRam - beforeRam) : null;
      const vramUsedList = (memPeak?.gpu?.devices || []).map(d => d.usedBytes).filter(v => Number.isFinite(v));
      const vramPeakBytes = vramUsedList.length ? Math.max(...vramUsedList) : null;

      results.push({
        id,
        runtime: item.runtime,
        modelId: item.modelId,
        device: item.device || 'auto',
        dtype: item.dtype || null,
        resolution: item.width && item.height ? `${item.width}x${item.height}` : null,
        fps: item.fps || output?.fps || null,
        frames,
        tokens,
        status: 'passed',
        timingsMs: {
          loadMs,
          inferMs,
          unloadMs,
          totalMs: Math.round(performance.now() - tTotal0),
        },
        throughput: {
          framesPerSecond: (frames && inferSeconds) ? Number((frames / inferSeconds).toFixed(3)) : null,
          tokensPerSecond: (tokens && inferSeconds) ? Number((tokens / inferSeconds).toFixed(3)) : null,
        },
        memory: {
          ramDeltaBytes,
          vramPeakBytes,
          vramMeasured: vramPeakBytes !== null,
          gpuSource: memPeak?.gpu?.source || 'unavailable',
          processRssAfterBytes: memAfter?.processMemory?.rssBytes ?? null,
        },
        verification: verified,
      });
    } catch (error) {
      resourceManager.release(reservationId);
      if (item.unload) await item.unload().catch(() => {});
      results.push({
        id,
        runtime: item.runtime,
        modelId: item.modelId,
        device: item.device || 'auto',
        status: 'failed',
        error: error.message,
        timingsMs: { loadMs, inferMs, unloadMs, totalMs: Math.round(performance.now() - tTotal0) },
      });
    }
  }

  const finalSnap = await resourceManager.snapshot();
  const passed = results.filter(r => r.status === 'passed').length;
  const failed = results.filter(r => r.status === 'failed').length;
  return {
    suite: 'benchmark-runtimes',
    executedAt: new Date().toISOString(),
    passed,
    failed,
    leakedReservations: finalSnap.reservations.length,
    ok: failed === 0 && passed >= minPassed && finalSnap.reservations.length === 0,
    results,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const baseUrl = String(process.env.MULTIAI_SERVER_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
  const modelsEnv = String(process.env.MULTIAI_BENCHMARK_MODELS || '').split(',').map(s => s.trim()).filter(Boolean);
  const resourceManager = createResourceManager({ telemetry: () => collectHostMemoryTelemetry() });
  const py = await createPythonRuntimeManager({ resourceManager }).detect().catch(() => null);

  const cases = modelsEnv.map(spec => {
    const [runtime, modelId, device = 'auto'] = spec.split(':');
    return {
      id: `${runtime}:${modelId}:${device}`,
      runtime: runtime || 'diffusers',
      modelId,
      device,
      infer: async () => {
        const res = await fetch(`${baseUrl}/api/local-ai/test-generation`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(process.env.MULTIAI_SESSION_COOKIE ? { cookie: process.env.MULTIAI_SESSION_COOKIE } : {}),
          },
          body: JSON.stringify({ runtime: runtime || 'diffusers', modelId, device }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status} ao executar benchmark de ${modelId}.`);
        const body = await res.json();
        return { ok: true, frames: body?.result?.frames || null, fps: body?.result?.fps || null, raw: body };
      },
    };
  });

  const report = await runRuntimeBenchmark({ cases, resourceManager, minPassed: 1 });
  report.hostAccelerators = py?.selected?.acceleratorBackends || [];

  const outFile = process.env.MULTIAI_BENCHMARK_OUTPUT;
  if (outFile) {
    await fs.mkdir(path.dirname(path.resolve(outFile)), { recursive: true });
    await fs.writeFile(path.resolve(outFile), JSON.stringify(report, null, 2));
  }
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (!report.ok) process.exitCode = 1;
}

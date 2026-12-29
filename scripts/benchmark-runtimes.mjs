import path from 'node:path';
import fs from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { createResourceManager } from '../server/resource-manager.mjs';
import { collectHostMemoryTelemetry } from '../server/memory-telemetry.mjs';
import { createPythonRuntimeManager } from '../server/python-runtime-manager.mjs';
import { verifyMediaWithFfprobe, unloadTargetRuntime } from './test-integrated-production.mjs';

function average(values) {
  const valid = values.filter(v => Number.isFinite(v));
  if (!valid.length) return null;
  return Number((valid.reduce((sum, v) => sum + v, 0) / valid.length).toFixed(2));
}

/**
 * Produces reproducible comparative summaries grouped by runtime, accelerator backend,
 * and dtype/quantization precision across measured runs.
 */
export function summarizeBenchmarkMatrix(results = []) {
  const byRuntime = {};
  const byAccelerator = {};
  const byPrecision = {};

  const pushBucket = (map, key, row) => {
    if (!map[key]) map[key] = [];
    map[key].push(row);
  };

  for (const row of results) {
    if (!row || row.status !== 'passed') continue;
    const runtime = row.runtime || 'unknown';
    const accelerator = String(row.device || 'auto').split(':')[0].toLowerCase();
    const precision = [row.dtype || 'default', row.quantization || 'none'].join(':');
    pushBucket(byRuntime, runtime, row);
    pushBucket(byAccelerator, accelerator, row);
    pushBucket(byPrecision, precision, row);
  }

  const summarizeGroup = (group) => {
    const summary = {};
    for (const [key, items] of Object.entries(group)) {
      const vrams = items.map(i => i.memory?.vramPeakBytes).filter(v => Number.isFinite(v));
      summary[key] = {
        runs: items.length,
        avgLoadMs: average(items.map(i => i.timingsMs?.loadMs)),
        avgInferMs: average(items.map(i => i.timingsMs?.inferMs)),
        avgUnloadMs: average(items.map(i => i.timingsMs?.unloadMs)),
        avgTotalMs: average(items.map(i => i.timingsMs?.totalMs)),
        avgRamDeltaBytes: average(items.map(i => i.memory?.ramDeltaBytes)),
        peakVramBytes: vrams.length ? Math.max(...vrams) : null,
        avgTokensPerSecond: average(items.map(i => i.throughput?.tokensPerSecond)),
        avgFramesPerSecond: average(items.map(i => i.throughput?.framesPerSecond)),
      };
    }
    return summary;
  };

  return {
    byRuntime: summarizeGroup(byRuntime),
    byAccelerator: summarizeGroup(byAccelerator),
    byPrecision: summarizeGroup(byPrecision),
  };
}

/**
 * Reproducible comparative benchmark across runtimes (gguf, transformers, diffusers, native),
 * accelerators (cuda, rocm, xpu, directml, mps, cpu), and precisions/quantizations
 * (float32, float16, bfloat16, int8, int4). Captures load/infer/unload timings, measured RAM/VRAM,
 * throughput (tokens/s & frames/s), output resolution/FPS, and comparative summary.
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
      comparisons: summarizeBenchmarkMatrix([]),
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
        quantization: item.quantization || 'none',
        resolution: item.width && item.height ? `${item.width}x${item.height}` : (verified?.video?.width && verified?.video?.height ? `${verified.video.width}x${verified.video.height}` : null),
        durationSeconds: output?.durationSeconds ?? verified?.durationSeconds ?? null,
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
        dtype: item.dtype || null,
        quantization: item.quantization || 'none',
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
    comparisons: summarizeBenchmarkMatrix(results),
    results,
  };
}

function buildCliBenchmarkCases({ specs = [], baseUrl, cookieHeader }) {
  const authHeaders = (extra = {}) => ({ ...(cookieHeader ? { cookie: cookieHeader } : {}), ...extra });
  return specs.map(spec => {
    const [runtime = 'diffusers', modelId, device = 'auto', dtype = '', quantization = 'none'] = spec.split(':');
    const normRuntime = runtime.trim().toLowerCase();
    return {
      id: `${normRuntime}:${modelId}:${device}:${dtype || 'default'}:${quantization}`,
      runtime: normRuntime,
      modelId,
      device,
      dtype: dtype || null,
      quantization,
      load: async () => {
        if (normRuntime === 'gguf' || normRuntime === 'llama.cpp') {
          const res = await fetch(`${baseUrl}/api/local-ai/gguf/${encodeURIComponent(modelId)}/load`, {
            method: 'POST',
            headers: authHeaders({ 'content-type': 'application/json' }),
            body: JSON.stringify({ task: 'chat' }),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status} ao carregar GGUF ${modelId}.`);
        }
      },
      infer: async () => {
        if (normRuntime === 'gguf' || normRuntime === 'llama.cpp') {
          const res = await fetch(`${baseUrl}/api/local-ai/chat`, {
            method: 'POST',
            headers: authHeaders({ 'content-type': 'application/json' }),
            body: JSON.stringify({
              engine: 'llama.cpp',
              model: modelId,
              messages: [{ role: 'user', content: 'Responda com uma frase curta sobre cinema.' }],
              maxTokens: 32,
            }),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status} ao executar benchmark GGUF ${modelId}.`);
          const body = await res.json();
          const text = body?.choices?.[0]?.message?.content || '';
          const completionTokens = body?.usage?.completion_tokens ?? Math.max(1, text.split(/\s+/).filter(Boolean).length);
          return { ok: Boolean(text), tokens: completionTokens, raw: body };
        }
        if (normRuntime === 'transformers') {
          const res = await fetch(`${baseUrl}/api/local-ai/transformers/generate`, {
            method: 'POST',
            headers: authHeaders({ 'content-type': 'application/json' }),
            body: JSON.stringify({
              id: modelId,
              prompt: 'Summarize cinema lighting in one concise sentence.',
              device,
              dtype: dtype || undefined,
              quantization: quantization !== 'none' ? quantization : undefined,
              maxTokens: 32,
            }),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status} ao executar benchmark Transformers ${modelId}.`);
          const body = await res.json();
          const text = body?.text || '';
          return { ok: Boolean(text), tokens: body?.tokens ?? Math.max(1, text.split(/\s+/).filter(Boolean).length), raw: body };
        }
        const res = await fetch(`${baseUrl}/api/local-ai/test-generation`, {
          method: 'POST',
          headers: authHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            runtime: normRuntime,
            modelId,
            device,
            dtype: dtype || undefined,
            quantization: quantization !== 'none' ? quantization : undefined,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status} ao executar benchmark ${normRuntime} de ${modelId}.`);
        const body = await res.json();
        const result = body?.result || {};
        return {
          ok: Boolean(result?.outputPath || result?.resultUrl),
          outputPath: result?.outputPath || result?.resultUrl || null,
          frames: result?.frames || 8,
          fps: result?.fps || 8,
          durationSeconds: result?.verification?.durationSeconds || null,
          verification: result?.verification || null,
          raw: body,
        };
      },
      verifyOutput: async out => {
        if (normRuntime === 'gguf' || normRuntime === 'llama.cpp' || normRuntime === 'transformers') {
          return { valid: Boolean(out?.ok) };
        }
        if (out?.verification?.valid) return out.verification;
        return verifyMediaWithFfprobe(out.outputPath, { baseUrl, cookieHeader });
      },
      unload: async () => {
        if (normRuntime === 'native') return;
        await unloadTargetRuntime({ runtime: normRuntime, modelId, baseUrl, headers: authHeaders() });
      },
    };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const baseUrl = String(process.env.MULTIAI_SERVER_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
  const modelsEnv = String(process.env.MULTIAI_BENCHMARK_MODELS || '').split(',').map(s => s.trim()).filter(Boolean);
  const resourceManager = createResourceManager({ telemetry: () => collectHostMemoryTelemetry() });
  const py = await createPythonRuntimeManager({ resourceManager }).detect().catch(() => null);

  const cases = buildCliBenchmarkCases({
    specs: modelsEnv,
    baseUrl,
    cookieHeader: process.env.MULTIAI_SESSION_COOKIE || '',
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

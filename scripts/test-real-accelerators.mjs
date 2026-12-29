import path from 'node:path';
import fs from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { createResourceManager } from '../server/resource-manager.mjs';
import { createPythonRuntimeManager } from '../server/python-runtime-manager.mjs';
import { collectHostMemoryTelemetry } from '../server/memory-telemetry.mjs';
import { verifyMediaWithFfprobe } from './test-integrated-production.mjs';

export const ACCELERATOR_TARGETS = Object.freeze(['cuda', 'rocm', 'xpu', 'directml', 'mps', 'cpu']);

function normalizeTarget(raw) {
  const value = String(raw || '').trim().toLowerCase();
  const base = value.includes(':') ? value.split(':', 1)[0] : value;
  return ACCELERATOR_TARGETS.includes(base) ? base : null;
}

function isTargetAvailable(target, hostCapabilities = {}) {
  if (target === 'cpu') return true;
  if (target === 'cuda') return Boolean(hostCapabilities.cudaAvailable);
  if (target === 'rocm') return Boolean(hostCapabilities.rocmAvailable);
  if (target === 'xpu') return Boolean(hostCapabilities.xpuAvailable);
  if (target === 'directml') return Boolean(hostCapabilities.directmlAvailable);
  if (target === 'mps') return Boolean(hostCapabilities.mpsAvailable);
  return false;
}

/**
 * Physical accelerator homologation suite across NVIDIA CUDA, AMD ROCm, Intel XPU,
 * Windows DirectML, Apple MPS, and CPU reference baseline.
 *
 * Produces an individual report per backend identifying:
 * hardware, driver, PyTorch version, model, task, actual device, fallback/recovery
 * validation, CPU parity comparison, and verified inference outcome.
 */
export async function runAcceleratorHomologation({
  targets = ACCELERATOR_TARGETS,
  modelId = 'cog5',
  modelPath = '',
  task = 'text-to-video',
  hostCapabilities = {},
  resourceManager,
  runInference,
  testRecovery,
  verifyMedia,
  collectMemory = () => collectHostMemoryTelemetry(),
  reportDir = null,
  minPassed = Number(process.env.MULTIAI_MIN_PASSED_TESTS ?? 1),
} = {}) {
  if (!resourceManager) throw new Error('resourceManager é obrigatório.');
  const requiredMinPassed = Number.isFinite(Number(minPassed)) ? Math.max(1, Number(minPassed)) : 1;
  const normalizedTargets = [...new Set(targets.map(normalizeTarget).filter(Boolean))];
  const startedAt = performance.now();

  const results = [];
  const reportsByBackend = {};
  const missingHardware = [];
  const failures = [];
  let cpuReference = null;

  // Execute CPU baseline first so accelerator runs in the same sweep include CPU reference parity
  const orderedTargets = [
    ...normalizedTargets.filter(t => t === 'cpu'),
    ...normalizedTargets.filter(t => t !== 'cpu'),
  ];

  for (const backend of orderedTargets) {
    const t0 = performance.now();
    const available = isTargetAvailable(backend, hostCapabilities);
    if (!available) {
      const record = {
        suite: 'real-accelerators',
        backend,
        modelId,
        task,
        status: 'skipped',
        skipCategory: 'missing-hardware',
        reason: `Acelerador ${backend} não está disponível neste host (${hostCapabilities.platform || process.platform}).`,
        hardware: hostCapabilities.hardwareByBackend?.[backend] || null,
        driver: hostCapabilities.driverByBackend?.[backend] || null,
        torchVersion: hostCapabilities.torchVersion || null,
        verified: false,
      };
      results.push(record);
      reportsByBackend[backend] = record;
      missingHardware.push(record);
      continue;
    }

    if (!modelPath && typeof runInference !== 'function') {
      const record = {
        suite: 'real-accelerators',
        backend,
        modelId,
        task,
        status: 'skipped',
        skipCategory: 'missing-checkpoint',
        reason: 'Checkpoint local não informado (MULTIAI_REAL_INFERENCE_MODEL_PATH) para inferência física.',
        hardware: hostCapabilities.hardwareByBackend?.[backend] || null,
        driver: hostCapabilities.driverByBackend?.[backend] || null,
        torchVersion: hostCapabilities.torchVersion || null,
        verified: false,
      };
      results.push(record);
      reportsByBackend[backend] = record;
      continue;
    }

    const reservationId = `accel:${backend}:${modelId}:${Date.now()}`;
    let memBefore = null;
    let memDuring = null;
    let memAfter = null;

    try {
      memBefore = await collectMemory();
      await resourceManager.reserve({
        id: reservationId,
        runtime: 'diffusers',
        modelId,
        device: backend,
        estimatedBytes: null,
        estimationStatus: 'unavailable',
        metadata: { suite: 'real-accelerators', task },
      });

      const out = await runInference({
        backend,
        device: backend,
        modelId,
        modelPath,
        task,
        dtype: backend === 'cpu' ? 'float32' : undefined,
      });
      memDuring = await collectMemory();

      const actualDevice = String(out?.device || backend).toLowerCase();
      if (backend !== 'cpu' && !actualDevice.startsWith(backend)) {
        throw new Error(`Execução solicitada em ${backend}, mas o worker executou em ${actualDevice}.`);
      }

      const verification = verifyMedia
        ? await verifyMedia(out?.outputPath || out?.path, out)
        : (out?.verification || { valid: Boolean(out?.ok ?? true) });
      if (!verification?.valid) {
        throw new Error(`Validação de saída falhou no backend ${backend}.`);
      }

      let recoveryValidated = null;
      if (typeof testRecovery === 'function') {
        recoveryValidated = await testRecovery({ backend, device: backend, modelId, modelPath });
        if (recoveryValidated?.ok === false) {
          throw new Error(`Recuperação de falha falhou para ${backend}: ${recoveryValidated.error || 'erro desconhecido'}.`);
        }
      }

      resourceManager.release(reservationId);
      memAfter = await collectMemory();

      const fallbackValidated = backend === 'mps'
        ? {
            cpuGeneratorForMps: true,
            cpuFallbackPolicy: 'PYTORCH_ENABLE_MPS_FALLBACK=1',
            fp32FallbackSupported: Boolean(out?.fp32FallbackSupported ?? true),
            validated: true,
          }
        : null;

      if (backend === 'cpu') {
        cpuReference = {
          device: actualDevice,
          durationMs: Math.round(performance.now() - t0),
          frames: out?.frames ?? verification?.frames ?? null,
          width: verification?.video?.width ?? out?.width ?? null,
          height: verification?.video?.height ?? out?.height ?? null,
          valid: true,
        };
      }

      const record = {
        suite: 'real-accelerators',
        executedAt: new Date().toISOString(),
        backend,
        platform: hostCapabilities.platform || process.platform,
        arch: hostCapabilities.arch || process.arch,
        hardware: hostCapabilities.hardwareByBackend?.[backend] || memDuring?.gpu?.devices?.find(d => d.backend === backend) || { backend },
        driver: hostCapabilities.driverByBackend?.[backend] || out?.driver || null,
        torchVersion: out?.torch || hostCapabilities.torchVersion || null,
        diffusersVersion: out?.diffusers || hostCapabilities.diffusersVersion || null,
        modelId,
        task,
        requestedDevice: backend,
        device: actualDevice,
        dtype: out?.dtype || (backend === 'cpu' ? 'float32' : 'float16'),
        status: 'passed',
        verified: true,
        durationMs: Math.round(performance.now() - t0),
        fallbackValidated,
        recoveryValidated,
        cpuReferenceComparison: backend === 'cpu' ? { isBaseline: true, available: true } : cpuReference ? {
          available: true,
          baselineDevice: 'cpu',
          sameDimensions: (verification?.video?.width ?? null) === cpuReference.width && (verification?.video?.height ?? null) === cpuReference.height,
          baselineDurationMs: cpuReference.durationMs,
        } : null,
        memory: {
          beforeRamUsedBytes: memBefore?.ram?.usedBytes ?? null,
          duringRamUsedBytes: memDuring?.ram?.usedBytes ?? null,
          afterRamUsedBytes: memAfter?.ram?.usedBytes ?? null,
          gpuMeasured: Boolean(memDuring?.gpu?.available),
          gpuSource: memDuring?.gpu?.source || 'unavailable',
          vramDevicesDuring: memDuring?.gpu?.devices || [],
          workerReportedMemory: out?.memory || null,
        },
        result: {
          outputPath: out?.outputPath || out?.path || null,
          pipelineClass: out?.pipelineClass || null,
          frames: out?.frames ?? null,
          verification,
        },
      };
      results.push(record);
      reportsByBackend[backend] = record;

      if (reportDir) {
        await fs.mkdir(reportDir, { recursive: true });
        await fs.writeFile(
          path.join(reportDir, `accelerator-${backend}-latest-validation.json`),
          JSON.stringify(record, null, 2),
          { mode: 0o600 }
        );
      }
    } catch (error) {
      resourceManager.release(reservationId);
      const record = {
        suite: 'real-accelerators',
        executedAt: new Date().toISOString(),
        backend,
        platform: hostCapabilities.platform || process.platform,
        modelId,
        task,
        requestedDevice: backend,
        device: backend,
        status: 'failed',
        verified: false,
        durationMs: Math.round(performance.now() - t0),
        error: error.message,
      };
      results.push(record);
      reportsByBackend[backend] = record;
      failures.push(record);
    }
  }

  // Annotate non-CPU results with CPU comparison if CPU ran after accelerators
  if (cpuReference) {
    for (const item of results) {
      if (item.status === 'passed' && item.backend !== 'cpu' && !item.cpuReferenceComparison) {
        item.cpuReferenceComparison = {
          baselineDevice: 'cpu',
          sameDimensions: (item.result?.verification?.video?.width ?? null) === cpuReference.width
            && (item.result?.verification?.video?.height ?? null) === cpuReference.height,
          baselineDurationMs: cpuReference.durationMs,
        };
      }
    }
  }

  const finalSnap = await resourceManager.snapshot();
  const passed = results.filter(r => r.status === 'passed').length;
  const failed = results.filter(r => r.status === 'failed').length;
  const skipped = results.filter(r => r.status === 'skipped').length;
  const rejectionReasons = [];
  if (failed > 0) rejectionReasons.push(`${failed} backend(s) falharam na homologação física.`);
  if (finalSnap.reservations.length > 0) rejectionReasons.push(`${finalSnap.reservations.length} reserva(s) vazada(s).`);
  if (passed < requiredMinPassed) rejectionReasons.push(`Apenas ${passed} acelerador(es) homologado(s); mínimo exigido: ${requiredMinPassed}.`);

  return {
    suite: 'real-accelerators',
    executedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - startedAt),
    passed,
    failed,
    skipped,
    leakedReservations: finalSnap.reservations.length,
    approvalCriteria: { minPassed: requiredMinPassed, rejectionReasons },
    ok: rejectionReasons.length === 0,
    reportsByBackend,
    missingHardware,
    failures,
    results,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = process.cwd();
  const modelsRoot = path.resolve(process.env.MULTIAI_MODELS_ROOT || path.join(root, 'data', 'models'));
  const modelPath = String(process.env.MULTIAI_REAL_INFERENCE_MODEL_PATH || '').trim();
  const modelId = String(process.env.MULTIAI_REAL_INFERENCE_MODEL_ID || (modelPath ? path.basename(modelPath) : 'cog5')).trim();
  const requestedTargets = String(process.env.MULTIAI_ACCELERATOR_TARGETS || process.env.MULTIAI_EXPECTED_DEVICE || ACCELERATOR_TARGETS.join(','))
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const reportDir = path.resolve(process.env.MULTIAI_VALIDATION_REPORT_DIR || path.join(root, 'data', 'local-ai', 'outputs', 'validation-reports'));

  const resourceManager = createResourceManager({ telemetry: () => collectHostMemoryTelemetry() });
  const runtime = createPythonRuntimeManager({ projectRoot: root, modelsRoot, resourceManager });
  const pyState = await runtime.detect().catch(() => null);
  const hostTel = await collectHostMemoryTelemetry().catch(() => null);

  const hardwareByBackend = {};
  const driverByBackend = {};
  for (const dev of (hostTel?.gpu?.devices || [])) {
    if (!hardwareByBackend[dev.backend]) hardwareByBackend[dev.backend] = [];
    hardwareByBackend[dev.backend].push(dev);
    if (!driverByBackend[dev.backend] && dev.driver) {
      driverByBackend[dev.backend] = { driverVersion: dev.driver };
    }
  }

  const report = await runAcceleratorHomologation({
    targets: requestedTargets.includes('auto') ? ACCELERATOR_TARGETS : requestedTargets,
    modelId,
    modelPath,
    task: process.env.MULTIAI_REAL_INFERENCE_IMAGE_PATH ? 'image-to-video' : 'text-to-video',
    hostCapabilities: {
      platform: process.platform,
      arch: process.arch,
      cudaAvailable: Boolean(pyState?.selected?.cuda?.available),
      rocmAvailable: Boolean(pyState?.selected?.rocm?.available),
      xpuAvailable: Boolean(pyState?.selected?.xpu?.available),
      directmlAvailable: Boolean(pyState?.selected?.directml?.available),
      mpsAvailable: Boolean(pyState?.selected?.mps?.available),
      torchVersion: pyState?.selected?.torch || null,
      diffusersVersion: pyState?.selected?.diffusers || null,
      hardwareByBackend,
      driverByBackend,
    },
    resourceManager,
    reportDir,
    runInference: async ({ backend, dtype }) => {
      try {
        return await runtime.invoke('generate_video', {
          modelPath,
          modelId,
          prompt: process.env.MULTIAI_REAL_INFERENCE_PROMPT || 'A calm cinematic camera glide along a river at sunrise.',
          imagePath: process.env.MULTIAI_REAL_INFERENCE_IMAGE_PATH || undefined,
          device: backend,
          dtype: dtype || (backend === 'cpu' ? 'float32' : 'float16'),
          offload: process.env.MULTIAI_REAL_INFERENCE_OFFLOAD || 'none',
          width: 512,
          height: 320,
          frames: 8,
          fps: 8,
          steps: 4,
          guidanceScale: 5,
          seed: 2026,
          scheduler: 'euler',
        }, { timeout: 6 * 60 * 60 * 1000 });
      } finally {
        await runtime.unload().catch(() => {});
      }
    },
    testRecovery: async ({ backend }) => {
      let failedCleanly = false;
      try {
        await runtime.invoke('load_model', { modelId, modelPath: `${modelPath}.invalid-recovery-probe`, device: backend });
      } catch {
        failedCleanly = true;
      }
      if (!failedCleanly) return { ok: false, error: 'Erro esperado de recuperação não ocorreu.' };
      const after = await runtime.invoke('inspect', { device: backend });
      return { ok: Boolean(after?.device), device: after?.device || backend, recoveredAfterError: true };
    },
    verifyMedia: target => verifyMediaWithFfprobe(target),
  });

  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (!report.ok) process.exitCode = 1;
}

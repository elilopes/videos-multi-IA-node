import path from 'node:path';
import fs from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { VIDEO_MODEL_COMPATIBILITY_MATRIX, evaluateHostCompatibility } from '../server/hardware-compatibility-matrix.mjs';
import { createResourceManager } from '../server/resource-manager.mjs';
import { createLocalVideoRuntime } from '../server/local-video-runtime.mjs';
import { createPythonRuntimeManager } from '../server/python-runtime-manager.mjs';
import { collectHostMemoryTelemetry } from '../server/memory-telemetry.mjs';
import { verifyMediaWithFfprobe } from './test-integrated-production.mjs';

async function sha256File(targetPath) {
  if (!targetPath) return null;
  try {
    const stat = await fs.stat(targetPath);
    if (!stat.isFile()) return null;
    return createHash('sha256').update(await fs.readFile(targetPath)).digest('hex');
  } catch {
    return null;
  }
}

export function taskToModelVariant(modelId, task) {
  const id = String(modelId || '').toLowerCase();
  if (id === 'wan21-14b') return task === 'image-to-video' ? 'i2v480' : 't2v';
  if (id === 'wan22-14b' || id === 'skyv1' || id === 'skyv2' || id === 'cog5' || id === 'cog15') {
    return task === 'image-to-video' ? 'i2v' : 't2v';
  }
  if (id === 'skyv3') return 'r2v';
  if (id === 'skya1') return task === 'portrait-animation-audio' ? 'audio' : 'video';
  if (id === 'minimax-h3') {
    if (task === 'first-last-frame-video-audio') return 'fl2va';
    if (task === 'reference-to-video-audio') return 'ref2va';
    return 't2va';
  }
  if (id === 'ltx23') return 'distilled';
  if (id === 'pyramid') return 'sd3';
  if (id === 'opensora') return 'v2';
  return 'default';
}

/**
 * Runs real video model homologation across all registered families
 * (Wan, LTX, HunyuanVideo, CogVideoX, SkyReels, Mochi, SVD, MiniMax-H3,
 * Pyramid-Flow, Open-Sora, OnlyFlow), validating only the tasks each adapter
 * genuinely declares and reporting skipped (never fake passed) when a
 * checkpoint, GPU, Linux host, or auxiliary asset is unavailable.
 */
export async function runVideoModelsHomologation({
  modelIds = Object.keys(VIDEO_MODEL_COMPATIBILITY_MATRIX),
  hostCapabilities = {},
  resourceManager,
  validateModel,
  runGeneration,
  verifyVideo,
  sourceImage = null,
  sourceVideo = null,
  sourceAudio = null,
  referenceImages = null,
  requireDeviceReport = false,
  minPassed = Number(process.env.MULTIAI_MIN_PASSED_TESTS ?? 1),
  requiredFamilies = [],
} = {}) {
  if (!resourceManager) throw new Error('resourceManager é obrigatório.');
  const executionId = randomUUID();
  const requiredMinPassed = Number.isFinite(Number(minPassed)) ? Math.max(0, Number(minPassed)) : 1;
  const requiredFamilyList = (Array.isArray(requiredFamilies) && requiredFamilies.length
    ? requiredFamilies
    : String(process.env.MULTIAI_REQUIRED_VIDEO_FAMILIES || '').split(','))
    .map(item => String(item).trim().toLowerCase())
    .filter(Boolean);

  const results = [];
  const failures = [];
  const incompatibilities = [];
  const missingHardware = [];
  const filterSet = new Set(modelIds.map(id => String(id).trim().toLowerCase()).filter(Boolean));

  for (const [modelId, spec] of Object.entries(VIDEO_MODEL_COMPATIBILITY_MATRIX)) {
    if (!filterSet.has(modelId)) continue;
    const compat = evaluateHostCompatibility({
      modelId,
      platform: hostCapabilities.platform || process.platform,
      cudaAvailable: Boolean(hostCapabilities.cudaAvailable),
      rocmAvailable: Boolean(hostCapabilities.rocmAvailable),
      xpuAvailable: Boolean(hostCapabilities.xpuAvailable),
      directmlAvailable: Boolean(hostCapabilities.directmlAvailable),
      mpsAvailable: Boolean(hostCapabilities.mpsAvailable),
      bitsandbytesAvailable: Boolean(hostCapabilities.bitsandbytesAvailable),
      pythonVersion: hostCapabilities.pythonVersion || null,
    });
    if (!compat.compatible) {
      const reason = compat.issues.join(' ');
      const record = {
        modelId,
        family: spec.family,
        runtime: spec.runtime[0],
        status: 'skipped',
        verified: false,
        skipCategory: /CUDA|GPU|ROCm|XPU|DirectML|MPS/i.test(reason) ? 'missing-hardware' : 'incompatibility',
        tasksDeclared: spec.tasks,
        reason,
      };
      results.push(record);
      if (record.skipCategory === 'missing-hardware') missingHardware.push(record);
      else incompatibilities.push(record);
      continue;
    }

    const validation = validateModel ? await validateModel({ modelId, runtime: spec.runtime[0] }).catch(err => ({ ready: false, notes: err.message })) : null;
    if (!validation?.ready) {
      const reason = validation?.notes || 'Checkpoint ou runtime local não está pronto para inferência real.';
      const isMissingHw = /CUDA|GPU|ROCm|XPU|DirectML|MPS|driver|nvidia-smi/i.test(reason);
      const isMissingCheckpoint = /peso|checkpoint|ausente|não encontrad|baix|download/i.test(reason);
      const record = {
        modelId,
        family: spec.family,
        runtime: spec.runtime[0],
        status: 'skipped',
        verified: false,
        skipCategory: isMissingHw ? 'missing-hardware' : isMissingCheckpoint ? 'missing-checkpoint' : 'incompatibility',
        tasksDeclared: spec.tasks,
        reason,
      };
      results.push(record);
      if (isMissingHw) missingHardware.push(record);
      else incompatibilities.push(record);
      continue;
    }

    for (const task of spec.tasks) {
      const startedAt = Date.now();
      const modelVariant = taskToModelVariant(modelId, task);
      const needsImage = ['image-to-video', 'first-last-frame-video-audio', 'reference-to-video', 'portrait-animation-video', 'portrait-animation-audio'].includes(task);
      const needsVideo = ['video-to-video-optical-flow', 'portrait-animation-video'].includes(task);
      const needsAudio = task === 'portrait-animation-audio';
      const needsMultiRef = task === 'multi-reference-composition' || task === 'reference-to-video-audio';

      if (needsImage && !sourceImage) {
        const record = { modelId, family: spec.family, task, modelVariant, status: 'skipped', verified: false, skipCategory: 'missing-input', reason: 'Imagem de referência não fornecida (MULTIAI_TEST_IMAGE).' };
        results.push(record);
        incompatibilities.push(record);
        continue;
      }
      if (needsVideo && !sourceVideo) {
        const record = { modelId, family: spec.family, task, modelVariant, status: 'skipped', verified: false, skipCategory: 'missing-input', reason: 'Vídeo-fonte não fornecido (MULTIAI_TEST_VIDEO).' };
        results.push(record);
        incompatibilities.push(record);
        continue;
      }
      if (needsAudio && !sourceAudio) {
        const record = { modelId, family: spec.family, task, modelVariant, status: 'skipped', verified: false, skipCategory: 'missing-input', reason: 'Áudio de condução não fornecido (MULTIAI_TEST_AUDIO).' };
        results.push(record);
        incompatibilities.push(record);
        continue;
      }
      if (needsMultiRef && (!Array.isArray(referenceImages) || referenceImages.length < (modelId === 'skya' ? 3 : 1))) {
        const record = { modelId, family: spec.family, task, modelVariant, status: 'skipped', verified: false, skipCategory: 'missing-input', reason: 'Imagens de referência insuficientes para a tarefa especializada.' };
        results.push(record);
        incompatibilities.push(record);
        continue;
      }

      try {
        const before = await resourceManager.snapshot();
        const generated = await runGeneration({
          modelId,
          runtime: spec.runtime[0],
          task,
          modelVariant,
          sourceImage: needsImage ? sourceImage : undefined,
          sourceVideo: needsVideo ? sourceVideo : undefined,
          sourceAudio: needsAudio ? sourceAudio : undefined,
          referenceImages: needsMultiRef ? referenceImages : undefined,
        });
        let verification = null;
        if (verifyVideo) {
          verification = await verifyVideo(generated?.outputPath || generated?.resultStorageUri || generated?.resultUrl, generated);
        } else if (generated?.verification && typeof generated.verification === 'object') {
          verification = generated.verification;
        } else if (generated?.outputPath || generated?.resultStorageUri) {
          verification = await verifyMediaWithFfprobe(generated.outputPath || generated.resultStorageUri);
        } else {
          verification = { valid: false, reason: 'Geração não retornou arquivo nem verificação ffprobe.' };
        }
        const after = await resourceManager.snapshot();
        if (after.reservations.length > 0) {
          throw new Error(`Vazamento de reserva detectado após ${modelId}/${task}: ${after.reservations.length} ativa(s).`);
        }
        if (!verification?.valid) {
          throw new Error(`Validação de vídeo falhou para ${modelId}/${task}: ${verification?.reason || 'arquivo inválido'}.`);
        }
        const reportedDevice = typeof generated?.device === 'string' ? generated.device.trim().toLowerCase() : '';
        if (requireDeviceReport && (!reportedDevice || reportedDevice === 'auto')) {
          throw new Error(`Execução de ${modelId}/${task} não informou o dispositivo físico efetivamente utilizado.`);
        }
        const outputPath = generated?.outputPath || generated?.resultStorageUri || null;
        const outputSha256 = generated?.outputSha256 || await sha256File(outputPath);
        results.push({
          executionId: generated?.executionId || randomUUID(),
          suiteExecutionId: executionId,
          modelId,
          family: spec.family,
          runtime: spec.runtime[0],
          task,
          modelVariant,
          device: reportedDevice || null,
          dtype: generated?.dtype || null,
          quantization: generated?.quantization || 'none',
          torchVersion: generated?.torchVersion || hostCapabilities.torchVersion || null,
          driverVersion: generated?.driverVersion || hostCapabilities.driverVersion || null,
          cudaVersion: generated?.cudaVersion || hostCapabilities.cudaVersion || null,
          checkpointHash: generated?.checkpointHash || validation?.weights?.manifestSha256 || null,
          seed: generated?.seed ?? null,
          outputPath,
          outputSha256,
          status: 'passed',
          verified: true,
          durationMs: Date.now() - startedAt,
          verification,
          memoryBefore: before.measured || null,
          memoryAfter: after.measured || null,
          reservationsAfter: after.reservations.length,
        });
      } catch (error) {
        const after = await resourceManager.snapshot();
        const record = {
          executionId: randomUUID(),
          suiteExecutionId: executionId,
          modelId,
          family: spec.family,
          runtime: spec.runtime[0],
          task,
          modelVariant,
          status: 'failed',
          verified: false,
          durationMs: Date.now() - startedAt,
          error: error.message,
          reservationsAfter: after.reservations.length,
        };
        results.push(record);
        failures.push(record);
      }
    }
  }

  const finalSnapshot = await resourceManager.snapshot();
  const passed = results.filter(r => r.status === 'passed').length;
  const failed = results.filter(r => r.status === 'failed').length;
  const skipped = results.filter(r => r.status === 'skipped').length;
  const passedFamilies = new Set(results.filter(r => r.status === 'passed').map(r => String(r.family || '').toLowerCase()));
  const missingRequiredFamilies = requiredFamilyList.filter(fam => !passedFamilies.has(fam));

  const familySummary = {};
  for (const [modelId, spec] of Object.entries(VIDEO_MODEL_COMPATIBILITY_MATRIX)) {
    const fam = spec.family;
    if (!familySummary[fam]) {
      familySummary[fam] = { models: [], declaredTasks: 0, passedTasks: 0, failedTasks: 0, skippedModelsOrTasks: 0, homologated: false };
    }
    familySummary[fam].models.push(modelId);
    if (filterSet.has(modelId)) {
      familySummary[fam].declaredTasks += spec.tasks.length;
    }
  }
  for (const r of results) {
    const entry = familySummary[r.family];
    if (!entry) continue;
    if (r.status === 'passed') entry.passedTasks += 1;
    else if (r.status === 'failed') entry.failedTasks += 1;
    else entry.skippedModelsOrTasks += 1;
  }
  for (const entry of Object.values(familySummary)) {
    entry.homologated = entry.passedTasks > 0 && entry.failedTasks === 0;
  }

  const rejectionReasons = [];
  if (failed > 0) rejectionReasons.push(`${failed} falha(s) na inferência ou validação.`);
  if (finalSnapshot.reservations.length > 0) rejectionReasons.push(`${finalSnapshot.reservations.length} reserva(s) de memória vazada(s).`);
  if (passed < requiredMinPassed) rejectionReasons.push(`Apenas ${passed} execução(ões) real(is) aprovada(s); mínimo exigido: ${requiredMinPassed} (suíte totalmente ignorada não é aprovada).`);
  if (missingRequiredFamilies.length > 0) rejectionReasons.push(`Famílias obrigatórias sem aprovação real: ${missingRequiredFamilies.join(', ')}.`);

  return {
    schemaVersion: 2,
    suite: 'real-video-models',
    executionId,
    executedAt: new Date().toISOString(),
    homologationPolicy: 'Nenhum modelo é marcado como homologado apenas por constar no inventário ou passar em teste de contrato.',
    host: {
      platform: hostCapabilities.platform || process.platform,
      arch: hostCapabilities.arch || process.arch,
      cudaAvailable: Boolean(hostCapabilities.cudaAvailable),
      rocmAvailable: Boolean(hostCapabilities.rocmAvailable),
      xpuAvailable: Boolean(hostCapabilities.xpuAvailable),
      directmlAvailable: Boolean(hostCapabilities.directmlAvailable),
      mpsAvailable: Boolean(hostCapabilities.mpsAvailable),
      pythonVersion: hostCapabilities.pythonVersion || null,
      torchVersion: hostCapabilities.torchVersion || null,
      driverVersion: hostCapabilities.driverVersion || null,
      cudaVersion: hostCapabilities.cudaVersion || null,
    },
    passed,
    failed,
    skipped,
    leakedReservations: finalSnapshot.reservations.length,
    approvalCriteria: {
      minPassed: requiredMinPassed,
      requiredFamilies: requiredFamilyList,
      missingRequiredFamilies,
      rejectionReasons,
    },
    familySummary,
    failures,
    incompatibilities,
    missingHardware,
    ok: rejectionReasons.length === 0,
    results,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const resourceManager = createResourceManager({ telemetry: () => collectHostMemoryTelemetry() });
  const pythonRuntimeManager = createPythonRuntimeManager({ resourceManager });
  const localVideoRuntime = createLocalVideoRuntime({ pythonRuntimeManager, resourceManager });
  const pyState = await pythonRuntimeManager.detect().catch(() => null);
  const selectedIds = process.env.MULTIAI_VIDEO_TEST_MODELS
    ? process.env.MULTIAI_VIDEO_TEST_MODELS.split(',').map(s => s.trim()).filter(Boolean)
    : Object.keys(VIDEO_MODEL_COMPATIBILITY_MATRIX);
  const referenceImages = process.env.MULTIAI_TEST_REFERENCE_IMAGES
    ? process.env.MULTIAI_TEST_REFERENCE_IMAGES.split(',').map(s => s.trim()).filter(Boolean)
    : null;

  const report = await runVideoModelsHomologation({
    modelIds: selectedIds,
    hostCapabilities: {
      platform: process.platform,
      arch: process.arch,
      cudaAvailable: Boolean(pyState?.selected?.cuda?.available),
      rocmAvailable: Boolean(pyState?.selected?.rocm?.available),
      xpuAvailable: Boolean(pyState?.selected?.xpu?.available),
      directmlAvailable: Boolean(pyState?.selected?.directml?.available),
      mpsAvailable: Boolean(pyState?.selected?.mps?.available),
      bitsandbytesAvailable: Boolean(pyState?.selected?.modules?.bitsandbytes),
      pythonVersion: pyState?.selected?.python || null,
      torchVersion: pyState?.selected?.torch || null,
    },
    resourceManager,
    validateModel: ({ modelId, runtime }) => localVideoRuntime.validate({ modelId, runtime }),
    runGeneration: input => localVideoRuntime.testGeneration(input),
    requireDeviceReport: true,
    sourceImage: process.env.MULTIAI_TEST_IMAGE || null,
    sourceVideo: process.env.MULTIAI_TEST_VIDEO || null,
    sourceAudio: process.env.MULTIAI_TEST_AUDIO || null,
    referenceImages,
  });

  if (process.env.MULTIAI_VIDEO_REPORT_PATH && report.passed > 0) {
    const outPath = path.resolve(process.env.MULTIAI_VIDEO_REPORT_PATH);
    await fs.mkdir(path.dirname(outPath), { recursive: true });
    await fs.writeFile(outPath, JSON.stringify(report, null, 2), { mode: 0o600 });
  }
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (!report.ok) process.exitCode = 1;
}

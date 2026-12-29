import { VIDEO_MODEL_COMPATIBILITY_MATRIX, evaluateHostCompatibility } from '../server/hardware-compatibility-matrix.mjs';
import { createResourceManager } from '../server/resource-manager.mjs';
import { createLocalVideoRuntime } from '../server/local-video-runtime.mjs';
import { createPythonRuntimeManager } from '../server/python-runtime-manager.mjs';
import { collectHostMemoryTelemetry } from '../server/memory-telemetry.mjs';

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
} = {}) {
  if (!resourceManager) throw new Error('resourceManager é obrigatório.');
  const results = [];
  const filterSet = new Set(modelIds.map(id => String(id).trim().toLowerCase()).filter(Boolean));

  for (const [modelId, spec] of Object.entries(VIDEO_MODEL_COMPATIBILITY_MATRIX)) {
    if (!filterSet.has(modelId)) continue;
    const compat = evaluateHostCompatibility({
      modelId,
      platform: hostCapabilities.platform || process.platform,
      cudaAvailable: Boolean(hostCapabilities.cudaAvailable),
      mpsAvailable: Boolean(hostCapabilities.mpsAvailable),
      bitsandbytesAvailable: Boolean(hostCapabilities.bitsandbytesAvailable),
      pythonVersion: hostCapabilities.pythonVersion || null,
    });
    if (!compat.compatible) {
      results.push({
        modelId,
        family: spec.family,
        runtime: spec.runtime[0],
        status: 'skipped',
        tasksDeclared: spec.tasks,
        reason: compat.issues.join(' '),
      });
      continue;
    }

    const validation = validateModel ? await validateModel({ modelId, runtime: spec.runtime[0] }).catch(err => ({ ready: false, notes: err.message })) : null;
    if (!validation?.ready) {
      results.push({
        modelId,
        family: spec.family,
        runtime: spec.runtime[0],
        status: 'skipped',
        tasksDeclared: spec.tasks,
        reason: validation?.notes || 'Checkpoint ou runtime local não está pronto para inferência real.',
      });
      continue;
    }

    for (const task of spec.tasks) {
      const startedAt = Date.now();
      const needsImage = ['image-to-video', 'first-last-frame-video-audio', 'reference-to-video', 'portrait-animation-video', 'portrait-animation-audio'].includes(task);
      const needsVideo = ['video-to-video-optical-flow', 'portrait-animation-video'].includes(task);
      const needsAudio = task === 'portrait-animation-audio';
      const needsMultiRef = task === 'multi-reference-composition' || task === 'reference-to-video-audio';

      if (needsImage && !sourceImage) {
        results.push({ modelId, family: spec.family, task, status: 'skipped', reason: 'Imagem de referência não fornecida (MULTIAI_TEST_IMAGE).' });
        continue;
      }
      if (needsVideo && !sourceVideo) {
        results.push({ modelId, family: spec.family, task, status: 'skipped', reason: 'Vídeo-fonte não fornecido (MULTIAI_TEST_VIDEO).' });
        continue;
      }
      if (needsAudio && !sourceAudio) {
        results.push({ modelId, family: spec.family, task, status: 'skipped', reason: 'Áudio de condução não fornecido (MULTIAI_TEST_AUDIO).' });
        continue;
      }
      if (needsMultiRef && (!Array.isArray(referenceImages) || referenceImages.length < (modelId === 'skya' ? 3 : 1))) {
        results.push({ modelId, family: spec.family, task, status: 'skipped', reason: 'Imagens de referência insuficientes para a tarefa especializada.' });
        continue;
      }

      try {
        const before = await resourceManager.snapshot();
        const generated = await runGeneration({
          modelId,
          runtime: spec.runtime[0],
          task,
          sourceImage: needsImage ? sourceImage : undefined,
          sourceVideo: needsVideo ? sourceVideo : undefined,
          sourceAudio: needsAudio ? sourceAudio : undefined,
          referenceImages: needsMultiRef ? referenceImages : undefined,
        });
        const verification = verifyVideo ? await verifyVideo(generated.outputPath || generated.resultStorageUri) : { valid: Boolean(generated?.ok ?? true) };
        const after = await resourceManager.snapshot();
        if (after.reservations.length > 0) {
          throw new Error(`Vazamento de reserva detectado após ${modelId}/${task}: ${after.reservations.length} ativa(s).`);
        }
        if (!verification?.valid) {
          throw new Error(`Validação de vídeo falhou para ${modelId}/${task}.`);
        }
        results.push({
          modelId,
          family: spec.family,
          runtime: spec.runtime[0],
          task,
          status: 'passed',
          durationMs: Date.now() - startedAt,
          verification,
          memoryBefore: before.measured || null,
          memoryAfter: after.measured || null,
          reservationsAfter: after.reservations.length,
        });
      } catch (error) {
        const after = await resourceManager.snapshot();
        results.push({
          modelId,
          family: spec.family,
          task,
          status: 'failed',
          durationMs: Date.now() - startedAt,
          error: error.message,
          reservationsAfter: after.reservations.length,
        });
      }
    }
  }

  const finalSnapshot = await resourceManager.snapshot();
  const passed = results.filter(r => r.status === 'passed').length;
  const failed = results.filter(r => r.status === 'failed').length;
  const skipped = results.filter(r => r.status === 'skipped').length;
  return {
    suite: 'real-video-models',
    executedAt: new Date().toISOString(),
    host: {
      platform: hostCapabilities.platform || process.platform,
      cudaAvailable: Boolean(hostCapabilities.cudaAvailable),
      mpsAvailable: Boolean(hostCapabilities.mpsAvailable),
      pythonVersion: hostCapabilities.pythonVersion || null,
    },
    passed,
    failed,
    skipped,
    leakedReservations: finalSnapshot.reservations.length,
    ok: failed === 0 && finalSnapshot.reservations.length === 0,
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

  const report = await runVideoModelsHomologation({
    modelIds: selectedIds,
    hostCapabilities: {
      platform: process.platform,
      cudaAvailable: Boolean(pyState?.selected?.cuda?.available),
      mpsAvailable: Boolean(pyState?.selected?.mps?.available),
      bitsandbytesAvailable: Boolean(pyState?.selected?.modules?.bitsandbytes),
      pythonVersion: pyState?.selected?.python || null,
    },
    resourceManager,
    validateModel: ({ modelId, runtime }) => localVideoRuntime.validate({ modelId, runtime }),
    runGeneration: input => localVideoRuntime.testGeneration(input),
    sourceImage: process.env.MULTIAI_TEST_IMAGE || null,
    sourceVideo: process.env.MULTIAI_TEST_VIDEO || null,
    sourceAudio: process.env.MULTIAI_TEST_AUDIO || null,
  });
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (!report.ok) process.exitCode = 1;
}

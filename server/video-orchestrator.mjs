import { estimateVideoGeneration, pickModelsForProvider, validateVideoGenerationRequest } from './video-capabilities.mjs';
import { supportsReferenceVideo, validateReferenceVideoUrl } from './reference-validation.mjs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';

const ONLINE_PROVIDER_IDS = ['kling', 'veo', 'runway', 'openai', 'byteplus', 'minimax', 'replicate', 'fal'];
const terminal = new Set(['succeeded', 'failed', 'cancelled']);
const now = () => new Date().toISOString();
const safeJob = ({ payload, ...job }) => job;
const validId = v => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v);
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

const defaultModelFor = (providerId, duration) => {
  if (providerId === 'veo') return 'veo-3.1-fast-generate-001';
  if (providerId === 'runway') return 'Gen-4.5';
  if (providerId === 'kling') return duration > 30 ? 'kling-4.5-preview' : 'kling-4.0';
  if (providerId === 'openai') return 'sora-2';
  if (providerId === 'byteplus') return 'seedance-1-0-pro';
  if (providerId === 'minimax') return 'MiniMax-Hailuo-2.3';
  return '';
};

function pricingFromEnv(raw = process.env.MULTIAI_VIDEO_PRICING_JSON || '{}') {
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error('MULTIAI_VIDEO_PRICING_JSON precisa ser JSON válido.'); }
  const result = {};
  for (const [provider, models] of Object.entries(parsed || {})) {
    if (!ONLINE_PROVIDER_IDS.includes(provider) || !models || typeof models !== 'object') continue;
    result[provider] = {};
    for (const [model, rate] of Object.entries(models)) {
      const value = Number(rate);
      if (Number.isFinite(value) && value >= 0) result[provider][model] = value;
    }
  }
  return result;
}

export function createVideoOrchestrator({
  statePath,
  jobStore,
  submitVideo,
  cancelVideo = null,
  runLocalVideo,
  getVideoJobs = () => [],
  isConfigured = () => false,
  onVideoCompleted = async () => ({ status: 'skipped', reason: 'capture-not-configured' }),
  canStart = () => true,
  pricing = pricingFromEnv(),
  maxConcurrent = Number(process.env.MULTIAI_VIDEO_MAX_CONCURRENT || 3),
  maxProjectConcurrent = Number(process.env.MULTIAI_VIDEO_MAX_PROJECT_CONCURRENT || 2),
  maxLocalConcurrent = Number(process.env.MULTIAI_VIDEO_MAX_LOCAL_CONCURRENT || 1),
  providerCooldownMs = Number(process.env.MULTIAI_PROVIDER_COOLDOWN_MS || 60000),
}) {
  const globalLimit = Number.isFinite(maxConcurrent) ? Math.max(1, Math.min(32, Math.floor(maxConcurrent))) : 3;
  const projectLimit = Number.isFinite(maxProjectConcurrent) ? Math.max(1, Math.min(globalLimit, Math.floor(maxProjectConcurrent))) : Math.min(2, globalLimit);
  const localLimit = Number.isFinite(maxLocalConcurrent) ? Math.max(1, Math.min(globalLimit, Math.floor(maxLocalConcurrent))) : 1;
  const cooldownDurationMs = Number.isFinite(providerCooldownMs) ? Math.max(0, providerCooldownMs) : 60000;

  let jobs = [];
  let budgets = {};
  let projectLimits = {};
  let idempotency = {};
  let queue = [];
  let active = 0;
  let localActive = 0;
  let timer;
  let refreshing = false;
  let closing = false;
  const activeByProject = new Map();
  const pendingTasks = new Set();
  const controllers = new Map();
  const providerHealth = new Map();
  let chain = Promise.resolve();

  const persist = () => {
    chain = chain.then(async () => {
      const snapshot = { version: 2, jobs, budgets, projectLimits, idempotency };
      if (jobStore) await jobStore.write('orchestrator', snapshot);
      else {
        await fs.mkdir(path.dirname(statePath), { recursive: true, mode: 0o700 });
        const tmp = statePath + '.' + process.pid + '.tmp';
        await fs.writeFile(tmp, JSON.stringify(snapshot), { mode: 0o600 });
        await fs.rename(tmp, statePath);
        await fs.chmod(statePath, 0o600).catch(() => {});
      }
    });
    return chain;
  };

  const getProjectLimit = projectId => {
    const custom = Number(projectLimits[projectId]);
    return Number.isFinite(custom) ? Math.max(1, Math.min(globalLimit, Math.floor(custom))) : projectLimit;
  };

  const getHealthState = providerId => {
    const entry = providerHealth.get(providerId) || {
      providerId,
      status: 'healthy',
      consecutiveFailures: 0,
      lastError: null,
      lastFailureAt: null,
      lastSuccessAt: null,
      cooldownUntil: null,
    };
    if (entry.cooldownUntil && Date.parse(entry.cooldownUntil) <= Date.now()) {
      return { ...entry, status: 'healthy', cooldownUntil: null };
    }
    return { ...entry };
  };

  const recordProviderSuccess = providerId => {
    if (!providerId || providerId === 'local') return;
    providerHealth.set(providerId, {
      providerId,
      status: 'healthy',
      consecutiveFailures: 0,
      lastError: null,
      lastFailureAt: providerHealth.get(providerId)?.lastFailureAt || null,
      lastSuccessAt: now(),
      cooldownUntil: null,
    });
  };

  const recordProviderFailure = (providerId, error) => {
    if (!providerId || providerId === 'local') return;
    const prev = getHealthState(providerId);
    const consecutiveFailures = (prev.consecutiveFailures || 0) + 1;
    const upstreamStatus = Number(error?.upstreamStatus || error?.status || 0);
    const hardAuth = upstreamStatus === 401 || upstreamStatus === 403;
    const rateLimitedOrDown = upstreamStatus === 429 || upstreamStatus >= 500 || consecutiveFailures >= 2;
    const cooldownMs = hardAuth ? Math.max(cooldownDurationMs, 300000) : rateLimitedOrDown ? cooldownDurationMs : 0;
    const nextStatus = hardAuth ? 'unavailable' : cooldownMs > 0 ? 'degraded' : prev.status;
    providerHealth.set(providerId, {
      providerId,
      status: nextStatus,
      consecutiveFailures,
      lastError: String(error?.message || error || 'Provider failure').slice(0, 400),
      lastFailureAt: now(),
      lastSuccessAt: prev.lastSuccessAt,
      cooldownUntil: cooldownMs > 0 ? new Date(Date.now() + cooldownMs).toISOString() : null,
    });
  };

  const setProviderHealth = (providerId, patch = {}) => {
    const prev = getHealthState(providerId);
    providerHealth.set(providerId, { ...prev, ...patch, providerId });
    return getHealthState(providerId);
  };

  const estimateCostFor = (providerId, model, duration, input = {}) => {
    const providerRates = pricing?.[providerId];
    if (providerRates && typeof providerRates === 'object' && Object.keys(providerRates).length > 0) {
      const overrideRate = providerRates[model];
      if (Number.isFinite(overrideRate)) {
        return {
          estimatedCost: Math.round(overrideRate * duration * 10000) / 10000,
          currency: 'USD',
          pricingSource: 'env-override',
        };
      }
      return {
        estimatedCost: null,
        currency: null,
        nativeEstimatedTotal: null,
        pricingSource: 'env-override-unpriced-model',
      };
    }
    const catalog = estimateVideoGeneration({
      ...input,
      providerId,
      model,
      durationSeconds: duration,
      variantsCount: 1,
      mode: input.transitionMode ? 'start-end-transition' : (input.mode || 'text-to-video'),
    });
    if (catalog.valid && catalog.pricingAvailable && catalog.currency === 'USD' && Number.isFinite(catalog.estimatedTotal)) {
      return {
        estimatedCost: catalog.estimatedTotal,
        currency: 'USD',
        pricingSource: 'catalog-usd',
      };
    }
    return {
      estimatedCost: null,
      currency: catalog.currency || null,
      nativeEstimatedTotal: catalog.estimatedTotal ?? null,
      pricingSource: catalog.pricingSource || null,
    };
  };

  const endpointCompatible = (providerId, model, duration, input) => {
    const refs = Array.isArray(input.referenceImages) ? input.referenceImages : [];
    const mode = input.mode === 'video-to-video' ? 'video-to-video' : input.mode === 'image-to-video' ? 'image-to-video' : 'text-to-video';
    const images = (mode === 'image-to-video' || input.transitionMode === true) ? (refs.length || (input.sourceImage ? 1 : 0)) : 0;
    const transition = input.transitionMode === true || refs.some(x => x?.role === 'last_frame');
    if (transition) {
      if (['fal', 'replicate', 'runway', 'openai'].includes(providerId)) return false;
      const starts = refs.filter(x => x?.role === 'first_frame').length;
      const ends = refs.filter(x => x?.role === 'last_frame').length;
      if (starts !== 1 || ends !== 1 || refs.length !== 2) return false;
      if (providerId === 'kling' && !['kling-4.0', 'kling-4.5-preview', 'kling-o1'].includes(model)) return false;
      if (providerId === 'minimax' && model === 'MiniMax-Hailuo-2.3-Fast') return false;
    }
    if (input.referenceVideoUrl) {
      const videoRefCheck = validateReferenceVideoUrl(input.referenceVideoUrl, { providerId, model });
      if (!videoRefCheck.valid || !videoRefCheck.supported) return false;
    }
    if (mode === 'video-to-video' && !input.referenceVideoUrl && !(['replicate', 'fal'].includes(providerId) && input.modelInput && Object.keys(input.modelInput).some(k => /video/i.test(k)))) {
      return false;
    }
    if (mode === 'video-to-video' && input.referenceVideoUrl && !supportsReferenceVideo(providerId, model)) {
      return false;
    }
    if (providerId === 'veo' && (![4, 6, 8].includes(duration) || (!transition && images > 3) || !String(input.outputGcsUri || '').startsWith('gs://'))) return false;
    if (providerId === 'runway' && (!Number.isInteger(duration) || duration < 2 || duration > 10 || images > 1 || (model === 'Gen-4 Turbo' && mode !== 'image-to-video') || (mode === 'text-to-video' && input.aspectRatio === '1:1'))) return false;
    if (providerId === 'openai' && (images > 1)) return false;
    if (providerId === 'kling' && (duration < 3 || duration > (model === 'kling-4.5-preview' ? 45 : model === 'kling-4.0' ? 30 : model === 'kling-4.0-flash' ? 20 : model === 'kling-o1' ? 10 : 15) || (images > 1 && !['kling-4.0', 'kling-4.0-flash', 'kling-4.5-preview', 'kling-o1'].includes(model)))) return false;
    return true;
  };

  const candidates = input => {
    const allowed = Array.isArray(input.allowedProviders) ? input.allowedProviders : null;
    const items = [];
    for (const providerId of ONLINE_PROVIDER_IDS) {
      if (!isConfigured(providerId) || (allowed && !allowed.includes(providerId))) continue;
      const defaultDuration = providerId === 'veo' ? 8 : providerId === 'minimax' ? 6 : providerId === 'openai' ? 4 : 5;
      const duration = Number(input.durationSeconds || defaultDuration);
      const explicitModel = input.models?.[providerId] || (input.providerId === providerId ? input.model : '');
      let modelCandidates = [];
      if (explicitModel) {
        modelCandidates = [String(explicitModel)];
      } else if (providerId === 'replicate' || providerId === 'fal') {
        continue;
      } else {
        const defaultM = defaultModelFor(providerId, duration);
        const compatible = pickModelsForProvider(providerId, {
          ...input,
          durationSeconds: duration,
          mode: input.transitionMode ? 'start-end-transition' : (input.mode || 'text-to-video'),
        });
        modelCandidates = compatible.includes(defaultM) ? [defaultM, ...compatible.filter(m => m !== defaultM)] : compatible;
      }

      const health = getHealthState(providerId);
      const validModels = [];
      for (const model of modelCandidates) {
        if ((providerId === 'replicate' || providerId === 'fal') && (!model || typeof model !== 'string' || model.length > 256)) continue;
        const validation = validateVideoGenerationRequest({
          ...input,
          providerId,
          model,
          durationSeconds: duration,
          mode: input.transitionMode ? 'start-end-transition' : (input.mode || 'text-to-video'),
        });
        if (!validation.valid || !validation.capability.adapterReady) continue;
        if (!endpointCompatible(providerId, model, duration, input)) continue;
        const costInfo = estimateCostFor(providerId, model, duration, input);
        validModels.push({
          providerId,
          model,
          estimatedCost: costInfo.estimatedCost,
          currency: costInfo.currency,
          pricingSource: costInfo.pricingSource,
          availability: health.status,
          cooldownUntil: health.cooldownUntil,
          consecutiveFailures: health.consecutiveFailures,
        });
      }
      if (!validModels.length) continue;
      validModels.sort((a, b) => (a.estimatedCost ?? Infinity) - (b.estimatedCost ?? Infinity));
      items.push(validModels[0]);
    }
    return items;
  };

  const plan = input => {
    if (input.providerId === 'local') {
      const runtime = String(input.localRuntime || 'diffusers');
      if (runtime === 'workflow') {
        if (!validId(input.workflowId)) throw fail('Selecione um workflow nativo válido.');
        return { selected: { providerId: 'local', model: 'native-workflow', runtime, estimatedCost: 0 }, fallback: null, fallbackChain: [], options: [{ providerId: 'local', model: 'native-workflow', runtime, estimatedCost: 0 }], pricingAvailable: true, estimatedCost: 0 };
      }
      if (!validId(input.offlineModelId) || !['diffusers', 'native'].includes(runtime)) throw fail('Selecione um modelo offline e um runtime válido.');
      return { selected: { providerId: 'local', model: input.offlineModelId, runtime, estimatedCost: 0 }, fallback: null, fallbackChain: [], options: [{ providerId: 'local', model: input.offlineModelId, runtime, estimatedCost: 0 }], pricingAvailable: true, estimatedCost: 0 };
    }

    const options = candidates(input);
    if (!options.length) {
      if (input.strategy === 'manual' && input.providerId) {
        const providerId = input.providerId;
        const duration = Number(input.durationSeconds || (providerId === 'veo' ? 8 : providerId === 'minimax' ? 6 : providerId === 'openai' ? 4 : 5));
        const model = input.models?.[providerId] || input.model || defaultModelFor(providerId, duration);
        const validation = validateVideoGenerationRequest({ ...input, providerId, model, durationSeconds: duration });
        if (!validation.valid) throw fail(validation.errors.join(' '));
        throw fail('O provedor/modelo selecionado não atende às demais condições desta geração. Confira os requisitos do endpoint antes de enviar.');
      }
      throw fail('Nenhum provedor de vídeo compatível está configurado no cofre.');
    }

    const healthyOptions = options.filter(x => x.availability === 'healthy');
    const routingPool = (input.respectAvailability !== false && healthyOptions.length) ? healthyOptions : options;
    const priced = routingPool.filter(x => x.estimatedCost !== null).sort((a, b) => a.estimatedCost - b.estimatedCost);
    const preferred = input.providerId && options.find(x => x.providerId === input.providerId);

    if (input.strategy === 'manual' && input.providerId && !preferred) {
      throw fail('O provedor/modelo selecionado não atende à duração, resolução, áudio ou modo desta geração. Confira os limites do modelo antes de enviar.');
    }
    if (input.strategy !== 'manual' && !priced.length) {
      throw fail('Seleção automática exige preços por modelo em MULTIAI_VIDEO_PRICING_JSON. Configure os preços antes de usar o roteamento automático.');
    }

    const selected = input.strategy === 'manual' && preferred ? preferred : (priced[0] || preferred || routingPool[0]);
    const explicitFallbackId = typeof input.fallbackProviderId === 'string' ? input.fallbackProviderId.trim() : '';

    let fallbackChain = ['fal', 'replicate'].includes(selected.providerId)
      ? []
      : options
          .filter(x => x.providerId !== selected.providerId && !['fal', 'replicate'].includes(x.providerId))
          .sort((a, b) => {
            if (explicitFallbackId) {
              if (a.providerId === explicitFallbackId) return -1;
              if (b.providerId === explicitFallbackId) return 1;
            }
            const aHealthy = a.availability === 'healthy' ? 0 : 1;
            const bHealthy = b.availability === 'healthy' ? 0 : 1;
            if (aHealthy !== bHealthy) return aHealthy - bHealthy;
            return (a.estimatedCost ?? Infinity) - (b.estimatedCost ?? Infinity);
          });

    return {
      selected,
      fallback: fallbackChain[0] || null,
      fallbackChain,
      options,
      pricingAvailable: options.every(x => x.estimatedCost !== null),
      estimatedCost: selected.estimatedCost,
    };
  };

  const jobCost = job => {
    if (['failed', 'cancelled', 'interrupted'].includes(job.status)) return 0;
    if (job.status === 'succeeded') {
      if (Number.isFinite(job.finalCost)) return job.finalCost;
      if (Number.isFinite(job.actualEstimatedCost)) return job.actualEstimatedCost;
      if (Number.isFinite(job.reservedCost)) return job.reservedCost;
      return 0;
    }
    return Number.isFinite(job.reservedCost) ? job.reservedCost : 0;
  };

  const projectSpend = projectId => Math.round(jobs.filter(j => j.projectId === projectId).reduce((sum, j) => sum + jobCost(j), 0) * 10000) / 10000;

  const notifyVideoCompleted = async (job, remote = {}) => {
    if (job.lastFrameCapture?.status === 'captured' || job.lastFrameCapture?.status === 'already-captured') return;
    if (job.lastFrameCapture?.status === 'skipped' && (!job.sceneId || job.lastFrameCapture?.reason === 'scene-not-found') && (job.resultAssetId || job.lastFrameCapture?.mediaIngest)) return;
    try {
      const outcome = await onVideoCompleted({ job: safeJob(job), remote });
      job.lastFrameCapture = outcome;
      if (outcome?.videoAsset?.id && !job.resultAssetId) job.resultAssetId = outcome.videoAsset.id;
      if (outcome?.videoAsset?.sourceUrl) {
        if (!job.remoteResultUrl && job.resultUrl && job.resultUrl !== outcome.videoAsset.sourceUrl) {
          job.remoteResultUrl = job.resultUrl;
        }
        job.resultUrl = outcome.videoAsset.sourceUrl;
      }
    } catch (error) {
      job.lastFrameCapture = { status: 'failed', error: String(error.message || error).slice(0, 500), retryAfter: new Date(Date.now() + 30000).toISOString() };
    }
  };

  const releaseSlot = job => {
    active = Math.max(0, active - 1);
    activeByProject.set(job.projectId, Math.max(0, (activeByProject.get(job.projectId) || 1) - 1));
  };

  const pump = () => {
    if (closing) return;
    while (active < globalLimit) {
      const index = queue.findIndex(item => (activeByProject.get(item.projectId) || 0) < getProjectLimit(item.projectId) && (item.payload?.providerId !== 'local' || localActive < localLimit) && canStart({ payload: item.payload, job: jobs.find(job => job.id === item.id) }) !== false);
      if (index < 0) return;
      const item = queue.splice(index, 1)[0];
      const isLocal = item.payload?.providerId === 'local';
      active++;
      if (isLocal) localActive++;
      activeByProject.set(item.projectId, (activeByProject.get(item.projectId) || 0) + 1);
      const task = (async () => {
        const job = jobs.find(j => j.id === item.id);
        if (!job) return;
        job.status = 'submitting';
        job.startedAt = now();
        await persist();
        let current = job.plan.selected;
        let result;
        let keepSlot = false;
        let localController = null;
        try {
          if (current.providerId === 'local') {
            if (typeof runLocalVideo !== 'function') throw fail('Runtime local não está configurado.', 503);
            localController = new AbortController();
            controllers.set(job.id, localController);
            result = await runLocalVideo({ ...item.payload, videoId: job.videoId, modelId: current.model, runtime: current.runtime, orchestratorJobId: job.id, signal: localController.signal });
            job.status = 'succeeded';
            job.providerId = 'local';
            job.model = current.model;
            job.localRuntime = current.runtime;
            job.resultUrl = result.resultUrl || null;
            job.resultStorageUri = result.resultStorageUri || null;
            job.resultAssetId = result.assetId || result.asset?.id || null;
            job.nativeWorkflowId = result.workflowId || null;
            job.finalCost = 0;
            job.finishedAt = now();
            await notifyVideoCompleted(job, { resultUrl: job.resultUrl, resultStorageUri: job.resultStorageUri, providerId: 'local', model: job.model });
          } else {
            const chainToTry = [current, ...(Array.isArray(job.plan.fallbackChain) ? job.plan.fallbackChain : (job.plan.fallback ? [job.plan.fallback] : []))];
            let lastError = null;
            for (let idx = 0; idx < chainToTry.length; idx++) {
              const candidate = chainToTry[idx];
              try {
                result = await submitVideo({ ...item.payload, videoId: job.videoId, providerId: candidate.providerId, model: candidate.model, orchestratorJobId: job.id });
                current = candidate;
                recordProviderSuccess(candidate.providerId);
                job.plan = {
                  ...job.plan,
                  selected: candidate,
                  fallback: chainToTry[idx + 1] || null,
                  fallbackChain: chainToTry.slice(idx + 1),
                };
                lastError = null;
                break;
              } catch (attemptError) {
                lastError = attemptError;
                recordProviderFailure(candidate.providerId, attemptError);
                if (idx + 1 < chainToTry.length) {
                  job.fallbackFrom = candidate.providerId;
                  job.fallbackReason = String(attemptError.message || attemptError).slice(0, 500);
                  job.fallbackHistory = [...(job.fallbackHistory || []), { providerId: candidate.providerId, model: candidate.model, reason: job.fallbackReason, at: now() }];
                }
              }
            }
            if (lastError) throw lastError;
          }
          if (current.providerId !== 'local') {
            job.status = 'submitted';
            job.videoJobId = result.id;
            job.providerId = current.providerId;
            job.model = current.model;
            job.actualEstimatedCost = current.estimatedCost;
            job.cancelSupported = result.cancelSupported === true;
            job.finishedAt = now();
            keepSlot = true;
          }
        } catch (error) {
          job.status = localController?.signal.aborted || error.code === 'WORKFLOW_CANCELLED' ? 'cancelled' : 'failed';
          job.error = job.status === 'cancelled' ? null : String(error.message || error).slice(0, 1000);
          job.finalCost = 0;
          job.reservedCostReleased = true;
          job.finishedAt = now();
        } finally {
          controllers.delete(job.id);
          job.updatedAt = now();
          if (isLocal) localActive = Math.max(0, localActive - 1);
          if (!keepSlot) releaseSlot(job);
          await persist();
          pump();
        }
      })();
      pendingTasks.add(task);
      void task.finally(() => pendingTasks.delete(task));
    }
  };

  const refreshRemote = async () => {
    if (refreshing) return;
    refreshing = true;
    try {
      const providerJobs = new Map(getVideoJobs().map(j => [j.id, j]));
      let changed = false;
      for (const job of jobs) {
        if (job.status === 'succeeded' && job.plan?.selected?.providerId === 'local' && (job.sceneId || !job.resultAssetId) && (!job.lastFrameCapture || (job.lastFrameCapture.status === 'failed' && (!job.lastFrameCapture.retryAfter || Date.parse(job.lastFrameCapture.retryAfter) <= Date.now())))) {
          await notifyVideoCompleted(job, { resultUrl: job.resultUrl, resultStorageUri: job.resultStorageUri, providerId: 'local', model: job.model });
          changed = true;
          continue;
        }
        if (!job.videoJobId) continue;
        const remote = providerJobs.get(job.videoJobId);
        if (!remote) continue;
        if (job.status === 'succeeded' && remote.status === 'succeeded' && (!job.lastFrameCapture || (job.lastFrameCapture.status === 'failed' && (!job.lastFrameCapture.retryAfter || Date.parse(job.lastFrameCapture.retryAfter) <= Date.now())))) {
          job.resultUrl = job.resultAssetId ? job.resultUrl : (remote.resultUrl || job.resultUrl || null);
          job.resultStorageUri = remote.resultStorageUri || job.resultStorageUri || null;
          await notifyVideoCompleted(job, remote);
          changed = true;
          continue;
        }
        if (!['submitted', 'running', 'cancel_requested'].includes(job.status)) continue;
        const previousStatus = job.status;
        const next = remote.status === 'succeeded'
          ? 'succeeded'
          : remote.status === 'failed'
            ? 'failed'
            : remote.status === 'cancelled' || remote.status === 'cancelled_local'
              ? 'cancelled'
              : remote.status === 'cancel_requested'
                ? 'cancel_requested'
                : remote.status === 'running'
                  ? 'running'
                  : 'submitted';

        const nextFallback = job.plan?.fallbackChain?.[0] || (job.plan?.fallback && job.plan.fallback.providerId !== job.providerId ? job.plan.fallback : null);
        if (next === 'failed' && !job.cancelRequested && nextFallback && job.payload) {
          recordProviderFailure(job.providerId, { message: remote.error || 'Falha na geração remota.', upstreamStatus: 502 });
          if (['submitted', 'running', 'cancel_requested'].includes(job.status)) releaseSlot(job);
          job.fallbackFrom = job.providerId;
          job.fallbackReason = String(remote.error || 'Falha na geração remota.').slice(0, 500);
          job.fallbackHistory = [...(job.fallbackHistory || []), { providerId: job.providerId, model: job.model, reason: job.fallbackReason, at: now() }];
          const remaining = (job.plan?.fallbackChain || []).filter(item => item.providerId !== nextFallback.providerId);
          job.plan = { ...job.plan, selected: nextFallback, fallback: remaining[0] || null, fallbackChain: remaining };
          job.providerId = null;
          job.videoJobId = null;
          job.status = 'queued';
          job.error = null;
          job.providerError = null;
          job.updatedAt = now();
          queue.push({ id: job.id, projectId: job.projectId, payload: job.payload });
          changed = true;
          continue;
        }

        const captureRetryDue = next === 'succeeded' && job.lastFrameCapture?.status === 'failed' && (!job.lastFrameCapture.retryAfter || Date.parse(job.lastFrameCapture.retryAfter) <= Date.now());
        if (job.status !== next || job.providerProgress !== remote.progress || job.providerError !== (remote.error || null) || job.resultUrl !== (remote.resultUrl || null) || captureRetryDue) {
          const wasActive = ['submitted', 'running', 'cancel_requested'].includes(job.status);
          job.status = next;
          job.providerProgress = remote.progress;
          job.providerError = remote.error || null;
          job.remoteResultUrl = remote.resultUrl || job.remoteResultUrl || null;
          if (!job.resultAssetId) job.resultUrl = remote.resultUrl || job.resultUrl || null;
          job.resultStorageUri = remote.resultStorageUri || job.resultStorageUri || null;
          if (remote.providerUsage || remote.providerMetrics) job.providerUsage = remote.providerUsage || remote.providerMetrics;
          job.updatedAt = now();
          changed = true;
          if (next === 'succeeded' && previousStatus !== 'succeeded') {
            recordProviderSuccess(job.providerId);
            job.finalCost = Number.isFinite(job.actualEstimatedCost) ? job.actualEstimatedCost : (Number.isFinite(job.reservedCost) ? job.reservedCost : 0);
            job.finishedAt = now();
            await notifyVideoCompleted(job, remote);
          } else if (next === 'failed' || next === 'cancelled') {
            if (next === 'failed') recordProviderFailure(job.providerId, { message: remote.error || 'Falha na geração remota.', upstreamStatus: 502 });
            job.finalCost = 0;
            job.reservedCostReleased = true;
            job.finishedAt = now();
          }
          if (wasActive && terminal.has(next)) releaseSlot(job);
        }
      }
      if (changed) await persist();
    } finally {
      refreshing = false;
    }
  };

  const recover = async () => {
    try {
      const data = jobStore ? await jobStore.read('orchestrator') : JSON.parse(await fs.readFile(statePath, 'utf8'));
      if (data !== null && data !== undefined) {
        if (typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid orchestrator store format.');
        jobs = Array.isArray(data.jobs) ? data.jobs.filter(j => j && validId(j.id)) : [];
        budgets = data.budgets && typeof data.budgets === 'object' ? data.budgets : {};
        projectLimits = data.projectLimits && typeof data.projectLimits === 'object' ? data.projectLimits : {};
        idempotency = data.idempotency && typeof data.idempotency === 'object' ? data.idempotency : {};
      } else {
        jobs = [];
        budgets = {};
        projectLimits = {};
        idempotency = {};
      }
      queue = [];
      for (const job of jobs) {
        if (job.status === 'queued' && job.payload && validId(job.projectId)) {
          queue.push({ id: job.id, projectId: job.projectId, payload: job.payload });
        } else if (job.status === 'queued' || job.status === 'submitting') {
          const interruptedStatus = job.status;
          job.status = 'interrupted';
          job.finalCost = 0;
          job.reservedCostReleased = true;
          job.error = interruptedStatus === 'submitting'
            ? 'A submissão foi interrompida em estado incerto. Verifique o provedor antes de reenviar para evitar duplicidade.'
            : 'O job aguardava execução, mas o payload não pôde ser recuperado.';
          job.updatedAt = now();
        }
      }
    } catch (e) {
      if (e.code !== 'ENOENT') throw new Error('Arquivo do orquestrador ilegível; não foi sobrescrito.');
    }
    active = 0;
    activeByProject.clear();
    for (const j of jobs) {
      if (['submitted', 'running', 'submitting', 'cancel_requested', 'cancelling'].includes(j.status)) {
        active++;
        activeByProject.set(j.projectId, (activeByProject.get(j.projectId) || 0) + 1);
      }
    }
    await persist();
    await refreshRemote();
    pump();
    timer = setInterval(() => { void refreshRemote().then(pump); }, 5000);
    timer.unref?.();
  };

  const enqueue = async (input, options = {}) => {
    const idempotencyKey = typeof options.idempotencyKey === 'string' ? options.idempotencyKey.trim() : '';
    const clientId = typeof options.clientId === 'string' ? options.clientId : '';
    let idempotencyRecordKey = '';
    if (idempotencyKey) {
      if (!clientId || idempotencyKey.length > 128 || !/^[\x21-\x7E]+$/.test(idempotencyKey)) throw fail('Idempotency-Key inválida ou sem cliente associado.');
      idempotencyRecordKey = createHash('sha256').update(clientId + '\0' + idempotencyKey).digest('hex');
      const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
      const previous = idempotency[idempotencyRecordKey];
      if (previous) {
        if (previous.fingerprint !== fingerprint) throw fail('A mesma Idempotency-Key foi usada com um payload diferente.', 409);
        const previousJobs = previous.jobIds.map(id => jobs.find(job => job.id === id)).filter(Boolean).map(safeJob);
        if (previousJobs.length) return { jobs: previousJobs, queuePosition: 0, plan: previous.plan, idempotentReplay: true };
      }
    }
    if (!validId(input.projectId) || !validId(input.videoId)) throw fail('projectId e videoId são obrigatórios.');
    const count = Math.max(1, Math.min(3, Number(input.variantsCount || 1)));
    if (!Number.isInteger(count)) throw fail('variantsCount deve ser inteiro entre 1 e 3.');
    if (Array.isArray(input.variantVideoIds) && (input.variantVideoIds.length !== count || input.variantVideoIds.some(id => !validId(id)))) throw fail('Cada variante precisa de um videoId válido e exclusivo.');
    if (queue.length + count > Number(process.env.MULTIAI_VIDEO_MAX_QUEUE || 100)) throw fail('A fila global atingiu o limite de itens. Aguarde a conclusão de jobs antes de adicionar mais cenas.', 429);

    if (input.maxProjectConcurrent !== undefined && input.maxProjectConcurrent !== null) {
      const requestedLimit = Number(input.maxProjectConcurrent);
      if (!Number.isFinite(requestedLimit) || requestedLimit < 1) throw fail('Limite de concorrência do projeto inválido.');
      projectLimits[input.projectId] = Math.max(1, Math.min(globalLimit, Math.floor(requestedLimit)));
    }

    const selectedPlan = plan(input);
    const unit = selectedPlan.estimatedCost;
    if (input.providerId === 'local' && input.budgetLimit !== undefined && input.budgetLimit !== null) throw fail('Limite de gastos online não se aplica à geração local.');
    if (unit === null && input.budgetLimit !== undefined && input.budgetLimit !== null) throw fail('Configure preços em MULTIAI_VIDEO_PRICING_JSON antes de aplicar limite de gastos.');
    if (input.budgetLimit !== undefined && input.budgetLimit !== null) {
      const requested = Number(input.budgetLimit);
      if (!Number.isFinite(requested) || requested < 0) throw fail('Limite de gastos inválido.');
      budgets[input.projectId] = requested;
    }
    const limit = Number.isFinite(budgets[input.projectId]) ? budgets[input.projectId] : null;
    const maxFallbackCost = (selectedPlan.fallbackChain || []).reduce((max, item) => Math.max(max, item.estimatedCost ?? 0), selectedPlan.fallback?.estimatedCost ?? 0);
    const reserveUnit = Math.max(unit ?? 0, maxFallbackCost);
    const reserved = reserveUnit * count;
    if (limit !== null && projectSpend(input.projectId) + reserved > limit) {
      throw fail('Limite de gastos do projeto excedido. Estimativa: ' + reserved + '; comprometido: ' + projectSpend(input.projectId) + '; limite: ' + limit + '.', 409);
    }

    const created = [];
    for (let n = 0; n < count; n++) {
      const id = randomUUID();
      const planForVariant = plan(input);
      const variantVideoId = Array.isArray(input.variantVideoIds) && validId(input.variantVideoIds[n]) ? input.variantVideoIds[n] : input.videoId;
      const job = {
        id,
        projectId: input.projectId,
        videoId: variantVideoId,
        sceneId: input.sceneId || null,
        workflowId: input.workflowId || null,
        variant: n + 1,
        variantsCount: count,
        status: 'queued',
        plan: planForVariant,
        reservedCost: unit === null && selectedPlan.fallback?.estimatedCost == null ? null : reserveUnit,
        createdAt: now(),
        updatedAt: now(),
      };
      job.payload = { ...input, videoId: variantVideoId, variantVideoIds: undefined, variantsCount: undefined };
      jobs.unshift(job);
      queue.push({ id, projectId: input.projectId, payload: job.payload });
      created.push(safeJob(job));
    }
    if (idempotencyRecordKey) {
      idempotency[idempotencyRecordKey] = { fingerprint: createHash('sha256').update(JSON.stringify(input)).digest('hex'), jobIds: created.map(job => job.id), plan: selectedPlan, createdAt: now() };
      const entries = Object.entries(idempotency).sort((a, b) => String(b[1]?.createdAt || '').localeCompare(String(a[1]?.createdAt || '')));
      idempotency = Object.fromEntries(entries.slice(0, 5000));
    }
    await persist();
    pump();
    return { jobs: created, queuePosition: queue.length, plan: selectedPlan };
  };

  const cancel = async id => {
    const job = jobs.find(item => item.id === id);
    if (!job) throw fail('Job não encontrado.', 404);
    if (terminal.has(job.status)) return safeJob(job);
    if (job.status === 'queued') {
      queue = queue.filter(item => item.id !== id);
      job.status = 'cancelled';
      job.cancelledAt = now();
      job.updatedAt = job.cancelledAt;
      job.error = null;
      job.finalCost = 0;
      job.reservedCostReleased = true;
      await persist();
      pump();
      return safeJob(job);
    }
    const controller = controllers.get(id);
    if (controller && job.plan?.selected?.providerId === 'local') {
      controller.abort();
      job.status = 'cancelling';
      job.updatedAt = now();
      const response = safeJob(job);
      await persist();
      return response;
    }
    if (job.videoJobId && typeof cancelVideo === 'function') {
      job.cancelRequested = true;
      const cancelled = await cancelVideo(job.videoJobId);
      job.cancellationNote = cancelled.cancellationNote || null;
      job.cancelSupported = cancelled.cancelSupported === true;
      if (cancelled.status === 'cancelled' || cancelled.status === 'cancelled_local') {
        const wasActive = ['submitted', 'running', 'cancel_requested'].includes(job.status);
        job.status = 'cancelled';
        job.cancelledAt = now();
        job.finalCost = 0;
        job.reservedCostReleased = true;
        if (wasActive) releaseSlot(job);
      } else {
        job.status = 'cancel_requested';
      }
      job.updatedAt = now();
      await persist();
      pump();
      return safeJob(job);
    }
    throw fail('O provedor remoto já recebeu o job; o cancelamento remoto não é garantido por este orquestrador.', 409);
  };

  const retry = async id => {
    const job = jobs.find(j => j.id === id);
    if (!job) throw fail('Job não encontrado.', 404);
    if (!['failed', 'interrupted'].includes(job.status)) throw fail('Somente jobs com falha ou interrompidos podem ser reexecutados.');
    const original = job.payload || null;
    if (!original) throw fail('Payload original não foi mantido após reinicialização. Reenvie a cena pelo storyboard.');
    return enqueue({ ...original, variantsCount: 1 });
  };

  const handle = async (req, res, url, io) => {
    const base = '/api/video-orchestrator';
    if (url.pathname === base + '/health' && req.method === 'GET') {
      return io.send(res, 200, {
        providers: ONLINE_PROVIDER_IDS.map(id => ({ ...getHealthState(id), configured: isConfigured(id) })),
        limits: { globalLimit, defaultProjectLimit: projectLimit, localLimit },
      });
    }
    if (url.pathname === base + '/plan' && req.method === 'POST') {
      const input = await io.readJson(req);
      return io.send(res, 200, { plan: plan(input) });
    }
    if (url.pathname === base + '/budget' && req.method === 'POST') {
      const input = await io.readJson(req);
      if (!validId(input.projectId)) throw fail('projectId inválido.');
      if (input.maxProjectConcurrent !== undefined) {
        if (input.maxProjectConcurrent === null) delete projectLimits[input.projectId];
        else {
          const requested = Number(input.maxProjectConcurrent);
          if (!Number.isFinite(requested) || requested < 1) throw fail('Limite de concorrência inválido.');
          projectLimits[input.projectId] = Math.max(1, Math.min(globalLimit, Math.floor(requested)));
        }
      }
      if (input.budgetLimit === null) {
        delete budgets[input.projectId];
        await persist();
        return io.send(res, 200, { projectId: input.projectId, budgetLimit: null, maxProjectConcurrent: getProjectLimit(input.projectId) });
      }
      if (input.budgetLimit !== undefined) {
        const value = Number(input.budgetLimit);
        if (!Number.isFinite(value) || value < 0) throw fail('Limite de gastos inválido.');
        budgets[input.projectId] = value;
      }
      await persist();
      return io.send(res, 200, { projectId: input.projectId, budgetLimit: budgets[input.projectId] ?? null, maxProjectConcurrent: getProjectLimit(input.projectId) });
    }
    if (url.pathname === base + '/jobs' && req.method === 'POST') {
      const input = await io.readJson(req, 12 * 1024 * 1024);
      try { const result = await enqueue(input); return io.send(res, 202, result); }
      catch (e) { return io.send(res, e.status || 400, { error: e.message || 'Falha ao enfileirar cena.' }); }
    }
    if (url.pathname === base + '/jobs' && req.method === 'GET') {
      await refreshRemote();
      pump();
      const projectId = url.searchParams.get('projectId');
      return io.send(res, 200, {
        jobs: jobs.filter(j => !projectId || j.projectId === projectId).map(safeJob),
        queued: queue.length,
        active,
        localActive,
        localLimit,
        globalLimit,
        projectLimit: projectId ? getProjectLimit(projectId) : projectLimit,
        budgetLimit: budgets[projectId] ?? null,
        committedEstimate: projectId ? projectSpend(projectId) : null,
      });
    }
    const match = url.pathname.match(/^\/api\/video-orchestrator\/jobs\/([a-f0-9-]{36})\/(retry|cancel)$/);
    if (match && req.method === 'POST') {
      try {
        if (match[2] === 'cancel') return io.send(res, 200, { job: await cancel(match[1]) });
        return io.send(res, 202, { result: await retry(match[1]) });
      } catch (e) {
        return io.send(res, e.status || 400, { error: e.message });
      }
    }
    return false;
  };

  return {
    recover,
    handle,
    list: () => jobs.map(safeJob),
    estimate: input => plan(input),
    enqueue,
    cancel,
    retry,
    refreshRemote,
    getHealth: () => ONLINE_PROVIDER_IDS.map(id => ({ ...getHealthState(id), configured: isConfigured(id) })),
    setProviderHealth,
    getProjectSpend: projectSpend,
    close: async () => {
      if (closing) {
        while (pendingTasks.size) await Promise.allSettled([...pendingTasks]);
        await chain.catch(() => {});
        return;
      }
      closing = true;
      clearInterval(timer);
      queue = [];
      for (const controller of controllers.values()) controller.abort();
      while (pendingTasks.size) await Promise.allSettled([...pendingTasks]);
      await chain.catch(() => {});
    },
  };
}

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { submitAggregatorJob, pollAggregatorJob, cancelAggregatorJob } from './aggregator-adapters.mjs';
import { validateVideoGenerationRequest } from './video-capabilities.mjs';
import { validateReferenceVideoUrl, validateTransitionFrames } from './reference-validation.mjs';

const SUPPORTED_PROVIDERS = ['kling', 'veo', 'runway', 'openai', 'byteplus', 'minimax', 'replicate', 'fal'];
const REMOTE_CANCEL_PROVIDERS = ['veo', 'runway', 'openai', 'byteplus', 'replicate', 'fal'];
const terminal = new Set(['succeeded', 'failed', 'cancelled', 'cancelled_local']);
const now = () => new Date().toISOString();
const cleanJob = job => {
  const { sourceImage, referenceImages, ...safe } = job;
  return safe;
};
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const imageData = value => {
  if (typeof value !== 'string' || !value.startsWith('data:image/')) throw fail('Imagem inválida. Envie uma imagem em formato data URL.');
  const match = value.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) throw fail('Formato de imagem não suportado. Use PNG, JPEG ou WebP.');
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > 8 * 1024 * 1024) throw fail('A imagem deve ter entre 1 byte e 8 MiB.');
  return { mimeType: match[1], base64: bytes.toString('base64') };
};
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);

const defaultModelForProvider = providerId => ({
  veo: 'veo-3.1-generate-001',
  runway: 'Gen-4 Turbo',
  kling: 'kling-3.0',
  openai: 'sora-2',
  byteplus: 'seedance-1-0-pro',
  minimax: 'MiniMax-Hailuo-2.3',
}[providerId] || '');

const openAiSizeFor = (aspectRatio, resolution) => {
  if (resolution === '1080p') {
    if (aspectRatio === '9:16') return '1024x1792';
    if (aspectRatio === '1:1') return '1080x1080';
    return '1792x1024';
  }
  if (aspectRatio === '9:16') return '720x1280';
  if (aspectRatio === '1:1') return '720x720';
  return '1280x720';
};

const miniMaxResolutionFor = resolution => {
  const res = String(resolution || '720p').toLowerCase();
  if (res === '1080p') return '1080P';
  if (res === '512p') return '512P';
  return '768P';
};

export function createVideoJobService({ jobsPath, jobStore, callProvider, pollIntervalMs = 15000 }) {
  let jobs = [];
  let writeChain = Promise.resolve();
  let timer;
  const persist = () => {
    writeChain = writeChain.then(async () => {
      const snapshot = { version: 1, jobs };
      if (jobStore) await jobStore.write('providers', snapshot);
      else {
        await fs.mkdir(path.dirname(jobsPath), { recursive: true, mode: 0o700 });
        const temp = jobsPath + '.' + process.pid + '.tmp';
        await fs.writeFile(temp, JSON.stringify(snapshot), { mode: 0o600 });
        await fs.rename(temp, jobsPath);
        await fs.chmod(jobsPath, 0o600).catch(() => {});
      }
    });
    return writeChain;
  };
  const update = async (id, patch) => {
    const index = jobs.findIndex(j => j.id === id);
    if (index < 0) throw fail('Job não encontrado.', 404);
    jobs[index] = { ...jobs[index], ...patch, updatedAt: now() };
    await persist();
    return cleanJob(jobs[index]);
  };

  const remoteStatus = async job => {
    if (job.providerId === 'replicate' || job.providerId === 'fal') return pollAggregatorJob(job, callProvider);
    if (job.providerId === 'runway') {
      const result = await callProvider('runway', '/v1/tasks/' + encodeURIComponent(job.providerTaskId), 'GET');
      if (!result.ok) throw fail('Runway retornou HTTP ' + result.status + '.', 502);
      const task = result.body || {};
      const status = ({ PENDING: 'queued', THROTTLED: 'queued', RUNNING: 'running', SUCCEEDED: 'succeeded', FAILED: 'failed', CANCELED: 'cancelled', CANCELLED: 'cancelled' })[String(task.status || '').toUpperCase()] || 'running';
      const output = Array.isArray(task.output) ? task.output.find(value => typeof value === 'string' && /^https:\/\//.test(value)) : null;
      return { status, progress: status === 'succeeded' ? 100 : job.progress || 0, resultUrl: output || null, error: status === 'failed' ? (task.failure || task.error || 'Runway informou falha na geração.') : null, providerResponse: task, nextPollAt: new Date(Date.now() + 5000).toISOString() };
    }
    if (job.providerId === 'kling') {
      const result = await callProvider('kling', '/tasks?task_ids=' + encodeURIComponent(job.providerTaskId), 'GET');
      if (!result.ok) throw fail('Kling retornou HTTP ' + result.status + '.', 502);
      const item = result.body?.data?.[0];
      if (!item) return { status: 'running' };
      const status = ({ submitted: 'queued', processing: 'running', succeeded: 'succeeded', failed: 'failed' })[item.status] || 'running';
      const video = (item.outputs || []).find(x => x.type === 'video');
      return { status, progress: status === 'succeeded' ? 100 : job.progress || 0, resultUrl: video?.url || null, error: status === 'failed' ? (item.message || 'Kling informou falha na geração.') : null, providerMessage: item.message || '', nextPollAt: new Date(Date.now() + 60000).toISOString() };
    }
    if (job.providerId === 'openai') {
      const result = await callProvider('openai', '/v1/videos/' + encodeURIComponent(job.providerTaskId), 'GET');
      if (!result.ok) throw fail('OpenAI Sora retornou HTTP ' + result.status + '.', 502);
      const video = result.body || {};
      const status = ({ queued: 'queued', in_progress: 'running', completed: 'succeeded', failed: 'failed', cancelled: 'cancelled', canceled: 'cancelled' })[String(video.status || '').toLowerCase()] || 'running';
      const directUrl = typeof video.url === 'string' && /^https:\/\//i.test(video.url)
        ? video.url
        : (typeof video.download_url === 'string' && /^https:\/\//i.test(video.download_url) ? video.download_url : null);
      const contentEndpoint = '/v1/videos/' + encodeURIComponent(job.providerTaskId) + '/content';
      return {
        status,
        progress: status === 'succeeded' ? 100 : Number.isFinite(video.progress) ? Number(video.progress) : (job.progress || 0),
        resultUrl: status === 'succeeded' ? (directUrl || contentEndpoint) : null,
        resultDownloadEndpoint: status === 'succeeded' && !directUrl ? contentEndpoint : null,
        error: status === 'failed' ? (video.error?.message || video.failure_reason || 'OpenAI Sora informou falha na geração.') : null,
        providerResponse: video,
        providerUsage: video.usage || null,
        nextPollAt: new Date(Date.now() + 8000).toISOString(),
      };
    }
    if (job.providerId === 'byteplus') {
      const result = await callProvider('byteplus', '/api/v3/contents/generations/tasks/' + encodeURIComponent(job.providerTaskId), 'GET');
      if (!result.ok) throw fail('BytePlus Seedance retornou HTTP ' + result.status + '.', 502);
      const task = result.body || {};
      const rawStatus = String(task.status || '').toLowerCase();
      const status = ({ queued: 'queued', pending: 'queued', running: 'running', processing: 'running', succeeded: 'succeeded', failed: 'failed', cancelled: 'cancelled', canceled: 'cancelled' })[rawStatus] || 'running';
      const videoUrl = task.content?.video_url || task.output?.video_url || task.video_url || null;
      return {
        status: status === 'succeeded' && !videoUrl ? 'failed' : status,
        progress: status === 'succeeded' && videoUrl ? 100 : (job.progress || 0),
        resultUrl: status === 'succeeded' ? videoUrl : null,
        error: status === 'failed' ? (task.error?.message || task.message || 'BytePlus Seedance informou falha na geração.') : (status === 'succeeded' && !videoUrl ? 'BytePlus concluiu sem retornar video_url.' : null),
        providerResponse: task,
        providerUsage: task.usage || null,
        nextPollAt: new Date(Date.now() + 8000).toISOString(),
      };
    }
    if (job.providerId === 'minimax') {
      const result = await callProvider('minimax', '/v1/query/video_generation?task_id=' + encodeURIComponent(job.providerTaskId), 'GET');
      if (!result.ok) throw fail('MiniMax Hailuo retornou HTTP ' + result.status + '.', 502);
      const task = result.body || {};
      if (task.base_resp && Number(task.base_resp.status_code) !== 0) {
        throw fail('MiniMax Hailuo retornou erro: ' + (task.base_resp.status_msg || task.base_resp.status_code), 502);
      }
      const rawStatus = String(task.status || '').toLowerCase();
      const status = ({ queueing: 'queued', preparing: 'queued', processing: 'running', success: 'succeeded', fail: 'failed', failed: 'failed' })[rawStatus] || 'running';
      if (status !== 'succeeded') {
        return {
          status,
          progress: job.progress || 0,
          resultUrl: null,
          error: status === 'failed' ? (task.base_resp?.status_msg || task.error || 'MiniMax Hailuo informou falha na geração.') : null,
          providerResponse: task,
          nextPollAt: new Date(Date.now() + 8000).toISOString(),
        };
      }
      let videoUrl = typeof task.video_url === 'string' && /^https:\/\//i.test(task.video_url) ? task.video_url : null;
      if (!videoUrl && task.file_id) {
        const fileResult = await callProvider('minimax', '/v1/files/retrieve?file_id=' + encodeURIComponent(String(task.file_id)), 'GET');
        if (!fileResult.ok) throw fail('MiniMax concluiu a geração, mas não foi possível recuperar a URL do arquivo (HTTP ' + fileResult.status + ').', 502);
        videoUrl = fileResult.body?.file?.download_url || fileResult.body?.download_url || null;
      }
      return {
        status: videoUrl ? 'succeeded' : 'failed',
        progress: videoUrl ? 100 : (job.progress || 0),
        resultUrl: videoUrl,
        error: videoUrl ? null : 'MiniMax concluiu sem retornar download_url.',
        providerResponse: task,
        nextPollAt: new Date(Date.now() + 8000).toISOString(),
      };
    }
    const result = await callProvider('veo', job.modelEndpoint, 'POST', { operationName: job.operationName });
    if (!result.ok) throw fail('Veo retornou HTTP ' + result.status + '.', 502);
    const operation = result.body || {};
    if (!operation.done) return { status: 'running', nextPollAt: new Date(Date.now() + 15000).toISOString() };
    if (operation.error) return { status: operation.error.code === 1 || operation.error.status === 'CANCELLED' ? 'cancelled' : 'failed', error: operation.error.message || 'A operação Veo falhou.' };
    const videos = operation.response?.videos || operation.response?.generatedVideos || [];
    const output = videos[0]?.gcsUri || videos[0]?.video?.uri || videos[0]?.uri || null;
    return { status: 'succeeded', progress: 100, resultUrl: output, resultStorageUri: output, providerResponse: operation.response || null };
  };

  const pollOne = async job => {
    if (terminal.has(job.status) || (job.cancelRequested && job.status !== 'cancel_requested')) return cleanJob(job);
    try {
      const state = await remoteStatus(job);
      if (job.cancelRequested && !terminal.has(state.status)) state.status = 'cancel_requested';
      return await update(job.id, { ...state, lastPolledAt: now(), pollError: null });
    } catch (error) {
      return update(job.id, { lastPolledAt: now(), pollError: error.message || 'Falha ao consultar provedor.', pollAttempts: (job.pollAttempts || 0) + 1 });
    }
  };
  const pollAll = async () => {
    for (const job of [...jobs]) if (!terminal.has(job.status) && (!job.cancelRequested || job.status === 'cancel_requested') && (job.providerTaskId || job.operationName) && (!job.nextPollAt || Date.parse(job.nextPollAt) <= Date.now())) await pollOne(job);
  };
  const recover = async () => {
    try {
      const stored = jobStore ? await jobStore.read('providers') : JSON.parse(await fs.readFile(jobsPath, 'utf8'));
      if (stored !== null && stored !== undefined) {
        if (typeof stored !== 'object' || Array.isArray(stored)) throw new Error('Invalid jobs store format.');
        jobs = Array.isArray(stored.jobs) ? stored.jobs.filter(j => j && validId(j.id)) : [];
        jobs = jobs.map(j => ({ ...j, status: terminal.has(j.status) ? j.status : (j.status === 'submitting' ? 'submission_unknown' : j.status), recoveredAt: now() }));
      } else {
        jobs = [];
      }
      await persist();
    } catch (error) { if (error.code !== 'ENOENT') throw new Error('Arquivo de jobs ilegível; não foi sobrescrito.'); }
    timer = setInterval(() => { void pollAll(); }, pollIntervalMs);
    timer.unref?.();
    await pollAll();
  };

  const submit = async input => {
    const providerId = input.providerId;
    if (!SUPPORTED_PROVIDERS.includes(providerId)) throw fail('Este provedor ainda não possui adaptador de geração direta.');
    if (!validId(input.projectId) || !validId(input.videoId)) throw fail('projectId e videoId são obrigatórios e devem ser identificadores válidos.');
    const prompt = String(input.prompt || '').trim();
    if (!prompt || prompt.length > 2500) throw fail('Informe um prompt de 1 a 2500 caracteres.');
    const mode = ['image-to-video', 'video-to-video'].includes(input.mode) ? input.mode : 'text-to-video';
    if (providerId === 'runway' && mode === 'image-to-video' && !Array.isArray(input.referenceImages) && !input.sourceImage) throw fail('Runway image-to-video exige uma imagem de referência.');
    const supplied = Array.isArray(input.referenceImages) ? input.referenceImages : [];
    const hasSuppliedFirstFrame = supplied.some(item => item?.role === 'first_frame');
    const sourceFrame = (mode === 'image-to-video' || input.transitionMode === true) && input.sourceImage && !hasSuppliedFirstFrame
      ? [{ ...imageData(input.sourceImage), role: 'first_frame', id: 'source_frame' }]
      : [];
    const images = [
      ...sourceFrame,
      ...supplied.map((item, i) => ({
        ...imageData(item.dataUrl || item),
        role: item.role || (i === 0 && (mode === 'image-to-video' || input.transitionMode === true) ? 'first_frame' : 'refer_image'),
        id: item.id || 'image_' + (i + 1)
      }))
    ];
    const requestedModel = String(input.model || defaultModelForProvider(providerId));
    const referenceVideoUrl = typeof input.referenceVideoUrl === 'string' ? input.referenceVideoUrl.trim() : '';
    if (referenceVideoUrl) {
      const videoRefCheck = validateReferenceVideoUrl(referenceVideoUrl, { providerId, model: requestedModel });
      if (!videoRefCheck.valid) throw fail(videoRefCheck.error);
      if (!videoRefCheck.supported) throw fail(videoRefCheck.warning || 'Este provedor/modelo não aceita vídeo de referência.');
    }
    if (mode === 'image-to-video' && !images.length && !(['replicate', 'fal'].includes(providerId) && input.modelInput && typeof input.modelInput === 'object' && !Array.isArray(input.modelInput) && Object.keys(input.modelInput).some(key => /image|frame|video/i.test(key)))) {
      throw fail('Imagem-para-vídeo exige ao menos uma imagem de referência ou um campo de imagem em modelInput.');
    }
    if (mode === 'video-to-video' && !referenceVideoUrl && !(['replicate', 'fal'].includes(providerId) && input.modelInput && typeof input.modelInput === 'object' && Object.keys(input.modelInput).some(key => /video/i.test(key)))) {
      throw fail('Video-to-video exige uma URL HTTPS de vídeo de referência.');
    }
    if (images.length > 10) throw fail('O limite deste adaptador é de 10 imagens.');
    if ((providerId === 'runway' || providerId === 'openai') && images.length > 1) throw fail((providerId === 'runway' ? 'Runway' : 'OpenAI Sora') + ' aceita somente uma imagem inicial neste adaptador.');
    if (images.reduce((n, x) => n + Buffer.byteLength(x.base64, 'base64'), 0) > 8 * 1024 * 1024) throw fail('O conjunto de imagens excede 8 MiB; reduza o tamanho ou a quantidade.');
    const transitionMode = input.transitionMode === true;
    const requestedDuration = Number(input.durationSeconds || (providerId === 'veo' ? 8 : providerId === 'minimax' ? 6 : providerId === 'openai' ? 4 : 5));
    const requestedResolution = String(input.resolution || (requestedModel === 'kling-4.5-preview' ? '1080p' : '720p')).toLowerCase();
    const defaultAudioMode = requestedModel === 'kling-4.5-preview' || providerId === 'openai' ? 'with-audio' : 'no-audio';
    const capabilityValidation = validateVideoGenerationRequest({
      ...input,
      providerId,
      model: requestedModel,
      durationSeconds: requestedDuration,
      resolution: requestedResolution,
      mode: transitionMode ? 'start-end-transition' : mode,
      audioMode: input.audioMode || defaultAudioMode
    }, { requireAdapter: true });
    if (!capabilityValidation.valid) throw fail(capabilityValidation.errors.join(' '));
    if (transitionMode) {
      const starts = images.filter(x => x.role === 'first_frame');
      const ends = images.filter(x => x.role === 'last_frame');
      if (['kling', 'veo', 'byteplus', 'minimax'].includes(providerId)) {
        if (starts.length !== 1 || ends.length !== 1 || images.length !== 2) {
          throw fail('A transição exige exatamente um quadro inicial (first_frame) e um quadro final (last_frame).');
        }
      }
      const transitionCheck = validateTransitionFrames({
        referenceImages: images.map(img => ({ role: img.role, dataUrl: 'data:' + img.mimeType + ';base64,' + img.base64 })),
        providerId,
        model: requestedModel,
      });
      if (!transitionCheck.valid && !['replicate', 'fal'].includes(providerId)) {
        throw fail(transitionCheck.errors.join(' '));
      }
      if (providerId === 'kling' && !['kling-4.0', 'kling-4.5-preview', 'kling-o1'].includes(requestedModel)) {
        throw fail('A transição entre dois quadros exige Kling 4.0, Kling 4.5 Preview ou Kling O1.');
      }
      if (providerId === 'minimax' && requestedModel === 'MiniMax-Hailuo-2.3-Fast') {
        throw fail('MiniMax Hailuo 2.3 Fast não aceita quadro final; use MiniMax-Hailuo-2.3 ou MiniMax-Hailuo-02.');
      }
      if (['runway', 'openai'].includes(providerId)) {
        throw fail('A transição Start Frame → End Frame não está disponível neste adaptador.');
      }
    }
    const image = images.find(x => x.role === 'first_frame') || images[0] || null;
    if (providerId === 'kling' && images.some(x => !['image/png', 'image/jpeg'].includes(x.mimeType))) {
      throw fail('A Kling aceita somente PNG ou JPEG como quadro/referência.');
    }

    const id = randomUUID();
    const aspectRatio = ['16:9', '9:16', '1:1'].includes(input.aspectRatio) ? input.aspectRatio : '16:9';
    const job = {
      id,
      projectId: input.projectId,
      videoId: input.videoId,
      referenceImageCount: images.length,
      referenceRoles: images.map(x => x.role),
      referenceVideoUrl: referenceVideoUrl || null,
      transitionMode,
      sceneId: validId(input.sceneId) ? input.sceneId : null,
      providerId,
      mode: transitionMode ? 'start-end-transition' : mode,
      prompt,
      model: requestedModel,
      durationSeconds: requestedDuration,
      resolution: requestedResolution,
      aspectRatio,
      outputGcsUri: providerId === 'veo' ? String(input.outputGcsUri || '') : null,
      status: 'submitting',
      progress: 0,
      createdAt: now(),
      updatedAt: now(),
      pollAttempts: 0,
      cancelSupported: REMOTE_CANCEL_PROVIDERS.includes(providerId),
    };
    jobs.unshift(job);
    await persist();

    try {
      let endpoint, payload;
      if (providerId === 'replicate' || providerId === 'fal') {
        const aggregator = await submitAggregatorJob({
          providerId,
          model: job.model,
          prompt,
          mode,
          transitionMode,
          modelInput: input.modelInput,
          images: images.map(img => ({ ...img, dataUrl: 'data:' + img.mimeType + ';base64,' + img.base64 })),
          referenceVideoUrl,
          callProvider,
        });
        return await update(id, {
          ...aggregator,
          providerTaskId: aggregator.providerTaskId,
          status: aggregator.status || 'queued',
          cancelSupported: aggregator.cancelSupported !== false && Boolean(aggregator.providerCancelEndpoint),
        });
      }

      if (providerId === 'runway') {
        const modelMap = { 'Gen-4 Turbo': 'gen4_turbo', 'Gen-4.5': 'gen4.5', gen4_turbo: 'gen4_turbo', 'gen4.5': 'gen4.5' };
        const model = modelMap[job.model];
        if (!model) throw fail('Modelo Runway não reconhecido. Selecione Gen-4 Turbo ou Gen-4.5.');
        if (prompt.length > 1000) throw fail('Runway aceita prompts de até 1.000 caracteres neste endpoint.');
        if (model === 'gen4_turbo' && mode !== 'image-to-video') throw fail('Runway Gen-4 Turbo exige imagem inicial; para texto-para-vídeo selecione Gen-4.5.');
        const duration = requestedDuration;
        if (!Number.isInteger(duration) || duration < 2 || duration > 10) throw fail('Runway aceita duração de 2 a 10 segundos neste endpoint.');
        const ratioMap = mode === 'image-to-video' ? { '16:9': '1280:720', '9:16': '720:1280', '1:1': '960:960' } : { '16:9': '1280:720', '9:16': '720:1280' };
        const ratio = ratioMap[input.aspectRatio || '16:9'];
        if (!ratio) throw fail('Runway text-to-video aceita somente as proporções 16:9 e 9:16.');
        const promptImage = mode === 'image-to-video' && image ? 'data:' + image.mimeType + ';base64,' + image.base64 : null;
        if (mode === 'image-to-video' && !promptImage) throw fail('Runway image-to-video exige uma imagem inicial.');
        if (promptImage && Buffer.byteLength(promptImage, 'utf8') > 5 * 1024 * 1024) throw fail('Runway aceita imagens de referência de até 5 MiB neste adaptador.');
        endpoint = mode === 'image-to-video' ? '/v1/image_to_video' : '/v1/text_to_video';
        payload = { model, promptText: prompt, ratio, duration };
        if (promptImage) payload.promptImage = promptImage;
      } else if (providerId === 'openai') {
        const size = openAiSizeFor(aspectRatio, requestedResolution);
        endpoint = '/v1/videos';
        payload = {
          model: requestedModel,
          prompt,
          seconds: String(requestedDuration),
          size,
        };
        if (mode === 'image-to-video' && image) {
          payload.input_reference = 'data:' + image.mimeType + ';base64,' + image.base64;
        }
      } else if (providerId === 'byteplus') {
        endpoint = '/api/v3/contents/generations/tasks';
        const content = [{ type: 'text', text: prompt }];
        for (const img of images) {
          content.push({
            type: 'image_url',
            image_url: { url: 'data:' + img.mimeType + ';base64,' + img.base64 },
            role: img.role === 'last_frame' ? 'last_frame' : img.role === 'first_frame' ? 'first_frame' : 'reference_image',
          });
        }
        if (referenceVideoUrl) {
          content.push({
            type: 'video_url',
            video_url: { url: referenceVideoUrl },
            role: 'reference_video',
          });
        }
        payload = {
          model: requestedModel,
          content,
          ratio: aspectRatio,
          resolution: requestedResolution,
          duration: requestedDuration,
          ...(requestedModel === 'seedance-1-5-pro' ? { generate_audio: input.audioMode === 'with-audio' } : {}),
        };
      } else if (providerId === 'minimax') {
        endpoint = '/v1/video_generation';
        const startFrame = images.find(x => x.role === 'first_frame') || image;
        const endFrame = images.find(x => x.role === 'last_frame') || null;
        payload = {
          model: requestedModel,
          prompt,
          duration: requestedDuration,
          resolution: miniMaxResolutionFor(requestedResolution),
        };
        if (startFrame) payload.first_frame_image = 'data:' + startFrame.mimeType + ';base64,' + startFrame.base64;
        if (transitionMode && endFrame) payload.last_frame_image = 'data:' + endFrame.mimeType + ';base64,' + endFrame.base64;
      } else if (providerId === 'kling') {
        const model = job.model;
        if (!/^kling-(?:4\.5-preview|4\.0|4\.0-flash|3\.0|2\.6|2\.5-turbo|o1)$/.test(model)) throw fail('Modelo Kling não permitido nesta integração.');
        const duration = requestedDuration;
        const maxDuration = model === 'kling-4.5-preview' ? 45 : model === 'kling-4.0' ? 30 : model === 'kling-4.0-flash' ? 20 : model === 'kling-o1' ? 10 : 15;
        if (!Number.isInteger(duration) || duration < 3 || duration > maxDuration) throw fail('Duração incompatível com o modelo Kling selecionado (3 a ' + maxDuration + ' segundos).');
        const resolution = model === 'kling-4.5-preview' && ['480p', '1080p'].includes(requestedResolution)
          ? requestedResolution
          : requestedResolution === '4k' && model === 'kling-4.0'
            ? '4k'
            : (['720p', '1080p'].includes(requestedResolution) ? requestedResolution : '720p');
        if (model === 'kling-4.5-preview' && !['480p', '1080p'].includes(requestedResolution)) throw fail('Kling 4.5 Preview aceita 480p Draft ou 1080p.');
        const settings = { resolution, duration, multi_shot: false };
        if (model !== 'kling-4.5-preview') settings.audio = input.audioMode === 'with-audio' ? 'native' : 'off';
        if (!image) settings.aspect_ratio = aspectRatio;
        if (model === 'kling-o1' && (mode === 'video-to-video' || referenceVideoUrl)) {
          endpoint = '/omni-video/kling-o1';
          const contents = [{ type: 'prompt', text: prompt }];
          if (referenceVideoUrl) contents.push({ type: 'feature_video', url: referenceVideoUrl, id: 'video_1' });
          for (let i = 0; i < images.length; i++) {
            const img = images[i];
            contents.push({
              type: img.role === 'last_frame' ? 'last_frame' : img.role === 'middle_frame' ? 'middle_frame' : img.role === 'refer_image' ? 'refer_image' : i === 0 ? 'first_frame' : 'refer_image',
              url: img.base64,
              id: img.id,
            });
          }
          payload = { contents, settings: { resolution, duration, audio: input.audioMode === 'with-audio' ? 'native' : 'off' }, options: { watermark_info: { enabled: false }, external_task_id: id } };
        } else {
          endpoint = '/' + (mode === 'image-to-video' ? 'image-to-video/' : 'text-to-video/') + model;
          payload = { prompt, settings, options: { watermark_info: { enabled: false }, external_task_id: id } };
          if (image) {
            if (model === 'kling-4.5-preview' && images.length > 2) throw fail('Kling 4.5 Preview aceita no máximo um quadro inicial e um quadro final.');
            if (images.length > 1 && !['kling-4.0', 'kling-4.0-flash', 'kling-4.5-preview', 'kling-o1'].includes(model)) {
              throw fail('Este modelo Kling aceita somente uma imagem neste adaptador. Selecione Kling 4.0, 4.0 Flash, O1 ou 4.5 Preview para múltiplas referências compatíveis.');
            }
            payload.contents = [
              { type: 'prompt', text: prompt },
              ...images.map((img, i) => ({
                type: img.role === 'last_frame' ? 'last_frame' : img.role === 'middle_frame' ? 'middle_frame' : img.role === 'refer_image' ? 'refer_image' : i === 0 ? 'first_frame' : 'refer_image',
                url: img.base64,
                id: img.id,
              })),
            ];
            delete payload.prompt;
          }
        }
      } else {
        const model = job.model;
        if (!/^veo-3(?:\.1)?-(?:generate|fast-generate|lite-generate)-00[1-9]$/.test(model)) throw fail('Modelo Veo não permitido nesta integração.');
        const storageUri = String(input.outputGcsUri || '').trim();
        if (!/^gs:\/\/[a-z0-9._-]{3,222}\/[A-Za-z0-9_./=-]*$/.test(storageUri)) throw fail('Configure um destino de saída gs://bucket/prefixo para o Veo.');
        const instance = { prompt };
        if (transitionMode) {
          const startFrame = images.find(x => x.role === 'first_frame');
          const endFrame = images.find(x => x.role === 'last_frame');
          if (startFrame) instance.image = { bytesBase64Encoded: startFrame.base64, mimeType: startFrame.mimeType };
          if (endFrame) instance.lastFrame = { bytesBase64Encoded: endFrame.base64, mimeType: endFrame.mimeType };
        } else {
          if (images.length > 3) throw fail('Veo 3.1 aceita até três imagens de referência neste adaptador.');
          if (images.length) instance.referenceImages = images.map(img => ({ image: { bytesBase64Encoded: img.base64, mimeType: img.mimeType }, referenceType: 'asset' }));
        }
        const parameters = {
          storageUri,
          sampleCount: Math.max(1, Math.min(4, Number(input.sampleCount || 1))),
          aspectRatio: ['16:9', '9:16'].includes(input.aspectRatio) ? input.aspectRatio : '16:9',
          durationSeconds: requestedDuration,
          generateAudio: input.audioMode === 'with-audio',
        };
        if (![4, 6, 8].includes(parameters.durationSeconds)) throw fail('Veo aceita duração de 4, 6 ou 8 segundos neste adaptador.');
        if (['720p', '1080p', '4k'].includes(requestedResolution)) parameters.resolution = requestedResolution;
        endpoint = '/v1/projects/_/locations/_/publishers/google/models/' + model + ':predictLongRunning';
        payload = { instances: [instance], parameters };
      }

      const result = await callProvider(providerId, endpoint, 'POST', payload);
      if (!result.ok) {
        const providerMsg = result.body?.message || result.body?.error?.message || result.body?.base_resp?.status_msg || '';
        const err = fail('O provedor rejeitou a criação do job (HTTP ' + result.status + '). ' + providerMsg, result.status >= 500 || result.status === 429 ? 502 : 400);
        err.upstreamStatus = result.status;
        throw err;
      }
      if (providerId === 'minimax' && result.body?.base_resp && Number(result.body.base_resp.status_code) !== 0) {
        throw fail('MiniMax rejeitou o job: ' + (result.body.base_resp.status_msg || result.body.base_resp.status_code), 502);
      }

      const taskId = providerId === 'kling'
        ? result.body?.data?.id
        : providerId === 'minimax'
          ? result.body?.task_id
          : ['runway', 'openai', 'byteplus'].includes(providerId)
            ? result.body?.id
            : result.body?.name;
      if (typeof taskId !== 'string' || !taskId) throw fail('O provedor respondeu sem identificador de tarefa/operação.', 502);

      const updated = await update(id, {
        status: 'queued',
        providerTaskId: providerId !== 'veo' ? taskId : null,
        operationName: providerId === 'veo' ? taskId : null,
        modelEndpoint: providerId === 'veo' ? endpoint.replace(':predictLongRunning', ':fetchPredictOperation') : null,
        providerStatus: result.body?.status || result.body?.data?.status || 'submitted',
      });
      return updated;
    } catch (error) {
      await update(id, { status: 'failed', error: error.message || 'Falha ao enviar geração.' });
      throw error;
    }
  };

  const extendVeoVideo = async (parentId, input = {}) => {
    const parent = jobs.find(job => job.id === parentId);
    if (!parent) throw fail('Vídeo original não encontrado.', 404);
    if (parent.providerId !== 'veo' || !String(parent.model || '').startsWith('veo-3.1-')) throw fail('A extensão está disponível somente para vídeos gerados pelo Veo 3.1 neste adaptador.');
    if (parent.status !== 'succeeded') throw fail('O vídeo original precisa estar concluído antes da extensão.');
    if (parent.extensionJob || parent.parentJobId) throw fail('A API Veo aceita somente uma extensão deste vídeo neste fluxo; não é possível encadear extensões aqui.');
    const sourceVideoUri = String(parent.resultStorageUri || '').trim();
    if (!/^gs:\/\/[a-z0-9._-]{3,222}\/[A-Za-z0-9_./=-]+\.mp4$/i.test(sourceVideoUri)) throw fail('O vídeo original precisa estar armazenado como arquivo MP4 em um URI gs:// acessível pelo Vertex AI.');
    const sourceDuration = Number(parent.durationSeconds);
    if (!Number.isFinite(sourceDuration) || sourceDuration < 1 || sourceDuration > 30) throw fail('A extensão Veo exige vídeo original com duração entre 1 e 30 segundos.');
    if (!['720p', '1080p', '4k'].includes(parent.resolution)) throw fail('A extensão Veo exige resolução 720p, 1080p ou 4K.');
    if (!['16:9', '9:16'].includes(parent.aspectRatio)) throw fail('A extensão Veo exige proporção 16:9 ou 9:16.');
    const prompt = String(input.prompt || '').trim();
    if (!prompt || prompt.length > 2300) throw fail('Descreva a continuação em um prompt de 1 a 2300 caracteres para reservar espaço às instruções de continuidade.');
    const id = randomUUID();
    const baseOutput = String(input.outputGcsUri || parent.outputGcsUri || '').trim();
    const outputGcsUri = baseOutput.replace(/\/+$/, '') + '/extensions/' + id + '/';
    if (!/^gs:\/\/[a-z0-9._-]{3,222}\/[A-Za-z0-9_./=-]*\/$/.test(outputGcsUri) || outputGcsUri.split('/').includes('..')) throw fail('O destino GCS original é inválido; configure um bucket/prefixo de saída para o Veo.');
    const endpoint = '/v1/projects/_/locations/_/publishers/google/models/' + parent.model + ':predictLongRunning';
    const payload = { instances: [{ prompt, video: { gcsUri: sourceVideoUri, mimeType: 'video/mp4' } }], parameters: { storageUri: outputGcsUri, sampleCount: 1 } };
    const job = { id, projectId: parent.projectId, videoId: parent.videoId, sceneId: parent.sceneId || null, providerId: 'veo', mode: 'video-extension', prompt, model: parent.model, parentJobId: parent.id, extensionJob: true, sourceVideoUri, sourceDurationSeconds: sourceDuration, extensionSeconds: 7, durationSeconds: sourceDuration + 7, resolution: parent.resolution, aspectRatio: parent.aspectRatio, outputGcsUri, status: 'submitting', progress: 0, createdAt: now(), updatedAt: now(), pollAttempts: 0, cancelSupported: true };
    jobs.unshift(job);
    await persist();
    try {
      const result = await callProvider('veo', endpoint, 'POST', payload);
      if (!result.ok) throw fail('O Veo rejeitou a extensão (HTTP ' + result.status + '). ' + (result.body?.message || result.body?.error?.message || ''), 502);
      const operationName = result.body?.name;
      if (typeof operationName !== 'string' || !operationName) throw fail('O Veo respondeu sem identificador da operação de extensão.', 502);
      return await update(id, { status: 'queued', operationName, modelEndpoint: endpoint.replace(':predictLongRunning', ':fetchPredictOperation'), providerStatus: 'submitted' });
    } catch (error) {
      await update(id, { status: 'failed', error: error.message || 'Falha ao solicitar extensão Veo.' });
      throw error;
    }
  };

  const continueKlingVideo = async (parentId, input = {}) => {
    const parent = jobs.find(job => job.id === parentId);
    if (!parent) throw fail('Vídeo original não encontrado.', 404);
    if (parent.providerId !== 'kling') throw fail('A continuação por vídeo de referência está disponível somente para vídeos Kling.');
    if (parent.status !== 'succeeded') throw fail('O vídeo original precisa estar concluído antes de gerar a continuação.');
    if (parent.continuationJob || parent.parentJobId) throw fail('Este fluxo não permite encadear continuações. Use o trecho original ou edite a sequência na timeline.');
    const sourceVideoUrl = String(parent.resultUrl || '').trim();
    if (!/^https:\/\//i.test(sourceVideoUrl)) throw fail('O resultado Kling precisa ter uma URL HTTPS acessível pela API Kling.');
    const sourceDuration = Number(parent.durationSeconds);
    if (!Number.isInteger(sourceDuration) || sourceDuration < 3 || sourceDuration > 10) throw fail('Kling O1 aceita vídeo de referência entre 3 e 10 segundos neste fluxo.');
    if (!['720p', '1080p'].includes(String(parent.resolution || ''))) throw fail('Kling O1 exige vídeo de referência em resolução compatível de até 1080p neste fluxo.');
    const prompt = String(input.prompt || '').trim();
    if (!prompt || prompt.length > 2500) throw fail('Descreva a continuação em um prompt de 1 a 2500 caracteres.');
    const duration = Number(input.durationSeconds || 5);
    if (!Number.isInteger(duration) || duration < 3 || duration > 10) throw fail('Kling O1 gera um novo trecho de 3 a 10 segundos.');
    const resolution = ['720p', '1080p'].includes(String(input.resolution || parent.resolution || '720p')) ? String(input.resolution || parent.resolution || '720p') : '720p';
    const id = randomUUID();
    const endpoint = '/omni-video/kling-o1';
    const payload = {
      contents: [
        { type: 'prompt', text: 'Based on @video_1, generate the next continuous shot. Continue the action and preserve the same characters, appearance, clothing, environment, lighting and visual style. Do not replay or summarize the reference footage. ' + prompt },
        { type: 'feature_video', url: sourceVideoUrl, id: 'video_1' },
      ],
      settings: { resolution, duration, audio: input.keepOriginalAudio === false ? 'off' : 'original' },
      options: { watermark_info: { enabled: false }, external_task_id: id },
    };
    const job = { id, projectId: parent.projectId, videoId: parent.videoId, sceneId: parent.sceneId || null, providerId: 'kling', mode: 'video-continuation', prompt, model: 'kling-o1', parentJobId: parent.id, continuationJob: true, sourceVideoUrl, sourceDurationSeconds: sourceDuration, continuationSeconds: duration, durationSeconds: duration, resolution, aspectRatio: parent.aspectRatio || '16:9', status: 'submitting', progress: 0, createdAt: now(), updatedAt: now(), pollAttempts: 0, cancelSupported: false };
    jobs.unshift(job);
    await persist();
    try {
      const result = await callProvider('kling', endpoint, 'POST', payload);
      if (!result.ok) throw fail('Kling O1 rejeitou a continuação (HTTP ' + result.status + '). ' + (result.body?.message || ''), 502);
      const taskId = result.body?.data?.id;
      if (typeof taskId !== 'string' || !taskId) throw fail('Kling não retornou o identificador da tarefa de continuação.', 502);
      return await update(id, { status: 'queued', providerTaskId: taskId, providerStatus: result.body?.data?.status || 'submitted' });
    } catch (error) {
      await update(id, { status: 'failed', error: error.message || 'Falha ao solicitar continuação Kling.' });
      throw error;
    }
  };

  const cancel = async id => {
    const job = jobs.find(j => j.id === id);
    if (!job) throw fail('Job não encontrado.', 404);
    if (terminal.has(job.status) || job.status === 'cancel_requested') return cleanJob(job);
    if (job.providerId === 'replicate' || job.providerId === 'fal') return update(id, await cancelAggregatorJob(job, callProvider));
    if (['kling', 'minimax'].includes(job.providerId) || (!job.providerTaskId && !job.operationName)) {
      return update(id, {
        status: 'cancelled_local',
        cancelRequested: true,
        cancelSupported: false,
        cancellationNote: job.providerId === 'kling'
          ? 'A API Kling não oferece cancelamento remoto para este tipo de tarefa. O acompanhamento local foi encerrado; a geração e eventual cobrança podem continuar no provedor.'
          : job.providerId === 'minimax'
            ? 'A API MiniMax Hailuo não oferece cancelamento remoto para esta tarefa. O acompanhamento local foi encerrado.'
            : 'O backend não recuperou o identificador remoto da operação. O job foi encerrado localmente; verifique a conta do provedor antes de reenviar para evitar duplicidade.',
      });
    }
    if (job.providerId === 'runway') {
      const result = await callProvider('runway', '/v1/tasks/' + encodeURIComponent(job.providerTaskId), 'DELETE');
      if (!result.ok) throw fail('Runway não confirmou o cancelamento (HTTP ' + result.status + ').', 502);
      return update(id, { status: 'cancel_requested', cancelRequested: true, cancelSupported: true, cancellationNote: 'Pedido de cancelamento remoto enviado ao Runway.' });
    }
    if (job.providerId === 'openai') {
      const result = await callProvider('openai', '/v1/videos/' + encodeURIComponent(job.providerTaskId), 'DELETE');
      if (!result.ok) throw fail('OpenAI Sora não confirmou o cancelamento (HTTP ' + result.status + ').', 502);
      return update(id, { status: 'cancel_requested', cancelRequested: true, cancelSupported: true, cancellationNote: 'Pedido de cancelamento remoto enviado à OpenAI Sora.' });
    }
    if (job.providerId === 'byteplus') {
      const result = await callProvider('byteplus', '/api/v3/contents/generations/tasks/' + encodeURIComponent(job.providerTaskId), 'DELETE');
      if (!result.ok) throw fail('BytePlus Seedance não confirmou o cancelamento (HTTP ' + result.status + ').', 502);
      return update(id, { status: 'cancel_requested', cancelRequested: true, cancelSupported: true, cancellationNote: 'Pedido de cancelamento remoto enviado ao BytePlus ModelArk.' });
    }
    const endpoint = '/' + job.operationName.split('/').map(encodeURIComponent).join('/') + ':cancel';
    const result = await callProvider('veo', endpoint, 'POST', {});
    if (!result.ok) throw fail('O Veo não confirmou o pedido de cancelamento (HTTP ' + result.status + ').', 502);
    return update(id, { status: 'cancel_requested', cancelRequested: true, cancelSupported: true, cancellationNote: 'Pedido de cancelamento remoto enviado ao Vertex AI. O job continuará sendo consultado até o provedor confirmar o estado final.' });
  };

  const handle = async (req, res, url, io) => {
    const base = '/api/video-jobs';
    if (url.pathname === base && req.method === 'POST') {
      return io.send(res, 410, {
        error: 'A submissão direta de jobs foi aposentada. Enfileire toda geração local ou online em /api/video-orchestrator/jobs.',
        code: 'USE_CENTRAL_VIDEO_ORCHESTRATOR',
      });
    }
    if (url.pathname === base && req.method === 'GET') {
      const projectId = url.searchParams.get('projectId');
      const filtered = jobs.filter(j => !projectId || j.projectId === projectId).map(cleanJob);
      return io.send(res, 200, { jobs: filtered });
    }
    const extensionMatch = url.pathname.match(/^\/api\/video-jobs\/([a-f0-9-]{36})\/extend$/);
    if (extensionMatch && req.method === 'POST') {
      try { const input = await io.readJson(req, 64 * 1024); return io.send(res, 202, { job: await extendVeoVideo(extensionMatch[1], input) }); }
      catch (error) { return io.send(res, error.status || 502, { error: error.message || 'Falha ao estender vídeo.' }); }
    }
    const continuationMatch = url.pathname.match(/^\/api\/video-jobs\/([a-f0-9-]{36})\/continue$/);
    if (continuationMatch && req.method === 'POST') {
      try { const input = await io.readJson(req, 64 * 1024); return io.send(res, 202, { job: await continueKlingVideo(continuationMatch[1], input) }); }
      catch (error) { return io.send(res, error.status || 502, { error: error.message || 'Falha ao gerar continuação Kling.' }); }
    }
    const match = url.pathname.match(/^\/api\/video-jobs\/([a-f0-9-]{36})(?:\/(cancel))?$/);
    if (!match) return false;
    const [, id, action] = match;
    if (action === 'cancel' && req.method === 'POST') {
      try { return io.send(res, 200, { job: await cancel(id) }); }
      catch (error) { return io.send(res, error.status || 502, { error: error.message || 'Falha ao cancelar job.' }); }
    }
    if (!action && req.method === 'GET') {
      const job = jobs.find(j => j.id === id);
      if (!job) return io.send(res, 404, { error: 'Job não encontrado.' });
      return io.send(res, 200, { job: await pollOne(job) });
    }
    return false;
  };
  return { handle, recover, submit, cancel, extendVeoVideo, continueKlingVideo, close: () => clearInterval(timer), list: () => jobs.map(cleanJob) };
}

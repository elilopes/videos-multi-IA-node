import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { submitAggregatorJob, pollAggregatorJob, cancelAggregatorJob } from './aggregator-adapters.mjs';
import { validateVideoGenerationRequest } from './video-capabilities.mjs';

const terminal = new Set(['succeeded', 'failed', 'cancelled', 'cancelled_local']);
const now = () => new Date().toISOString();
const cleanJob = job => {
  const { sourceImage, referenceImages, ...safe } = job;
  return safe;
};
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const parseJson = value => { try { return JSON.parse(value || '{}'); } catch { return {}; } };
const imageData = value => {
  if (typeof value !== 'string' || !value.startsWith('data:image/')) throw fail('Imagem inválida. Envie uma imagem em formato data URL.');
  const match = value.match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) throw fail('Formato de imagem não suportado. Use PNG ou JPEG.');
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > 8 * 1024 * 1024) throw fail('A imagem deve ter entre 1 byte e 8 MiB.');
  return { mimeType: match[1], base64: bytes.toString('base64') };
};
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);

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
      const status = ({ PENDING: 'queued', THROTTLED: 'queued', RUNNING: 'running', SUCCEEDED: 'succeeded', FAILED: 'failed', CANCELED: 'cancelled' })[String(task.status || '').toUpperCase()] || 'running';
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
    if (!['kling', 'veo', 'runway', 'replicate', 'fal'].includes(providerId)) throw fail('Este provedor ainda não possui adaptador de geração direta.');
    if (!validId(input.projectId) || !validId(input.videoId)) throw fail('projectId e videoId são obrigatórios e devem ser identificadores válidos.');
    const prompt = String(input.prompt || '').trim();
    if (!prompt || prompt.length > 2500) throw fail('Informe um prompt de 1 a 2500 caracteres.');
    const mode = input.mode === 'image-to-video' ? 'image-to-video' : 'text-to-video';
    if (providerId === 'runway' && mode === 'image-to-video' && !Array.isArray(input.referenceImages) && !input.sourceImage) throw fail('Runway image-to-video exige uma imagem de referência.');
    const supplied=Array.isArray(input.referenceImages)?input.referenceImages:[];
    const hasSuppliedFirstFrame=supplied.some(item=>item?.role==='first_frame');const sourceFrame=mode==='image-to-video'&&input.sourceImage&&!hasSuppliedFirstFrame?[{...imageData(input.sourceImage),role:'first_frame',id:'source_frame'}]:[];const images=[...sourceFrame,...supplied.map((item,i)=>({...imageData(item.dataUrl||item),role:item.role|| (i===0&&mode==='image-to-video'?'first_frame':'refer_image'),id:item.id||'image_'+(i+1)}))];
    if(mode==='image-to-video'&&!images.length&&!(['replicate','fal'].includes(providerId)&&input.modelInput&&typeof input.modelInput==='object'&&!Array.isArray(input.modelInput)&&Object.keys(input.modelInput).some(key=>/image|frame|video/i.test(key))))throw fail('Imagem-para-vídeo exige ao menos uma imagem de referência ou um campo de imagem em modelInput.');
    if(images.length>10)throw fail('O limite deste adaptador é de 10 imagens.');
    if(providerId==='runway'&&images.length>1)throw fail('Runway aceita somente uma imagem de referência neste adaptador.');
    if(images.reduce((n,x)=>n+Buffer.byteLength(x.base64,'base64'),0)>8*1024*1024)throw fail('O conjunto de imagens excede 8 MiB; reduza o tamanho ou a quantidade.');
    const transitionMode=input.transitionMode===true;
    const requestedModel=String(input.model||(providerId==='veo'?'veo-3.1-generate-001':providerId==='runway'?'Gen-4 Turbo':'kling-3.0'));
    const requestedDuration=Number(input.durationSeconds||(providerId==='veo'?8:5));
    const requestedResolution=String(input.resolution||(requestedModel==='kling-4.5-preview'?'1080p':'720p')).toLowerCase();
    const capabilityValidation=validateVideoGenerationRequest({...input,providerId,model:requestedModel,durationSeconds:requestedDuration,resolution:requestedResolution,mode:transitionMode?'start-end-transition':mode,audioMode:input.audioMode||(requestedModel==='kling-4.5-preview'?'with-audio':'no-audio')},{requireAdapter:true});
    if(!capabilityValidation.valid)throw fail(capabilityValidation.errors.join(' '));
    if(transitionMode){const starts=images.filter(x=>x.role==='first_frame'),ends=images.filter(x=>x.role==='last_frame');if(providerId!=='kling')throw fail('A transição Start Frame → End Frame está disponível neste fluxo somente para Kling.');if(starts.length!==1||ends.length!==1||images.length!==2)throw fail('A transição exige exatamente um quadro inicial (first_frame) e um quadro final (last_frame).');if(!['kling-4.0','kling-4.5-preview'].includes(String(input.model||'kling-4.0')))throw fail('A transição entre dois quadros exige Kling 4.0 ou Kling 4.5 Preview. Kling 4.0 Flash não aceita quadro final neste endpoint.');}
    const image=images.find(x=>x.role==='first_frame')||images[0]||null;
    if (providerId === 'kling' && images.some(x=>!['image/png','image/jpeg'].includes(x.mimeType))) throw fail('A Kling aceita somente PNG ou JPEG como quadro/referência.');
    const id = randomUUID();
    const job = { id, projectId: input.projectId, videoId: input.videoId, referenceImageCount:images.length, referenceRoles:images.map(x=>x.role), transitionMode, sceneId: validId(input.sceneId) ? input.sceneId : null, providerId, mode, prompt, model: String(input.model || (providerId === 'veo' ? 'veo-3.1-generate-001' : providerId === 'runway' ? 'Gen-4 Turbo' : 'kling-3.0')), durationSeconds: requestedDuration, resolution: requestedResolution, aspectRatio: ['16:9','9:16'].includes(input.aspectRatio)?input.aspectRatio:'16:9', outputGcsUri: providerId==='veo' ? String(input.outputGcsUri||'') : null, status: 'submitting', progress: 0, createdAt: now(), updatedAt: now(), pollAttempts: 0, cancelSupported: ['veo', 'runway', 'replicate', 'fal'].includes(providerId) };
    jobs.unshift(job); await persist();
    try {
      let endpoint, payload;
      if (providerId === 'replicate' || providerId === 'fal') {
        const aggregator = await submitAggregatorJob({
          providerId, model: job.model, prompt, mode, modelInput: input.modelInput,
          images: images.map(img => ({ ...img, dataUrl: 'data:' + img.mimeType + ';base64,' + img.base64 })),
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
        const duration = Number(input.durationSeconds || 5);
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
      } else if (providerId === 'kling') {
        const model = job.model;
        if (!/^kling-(?:4\.5-preview|4\.0|4\.0-flash|3\.0|2\.6|2\.5-turbo)$/.test(model)) throw fail('Modelo Kling não permitido nesta integração.');
        const duration = Number(input.durationSeconds || 5);
        const maxDuration = model === 'kling-4.5-preview' ? 45 : model === 'kling-4.0' ? 30 : model === 'kling-4.0-flash' ? 20 : 15;
        if (!Number.isInteger(duration) || duration < 3 || duration > maxDuration) throw fail('Duração incompatível com o modelo Kling selecionado (3 a ' + maxDuration + ' segundos).');
        const requestedResolution=String(input.resolution||'720p').toLowerCase();const resolution=model==='kling-4.5-preview'&&['480p','1080p'].includes(requestedResolution)?requestedResolution:requestedResolution==='4k'&&model==='kling-4.0'?'4k':(['720p','1080p'].includes(requestedResolution)?requestedResolution:'720p');if(model==='kling-4.5-preview'&&!['480p','1080p'].includes(requestedResolution))throw fail('Kling 4.5 Preview aceita 480p Draft ou 1080p.');
        const aspectRatio = ['16:9', '9:16', '1:1'].includes(input.aspectRatio) ? input.aspectRatio : '16:9';
        const settings = { resolution, duration, multi_shot: false };if(model!=='kling-4.5-preview')settings.audio=input.audioMode==='with-audio'?'native':'off';
        if (!image) settings.aspect_ratio = aspectRatio;
        endpoint = '/' + (mode === 'image-to-video' ? 'image-to-video/' : 'text-to-video/') + model;
        payload = { prompt, settings, options: { watermark_info: { enabled: false }, external_task_id: id } };
        if (image) {
          if(model==='kling-4.5-preview'&&images.length>2)throw fail('Kling 4.5 Preview aceita no máximo um quadro inicial e um quadro final.');if(images.length>1&&!['kling-4.0','kling-4.0-flash','kling-4.5-preview'].includes(model))throw fail('Este modelo Kling aceita somente uma imagem neste adaptador. Selecione Kling 4.0, 4.0 Flash ou 4.5 Preview para múltiplas referências compatíveis.');
          payload.contents=[{type:'prompt',text:prompt},...images.map((img,i)=>({type:img.role==='last_frame'?'last_frame':img.role==='middle_frame'?'middle_frame':img.role==='refer_image'?'refer_image':i===0?'first_frame':'refer_image',url:img.base64,id:img.id}))];
          delete payload.prompt;
        }
      } else {
        const model = job.model;
        if (!/^veo-3(?:\.1)?-(?:generate|fast-generate)-00[1-9]$/.test(model)) throw fail('Modelo Veo não permitido nesta integração.');
        const storageUri = String(input.outputGcsUri || '').trim();
        if (!/^gs:\/\/[a-z0-9._-]{3,222}\/[A-Za-z0-9_./=-]*$/.test(storageUri)) throw fail('Configure um destino de saída gs://bucket/prefixo para o Veo.');
        const instance = { prompt };
        if(images.length>3)throw fail('Veo 3.1 aceita até três imagens de referência neste adaptador.');
        if(images.length)instance.referenceImages=images.map(img=>({image:{bytesBase64Encoded:img.base64,mimeType:img.mimeType},referenceType:'asset'}));
        const parameters = { storageUri, sampleCount: Math.max(1, Math.min(4, Number(input.sampleCount || 1))), aspectRatio: ['16:9', '9:16'].includes(input.aspectRatio) ? input.aspectRatio : '16:9', durationSeconds: Number(input.durationSeconds || 8), generateAudio: input.audioMode === 'with-audio' };
        if (![4, 6, 8].includes(parameters.durationSeconds)) throw fail('Veo aceita duração de 4, 6 ou 8 segundos neste adaptador.');
        if (['720p', '1080p', '4k'].includes(String(input.resolution || '').toLowerCase())) parameters.resolution = String(input.resolution).toLowerCase();
        endpoint = '/v1/projects/_/locations/_/publishers/google/models/' + model + ':predictLongRunning';
        payload = { instances: [instance], parameters };
      }
      const result = await callProvider(providerId, endpoint, 'POST', payload);
      if (!result.ok) throw fail('O provedor rejeitou a criação do job (HTTP ' + result.status + '). ' + (result.body?.message || result.body?.error?.message || ''), 502);
      const taskId = providerId === 'kling' ? result.body?.data?.id : providerId === 'runway' ? result.body?.id : result.body?.name;
      if (typeof taskId !== 'string' || !taskId) throw fail('O provedor respondeu sem identificador de tarefa/operação.', 502);
      const updated = await update(id, { status: 'queued', providerTaskId: providerId === 'kling' || providerId === 'runway' ? taskId : null, operationName: providerId === 'veo' ? taskId : null, modelEndpoint: providerId === 'veo' ? endpoint.replace(':predictLongRunning', ':fetchPredictOperation') : null, providerStatus: providerId === 'runway' ? result.body?.status || 'PENDING' : result.body?.data?.status || 'submitted' });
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
    if (!['720p','1080p','4k'].includes(parent.resolution)) throw fail('A extensão Veo exige resolução 720p, 1080p ou 4K.');
    if (!['16:9','9:16'].includes(parent.aspectRatio)) throw fail('A extensão Veo exige proporção 16:9 ou 9:16.');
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
        { type: 'feature_video', url: sourceVideoUrl, id: 'video_1' }
      ],
      settings: { resolution, duration, audio: input.keepOriginalAudio === false ? 'off' : 'original' },
      options: { watermark_info: { enabled: false }, external_task_id: id }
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
    if (job.providerId === 'kling' || (!job.providerTaskId && !job.operationName)) return update(id, { status: 'cancelled_local', cancelRequested: true, cancelSupported: false, cancellationNote: job.providerId === 'kling' ? 'A API Kling não oferece cancelamento remoto para este tipo de tarefa. O acompanhamento local foi encerrado; a geração e eventual cobrança podem continuar no provedor.' : 'O backend não recuperou o identificador remoto da operação. O job foi encerrado localmente; verifique a conta do provedor antes de reenviar para evitar duplicidade.' });
    if (job.providerId === 'runway') {
      const result = await callProvider('runway', '/v1/tasks/' + encodeURIComponent(job.providerTaskId), 'DELETE');
      if (!result.ok) throw fail('Runway não confirmou o cancelamento (HTTP ' + result.status + ').', 502);
      return update(id, { status: 'cancel_requested', cancelRequested: true, cancelSupported: true, cancellationNote: 'Pedido de cancelamento remoto enviado ao Runway.' });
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

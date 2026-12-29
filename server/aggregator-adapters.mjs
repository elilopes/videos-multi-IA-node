const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const safeObject = value => value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const validModelInput = value => {
  if (value === undefined || value === null) return {};
  if (!safeObject(value)) throw fail('modelInput deve ser um objeto JSON com os campos exigidos pelo modelo.');
  const serialized = JSON.stringify(value);
  if (Buffer.byteLength(serialized, 'utf8') > 1024 * 1024) throw fail('modelInput excede 1 MiB.');
  return { ...value };
};
const safeSlug = (value, pattern, label) => {
  const text = String(value || '').trim();
  if (!pattern.test(text)) throw fail(label + ' inválido. Informe o identificador exato publicado pelo agregador.');
  return text;
};
const pathFromProviderUrl = (value, origin, label) => {
  let parsed;
  try { parsed = new URL(value); } catch { throw fail('O agregador retornou ' + label + ' inválida.', 502); }
  if (parsed.origin !== origin || parsed.username || parsed.password || parsed.hash) throw fail('O agregador retornou ' + label + ' fora do domínio oficial.', 502);
  return parsed.pathname + parsed.search;
};
const outputUrls = value => {
  const found = [];
  const visit = item => {
    if (typeof item === 'string' && /^https:\/\//i.test(item)) found.push(item);
    else if (Array.isArray(item)) item.forEach(visit);
    else if (item && typeof item === 'object') Object.values(item).forEach(visit);
  };
  visit(value);
  return [...new Set(found)];
};
const firstVideoUrl = value => {
  const urls = outputUrls(value);
  return urls.find(url => /\.(?:mp4|webm|mov)(?:[?#]|$)/i.test(url)) || urls[0] || null;
};
const replicateStatus = status => ({
  starting: 'queued', processing: 'running', succeeded: 'succeeded',
  failed: 'failed', canceled: 'cancelled', cancelled: 'cancelled',
})[String(status || '').toLowerCase()] || 'running';
const falStatus = status => ({
  IN_QUEUE: 'queued', IN_PROGRESS: 'running', COMPLETED: 'succeeded',
})[String(status || '').toUpperCase()] || 'running';

const setIfEmpty = (input, key, value) => {
  if (input[key] === undefined || input[key] === null || input[key] === '') {
    input[key] = value;
    return true;
  }
  return false;
};

/** Provider-neutral lifecycle contract for asynchronous model aggregators. */
export async function submitAggregatorJob({
  providerId,
  model,
  prompt,
  mode,
  transitionMode = false,
  modelInput,
  images = [],
  referenceVideoUrl = '',
  callProvider,
}) {
  if (!['replicate', 'fal'].includes(providerId)) throw fail('Agregador não suportado por esta camada.');
  if (typeof callProvider !== 'function') throw new TypeError('callProvider é obrigatório.');
  const input = validModelInput(modelInput);
  if (!Object.keys(input).length) input.prompt = prompt;
  else if (!Object.prototype.hasOwnProperty.call(input, 'prompt') && prompt) input.prompt = prompt;

  const firstFrame = images.find(img => img?.role === 'first_frame') || images[0] || null;
  const lastFrame = images.find(img => img?.role === 'last_frame') || null;
  const extraRefs = images.filter(img => img !== firstFrame && img !== lastFrame);

  if (firstFrame) {
    const firstKey = Object.keys(input).find(key => /^(?:image|image_url|first_frame|first_frame_image|start_image|start_image_url|input_image)$/i.test(key))
      || Object.keys(input).find(key => /image|frame/i.test(key) && !/last|end|tail|reference_images|image_urls/i.test(key));
    if (!firstKey) {
      setIfEmpty(input, providerId === 'replicate' ? 'image' : 'image_url', firstFrame.dataUrl);
    } else {
      setIfEmpty(input, firstKey, firstFrame.dataUrl);
    }
  }

  if (lastFrame) {
    const lastKey = Object.keys(input).find(key => /last_frame|end_image|tail_image/i.test(key));
    setIfEmpty(input, lastKey || (providerId === 'replicate' ? 'last_frame' : 'end_image_url'), lastFrame.dataUrl);
  }

  if (extraRefs.length) {
    const listKey = Object.keys(input).find(key => /reference_images|image_urls|images/i.test(key));
    const targetListKey = listKey || (providerId === 'replicate' ? 'reference_images' : 'image_urls');
    if (Array.isArray(input[targetListKey])) {
      input[targetListKey] = [...input[targetListKey], ...extraRefs.map(x => x.dataUrl)];
    } else if (input[targetListKey] === undefined || input[targetListKey] === null) {
      input[targetListKey] = extraRefs.map(x => x.dataUrl);
    }
  }

  const videoRef = typeof referenceVideoUrl === 'string' ? referenceVideoUrl.trim() : '';
  if (videoRef) {
    if (!/^https:\/\//i.test(videoRef)) throw fail('Referência de vídeo para agregadores exige URL HTTPS.');
    const videoKey = Object.keys(input).find(key => /video/i.test(key));
    setIfEmpty(input, videoKey || (providerId === 'replicate' ? 'video' : 'video_url'), videoRef);
  }

  if (mode === 'image-to-video' && !images.length && !Object.keys(modelInput || {}).some(key => /image|frame|video/i.test(key))) {
    throw fail('Imagem-para-vídeo exige uma imagem de referência ou um campo de imagem em modelInput.');
  }
  if (transitionMode && !lastFrame && !Object.keys(modelInput || {}).some(key => /last|end|tail/i.test(key))) {
    throw fail('Transição exige quadro final (last_frame) ou campo equivalente em modelInput.');
  }
  if (mode === 'video-to-video' && !videoRef && !Object.keys(modelInput || {}).some(key => /video/i.test(key))) {
    throw fail('Video-to-video exige referenceVideoUrl ou campo de vídeo em modelInput.');
  }

  if (providerId === 'replicate') {
    const id = safeSlug(model, /^[a-z0-9][a-z0-9_-]{0,63}\/[a-z0-9][a-z0-9_.-]{0,127}(?::[A-Za-z0-9_-]{8,128})?$/i, 'Modelo Replicate');
    const [modelPath, version] = id.split(':');
    const endpoint = version ? '/v1/predictions' : '/v1/models/' + modelPath.split('/').map(encodeURIComponent).join('/') + '/predictions';
    const payload = version ? { version, input } : { input };
    const result = await callProvider('replicate', endpoint, 'POST', payload);
    if (!result.ok) throw fail('Replicate rejeitou a prediction (HTTP ' + result.status + '): ' + (result.body?.detail || result.body?.error || ''), 502);
    const predictionId = result.body?.id;
    if (typeof predictionId !== 'string' || !predictionId) throw fail('Replicate respondeu sem prediction id.', 502);
    return {
      providerTaskId: predictionId,
      providerStatus: result.body.status || 'starting',
      providerPollEndpoint: '/v1/predictions/' + encodeURIComponent(predictionId),
      providerCancelEndpoint: '/v1/predictions/' + encodeURIComponent(predictionId) + '/cancel',
      providerResultEndpoint: null,
      status: replicateStatus(result.body.status),
      progress: result.body.status === 'succeeded' ? 100 : 0,
      resultUrl: firstVideoUrl(result.body.output),
      providerMetrics: result.body.metrics || null,
    };
  }

  const id = safeSlug(model, /^[a-z0-9][a-z0-9_-]{0,63}\/[a-z0-9][a-z0-9_.-]{0,127}(?:\/[a-z0-9][a-z0-9_.-]{0,127})*$/i, 'Modelo fal.ai');
  const result = await callProvider('fal', '/' + id.split('/').map(encodeURIComponent).join('/'), 'POST', input);
  if (!result.ok) throw fail('fal.ai rejeitou a requisição (HTTP ' + result.status + '): ' + (result.body?.detail || result.body?.error || ''), 502);
  const requestId = result.body?.request_id;
  if (typeof requestId !== 'string' || !requestId) throw fail('fal.ai respondeu sem request_id.', 502);
  const origin = 'https://queue.fal.run';
  const statusEndpoint = pathFromProviderUrl(result.body.status_url, origin, 'status_url');
  const resultEndpoint = pathFromProviderUrl(result.body.response_url, origin, 'response_url');
  const cancelEndpoint = result.body.cancel_url ? pathFromProviderUrl(result.body.cancel_url, origin, 'cancel_url') : null;
  return {
    providerTaskId: requestId,
    providerStatus: result.body.status || 'IN_QUEUE',
    providerPollEndpoint: statusEndpoint,
    providerResultEndpoint: resultEndpoint,
    providerCancelEndpoint: cancelEndpoint,
    status: falStatus(result.body.status),
    progress: 0,
    queuePosition: Number.isFinite(result.body.queue_position) ? result.body.queue_position : null,
    providerResponse: result.body,
  };
}

export async function pollAggregatorJob(job, callProvider) {
  if (job.providerId === 'replicate') {
    const result = await callProvider('replicate', job.providerPollEndpoint, 'GET');
    if (!result.ok && result.status >= 400 && result.status < 500) return { status: 'failed', error: 'Replicate não encontrou a prediction (HTTP ' + result.status + ').', providerStatus: 'not_found' };
    if (!result.ok) throw fail('Replicate falhou ao consultar prediction (HTTP ' + result.status + ').', 502);
    const prediction = result.body || {};
    const status = replicateStatus(prediction.status);
    return {
      status: status === 'succeeded' && !firstVideoUrl(prediction.output) ? 'failed' : status,
      progress: status === 'succeeded' && firstVideoUrl(prediction.output) ? 100 : job.progress || 0,
      resultUrl: status === 'succeeded' ? firstVideoUrl(prediction.output) : null,
      error: status === 'failed' ? String(prediction.error || 'Replicate informou falha na prediction.') : status === 'succeeded' && !firstVideoUrl(prediction.output) ? 'Replicate concluiu sem retornar uma URL de vídeo reconhecível.' : null,
      providerStatus: prediction.status || null,
      providerMetrics: prediction.metrics || job.providerMetrics || null,
      nextPollAt: new Date(Date.now() + 5000).toISOString(),
    };
  }
  if (job.providerId === 'fal') {
    const statusResult = await callProvider('fal', job.providerPollEndpoint, 'GET');
    if (!statusResult.ok && statusResult.status >= 400 && statusResult.status < 500) return { status: 'failed', error: 'fal.ai não encontrou a requisição (HTTP ' + statusResult.status + ').', providerStatus: 'not_found' };
    if (!statusResult.ok) throw fail('fal.ai falhou ao consultar a fila (HTTP ' + statusResult.status + ').', 502);
    const state = statusResult.body || {};
    const status = String(state.status || '').toUpperCase();
    if (status !== 'COMPLETED') return {
      status: falStatus(status),
      queuePosition: Number.isFinite(state.queue_position) ? state.queue_position : job.queuePosition ?? null,
      providerStatus: status || null,
      nextPollAt: new Date(Date.now() + 5000).toISOString(),
    };
    const result = await callProvider('fal', job.providerResultEndpoint, 'GET');
    if (!result.ok && result.status >= 400 && result.status < 500) return { status: 'failed', error: String(result.body?.error || result.body?.detail || 'fal.ai concluiu com erro HTTP ' + result.status + '.'), providerStatus: 'COMPLETED' };
    if (!result.ok) throw fail('fal.ai concluiu a fila, mas não foi possível obter o resultado (HTTP ' + result.status + ').', 502);
    const body = result.body || {};
    const failed = Boolean(body.error || body.error_type || body.status === 'FAILED');
    return {
      status: failed || !firstVideoUrl(body) ? 'failed' : 'succeeded',
      progress: failed || !firstVideoUrl(body) ? job.progress || 0 : 100,
      resultUrl: failed ? null : firstVideoUrl(body),
      error: failed ? String(body.error || body.error_type || 'fal.ai informou falha na execução.') : !firstVideoUrl(body) ? 'fal.ai concluiu sem retornar uma URL de vídeo reconhecível.' : null,
      providerStatus: 'COMPLETED',
      providerMetrics: body.timings || body.metrics || job.providerMetrics || null,
      nextPollAt: new Date(Date.now() + 5000).toISOString(),
    };
  }
  throw fail('Agregador não suportado para polling.');
}

export async function cancelAggregatorJob(job, callProvider) {
  if (!job.providerCancelEndpoint) return { status: 'cancelled_local', cancelSupported: false, cancellationNote: 'O agregador não forneceu endpoint de cancelamento; somente o acompanhamento local foi encerrado.' };
  const method = job.providerId === 'fal' ? 'PUT' : 'POST';
  const result = await callProvider(job.providerId, job.providerCancelEndpoint, method);
  if (!result.ok) throw fail(job.providerId + ' não confirmou o cancelamento (HTTP ' + result.status + ').', 502);
  return {
    status: 'cancel_requested',
    cancelRequested: true,
    cancelSupported: true,
    cancellationNote: 'Pedido de cancelamento remoto enviado ao ' + (job.providerId === 'fal' ? 'fal.ai' : 'Replicate') + '. O estado final será confirmado por polling.',
  };
}

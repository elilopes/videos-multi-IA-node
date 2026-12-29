import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const base = String(process.env.MULTIAI_TEST_BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const textModel = String(process.env.MULTIAI_TRANSFORMERS_TEXT_MODEL || '');
const visionModel = String(process.env.MULTIAI_TRANSFORMERS_VISION_MODEL || '');
const embeddingModel = String(process.env.MULTIAI_TRANSFORMERS_EMBEDDING_MODEL || '');
const imagePath = String(process.env.MULTIAI_TRANSFORMERS_TEST_IMAGE || '');
const missing = [
  !textModel && 'MULTIAI_TRANSFORMERS_TEXT_MODEL',
  !visionModel && 'MULTIAI_TRANSFORMERS_VISION_MODEL',
  !embeddingModel && 'MULTIAI_TRANSFORMERS_EMBEDDING_MODEL',
  !imagePath && 'MULTIAI_TRANSFORMERS_TEST_IMAGE'
].filter(Boolean);
if (missing.length) {
  console.error('Defina os checkpoints reais e a imagem de teste: ' + missing.join(', '));
  process.exit(2);
}

const request = async (route, body, timeout = 30 * 60 * 1000) => {
  const response = await fetch(base + route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeout)
  });
  const payload = await response.json().catch(() => ({}));
  assert.equal(response.ok, true, route + ' falhou: ' + (payload.error || response.status));
  return payload;
};

const loaded = [];
const results = {};
try {
  const initial = await request('/api/local-ai/transformers/status');
  results.hardwareBefore = {
    torch: initial.torch || null,
    transformers: initial.transformers || null,
    ram: initial.ram || null,
    cudaAvailable: Boolean(initial.cudaAvailable),
    cudaDevices: initial.cudaDevices || []
  };

  await request('/api/local-ai/transformers/' + encodeURIComponent(textModel) + '/load', { task: 'text-generation', device: 'auto', dtype: 'auto' });
  loaded.push({ id: textModel, task: 'text-generation' });
  const text = await request('/api/local-ai/transformers/generate', {
    id: textModel,
    prompt: 'Responda somente com a palavra INFERENCIA_REAL.',
    maxTokens: 48,
    temperature: 0
  });
  assert.ok(typeof text.text === 'string' && text.text.trim(), 'O checkpoint de texto não retornou conteúdo.');
  results.text = { model: textModel, output: text.text.slice(0, 500) };

  await request('/api/local-ai/transformers/' + encodeURIComponent(visionModel) + '/load', { task: 'vision', device: 'auto', dtype: 'auto' });
  loaded.push({ id: visionModel, task: 'vision' });
  const image = await readFile(imagePath);
  const extension = imagePath.toLowerCase().split('.').pop();
  const mime = extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg' : extension === 'webp' ? 'image/webp' : 'image/png';
  const vision = await request('/api/local-ai/transformers/vision', {
    id: visionModel,
    imageBase64: image.toString('base64'),
    prompt: 'Descreva objetivamente o conteúdo visível nesta imagem.',
    maxTokens: 128,
    device: 'auto',
    dtype: 'auto'
  });
  assert.ok(typeof vision.text === 'string' && vision.text.trim(), 'O checkpoint de visão não retornou descrição.');
  results.vision = { model: visionModel, mime, output: vision.text.slice(0, 500) };

  const concurrent = await request('/api/local-ai/transformers/status');
  assert.ok((concurrent.resident || 0) >= 2, 'Texto e visão não permaneceram residentes simultaneamente.');
  results.concurrentResidency = { resident: concurrent.resident, maxResident: concurrent.maxResident, residentModels: concurrent.residentModels || [] };

  await request('/api/local-ai/transformers/' + encodeURIComponent(textModel) + '/unload', { task: 'text-generation' });
  const textIndex = loaded.findIndex(item => item.id === textModel && item.task === 'text-generation');
  if (textIndex >= 0) loaded.splice(textIndex, 1);

  await request('/api/local-ai/transformers/' + encodeURIComponent(embeddingModel) + '/load', { task: 'embeddings', device: 'auto', dtype: 'auto' });
  loaded.push({ id: embeddingModel, task: 'embeddings' });
  const embeddings = await request('/api/local-ai/transformers/embeddings', {
    id: embeddingModel,
    input: ['MultiAI local Transformers runtime', 'Execução real de embeddings semânticos']
  });
  const vectors = embeddings.data || [];
  assert.equal(vectors.length, 2, 'O checkpoint de embeddings não retornou dois vetores.');
  const dimensions = vectors[0]?.length;
  assert.ok(Number.isInteger(dimensions) && dimensions > 0, 'Dimensão de embedding inválida.');
  assert.ok(vectors.every(vector => Array.isArray(vector) && vector.length === dimensions && vector.every(Number.isFinite)), 'O checkpoint retornou vetores inválidos.');
  results.embeddings = { model: embeddingModel, dimensions, vectors: vectors.length };

  const resident = await request('/api/local-ai/transformers/status');
  assert.ok((resident.resident || 0) >= 2, 'Visão e embeddings não permaneceram residentes simultaneamente.');
  results.residency = { resident: resident.resident, maxResident: resident.maxResident, residentModels: resident.residentModels || [], resourceManager: resident.resourceManager || null, cudaDevices: resident.cudaDevices || [], ram: resident.ram || null };
} finally {
  for (const item of loaded.reverse()) {
    await request('/api/local-ai/transformers/' + encodeURIComponent(item.id) + '/unload', { task: item.task }).catch(error => {
      console.error('Falha ao descarregar ' + item.id + ': ' + error.message);
    });
  }
  const after = await request('/api/local-ai/transformers/status').catch(() => null);
  results.afterUnload = after ? { resident: after.resident || 0, resourceManagerReservations: (after.resourceManager?.reservations || []).length } : null;
  if (after && (after.resourceManager?.reservations || []).some(r => r.runtime === 'transformers')) {
    console.error('Vazamento de reserva Transformers detectado após unload.');
    process.exitCode = 1;
  }
}
console.log(JSON.stringify({ suite: 'real-transformers-text-vision-embeddings', results }, null, 2));

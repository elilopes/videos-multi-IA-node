import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const base = String(process.env.MULTIAI_TEST_BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const projectId = String(process.env.MULTIAI_TEST_PROJECT_ID || '');
const mediaPath = String(process.env.MULTIAI_TEST_MEDIA_PATH || '');
const model = String(process.env.MULTIAI_TEST_SUBTITLE_MODEL || 'tiny');
const formats = String(process.env.MULTIAI_TEST_SUBTITLE_FORMATS || 'srt,vtt').split(',').map(x => x.trim()).filter(Boolean);
const timeoutMs = Math.max(60_000, Number(process.env.MULTIAI_TEST_TIMEOUT_MS) || 60 * 60 * 1000);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const request = async (url, options = {}) => {
  const response = await fetch(base + url, { ...options, signal: AbortSignal.timeout(Math.min(timeoutMs, options.timeoutMs || timeoutMs)) });
  const type = response.headers.get('content-type') || '';
  const body = type.includes('application/json') ? await response.json().catch(() => ({})) : await response.text();
  return { response, body };
};
const requireConfig = [];
if (!/^[A-Za-z0-9_-]{1,128}$/.test(projectId)) requireConfig.push('MULTIAI_TEST_PROJECT_ID');
if (!mediaPath) requireConfig.push('MULTIAI_TEST_MEDIA_PATH');
if (requireConfig.length) {
  console.log(JSON.stringify({ status: 'blocked', reason: 'Configuração de homologação real ausente.', required: requireConfig, simulated: false }, null, 2));
  process.exit(2);
}
const media = await readFile(mediaPath);
const filename = path.basename(mediaPath);
const ext = path.extname(filename).toLowerCase();
const mime = ({ '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.webm': 'video/webm' })[ext];
assert.ok(mime, 'Formato de mídia não reconhecido para homologação: ' + ext);

const statusResult = await request('/api/subtitles/status');
assert.equal(statusResult.response.ok, true, 'Endpoint de estado do runtime indisponível.');
let runtime = statusResult.body;
let installation = { attempted: false, status: runtime.installed ? 'already-installed' : 'blocked' };
if (!runtime.installed && process.env.MULTIAI_TEST_INSTALL_RUNTIME === '1') {
  installation.attempted = true;
  const started = await request('/api/subtitles/install', { method: 'POST' });
  assert.equal(started.response.ok, true, 'Não foi possível iniciar instalação real: ' + (started.body.error || started.response.status));
  assert.ok(started.body.job?.id, 'Instalação não retornou job.');
  let job = started.body.job;
  while (!['succeeded', 'failed', 'cancelled'].includes(job.status)) {
    await sleep(1500);
    const poll = await request('/api/subtitles/jobs/' + encodeURIComponent(job.id));
    assert.equal(poll.response.ok, true, 'Falha ao consultar job de instalação.');
    job = poll.body.job;
  }
  installation = { attempted: true, status: job.status, error: job.error || null };
  assert.equal(job.status, 'succeeded', 'Instalação real do faster-whisper falhou: ' + (job.error || job.status));
  runtime = (await request('/api/subtitles/status')).body;
}
assert.equal(runtime.installed, true, 'Runtime faster-whisper/FFmpeg não instalado. Configure MULTIAI_TEST_INSTALL_RUNTIME=1 para homologar a instalação real.');
assert.equal(runtime.packageInstalled, true);
assert.equal(runtime.ffmpegAvailable, true);

const mediaId = 'subtitle-homologation-' + Date.now();
const uploaded = await request('/api/storage/objects/' + mediaId + '?projectId=' + encodeURIComponent(projectId) + '&filename=' + encodeURIComponent(filename), {
  method: 'PUT', headers: { 'content-type': mime }, body: media
});
assert.equal(uploaded.response.ok, true, 'Upload real falhou: ' + (uploaded.body.error || uploaded.response.status));
assert.equal(uploaded.body.object?.id || uploaded.body.id, mediaId, 'O backend não confirmou o identificador do objeto enviado.');

const cancelledStart = await request('/api/subtitles/jobs', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ projectId, mediaId, model, language: 'auto', formats, wordTimestamps: true, device: 'cpu' })
});
assert.equal(cancelledStart.response.ok, true, 'Não foi possível criar job para homologar cancelamento.');
const cancelledId = cancelledStart.body.job?.id;
assert.ok(cancelledId, 'Job de cancelamento não retornado.');
const cancelledResponse = await request('/api/subtitles/jobs/' + encodeURIComponent(cancelledId), { method: 'DELETE' });
assert.equal(cancelledResponse.response.ok, true, 'Endpoint de cancelamento falhou.');
let cancelledJob = cancelledResponse.body.job;
for (let i = 0; i < 30 && !['cancelled', 'succeeded', 'failed'].includes(cancelledJob?.status); i++) {
  await sleep(250);
  cancelledJob = (await request('/api/subtitles/jobs/' + encodeURIComponent(cancelledId))).body.job;
}
assert.equal(cancelledJob?.status, 'cancelled', 'Job de cancelamento não terminou como cancelled.');

const started = await request('/api/subtitles/jobs', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ projectId, mediaId, model, language: 'auto', formats, wordTimestamps: true, device: 'cpu' })
});
assert.equal(started.response.ok, true, 'Criação do job de transcrição falhou.');
let job = started.body.job;
assert.ok(job?.id, 'Job de transcrição não retornado.');
while (!['succeeded', 'failed', 'cancelled'].includes(job.status)) {
  await sleep(1500);
  const poll = await request('/api/subtitles/jobs/' + encodeURIComponent(job.id));
  assert.equal(poll.response.ok, true, 'Falha ao consultar progresso da transcrição.');
  job = poll.body.job;
}
assert.equal(job.status, 'succeeded', 'Transcrição real falhou: ' + (job.error || job.status));
assert.ok(Array.isArray(job.result?.assets) && job.result.assets.length === formats.length, 'Arquivos de legenda não foram publicados no projeto.');
for (const asset of job.result.assets) {
  const saved = await request(asset.sourceUrl);
  assert.equal(saved.response.ok, true, 'Falha ao baixar asset salvo: ' + asset.filename);
  assert.ok(typeof saved.body === 'string' && saved.body.trim().length > 0, 'Asset salvo está vazio: ' + asset.filename);
  if (asset.filename.endsWith('.srt')) assert.match(saved.body, /--> /, 'SRT sem marcações temporais.');
  if (asset.filename.endsWith('.vtt')) assert.match(saved.body, /WEBVTT/, 'VTT sem cabeçalho.');
}
console.log(JSON.stringify({
  status: 'passed', simulated: false, runtime: { installed: runtime.installed, pythonVersion: runtime.pythonVersion, ffmpegAvailable: runtime.ffmpegAvailable },
  installation, upload: { status: uploaded.response.status, bytes: media.length, mime }, cancellation: { status: cancelledJob.status },
  transcription: { status: job.status, model, deviceUsed: job.result.deviceUsed, fallbackReason: job.result.fallbackReason || null, savedAssets: job.result.assets.map(x => ({ filename: x.filename, size: x.size, mimeType: x.mimeType })) }
}, null, 2));

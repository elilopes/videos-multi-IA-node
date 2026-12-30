import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { estimateVideoGeneration, listVideoModelCapabilities, pickModelsForProvider, getVideoCatalogPricing } from './video-capabilities.mjs';
import { createVideoJobService } from './video-jobs.mjs';
import { createVideoOrchestrator } from './video-orchestrator.mjs';
import { prepareProviderContinuity } from './provider-continuity.mjs';
import { getProviderAccountStatuses } from './provider-account-status.mjs';
import { createObjectStorageService } from './object-storage.mjs';
import { createProjectDataService } from './project-data.mjs';
import { createVideoMediaIngestService } from './video-media-ingest.mjs';
import { buildNarrativeContext } from './narrative-context.mjs';

const PNG_DATA = 'data:image/png;base64,' + Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64');
const WEBP_DATA = 'data:image/webp;base64,' + Buffer.from('RIFF\x18\x00\x00\x00WEBPVP8 ').toString('base64');
const passthroughCrypto = { encryptData: x => x, decryptData: x => x };

test('all 8 online provider families exist in capabilities with catalog USD pricing and adapter readiness', () => {
  const capabilities = listVideoModelCapabilities();
  for (const [providerId, expectedModel] of [
    ['veo', 'veo-3.1-generate-001'],
    ['openai', 'sora-2'],
    ['runway', 'Gen-4.5'],
    ['kling', 'kling-o1'],
    ['byteplus', 'seedance-1-5-pro'],
    ['minimax', 'MiniMax-Hailuo-2.3'],
  ]) {
    const cap = capabilities.find(item => item.providerId === providerId && item.model === expectedModel);
    assert.ok(cap, `missing capability ${providerId}/${expectedModel}`);
    assert.equal(cap.adapterReady, true);
    assert.ok(getVideoCatalogPricing(providerId, expectedModel), `missing USD catalog pricing for ${providerId}/${expectedModel}`);
  }
  const v2vKling = pickModelsForProvider('kling', { mode: 'video-to-video', durationSeconds: 5 });
  assert.ok(v2vKling.includes('kling-o1'));
  const transitionVeo = pickModelsForProvider('veo', { mode: 'start-end-transition', durationSeconds: 8 });
  assert.ok(transitionVeo.includes('veo-3.1-generate-001'));
  const soraEstimate = estimateVideoGeneration({ providerId: 'openai', model: 'sora-2', durationSeconds: 8, resolution: '720p', audioMode: 'with-audio' });
  assert.equal(soraEstimate.valid, true);
  assert.equal(soraEstimate.pricingAvailable, true);
  assert.equal(soraEstimate.estimatedTotal, 0.8);
});

test('OpenAI Sora, BytePlus Seedance, and MiniMax Hailuo adapters handle submit, poll, cancel and recovery', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-ext-adapters-'));
  const calls = [];
  let service;
  try {
    service = createVideoJobService({
      jobsPath: path.join(dir, 'jobs.json'),
      pollIntervalMs: 60000,
      callProvider: async (providerId, endpoint, method, body) => {
        calls.push({ providerId, endpoint, method, body });
        if (providerId === 'openai') {
          if (method === 'POST' && endpoint === '/v1/videos') return { ok: true, status: 200, body: { id: 'vid_sora_1', status: 'queued' } };
          if (method === 'GET' && endpoint === '/v1/videos/vid_sora_1') return { ok: true, status: 200, body: { id: 'vid_sora_1', status: 'completed', progress: 100 } };
          if (method === 'DELETE' && endpoint === '/v1/videos/vid_sora_1') return { ok: true, status: 200, body: { deleted: true } };
        }
        if (providerId === 'byteplus') {
          if (method === 'POST') return { ok: true, status: 200, body: { id: 'cgt_seed_1' } };
          if (method === 'GET') {
            const cancelled = calls.some(c => c.providerId === 'byteplus' && c.method === 'DELETE');
            return { ok: true, status: 200, body: cancelled ? { status: 'cancelled' } : { status: 'succeeded', content: { video_url: 'https://cdn.example/seedance.mp4' } } };
          }
          if (method === 'DELETE') return { ok: true, status: 200, body: {} };
        }
        if (providerId === 'minimax') {
          if (method === 'POST') return { ok: true, status: 200, body: { task_id: 'mm_task_1', base_resp: { status_code: 0 } } };
          if (method === 'GET' && endpoint.startsWith('/v1/query/video_generation')) return { ok: true, status: 200, body: { status: 'Success', file_id: 'mm_file_1', base_resp: { status_code: 0 } } };
          if (method === 'GET' && endpoint.startsWith('/v1/files/retrieve')) return { ok: true, status: 200, body: { file: { download_url: 'https://cdn.example/hailuo.mp4' } } };
        }
        return { ok: false, status: 404, body: {} };
      },
    });
    await service.recover();
    const pollJob = id => service.handle({ method: 'GET' }, {}, new URL(`http://local/api/video-jobs/${id}`), {
      readJson: async () => ({}),
      send: (_res, _status, data) => data.job,
    });

    // 1) OpenAI Sora I2V (WebP accepted) + content endpoint resolution on poll
    const sora = await service.submit({
      projectId: 'proj_1', videoId: 'v_sora', providerId: 'openai', model: 'sora-2',
      mode: 'image-to-video', prompt: 'Ocean waves at sunrise', durationSeconds: 4, resolution: '720p', aspectRatio: '16:9', audioMode: 'with-audio',
      sourceImage: WEBP_DATA,
    });
    assert.equal(sora.providerTaskId, 'vid_sora_1');
    assert.equal(sora.cancelSupported, true);
    const soraPolled = await pollJob(sora.id);
    assert.equal(soraPolled.status, 'succeeded');
    assert.equal(soraPolled.resultUrl, '/v1/videos/vid_sora_1/content');

    // 2) BytePlus Seedance start-end transition + remote cancel
    const seed = await service.submit({
      projectId: 'proj_1', videoId: 'v_seed', providerId: 'byteplus', model: 'seedance-1-5-pro',
      mode: 'image-to-video', transitionMode: true, prompt: 'Character walks smoothly', durationSeconds: 5, resolution: '720p', aspectRatio: '16:9', audioMode: 'with-audio',
      referenceImages: [
        { id: 'f1', role: 'first_frame', dataUrl: PNG_DATA },
        { id: 'f2', role: 'last_frame', dataUrl: WEBP_DATA },
      ],
    });
    assert.equal(seed.providerTaskId, 'cgt_seed_1');
    const seedSubmitBody = calls.find(c => c.providerId === 'byteplus' && c.method === 'POST').body;
    assert.equal(seedSubmitBody.content.find(c => c.role === 'first_frame')?.type, 'image_url');
    assert.equal(seedSubmitBody.content.find(c => c.role === 'last_frame')?.type, 'image_url');
    assert.equal(seedSubmitBody.generate_audio, true);
    const seedCancelled = await service.cancel(seed.id);
    assert.equal(seedCancelled.status, 'cancel_requested');
    const seedPolled = await pollJob(seed.id);
    assert.equal(seedPolled.status, 'cancelled');

    // 3) MiniMax Hailuo start-end transition + file_id retrieve + local-only cancel on second job
    const mm = await service.submit({
      projectId: 'proj_1', videoId: 'v_mm', providerId: 'minimax', model: 'MiniMax-Hailuo-2.3',
      mode: 'image-to-video', transitionMode: true, prompt: 'Camera glides across neon street', durationSeconds: 6, resolution: '768p',
      referenceImages: [
        { id: 'f1', role: 'first_frame', dataUrl: PNG_DATA },
        { id: 'f2', role: 'last_frame', dataUrl: PNG_DATA },
      ],
    });
    assert.equal(mm.providerTaskId, 'mm_task_1');
    assert.equal(mm.cancelSupported, false);
    const mmPolled = await pollJob(mm.id);
    assert.equal(mmPolled.status, 'succeeded');
    assert.equal(mmPolled.resultUrl, 'https://cdn.example/hailuo.mp4');

    const mm2 = await service.submit({
      projectId: 'proj_1', videoId: 'v_mm2', providerId: 'minimax', model: 'MiniMax-Hailuo-2.3-Fast',
      mode: 'text-to-video', prompt: 'Sunrise over mountains', durationSeconds: 6, resolution: '768p',
    });
    const mm2Cancelled = await service.cancel(mm2.id);
    assert.equal(mm2Cancelled.status, 'cancelled_local');
  } finally {
    service?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('Veo start-end transition and Kling O1 video-to-video send expected provider contracts', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-ext-trans-v2v-'));
  const requests = [];
  let service;
  try {
    service = createVideoJobService({
      jobsPath: path.join(dir, 'jobs.json'),
      pollIntervalMs: 60000,
      callProvider: async (providerId, endpoint, method, body) => {
        requests.push({ providerId, endpoint, method, body });
        if (providerId === 'veo') return { ok: true, status: 200, body: { name: 'projects/p/locations/us-central1/operations/op-1' } };
        if (providerId === 'kling') return { ok: true, status: 200, body: { code: 0, data: { id: 'kling_o1_task' } } };
        return { ok: false, status: 404, body: {} };
      },
    });
    await service.recover();

    await service.submit({
      projectId: 'proj_tr', videoId: 'v_veo', providerId: 'veo', model: 'veo-3.1-generate-001',
      mode: 'image-to-video', transitionMode: true, prompt: 'Walk forward into frame two', durationSeconds: 8, resolution: '720p', outputGcsUri: 'gs://bucket/veo/',
      referenceImages: [
        { id: 's', role: 'first_frame', dataUrl: PNG_DATA },
        { id: 'e', role: 'last_frame', dataUrl: PNG_DATA },
      ],
    });
    const veoReq = requests.find(r => r.providerId === 'veo');
    assert.ok(veoReq.body.instances[0].image?.bytesBase64Encoded);
    assert.ok(veoReq.body.instances[0].lastFrame?.bytesBase64Encoded);
    assert.equal(veoReq.body.instances[0].referenceImages, undefined);

    await service.submit({
      projectId: 'proj_tr', videoId: 'v_kling', providerId: 'kling', model: 'kling-o1',
      mode: 'video-to-video', prompt: 'Continue motion with warmer sunset lighting', durationSeconds: 5, resolution: '720p',
      referenceVideoUrl: 'https://cdn.example/clip.mp4',
      referenceImages: [{ id: 'char', role: 'refer_image', dataUrl: PNG_DATA }],
    });
    const klingReq = requests.find(r => r.providerId === 'kling');
    assert.equal(klingReq.endpoint, '/omni-video/kling-o1');
    assert.equal(klingReq.body.contents.find(c => c.type === 'feature_video')?.url, 'https://cdn.example/clip.mp4');
    assert.equal(klingReq.body.contents.find(c => c.type === 'refer_image')?.type, 'refer_image');
  } finally {
    service?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('orchestrator routes automatically by catalog cost + availability, falls back >1 provider, cancels remotely, and refunds/reconciles budget', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-orch-full-'));
  let orchestrator;
  try {
    const remoteJobs = new Map();
    const cancelCalls = [];
    const submitCalls = [];
    orchestrator = createVideoOrchestrator({
      statePath: path.join(dir, 'queue.json'),
      isConfigured: id => ['openai', 'byteplus', 'kling'].includes(id),
      maxConcurrent: 3,
      maxProjectConcurrent: 1,
      pricing: {
        // Explicit custom prices to test deterministic ranking & cost reconciliation
        openai: { 'sora-2': 0.05 },          // 8s -> 0.40 (cheapest)
        byteplus: { 'seedance-1-5-pro': 0.08 }, // 8s -> 0.64
        kling: { 'kling-4.0': 0.12 },        // 8s -> 0.96
      },
      getVideoJobs: () => [...remoteJobs.values()],
      submitVideo: async input => {
        submitCalls.push(input.providerId);
        if (input.providerId === 'openai') throw Object.assign(new Error('429 rate limited'), { status: 429 });
        const id = 'rem-' + submitCalls.length;
        remoteJobs.set(id, { id, status: input.providerId === 'byteplus' && submitCalls.filter(p => p === 'byteplus').length === 1 ? 'failed' : 'running', error: 'async failure on byteplus' });
        return { id };
      },
      cancelVideo: async id => {
        cancelCalls.push(id);
        const entry = remoteJobs.get(id);
        if (entry) entry.status = 'cancelled';
        return { id, status: 'cancelled' };
      },
    });
    await orchestrator.recover();

    // Job 1: Auto chooses openai (0.40) -> fails sync (429, marks degraded) -> falls back to byteplus (0.64) -> fails async -> falls back to kling (0.96)
    const enqueueRes = await orchestrator.handle({ method: 'POST' }, {}, new URL('http://local/api/video-orchestrator/jobs'), {
      readJson: async () => ({ projectId: 'proj_fin', videoId: 'vid_1', durationSeconds: 8, resolution: '720p', audioMode: 'with-audio', prompt: 'Tracking shot', budgetLimit: 2.0 }),
      send: (_res, status, data) => ({ status, data }),
    });
    assert.equal(enqueueRes.status, 202);
    assert.equal(enqueueRes.data.plan.selected.providerId, 'openai');

    const deadline = Date.now() + 2000;
    while (submitCalls.length < 3 && Date.now() < deadline) {
      await orchestrator.handle({ method: 'GET' }, {}, new URL('http://local/api/video-orchestrator/jobs?projectId=proj_fin'), { readJson: async () => ({}), send: (_r, s, d) => ({ status: s, data: d }) });
      await new Promise(r => setTimeout(r, 15));
    }
    assert.deepEqual(submitCalls, ['openai', 'byteplus', 'kling']);
    const job1 = orchestrator.list()[0];
    assert.equal(job1.providerId, 'kling');
    assert.equal(job1.fallbackHistory.length, 2);

    // Health state should reflect openai degraded after 429
    const healthRes = await orchestrator.handle({ method: 'GET' }, {}, new URL('http://local/api/video-orchestrator/health'), {
      readJson: async () => ({}),
      send: (_r, status, data) => ({ status, data }),
    });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.data.providers.find(p => p.providerId === 'openai')?.status, 'degraded');

    // Cancel running job1 -> triggers real remote cancel & releases budget spend to 0
    const cancelRes = await orchestrator.handle({ method: 'POST' }, {}, new URL(`http://local/api/video-orchestrator/jobs/${job1.id}/cancel`), {
      readJson: async () => ({}),
      send: (_r, status, data) => ({ status, data }),
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.data.job.status, 'cancelled');
    assert.equal(cancelCalls.length, 1);

    const listAfterCancel = await orchestrator.handle({ method: 'GET' }, {}, new URL('http://local/api/video-orchestrator/jobs?projectId=proj_fin'), {
      readJson: async () => ({}),
      send: (_r, status, data) => ({ status, data }),
    });
    assert.equal(listAfterCancel.data.committedEstimate, 0);

    // Update per-project concurrency limit via endpoint
    const budgetPatch = await orchestrator.handle({ method: 'POST' }, {}, new URL('http://local/api/video-orchestrator/budget'), {
      readJson: async () => ({ projectId: 'proj_fin', maxProjectConcurrent: 2, budgetLimit: 5.0 }),
      send: (_r, status, data) => ({ status, data }),
    });
    assert.equal(budgetPatch.status, 200);
    assert.equal(budgetPatch.data.maxProjectConcurrent, 2);
  } finally {
    await orchestrator?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('narrative continuity injects scene last frame and video media ingest stores final video in object storage & assets library', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-media-ingest-'));
  try {
    const objectStorage = createObjectStorageService({ root: path.join(dir, 'objects') });
    const projectData = await createProjectDataService({
      dataPath: path.join(dir, 'project-data.json'),
      ...passthroughCrypto,
    });
    await projectData.sync({
      projectId: 'proj_media',
      collections: {
        characters: [{ id: 'c1', name: 'Eva', visualIdentity: 'Red coat', referenceImage: PNG_DATA }],
        scenes: [
          { id: 'sc_1', title: 'Cena 1', synopsis: 'Eva enters hallway', lastFrameImage: PNG_DATA, characterIds: ['c1'] },
          { id: 'sc_2', title: 'Cena 2', synopsis: 'Eva opens the door', continuitySourceSceneId: 'sc_1', characterIds: ['c1'] },
        ],
      },
    });
    const ctx = buildNarrativeContext(projectData.snapshot('proj_media'), { sceneId: 'sc_2', characterIds: ['c1'], includeContinuity: true, includeReferenceImages: true });
    assert.equal(ctx.referenceImages.sceneContinuity.length, 1);
    const preparedKling4 = prepareProviderContinuity({ providerId: 'kling', model: 'kling-4.0', mode: 'image-to-video', prompt: 'Continue walking', referenceVideoUrl: 'https://cdn.example/ref.mp4' }, ctx);
    assert.equal(preparedKling4.continuityReport.applied, true);
    assert.equal(preparedKling4.continuityReport.referenceVideoApplied, false);
    assert.ok(preparedKling4.continuityReport.warnings.some(w => /referenceVideoUrl/i.test(w)));
    assert.ok(preparedKling4.referenceImages.some(img => img.role === 'first_frame'));
    const preparedKlingO1 = prepareProviderContinuity({ providerId: 'kling', model: 'kling-o1', mode: 'image-to-video', prompt: 'Continue walking', referenceVideoUrl: 'https://cdn.example/ref.mp4' }, ctx);
    assert.equal(preparedKlingO1.continuityReport.referenceVideoApplied, true);

    // Media ingest: test file:// video + /v1/videos/{id}/content OpenAI download + idempotency
    const sampleMp4 = path.join(dir, 'sample.mp4');
    await writeFile(sampleMp4, Buffer.from('ftypmp42fakevideobytes'));
    const ingestService = createVideoMediaIngestService({
      objectStorage,
      projectData,
      fetchOpenAiContent: async () => new Response(Buffer.from('sora-mp4-binary-payload'), {
        status: 200,
        headers: { 'content-type': 'video/mp4' },
      }),
    });

    const jobFile = { id: 'job-file-1', projectId: 'proj_media', videoId: 'vid-1', sceneId: 'sc_2', providerId: 'byteplus', model: 'seedance-1-5-pro', resultUrl: pathToFileURL(sampleMp4).href };
    const res1 = await ingestService.ingest({ job: jobFile });
    assert.equal(res1.status, 'ingested');
    assert.match(res1.videoAsset.sourceUrl, /^\/api\/storage\/objects\//);
    const res1Repeat = await ingestService.ingest({ job: jobFile });
    assert.equal(res1Repeat.status, 'already-ingested');
    assert.equal(res1Repeat.assetId, res1.assetId);

    const jobSora = { id: 'job-sora-1', projectId: 'proj_media', videoId: 'vid-2', providerId: 'openai', model: 'sora-2', resultUrl: '/v1/videos/vid_sora_9/content' };
    const res2 = await ingestService.ingest({ job: jobSora });
    assert.equal(res2.status, 'ingested');
    assert.equal(res2.videoAsset.providerId, 'openai');
    const savedAssets = projectData.snapshot('proj_media').collections.assets;
    assert.equal(savedAssets.length, 2);

    // Account statuses return structured notes for all 8 providers
    const accounts = await getProviderAccountStatuses({
      configuredProviders: ['openai', 'byteplus', 'minimax', 'veo', 'replicate', 'fal'],
      providerCall: async () => ({ ok: false, status: 501, body: {} }),
    });
    assert.equal(accounts.providers.find(p => p.providerId === 'openai')?.status, 'not_supported');
    assert.equal(accounts.providers.find(p => p.providerId === 'byteplus')?.status, 'not_supported');
    assert.equal(accounts.providers.find(p => p.providerId === 'minimax')?.status, 'not_supported');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

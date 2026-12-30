import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadStream, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createObjectStorageService } from './object-storage.mjs';
import { createProjectDataService } from './project-data.mjs';
import { createVideoPostProductionService } from './video-post-production.mjs';
import { createConsistencyChecker } from './consistency-checker.mjs';
import { buildNarrativeContext } from './narrative-context.mjs';
import { prepareProviderContinuity } from './provider-continuity.mjs';
import { createAgentExecutionService } from './agent-execution-service.mjs';

const run = (cmd, args) => new Promise((resolve, reject) => {
  const child = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '', stdout = '';
  child.stdout.on('data', d => { stdout += d; });
  child.stderr.on('data', d => { stderr += d; });
  child.on('error', reject);
  child.on('close', code => code === 0 ? resolve({ stdout, stderr }) : reject(new Error(stderr || `${cmd} exited ${code}`)));
});

const probeAudio = async file => {
  const { stdout } = await run(process.env.FFPROBE_PATH || 'ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration:stream=codec_type,sample_rate,channels,width,height', '-of', 'json', file,
  ]);
  return JSON.parse(stdout);
};

test('end-to-end local flow: continuity -> mixed narration/music FFmpeg render (duration=0 full track) -> Short 9:16 -> consistency check', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'multiai-e2e-'));
  try {
    const objectStorage = createObjectStorageService({ root: path.join(dir, 'storage') });
    const projectData = await createProjectDataService({
      dataPath: path.join(dir, 'project-data.json'),
      encryptData: value => value,
      decryptData: value => value,
    });
    const post = createVideoPostProductionService({ objectStorage, outputDir: path.join(dir, 'renders') });
    const checker = createConsistencyChecker({ objectStorage, projectData });

    const png = 'data:image/png;base64,' + Buffer.from('frame-ref').toString('base64');
    await projectData.sync({
      projectId: 'e2e_proj',
      collections: {
        projects: [{ id: 'e2e_proj', title: 'Curta E2E', referenceImage: png, referenceImageAnalysis: 'Paleta fria azulada com névoa suave.' }],
        characters: [{ id: 'char_1', name: 'Lia', appearance: 'Olhos castanhos', bodyDescription: 'Estatura média', wardrobe: 'Casaco verde', referenceImage: png }],
        scenes: [{ id: 'scene_1', title: 'Abertura', synopsis: 'Lia caminha na chuva', characterIds: ['char_1'] }],
      },
    });

    const ctx = buildNarrativeContext(projectData.snapshot('e2e_proj'), { sceneId: 'scene_1', characterIds: ['char_1'] });
    const prepared = prepareProviderContinuity({ providerId: 'kling', model: 'kling-4.0', mode: 'image-to-video', prompt: 'Lia abre a porta.' }, ctx);
    assert.equal(prepared.continuityReport.applied, true);
    assert.match(prepared.prompt, /Paleta fria azulada/);
    assert.equal(prepared.continuityReport.characterIdentityReadiness[0].status, 'complete');

    // Generate two short clips (one with 44.1kHz stereo audio, one silent) + 24kHz mono narration + 44.1kHz stereo music
    const clipA = path.join(dir, 'clip-a.mp4');
    const clipB = path.join(dir, 'clip-b.mp4');
    const narration = path.join(dir, 'narration.wav');
    const music = path.join(dir, 'music.wav');
    const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';

    await run(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'color=c=navy:s=640x360:d=1.5:r=24', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=1.5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clipA]);
    await run(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'color=c=teal:s=640x360:d=1.5:r=24', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clipB]);
    await run(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=24000:duration=1.8', '-ac', '1', narration]);
    await run(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=44100:duration=2.4', '-ac', '2', music]);

    const storedA = await objectStorage.put(createReadStream(clipA), { projectId: 'e2e_proj', objectId: 'clip_a', filename: 'clip-a.mp4', mimeType: 'video/mp4' });
    const storedB = await objectStorage.put(createReadStream(clipB), { projectId: 'e2e_proj', objectId: 'clip_b', filename: 'clip-b.mp4', mimeType: 'video/mp4' });
    const storedNarr = await objectStorage.put(createReadStream(narration), { projectId: 'e2e_proj', objectId: 'narr_1', filename: 'narration.wav', mimeType: 'audio/wav' });
    const storedMusic = await objectStorage.put(createReadStream(music), { projectId: 'e2e_proj', objectId: 'music_1', filename: 'music.wav', mimeType: 'audio/wav' });

    const rendered = await post.render({
      projectId: 'e2e_proj',
      format: '720p',
      fps: 24,
      preset: 'ultrafast',
      crf: 24,
      clips: [
        { id: 'c1', videoId: 'v1', objectId: storedA.id, duration: 1.5, trimStart: 0, transition: 'cut', audioGain: 100 },
        { id: 'c2', videoId: 'v2', objectId: storedB.id, duration: 1.5, trimStart: 0, transition: 'fade', transitionSeconds: 0.4, audioGain: 100 },
      ],
      audioTracks: [
        // Regression test: duration 0 must play full file (1.8s), NOT clamp to 0.05s!
        { id: 't1', assetId: storedNarr.id, kind: 'narration', startAt: 0, duration: 0, gain: 110, fadeIn: 0.1, fadeOut: 0.1 },
        { id: 't2', assetId: storedMusic.id, kind: 'music', startAt: 0.2, duration: 0, gain: 50, fadeIn: 0.2, fadeOut: 0.2 },
      ],
      visualEdits: [],
    });

    assert.equal(rendered.audioPresent, true);
    assert.equal(rendered.width, 1280);
    assert.equal(rendered.height, 720);
    const renderedObj = await objectStorage.get('e2e_proj', rendered.storageObjectId);
    const renderedProbe = await probeAudio(renderedObj.path);
    const audioStream = renderedProbe.streams.find(s => s.codec_type === 'audio');
    assert.ok(audioStream);
    assert.equal(Number(audioStream.sample_rate), 48000);
    assert.equal(Number(audioStream.channels), 2);
    assert.ok(Number(renderedProbe.format.duration) >= 2.4);

    const shortBatch = await post.extractShortsBatch({
      projectId: 'e2e_proj',
      objectId: rendered.storageObjectId,
      resolution: '540p',
      framing: 'blur',
      fps: 24,
      segments: [{ title: 'Short E2E', startSeconds: 0.2, endSeconds: 1.4 }],
    });
    assert.equal(shortBatch.succeeded, 1);
    assert.equal(shortBatch.failed, 0);
    assert.equal(shortBatch.results[0].width, 540);
    assert.equal(shortBatch.results[0].height, 960);
    assert.equal(shortBatch.results[0].audioPresent, true);

    const report = await checker.check('e2e_proj');
    assert.equal(report.storage.missingBinaries, 0);
    assert.equal(report.media.brokenStorageRefs, 0);
    assert.equal(report.references.danglingReferences, 0);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('agent execution service emits real-time events for tool approvals and execution updates', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'multiai-sse-'));
  try {
    let turn = 0;
    const events = [];
    const service = createAgentExecutionService({
      filePath: path.join(dir, 'executions.json'),
      adapter: {
        request: async () => {
          turn++;
          if (turn === 1) {
            return {
              choices: [{
                message: {
                  role: 'assistant',
                  tool_calls: [{ id: 'c1', type: 'function', function: { name: 'scene_update', arguments: JSON.stringify({ sceneId: 's1', title: 'Nova Cena' }) } }],
                },
              }],
            };
          }
          return { choices: [{ message: { role: 'assistant', content: 'Concluído.' } }] };
        },
      },
      tools: [{
        id: 'scene.update',
        name: 'scene_update',
        description: 'Atualiza cena',
        permission: 'storyboard:write',
        approvalRequired: true,
        parameters: { type: 'object', properties: { sceneId: { type: 'string' }, title: { type: 'string' } }, required: ['sceneId'], additionalProperties: false },
        execute: async ({ input }) => ({ updated: true, sceneId: input.sceneId }),
      }],
      authorize: async () => true,
    });
    const unsubscribe = service.subscribe(event => events.push(event));
    const started = await service.start({
      actorId: 'admin-session',
      agentId: 'default',
      projectId: 'p1',
      providerId: 'openai',
      model: 'gpt-4o-mini',
      allowedToolIds: ['scene.update'],
      messages: [{ role: 'user', content: 'Atualize s1' }],
    });
    assert.equal(started.status, 'pending_approval');
    const approvalId = started.pendingCalls[0].approvalId;
    assert.ok(events.length >= 2);
    const beforeApprove = events.length;

    const resumed = await service.decideApproval({ approvalId, actorId: 'admin-session', decision: 'approve' });
    assert.equal(resumed.status, 'completed');
    assert.equal(resumed.finalAnswer, 'Concluído.');
    assert.ok(events.length > beforeApprove);
    unsubscribe();
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

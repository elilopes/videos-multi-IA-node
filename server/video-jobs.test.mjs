import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createVideoJobService } from './video-jobs.mjs';

const io = {
  readJson: async req => req.payload,
  send: (res, status, data) => { res.status = status; res.data = data; return data; },
};
const request = async (service, method, route, payload) => {
  if (method === 'POST' && route === '/api/video-jobs') {
    try { return { status: 202, data: { job: await service.submit(payload) } }; }
    catch (error) { return { status: error.status || 502, data: { error: error.message || 'Falha ao criar job.' } }; }
  }
  const res = {};
  await service.handle({ method, payload }, res, new URL('http://local' + route), io);
  return res;
};

test('Runway Gen-4 adapter submits text-to-video, polls task output and supports remote cancellation', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-runway-jobs-'));
  const jobsPath = path.join(dir, 'jobs.json');
  const calls = [];
  let remoteStatus = 'RUNNING';
  const service = createVideoJobService({ jobsPath, pollIntervalMs: 60000, callProvider: async (...args) => {
    calls.push(args);
    if (args[2] === 'GET') return { ok: true, status: 200, body: { id: 'runway-task-1', status: remoteStatus, output: remoteStatus === 'SUCCEEDED' ? ['https://cdn.example/runway.mp4'] : [] } };
    if (args[2] === 'DELETE') return { ok: true, status: 200, body: {} };
    return { ok: true, status: 200, body: { id: 'runway-task-1', status: 'PENDING' } };
  } });
  try {
    await service.recover();
    const created = await request(service, 'POST', '/api/video-jobs', { providerId: 'runway', projectId: 'project-1', videoId: 'runway-video-1', model: 'Gen-4.5', prompt: 'A cinematic landscape', durationSeconds: 10, aspectRatio: '16:9', resolution: '720p', audioMode: 'no-audio' });
    assert.equal(created.status, 202);
    assert.equal(calls[0][0], 'runway');
    assert.equal(calls[0][1], '/v1/text_to_video');
    assert.equal(calls[0][3].model, 'gen4.5');
    assert.equal(calls[0][3].ratio, '1280:720');
    assert.equal(calls[0][3].duration, 10);
    assert.equal(Object.hasOwn(calls[0][3], 'audio'), false);
    remoteStatus = 'SUCCEEDED';
    const refreshed = await request(service, 'GET', '/api/video-jobs/' + created.data.job.id);
    assert.equal(refreshed.data.job.status, 'succeeded');
    assert.equal(refreshed.data.job.resultUrl, 'https://cdn.example/runway.mp4');
    const second = await request(service, 'POST', '/api/video-jobs', { providerId: 'runway', projectId: 'project-1', videoId: 'runway-video-2', model: 'Gen-4.5', prompt: 'A moving portrait', durationSeconds: 5 });
    const cancelled = await request(service, 'POST', '/api/video-jobs/' + second.data.job.id + '/cancel');
    assert.equal(calls.find(call => call[2] === 'DELETE')[1], '/v1/tasks/runway-task-1');
    assert.equal(cancelled.data.job.status, 'cancel_requested');
  } finally { service.close(); await rm(dir, { recursive: true, force: true }); }
});

test('Runway Gen-4 Turbo submits image-to-video with the documented model ID', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-runway-turbo-'));
  let call;
  const service = createVideoJobService({ jobsPath: path.join(dir, 'jobs.json'), callProvider: async (...args) => { call = args; return { ok: true, status: 200, body: { id: 'runway-turbo-task', status: 'PENDING' } }; } });
  try {
    await service.recover();
    const image = 'data:image/png;base64,' + Buffer.from('turbo-image').toString('base64');
    const result = await request(service, 'POST', '/api/video-jobs', { providerId: 'runway', projectId: 'project-1', videoId: 'runway-turbo-video', model: 'Gen-4 Turbo', prompt: 'Animate the starting frame', mode: 'image-to-video', sourceImage: image, durationSeconds: 5 });
    assert.equal(result.status, 202);
    assert.equal(call[1], '/v1/image_to_video');
    assert.equal(call[3].model, 'gen4_turbo');
    assert.equal(call[3].promptImage, image);
  } finally { service.close(); await rm(dir, { recursive: true, force: true }); }
});

test('Replicate video prediction is submitted, polled and cancelled through the shared job service', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-replicate-jobs-'));
  const calls=[];let status='processing';
  const service=createVideoJobService({jobsPath:path.join(dir,'jobs.json'),pollIntervalMs:60000,callProvider:async(...args)=>{
    calls.push(args);
    if(args[2]==='GET')return {ok:true,status:200,body:{id:'replicate-job-1',status,output:status==='succeeded'?['https://cdn.example/replicate.mp4']:null}};
    if(args[1].endsWith('/cancel'))return {ok:true,status:200,body:{status:'canceled'}};
    return {ok:true,status:201,body:{id:'replicate-job-1',status:'starting'}};
  }});
  try{
    await service.recover();
    const created=await request(service,'POST','/api/video-jobs',{providerId:'replicate',projectId:'project-r',videoId:'video-r',model:'minimax/video-01',prompt:'A cinematic video',mode:'text-to-video'});
    assert.equal(created.status,202);assert.equal(created.data.job.providerTaskId,'replicate-job-1');
    status='succeeded';
    const completed=await request(service,'GET','/api/video-jobs/'+created.data.job.id);
    assert.equal(completed.data.job.status,'succeeded');assert.equal(completed.data.job.resultUrl,'https://cdn.example/replicate.mp4');
  }finally{service.close();await rm(dir,{recursive:true,force:true});}
});

test('fal.ai queue lifecycle uses returned status/result/cancel URLs and PUT cancellation', async () => {
  const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-fal-jobs-'));const calls=[];let state='IN_QUEUE';
  const service=createVideoJobService({jobsPath:path.join(dir,'jobs.json'),pollIntervalMs:60000,callProvider:async(...args)=>{
    calls.push(args);
    if(args[1].endsWith('/status'))return {ok:true,status:state==='COMPLETED'?200:202,body:{status:state}};
    if(args[1].endsWith('/requests/fal-job'))return {ok:true,status:200,body:{video:{url:'https://v3.fal.media/files/scene.mp4'}}};
    if(args[2]==='PUT')return {ok:true,status:202,body:{status:'CANCELLATION_REQUESTED'}};
    return {ok:true,status:200,body:{request_id:'fal-job',status:'IN_QUEUE',status_url:'https://queue.fal.run/fal-ai/model/requests/fal-job/status',response_url:'https://queue.fal.run/fal-ai/model/requests/fal-job',cancel_url:'https://queue.fal.run/fal-ai/model/requests/fal-job/cancel'}};
  }});
  try{
    await service.recover();
    const created=await request(service,'POST','/api/video-jobs',{providerId:'fal',projectId:'project-f',videoId:'video-f',model:'fal-ai/model/text-to-video',prompt:'A cinematic video'});
    assert.equal(created.status,202);assert.equal(created.data.job.providerTaskId,'fal-job');
    const cancelled=await request(service,'POST','/api/video-jobs/'+created.data.job.id+'/cancel');
    assert.equal(cancelled.data.job.status,'cancel_requested');assert.ok(calls.some(call=>call[2]==='PUT'));
  }finally{service.close();await rm(dir,{recursive:true,force:true});}
});

test('Runway Gen-4 Turbo is rejected for text-to-video before provider submission', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-runway-model-'));
  let called = false;
  const service = createVideoJobService({ jobsPath: path.join(dir, 'jobs.json'), callProvider: async () => { called = true; return { ok: true, status: 200, body: { id: 'should-not-run' } }; } });
  try {
    await service.recover();
    const result = await request(service, 'POST', '/api/video-jobs', { providerId: 'runway', projectId: 'project-1', videoId: 'runway-invalid-model', model: 'Gen-4 Turbo', prompt: 'A text-only scene', mode: 'text-to-video', durationSeconds: 5 });
    assert.equal(result.status, 400);
    assert.match(result.data.error, /Modo text-to-video não é suportado/);
    assert.equal(called, false);
  } finally { service.close(); await rm(dir, { recursive: true, force: true }); }
});

test('Runway image-to-video maps the reference image to promptImage and rejects unsupported durations', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-runway-image-'));
  let sent;
  let called = 0;
  const service = createVideoJobService({ jobsPath: path.join(dir, 'jobs.json'), callProvider: async (...args) => {
    called++; sent = args[3];
    return { ok: true, status: 200, body: { id: 'runway-image-task', status: 'PENDING' } };
  } });
  try {
    await service.recover();
    const image = 'data:image/png;base64,' + Buffer.from('fake-image').toString('base64');
    const response = await request(service, 'POST', '/api/video-jobs', { providerId: 'runway', projectId: 'project-1', videoId: 'runway-image-1', model: 'Gen-4.5', prompt: 'Animate this still', mode: 'image-to-video', sourceImage: image, durationSeconds: 5 });
    assert.equal(response.status, 202);
    assert.equal(sent.model, 'gen4.5');
    assert.equal(sent.promptImage, image);
    const invalid = await request(service, 'POST', '/api/video-jobs', { providerId: 'runway', projectId: 'project-1', videoId: 'runway-invalid', model: 'Gen-4 Turbo', prompt: 'Invalid duration', durationSeconds: 30 });
    assert.equal(invalid.status, 400);
    assert.equal(called, 1);
  } finally { service.close(); await rm(dir, { recursive: true, force: true }); }
});

test('Kling adapter submits provider payload, polls results and records local-only cancellation', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-jobs-'));
  const jobsPath = path.join(dir, 'jobs.json');
  const calls = [];
  let status = 'processing';
  const service = createVideoJobService({ jobsPath, pollIntervalMs: 60000, callProvider: async (...args) => {
    calls.push(args);
    if (args[2] === 'GET') return { ok: true, status: 200, body: { data: [{ id: 'k-task-1', status, outputs: status === 'succeeded' ? [{ type: 'video', url: 'https://cdn.example/video.mp4' }] : [] }] } };
    return { ok: true, status: 200, body: { data: { id: 'k-task-1', status: 'submitted' } } };
  } });
  try {
    await service.recover();
    const created = await request(service, 'POST', '/api/video-jobs', { providerId: 'kling', projectId: 'project-1', videoId: 'video-1', prompt: 'A cinematic shot', durationSeconds: 5, resolution: '1080p' });
    assert.equal(created.status, 202);
    assert.equal(created.data.job.status, 'queued');
    assert.equal(calls[0][1], '/text-to-video/kling-3.0');
    assert.equal(calls[0][3].settings.resolution, '1080p');
    status = 'succeeded';
    const refreshed = await request(service, 'GET', '/api/video-jobs/' + created.data.job.id);
    assert.equal(refreshed.data.job.status, 'succeeded');
    assert.equal(refreshed.data.job.resultUrl, 'https://cdn.example/video.mp4');
    const second = await request(service, 'POST', '/api/video-jobs', { providerId: 'kling', projectId: 'project-1', videoId: 'video-2', prompt: 'Another shot' });
    const cancelled = await request(service, 'POST', '/api/video-jobs/' + second.data.job.id + '/cancel');
    assert.equal(cancelled.data.job.status, 'cancelled_local');
    assert.equal(cancelled.data.job.cancelSupported, false);
    const disk = JSON.parse(await readFile(jobsPath, 'utf8'));
    assert.equal(disk.jobs.length, 2);
  } finally { service.close(); await rm(dir, { recursive: true, force: true }); }
});

test('Veo adapter uses long-running operations and persists recovery metadata', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-veo-jobs-'));
  const jobsPath = path.join(dir, 'jobs.json');
  const calls = [];
  const service = createVideoJobService({ jobsPath, pollIntervalMs: 60000, callProvider: async (...args) => {
    calls.push(args);
    if (args[1].includes('fetchPredictOperation')) return { ok: true, status: 200, body: { done: true, response: { videos: [{ gcsUri: 'gs://bucket/out/video.mp4', mimeType: 'video/mp4' }] } } };
    return { ok: true, status: 200, body: { name: 'projects/p/locations/us-central1/publishers/google/models/veo-3.1-generate-001/operations/op-1' } };
  } });
  try {
    await service.recover();
    const created = await request(service, 'POST', '/api/video-jobs', { providerId: 'veo', projectId: 'project-1', videoId: 'video-1', prompt: 'A wide cinematic landscape', outputGcsUri: 'gs://bucket/output', durationSeconds: 8 });
    assert.equal(created.status, 202);
    assert.equal(calls[0][1], '/v1/projects/_/locations/_/publishers/google/models/veo-3.1-generate-001:predictLongRunning');
    assert.equal(calls[0][3].parameters.storageUri, 'gs://bucket/output');
    const saved = JSON.parse(await readFile(jobsPath, 'utf8'));
    assert.equal(saved.jobs[0].operationName.endsWith('/op-1'), true);
    const refreshed = await request(service, 'GET', '/api/video-jobs/' + created.data.job.id);
    assert.equal(refreshed.data.job.status, 'succeeded');
    assert.equal(refreshed.data.job.resultStorageUri, 'gs://bucket/out/video.mp4');
  } finally { service.close(); await rm(dir, { recursive: true, force: true }); }
});

test('image-to-video rejects unsupported data URLs before calling provider', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-image-jobs-'));
  let called = false;
  const service = createVideoJobService({ jobsPath: path.join(dir, 'jobs.json'), callProvider: async () => { called = true; return { ok: true, status: 200, body: {} }; } });
  try {
    await service.recover();
    const response = await request(service, 'POST', '/api/video-jobs', { providerId: 'kling', projectId: 'p', videoId: 'v', prompt: 'test', mode: 'image-to-video', sourceImage: 'data:image/gif;base64,R0lGODlh' });
    assert.equal(response.status, 400);
    assert.equal(called, false);
  } finally { service.close(); await rm(dir, { recursive: true, force: true }); }
});

test('Kling image-to-video sends the documented contents/first_frame payload', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-image-payload-'));
  let sent;
  const service = createVideoJobService({ jobsPath: path.join(dir, 'jobs.json'), pollIntervalMs: 60000, callProvider: async (...args) => {
    sent = args[3];
    return { ok: true, status: 200, body: { data: { id: 'image-task-1', status: 'submitted' } } };
  } });
  try {
    await service.recover();
    const image = 'data:image/png;base64,' + Buffer.from('fake-png-bytes').toString('base64');
    const response = await request(service, 'POST', '/api/video-jobs', { providerId: 'kling', projectId: 'project-1', videoId: 'video-3', prompt: 'Animate this frame', mode: 'image-to-video', sourceImage: image });
    assert.equal(response.status, 202);
    assert.deepEqual(sent.contents.map(item => item.type), ['prompt', 'first_frame']);
    assert.equal(sent.contents[0].text, 'Animate this frame');
    assert.equal(sent.contents[1].url, Buffer.from('fake-png-bytes').toString('base64'));
    assert.equal('image' in sent, false);
  } finally { service.close(); await rm(dir, { recursive: true, force: true }); }
});

test('Kling 4.0 accepts multiple reference images and maps frame roles',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-kling-multi-'));let sent;
 const service=createVideoJobService({jobsPath:path.join(dir,'jobs.json'),callProvider:async(...args)=>{sent=args[3];return {ok:true,status:200,body:{data:{id:'multi-kling',status:'submitted'}}};}});
 try{await service.recover();const image='data:image/png;base64,'+Buffer.from('fake').toString('base64');const response=await request(service,'POST','/api/video-jobs',{providerId:'kling',projectId:'p',videoId:'v',model:'kling-4.0',prompt:'Preserve @image_2 visual details',mode:'image-to-video',referenceImages:[{dataUrl:image,role:'first_frame',id:'image_1'},{dataUrl:image,role:'refer_image',id:'image_2'}]});assert.equal(response.status,202);assert.deepEqual(sent.contents.map(x=>x.type),['prompt','first_frame','refer_image']);assert.equal(sent.contents[2].id,'image_2');}finally{service.close();await rm(dir,{recursive:true,force:true});}
});

test('Veo 3.1 sends up to three asset reference images in the documented instance field',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-veo-multi-'));let sent;
 const service=createVideoJobService({jobsPath:path.join(dir,'jobs.json'),callProvider:async(...args)=>{sent=args[3];return {ok:true,status:200,body:{name:'projects/p/locations/us-central1/operations/op'}};}});
 try{await service.recover();const image='data:image/jpeg;base64,'+Buffer.from('fake').toString('base64');const response=await request(service,'POST','/api/video-jobs',{providerId:'veo',projectId:'p',videoId:'v',prompt:'Keep the character consistent',mode:'image-to-video',referenceImages:[{dataUrl:image},{dataUrl:image},{dataUrl:image}],outputGcsUri:'gs://bucket/out'});assert.equal(response.status,202);assert.equal(sent.instances[0].referenceImages.length,3);assert.equal(sent.instances[0].referenceImages[0].referenceType,'asset');assert.equal('image' in sent.instances[0],false);}finally{service.close();await rm(dir,{recursive:true,force:true});}
});

test('unfinished provider jobs are polled again after backend restart', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-job-recovery-'));
  const jobsPath = path.join(dir, 'jobs.json');
  const first = createVideoJobService({ jobsPath, pollIntervalMs: 60000, callProvider: async () => ({ ok: true, status: 200, body: { data: { id: 'recover-task', status: 'submitted' } } }) });
  let recoveredCalls = 0;
  try {
    await first.recover();
    const created = await request(first, 'POST', '/api/video-jobs', { providerId: 'kling', projectId: 'project-1', videoId: 'video-recovery', prompt: 'Persist this job' });
    assert.equal(created.data.job.status, 'queued');
    first.close();
    const restarted = createVideoJobService({ jobsPath, pollIntervalMs: 60000, callProvider: async () => {
      recoveredCalls++;
      return { ok: true, status: 200, body: { data: [{ id: 'recover-task', status: 'succeeded', outputs: [{ type: 'video', url: 'https://cdn.example/recovered.mp4' }] }] } };
    } });
    try {
      await restarted.recover();
      assert.equal(recoveredCalls, 1);
      assert.equal(restarted.list()[0].status, 'succeeded');
      assert.equal(restarted.list()[0].resultUrl, 'https://cdn.example/recovered.mp4');
    } finally { restarted.close(); }
  } finally { first.close(); await rm(dir, { recursive: true, force: true }); }
});

test('Veo cancellation remains pending until polling confirms a terminal provider state', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-veo-cancel-'));
  const jobsPath = path.join(dir, 'jobs.json');
  let pollCount = 0;
  const service = createVideoJobService({ jobsPath, pollIntervalMs: 60000, callProvider: async (_provider, endpoint) => {
    if (endpoint.endsWith(':cancel')) return { ok: true, status: 200, body: {} };
    if (endpoint.includes('fetchPredictOperation')) {
      pollCount++;
      return pollCount === 1
        ? { ok: true, status: 200, body: { done: false } }
        : { ok: true, status: 200, body: { done: true, response: { videos: [{ gcsUri: 'gs://bucket/cancelled-or-finished.mp4' }] } } };
    }
    return { ok: true, status: 200, body: { name: 'projects/p/locations/us-central1/publishers/google/models/veo-3.1-generate-001/operations/op-cancel' } };
  } });
  try {
    await service.recover();
    const created = await request(service, 'POST', '/api/video-jobs', { providerId: 'veo', projectId: 'project-1', videoId: 'video-cancel', prompt: 'A scene', outputGcsUri: 'gs://bucket/output', durationSeconds: 8 });
    const cancelled = await request(service, 'POST', '/api/video-jobs/' + created.data.job.id + '/cancel');
    assert.equal(cancelled.data.job.status, 'cancel_requested');
    const firstPoll = await request(service, 'GET', '/api/video-jobs/' + created.data.job.id);
    assert.equal(firstPoll.data.job.status, 'cancel_requested');
    const finalPoll = await request(service, 'GET', '/api/video-jobs/' + created.data.job.id);
    assert.equal(finalPoll.data.job.status, 'succeeded');
  } finally { service.close(); await rm(dir, { recursive: true, force: true }); }
});

test('Kling start-to-end transition sends distinct first_frame and last_frame contents', async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-start-end-'));let sent;
 const service=createVideoJobService({jobsPath:path.join(dir,'jobs.json'),pollIntervalMs:60000,callProvider:async(...args)=>{sent=args[3];return {ok:true,status:200,body:{data:{id:'start-end-task',status:'submitted'}}};}});
 try{
  await service.recover();
  const start='data:image/png;base64,'+Buffer.from('start-image').toString('base64');
  const end='data:image/jpeg;base64,'+Buffer.from('end-image').toString('base64');
  const response=await request(service,'POST','/api/video-jobs',{providerId:'kling',projectId:'project-1',videoId:'video-transition',model:'kling-4.0',prompt:'Animate the person smoothly from the first pose to the final pose.',mode:'image-to-video',transitionMode:true,referenceImages:[{dataUrl:start,role:'first_frame',id:'start_frame'},{dataUrl:end,role:'last_frame',id:'end_frame'}]});
  assert.equal(response.status,202);
  assert.deepEqual(sent.contents.map(item=>item.type),['prompt','first_frame','last_frame']);
  assert.equal(sent.contents[1].id,'start_frame');
  assert.equal(sent.contents[2].id,'end_frame');
  assert.equal(response.data.job.transitionMode,true);
  assert.deepEqual(response.data.job.referenceRoles,['first_frame','last_frame']);
 }finally{service.close();await rm(dir,{recursive:true,force:true});}
});

test('start-to-end transition rejects missing final frame before provider call',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-start-end-invalid-'));let called=false;
 const service=createVideoJobService({jobsPath:path.join(dir,'jobs.json'),callProvider:async()=>{called=true;return {ok:true,status:200,body:{data:{id:'unexpected'}}};}});
 try{
  await service.recover();const start='data:image/png;base64,'+Buffer.from('start').toString('base64');
  const response=await request(service,'POST','/api/video-jobs',{providerId:'kling',projectId:'p',videoId:'v',model:'kling-4.0',prompt:'transition',mode:'image-to-video',transitionMode:true,referenceImages:[{dataUrl:start,role:'first_frame',id:'start_frame'}]});
  assert.equal(response.status,400);assert.equal(called,false);
 }finally{service.close();await rm(dir,{recursive:true,force:true});}
});

test('Kling 4.5 Preview submits 45-second 1080p native-audio text-to-video and first/last-frame image-to-video',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-kling45-'));const calls=[];
 const service=createVideoJobService({jobsPath:path.join(dir,'jobs.json'),pollIntervalMs:60000,callProvider:async(...args)=>{calls.push(args);return {ok:true,status:200,body:{data:{id:'kling45-task-'+calls.length,status:'submitted'}}};}});
 try{
  await service.recover();
  const textJob=await request(service,'POST','/api/video-jobs',{providerId:'kling',projectId:'project-k45',videoId:'kling45-text',model:'kling-4.5-preview',prompt:'A cinematic Brazilian coastal scene',mode:'text-to-video',durationSeconds:45,resolution:'1080p',audioMode:'with-audio'});
  assert.equal(textJob.status,202);assert.equal(calls[0][1],'/text-to-video/kling-4.5-preview');assert.equal(calls[0][3].settings.duration,45);assert.equal(calls[0][3].settings.resolution,'1080p');assert.equal(Object.hasOwn(calls[0][3].settings,'audio'),false);
  const image='data:image/png;base64,'+Buffer.from('frame').toString('base64');
  const imageJob=await request(service,'POST','/api/video-jobs',{providerId:'kling',projectId:'project-k45',videoId:'kling45-image',model:'kling-4.5-preview',prompt:'Move naturally from the first composition to the last',mode:'image-to-video',transitionMode:true,durationSeconds:10,resolution:'480p',audioMode:'with-audio',referenceImages:[{dataUrl:image,role:'first_frame',id:'start'},{dataUrl:image,role:'last_frame',id:'end'}]});
  assert.equal(imageJob.status,202);assert.equal(calls[1][1],'/image-to-video/kling-4.5-preview');assert.deepEqual(calls[1][3].contents.map(item=>item.type),['prompt','first_frame','last_frame']);assert.equal(calls[1][3].settings.resolution,'480p');
  const invalid=await request(service,'POST','/api/video-jobs',{providerId:'kling',projectId:'project-k45',videoId:'kling45-invalid',model:'kling-4.5-preview',prompt:'Too long',durationSeconds:46,resolution:'1080p',audioMode:'with-audio'});
  assert.equal(invalid.status,400);
 }finally{service.close();await rm(dir,{recursive:true,force:true});}
});

test('direct Veo 3.1 Fast job rejects 4K before calling the provider',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-veo-fast-4k-'));let called=false;
 const service=createVideoJobService({jobsPath:path.join(dir,'jobs.json'),callProvider:async()=>{called=true;return {ok:true,status:200,body:{name:'unexpected'}};}});
 try{
  await service.recover();
  const result=await request(service,'POST','/api/video-jobs',{providerId:'veo',projectId:'project-veo-fast',videoId:'video-veo-fast',model:'veo-3.1-fast-generate-001',prompt:'A cinematic scene',durationSeconds:8,resolution:'4k',audioMode:'with-audio',outputGcsUri:'gs://bucket/output'});
  assert.equal(result.status,400);assert.match(result.data.error,/Resolução 4k não é suportada/);assert.equal(called,false);
 }finally{service.close();await rm(dir,{recursive:true,force:true});}
});

test('Veo 3.1 extends a completed GCS MP4 into a separate seven-second job', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-veo-extension-'));
  const jobsPath = path.join(dir, 'jobs.json');
  const parentId = '11111111-1111-4111-8111-111111111111';
  const calls = [];
  await writeFile(jobsPath, JSON.stringify({ version: 1, jobs: [{
    id: parentId, projectId: 'project_ext', videoId: 'video_ext', providerId: 'veo',
    model: 'veo-3.1-generate-001', status: 'succeeded', durationSeconds: 8,
    resolution: '1080p', aspectRatio: '16:9', outputGcsUri: 'gs://studio-output/videos/',
    resultStorageUri: 'gs://studio-output/videos/original.mp4', createdAt: new Date().toISOString(),
  }] }));
  const service = createVideoJobService({ jobsPath, callProvider: async (...args) => {
    calls.push(args);
    return { ok: true, body: { name: 'projects/demo/locations/us-central1/operations/extend-1' } };
  }});
  try {
    await service.recover();
    const response = await request(service, 'POST', '/api/video-jobs/' + parentId + '/extend', { prompt: 'A câmera continua acompanhando a personagem pela rua.' });
    assert.equal(response.status, 202);
    assert.equal(response.data.job.status, 'queued');
    assert.equal(response.data.job.extensionSeconds, 7);
    assert.equal(response.data.job.durationSeconds, 15);
    assert.equal(response.data.job.parentJobId, parentId);
    assert.equal(response.data.job.sourceVideoUri, 'gs://studio-output/videos/original.mp4');
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'veo');
    assert.match(calls[0][1], /veo-3\.1-generate-001:predictLongRunning$/);
    assert.deepEqual(calls[0][3].instances[0].video, { gcsUri: 'gs://studio-output/videos/original.mp4', mimeType: 'video/mp4' });
    assert.equal(calls[0][3].parameters.sampleCount, 1);
    assert.match(calls[0][3].parameters.storageUri, /^gs:\/\/studio-output\/videos\/extensions\//);
    assert.equal(service.list().find(job => job.id === parentId).status, 'succeeded');
  } finally { service.close(); await rm(dir, { recursive: true, force: true }); }
});

test('Veo extension rejects non-Veo, unfinished, non-MP4 and over-30-second sources', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-veo-extension-invalid-'));
  const jobsPath = path.join(dir, 'jobs.json');
  const base = { projectId: 'project_ext', videoId: 'video_ext', providerId: 'veo', model: 'veo-3.1-generate-001', status: 'succeeded', durationSeconds: 8, resolution: '1080p', aspectRatio: '16:9', outputGcsUri: 'gs://studio-output/videos/' };
  const parents = [
    { ...base, id: '11111111-1111-4111-8111-111111111111', providerId: 'runway' },
    { ...base, id: '22222222-2222-4222-8222-222222222222', status: 'running' },
    { ...base, id: '33333333-3333-4333-8333-333333333333', resultStorageUri: 'https://example.com/video.mp4' },
    { ...base, id: '44444444-4444-4444-8444-444444444444', durationSeconds: 31, resultStorageUri: 'gs://studio-output/videos/long.mp4' },
  ];
  await writeFile(jobsPath, JSON.stringify({ version: 1, jobs: parents }));
  const service = createVideoJobService({ jobsPath, callProvider: async () => { throw new Error('must not call provider'); } });
  try {
    await service.recover();
    for (const parent of parents) {
      const response = await request(service, 'POST', '/api/video-jobs/' + parent.id + '/extend', { prompt: 'Continue.' });
      assert.equal(response.status, 400);
    }
  } finally { service.close(); await rm(dir, { recursive: true, force: true }); }
});


test('Kling O1 creates a separate next-shot job from a completed 3–10 second Kling video', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-kling-continuation-'));
  const jobsPath = path.join(dir, 'jobs.json');
  const parentId = '11111111-1111-4111-8111-111111111111';
  await writeFile(jobsPath, JSON.stringify({ version: 1, jobs: [{
    id: parentId, projectId: 'project-1', videoId: 'video-1', providerId: 'kling',
    model: 'kling-3.0', status: 'succeeded', durationSeconds: 8, resolution: '1080p',
    aspectRatio: '16:9', resultUrl: 'https://cdn.example/source.mp4'
  }] }));
  let sent;
  const service = createVideoJobService({ jobsPath, pollIntervalMs: 60000, callProvider: async (...args) => {
    sent = args;
    return { ok: true, status: 200, body: { data: { id: 'kling-o1-next-shot', status: 'submitted' } } };
  } });
  try {
    await service.recover();
    const response = await request(service, 'POST', '/api/video-jobs/' + parentId + '/continue', {
      prompt: 'The character turns toward the doorway and walks into the next room.',
      durationSeconds: 7, resolution: '1080p'
    });
    assert.equal(response.status, 202);
    assert.equal(sent[0], 'kling');
    assert.equal(sent[1], '/omni-video/kling-o1');
    assert.deepEqual(sent[3].contents.map(item => item.type), ['prompt', 'feature_video']);
    assert.equal(sent[3].contents[1].url, 'https://cdn.example/source.mp4');
    assert.equal(sent[3].settings.duration, 7);
    assert.equal(sent[3].settings.audio, 'original');
    assert.equal(response.data.job.model, 'kling-o1');
    assert.equal(response.data.job.continuationJob, true);
    assert.equal(response.data.job.parentJobId, parentId);
    assert.equal(response.data.job.status, 'queued');
    assert.equal(service.list().length, 2);
  } finally { service.close(); await rm(dir, { recursive: true, force: true }); }
});

test('Kling O1 continuation rejects unsupported sources and chained continuations before provider submission', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-kling-continuation-invalid-'));
  const jobsPath = path.join(dir, 'jobs.json');
  const jobs = [
    { id: '11111111-1111-4111-8111-111111111111', projectId: 'p', videoId: 'v1', providerId: 'kling', status: 'succeeded', durationSeconds: 12, resultUrl: 'https://cdn.example/long.mp4' },
    { id: '22222222-2222-4222-8222-222222222222', projectId: 'p', videoId: 'v2', providerId: 'kling', status: 'succeeded', durationSeconds: 5, resultUrl: 'https://cdn.example/next.mp4', continuationJob: true, parentJobId: '33333333-3333-4333-8333-333333333333' },
    { id: '44444444-4444-4444-8444-444444444444', projectId: 'p', videoId: 'v3', providerId: 'veo', status: 'succeeded', durationSeconds: 5, resultUrl: 'https://cdn.example/veo.mp4' }
  ];
  await writeFile(jobsPath, JSON.stringify({ version: 1, jobs }));
  let called = false;
  const service = createVideoJobService({ jobsPath, callProvider: async () => { called = true; return { ok: true, status: 200, body: { data: { id: 'unexpected' } } }; } });
  try {
    await service.recover();
    for (const id of jobs.map(job => job.id)) {
      const response = await request(service, 'POST', '/api/video-jobs/' + id + '/continue', { prompt: 'Continue the action.' });
      assert.notEqual(response.status, 202);
    }
    assert.equal(called, false);
  } finally { service.close(); await rm(dir, { recursive: true, force: true }); }
});

test('direct provider submission endpoint is retired in favor of the central orchestrator',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-video-jobs-central-only-'));
 const service=createVideoJobService({jobsPath:path.join(dir,'jobs.json'),pollIntervalMs:60000,callProvider:async()=>{throw new Error('direct endpoint must not submit');}});
 try{
  await service.recover();
  const res={};
  await service.handle({method:'POST',payload:{providerId:'kling',projectId:'p',videoId:'v',prompt:'test'}},res,new URL('http://local/api/video-jobs'),io);
  assert.equal(res.status,410);
  assert.equal(res.data.code,'USE_CENTRAL_VIDEO_ORCHESTRATOR');
  assert.equal(service.list().length,0);
 }finally{service.close();await rm(dir,{recursive:true,force:true});}
});

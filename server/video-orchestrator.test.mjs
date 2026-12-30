import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createVideoOrchestrator } from './video-orchestrator.mjs';

test('manual routing can select the configured Runway adapter and keeps its model',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-runway-'));
 let orchestrator;
 try{
  let submitted;
  orchestrator=createVideoOrchestrator({statePath:path.join(dir,'queue.json'),isConfigured:id=>id==='runway',maxConcurrent:1,pricing:{runway:{'Gen-4.5':0.3}},submitVideo:async input=>{submitted=input;return {id:'runway-remote-job'};}});
  await orchestrator.recover();
  const result=await orchestrator.handle({method:'POST'},{},new URL('http://local/api/video-orchestrator/jobs'),{readJson:async()=>({projectId:'project_runway',videoId:'video_runway',providerId:'runway',allowedProviders:['runway'],strategy:'manual',models:{runway:'Gen-4.5'},durationSeconds:10}),send:(res,status,data)=>({status,data})});
  assert.equal(result.status,202);
  assert.equal(result.data.plan.selected.providerId,'runway');
  for(let attempt=0;attempt<100&&!submitted;attempt++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.ok(submitted,'Runway submission did not start within the test timeout.');
  assert.equal(submitted.providerId,'runway');
  assert.equal(submitted.model,'Gen-4.5');
  assert.equal(orchestrator.list()[0].status,'submitted');
 }finally{await orchestrator.close();await rm(dir,{recursive:true,force:true});}
});

test('automatic routing compares configured prices and enforces global/project concurrency',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-'));
 let orchestrator;
 try{
  let active=0,maxActive=0;const submitted=[];
  orchestrator=createVideoOrchestrator({statePath:path.join(dir,'queue.json'),isConfigured:()=>true,maxConcurrent:2,maxProjectConcurrent:1,pricing:{kling:{'kling-4.0':0.12},veo:{'veo-3.1-fast-generate-001':0.08}},getVideoJobs:()=>submitted.map((_,i)=>({id:'remote-'+(i+1),status:'succeeded'})),submitVideo:async input=>{active++;maxActive=Math.max(maxActive,active);submitted.push(input.providerId);await new Promise(r=>setTimeout(r,15));active--;return {id:'remote-'+submitted.length};}});
  await orchestrator.recover();
  const result=await orchestrator.handle({method:'POST'},{},new URL('http://local/api/video-orchestrator/jobs'),{readJson:async()=>({projectId:'project_a',videoId:'video_a',durationSeconds:8,outputGcsUri:'gs://bucket/out',variantsCount:2,variantVideoIds:['video_a1','video_a2']}),send:(res,status,data)=>({status,data})});
  assert.equal(result.status,202);assert.equal(result.data.jobs.length,2);assert.deepEqual(result.data.jobs.map(j=>j.videoId).sort(),['video_a1','video_a2']);assert.equal(result.data.plan.selected.providerId,'veo');
  const waitFor = async predicate => {
   const deadline = Date.now() + 2000;
   while (!predicate() && Date.now() < deadline) await new Promise(r=>setTimeout(r,10));
   assert.equal(predicate(),true,'timed out waiting for sequential project-concurrency submissions');
  };
  await waitFor(()=>submitted.length===1);
  // The provider callback records submission before its promise resolves.
  // Refresh only after the remote id has been persisted by the orchestrator.
  await waitFor(()=>orchestrator.list().some(job=>job.status==='submitted'));
  await orchestrator.handle({method:'GET'},{},new URL('http://local/api/video-orchestrator/jobs?projectId=project_a'),{readJson:async()=>({}),send:(res,status,data)=>({status,data})});
  await waitFor(()=>submitted.length===2);
  // Submission is recorded by the provider callback before submitVideo resolves.
  // Wait for the orchestrator to persist the second job's submitted state as well.
  await waitFor(()=>orchestrator.list().some(j=>j.status==='submitted'));
  assert.equal(maxActive,1);assert.ok(orchestrator.list().some(j=>j.status==='succeeded'));assert.ok(orchestrator.list().some(j=>j.status==='submitted'));
 }finally{await await orchestrator.close();await rm(dir,{recursive:true,force:true});}
});

test('fallback is attempted after primary provider submission fails',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-fallback-'));
 try{
  const calls=[];const orchestrator=createVideoOrchestrator({statePath:path.join(dir,'queue.json'),isConfigured:id=>['kling','veo'].includes(id),maxConcurrent:1,pricing:{kling:{'kling-4.0':0.1},veo:{'veo-3.1-fast-generate-001':0.2}},submitVideo:async input=>{calls.push(input.providerId);if(input.providerId==='kling')throw new Error('provider unavailable');return {id:'remote-ok'};}});
  await orchestrator.recover();
  await orchestrator.handle({method:'POST'},{},new URL('http://local/api/video-orchestrator/jobs'),{readJson:async()=>({projectId:'project_b',videoId:'video_b',durationSeconds:8,outputGcsUri:'gs://bucket/out'}),send:(res,status,data)=>({status,data})});
  const deadline=Date.now()+2000;
  while(calls.length<2&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
  assert.deepEqual(calls,['kling','veo']);
  assert.equal(orchestrator.list()[0].status,'submitted');
  assert.equal(orchestrator.list()[0].fallbackFrom,'kling');
  await orchestrator.close();
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('manual Replicate and fal.ai jobs are routable without fabricated pricing and preserve model-specific input',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-aggregators-'));
 try{
  for(const providerId of ['replicate','fal']){
   let submitted;
   const orchestrator=createVideoOrchestrator({statePath:path.join(dir,providerId+'.json'),isConfigured:id=>id===providerId,maxConcurrent:1,pricing:{},submitVideo:async input=>{submitted=input;return {id:'remote-'+providerId};}});
   await orchestrator.recover();
   const model=providerId==='replicate'?'minimax/video-01':'fal-ai/kling-video/v2.1/standard/text-to-video';
   const modelInput={prompt:'A cinematic shot',duration:5,aspect_ratio:'16:9'};
   const result=await orchestrator.handle({method:'POST'},{},new URL('http://local/api/video-orchestrator/jobs'),{readJson:async()=>({projectId:'project_'+providerId,videoId:'video_'+providerId,providerId,strategy:'manual',allowedProviders:[providerId],models:{[providerId]:model},model,modelInput,prompt:'A cinematic shot',durationSeconds:5}),send:(res,status,data)=>({status,data})});
   assert.equal(result.status,202);assert.equal(result.data.plan.selected.providerId,providerId);assert.equal(result.data.plan.fallback,null);
   for(let attempt=0;attempt<100&&!submitted;attempt++)await new Promise(resolve=>setTimeout(resolve,10));
   assert.ok(submitted, `Video submission did not start for ${providerId}. Job state: ${JSON.stringify(orchestrator.list()[0])}`);
   assert.equal(submitted.providerId,providerId);assert.equal(submitted.model,model);assert.deepEqual(submitted.modelInput,modelInput);
   await orchestrator.close();
  }
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('project budget blocks a batch of variants before enqueue',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-budget-'));
 try{
  const orchestrator=createVideoOrchestrator({statePath:path.join(dir,'queue.json'),isConfigured:()=>true,pricing:{kling:{'kling-4.0':0.5}},submitVideo:async()=>({id:'remote'})});
  await orchestrator.recover();
  const result=await orchestrator.handle({method:'POST'},{},new URL('http://local/api/video-orchestrator/jobs'),{readJson:async()=>({projectId:'project_c',videoId:'video_c',durationSeconds:5,variantsCount:3,budgetLimit:1}),send:(res,status,data)=>({status,data})});
  assert.equal(result.status,409);assert.match(result.data.error,/Limite de gastos/);
  await orchestrator.close();
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('an accepted provider job that fails is automatically resubmitted to its fallback',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-remote-fallback-'));
 try{
  const calls=[];const orchestrator=createVideoOrchestrator({statePath:path.join(dir,'queue.json'),isConfigured:id=>['kling','veo'].includes(id),maxConcurrent:1,pricing:{kling:{'kling-4.0':0.1},veo:{'veo-3.1-fast-generate-001':0.2}},getVideoJobs:()=>calls.map((_,i)=>({id:'remote-'+(i+1),status:i===0?'failed':'succeeded',error:i===0?'render failed':null})),submitVideo:async input=>{calls.push(input.providerId);return {id:'remote-'+calls.length};}});
  await orchestrator.recover();
  const waitFor = async predicate => {
   const deadline = Date.now() + 2000;
   while (!predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
   assert.equal(predicate(), true, 'timed out waiting for the provider fallback state');
  };
  await orchestrator.handle({method:'POST'},{},new URL('http://local/api/video-orchestrator/jobs'),{readJson:async()=>({projectId:'project_d',videoId:'video_d',durationSeconds:8,outputGcsUri:'gs://bucket/out'}),send:(res,status,data)=>({status,data})});
  await waitFor(()=>calls.length===1 && orchestrator.list()[0]?.providerId==='kling');
  await orchestrator.handle({method:'GET'},{},new URL('http://local/api/video-orchestrator/jobs?projectId=project_d'),{readJson:async()=>({}),send:(res,status,data)=>({status,data})});
  await waitFor(()=>calls.length===2 && orchestrator.list()[0]?.providerId==='veo');
  await orchestrator.handle({method:'GET'},{},new URL('http://local/api/video-orchestrator/jobs?projectId=project_d'),{readJson:async()=>({}),send:(res,status,data)=>({status,data})});
  await waitFor(()=>orchestrator.list()[0]?.status==='succeeded');
  assert.deepEqual(calls,['kling','veo']);
  assert.equal(orchestrator.list()[0].status,'succeeded');
  assert.equal(orchestrator.list()[0].fallbackFrom,'kling');
  await orchestrator.close();
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('automatic routing keeps start/end transitions on Kling and disables Veo fallback',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-start-end-'));
 try{
  let submitted;
  const orchestrator=createVideoOrchestrator({statePath:path.join(dir,'queue.json'),isConfigured:id=>['kling','veo'].includes(id),maxConcurrent:1,pricing:{kling:{'kling-4.0':0.12},veo:{'veo-3.1-fast-generate-001':0.05}},submitVideo:async input=>{submitted=input;return {id:'remote-transition'};}});
  await orchestrator.recover();
  const image='data:image/png;base64,ZmFrZQ==';
  const result=await orchestrator.handle({method:'POST'},{},new URL('http://local/api/video-orchestrator/jobs'),{readJson:async()=>({projectId:'project_transition',videoId:'video_transition',mode:'image-to-video',transitionMode:true,model:'kling-4.0',durationSeconds:5,referenceImages:[{dataUrl:image,role:'first_frame',id:'start_frame'},{dataUrl:image,role:'last_frame',id:'end_frame'}]}),send:(res,status,data)=>({status,data})});
  assert.equal(result.status,202);
  assert.deepEqual(result.data.plan.options.map(x=>x.providerId),['kling']);
  assert.equal(result.data.plan.fallback,null);
  await new Promise(resolve=>setTimeout(resolve,25));
  assert.equal(submitted.providerId,'kling');
  assert.equal(submitted.model,'kling-4.0');
  assert.equal(submitted.referenceImages[1].role,'last_frame');
  await orchestrator.close();
 }finally{await rm(dir,{recursive:true,force:true});}
});


test('offline jobs use the selected local runtime without requiring online provider credentials or pricing',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-local-'));
 try{
  let executed;
  const orchestrator=createVideoOrchestrator({statePath:path.join(dir,'queue.json'),isConfigured:()=>false,pricing:{},submitVideo:async()=>{throw new Error('online provider must not be called');},runLocalVideo:async input=>{executed=input;return {id:'local-result',resultUrl:'/api/local/videos/test.mp4',resultStorageUri:'/tmp/test.mp4'};}});
  await orchestrator.recover();
  const result=await orchestrator.handle({method:'POST'},{},new URL('http://local/api/video-orchestrator/jobs'),{readJson:async()=>({projectId:'project_local',videoId:'video_local',providerId:'local',strategy:'manual',offlineModelId:'cog5',localRuntime:'diffusers',prompt:'A test shot',durationSeconds:5}),send:(res,status,data)=>({status,data})});
  assert.equal(result.status,202);assert.equal(result.data.plan.selected.providerId,'local');assert.equal(result.data.plan.selected.runtime,'diffusers');
  for(let attempt=0;attempt<100&&(!executed||orchestrator.list()[0]?.status!=='succeeded');attempt++)await new Promise(resolve=>setTimeout(resolve,10));
  const job=orchestrator.list()[0];
  assert.equal(executed.modelId,'cog5');assert.equal(executed.runtime,'diffusers');assert.equal(job.status,'succeeded');assert.equal(job.providerId,'local');assert.equal(job.resultUrl,'/api/local/videos/test.mp4');
  await orchestrator.close();
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('local video jobs expose the automatically published project media URL',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-local-media-'));
 try{
  let received;
  const orchestrator=createVideoOrchestrator({statePath:path.join(dir,'queue.json'),runLocalVideo:async input=>{
   received=input;
   return {id:'local-output',status:'succeeded',resultUrl:'/api/storage/objects/object_local?projectId=project_local',assetId:'object_local'};
  }});
  await orchestrator.recover();
  const result=await orchestrator.handle({method:'POST'},{},new URL('http://local/api/video-orchestrator/jobs'),{readJson:async()=>({projectId:'project_local',videoId:'video_local',providerId:'local',offlineModelId:'wan21',localRuntime:'native'}),send:(res,status,data)=>({status,data})});
  assert.equal(result.status,202);
  for(let attempt=0;attempt<100&&orchestrator.list()[0]?.status!=='succeeded';attempt++)await new Promise(resolve=>setTimeout(resolve,10));
  const job=orchestrator.list()[0];
  assert.equal(received.projectId,'project_local');
  assert.equal(job.status,'succeeded');
  assert.equal(job.resultUrl,'/api/storage/objects/object_local?projectId=project_local');
  await orchestrator.close();
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('manual routing validates Kling 4.5 Preview duration, resolution and audio capability',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-kling45-'));
 let orchestrator;
 try{
  orchestrator=createVideoOrchestrator({statePath:path.join(dir,'queue.json'),isConfigured:id=>id==='kling',maxConcurrent:1,pricing:{kling:{'kling-4.5-preview':0.07}},submitVideo:async()=>({id:'kling45-remote'})});
  await orchestrator.recover();
  const base={projectId:'project_k45',videoId:'video_k45',providerId:'kling',strategy:'manual',allowedProviders:['kling'],models:{kling:'kling-4.5-preview'},durationSeconds:45,resolution:'1080p',mode:'text-to-video',audioMode:'with-audio'};
  const accepted=await orchestrator.handle({method:'POST'},{},new URL('http://local/api/video-orchestrator/jobs'),{readJson:async()=>base,send:(res,status,data)=>({status,data})});
  assert.equal(accepted.status,202);assert.equal(accepted.data.plan.selected.model,'kling-4.5-preview');
  const invalid=await orchestrator.handle({method:'POST'},{},new URL('http://local/api/video-orchestrator/jobs'),{readJson:async()=>({...base,videoId:'video_k45_invalid',durationSeconds:46}),send:(res,status,data)=>({status,data})});
  assert.equal(invalid.status,400);assert.match(invalid.data.error,/Duração incompatível/);
 }finally{await await orchestrator.close();await rm(dir,{recursive:true,force:true});}
});

test('manual routing never silently switches to another provider when the chosen model is incompatible',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-manual-incompatible-'));
 try{
  const orchestrator=createVideoOrchestrator({statePath:path.join(dir,'queue.json'),isConfigured:()=>true,pricing:{kling:{'kling-4.0':0.1},veo:{'veo-3.1-fast-generate-001':0.2}},submitVideo:async()=>({id:'should-not-submit'})});
  await orchestrator.recover();
  const result=await orchestrator.handle({method:'POST'},{},new URL('http://local/api/video-orchestrator/jobs'),{readJson:async()=>({projectId:'project_manual',videoId:'video_manual',providerId:'runway',strategy:'manual',allowedProviders:['runway'],models:{runway:'Gen-4.5'},durationSeconds:30,resolution:'720p',mode:'text-to-video'}),send:(res,status,data)=>({status,data})});
  assert.equal(result.status,400);assert.match(result.data.error,/Duração incompatível/);assert.equal(orchestrator.list().length,0);
  await orchestrator.close();
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('automatic routing selects Kling 4.5 Preview for 31–45 second requests when the provider is enabled',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-auto-kling45-'));
 let orchestrator;
 try{
  orchestrator=createVideoOrchestrator({statePath:path.join(dir,'queue.json'),isConfigured:id=>id==='kling',maxConcurrent:1,pricing:{kling:{'kling-4.5-preview':0.07}},submitVideo:async()=>({id:'auto-kling45'})});
  await orchestrator.recover();
  const result=await orchestrator.handle({method:'POST'},{},new URL('http://local/api/video-orchestrator/jobs'),{readJson:async()=>({projectId:'project_auto45',videoId:'video_auto45',strategy:'automatic',allowedProviders:['kling'],durationSeconds:45,resolution:'1080p',mode:'text-to-video',audioMode:'with-audio'}),send:(res,status,data)=>({status,data})});
  assert.equal(result.status,202);assert.equal(result.data.plan.selected.model,'kling-4.5-preview');
 }finally{await await orchestrator.close();await rm(dir,{recursive:true,force:true});}
});

test('local Diffusers execution shares orchestrator queue and persists native library references',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-native-diffusers-'));
 let orchestrator;
 try{
  let received;
  orchestrator=createVideoOrchestrator({statePath:path.join(dir,'queue.json'),isConfigured:()=>false,runLocalVideo:async input=>{received=input;return {resultUrl:'/assets/video.mp4',resultStorageUri:'/assets/video.mp4',assetId:'asset_local_1',workflowId:'workflow_native_1'};}});
  await orchestrator.recover();
  const result=await orchestrator.handle({method:'POST'},{},new URL('http://local/api/video-orchestrator/jobs'),{readJson:async()=>({projectId:'project_local',videoId:'video_local',providerId:'local',localRuntime:'diffusers',offlineModelId:'cog2',prompt:'A cinematic shot',durationSeconds:5}),send:(res,status,data)=>({status,data})});
  assert.equal(result.status,202);
  for(let attempt=0;attempt<100&&orchestrator.list()[0]?.status!=='succeeded';attempt++)await new Promise(resolve=>setTimeout(resolve,10));
  const job=orchestrator.list()[0];
  assert.equal(received.runtime,'diffusers');assert.equal(received.modelId,'cog2');
  assert.equal(job.status,'succeeded');assert.equal(job.resultAssetId,'asset_local_1');assert.equal(job.nativeWorkflowId,'workflow_native_1');
 }finally{await orchestrator?.close();await rm(dir,{recursive:true,force:true});}
});

test('unregistered local runtime cannot be selected by orchestrator',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-unregistered-runtime-'));
 try{
  const orchestrator=createVideoOrchestrator({statePath:path.join(dir,'queue.json'),isConfigured:()=>false,runLocalVideo:async()=>({})});
  await orchestrator.recover();
  assert.throws(()=>orchestrator.estimate({providerId:'local',offlineModelId:'cog2',localRuntime:'comfyui'}),/runtime válido/);
  await await orchestrator.close();
 }finally{await rm(dir,{recursive:true,force:true});}
});


test('native workflow jobs share the global video orchestrator queue and history',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-workflow-'));
 let orchestrator;
 try{
  let received;
  orchestrator=createVideoOrchestrator({statePath:path.join(dir,'queue.json'),isConfigured:()=>false,runLocalVideo:async input=>{received=input;return {resultUrl:'/api/storage/objects/native-video?projectId=project_workflow',assetId:'native-video',workflowId:input.workflowId};}});
  await orchestrator.recover();
  const result=await orchestrator.handle({method:'POST'},{},new URL('http://local/api/video-orchestrator/jobs'),{readJson:async()=>({projectId:'project_workflow',videoId:'video_workflow',providerId:'local',localRuntime:'workflow',workflowId:'native_workflow_1',prompt:'Render this workflow'}),send:(res,status,data)=>({status,data})});
  assert.equal(result.status,202);assert.equal(result.data.plan.selected.runtime,'workflow');
  for(let attempt=0;attempt<100&&orchestrator.list()[0]?.status!=='succeeded';attempt++)await new Promise(resolve=>setTimeout(resolve,10));
  const job=orchestrator.list()[0];
  assert.equal(received.workflowId,'native_workflow_1');assert.equal(received.runtime,'workflow');
  assert.equal(job.status,'succeeded');assert.equal(job.workflowId,'native_workflow_1');assert.equal(job.nativeWorkflowId,'native_workflow_1');assert.equal(job.resultAssetId,'native-video');
 }finally{await orchestrator?.close();await rm(dir,{recursive:true,force:true});}
});

test('running local workflow jobs can be cancelled through the central queue',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-workflow-cancel-'));
 let orchestrator;
 try{
  let started=false,receivedSignal;
  orchestrator=createVideoOrchestrator({statePath:path.join(dir,'queue.json'),isConfigured:()=>false,runLocalVideo:async input=>new Promise((resolve,reject)=>{
   started=true;receivedSignal=input.signal;
   input.signal.addEventListener('abort',()=>reject(Object.assign(new Error('cancelled'),{code:'WORKFLOW_CANCELLED'})),{once:true});
  })});
  await orchestrator.recover();
  const result=await orchestrator.handle({method:'POST'},{},new URL('http://local/api/video-orchestrator/jobs'),{readJson:async()=>({projectId:'project_cancel',videoId:'video_cancel',providerId:'local',localRuntime:'workflow',workflowId:'workflow_cancel_1'}),send:(res,status,data)=>({status,data})});
  assert.equal(result.status,202);
  for(let attempt=0;attempt<100&&!started;attempt++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(started,true);
  const response=await orchestrator.cancel(result.data.jobs[0].id);
  assert.equal(response.status,'cancelling');assert.equal(receivedSignal.aborted,true);
  for(let attempt=0;attempt<100&&orchestrator.list()[0]?.status!=='cancelled';attempt++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(orchestrator.list()[0].status,'cancelled');
 }finally{await orchestrator?.close();await rm(dir,{recursive:true,force:true});}
});

test('queued jobs are restored after restart while uncertain submissions remain interrupted',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-recovery-'));
 let orchestrator;
 try{
  const statePath=path.join(dir,'queue.json');
  const queuedId='11111111-1111-4111-8111-111111111111';
  const uncertainId='22222222-2222-4222-8222-222222222222';
  const baseJob={projectId:'project_recovery',videoId:'video_recovery',providerId:'local',variant:1,variantsCount:1,plan:{selected:{providerId:'local',model:'wan21',runtime:'native'},fallback:null},createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
  await (await import('node:fs/promises')).writeFile(statePath,JSON.stringify({version:2,jobs:[
   {...baseJob,id:queuedId,status:'queued',payload:{projectId:'project_recovery',videoId:'video_recovery',providerId:'local',localRuntime:'native'}},
   {...baseJob,id:uncertainId,status:'submitting',payload:{projectId:'project_recovery',videoId:'video_uncertain',providerId:'local',localRuntime:'native'}}
  ]}));
  let restored;
  orchestrator=createVideoOrchestrator({statePath,isConfigured:()=>false,runLocalVideo:async input=>{restored=input;return {resultUrl:'/recovered.mp4'};}});
  await orchestrator.recover();
  for(let attempt=0;attempt<100&&orchestrator.list().find(job=>job.id===queuedId)?.status!=='succeeded';attempt++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.ok(restored,'queued job was not restored to the scheduler');
  assert.equal(restored.videoId,'video_recovery');
  assert.equal(orchestrator.list().find(job=>job.id===queuedId)?.status,'succeeded');
  assert.equal(orchestrator.list().find(job=>job.id===uncertainId)?.status,'interrupted');
 }finally{await orchestrator?.close();await rm(dir,{recursive:true,force:true});}
});


test('local inference shares the central queue but is serialized by the GPU safety limit',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-local-limit-'));
 let orchestrator;
 try{
  let active=0,maxActive=0;const started=[];
  orchestrator=createVideoOrchestrator({statePath:path.join(dir,'queue.json'),isConfigured:()=>false,maxConcurrent:3,maxLocalConcurrent:1,runLocalVideo:async input=>{
   active++;maxActive=Math.max(maxActive,active);started.push(input.videoId);
   await new Promise(resolve=>setTimeout(resolve,35));active--;
   return {assetId:'asset-'+input.videoId,resultUrl:'/asset/'+input.videoId};
  }});
  await orchestrator.recover();
  await orchestrator.enqueue({providerId:'local',localRuntime:'workflow',workflowId:'workflow_a',projectId:'project_a',videoId:'video_a'});
  await orchestrator.enqueue({providerId:'local',localRuntime:'workflow',workflowId:'workflow_b',projectId:'project_b',videoId:'video_b'});
  const deadline=Date.now()+2000;
  while(started.length<2&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual(started,['video_a','video_b']);
  assert.equal(maxActive,1);
  const completionDeadline=Date.now()+2000;
  while(!orchestrator.list().every(job=>job.status==='succeeded')&&Date.now()<completionDeadline)await new Promise(resolve=>setTimeout(resolve,10));
  assert.ok(orchestrator.list().every(job=>job.status==='succeeded'));
 }finally{await orchestrator?.close();await rm(dir,{recursive:true,force:true});}
});

test('automatically invokes the last-frame completion hook for local successful jobs',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-last-frame-'));
 let orchestrator;const captures=[];
 try{
  orchestrator=createVideoOrchestrator({statePath:path.join(dir,'queue.json'),isConfigured:()=>false,onVideoCompleted:async({job,remote})=>{captures.push({jobId:job.id,sceneId:job.sceneId,remote});return {status:'captured',sceneId:job.sceneId};},runLocalVideo:async()=>({resultUrl:'/api/storage/objects/video_asset?projectId=project_frame',assetId:'video_asset'})});
  await orchestrator.recover();
  const result=await orchestrator.enqueue({providerId:'local',localRuntime:'workflow',workflowId:'workflow_frame',projectId:'project_frame',videoId:'video_frame',sceneId:'scene_frame'});
  const id=result.jobs[0].id,deadline=Date.now()+2000;
  while(orchestrator.list()[0]?.status!=='succeeded'&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));
  const job=orchestrator.list().find(item=>item.id===id);
  assert.equal(job.status,'succeeded');assert.equal(job.lastFrameCapture.status,'captured');
  assert.equal(captures.length,1);assert.equal(captures[0].sceneId,'scene_frame');
 }finally{await orchestrator?.close();await rm(dir,{recursive:true,force:true});}
});


test('orchestrator shutdown does not wait forever for queued jobs blocked by accepted remote work',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-orchestrator-close-'));
 let orchestrator;
 try{
  orchestrator=createVideoOrchestrator({statePath:path.join(dir,'queue.json'),isConfigured:()=>true,maxConcurrent:1,maxProjectConcurrent:1,pricing:{kling:{'kling-4.0':0.1}},submitVideo:async()=>({id:'remote-accepted'})});
  await orchestrator.recover();
  await orchestrator.enqueue({providerId:'kling',projectId:'project_close_a',videoId:'video_close_a',durationSeconds:5,strategy:'manual',allowedProviders:['kling'],models:{kling:'kling-4.0'}});
  await orchestrator.enqueue({providerId:'kling',projectId:'project_close_b',videoId:'video_close_b',durationSeconds:5,strategy:'manual',allowedProviders:['kling'],models:{kling:'kling-4.0'}});
  const deadline=Date.now()+2000;
  while(orchestrator.list().filter(job=>job.status==='submitted').length!==1&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(orchestrator.list().filter(job=>job.status==='submitted').length,1);
  assert.equal(orchestrator.list().filter(job=>job.status==='queued').length,1);
  let timeout;
  try{
   await Promise.race([
    orchestrator.close(),
    new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error('orchestrator shutdown remained blocked by a queued job')),1000);timeout.unref?.();})
   ]);
  }finally{clearTimeout(timeout);}
  orchestrator=null;
 }finally{
  await orchestrator?.close();
  await rm(dir,{recursive:true,force:true});
 }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createAvatarLipSyncService} from './avatar-lipsync.mjs';

test('catalog declares three independent engines and their supported task types',()=>{
 const service=createAvatarLipSyncService({modelsRoot:'/tmp/avatar-models',runtimeRoot:'/tmp/avatar-venvs',outputRoot:'/tmp/avatar-output'});
 const engines=service.catalog();
 assert.deepEqual(engines.map(x=>x.id),['musetalk','echomimic_v3','latentsync']);
 assert.ok(engines.find(x=>x.id==='musetalk').tasks.includes('video-audio'));
 assert.ok(engines.find(x=>x.id==='echomimic_v3').tasks.includes('image-audio'));
 assert.equal(engines.find(x=>x.id==='latentsync').minVram,18);
});

test('hardware detection returns system memory and a non-fabricated NVIDIA state',async()=>{
 const service=createAvatarLipSyncService({modelsRoot:'/tmp/avatar-models',runtimeRoot:'/tmp/avatar-venvs',outputRoot:'/tmp/avatar-output'});
 const result=await service.hardware();
 assert.equal(typeof result.totalMemoryGB,'number');
 assert.equal(typeof result.nvidia.available,'boolean');
 assert.ok(Array.isArray(result.nvidia.gpus));
});

test('preflight reports incomplete Python, source and weights rather than claiming readiness',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'multiai-avatar-'));
 try{
  const service=createAvatarLipSyncService({modelsRoot:root,runtimeRoot:path.join(root,'venvs'),outputRoot:path.join(root,'outputs')});
  const result=await service.preflight({projectId:'project_1',engine:'musetalk',task:'video-audio'});
  assert.equal(result.ready,false);
  assert.equal(result.status,'not-installed');
  assert.ok(result.checks.some(x=>x.id==='python'&&x.status==='missing'));
  assert.ok(result.checks.some(x=>x.id==='weights'&&x.status==='missing'));
 }finally{await rm(root,{recursive:true,force:true});}
});

test('preflight rejects unsupported engine/task combinations',async()=>{
 const service=createAvatarLipSyncService({modelsRoot:'/tmp/avatar-models',runtimeRoot:'/tmp/avatar-venvs',outputRoot:'/tmp/avatar-output'});
 await assert.rejects(()=>service.preflight({projectId:'p1',engine:'latentsync',task:'image-audio'}),/não suporta/);
});

test('video inference requires an explicit face scan and selected tracked person',()=>{
 const service=createAvatarLipSyncService({modelsRoot:'/tmp/avatar-models',runtimeRoot:'/tmp/avatar-venvs',outputRoot:'/tmp/avatar-output'});
 assert.throws(()=>service.submit({projectId:'p1',engine:'musetalk',task:'video-audio',assets:{videoId:'video1',audioId:'audio1'},options:{}}),/Seleção de rosto expirada/);
});

test('EchoMimicV3 does not expose video face selection because its adapter is image-audio only',async()=>{
 const service=createAvatarLipSyncService({modelsRoot:'/tmp/avatar-models',runtimeRoot:'/tmp/avatar-venvs',outputRoot:'/tmp/avatar-output'});
 await assert.rejects(()=>service.scanFaces({projectId:'p1',videoId:'video1',engine:'echomimic_v3'}),/não aceita seleção de rosto/);
});

test('submission validates operation before adding a job to the queue',()=>{
 const service=createAvatarLipSyncService({modelsRoot:'/tmp/avatar-models',runtimeRoot:'/tmp/avatar-venvs',outputRoot:'/tmp/avatar-output'});
 assert.throws(()=>service.submit({projectId:'p1',engine:'latentsync',task:'image-audio'}),/Operação não suportada/);
});

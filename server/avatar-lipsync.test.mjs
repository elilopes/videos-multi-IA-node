import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createAvatarLipSyncService} from './avatar-lipsync.mjs';

test('catalog exposes supported avatar and video lip-sync engines',()=>{
 const service=createAvatarLipSyncService({modelsRoot:'/tmp/multiai-models'});
 const items=service.catalog();
 assert.ok(items.some(x=>x.id==='musetalk'&&x.tasks.includes('video-audio')));
 assert.ok(items.some(x=>x.id==='echomimic_v3'&&x.tasks.includes('image-audio')));
 assert.ok(items.some(x=>x.id==='latentsync'&&x.tasks.includes('video-audio')));
});
test('preflight reports missing runtime instead of claiming generation is ready',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'multiai-avatar-'));
 try{
  const service=createAvatarLipSyncService({modelsRoot:root});
  const result=await service.preflight({projectId:'project_1',engine:'musetalk',task:'video-audio'});
  assert.equal(result.ready,false);
  assert.equal(result.status,'not-installed');
  assert.ok(result.checks.some(x=>x.id==='runner'&&x.status==='missing'));
 }finally{await rm(root,{recursive:true,force:true});}
});
test('preflight rejects unsupported task combinations',async()=>{
 const service=createAvatarLipSyncService({modelsRoot:'/tmp/multiai-models'});
 await assert.rejects(()=>service.preflight({projectId:'p1',engine:'latentsync',task:'image-audio'}),/não declara suporte/);
});
test('preflight requires both verified model manifest and runner configuration',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'multiai-avatar-'));
 try{
  const dir=path.join(root,'musetalk');await mkdir(dir);
  await writeFile(path.join(dir,'multiai-model.json'),JSON.stringify({modelId:'musetalk',files:[{path:'weights.bin'}]}));
  const service=createAvatarLipSyncService({modelsRoot:root});
  const result=await service.preflight({projectId:'p1',engine:'musetalk',task:'image-audio'});
  assert.equal(result.ready,false);
  assert.equal(result.checks.find(x=>x.id==='weights').status,'ready');
  assert.equal(result.checks.find(x=>x.id==='runner').status,'missing');
 }finally{await rm(root,{recursive:true,force:true});}
});

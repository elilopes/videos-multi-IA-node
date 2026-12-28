import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,mkdir,writeFile,readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createLastFrameCaptureService } from './last-frame-capture.mjs';

test('skips capture when a completed job is not linked to a scene',async()=>{
 const service=createLastFrameCaptureService({objectStorage:{},projectData:{snapshot:()=>({collections:{}})}});
 assert.deepEqual(await service.capture({job:{projectId:'project_a',id:'job_a'}}),{status:'skipped',reason:'scene-not-linked'});
});
test('skips capture when scene or result video is unavailable',async()=>{
 const service=createLastFrameCaptureService({objectStorage:{},projectData:{snapshot:()=>({collections:{scenes:[{id:'scene_a'}]})}}});
 assert.deepEqual(await service.capture({job:{projectId:'project_a',sceneId:'scene_a',id:'job_a'}}),{status:'skipped',reason:'video-result-unavailable'});
});
test('rejects non-HTTPS remote video URLs instead of fetching local or insecure endpoints',async()=>{
 const service=createLastFrameCaptureService({objectStorage:{},projectData:{snapshot:()=>({collections:{scenes:[{id:'scene_a'}]}})}});
 assert.deepEqual(await service.capture({job:{projectId:'project_a',sceneId:'scene_a',id:'job_a',resultUrl:'http://127.0.0.1/private'}}),{status:'skipped',reason:'unsupported-video-uri'});
});
test('captures and persists the last frame, then remains idempotent for the same completed job',async t=>{
 const {spawnSync}=await import('node:child_process');
 const probe=spawnSync(process.env.MULTIAI_FFMPEG_PATH||'ffmpeg',['-version'],{stdio:'ignore'});
 if(probe.error||probe.status!==0){t.skip('FFmpeg is not installed in this test environment.');return;}
 const root=await mkdtemp(path.join(os.tmpdir(),'multiai-frame-test-'));
 try{
  const video=path.join(root,'fixture.mp4'),bin=path.join(root,'bin'),ffmpeg=path.join(bin,process.platform==='win32'?'ffmpeg.cmd':'ffmpeg');
  await mkdir(bin,{recursive:true});
  const generated=spawnSync(process.env.MULTIAI_FFMPEG_PATH||'ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=blue:s=64x64:d=1:r=2','-pix_fmt','yuv420p','-y',video],{encoding:'utf8'});
  if(generated.status!==0){t.skip('Could not generate FFmpeg fixture: '+generated.stderr);return;}
  const script=process.platform==='win32'?'@echo off\\r\\n"'+(process.env.MULTIAI_FFMPEG_PATH||'ffmpeg')+'" %*\\r\\n':'#!/bin/sh\\nexec "'+(process.env.MULTIAI_FFMPEG_PATH||'ffmpeg')+'" "$@"\\n';
  await writeFile(ffmpeg,script,{mode:0o700});
  const objects=new Map();const objectStorage={
   put:async(stream,meta)=>{const chunks=[];for await(const c of stream)chunks.push(c);const id='frame_asset_1';objects.set(id,Buffer.concat(chunks));return {id,projectId:meta.projectId,filename:meta.filename,mimeType:meta.mimeType,size:objects.get(id).length,createdAt:new Date().toISOString()};},
   get:async(projectId,id)=>({metadata:{id,projectId},path:video})
  };
  let storedScene={id:'scene_a',title:'Cena'};
  const projectData={snapshot:()=>({collections:{scenes:[storedScene],assets:[]}}),sync:async({collections})=>{if(collections.scenes)storedScene=collections.scenes[0];}};
  const service=createLastFrameCaptureService({objectStorage,projectData,ffmpegPath:ffmpeg});
  const job={id:'job_a',projectId:'project_a',sceneId:'scene_a',videoId:'video_a',providerId:'local',model:'fixture',resultUrl:'/api/storage/objects/video_asset?projectId=project_a'};
  const result=await service.capture({job});
  assert.equal(result.status,'captured');assert.equal(storedScene.lastFrameJobId,'job_a');assert.match(storedScene.lastFrameImage,/^data:image\\/jpeg;base64,/);assert.equal(objects.get('frame_asset_1').subarray(0,2).toString('hex'),'ffd8');
  assert.deepEqual(await service.capture({job}),{status:'already-captured',sceneId:'scene_a',jobId:'job_a'});
 }finally{await rm(root,{recursive:true,force:true});}
});

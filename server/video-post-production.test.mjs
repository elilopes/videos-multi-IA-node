import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createVideoPostProductionService } from './video-post-production.mjs';

test('post-production rejects invalid project IDs before touching media storage',async()=>{
 const service=createVideoPostProductionService({objectStorage:{get:async()=>{throw new Error('must not be called');}},outputDir:path.join(os.tmpdir(),'multiai-exports-invalid')});
 await assert.rejects(()=>service.render({projectId:'../escape',clips:[{objectId:'clip_1'}]}),/projectId inválido/);
});

test('FFmpeg renderer creates validated H.264 MP4 with transitions, color grading and mixed audio',async t=>{
 const ffmpeg=spawnSync('ffmpeg',['-version'],{encoding:'utf8'}),ffprobe=spawnSync('ffprobe',['-version'],{encoding:'utf8'});
 if(ffmpeg.error||ffprobe.error){t.skip('FFmpeg/ffprobe não instalados no runner.');return;}
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-post-production-'));
 try{
  const videoA=path.join(dir,'a.mp4'),videoB=path.join(dir,'b.mp4'),audio=path.join(dir,'music.wav');
  const createA=spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','color=c=red:s=160x90:r=24:d=1','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=1','-shortest','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',videoA],{encoding:'utf8'});
  const createB=spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','color=c=blue:s=160x90:r=24:d=1','-f','lavfi','-i','sine=frequency=660:sample_rate=48000:duration=1','-shortest','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',videoB],{encoding:'utf8'});
  const createAudio=spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','sine=frequency=220:sample_rate=48000:duration=2','-c:a','pcm_s16le',audio],{encoding:'utf8'});
  assert.equal(createA.status,0,createA.stderr);assert.equal(createB.status,0,createB.stderr);assert.equal(createAudio.status,0,createAudio.stderr);
  const media=new Map([['clip_a',videoA],['clip_b',videoB],['music_1',audio]]);
  const objectStorage={get:async(projectId,id)=>{if(projectId!=='project_1'||!media.has(id))throw new Error('missing object');return {path:media.get(id),metadata:{projectId,id}};},put:async(stream,options)=>{let bytes=0;for await(const chunk of stream)bytes+=chunk.length;return {id:options.objectId,size:bytes,projectId:options.projectId};}};
  const service=createVideoPostProductionService({objectStorage,outputDir:path.join(dir,'exports')});
  const result=await service.render({projectId:'project_1',format:'480p',fps:24,clips:[
   {objectId:'clip_a',duration:1,transition:'cut',brightness:0,contrast:100,saturation:100,audioGain:50},
   {objectId:'clip_b',duration:1,transition:'dissolve',transitionSeconds:.25,brightness:5,contrast:110,saturation:90,audioGain:50,filterPreset:'cinematic',filterIntensity:65}
  ],audioTracks:[{assetId:'music_1',name:'music',startAt:0,duration:1.8,gain:80,fadeIn:.1,fadeOut:.2}]});
  assert.equal(result.format,'mp4');assert.equal(result.codec,'h264');assert.equal(result.storageObjectId,result.id);assert.match(result.storageUrl,/project_1/);assert.equal(result.width,854);assert.equal(result.height,480);assert.equal(result.audioPresent,true);assert.equal(result.filteredClips,1);assert.ok(result.durationSeconds>1.5&&result.durationSeconds<2.1);assert.ok(result.sizeBytes>1024);
  const exported=await service.get(result.id);assert.ok(exported.size>1024);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('FFmpeg renders project overlays and regional blur masks into the final MP4',async t=>{
 const ffmpeg=spawnSync('ffmpeg',['-version'],{encoding:'utf8'}),ffprobe=spawnSync('ffprobe',['-version'],{encoding:'utf8'});
 if(ffmpeg.error||ffprobe.error){t.skip('FFmpeg/ffprobe não instalados no runner.');return;}
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-visual-render-'));
 try{
  const video=path.join(dir,'source.mp4'),overlay=path.join(dir,'overlay.png');
  const createVideo=spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','color=c=red:s=160x90:r=24:d=1','-c:v','libx264','-pix_fmt','yuv420p',video],{encoding:'utf8'});
  const createOverlay=spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','color=c=yellow:s=48x48','-frames:v','1',overlay],{encoding:'utf8'});
  assert.equal(createVideo.status,0,createVideo.stderr);assert.equal(createOverlay.status,0,createOverlay.stderr);
  const media=new Map([['clip_visual',video],['overlay_visual',overlay]]);
  const objectStorage={get:async(projectId,id)=>{if(projectId!=='project_visual'||!media.has(id))throw new Error('missing object');return {path:media.get(id),metadata:{projectId,id,mimeType:id==='overlay_visual'?'image/png':'video/mp4'}};},put:async(stream,options)=>{let bytes=0;for await(const chunk of stream)bytes+=chunk.length;return {id:options.objectId,size:bytes,projectId:options.projectId};}};
  const service=createVideoPostProductionService({objectStorage,outputDir:path.join(dir,'exports')});
  const result=await service.render({projectId:'project_visual',format:'480p',fps:24,clips:[{objectId:'clip_visual',videoId:'video_visual',duration:1,transition:'cut',brightness:0,contrast:100,saturation:100,audioGain:0}],visualEdits:[
   {id:'mask_1',kind:'mask',videoId:'video_visual',startAt:.1,duration:.7,x:5,y:5,width:30,height:40,strength:5},
   {id:'overlay_1',kind:'overlay',videoId:'video_visual',assetId:'overlay_visual',startAt:.2,duration:.6,x:55,y:20,width:25,height:50,strength:0}
  ]});
  assert.equal(result.format,'mp4');assert.equal(result.codec,'h264');assert.equal(result.visualEditsRendered,2);assert.equal(result.width,854);assert.equal(result.height,480);assert.ok(result.sizeBytes>1024);
  const exported=await service.get(result.id);assert.ok(exported.size>1024);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('FFmpeg applies an arbitrary per-pixel PNG mask only to its selected timeline clip',async t=>{
 const ffmpeg=spawnSync('ffmpeg',['-version'],{encoding:'utf8'}),ffprobe=spawnSync('ffprobe',['-version'],{encoding:'utf8'});
 if(ffmpeg.error||ffprobe.error){t.skip('FFmpeg/ffprobe não instalados no runner.');return;}
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-pixel-mask-'));
 try{
  const video=path.join(dir,'source.mp4'),mask=path.join(dir,'mask.png');
  const createVideo=spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','testsrc2=s=160x90:r=24:d=1','-c:v','libx264','-pix_fmt','yuv420p',video],{encoding:'utf8'});
  const createMask=spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','color=c=white:s=160x90','-frames:v','1',mask],{encoding:'utf8'});
  assert.equal(createVideo.status,0,createVideo.stderr);assert.equal(createMask.status,0,createMask.stderr);
  const media=new Map([['clip_pixels',video],['mask_pixels',mask]]);
  const objectStorage={get:async(projectId,id)=>{if(projectId!=='project_pixels'||!media.has(id))throw new Error('missing object');return {path:media.get(id),metadata:{projectId,id,mimeType:id==='mask_pixels'?'image/png':'video/mp4'}};},put:async(stream,options)=>{let bytes=0;for await(const chunk of stream)bytes+=chunk.length;return {id:options.objectId,size:bytes,projectId:options.projectId};}};
  const service=createVideoPostProductionService({objectStorage,outputDir:path.join(dir,'exports')});
  const result=await service.render({projectId:'project_pixels',format:'480p',fps:24,clips:[{id:'clip_timeline_a',objectId:'clip_pixels',videoId:'video_pixels',duration:1,transition:'cut',brightness:0,contrast:100,saturation:100,audioGain:0}],visualEdits:[{id:'pixel_mask_1',kind:'pixel-mask',clipId:'clip_timeline_a',videoId:'video_pixels',maskAssetId:'mask_pixels',startAt:0,duration:1,x:0,y:0,width:100,height:100,strength:8}]});
  assert.equal(result.format,'mp4');assert.equal(result.pixelMasksRendered,1);assert.equal(result.visualEditsRendered,1);assert.ok(result.sizeBytes>1024);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('FFmpeg rejects pixel masks with a mismatched aspect ratio',async t=>{
 const ffmpeg=spawnSync('ffmpeg',['-version'],{encoding:'utf8'}),ffprobe=spawnSync('ffprobe',['-version'],{encoding:'utf8'});
 if(ffmpeg.error||ffprobe.error){t.skip('FFmpeg/ffprobe não instalados no runner.');return;}
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-pixel-mask-invalid-'));
 try{
  const video=path.join(dir,'source.mp4'),mask=path.join(dir,'mask.png');
  const a=spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','color=c=red:s=160x90:r=24:d=1','-c:v','libx264','-pix_fmt','yuv420p',video],{encoding:'utf8'});
  const b=spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','color=c=white:s=64x64','-frames:v','1',mask],{encoding:'utf8'});
  assert.equal(a.status,0,a.stderr);assert.equal(b.status,0,b.stderr);
  const media=new Map([['clip_pixels',video],['mask_pixels',mask]]);
  const objectStorage={get:async(projectId,id)=>({path:media.get(id),metadata:{projectId,id,mimeType:id==='mask_pixels'?'image/png':'video/mp4'}}),put:async()=>({id:'unused'})};
  const service=createVideoPostProductionService({objectStorage,outputDir:path.join(dir,'exports')});
  await assert.rejects(()=>service.render({projectId:'project_pixels',format:'480p',fps:24,clips:[{id:'clip_timeline_a',objectId:'clip_pixels',videoId:'video_pixels',duration:1}],visualEdits:[{id:'pixel_mask_1',kind:'pixel-mask',clipId:'clip_timeline_a',videoId:'video_pixels',maskAssetId:'mask_pixels',startAt:0,duration:1,x:0,y:0,width:100,height:100,strength:8}]}),/proporção da máscara/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('FFmpeg stabilizes and enhances selected clips during 4K-capable post-production rendering',async t=>{
 const ffmpeg=spawnSync('ffmpeg',['-version'],{encoding:'utf8'}),ffprobe=spawnSync('ffprobe',['-version'],{encoding:'utf8'});
 if(ffmpeg.error||ffprobe.error){t.skip('FFmpeg/ffprobe não instalados no runner.');return;}
 const filters=spawnSync('ffmpeg',['-hide_banner','-filters'],{encoding:'utf8'});
 if(filters.error||!filters.stdout.includes('deshake')){t.skip('Filtro deshake indisponível nesta compilação do FFmpeg.');return;}
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-stabilize-enhance-'));
 try{
  const video=path.join(dir,'source.mp4');
  const created=spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','testsrc2=s=160x90:r=24:d=1','-c:v','libx264','-pix_fmt','yuv420p',video],{encoding:'utf8'});
  assert.equal(created.status,0,created.stderr);
  const objectStorage={get:async(projectId,id)=>({path:video,metadata:{projectId,id,mimeType:'video/mp4'}}),put:async(stream,options)=>{let bytes=0;for await(const chunk of stream)bytes+=chunk.length;return {id:options.objectId,size:bytes,projectId:options.projectId};}};
  const service=createVideoPostProductionService({objectStorage,outputDir:path.join(dir,'exports')});
  const result=await service.render({projectId:'project_quality',format:'480p',fps:24,clips:[{id:'clip_quality',objectId:'clip_quality',videoId:'video_quality',duration:1,transition:'cut',brightness:0,contrast:100,saturation:100,audioGain:0,stabilize:true,enhancement:'balanced'}]});
  assert.equal(result.stabilizedClips,1);assert.equal(result.enhancedClips,1);assert.equal(result.width,854);assert.equal(result.height,480);assert.ok(result.sizeBytes>1024);
 }finally{await rm(dir,{recursive:true,force:true});}
});


test('FFmpeg honors timeline trim offsets and clipId-based text overlays',async t=>{
 const ffmpeg=spawnSync('ffmpeg',['-version'],{encoding:'utf8'}),ffprobe=spawnSync('ffprobe',['-version'],{encoding:'utf8'});
 if(ffmpeg.error||ffprobe.error){t.skip('FFmpeg/ffprobe não instalados no runner.');return;}
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-timeline-trim-'));
 try{
  const video=path.join(dir,'source.mp4');
  const created=spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','testsrc2=s=160x90:r=24:d=2','-c:v','libx264','-pix_fmt','yuv420p',video],{encoding:'utf8'});
  assert.equal(created.status,0,created.stderr);
  const objectStorage={get:async(projectId,id)=>({path:video,metadata:{projectId,id,mimeType:'video/mp4'}}),put:async(stream,options)=>{let bytes=0;for await(const chunk of stream)bytes+=chunk.length;return {id:options.objectId,size:bytes,projectId:options.projectId};}};
  const service=createVideoPostProductionService({objectStorage,outputDir:path.join(dir,'exports')});
  const result=await service.render({projectId:'project_trim',format:'480p',fps:24,clips:[{id:'timeline_clip',objectId:'clip_trim',duration:1,trimStart:.5,transition:'cut',audioGain:0}],visualEdits:[{id:'title',kind:'text',clipId:'clip_trim',startAt:0,duration:.5,x:10,y:10,width:80,height:20,text:'Trimmed clip',fontSize:18,color:'#ffffff'}]});
  assert.ok(result.durationSeconds>.9&&result.durationSeconds<1.1);assert.equal(result.visualEditsRendered,1);assert.ok(result.sizeBytes>1024);
 }finally{await rm(dir,{recursive:true,force:true});}
});


test('FFmpeg applies native frame transforms, frame-rate conversion and image composition',async t=>{
 const ffmpeg=spawnSync('ffmpeg',['-version'],{encoding:'utf8'}),ffprobe=spawnSync('ffprobe',['-version'],{encoding:'utf8'});
 if(ffmpeg.error||ffprobe.error){t.skip('FFmpeg/ffprobe não instalados no runner.');return;}
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-transform-composite-'));
 try{
  const video=path.join(dir,'source.mp4'),poster=path.join(dir,'poster.png');
  const source=spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','testsrc2=s=160x90:r=24:d=1','-c:v','libx264','-pix_fmt','yuv420p',video],{encoding:'utf8'});
  const image=spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','color=c=yellow:s=80x40','-frames:v','1',poster],{encoding:'utf8'});
  assert.equal(source.status,0,source.stderr);assert.equal(image.status,0,image.stderr);
  const media=new Map([['clip_transform',video],['poster_asset',poster]]);
  const objectStorage={get:async(projectId,id)=>({path:media.get(id),metadata:{projectId,id,mimeType:id==='poster_asset'?'image/png':'video/mp4'}}),put:async(stream,options)=>{let bytes=0;for await(const chunk of stream)bytes+=chunk.length;return {id:options.objectId,size:bytes,projectId:options.projectId};}};
  const service=createVideoPostProductionService({objectStorage,outputDir:path.join(dir,'exports')});
  const result=await service.render({projectId:'project_transform',format:'480p',fps:24,clips:[{id:'clip_transform',objectId:'clip_transform',duration:1,rotation:90,flipHorizontal:true,frameRate:12,frameRateMode:'blend',transition:'cut'}],visualEdits:[{id:'poster-layer',kind:'overlay',assetId:'poster_asset',clipId:'clip_transform',startAt:0,duration:.8,x:10,y:10,width:30,height:20}]});
  assert.equal(result.transformedClips,1);assert.equal(result.frameRateConversions,1);assert.equal(result.compositedLayers,1);assert.equal(result.width,854);assert.equal(result.height,480);assert.ok(result.sizeBytes>1024);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('FFmpeg extracts vertical 9:16 Shorts in blur and crop modes while preserving audio',async t=>{
 const ffmpeg=spawnSync('ffmpeg',['-version'],{encoding:'utf8'}),ffprobe=spawnSync('ffprobe',['-version'],{encoding:'utf8'});
 if(ffmpeg.error||ffprobe.error){t.skip('FFmpeg/ffprobe não instalados no runner.');return;}
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-shorts-extract-'));
 try{
  const video=path.join(dir,'source.mp4');
  const source=spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','testsrc2=s=320x180:r=24:d=3','-f','lavfi','-i','sine=frequency=520:sample_rate=48000:duration=3','-shortest','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',video],{encoding:'utf8'});
  assert.equal(source.status,0,source.stderr);
  const objectStorage={get:async(projectId,id)=>({path:video,metadata:{projectId,id,mimeType:'video/mp4'}}),put:async(stream,options)=>{let bytes=0;for await(const chunk of stream)bytes+=chunk.length;return {id:options.objectId,size:bytes,projectId:options.projectId};}};
  const service=createVideoPostProductionService({objectStorage,outputDir:path.join(dir,'exports')});
  const blurShort=await service.extractShort({projectId:'project_shorts',objectId:'src_video',startSeconds:0.5,endSeconds:2.0,framing:'blur',resolution:'540p',fps:24,title:'Gancho Viral'});
  assert.equal(blurShort.aspectRatio,'9:16');
  assert.equal(blurShort.framing,'blur');
  assert.equal(blurShort.width,540);
  assert.equal(blurShort.height,960);
  assert.equal(blurShort.audioPresent,true);
  assert.ok(blurShort.durationSeconds>=1.3&&blurShort.durationSeconds<=1.7);
  assert.ok(blurShort.sizeBytes>1024);

  const cropShort=await service.extractShort({projectId:'project_shorts',objectId:'src_video',startSeconds:1.0,endSeconds:2.2,framing:'crop',resolution:'540p',fps:24});
  assert.equal(cropShort.framing,'crop');
  assert.equal(cropShort.width,540);
  assert.equal(cropShort.height,960);
  assert.equal(cropShort.audioPresent,true);
  assert.ok(cropShort.durationSeconds>=1.0&&cropShort.durationSeconds<=1.4);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('FFmpeg extracts Shorts in batch and renders long video concatenating segments with mixed audio presence',async t=>{
 const ffmpeg=spawnSync('ffmpeg',['-version'],{encoding:'utf8'}),ffprobe=spawnSync('ffprobe',['-version'],{encoding:'utf8'});
 if(ffmpeg.error||ffprobe.error){t.skip('FFmpeg/ffprobe não instalados no runner.');return;}
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-long-batch-'));
 try{
  const withAudio=path.join(dir,'with-audio.mp4');
  const silentOnly=path.join(dir,'silent.mp4');
  assert.equal(spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','color=c=navy:s=320x180:r=24:d=2','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=2','-shortest','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',withAudio],{encoding:'utf8'}).status,0);
  assert.equal(spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','color=c=darkgreen:s=160x120:r=30:d=1.5','-c:v','libx264','-pix_fmt','yuv420p',silentOnly],{encoding:'utf8'}).status,0);
  const files=new Map([['seg_a',withAudio],['seg_b',silentOnly]]);
  const objectStorage={get:async(projectId,id)=>({path:files.get(id),metadata:{projectId,id,mimeType:'video/mp4'}}),put:async(stream,options)=>{let bytes=0;for await(const chunk of stream)bytes+=chunk.length;return {id:options.objectId,size:bytes,projectId:options.projectId};}};
  const service=createVideoPostProductionService({objectStorage,outputDir:path.join(dir,'exports')});

  const batch=await service.extractShortsBatch({projectId:'p_long',objectId:'seg_a',resolution:'540p',fps:24,segments:[{startSeconds:0,endSeconds:0.9,title:'Parte 1'},{startSeconds:0.8,endSeconds:1.8,title:'Parte 2',framing:'crop'}]});
  assert.equal(batch.total,2);
  assert.equal(batch.succeeded,2);
  assert.equal(batch.failed,0);
  assert.equal(batch.results[0].width,540);
  assert.equal(batch.results[1].framing,'crop');

  const longResult=await service.renderLongVideo({projectId:'p_long',title:'Episodio Teste',format:'480p',fps:24,segments:[{objectId:'seg_a',startSeconds:0,endSeconds:1.5},{objectId:'seg_b',startSeconds:0,endSeconds:1.2}]});
  assert.equal(longResult.segmentsCount,2);
  assert.equal(longResult.width,854);
  assert.equal(longResult.height,480);
  assert.equal(longResult.audioPresent,true);
  assert.ok(longResult.durationSeconds>=2.5&&longResult.durationSeconds<=2.9);
  assert.ok(longResult.sizeBytes>1024);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('FFmpeg synchronizes narration, music and SFX tracks honoring trimStart, delayed startAt and muted flag',async t=>{
 const ffmpeg=spawnSync('ffmpeg',['-version'],{encoding:'utf8'}),ffprobe=spawnSync('ffprobe',['-version'],{encoding:'utf8'});
 if(ffmpeg.error||ffprobe.error){t.skip('FFmpeg/ffprobe não instalados no runner.');return;}
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-audio-sync-'));
 try{
  const clipA=path.join(dir,'clip-a.mp4'),clipB=path.join(dir,'clip-b.mp4');
  const narration=path.join(dir,'narration.wav'),music=path.join(dir,'music.wav'),sfx=path.join(dir,'sfx.wav'),mutedTrack=path.join(dir,'muted.wav');
  assert.equal(spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','color=c=black:s=160x90:r=24:d=1.5','-f','lavfi','-i','sine=frequency=330:sample_rate=48000:duration=1.5','-shortest','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',clipA],{encoding:'utf8'}).status,0);
  assert.equal(spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','color=c=gray:s=160x90:r=24:d=1.5','-c:v','libx264','-pix_fmt','yuv420p',clipB],{encoding:'utf8'}).status,0);
  // Narration has 1s of silence followed by 2s of 520Hz tone; trimStart=1 skips leading silence.
  assert.equal(spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','anullsrc=r=48000:cl=stereo:d=1','-f','lavfi','-i','sine=frequency=520:sample_rate=48000:duration=2','-filter_complex','[0:a][1:a]concat=n=2:v=0:a=1[out]','-map','[out]','-c:a','pcm_s16le',narration],{encoding:'utf8'}).status,0);
  assert.equal(spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','sine=frequency=220:sample_rate=48000:duration=3','-c:a','pcm_s16le',music],{encoding:'utf8'}).status,0);
  assert.equal(spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','sine=frequency=880:sample_rate=48000:duration=0.6','-c:a','pcm_s16le',sfx],{encoding:'utf8'}).status,0);
  assert.equal(spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','sine=frequency=990:sample_rate=48000:duration=2','-c:a','pcm_s16le',mutedTrack],{encoding:'utf8'}).status,0);

  const files=new Map([['clip_a',clipA],['clip_b',clipB],['nar_1',narration],['mus_1',music],['sfx_1',sfx],['mut_1',mutedTrack]]);
  const objectStorage={
   get:async(projectId,id)=>({path:files.get(id),metadata:{projectId,id,mimeType:id.startsWith('clip')?'video/mp4':'audio/wav'}}),
   put:async(stream,options)=>{let bytes=0;for await(const chunk of stream)bytes+=chunk.length;return {id:options.objectId,size:bytes,projectId:options.projectId};}
  };
  const service=createVideoPostProductionService({objectStorage,outputDir:path.join(dir,'exports')});
  const result=await service.render({
   projectId:'p_audio_sync',
   format:'480p',
   fps:24,
   clips:[
    {id:'c_a',objectId:'clip_a',duration:1.5,transition:'cut',audioGain:60},
    {id:'c_b',objectId:'clip_b',duration:1.5,transition:'dissolve',transitionSeconds:0.5,audioGain:0}
   ],
   audioTracks:[
    {assetId:'nar_1',name:'narracao',kind:'narration',startAt:1.0,trimStart:1.0,duration:1.2,gain:120,fadeIn:0.1,fadeOut:0.1},
    {assetId:'mus_1',name:'trilha',kind:'music',startAt:0,trimStart:0,duration:2.5,gain:40,fadeIn:0.2,fadeOut:0.3},
    {assetId:'sfx_1',name:'impacto',kind:'sfx',startAt:1.8,trimStart:0,duration:0.4,gain:90,fadeIn:0,fadeOut:0.05},
    {assetId:'mut_1',name:'silenciada',kind:'music',startAt:0,trimStart:0,duration:2.0,gain:200,muted:true}
   ]
  });
  assert.equal(result.audioPresent,true);
  assert.ok(result.durationSeconds>=2.3&&result.durationSeconds<=2.7);
  const exported=await service.get(result.id);
  const probeAudio=spawnSync('ffprobe',['-v','error','-select_streams','a:0','-show_entries','stream=codec_name,sample_rate,channels','-of','json',exported.path],{encoding:'utf8'});
  assert.equal(probeAudio.status,0,probeAudio.stderr);
  const stream=JSON.parse(probeAudio.stdout).streams[0];
  assert.equal(stream.codec_name,'aac');
  assert.equal(Number(stream.sample_rate),48000);
  assert.equal(Number(stream.channels),2);
  const vol=spawnSync('ffmpeg',['-hide_banner','-i',exported.path,'-af','volumedetect','-f','null','-'],{encoding:'utf8'});
  assert.equal(vol.status,0);
  const match=vol.stderr.match(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/);
  assert.ok(match&&Number(match[1])>-45,`expected audible mixed audio track, got ${match?.[1]} dB`);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('FFmpeg applies clipId-scoped regional mask and RGBA overlay matching editor visualEdits payload',async t=>{
 const ffmpeg=spawnSync('ffmpeg',['-version'],{encoding:'utf8'}),ffprobe=spawnSync('ffprobe',['-version'],{encoding:'utf8'});
 if(ffmpeg.error||ffprobe.error){t.skip('FFmpeg/ffprobe não instalados no runner.');return;}
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-clipid-visual-'));
 try{
  const videoA=path.join(dir,'a.mp4'),videoB=path.join(dir,'b.mp4'),badge=path.join(dir,'badge.png');
  assert.equal(spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','testsrc2=s=160x90:r=24:d=1','-c:v','libx264','-pix_fmt','yuv420p',videoA],{encoding:'utf8'}).status,0);
  assert.equal(spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','color=c=blue:s=160x90:r=24:d=1','-c:v','libx264','-pix_fmt','yuv420p',videoB],{encoding:'utf8'}).status,0);
  assert.equal(spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','color=c=green@0.8:s=40x40','-frames:v','1','-pix_fmt','rgba',badge],{encoding:'utf8'}).status,0);
  const files=new Map([['clip_1',videoA],['clip_2',videoB],['badge_1',badge]]);
  const objectStorage={get:async(projectId,id)=>({path:files.get(id),metadata:{projectId,id,mimeType:id==='badge_1'?'image/png':'video/mp4'}}),put:async(stream,options)=>{let bytes=0;for await(const chunk of stream)bytes+=chunk.length;return {id:options.objectId,size:bytes,projectId:options.projectId};}};
  const service=createVideoPostProductionService({objectStorage,outputDir:path.join(dir,'exports')});
  const result=await service.render({
   projectId:'p_clipid_visual',
   format:'480p',
   fps:24,
   clips:[
    {id:'tl_clip_1',objectId:'clip_1',duration:1,transition:'cut'},
    {id:'tl_clip_2',objectId:'clip_2',duration:1,transition:'cut'}
   ],
   visualEdits:[
    {id:'m1',kind:'mask',clipId:'tl_clip_1',startAt:0.2,duration:0.6,x:10,y:10,width:30,height:30,strength:24},
    {id:'o1',kind:'overlay',clipId:'tl_clip_2',assetId:'badge_1',startAt:1.1,duration:0.8,x:60,y:15,width:25,height:30,strength:1}
   ]
  });
  assert.equal(result.visualEditsRendered,2);
  assert.equal(result.compositedLayers,1);
  assert.ok(result.sizeBytes>1024);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('FFmpeg renders keyframed moving mask tracking intervals and ducks music during narration',async t=>{
 const ffmpeg=spawnSync('ffmpeg',['-version'],{encoding:'utf8'}),ffprobe=spawnSync('ffprobe',['-version'],{encoding:'utf8'});
 if(ffmpeg.error||ffprobe.error){t.skip('FFmpeg/ffprobe não instalados no runner.');return;}
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-duck-track-'));
 try{
  const video=path.join(dir,'v.mp4'),music=path.join(dir,'music.wav'),nar=path.join(dir,'nar.wav');
  assert.equal(spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','testsrc2=s=160x90:r=24:d=2','-c:v','libx264','-pix_fmt','yuv420p',video],{encoding:'utf8'}).status,0);
  assert.equal(spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','sine=frequency=220:sample_rate=48000:duration=2','-c:a','pcm_s16le',music],{encoding:'utf8'}).status,0);
  assert.equal(spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','sine=frequency=520:sample_rate=48000:duration=0.8','-c:a','pcm_s16le',nar],{encoding:'utf8'}).status,0);
  const files=new Map([['v1',video],['m1',music],['n1',nar]]);
  const objectStorage={get:async(projectId,id)=>({path:files.get(id),metadata:{projectId,id,mimeType:id==='v1'?'video/mp4':'audio/wav'}}),put:async(stream,options)=>{let bytes=0;for await(const chunk of stream)bytes+=chunk.length;return {id:options.objectId,size:bytes,projectId:options.projectId};}};
  const service=createVideoPostProductionService({objectStorage,outputDir:path.join(dir,'exports')});
  const result=await service.render({
   projectId:'p_duck_track',
   format:'480p',
   fps:24,
   clips:[{id:'c1',objectId:'v1',duration:2,transition:'cut',audioGain:0}],
   visualEdits:[
    {
     id:'tracked_mask',kind:'mask',clipId:'c1',startAt:0,duration:1.8,x:10,y:10,width:20,height:20,strength:10,
     keyframes:[
      {time:0,x:10,y:10,width:20,height:20},
      {time:0.9,x:55,y:45,width:25,height:25}
     ]
    }
   ],
   audioTracks:[
    {assetId:'m1',name:'bg',kind:'music',startAt:0,duration:2,gain:90,fadeIn:0,fadeOut:0,ducking:true},
    {assetId:'n1',name:'voz',kind:'narration',startAt:0.5,duration:0.8,gain:110,fadeIn:0.05,fadeOut:0.05}
   ]
  });
  assert.equal(result.visualEditsRendered,1);
  assert.equal(result.audioPresent,true);
  assert.ok(result.sizeBytes>1024);
 }finally{await rm(dir,{recursive:true,force:true});}
});


test('FFmpeg renders 240p low-resolution timeline exports at 426x240',async t=>{
 const ffmpeg=spawnSync('ffmpeg',['-version'],{encoding:'utf8'}),ffprobe=spawnSync('ffprobe',['-version'],{encoding:'utf8'});
 if(ffmpeg.error||ffprobe.error){t.skip('FFmpeg/ffprobe não instalados no runner.');return;}
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-240p-export-'));
 try{
  const video=path.join(dir,'source.mp4');
  const created=spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','testsrc2=s=160x90:r=24:d=1','-c:v','libx264','-pix_fmt','yuv420p',video],{encoding:'utf8'});
  assert.equal(created.status,0,created.stderr);
  const objectStorage={get:async(projectId,id)=>({path:video,metadata:{projectId,id,mimeType:'video/mp4'}}),put:async(stream,options)=>{let bytes=0;for await(const chunk of stream)bytes+=chunk.length;return {id:options.objectId,size:bytes,projectId:options.projectId};}};
  const service=createVideoPostProductionService({objectStorage,outputDir:path.join(dir,'exports')});
  const result=await service.render({projectId:'project_240p',format:'240p',fps:24,clips:[{id:'clip_240',objectId:'clip_240',duration:1,transition:'cut',audioGain:0}]});
  assert.equal(result.width,426);assert.equal(result.height,240);assert.ok(result.sizeBytes>1024);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('FFmpeg applies approved per-frame camera homography to an inserted object',async t=>{
 const ffmpeg=spawnSync('ffmpeg',['-version'],{encoding:'utf8'}),ffprobe=spawnSync('ffprobe',['-version'],{encoding:'utf8'});
 if(ffmpeg.error||ffprobe.error){t.skip('FFmpeg/ffprobe não instalados no runner.');return;}
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-camera-track-'));
 try{
  const video=path.join(dir,'source.mp4'),overlay=path.join(dir,'object.png');
  const a=spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','testsrc2=s=160x90:r=24:d=1','-c:v','libx264','-pix_fmt','yuv420p',video],{encoding:'utf8'});
  const b=spawnSync('ffmpeg',['-hide_banner','-y','-v','error','-f','lavfi','-i','color=c=yellow:s=48x48','-frames:v','1',overlay],{encoding:'utf8'});
  assert.equal(a.status,0,a.stderr);assert.equal(b.status,0,b.stderr);
  const files=new Map([['clip_camera',video],['object_camera',overlay]]);
  const objectStorage={get:async(projectId,id)=>({path:files.get(id),metadata:{projectId,id,mimeType:id==='object_camera'?'image/png':'video/mp4'}}),put:async(stream,options)=>{let bytes=0;for await(const chunk of stream)bytes+=chunk.length;return {id:options.objectId,size:bytes,projectId:options.projectId};}};
  const service=createVideoPostProductionService({objectStorage,outputDir:path.join(dir,'exports')});
  const identity=[1,0,0,0,1,0,0,0,1],translated=[1,0,8,0,1,0,0,0,1];
  const result=await service.render({projectId:'project_camera',format:'480p',fps:24,clips:[{id:'clip_camera_timeline',objectId:'clip_camera',videoId:'video_camera',duration:1,transition:'cut',audioGain:0}],visualEdits:[{
   id:'tracked_object',kind:'overlay',clipId:'clip_camera_timeline',assetId:'object_camera',startAt:0,duration:.9,x:20,y:20,width:25,height:30,strength:1,
   cameraTrackApproved:true,cameraTrackSourceSize:{width:160,height:90},
   cameraTrack:[{time:0,confidence:1,corners:[[0,0],[1,0],[1,1],[0,1]],homography:identity},{time:.8,confidence:.9,corners:[[.05,0],[1.05,0],[1.05,1],[.05,1]],homography:translated}]
  }]});
  assert.equal(result.visualEditsRendered,1);assert.ok(result.sizeBytes>1024);
 }finally{await rm(dir,{recursive:true,force:true});}
});

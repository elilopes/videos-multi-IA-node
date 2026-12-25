import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {createNativeNodeLibrary} from './native-node-library.mjs';

test('native node library registers core, model, sampling and video node families',()=>{
 const library=createNativeNodeLibrary({modelsRoot:path.resolve('data/models')});
 const catalog=library.catalog();const types=new Set(catalog.map(item=>item.type));
 for(const type of ['core.constant','model.checkpoint.load','model.lora.apply','model.vae.load','model.controlnet.load','sampling.k_sampler','video.generate'])assert.ok(types.has(type),type);
 assert.ok(catalog.length>=13);
});
test('model loader rejects paths outside model library',async()=>{
 const library=createNativeNodeLibrary({modelsRoot:path.resolve('data/models'),pythonRuntime:{invoke:async()=>{throw new Error('must not run');}}});
 await assert.rejects(()=>library.nodeTypes['model.checkpoint.load'].execute({node:{id:'x',inputs:{model:'../../etc/passwd'}}}),/dentro da biblioteca/);
});
test('video generation fails explicitly without a compatible Python adapter',async()=>{
 const library=createNativeNodeLibrary();
 await assert.rejects(()=>library.nodeTypes['video.generate'].execute({node:{id:'x',inputs:{modelPath:'model',prompt:'A moving scene'}},inputs:{model:{modelPath:'/models/model'},prompt:'A moving scene'}}),error=>error.code==='DIFFUSERS_RUNTIME_UNAVAILABLE');
});

test('native node catalog exposes a video control input and CogVideoX Fun control pipeline adapter',async()=>{
 const {createNativeNodeLibrary}=await import('./native-node-library.mjs');
 const library=createNativeNodeLibrary({modelsRoot:'/tmp/multiai-test-models',invoke:async()=>({})});
 const catalog=library.catalog();
 assert.ok(catalog.some(node=>node.type==='model.controlnet.load'));
 assert.ok(catalog.some(node=>node.type==='video.control.load'));
 assert.equal(library.nodeTypes['video.generate'].inputs.controlVideo.type,'object');
});


test('control video loader rejects non-video files before Python inference',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-control-video-'));
 try{
  await writeFile(path.join(dir,'not-video.txt'),'x');
  const library=createNativeNodeLibrary({modelsRoot:dir,pythonRuntime:{invoke:async()=>{throw new Error('must not invoke');}}});
  await assert.rejects(()=>library.nodeTypes['video.control.load'].execute({node:{id:'control',inputs:{path:'not-video.txt'}}}),error=>error.code==='CONTROL_VIDEO_INVALID');
 }finally{await rm(dir,{recursive:true,force:true});}
});

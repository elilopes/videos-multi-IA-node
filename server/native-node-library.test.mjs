import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {createNativeNodeLibrary} from './native-node-library.mjs';

test('native node library registers core, model, sampling and video node families',()=>{
 const library=createNativeNodeLibrary({modelsRoot:path.resolve('data/models')});
 const catalog=library.catalog();const types=new Set(catalog.map(item=>item.type));
 for(const type of ['core.constant','model.checkpoint.load','model.lora.apply','model.vae.load','model.controlnet.load','model.motion_adapter.load','sampling.k_sampler','video.generate'])assert.ok(types.has(type),type);
 assert.ok(catalog.length>=22);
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

test('motion adapter node validates a Diffusers component directory and returns its path',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-motion-adapter-'));
 try{
  await writeFile(path.join(dir,'config.json'),JSON.stringify({}));
  const library=createNativeNodeLibrary({modelsRoot:dir});
  const result=await library.nodeTypes['model.motion_adapter.load'].execute({node:{id:'motion',inputs:{motionAdapter:'.'}}});
  assert.equal(result.motionAdapter.motionAdapterPath,dir);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('checkpoint loader preserves explicit architecture adapter id',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-model-adapter-'));
 try{
  await writeFile(path.join(dir,'model_index.json'),JSON.stringify({}));
  const library=createNativeNodeLibrary({modelsRoot:dir});
  const result=await library.nodeTypes['model.checkpoint.load'].execute({node:{id:'model',inputs:{model:'.',modelId:'wan'}}});
  assert.equal(result.model.modelId,'wan');
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('native library exposes typed utility, conditioning, LoRA stack, video and sampling nodes',()=>{
 const library=createNativeNodeLibrary();const catalog=library.catalog();const types=new Set(catalog.map(item=>item.type));
 for(const type of ['core.string','core.number','core.boolean','core.array','core.switch','core.math','conditioning.prompt','conditioning.combine','model.lora.stack','video.settings','sampling.config'])assert.ok(types.has(type),type);
 assert.equal(library.nodeTypes['core.math'].execute({node:{inputs:{a:6,b:7,operation:'multiply'}}}).value,42);
 assert.deepEqual(library.nodeTypes['conditioning.combine'].execute({node:{inputs:{prefix:'A',positive:'red fox',suffix:'in snow',negative:'blur'}}}),{prompt:{prompt:'A red fox in snow',negativePrompt:'blur'}});
 assert.throws(()=>library.nodeTypes['sampling.config'].execute({node:{inputs:{steps:0}}}),error=>error.code==='NODE_INPUT_INVALID');
});

test('LoRA loader validates weight files and bounds the adapter weight',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-lora-'));
 try{
  await writeFile(path.join(dir,'valid.safetensors'),'weights');
  await writeFile(path.join(dir,'invalid.txt'),'weights');
  const library=createNativeNodeLibrary({modelsRoot:dir});
  const valid=await library.nodeTypes['model.lora.apply'].execute({node:{id:'lora',inputs:{lora:'valid.safetensors',scale:1.25}},inputs:{model:{modelPath:path.join(dir,'base'),modelId:'cog2'}}});
  assert.equal(valid.pipeline.loras[0].weight,1.25);
  await assert.rejects(()=>library.nodeTypes['model.lora.apply'].execute({node:{id:'lora',inputs:{lora:'invalid.txt'}}}),error=>error.code==='LORA_FORMAT_INVALID');
  await assert.rejects(()=>library.nodeTypes['model.lora.apply'].execute({node:{id:'lora',inputs:{lora:'valid.safetensors',scale:3}}}),error=>error.code==='NODE_INPUT_INVALID');
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('ControlNet node rejects video-control adapters that are not ControlNet weights',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-controlnet-'));
 try{
  await writeFile(path.join(dir,'config.json'),JSON.stringify({}));
  const library=createNativeNodeLibrary({modelsRoot:dir});
  await assert.rejects(()=>library.nodeTypes['model.controlnet.load'].execute({node:{id:'control',inputs:{controlnet:'.',adapter:'cogvideox-fun-control'}}}),error=>error.code==='CONTROL_ADAPTER_UNSUPPORTED');
  const result=await library.nodeTypes['model.controlnet.load'].execute({node:{id:'control',inputs:{controlnet:'.'}}});
  assert.equal(result.controlnet.adapter,'animatediff-controlnet');
 }finally{await rm(dir,{recursive:true,force:true});}
});


test('advanced conditioning nodes preserve weighted segments and multimodal references',()=>{
 const library=createNativeNodeLibrary();
 const weighted=library.nodeTypes['conditioning.weighted'].execute({node:{inputs:{negative:'blur',segments:[{text:'cinematic lighting',weight:1.5},{text:'wide shot',weight:.5}]}}});
 assert.deepEqual(weighted.prompt.weightedSegments,[{text:'cinematic lighting',weight:1.5},{text:'wide shot',weight:.5}]);
 const bundle=library.nodeTypes['conditioning.bundle'].execute({node:{inputs:{prompt:weighted.prompt,mask:{maskPath:'/models/mask.png'},controlnetScale:.8}}});
 assert.equal(bundle.conditioning.mask.maskPath,'/models/mask.png');assert.equal(bundle.conditioning.controlnetScale,.8);
 assert.throws(()=>library.nodeTypes['conditioning.weighted'].execute({node:{inputs:{segments:[{text:'zero',weight:0}]}}}),error=>error.code==='NODE_INPUT_INVALID');
});
test('frame and mask operators delegate extraction, transforms and mask composition to Python runtime',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-frames-masks-'));
 try{
  const video=path.join(dir,'source.mp4'),mask=path.join(dir,'mask.png');await writeFile(video,'video');await writeFile(mask,'mask');
  const calls=[];const library=createNativeNodeLibrary({modelsRoot:dir,pythonRuntime:{invoke:async(operation,payload)=>{calls.push({operation,payload});if(operation==='extract_frames')return {framePaths:['/tmp/frame-0.png'],count:1};if(operation==='transform_frames')return {framePaths:['/tmp/frame-rotated.png'],count:1};if(operation==='encode_frames')return {path:'/tmp/sequence.mp4',frames:1,fps:24};return {maskPath:'/tmp/combined-mask.png',width:64,height:64};}}});
  const extracted=await library.nodeTypes['frame.extract'].execute({node:{inputs:{path:'source.mp4',stride:2}}});
  assert.equal(extracted.sequence.count,1);assert.equal(calls[0].operation,'extract_frames');
  const transformed=await library.nodeTypes['frame.transform'].execute({inputs:{sequence:extracted.sequence,transform:{rotation:90}}});
  assert.equal(transformed.sequence.count,1);assert.equal(calls[1].payload.transform.rotation,90);
  const encoded=await library.nodeTypes['frame.sequence.render'].execute({inputs:{sequence:transformed.sequence,fps:24}});assert.equal(encoded.video.path,'/tmp/sequence.mp4');assert.equal(calls[2].operation,'encode_frames');
  const loaded=await library.nodeTypes['mask.load'].execute({node:{inputs:{path:'mask.png',invert:true}}});
  const combined=await library.nodeTypes['mask.combine'].execute({node:{inputs:{masks:[loaded.mask],operation:'union',feather:2}}});
  assert.equal(combined.mask.maskPath,'/tmp/combined-mask.png');assert.equal(calls[3].operation,'combine_masks');
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('native node library exposes frame, mask and conditioning operators',()=>{
 const types=new Set(createNativeNodeLibrary().catalog().map(item=>item.type));
 for(const type of ['conditioning.weighted','conditioning.bundle','frame.extract','frame.select','frame.transform','frame.sequence.render','mask.load','mask.combine'])assert.ok(types.has(type),type);
});

test('native extension catalog adds executable component, conditioning, frame, mask and image operators',()=>{
 const library=createNativeNodeLibrary({modelsRoot:'/tmp/multiai-extension-tests',pythonRuntime:{invoke:async()=>({})}});
 const types=new Set(library.catalog().map(item=>item.type));
 for(const type of ['model.vae.apply','model.controlnet.apply','model.motion_adapter.apply','model.lora.remove','conditioning.image','conditioning.video','conditioning.mask','conditioning.merge','sampling.scheduler.validate','frame.reverse','frame.range','mask.invert','mask.threshold','mask.feather','image.inspect','image.transform','image.composite'])assert.ok(types.has(type),type);
});
test('architecture scheduler validator rejects unsupported scheduler and accepts matching scheduler',()=>{
 const nodes=createNativeNodeLibrary().nodeTypes;
 assert.deepEqual(nodes['sampling.scheduler.validate'].execute({inputs:{modelId:'wan-2.1',scheduler:'flowmatch_euler'}}).sampling,{modelId:'wan-2.1',scheduler:'flowmatch_euler',validated:true});
 assert.throws(()=>nodes['sampling.scheduler.validate'].execute({inputs:{modelId:'wan-2.1',scheduler:'euler'}}),error=>error.code==='SCHEDULER_INCOMPATIBLE');
});
test('frame reverse and range operators preserve deterministic frame ordering',()=>{
 const nodes=createNativeNodeLibrary().nodeTypes,sequence={framePaths:['a','b','c','d'],count:4};
 assert.deepEqual(nodes['frame.reverse'].execute({inputs:{sequence}}).sequence.framePaths,['d','c','b','a']);
 assert.deepEqual(nodes['frame.range'].execute({inputs:{sequence,start:1,end:4,stride:2}}).sequence.framePaths,['b','d']);
});
test('LoRA removal only removes the selected adapter',()=>{
 const node=createNativeNodeLibrary().nodeTypes['model.lora.remove'];
 const result=node.execute({inputs:{pipeline:{modelPath:'/models/base',loras:[{name:'one',path:'/models/one.safetensors'},{name:'two',path:'/models/two.safetensors'}]},name:'one'}});
 assert.deepEqual(result.pipeline.loras,[{name:'two',path:'/models/two.safetensors'}]);
});
test('image adapter operations call the Python worker with validated transformations',async()=>{
 const calls=[],library=createNativeNodeLibrary({modelsRoot:'/tmp/multiai-extension-tests',pythonRuntime:{invoke:async(operation,payload)=>{calls.push({operation,payload});return {imagePath:'/tmp/out.png',width:64,height:64};}}});
 const image={imagePath:'/tmp/source.png'};
 await library.nodeTypes['image.inspect'].execute({inputs:{image}});
 await library.nodeTypes['image.transform'].execute({inputs:{image,rotation:90,width:64,height:64}});
 await library.nodeTypes['image.composite'].execute({inputs:{base:image,layers:[{imagePath:'/tmp/layer.png',x:2,y:3,opacity:.5}]}});
 assert.deepEqual(calls.map(item=>item.operation),['inspect_image','transform_image','composite_images']);
 assert.equal(calls[1].payload.transform.rotation,90);
});
test('mask operators delegate invert, threshold and feather to the real worker',async()=>{
 const calls=[],library=createNativeNodeLibrary({pythonRuntime:{invoke:async(operation,payload)=>{calls.push({operation,payload});return {maskPath:'/tmp/mask.png'};}}});
 const mask={maskPath:'/tmp/source.png'};
 await library.nodeTypes['mask.invert'].execute({inputs:{mask}});
 await library.nodeTypes['mask.threshold'].execute({inputs:{mask,threshold:128}});
 await library.nodeTypes['mask.feather'].execute({inputs:{mask,radius:3}});
 assert.deepEqual(calls.map(item=>item.payload.operation),['invert','union','union']);
 assert.equal(calls[1].payload.threshold,128);assert.equal(calls[2].payload.feather,3);
});

test('scheduler validator resolves registered short model IDs and normalizes CogVideoX scheduler aliases',()=>{
 const node=createNativeNodeLibrary().nodeTypes['sampling.scheduler.validate'];
 assert.deepEqual(node.execute({inputs:{modelId:'cog5',scheduler:'cogvideox_ddim'}}).sampling,{modelId:'cog5',scheduler:'ddim',validated:true});
 assert.deepEqual(node.execute({inputs:{modelId:'wan-vace',scheduler:'flowmatch_euler'}}).sampling,{modelId:'wan-vace',scheduler:'flowmatch_euler',validated:true});
 assert.throws(()=>node.execute({inputs:{modelId:'cog2',scheduler:'euler'}}),error=>error.code==='SCHEDULER_INCOMPATIBLE');
});

test('frame.last_capture extracts the final frame for scene continuity and compatibility planners guard VRAM/components',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-last-cap-'));
 try{
  const video=path.join(dir,'scene.mp4');await writeFile(video,'mp4');
  const library=createNativeNodeLibrary({modelsRoot:dir,pythonRuntime:{invoke:async()=>({framePaths:['/tmp/f0.png','/tmp/f-last.png'],count:2})}});
  const out=await library.nodeTypes['frame.last_capture'].execute({node:{inputs:{path:'scene.mp4'}}});
  assert.equal(out.image.imagePath,'/tmp/f-last.png');
  assert.equal(out.image.kind,'last-frame');

  const {recommendMemoryExecutionPlan,validateLoRAAndComponentCompatibility}=await import('./hardware-compatibility-matrix.mjs');
  const lowVram=recommendMemoryExecutionPlan({modelId:'cog5',device:'cuda',platform:'linux',freeVramBytes:8*1024**3,weightsBytes:14*1024**3,bitsandbytesAvailable:true});
  assert.equal(lowVram.offload,'sequential');
  assert.equal(lowVram.quantization,'int4');
  const dml=recommendMemoryExecutionPlan({modelId:'cog2',device:'directml',platform:'win32',freeVramBytes:8*1024**3,weightsBytes:6*1024**3,bitsandbytesAvailable:false});
  assert.equal(dml.quantization,'none');
  const mismatch=validateLoRAAndComponentCompatibility({modelId:'cog5',vaePath:'/models/wan21/vae',motionAdapterPath:'/models/animatediff'});
  assert.equal(mismatch.compatible,false);
  assert.ok(mismatch.issues.length>=2);
 }finally{await rm(dir,{recursive:true,force:true});}
});


test('registers native SAM2, ProPainter and E2FGVI inference operators', () => {
 const library=createNativeNodeLibrary({restorationRuntime:{invoke:async()=>({})}});
 const types=new Set(library.catalog().map(item=>item.type));
 for(const type of ['video.restoration.sam2.track','video.restoration.propainter.inpaint','video.restoration.e2fgvi.inpaint']) assert.ok(types.has(type),type);
});

test('SAM2 operator forwards video prompts to the real restoration runtime', async () => {
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-sam2-node-'));
 try {
  await writeFile(path.join(dir,'source.mp4'),'video');
  const calls=[];
  const library=createNativeNodeLibrary({modelsRoot:dir,restorationRuntime:{invoke:async(component,payload)=>{calls.push({component,payload});return {component,maskPaths:['/tmp/mask-000001.png'],count:1};}}});
  const result=await library.nodeTypes['video.restoration.sam2.track'].execute({node:{inputs:{videoPath:'source.mp4',config:'sam2.1/sam2.1_hiera_l.yaml',box:[10,10,90,90],objectId:3}}});
  assert.equal(result.maskSequence.component,'sam2');
  assert.equal(calls[0].component,'sam2');
  assert.deepEqual(calls[0].payload.box,[10,10,90,90]);
 } finally { await rm(dir,{recursive:true,force:true}); }
});

test('ProPainter and E2FGVI require explicit approval before validating or invoking inpainting', async () => {
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-restoration-inputs-'));
 try {
  await writeFile(path.join(dir,'source.mp4'),'video');
  await writeFile(path.join(dir,'mask.png'),'mask');
  const calls=[];
  const library=createNativeNodeLibrary({modelsRoot:dir,restorationRuntime:{invoke:async(component,payload)=>{calls.push(component);return {path:'/tmp/out.mp4'};}}});
  const approval=(nodeId,nodeType)=>({workflowId:'workflow-1',restorationApprovals:[{nodeId,nodeType,workflowId:'workflow-1',approved:true,approvedAt:new Date().toISOString()}]});
  const propainter=library.nodeTypes['video.restoration.propainter.inpaint'];
  const e2fgvi=library.nodeTypes['video.restoration.e2fgvi.inpaint'];
  await assert.rejects(()=>propainter.execute({node:{id:'pp',type:'video.restoration.propainter.inpaint',inputs:{videoPath:'source.mp4',maskPath:'missing.png'}}}),error=>error.code==='RESTORATION_APPROVAL_REQUIRED');
  await assert.rejects(()=>e2fgvi.execute({node:{id:'e2',type:'video.restoration.e2fgvi.inpaint',inputs:{videoPath:'source.mp4',maskPath:'mask.png'}}}),error=>error.code==='RESTORATION_APPROVAL_REQUIRED');
  await assert.rejects(()=>propainter.execute({node:{id:'pp',type:'video.restoration.propainter.inpaint',inputs:{videoPath:'source.mp4',maskPath:'missing.png'}},context:{workflowId:'another-workflow',restorationApprovals:[{nodeId:'pp',nodeType:'video.restoration.propainter.inpaint',workflowId:'workflow-1',approved:true,approvedAt:new Date().toISOString()}]}}),error=>error.code==='RESTORATION_APPROVAL_REQUIRED');
  await assert.rejects(()=>e2fgvi.execute({node:{id:'e2',type:'video.restoration.e2fgvi.inpaint',inputs:{videoPath:'source.mp4',maskPath:'mask.png'}},context:{workflowId:'workflow-1',restorationApprovals:[{nodeId:'e2',nodeType:'video.restoration.e2fgvi.inpaint',workflowId:'workflow-1',approved:true,approvedAt:new Date(Date.now()-16*60*1000).toISOString()}]}}),error=>error.code==='RESTORATION_APPROVAL_REQUIRED');
  await assert.rejects(()=>propainter.execute({node:{id:'pp',type:'video.restoration.propainter.inpaint',inputs:{videoPath:'source.mp4',maskPath:'missing.png'}},context:approval('pp','video.restoration.propainter.inpaint')}),error=>error.code==='MODEL_NOT_FOUND');
  await assert.rejects(()=>e2fgvi.execute({node:{id:'e2',type:'video.restoration.e2fgvi.inpaint',inputs:{videoPath:'source.mp4',maskPath:'mask.png'}},context:approval('e2','video.restoration.e2fgvi.inpaint')}),error=>error.code==='MASK_SEQUENCE_INVALID');
  assert.deepEqual(calls,[]);
 } finally { await rm(dir,{recursive:true,force:true}); }
});

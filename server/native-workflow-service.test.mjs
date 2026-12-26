import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createWorkflow } from './workflow-engine.mjs';
import { createNativeWorkflowService } from './native-workflow-service.mjs';
import { createNativeNodeLibrary } from './native-node-library.mjs';
import { createNativeVideoWorkflowNodes } from './native-video-workflow-nodes.mjs';

test('native workflow service persists definitions and executes inline without owning a job queue',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-native-'));
 try{
  const service=createNativeWorkflowService({statePath:path.join(dir,'state.json')});await service.recover();
  const workflow=createWorkflow({id:'native-test',nodes:[{id:'a',type:'core.constant',inputs:{value:'hello'}},{id:'b',type:'core.output'}],edges:[{from:{node:'a',port:'value'},to:{node:'b',port:'value'}}],outputs:[{name:'result',node:'b',port:'value'}]});
  workflow.projectId='project-1';
  await service.save(workflow);
  const result=await service.executeInline('native-test',{projectId:'project-1'},{jobId:'orchestrator-job-1'});
  assert.equal(result.outputs.result,'hello');assert.equal(service.capabilities().runtimeDependency,null);assert.equal(service.capabilities().execution,'video-orchestrator');assert.equal(service.list({projectId:'project-1'}).length,1);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('native service preserves imported workflows but refuses to execute unsupported nodes',async()=>{
 const service=createNativeWorkflowService();await service.save(createWorkflow({id:'unsupported-test',nodes:[{id:'x',type:'import.unsupported',status:'unsupported',executable:false}]}));
 await assert.rejects(()=>service.executeInline('unsupported-test'),/não possui implementação nativa/);
});
test('native service recovers workflow definitions from the old and new state formats',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-native-'));
 try{const statePath=path.join(dir,'state.json');const first=createNativeWorkflowService({statePath});await first.save(createWorkflow({id:'recover-me',nodes:[{id:'a',type:'core.constant',inputs:{value:1}}]}));const second=createNativeWorkflowService({statePath});await second.recover();assert.equal(second.get('recover-me').id,'recover-me');}
 finally{await rm(dir,{recursive:true,force:true});}
});
test('native service preserves imported unsupported graphs with imported port names',async()=>{
 const service=createNativeWorkflowService();const workflow=createWorkflow({id:'imported-graph',nodes:[{id:'load',type:'image.load',status:'unsupported',executable:false,inputs:{image:'ref.png'}},{id:'custom',type:'import.unsupported',status:'unsupported',executable:false,inputs:{}}],edges:[{id:'imported-link',from:{node:'load',port:'0'},to:{node:'custom',port:'0'}}]});
 const saved=await service.save(workflow);assert.equal(saved.edges.length,1);await assert.rejects(()=>service.executeInline('imported-graph'),/não possui implementação nativa/);
});


test('native model operators load checkpoint, chained LoRAs, VAE and ControlNet inputs into one Diffusers job',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-native-operators-'));
 try{
  const modelsRoot=path.join(dir,'models');await mkdir(path.join(modelsRoot,'cog5','loras'),{recursive:true});await mkdir(path.join(modelsRoot,'controlnet'),{recursive:true});await mkdir(path.join(modelsRoot,'vae'),{recursive:true});
  await writeFile(path.join(modelsRoot,'cog5','model_index.json'),'{}');await writeFile(path.join(modelsRoot,'cog5','loras','style.safetensors'),'lora');
  await writeFile(path.join(modelsRoot,'controlnet','config.json'),'{}');await writeFile(path.join(modelsRoot,'controlnet','model_index.json'),'{}');await writeFile(path.join(modelsRoot,'vae','config.json'),'{}');await writeFile(path.join(modelsRoot,'control.mp4'),'video');
  let invoked;
  const library=createNativeNodeLibrary({modelsRoot,pythonRuntime:{invoke:async(operation,payload,options)=>{invoked={operation,payload,options};return {path:'generated.mp4',frames:8,seed:7};}}});
  const service=createNativeWorkflowService({nodeTypes:library.nodeTypes});
  const workflow=createWorkflow({id:'operators-workflow',nodes:[
   {id:'model',type:'model.checkpoint.load',inputs:{model:'cog5'}},
   {id:'lora',type:'model.lora.apply',inputs:{lora:'cog5/loras/style.safetensors',scale:0.75}},
   {id:'vae',type:'model.vae.load',inputs:{vae:'vae'}},
   {id:'controlnet',type:'model.controlnet.load',inputs:{controlnet:'controlnet'}},
   {id:'controlVideo',type:'video.control.load',inputs:{path:'control.mp4'}},
   {id:'prompt',type:'text.encode',inputs:{text:'A cinematic tracking shot'}},
   {id:'generate',type:'video.generate',inputs:{frames:8,fps:8,width:832,height:480,steps:12,cfg:5,seed:7,controlnetScale:0.8,offload:'model',quantization:'none'}}
  ],edges:[
   {from:{node:'model',port:'model'},to:{node:'lora',port:'model'}},
   {from:{node:'model',port:'model'},to:{node:'generate',port:'model'}},
   {from:{node:'lora',port:'pipeline'},to:{node:'generate',port:'pipeline'}},
   {from:{node:'vae',port:'vae'},to:{node:'generate',port:'vae'}},
   {from:{node:'controlnet',port:'controlnet'},to:{node:'generate',port:'controlnet'}},
   {from:{node:'controlVideo',port:'controlVideo'},to:{node:'generate',port:'controlVideo'}},
   {from:{node:'prompt',port:'prompt'},to:{node:'generate',port:'prompt'}}
  ],outputs:[{name:'video',node:'generate',port:'video'}]});
  await service.save(workflow);
  const result=await service.executeInline('operators-workflow',{projectId:'project-ops'},{jobId:'job-ops'});
  assert.equal(result.outputs.video.path,'generated.mp4');
  assert.equal(invoked.operation,'generate_video');
  assert.equal(invoked.payload.modelId,'cog5');
  assert.equal(invoked.payload.loras[0].name,'style.safetensors');
  assert.equal(invoked.payload.loras[0].weight,0.75);
  assert.equal(invoked.payload.vaePath,path.join(modelsRoot,'vae'));
  assert.equal(invoked.payload.controlnetPath,path.join(modelsRoot,'controlnet'));
  assert.equal(invoked.payload.controlVideoPath,path.join(modelsRoot,'control.mp4'));
  assert.equal(invoked.payload.controlnetScale,0.8);
  assert.equal(invoked.payload.offload,'model');
 }finally{await rm(dir,{recursive:true,force:true});}
});


test('native workflow service registers typed timeline and post-production operators',async()=>{
 const service=createNativeWorkflowService();
 const caps=service.capabilities();
 for(const type of ['video.clip.source','video.trim','video.color.grade','video.stabilize','video.enhance','video.overlay','video.audio.track','video.render'])assert.ok(caps.registeredNodeTypes.includes(type),type);
 const workflow=createWorkflow({id:'timeline-contract',nodes:[
  {id:'source',type:'video.clip.source',inputs:{objectId:'asset-video',duration:12,trimStart:2,trimEnd:10}},
  {id:'trim',type:'video.trim',inputs:{start:1,end:6}},
  {id:'grade',type:'video.color.grade',inputs:{brightness:5,contrast:110,saturation:95}},
  {id:'stabilize',type:'video.stabilize',inputs:{enabled:true}},
  {id:'enhance',type:'video.enhance',inputs:{level:'balanced'}}
 ],edges:[
  {from:{node:'source',port:'clip'},to:{node:'trim',port:'clip'}},
  {from:{node:'trim',port:'clip'},to:{node:'grade',port:'clip'}},
  {from:{node:'grade',port:'clip'},to:{node:'stabilize',port:'clip'}},
  {from:{node:'stabilize',port:'clip'},to:{node:'enhance',port:'clip'}}
 ],outputs:[{name:'clip',node:'enhance',port:'clip'}]});
 const saved=await service.save(workflow);const result=await service.executeInline(saved.id);
 assert.equal(result.outputs.clip.objectId,'asset-video');assert.equal(result.outputs.clip.duration,5);assert.equal(result.outputs.clip.stabilize,true);assert.equal(result.outputs.clip.enhancement,'balanced');assert.equal(result.outputs.clip.contrast,110);
});
test('architecture contracts reject invalid LTX dimensions and temporal cadence',async()=>{
 const library=createNativeNodeLibrary();
 const service=createNativeWorkflowService({nodeTypes:library.nodeTypes});
 const workflow=createWorkflow({id:'ltx-invalid',nodes:[{id:'generate',type:'video.generate',inputs:{model:{modelId:'ltx23'},modelId:'ltx23',frames:24,width:854,height:480,steps:20,prompt:'scene'}}]});
 await assert.rejects(()=>service.save(workflow),error=>error.code==='NATIVE_WORKFLOW_INVALID'&&/múltiplo de 32|1 \+ k×8/.test(error.message));
});
test('architecture contracts accept aligned Wan generation parameters',async()=>{
 const library=createNativeNodeLibrary();
 const service=createNativeWorkflowService({nodeTypes:library.nodeTypes});
 const workflow=createWorkflow({id:'wan-valid',nodes:[{id:'generate',type:'video.generate',inputs:{model:{modelId:'wan22'},modelId:'wan22',frames:25,width:832,height:480,steps:20,prompt:'scene'}}]});
 const saved=await service.save(workflow);assert.equal(saved.id,'wan-valid');
});
test('post-production render operator delegates to the injected FFmpeg service',async()=>{
 let payload;
 const service=createNativeWorkflowService();
 const workflow=createWorkflow({id:'render-operator',nodes:[
  {id:'render',type:'video.render',inputs:{clips:[{objectId:'video-asset',duration:3}],audioTracks:[],format:'720p',fps:30}}
 ],outputs:[{name:'rendered',node:'render',port:'video'}]});
 await service.save(workflow);
 const result=await service.executeInline('render-operator',{projectId:'project-render',postProductionService:{render:async input=>{payload=input;return {id:'export-1',format:'mp4'};}}});
 assert.equal(result.outputs.rendered.id,'export-1');assert.equal(payload.projectId,'project-render');assert.equal(payload.clips[0].objectId,'video-asset');assert.equal(payload.fps,30);
});


test('architecture scheduler matrix rejects Euler on Wan and accepts FlowMatch Euler',async()=>{
 const library=createNativeNodeLibrary(),service=createNativeWorkflowService({nodeTypes:library.nodeTypes});
 const invalid=createWorkflow({id:'wan-euler-invalid',nodes:[{id:'generate',type:'video.generate',inputs:{model:{modelId:'wan'},modelId:'wan',frames:25,width:832,height:480,steps:20,prompt:'scene',scheduler:'default',sampler:'euler'}}]});
 await assert.rejects(()=>service.save(invalid),error=>error.code==='NATIVE_WORKFLOW_INVALID'&&/não é compatível/.test(error.message));
 const valid=createWorkflow({id:'wan-flowmatch-valid',nodes:[{id:'generate',type:'video.generate',inputs:{model:{modelId:'wan'},modelId:'wan',frames:25,width:832,height:480,steps:20,prompt:'scene',scheduler:'flowmatch_euler'}}]});
 assert.equal((await service.save(valid)).id,'wan-flowmatch-valid');
});
test('transform, composition and post-processing operators produce executable clip instructions',()=>{
 const videoNodes=createNativeVideoWorkflowNodes();
 const clip={objectId:'video-asset',duration:8};
 const transformed=videoNodes['video.transform'].execute({inputs:{clip,rotation:90,flipHorizontal:true,cropX:10,cropY:5,cropWidth:80,cropHeight:90}});
 assert.equal(transformed.clip.rotation,90);assert.equal(transformed.clip.flipHorizontal,true);assert.equal(transformed.clip.cropX,10);
 const composite=videoNodes['video.composite'].execute({inputs:{clip:transformed.clip,layers:[{assetId:'poster-asset',x:10,y:10,width:30,height:20,startAt:1,duration:3}]}});
 assert.equal(composite.clip.visualEdits[0].assetId,'poster-asset');assert.equal(composite.clip.visualEdits[0].clipId,'video-asset');
 const processed=videoNodes['video.postprocess'].execute({inputs:{clip:composite.clip,filterPreset:'cinematic',stabilize:true,enhancement:'strong',contrast:120}});
 assert.equal(processed.clip.filterPreset,'cinematic');assert.equal(processed.clip.stabilize,true);assert.equal(processed.clip.enhancement,'strong');assert.equal(processed.clip.contrast,120);
});
test('native service catalog exposes advanced frame, mask and composition operators',()=>{
 const service=createNativeWorkflowService({nodeTypes:createNativeNodeLibrary().nodeTypes});
 for(const type of ['frame.extract','frame.select','frame.transform','frame.sequence.render','mask.load','mask.combine','conditioning.weighted','conditioning.bundle','video.transform','video.frame.rate','video.composite','video.postprocess'])assert.ok(service.catalog().some(node=>node.type===type),type);
});


test('CogVideoX scheduler validation only accepts its registered DDIM scheduler',async()=>{
 const service=createNativeWorkflowService({nodeTypes:createNativeNodeLibrary().nodeTypes});
 const invalid=createWorkflow({id:'cog-euler-invalid',nodes:[{id:'generate',type:'video.generate',inputs:{model:{modelId:'cog5'},modelId:'cog5',frames:25,width:832,height:480,steps:20,prompt:'scene',sampler:'euler'}}]});
 await assert.rejects(()=>service.save(invalid),error=>error.code==='NATIVE_WORKFLOW_INVALID'&&/Scheduler euler não é compatível/.test(error.message));
 const valid=createWorkflow({id:'cog-ddim-valid',nodes:[{id:'generate',type:'video.generate',inputs:{model:{modelId:'cog5'},modelId:'cog5',frames:25,width:832,height:480,steps:20,prompt:'scene',scheduler:'ddim'}}]});
 assert.equal((await service.save(valid)).id,'cog-ddim-valid');
});


test('Wan VACE and AnimateDiff require their complete control input sets',async()=>{
 const service=createNativeWorkflowService({nodeTypes:createNativeNodeLibrary().nodeTypes});
 const vaceMissing=createWorkflow({id:'vace-no-video',nodes:[{id:'generate',type:'video.generate',inputs:{model:{modelId:'wan-vace'},modelId:'wan-vace',frames:25,width:832,height:480,steps:20,prompt:'scene',scheduler:'flowmatch_euler',mask:{maskPath:'mask.png'}}}]});
 await assert.rejects(()=>service.save(vaceMissing),error=>error.code==='NATIVE_WORKFLOW_INVALID'&&/Wan VACE exige um vídeo de controle/.test(error.message));
 const animateMissing=createWorkflow({id:'animate-no-control',nodes:[{id:'generate',type:'video.generate',inputs:{model:{modelId:'animatediff-controlnet'},modelId:'animatediff-controlnet',frames:16,width:512,height:512,steps:20,prompt:'scene'}}]});
 await assert.rejects(()=>service.save(animateMissing),error=>error.code==='NATIVE_WORKFLOW_INVALID'&&/AnimateDiff ControlNet exige/.test(error.message));
 const vaceValid=createWorkflow({id:'vace-valid',nodes:[{id:'generate',type:'video.generate',inputs:{model:{modelId:'wan-vace'},modelId:'wan-vace',frames:25,width:832,height:480,steps:20,prompt:'scene',scheduler:'flowmatch_euler',controlVideo:{controlVideoPath:'/models/control.mp4'},mask:{maskPath:'/models/mask.png'}}}]});
 assert.equal((await service.save(vaceValid)).id,'vace-valid');
});


test('video generation consumes a connected sampling configuration and validates its scheduler',async()=>{
 let payload;
 const library=createNativeNodeLibrary({pythonRuntime:{invoke:async(operation,value)=>{payload={operation,value};return {path:'/tmp/sampling-config-video.mp4',frames:25,seed:42};}}});
 const service=createNativeWorkflowService({nodeTypes:library.nodeTypes});
 const workflow=createWorkflow({id:'sampling-config-connected',nodes:[
  {id:'sampling',type:'sampling.config',inputs:{steps:12,guidanceScale:5,seed:42,scheduler:'flowmatch_euler'}},
  {id:'generate',type:'video.generate',inputs:{model:{modelId:'wan',modelPath:'/models/wan'},modelId:'wan',modelPath:'/models/wan',frames:25,width:832,height:480,prompt:'A river at sunrise'}}
 ],edges:[{from:{node:'sampling',port:'sampling'},to:{node:'generate',port:'sampling'}}],outputs:[{name:'video',node:'generate',port:'video'}]});
 await service.save(workflow);
 const result=await service.executeInline(workflow.id,{projectId:'project-sampling'});
 assert.equal(result.outputs.video.path,'/tmp/sampling-config-video.mp4');
 assert.equal(payload.operation,'generate_video');assert.equal(payload.value.steps,12);assert.equal(payload.value.guidanceScale,5);assert.equal(payload.value.seed,42);assert.equal(payload.value.scheduler,'flowmatch_euler');
});


test('Wan VACE combines weighted text, control video and frame mask in one generation request',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-vace-conditioning-'));
 try{
  await writeFile(path.join(dir,'control.mp4'),'video');await writeFile(path.join(dir,'mask.png'),'mask');
  let payload;
  const library=createNativeNodeLibrary({modelsRoot:dir,pythonRuntime:{invoke:async(operation,value)=>{payload={operation,value};return {path:'/tmp/vace-combined.mp4',frames:25,seed:11};}}});
  const service=createNativeWorkflowService({nodeTypes:library.nodeTypes});
  const workflow=createWorkflow({id:'vace-combined-conditioning',nodes:[
   {id:'weighted',type:'conditioning.weighted',inputs:{negative:'blur',segments:[{text:'cinematic river',weight:1.4},{text:'golden sunrise',weight:.6}]}},
   {id:'control',type:'video.control.load',inputs:{path:'control.mp4'}},
   {id:'mask',type:'mask.load',inputs:{path:'mask.png',threshold:128,feather:2}},
   {id:'bundle',type:'conditioning.bundle',inputs:{controlnetScale:.85}},
   {id:'generate',type:'video.generate',inputs:{model:{modelId:'wan-vace',modelPath:'/models/wan-vace'},modelId:'wan-vace',modelPath:'/models/wan-vace',frames:25,width:832,height:480,steps:20,scheduler:'flowmatch_euler'}}
  ],edges:[
   {from:{node:'weighted',port:'prompt'},to:{node:'bundle',port:'prompt'}},
   {from:{node:'control',port:'controlVideo'},to:{node:'bundle',port:'controlVideo'}},
   {from:{node:'mask',port:'mask'},to:{node:'bundle',port:'mask'}},
   {from:{node:'weighted',port:'prompt'},to:{node:'generate',port:'prompt'}},
   {from:{node:'bundle',port:'conditioning'},to:{node:'generate',port:'conditioning'}}
  ],outputs:[{name:'video',node:'generate',port:'video'}]});
  await service.save(workflow);
  const result=await service.executeInline(workflow.id,{projectId:'project-vace'});
  assert.equal(result.outputs.video.path,'/tmp/vace-combined.mp4');
  assert.equal(payload.operation,'generate_video');assert.equal(payload.value.modelId,'wan-vace');
  assert.equal(payload.value.weightedSegments.length,2);assert.equal(payload.value.controlVideoPath,path.join(dir,'control.mp4'));assert.equal(payload.value.maskPath,path.join(dir,'mask.png'));assert.equal(payload.value.maskThreshold,128);assert.equal(payload.value.maskFeather,2);assert.equal(payload.value.controlnetScale,.85);
 }finally{await rm(dir,{recursive:true,force:true});}
});

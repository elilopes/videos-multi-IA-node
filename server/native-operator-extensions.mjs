import path from 'node:path';

const fail=(message,code='NATIVE_NODE_ERROR',status=422)=>Object.assign(new Error(message),{code,status});
const finite=(value,fallback,min,max,label)=>{
 const number=Number(value??fallback);
 if(!Number.isFinite(number)||number<min||number>max)throw fail(label+' deve estar entre '+min+' e '+max+'.','NODE_INPUT_INVALID');
 return number;
};
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);

export function createNativeOperatorExtensions({modelsRoot,invoke,ensureMaskSource,ensureExists,safeModelPath}={}){
 const checkedPipeline=value=>{
  if(!object(value)||!value.modelPath)throw fail('Conecte um modelo carregado antes de aplicar o componente.','MODEL_INPUT_MISSING');
  return value;
 };
 const nodes={
  'model.vae.apply':{
   category:'Models',title:'Attach and Validate VAE',
   inputs:{model:{type:'object',required:true},vae:{type:'object',required:true},mode:{type:'string'},device:{type:'string'},dtype:{type:'string'}},
   outputs:['pipeline'],outputTypes:{pipeline:'object'},
   execute:async({inputs,signal})=>{
    const model=checkedPipeline(inputs.model),vae=inputs.vae;
    if(!vae?.vaePath)throw fail('O nó VAE não forneceu um caminho válido.','VAE_INPUT_MISSING');
    const result=await invoke('load_vae',{modelPath:model.modelPath,modelId:model.modelId,vaePath:vae.vaePath,mode:inputs.mode||'text-to-video',device:inputs.device||'auto',dtype:inputs.dtype||'float16'},signal);
    return {pipeline:{...model,vaePath:vae.vaePath,vaeCompatibility:result}};
   }
  },
  'model.controlnet.apply':{
   category:'Models',title:'Attach ControlNet',
   inputs:{pipeline:{type:'object',required:true},controlnet:{type:'object',required:true},scale:{type:'number'}},
   outputs:['pipeline'],outputTypes:{pipeline:'object'},
   execute:({inputs})=>{
    const pipeline=checkedPipeline(inputs.pipeline),controlnet=inputs.controlnet;
    if(!controlnet?.controlnetPath)throw fail('O nó ControlNet não forneceu pesos válidos.','CONTROLNET_INPUT_MISSING');
    const scale=finite(inputs.scale,1,0,2,'scale');
    return {pipeline:{...pipeline,controlnetPath:controlnet.controlnetPath,controlAdapter:controlnet.adapter||'animatediff-controlnet',controlnetScale:scale}};
   }
  },
  'model.motion_adapter.apply':{
   category:'Models',title:'Attach Motion Adapter',
   inputs:{pipeline:{type:'object',required:true},motionAdapter:{type:'object',required:true}},
   outputs:['pipeline'],outputTypes:{pipeline:'object'},
   execute:({inputs})=>{
    const pipeline=checkedPipeline(inputs.pipeline),adapter=inputs.motionAdapter;
    if(!adapter?.motionAdapterPath)throw fail('Motion Adapter não foi carregado.','MOTION_ADAPTER_INPUT_MISSING');
    return {pipeline:{...pipeline,motionAdapterPath:adapter.motionAdapterPath}};
   }
  },
  'model.lora.remove':{
   category:'Models',title:'Remove LoRA from Stack',
   inputs:{pipeline:{type:'object',required:true},name:{type:'string',required:true}},
   outputs:['pipeline'],outputTypes:{pipeline:'object'},
   execute:({inputs})=>{
    const pipeline=checkedPipeline(inputs.pipeline),name=String(inputs.name).trim();
    if(!name)throw fail('Informe o nome ou caminho da LoRA.','NODE_INPUT_INVALID');
    const before=Array.isArray(pipeline.loras)?pipeline.loras:[];
    const loras=before.filter(item=>item.name!==name&&item.path!==name&&path.basename(item.path||'')!==name);
    if(loras.length===before.length)throw fail('LoRA não encontrada na pilha: '+name,'LORA_NOT_FOUND',404);
    return {pipeline:{...pipeline,loras}};
   }
  },
  'conditioning.image':{
   category:'Conditioning',title:'Image Conditioning',
   inputs:{image:{type:'object',required:true},strength:{type:'number'},startFrame:{type:'number'},endFrame:{type:'number'}},
   outputs:['conditioning'],outputTypes:{conditioning:'object'},
   execute:({inputs})=>{
    if(!inputs.image?.imagePath)throw fail('Imagem de referência inválida.','IMAGE_INPUT_MISSING');
    return {conditioning:{image:inputs.image,strength:finite(inputs.strength,1,0,2,'strength'),startFrame:inputs.startFrame,endFrame:inputs.endFrame}};
   }
  },
  'conditioning.video':{
   category:'Conditioning',title:'Video Conditioning',
   inputs:{controlVideo:{type:'object',required:true},strength:{type:'number'},startFrame:{type:'number'},endFrame:{type:'number'}},
   outputs:['conditioning'],outputTypes:{conditioning:'object'},
   execute:({inputs})=>{
    if(!inputs.controlVideo?.controlVideoPath)throw fail('Vídeo de controle inválido.','CONTROL_VIDEO_INVALID');
    return {conditioning:{controlVideo:inputs.controlVideo,strength:finite(inputs.strength,1,0,2,'strength'),startFrame:inputs.startFrame,endFrame:inputs.endFrame}};
   }
  },
  'conditioning.mask':{
   category:'Conditioning',title:'Mask Conditioning',
   inputs:{mask:{type:'object',required:true},strength:{type:'number'}},
   outputs:['conditioning'],outputTypes:{conditioning:'object'},
   execute:({inputs})=>{
    if(!inputs.mask?.maskPath)throw fail('Máscara inválida.','MASK_SOURCE_INVALID');
    return {conditioning:{mask:inputs.mask,strength:finite(inputs.strength,1,0,2,'strength')}};
   }
  },
  'conditioning.merge':{
   category:'Conditioning',title:'Merge Multimodal Conditioning',
   inputs:{items:{type:'array',required:true},prompt:{type:['string','object']},negativePrompt:{type:'string'},controlnetScale:{type:'number'}},
   outputs:['conditioning'],outputTypes:{conditioning:'object'},
   inputSchemas:{items:{type:'array',minItems:1,maxItems:16,items:{type:'object'}}},
   execute:({inputs})=>{
    const result={prompt:inputs.prompt,negativePrompt:inputs.negativePrompt,controlnetScale:finite(inputs.controlnetScale,1,0,2,'controlnetScale')};
    for(const item of inputs.items){
     if(!object(item))throw fail('Cada item de condicionamento deve ser um objeto.');
     for(const key of ['image','controlVideo','mask','weightedSegments'])if(item[key]!==undefined)result[key]=item[key];
     if(item.conditioning&&object(item.conditioning))Object.assign(result,item.conditioning);
    }
    return {conditioning:result};
   }
  },
  'sampling.scheduler.validate':{
   category:'Sampling',title:'Validate Architecture Scheduler',
   inputs:{modelId:{type:'string',required:true},scheduler:{type:'string',required:true}},
   outputs:['sampling'],outputTypes:{sampling:'object'},
   execute:({inputs})=>{
    const id=String(inputs.modelId).toLowerCase(),scheduler=String(inputs.scheduler).toLowerCase();
    const aliases={'dpm++':'dpmpp_2m','dpm++_2m':'dpmpp_2m','dpm++_sde':'dpmpp_sde','euler_ancestral':'euler_a','flow-matching-euler':'flowmatch_euler','cogvideox_ddim':'ddim'};
    const selected=aliases[scheduler]||scheduler;
    const family=/cogvideo|cogvideox|^cog(?:2|5|15)$/.test(id)?'cogvideox':/wan/.test(id)?'wan':/hunyuan/.test(id)?'hunyuan':/ltx/.test(id)?'ltx':/svd|stable.?video/.test(id)?'svd':/animatediff/.test(id)?'animatediff':null;
    const allowed={cogvideox:['ddim','cogvideox_ddim'],wan:['flowmatch_euler'],hunyuan:['flowmatch_euler'],ltx:['flowmatch_euler'],svd:['euler'],animatediff:['euler','euler_a','heun','ddim','dpmpp_2m','dpmpp_sde','unipc']};
    if(!family)throw fail('Arquitetura não registrada para validação de scheduler: '+id,'MODEL_ARCHITECTURE_UNKNOWN');
    if(!allowed[family].includes(selected))throw fail('Scheduler '+selected+' incompatível com '+family+'. Opções: '+allowed[family].join(', '),'SCHEDULER_INCOMPATIBLE');
    return {sampling:{modelId:id,scheduler:selected,validated:true}};
   }
  },
  'frame.reverse':{
   category:'Frames',title:'Reverse Frame Sequence',
   inputs:{sequence:{type:'object',required:true}},
   outputs:['sequence'],outputTypes:{sequence:'object'},
   execute:({inputs})=>{
    const paths=inputs.sequence?.framePaths;
    if(!Array.isArray(paths)||!paths.length)throw fail('Sequência de frames vazia.','FRAME_SEQUENCE_INVALID');
    return {sequence:{...inputs.sequence,framePaths:[...paths].reverse(),count:paths.length,order:'reversed'}};
   }
  },
  'frame.range':{
   category:'Frames',title:'Select Frame Range',
   inputs:{sequence:{type:'object',required:true},start:{type:'number'},end:{type:'number'},stride:{type:'number'}},
   outputs:['sequence'],outputTypes:{sequence:'object'},
   execute:({inputs})=>{
    const paths=inputs.sequence?.framePaths;
    if(!Array.isArray(paths)||!paths.length)throw fail('Sequência de frames vazia.','FRAME_SEQUENCE_INVALID');
    const start=finite(inputs.start,0,0,paths.length-1,'start'),end=finite(inputs.end,paths.length,1,paths.length,'end'),stride=finite(inputs.stride,1,1,120,'stride');
    if(!Number.isInteger(start)||!Number.isInteger(end)||!Number.isInteger(stride)||end<=start)throw fail('Intervalo de frames inválido.');
    const selected=paths.filter((_,index)=>index>=start&&index<end&&(index-start)%stride===0);
    if(!selected.length)throw fail('Intervalo sem frames.','FRAME_SEQUENCE_INVALID');
    return {sequence:{...inputs.sequence,framePaths:selected,count:selected.length,sourceRange:{start,end,stride}}};
   }
  },
  'mask.invert':{
   category:'Masks',title:'Invert Mask',
   inputs:{mask:{type:'object',required:true}},
   outputs:['mask'],outputTypes:{mask:'object'},
   execute:async({inputs,signal})=>{
    const source=inputs.mask?.maskPath;
    if(!source)throw fail('Máscara inválida.','MASK_SOURCE_INVALID');
    const result=await invoke('combine_masks',{maskPaths:[source],operation:'invert'},signal);
    return {mask:{...result,invert:false}};
   }
  },
  'mask.threshold':{
   category:'Masks',title:'Threshold Mask',
   inputs:{mask:{type:'object',required:true},threshold:{type:'number',required:true}},
   outputs:['mask'],outputTypes:{mask:'object'},
   execute:async({inputs,signal})=>{
    const source=inputs.mask?.maskPath;if(!source)throw fail('Máscara inválida.','MASK_SOURCE_INVALID');
    const threshold=finite(inputs.threshold,128,0,255,'threshold');
    const result=await invoke('combine_masks',{maskPaths:[source],operation:'union',threshold,feather:0},signal);
    return {mask:{...result,invert:false,threshold,feather:0}};
   }
  },
  'mask.feather':{
   category:'Masks',title:'Feather Mask',
   inputs:{mask:{type:'object',required:true},radius:{type:'number',required:true}},
   outputs:['mask'],outputTypes:{mask:'object'},
   execute:async({inputs,signal})=>{
    const source=inputs.mask?.maskPath;if(!source)throw fail('Máscara inválida.','MASK_SOURCE_INVALID');
    const radius=finite(inputs.radius,1,0,64,'radius');
    const result=await invoke('combine_masks',{maskPaths:[source],operation:'union',feather:radius},signal);
    return {mask:{...result,invert:false,feather:radius}};
   }
  },
  'image.inspect':{
   category:'Image',title:'Inspect Image Dimensions',
   inputs:{image:{type:'object',required:true}},
   outputs:['image'],outputTypes:{image:'object'},
   execute:async({inputs,signal})=>{
    const source=inputs.image?.imagePath;if(!source)throw fail('Imagem inválida.','IMAGE_INPUT_MISSING');
    const result=await invoke('inspect_image',{imagePath:source},signal);
    return {image:{...inputs.image,...result}};
   }
  },
  'image.transform':{
   category:'Image',title:'Transform Image',
   inputs:{image:{type:'object',required:true},rotation:{type:'number'},flipHorizontal:{type:'boolean'},flipVertical:{type:'boolean'},width:{type:'number'},height:{type:'number'},crop:{type:'object'}},
   outputs:['image'],outputTypes:{image:'object'},
   execute:async({inputs,signal})=>{
    const source=inputs.image?.imagePath;if(!source)throw fail('Imagem inválida.','IMAGE_INPUT_MISSING');
    const transform={rotation:finite(inputs.rotation,0,0,270,'rotation'),flipHorizontal:inputs.flipHorizontal===true,flipVertical:inputs.flipVertical===true,width:inputs.width,height:inputs.height,crop:inputs.crop};
    if(![0,90,180,270].includes(transform.rotation))throw fail('rotation deve ser 0, 90, 180 ou 270.');
    const result=await invoke('transform_image',{imagePath:source,transform},signal);
    return {image:{...result,sourceImagePath:source}};
   }
  },
  'image.composite':{
   category:'Image',title:'Composite Image Layers',
   inputs:{base:{type:'object',required:true},layers:{type:'array',required:true}},
   outputs:['image'],outputTypes:{image:'object'},
   inputSchemas:{layers:{type:'array',minItems:1,maxItems:32,items:{type:'object',required:['imagePath'],properties:{imagePath:{type:'string'},x:{type:'number',minimum:0},y:{type:'number',minimum:0},opacity:{type:'number',minimum:0,maximum:1}}}}},
   execute:async({inputs,signal})=>{
    const base=inputs.base?.imagePath;if(!base)throw fail('Imagem base inválida.','IMAGE_INPUT_MISSING');
    const layers=inputs.layers.map(item=>({...item}));
    const result=await invoke('composite_images',{baseImagePath:base,layers},signal);
    return {image:result};
   }
  },
  'frame.last_capture':{
   category:'Frames',title:'Capture Last Frame for Continuity',
   inputs:{path:{type:'string',required:true}},
   outputs:['image'],outputTypes:{image:'object'},
   execute:async({node,inputs={},signal})=>{
    const p={...node?.inputs,...inputs};
    const videoPath=safeModelPath?safeModelPath(modelsRoot,p.path):String(p.path||'');
    if(!videoPath)throw fail('Caminho do vídeo é obrigatório para capturar o último frame.','CONTROL_VIDEO_INVALID');
    const extracted=await invoke('extract_frames',{videoPath,startFrame:0,stride:1},signal);
    const paths=Array.isArray(extracted?.framePaths)?extracted.framePaths:[];
    if(!paths.length)throw fail('Nenhum frame foi extraído do vídeo para continuidade.','FRAME_SEQUENCE_INVALID');
    return {image:{imagePath:paths[paths.length-1],sourceVideoPath:videoPath,frameCount:paths.length,kind:'last-frame'}};
   }
  }
 };
 return nodes;
}

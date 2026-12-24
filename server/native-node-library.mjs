import path from 'node:path';
import { promises as fs } from 'node:fs';

const fail=(message,code='NATIVE_NODE_ERROR',status=400)=>Object.assign(new Error(message),{code,status});
const safeModelPath=(root,value)=>{
 const raw=String(value||'').trim();if(!raw||raw.length>1024)throw fail('Informe o caminho ou identificador do modelo.');
 const resolved=path.resolve(root,raw);const relative=path.relative(path.resolve(root),resolved);
 if(relative.startsWith('..')||path.isAbsolute(relative))throw fail('O caminho do modelo precisa permanecer dentro da biblioteca de modelos do MultiAI.','MODEL_PATH_FORBIDDEN',403);
 return resolved;
};
const ensureExists=async file=>{const stat=await fs.stat(file).catch(()=>null);if(!stat)throw fail('Modelo ou peso não encontrado: '+path.basename(file),'MODEL_NOT_FOUND',404);return file;};
const ensureModelDirectory=async file=>{const stat=await fs.stat(file).catch(()=>null);if(!stat?.isDirectory())throw fail('O checkpoint precisa ser uma pasta Diffusers local: '+path.basename(file),'MODEL_NOT_FOUND',404);const config=await fs.stat(path.join(file,'model_index.json')).catch(()=>null);if(!config?.isFile())throw fail('A pasta não contém model_index.json e não é um pipeline Diffusers válido.','MODEL_FORMAT_INVALID',422);return file;};

export function createNativeNodeLibrary({pythonRuntime,modelsRoot=path.resolve('data/models')}={}){
 const runtime=async()=>{if(!pythonRuntime)throw fail('Adaptador Python/Diffusers não configurado.','DIFFUSERS_RUNTIME_UNAVAILABLE',503);return pythonRuntime;};
 const invoke=async(operation,payload,signal)=>{const adapter=await runtime();return adapter.invoke(operation,{modelsRoot,outputRoot:path.resolve(modelsRoot,'..','native-workflow-results'),...payload},{signal});};
 const nodes={
  'core.constant':{category:'Core',title:'Constant',execute:({node})=>({value:node.inputs?.value??null})},
  'core.object':{category:'Core',title:'Object',execute:({inputs})=>({value:inputs})},
  'core.merge':{category:'Core',title:'Merge',execute:({node,inputs})=>({value:{...(node.inputs?.base||{}),...inputs}})},
  'core.concat':{category:'Core',title:'Concatenate',execute:({node,inputs})=>({value:(node.inputs?.separator??'').toString()+(Object.values(inputs).map(value=>value??'').join(node.inputs?.joinWith??''))})},
  'core.select':{category:'Core',title:'Select',execute:({node,inputs})=>({value:inputs[String(node.inputs?.key||'')]??node.inputs?.default??null})},
  'core.output':{category:'Core',title:'Output',execute:({inputs})=>({value:inputs.value??inputs})},
  'model.checkpoint.load':{category:'Models',title:'Load Diffusion Model',inputs:{model:{type:'string',required:true}},outputs:['model'],execute:async({node})=>{const model=String(node.inputs?.model||node.inputs?.path||'');const modelPath=await ensureModelDirectory(safeModelPath(modelsRoot,model));return {model:{modelPath,modelId:node.id}};}},
  'model.lora.apply':{category:'Models',title:'Apply LoRA',inputs:{lora:{type:'string',required:true},model:{},modelPath:{type:'string'},scale:{type:'number'}},outputs:['pipeline'],execute:async({node,inputs})=>({pipeline:{modelPath:inputs.model?.modelPath||node.inputs?.modelPath,loraPath:await ensureExists(safeModelPath(modelsRoot,node.inputs?.lora||node.inputs?.path)),scale:Number(node.inputs?.scale??1)}})},
  'model.vae.load':{category:'Models',title:'Load VAE',inputs:{vae:{type:'string',required:true}},outputs:['vae'],execute:async({node})=>({vae:{vaePath:await ensureExists(safeModelPath(modelsRoot,node.inputs?.vae||node.inputs?.path))}})},
  'model.controlnet.load':{category:'Models',title:'Load ControlNet',inputs:{controlnet:{type:'string',required:true}},outputs:['controlnet'],execute:async({node})=>({controlnet:{controlnetPath:await ensureExists(safeModelPath(modelsRoot,node.inputs?.controlnet||node.inputs?.path))}})},
  'sampling.k_sampler':{category:'Sampling',title:'Diffusers Sampler',inputs:{model:{required:true},prompt:{required:true},pipeline:{},vae:{},controlnet:{},modelPath:{type:'string'},promptText:{type:'string'},steps:{type:'number'},cfg:{type:'number'},seed:{type:'number'}},outputs:['result'],execute:async({node,inputs,signal,context})=>{if(signal?.aborted)throw fail('Execução cancelada.','WORKFLOW_CANCELLED',499);return {result:await invoke('sample',{...node.inputs,...inputs,modelPath:inputs.model?.modelPath||inputs.pipeline?.modelPath||node.inputs?.modelPath,loraPath:inputs.pipeline?.loraPath,loraScale:inputs.pipeline?.scale,vaePath:inputs.vae?.vaePath,controlnetPath:inputs.controlnet?.controlnetPath,imagePath:inputs.image?.imagePath,prompt:inputs.prompt?.prompt||inputs.prompt||node.inputs?.prompt||context?.prompt,seed:Number(node.inputs?.seed??-1),steps:Number(node.inputs?.steps??25),guidanceScale:Number(node.inputs?.cfg??7),sampler:String(node.inputs?.sampler||'euler'),scheduler:String(node.inputs?.scheduler||'default')},signal)};}},
  'text.encode':{category:'Conditioning',title:'Text Prompt',inputs:{text:{type:'string'}},outputs:['prompt'],execute:({node,context})=>({prompt:String(node.inputs?.text||context?.prompt||'')})},
  'video.generate':{category:'Video',title:'Generate Video',inputs:{model:{required:true},prompt:{required:true},pipeline:{},vae:{},controlnet:{},image:{},modelPath:{type:'string'},promptText:{type:'string'},frames:{type:'number'},fps:{type:'number'},width:{type:'number'},height:{type:'number'},steps:{type:'number'},cfg:{type:'number'},seed:{type:'number'},scheduler:{type:'string'}},outputs:['video'],execute:async({node,inputs,signal,context})=>{if(signal?.aborted)throw fail('Execução cancelada.','WORKFLOW_CANCELLED',499);return {video:await invoke('generate_video',{...node.inputs,...inputs,modelPath:inputs.model?.modelPath||inputs.pipeline?.modelPath||node.inputs?.modelPath,loraPath:inputs.pipeline?.loraPath,loraScale:inputs.pipeline?.scale,vaePath:inputs.vae?.vaePath,controlnetPath:inputs.controlnet?.controlnetPath,prompt:inputs.prompt?.prompt||inputs.prompt||node.inputs?.prompt||context?.prompt,guidanceScale:Number(node.inputs?.cfg??7),seed:Number(node.inputs?.seed??-1),scheduler:String(node.inputs?.scheduler||node.inputs?.sampler||'euler')},signal)};}},
  'image.load':{category:'Image',title:'Load Reference Image',inputs:{path:{type:'string',required:true}},outputs:['image'],execute:async({node})=>({image:{imagePath:await ensureExists(safeModelPath(modelsRoot,node.inputs?.path))}})},
 };
 return {nodeTypes:nodes,catalog:()=>Object.entries(nodes).map(([type,spec])=>({type,category:spec.category,title:spec.title,execution:'native-adapter'})),capabilities:()=>({nodeCount:Object.keys(nodes).length,modelOperators:Object.keys(nodes).filter(type=>type.startsWith('model.')||type==='sampling.k_sampler'||type==='video.generate'),runtime:'PyTorch + Diffusers adapter'})};
}

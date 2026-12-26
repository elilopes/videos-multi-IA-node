/**
 * Converts legacy workflow JSON into the MultiAI internal graph format.
 * It never contacts, starts, downloads, or requires workflow legado.
 */
import { createWorkflow, WORKFLOW_FORMAT, WORKFLOW_VERSION } from './workflow-engine.mjs';

const NODE_MAP={
 CheckpointLoaderSimple:'model.checkpoint.load',
 UNETLoader:'model.unet.load',
 VAELoader:'model.vae.load',
 LoraLoader:'model.lora.apply',
 CLIPTextEncode:'text.encode',
 EmptyLatentImage:'latent.empty',
 KSampler:'sampling.k_sampler',
 VAEDecode:'image.vae.decode',
 LoadImage:'image.load',
 SaveImage:'image.save',
 ImageScale:'image.scale',
 ImageUpscaleWithModel:'image.upscale',
 ControlNetLoader:'controlnet.load',
 ControlNetApply:'controlnet.apply',
};
const safeId=value=>String(value).replace(/[^A-Za-z0-9_-]/g,'_').slice(0,128)||'node';
const unsupported=(type)=>({status:'unsupported',executable:false,sourceType:type,reason:'Este tipo de nó ainda não possui implementação nativa validada no MultiAI.'});

export function convertWorkflowForImport(input,{name='Imported workflow'}={}) {
  let source=input;
  if(typeof source==='string'){try{source=JSON.parse(source);}catch{throw new Error('JSON do workflow inválido.');}}
  if(!source||typeof source!=='object'||Array.isArray(source)) throw new Error('Workflow de origem precisa ser um objeto JSON.');
  if(source.format===WORKFLOW_FORMAT&&source.version===WORKFLOW_VERSION) return {workflow:source,report:{source:'multiai',converted:0,unsupported:[],warnings:[]}};
  const apiPrompt=source.prompt&&typeof source.prompt==='object'&&!Array.isArray(source.prompt);
  const graphNodes=apiPrompt?source.prompt:source;
  const nodes=Array.isArray(graphNodes.nodes)?graphNodes.nodes:Object.entries(graphNodes).filter(([,v])=>v&&typeof v==='object'&&v.class_type).map(([id,v])=>({id,...v}));
  if(!nodes.length) throw new Error('Nenhum nó reconhecido no JSON de origem.');
  const converted=[];const unsupportedNodes=[];const warnings=[];
  const normalized=nodes.map((node,index)=>{
    const sourceType=String(node.type||node.class_type||node.classType||'Unknown');
    const mapped=NODE_MAP[sourceType];
    const id=safeId(node.id??index);
    const inputs={...(node.inputs||{})};
    if(Array.isArray(node.widgets_values)) inputs.widgetsValues=node.widgets_values;
    const item={id,type:mapped||'import.unsupported',label:sourceType,inputs,metadata:{source:'external-graph-json',sourceNodeId:String(node.id??index),sourceType}};
    // Mapping identifies a planned native equivalent, not an implementation.
    // Until a tested adapter is registered, every imported node stays non-executable.
    Object.assign(item,unsupported(sourceType));
    if(mapped) converted.push({id,sourceType,targetType:mapped,status:'mapped-not-implemented'});
    unsupportedNodes.push({id,sourceType,targetType:mapped||null});
    return item;
  });
  const edges=[];
  if(Array.isArray(graphNodes.links)){
    for(const link of graphNodes.links){
      if(!Array.isArray(link)||link.length<5) {warnings.push('Conexão malformada ignorada.');continue;}
      const [linkId,from,fromSlot,to,toSlot]=link;
      edges.push({id:String(linkId),from:{node:safeId(from),port:String(fromSlot)},to:{node:safeId(to),port:String(toSlot)}});
    }
  } else if(apiPrompt){
    for(const node of nodes){
      const target=safeId(node.id);
      for(const [port,value] of Object.entries(node.inputs||{})){
        if(Array.isArray(value)&&value.length===2) edges.push({id:target+'-'+port,from:{node:safeId(value[0]),port:String(value[1])},to:{node:target,port}});
      }
    }
  } else warnings.push('O JSON não contém links; conexões não puderam ser reconstruídas.');
  const ids=new Set(normalized.map(node=>node.id));
  const validEdges=edges.filter(edge=>ids.has(edge.from.node)&&ids.has(edge.to.node));
  if(validEdges.length!==edges.length) warnings.push((edges.length-validEdges.length)+' conexão(ões) inválida(s) foram descartadas.');
  const workflow=createWorkflow({name, nodes:normalized, edges:validEdges, outputs:[]});
  workflow.metadata={importedFrom:'external-graph-json',importedAt:new Date().toISOString(),sourceVersion:source.version||null};
  return {workflow,report:{source:'external-graph-json',converted:converted.length,unsupported:unsupportedNodes,warnings,canExecute:false}};
}

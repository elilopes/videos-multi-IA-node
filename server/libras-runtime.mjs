const bad=(message,status=409)=>Object.assign(new Error(message),{status});
const MAX_TEXT=30000;

export function createLibrasRuntime({adapter=null}={}){
 const status=()=>({
  enabled:Boolean(adapter&&adapter.license?.commercialUse===true&&adapter.license?.animationAssetsCleared===true&&adapter.rigProfile==='multiai-upper-body-v1'),
  provider:adapter?.id||null,
  state:adapter?'awaiting-license-and-rig-validation':'awaiting-approved-provider',
  targetLanguage:'pt-BR-LIBRAS',
  rigProfile:'multiai-upper-body-v1',
  outputContract:'multiai-libras-animation-v1',
  requirements:[
   'Portuguese-to-LIBRAS translation reviewed by fluent LIBRAS professionals',
   'Commercial-use authorization for translator, dictionary, avatar and animation assets',
   'Upper-body skeleton with hands, fingers, face and non-manual markers',
   'Timestamped gloss/sign segments with deterministic animation clip references'
  ]
 });
 const translate=async({projectId,text,language='pt-BR'})=>{
  if(typeof projectId!=='string'||! /^[a-zA-Z0-9_-]{1,128}$/.test(projectId))throw bad('Projeto inválido.',400);
  if(typeof text!=='string'||!text.trim()||text.length>MAX_TEXT)throw bad('Texto vazio ou acima do limite de 30.000 caracteres.',400);
  const state=status();
  if(!state.enabled)throw bad('A tradução automática para LIBRAS ainda não está habilitada: falta um provedor com licença comercial verificada, banco de sinais autorizado e rig superior compatível.',409);
  const result=await adapter.translate({projectId,text:text.trim(),sourceLanguage:language,targetLanguage:'pt-BR-LIBRAS'});
  if(!result||!Array.isArray(result.segments)||!result.segments.length)throw bad('O provedor não retornou segmentos de sinais válidos.',422);
  const segments=result.segments.map((segment,index)=>{
   const start=Number(segment.start),end=Number(segment.end);
   if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||typeof segment.gloss!=='string'||!segment.gloss.trim()||typeof segment.animationClipId!=='string'||!segment.animationClipId.trim())throw bad('Segmento LIBRAS inválido na posição '+index+'.',422);
   return {start,end,gloss:segment.gloss,animationClipId:segment.animationClipId,nonManualMarkers:Array.isArray(segment.nonManualMarkers)?segment.nonManualMarkers:[]};
  });
  return {provider:adapter.id,language:'pt-BR-LIBRAS',rigProfile:state.rigProfile,segments,reviewRequired:true};
 };
 return {status,translate};
}

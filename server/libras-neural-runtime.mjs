import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const fail=(message,status=409)=>Object.assign(new Error(message),{status});
const safeId=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(value);
const MAX_TEXT=30000;

export function createLibrasNeuralRuntime({root=path.resolve('models/libras-neural'),python=process.env.PYTHON||'python',script=path.resolve('server/libras-neural-infer.py')}={}){
 const checkpoint=path.join(root,'checkpoint');
 const manifestPath=path.join(root,'model-manifest.json');
 let manifest=null;
 async function inspect(){
  try{manifest=JSON.parse(await fs.readFile(manifestPath,'utf8'));}catch{manifest=null;}
  const exists=Boolean(manifest&&manifest.schemaVersion===1&&manifest.task==='pt-BR-to-LIBRAS-gloss'&&manifest.checkpointPath==='checkpoint'&&manifest.modelId&&manifest.dataset?.id&&manifest.evaluation?.humanReview?.approved===true);
  let checkpointExists=false;try{checkpointExists=(await fs.stat(checkpoint)).isDirectory();}catch{}
  return {available:exists&&checkpointExists,installed:checkpointExists,linguisticallyReviewed:manifest?.evaluation?.humanReview?.approved===true,provider:'local-transformers',task:'pt-BR-to-LIBRAS-gloss',modelId:manifest?.modelId||null,dataset:manifest?.dataset||null,evaluation:manifest?.evaluation||null,reason:!checkpointExists?'Checkpoint local não instalado.':!exists?'Manifesto de modelo ausente ou sem aprovação linguística humana.':null};
 }
 async function translate({projectId,text,language='pt-BR'}){
  if(!safeId(projectId))throw fail('Projeto inválido.',400);
  if(typeof text!=='string'||!text.trim()||text.length>MAX_TEXT)throw fail('Texto vazio ou acima de 30.000 caracteres.',400);
  if(!['pt-BR','pt'].includes(language))throw fail('O modelo aceita somente português brasileiro.',400);
  const status=await inspect();
  if(!status.available)throw fail('Tradutor neural local indisponível: '+(status.reason||'instale e aprove um checkpoint.'),409);
  const payload=JSON.stringify({text:text.trim(),language:'pt-BR'});
  const child=spawn(python,[script,'--checkpoint',checkpoint],{stdio:['pipe','pipe','pipe'],windowsHide:true});
  let stdout='',stderr='';
  child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
  child.stdout.on('data',chunk=>{stdout+=chunk;if(stdout.length>1024*1024)child.kill();});
  child.stderr.on('data',chunk=>{stderr+=chunk;if(stderr.length>128*1024)stderr=stderr.slice(-128*1024);});
  const result=await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{child.kill();reject(fail('Tempo limite da inferência neural excedido.',504));},120000);
   child.once('error',error=>{clearTimeout(timer);reject(fail('Não foi possível iniciar o runtime Python: '+error.message,503));});
   child.once('close',code=>{clearTimeout(timer);if(code!==0)return reject(fail('Inferência neural falhou: '+stderr.slice(-1500),503));try{resolve(JSON.parse(stdout));}catch{reject(fail('O runtime neural não retornou JSON válido.',502));}});
   child.stdin.end(payload);
  });
  if(!Array.isArray(result.segments)||!result.segments.length||result.segments.length>500)throw fail('O modelo retornou segmentos inválidos.',502);
  const segments=result.segments.map((item,index)=>{
   if(typeof item.gloss!=='string'||!item.gloss.trim()||item.gloss.length>4000)throw fail('Glosa inválida na posição '+index+'.',502);
   return {index,sourceText:String(item.sourceText||''),gloss:item.gloss.trim(),start:Number(item.start)||0,end:Number(item.end)||0,match:'neural-pending-review',animationClipId:null,nonManualMarkers:Array.isArray(item.nonManualMarkers)?item.nonManualMarkers:[]};
  });
  return {id:randomUUID(),provider:'local-transformers',modelId:status.modelId,language:'pt-BR-LIBRAS',translationMode:'neural',segments,reviewRequired:true,reviewStatus:'pending',animationReady:false,linguisticValidation:status.evaluation.humanReview,notice:'Tradução neural experimental. Não exporte para composição final até revisão e aprovação por revisores surdos nativos e profissionais fluentes em LIBRAS.'};
 }
 return {inspect,translate};
}

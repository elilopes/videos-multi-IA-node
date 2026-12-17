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
  const reviewStatus=manifest?.evaluation?.humanReview?.status||(manifest?.evaluation?.humanReview?.approved===true?'approved':null);
  const supportedSchema=[1,2].includes(manifest?.schemaVersion);
  const exists=Boolean(manifest&&supportedSchema&&manifest.task==='pt-BR-to-LIBRAS-gloss'&&manifest.checkpointPath==='checkpoint'&&manifest.modelId&&manifest.dataset?.id&&['approved','not_evaluated'].includes(reviewStatus));
  let checkpointExists=false,baseModelInstalled=false;try{checkpointExists=(await fs.stat(checkpoint)).isDirectory();}catch{}
  try{baseModelInstalled=(await fs.stat(path.join(root,'base-model','config.json'))).isFile();}catch{}
  return {available:exists&&checkpointExists,installed:checkpointExists,baseModelInstalled,linguisticallyReviewed:reviewStatus==='approved',reviewStatus:reviewStatus||'not_evaluated',provider:'local-transformers',task:'pt-BR-to-LIBRAS-gloss',modelId:manifest?.modelId||null,dataset:manifest?.dataset||null,evaluation:manifest?.evaluation||null,reason:!checkpointExists?(baseModelInstalled?'Modelo-base mT5-small instalado; aguardando corpus paralelo pt-BR/glosa Libras e ajuste fino.':'Checkpoint neural ainda não instalado.'):!exists?'Manifesto de modelo ausente ou com estado de revisão inválido.':null};
 }
 async function approveReview({reviewers,metrics,testSamples,protocolVersion='libras-review-v1'}){
  if(!Array.isArray(reviewers)||reviewers.length<2)throw fail('São necessários pelo menos dois revisores independentes.',400);
  const normalized=reviewers.map(item=>({id:String(item?.id||'').trim(),profile:String(item?.profile||'').trim(),nativeDeaf:item?.nativeDeaf===true}));
  if(normalized.some(item=>!item.id||!['deaf-native','fluent-professional'].includes(item.profile))||new Set(normalized.map(item=>item.id)).size!==normalized.length)throw fail('Cada revisor deve ter identificador distinto e perfil deaf-native ou fluent-professional.',400);
  if(!Number.isInteger(testSamples)||testSamples<100)throw fail('A revisão deve abranger ao menos 100 amostras do conjunto de teste.',400);
  if(!metrics||!Number.isFinite(Number(metrics.sacreBLEU))||!Number.isFinite(Number(metrics.chrF)))throw fail('Informe sacreBLEU e chrF calculados no conjunto de teste reservado.',400);
  const current=await inspect();
  if(!current.installed)throw fail('Checkpoint local ausente.',409);
  const next={...(manifest||{}),schemaVersion:Math.max(Number(manifest?.schemaVersion)||1,2),task:'pt-BR-to-LIBRAS-gloss',checkpointPath:'checkpoint',evaluation:{...(manifest?.evaluation||{}),automaticMetrics:{status:'reported',sacreBLEU:Number(metrics.sacreBLEU),chrF:Number(metrics.chrF),testSamples},humanReview:{approved:true,approvedAt:new Date().toISOString(),protocolVersion,testSamples,reviewers:normalized}}};
  await fs.mkdir(root,{recursive:true});
  const temp=manifestPath+'.'+process.pid+'.tmp';
  await fs.writeFile(temp,JSON.stringify(next,null,2),{flag:'w'});
  await fs.rename(temp,manifestPath);manifest=next;
  return inspect();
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
  return {id:randomUUID(),provider:'local-transformers',modelId:status.modelId,language:'pt-BR-LIBRAS',translationMode:'neural',segments,reviewRequired:true,reviewStatus:'pending',datasetReviewStatus:status.reviewStatus,linguisticValidation:status.evaluation.humanReview,animationReady:false,notice:'Tradução neural experimental. Não exporte para composição final até revisão e aprovação por revisores surdos nativos e profissionais fluentes em LIBRAS.'};
 }
 return {inspect,translate,approveReview};
}

import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const fail=(message,status=409)=>Object.assign(new Error(message),{status});
const safeId=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(value);

export function createLibrasBlenderRuntime({blender=process.env.BLENDER_BIN||'blender',mainScript=process.env.MMS_PLAYER_MAIN||'',dictionaryDir=process.env.MMS_DICTIONARY_DIR||'',dictionaryManifestPath=path.resolve(process.env.MULTIAI_LIBRAS_ANIMATION_MANIFEST_PATH||'data/libras/animation-manifest.json'),workRoot=path.resolve('data/libras/blender')}={}){
 async function inspect(){
  let version=null;
  const executable=await new Promise(resolve=>{
   const child=spawn(blender,['--version'],{stdio:['ignore','pipe','ignore'],windowsHide:true});
   let output='';child.stdout.on('data',chunk=>output+=chunk.toString());
   const timer=setTimeout(()=>{child.kill();resolve({ok:false,reason:'Blender não respondeu ao preflight.'});},8000);
   child.once('error',()=>{clearTimeout(timer);resolve({ok:false,reason:'Executável Blender não encontrado. Configure BLENDER_BIN.'});});
   child.once('close',code=>{clearTimeout(timer);resolve({ok:code===0,version:output.trim().split(/\r?\n/)[0]||null,reason:code===0?null:'Blender não iniciou corretamente.'});});
  });
  if(!executable.ok)return {available:false,blender,reason:executable.reason};
  version=executable.version;
  const versionOk=/4\.2\.23/.test(version||'');
  let mainOk=false,dictOk=false,dictionaryFiles=0,manifest=null,manifestOk=false;
  try{mainOk=(await fs.stat(mainScript)).isFile();}catch{}
  try{dictOk=(await fs.stat(dictionaryDir)).isDirectory();if(dictOk)dictionaryFiles=(await fs.readdir(dictionaryDir)).length;}catch{}
  try{manifest=JSON.parse(await fs.readFile(dictionaryManifestPath,'utf8'));manifestOk=manifest?.schemaVersion===1&&manifest?.language==='pt-BR-LIBRAS'&&manifest?.rigProfile==='multiai-upper-body-v1'&&manifest?.license?.rightsConfirmed===true&&manifest?.license?.useAllowed===true&&manifest?.license?.adaptationAllowed===true&&typeof manifest?.license?.name==='string'&&manifest.license.name.trim().length>0&&typeof manifest?.license?.attribution==='string'&&manifest.license.attribution.trim().length>0&&(typeof manifest?.license?.sourceUrl==='string'&&/^https:\/\//i.test(manifest.license.sourceUrl)||typeof manifest?.license?.source==='string'&&manifest.license.source.trim().length>0)&&Array.isArray(manifest?.clips)&&manifest.clips.length>0&&manifest.clips.every(item=>typeof item?.gloss==='string'&&item.gloss.trim()&&typeof item?.mmsGloss==='string'&&item.mmsGloss.trim());}catch{}
  const available=versionOk&&mainOk&&dictOk&&dictionaryFiles>0&&manifestOk;
  const reason=!versionOk?'O MMS-Player está documentado para Blender 4.2.23 LTS; versão encontrada: '+(version||'desconhecida')+'.':!mainOk?'Configure MMS_PLAYER_MAIN apontando para main.py do MMS-Player.':!dictOk||dictionaryFiles===0?'MMS_DICTIONARY_DIR precisa apontar para o dicionário de animações extraído, não uma pasta vazia.':!manifestOk?'Importe um manifesto pt-BR-LIBRAS com glosas mapeadas e direitos de uso/adaptação/redistribuição confirmados.':null;
  return {available,blender,version,mmsPlayerMain:mainOk?mainScript:null,dictionaryDir:dictOk?dictionaryDir:null,dictionaryFiles,animationManifest:manifestOk?{mappedSigns:manifest.clips.length,language:manifest.language}:null,reason,renderMode:'MMS-Player CLI / Blender background'};
 }
 async function render({projectId,csvPath,outputPath,previewPath,approvedReview,diagnosticOnly=false}){
  if(!safeId(projectId))throw fail('Projeto inválido.',400);
  if(approvedReview!==true&&diagnosticOnly!==true)throw fail('A composição está bloqueada até a revisão linguística humana ser aprovada.',403);
  for(const [name,value] of Object.entries({csvPath,outputPath}))if(typeof value!=='string'||!path.isAbsolute(value))throw fail('Caminho absoluto inválido: '+name,400);
  for(const file of [csvPath,mainScript])try{await fs.access(file);}catch{throw fail('Arquivo não encontrado: '+path.basename(file),404);}
  try{await fs.access(dictionaryDir);}catch{throw fail('Diretório de dicionário MMS não encontrado.',404);}
  const status=await inspect();if(!status.available)throw fail(status.reason,503);
  await fs.mkdir(path.dirname(outputPath),{recursive:true});
  const jobId=randomUUID();
  const args=['--background','--python-exit-code','1','--python',mainScript,'--','--source-mms-file',csvPath,'--dictionary-dir',dictionaryDir,'--use-relative-time','--export-mp4',outputPath,'--export-preview-json',previewPath];
  const result=await new Promise((resolve,reject)=>{
   const child=spawn(blender,args,{stdio:['ignore','pipe','pipe'],windowsHide:true});
   let stdout='',stderr='';child.stdout.on('data',x=>stdout+=x.toString());child.stderr.on('data',x=>stderr+=x.toString());
   const timer=setTimeout(()=>{child.kill();reject(fail('Render MMS/Blender excedeu 20 minutos.',504));},20*60*1000);
   child.once('error',error=>{clearTimeout(timer);reject(fail('Falha ao iniciar Blender: '+error.message,503));});
   child.once('close',code=>{clearTimeout(timer);if(code!==0)return reject(fail('Render MMS/Blender falhou: '+stderr.slice(-2000),502));resolve({jobId,stdout:stdout.slice(-4000),status:'completed'});});
  });
  const output=await fs.stat(outputPath).catch(()=>null);
  if(!output||!output.isFile()||output.size===0)throw fail('MMS-Player terminou sem produzir o MP4 esperado.',502);
  const preview=await fs.stat(previewPath).catch(()=>null);
  if(!preview||!preview.isFile()||preview.size===0)throw fail('MMS-Player terminou sem produzir o JSON de animação esperado.',502);
  return {...result,outputPath,previewPath,size:output.size,previewSize:preview.size,renderer:'MMS-Player + Blender'};
 }
 return {inspect,render};
}

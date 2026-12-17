import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const fail=(message,status=409)=>Object.assign(new Error(message),{status});
const safeId=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(value);

export function createLibrasBlenderRuntime({blender=process.env.BLENDER_BIN||'blender',workRoot=path.resolve('data/libras/blender'),bridge=path.resolve('server/libras-mms-blender-bridge.py')}={}){
 async function inspect(){
  return new Promise(resolve=>{
   const child=spawn(blender,['--version'],{stdio:['ignore','pipe','ignore'],windowsHide:true});
   let output='';child.stdout.on('data',chunk=>output+=chunk.toString());
   const timer=setTimeout(()=>{child.kill();resolve({available:false,blender,reason:'Blender não respondeu ao preflight.'});},8000);
   child.once('error',()=>{clearTimeout(timer);resolve({available:false,blender,reason:'Executável Blender não encontrado. Configure BLENDER_BIN.'});});
   child.once('close',code=>{clearTimeout(timer);resolve({available:code===0,blender,version:output.trim().split(/\r?\n/)[0]||null,reason:code===0?null:'Blender não iniciou corretamente.'});});
  });
 }
 async function render({projectId,csvPath,outputPath,rigPath,approvedReview,adapterCommand}){
  if(!safeId(projectId))throw fail('Projeto inválido.',400);
  if(approvedReview!==true)throw fail('A composição está bloqueada até a revisão linguística humana ser aprovada.',403);
  for(const [name,value] of Object.entries({csvPath,outputPath,rigPath}))if(typeof value!=='string'||!path.isAbsolute(value))throw fail('Caminho absoluto inválido: '+name,400);
  for(const file of [csvPath,rigPath])try{await fs.access(file);}catch{throw fail('Arquivo não encontrado: '+path.basename(file),404);}
  if(typeof adapterCommand!=='string'||!adapterCommand.trim())throw fail('MMS-Player ainda não possui bridge/CLI configurada. Configure MULTIAI_MMS_BLENDER_ADAPTER após validar a instalação e o rig.',409);
  const status=await inspect();if(!status.available)throw fail(status.reason,503);
  await fs.mkdir(workRoot,{recursive:true});
  const jobId=randomUUID(),jobDir=path.join(workRoot,jobId);await fs.mkdir(jobDir,{recursive:true});
  const config={schemaVersion:1,projectId,csvPath,outputPath,rigPath,adapterCommand,jobDir};
  const configPath=path.join(jobDir,'render-job.json');await fs.writeFile(configPath,JSON.stringify(config,null,2),{flag:'wx'});
  // The bridge is deliberately not guessed: it validates the external adapter contract and fails closed.
  const result=await new Promise((resolve,reject)=>{
   const child=spawn(blender,['--background',rigPath,'--python',bridge,'--','--job',configPath],{stdio:['ignore','pipe','pipe'],windowsHide:true});
   let stdout='',stderr='';child.stdout.on('data',x=>stdout+=x.toString());child.stderr.on('data',x=>stderr+=x.toString());
   const timer=setTimeout(()=>{child.kill();reject(fail('Render MMS/Blender excedeu 20 minutos.',504));},20*60*1000);
   child.once('error',error=>{clearTimeout(timer);reject(fail('Falha ao iniciar Blender: '+error.message,503));});
   child.once('close',code=>{clearTimeout(timer);if(code!==0)return reject(fail('Render MMS/Blender falhou: '+stderr.slice(-2000),502));resolve({jobId,stdout:stdout.slice(-4000),status:'completed'});});
  });
  try{await fs.access(outputPath);}catch{throw fail('Blender terminou sem produzir o arquivo de saída esperado.',502);}
  return {...result,outputPath};
 }
 return {inspect,render};
}

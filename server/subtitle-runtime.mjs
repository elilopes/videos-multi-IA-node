import { promises as fs } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const SAFE_ID=/^[a-zA-Z0-9_-]{1,128}$/;
const MODELS=[
 {id:'tiny',name:'Whisper Tiny',description:'Mais rápido, menor precisão.',size:'~75 MB'},
 {id:'base',name:'Whisper Base',description:'Equilíbrio leve para CPU.',size:'~145 MB'},
 {id:'small',name:'Whisper Small',description:'Boa relação entre velocidade e precisão.',size:'~480 MB'},
 {id:'medium',name:'Whisper Medium',description:'Maior precisão, exige mais memória.',size:'~1.5 GB'},
 {id:'large-v3',name:'Whisper Large v3',description:'Alta precisão multilíngue; maior consumo.',size:'~3 GB'},
 {id:'large-v3-turbo',name:'Whisper Large v3 Turbo',description:'Versão acelerada do Large v3.',size:'~1.6 GB'}
];
const FORMATS=new Set(['srt','vtt','ass','json']);
const DEVICES=['auto','cpu','cuda','rocm','xpu','mps','directml'];
const DEVICE_SET=new Set(DEVICES);
const COMPUTE_TYPES=new Set(['auto','default','int8','float16','float32']);
const bad=(message,status=400)=>Object.assign(new Error(message),{status});
const now=()=>new Date().toISOString();

export function createSubtitleRuntime({modelsRoot,runtimeRoot,outputRoot,jobsPath,objectStorage,projectData}){
 const root=path.resolve(modelsRoot||path.join(ROOT,'modelos','legendas'));
 const runtimes=path.resolve(runtimeRoot||path.join(ROOT,'data','subtitle-runtime'));
 const outputs=path.resolve(outputRoot||path.join(ROOT,'data','subtitle-output'));
 const jobsFile=path.resolve(jobsPath||path.join(ROOT,'data','subtitle-jobs.json'));
 const python=path.join(runtimes,'venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
 const worker=path.join(path.dirname(fileURLToPath(import.meta.url)),'subtitle-transcribe.py');
 const jobs=new Map(),queue=[],children=new Map();let active=false,writeChain=Promise.resolve();
 const terminal=new Set(['succeeded','failed','cancelled']);
 const model=id=>MODELS.find(x=>x.id===String(id||''))||null;
 const safeJob=j=>{const {logs,...rest}=j;return {...rest,logs:(logs||[]).slice(-60)};};
 const persist=()=>{writeChain=writeChain.then(async()=>{await fs.mkdir(path.dirname(jobsFile),{recursive:true,mode:0o700});const temp=jobsFile+'.tmp';await fs.writeFile(temp,JSON.stringify({version:1,jobs:[...jobs.values()]}),{mode:0o600});await fs.rename(temp,jobsFile);await fs.chmod(jobsFile,0o600).catch(()=>{});});return writeChain;};
 const log=async(j,stream,message)=>{j.logs.push({at:now(),stream,message:String(message).slice(0,1600)});if(j.logs.length>200)j.logs.shift();await persist();};
 const run=(j,command,args,cwd,timeout=4*60*60*1000)=>new Promise((resolve,reject)=>{
  const child=spawn(command,args,{cwd,windowsHide:true,stdio:['ignore','pipe','pipe']});children.set(j.id,child);
  let stdout='',stderr='';const timer=setTimeout(()=>child.kill('SIGTERM'),timeout);timer.unref?.();
  child.stdout.on('data',d=>{stdout+=d.toString();for(const line of d.toString().split(/\r?\n/).filter(Boolean))void log(j,'stdout',line);});
  child.stderr.on('data',d=>{stderr+=d.toString();for(const line of d.toString().split(/\r?\n/).filter(Boolean))void log(j,'stderr',line);});
  child.on('error',e=>{clearTimeout(timer);children.delete(j.id);reject(e);});
  child.on('close',code=>{clearTimeout(timer);children.delete(j.id);if(j.cancelRequested)return reject(bad('Operação cancelada.',499));if(code===0)resolve({stdout,stderr});else reject(bad((stderr||stdout||'Processo terminou com código '+code+'.').slice(-2500),422));});
 });
 const capture=(command,args,cwd)=>new Promise((resolve,reject)=>{const child=spawn(command,args,{cwd,windowsHide:true,stdio:['ignore','pipe','pipe']});let stdout='',stderr='';child.stdout.on('data',d=>stdout+=d);child.stderr.on('data',d=>stderr+=d);child.on('error',reject);child.on('close',code=>code===0?resolve({stdout,stderr}):reject(new Error((stderr||stdout).slice(-1200))));});
 const inspect=async()=>{
  const pythonInstalled=await fs.access(python).then(()=>true).catch(()=>false);
  let packageInstalled=false,version=null,packageError=null,probe=null;
  if(pythonInstalled){
   try{const r=await capture(python,['-c',"import faster_whisper,sys;print(sys.version.split()[0]);print(getattr(faster_whisper,'__version__','installed'))"],ROOT);const lines=r.stdout.trim().split(/\r?\n/);version=lines[0]||null;packageInstalled=true;}catch(e){packageError=e.message;}
   try{const pr=await capture(python,[worker,'--probe'],ROOT);const last=pr.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1);if(last)probe=JSON.parse(last);}catch{}
  }
  let ffmpegAvailable=false;try{await capture(process.env.FFMPEG_PATH||'ffmpeg',['-version'],ROOT);ffmpegAvailable=true;}catch{}
  return {
   installed:pythonInstalled&&packageInstalled&&ffmpegAvailable,
   pythonInstalled,
   packageInstalled,
   pythonVersion:version,
   packageError,
   ffmpegAvailable,
   models:MODELS.map(x=>({...x})),
   runtimePath:pythonInstalled?python:null,
   supportedDevices:probe?.supportedDevices||[...DEVICES],
   recommendedDevice:probe?.recommendedDevice||'cpu',
   ctranslate2CudaDevices:probe?.ctranslate2CudaDevices??0,
   cudaAvailable:Boolean(probe?.cudaAvailable),
   rocmAvailable:Boolean(probe?.rocmAvailable),
   xpuAvailable:Boolean(probe?.xpuAvailable),
   mpsAvailable:Boolean(probe?.mpsAvailable),
   directmlAvailable:Boolean(probe?.directmlAvailable),
   accelerators:Array.isArray(probe?.accelerators)?probe.accelerators:[],
   deviceNote:probe?.deviceNote||'faster-whisper/CTranslate2 acelera nativamente apenas NVIDIA CUDA; em GPUs genéricas/integradas (ROCm, XPU, MPS, DirectML) ou sem CUDA, usa CPU (int8).'
  };
 };
 const enqueue=(kind,input)=>{
  const device=String(input.device||'auto').trim().toLowerCase();
  const computeType=String(input.computeType||'auto').trim().toLowerCase();
  if(kind==='transcribe'){
   if(!SAFE_ID.test(String(input.projectId||''))||!SAFE_ID.test(String(input.mediaId||'')))throw bad('Projeto ou mídia inválidos.');
   if(!model(input.model))throw bad('Modelo Whisper inválido.');
   const formats=input.formats||['srt','vtt'];
   if(!Array.isArray(formats)||!formats.length||formats.some(x=>!FORMATS.has(x)))throw bad('Selecione ao menos um formato de legenda válido.');
   const language=String(input.language||'auto');
   if(!/^(auto|[a-z]{2,3}(-[A-Za-z0-9]+)?)$/.test(language))throw bad('Código de idioma inválido.');
   if(!DEVICE_SET.has(device))throw bad('Dispositivo de transcrição inválido.');
   if(!COMPUTE_TYPES.has(computeType))throw bad('Tipo de precisão (computeType) inválido.');
  }
  const j={id:randomUUID(),kind,projectId:String(input.projectId||''),model:input.model||'',language:input.language||'auto',formats:input.formats||['srt','vtt'],wordTimestamps:input.wordTimestamps!==false,device,computeType,mediaId:input.mediaId||'',status:'queued',stage:'queued',progress:0,createdAt:now(),logs:[]};
  jobs.set(j.id,j);queue.push(j.id);void persist().then(pump);return safeJob(j);
 };
 const install=async j=>{
  const base=process.env.MULTIAI_SUBTITLE_PYTHON||process.env.MULTIAI_PYTHON||(process.platform==='win32'?'python':'python3');
  const ver=await capture(base,['--version'],ROOT);if(!/Python 3\.(10|11|12)/.test(ver.stdout+ver.stderr))throw bad('O runtime de legendas requer Python 3.10, 3.11 ou 3.12. Configure MULTIAI_SUBTITLE_PYTHON.',409);
  await fs.mkdir(runtimes,{recursive:true,mode:0o700});
  if(!(await fs.access(python).then(()=>true).catch(()=>false)))await run(j,base,['-m','venv',path.join(runtimes,'venv')],ROOT);
  j.stage='installing-faster-whisper';j.progress=30;await persist();
  await run(j,python,['-m','pip','install','--upgrade','pip','setuptools','wheel'],ROOT);
  await run(j,python,['-m','pip','install','faster-whisper==1.1.1'],ROOT);
  j.stage='checking-runtime';j.progress=90;await persist();
  const state=await inspect();if(!state.packageInstalled||!state.ffmpegAvailable)throw bad('Instalação incompleta: verifique faster-whisper e FFmpeg.',422);
  j.result={pythonVersion:state.pythonVersion,models:MODELS.map(x=>x.id)};j.status='succeeded';j.stage='installed';j.progress=100;await persist();
 };
 const transcribe=async j=>{
  const selected=model(j.model);if(!selected)throw bad('Modelo Whisper inválido.');
  if(!SAFE_ID.test(j.projectId)||!SAFE_ID.test(j.mediaId))throw bad('Projeto ou mídia inválidos.');
  if(!Array.isArray(j.formats)||!j.formats.length||j.formats.some(x=>!FORMATS.has(x)))throw bad('Selecione ao menos um formato de legenda válido.');
  if(!/^(auto|[a-z]{2,3}(-[A-Za-z0-9]+)?)$/.test(j.language))throw bad('Código de idioma inválido.');
  const state=await inspect();if(!state.installed)throw bad('Instale primeiro o runtime faster-whisper e confirme o FFmpeg.',409);
  const media=await objectStorage.get(j.projectId,j.mediaId),mime=String(media.metadata?.mimeType||'').toLowerCase();
  if(!mime.startsWith('audio/')&&!mime.startsWith('video/'))throw bad('O arquivo deve conter áudio ou vídeo.',415);
  const work=path.join(outputs,j.id),out=path.join(work,'captions');await fs.mkdir(out,{recursive:true,mode:0o700});
  let inputPath=media.path;
  if(mime.startsWith('video/')){
   inputPath=path.join(work,'transcription-audio.wav');j.stage='extracting-audio';j.progress=5;await persist();
   await run(j,process.env.FFMPEG_PATH||'ffmpeg',['-hide_banner','-y','-v','error','-i',media.path,'-vn','-ac','1','-ar','16000','-c:a','pcm_s16le',inputPath],ROOT,2*60*60*1000);
  }
  j.stage='transcribing';j.progress=15;await persist();
  const result=await run(j,python,[worker,'--input',inputPath,'--model',j.model,'--language',j.language,'--output-dir',out,'--word-timestamps',String(j.wordTimestamps),'--device',j.device||'auto','--compute-type',j.computeType||'auto'],ROOT,8*60*60*1000);
  let summary;try{summary=JSON.parse(result.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1));}catch{throw bad('O modelo terminou sem retornar metadados de transcrição válidos.',422);}
  j.stage='publishing-caption-assets';j.progress=85;await persist();
  const assets=[];
  for(const format of j.formats){
   const filename='legendas-'+j.id+'.'+format,filePath=path.join(out,'captions.'+format),mimeType=format==='srt'?'application/x-subrip':format==='vtt'?'text/vtt':format==='ass'?'text/x-ssa':'application/json';
   const object=await objectStorage.put(createReadStream(filePath),{projectId:j.projectId,objectId:randomUUID().replace(/-/g,''),filename,mimeType});
   const asset={id:object.id,projectId:j.projectId,runId:'auto-subtitles-'+j.id,sourceUrl:'/api/storage/objects/'+object.id+'?projectId='+encodeURIComponent(j.projectId),filename:object.filename,mimeType,size:object.size,providerId:'local',model:'faster-whisper:'+j.model,status:'available',createdAt:object.createdAt,updatedAt:object.createdAt};
   assets.push(asset);
  }
  if(projectData)await projectData.sync({projectId:j.projectId,collections:{assets}});
  j.result={language:summary.language,duration:summary.duration,segments:summary.segments,model:j.model,requestedDevice:summary.requestedDevice||j.device||'auto',deviceUsed:summary.deviceUsed||'cpu',computeType:summary.computeType||j.computeType||'auto',fallbackReason:summary.fallbackReason||null,deviceNote:summary.deviceNote||null,assets};j.status='succeeded';j.stage='completed-and-saved-to-project-library';j.progress=100;await persist();
 };
 const pump=async()=>{if(active)return;active=true;try{while(queue.length){const id=queue.shift(),j=jobs.get(id);if(!j||j.status!=='queued')continue;j.status='running';j.startedAt=now();await persist();try{if(j.kind==='install')await install(j);else await transcribe(j);}catch(e){j.status=e.status===499||j.cancelRequested?'cancelled':'failed';j.error=e.message||'Falha no processamento de legendas.';j.stage=j.status;await persist();}}}finally{active=false;}};
 const recover=async()=>{try{const data=JSON.parse(await fs.readFile(jobsFile,'utf8'));for(const j of data.jobs||[]){if(j?.id){if(!terminal.has(j.status)){j.status='failed';j.error='Job interrompido pela reinicialização do backend.';j.stage='failed';}jobs.set(j.id,j);}}}catch(e){if(e.code!=='ENOENT')throw new Error('Arquivo de jobs de legendas ilegível.');}};
 const get=id=>{const j=jobs.get(id);if(!j)throw bad('Job de legendas não encontrado.',404);return safeJob(j);};
 const cancel=async id=>{const j=jobs.get(id);if(!j)throw bad('Job de legendas não encontrado.',404);if(terminal.has(j.status))return safeJob(j);j.cancelRequested=true;const child=children.get(id);if(child)child.kill('SIGTERM');else{const index=queue.indexOf(id);if(index>=0)queue.splice(index,1);j.status='cancelled';j.stage='cancelled';}await persist();return safeJob(j);};
 return {catalog:()=>MODELS.map(x=>({...x})),inspect,installJob:()=>enqueue('install',{}),submit:input=>enqueue('transcribe',input),get,cancel,recover};
}

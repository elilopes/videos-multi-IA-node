import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { invokePersistentPythonWorker, closePersistentPythonWorkers } from './python-worker-client.mjs';
import { resolvePythonModelProfile, listPythonModelProfiles } from './python-model-profiles.mjs';

const run=(command,args,timeout=20000,input='',signal,env={},cwd)=>new Promise((resolve,reject)=>{
 const child=spawn(command,args,{windowsHide:true,stdio:['pipe','pipe','pipe'],cwd,env:{...process.env,...env}});
 let stdout='',stderr='',settled=false;
 const timer=timeout>0?setTimeout(()=>{if(settled)return;settled=true;signal?.removeEventListener('abort',abort);child.kill('SIGKILL');reject(Object.assign(new Error('Tempo limite do processo Python/pip.'),{status:504}));},timeout):null;
 const abort=()=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);child.kill('SIGTERM');setTimeout(()=>{if(child.exitCode===null)child.kill('SIGKILL');},1500);reject(Object.assign(new Error('Execução Python cancelada.'),{status:499,code:'WORKFLOW_CANCELLED'}));};
 if(signal?.aborted){abort();return;}
 signal?.addEventListener('abort',abort,{once:true});
 child.stdout.on('data',chunk=>stdout+=chunk);
 child.stderr.on('data',chunk=>stderr+=chunk);
 child.on('error',error=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);reject(error);});
 child.on('close',code=>{
  if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);
  code===0?resolve({stdout,stderr}):reject(Object.assign(new Error((stderr||stdout||'exit '+code).trim().slice(-4000)),{status:signal?.aborted?499:422,code:signal?.aborted?'WORKFLOW_CANCELLED':undefined}));
 });
 if(input)child.stdin.end(input);else child.stdin.end();
});


export function buildPythonInstallPlan({cacheDir='pip-cache',torchIndexUrl='',platform=process.platform,installBitsAndBytes=false,torchPackage='torch',torchvisionPackage='torchvision'}={}){
 const cache=['--cache-dir',cacheDir,'--disable-pip-version-check'];
 const torchArgs=['-m','pip','install',...cache,torchPackage,torchvisionPackage];
 if(torchIndexUrl)torchArgs.push('--index-url',torchIndexUrl);
 const runtimePackages=['diffusers','transformers','accelerate','safetensors','Pillow','imageio','imageio-ffmpeg','peft'];
 if(installBitsAndBytes&&platform==='linux')runtimePackages.push('bitsandbytes');
 const runtimeArgs=['-m','pip','install',...cache,...runtimePackages];
 return {torchArgs,runtimeArgs,torchIndexUrl:torchIndexUrl||null};
}

const probeCode=[
"import json,sys,importlib.util,platform,importlib.metadata",
"mods={}",
"versions={}",
"for name in ('torch','torchvision','diffusers','transformers','accelerate','safetensors','PIL','imageio','imageio_ffmpeg','peft','bitsandbytes'):",
" try: mods[name]=bool(importlib.util.find_spec(name))",
" except Exception: mods[name]=False",
"for name in ('torch','torchvision','diffusers','transformers','accelerate','safetensors','Pillow','imageio','imageio-ffmpeg','peft','bitsandbytes'):",
" try: versions[name]=importlib.metadata.version(name)",
" except Exception: versions[name]=None",
"result={'python':sys.version.split()[0],'executable':sys.executable,'platform':platform.platform(),'modules':mods,'versions':versions,'torch':None,'devices':[],'accelerators':[]}",
"if mods['torch']:",
" import torch",
" result['torch']=torch.__version__",
" hip=getattr(torch.version,'hip',None)",
" cuda=bool(torch.cuda.is_available())",
" result['cuda']={'available':cuda and not bool(hip),'version':torch.version.cuda}",
" result['rocm']={'available':bool(hip and cuda),'version':hip}",
" if cuda:",
"  backend='rocm' if hip else 'cuda'",
"  vendor='AMD' if hip else 'NVIDIA'",
"  result['devices']=[{'index':i,'name':torch.cuda.get_device_name(i),'backend':backend,'vendor':vendor,'memoryTotalMB':round(torch.cuda.get_device_properties(i).total_memory/1048576)} for i in range(torch.cuda.device_count())]",
"  result['accelerators'].extend(result['devices'])",
" xpu=bool(hasattr(torch,'xpu') and torch.xpu.is_available())",
" result['xpu']={'available':xpu}",
" if xpu:",
"  result['accelerators'].extend([{'index':i,'name':torch.xpu.get_device_name(i),'backend':'xpu','vendor':'Intel','memoryTotalMB':round(torch.xpu.get_device_properties(i).total_memory/1048576) if getattr(torch.xpu.get_device_properties(i),'total_memory',0) else None} for i in range(torch.xpu.device_count())])",
" if hasattr(torch.backends,'mps'):",
"  result['mps']={'available':bool(torch.backends.mps.is_available())}",
"  if result['mps']['available']: result['accelerators'].append({'index':0,'name':'Apple Metal Performance Shaders','backend':'mps','vendor':'Apple','memoryTotalMB':None})",
"try:",
" import torch_directml",
" result['directml']={'available':torch_directml.device_count()>0}",
" if result['directml']['available']: result['accelerators'].extend([{'index':i,'name':str(torch_directml.device(i)),'backend':'directml','vendor':'DirectML-compatible','memoryTotalMB':None} for i in range(torch_directml.device_count())])",
"except Exception: result['directml']={'available':False}",
"print(json.dumps(result))"
].join('\n');

const versionTuple=value=>(String(value||'').match(/\d+/g)||[]).slice(0,3).map(Number);
const versionAtLeast=(value,minimum)=>{
 const a=versionTuple(value),b=versionTuple(minimum);
 if(!a.length)return false;
 for(let i=0;i<Math.max(a.length,b.length);i++){const x=a[i]||0,y=b[i]||0;if(x!==y)return x>y;}
 return true;
};

/** Conservative working-set estimate; checkpoint bytes alone understate inference memory. */
export function estimateDiffusersWorkingSetBytes({weightBytes=0,operation='generate',payload={},device='cuda'}={}) {
 const weights=Math.max(0,Number(weightBytes)||0);
 const backend=String(device||'').split(':')[0].toLowerCase();
 const quant=String(payload.quantization||'none').toLowerCase();
 const offload=String(payload.offload||'none').toLowerCase();
 const quantFactor=quant.includes('4')?0.38:quant.includes('8')?0.58:1;
 const offloadFactor=offload==='none'?1:offload.includes('sequential')?0.42:0.68;
 const width=Math.max(256,Math.min(4096,Number(payload.width)||1024));
 const height=Math.max(256,Math.min(4096,Number(payload.height)||576));
 const frames=Math.max(1,Math.min(512,Number(payload.numFrames||payload.frames)||1));
 const pixels=(width*height)/(1024*1024);
 const videoFactor=/video|frame|animate|i2v|t2v/i.test(String(operation))?Math.max(1,frames/8):1;
 const activation=backend==='cpu'?Math.max(512, pixels*frames*18)*1024*1024:Math.max(768,pixels*frames*30)*1024*1024;
 const multiplier=backend==='cpu'?1.35:backend==='mps'?1.9:2.25;
 const estimate=weights*multiplier*quantFactor*offloadFactor+activation*videoFactor;
 return Number.isFinite(estimate)?Math.ceil(estimate):null;
}

export function normalizeAcceleratorInventory(data={}) {
 const devices=Array.isArray(data.accelerators)?data.accelerators:[];
 const backends=[...new Set(devices.map(item=>String(item.backend||'').toLowerCase()).filter(Boolean))];
 return {
  acceleratorDevices:devices,
  acceleratorBackends:backends,
  hasGpu:devices.length>0,
  cudaAvailable:Boolean(data.cuda?.available),
  rocmAvailable:Boolean(data.rocm?.available),
  xpuAvailable:Boolean(data.xpu?.available),
  mpsAvailable:Boolean(data.mps?.available),
  directmlAvailable:Boolean(data.directml?.available)
 };
}

export function classifyWindowsRelease({platform=process.platform,release=os.release(),allowExperimental=process.env.MULTIAI_ALLOW_EXPERIMENTAL_WINDOWS==='true'}={}){
 if(platform!=='win32'){
  return {isWindows:false,tier:'non-windows',label:platform,release:String(release||''),build:null,supported:true,experimental:false,wsl2Available:platform==='linux',bitsandbytesNative:platform==='linux'};
 }
 const parts=String(release||'').split('.').map(n=>Number.parseInt(n,10));
 const major=Number.isFinite(parts[0])?parts[0]:0;
 const minor=Number.isFinite(parts[1])?parts[1]:0;
 const build=Number.isFinite(parts[2])?parts[2]:0;
 if(major>10||(major===10&&build>=22000)){
  return {isWindows:true,tier:'windows-11',label:'Windows 11',release:String(release),build,supported:true,experimental:false,wsl2Available:true,bitsandbytesNative:false};
 }
 if(major===10){
  return {isWindows:true,tier:'windows-10',label:'Windows 10',release:String(release),build,supported:true,experimental:false,wsl2Available:build>=19041,bitsandbytesNative:false};
 }
 if(major===6&&minor===3){
  return {isWindows:true,tier:'windows-8.1',label:'Windows 8.1',release:String(release),build,supported:Boolean(allowExperimental),experimental:true,wsl2Available:false,bitsandbytesNative:false,note:'Windows 8.1 (NT 6.3) é legado/experimental; requer opt-in e não possui WSL2 nativo.'};
 }
 if(major===6&&minor===2){
  return {isWindows:true,tier:'windows-8',label:'Windows 8',release:String(release),build,supported:Boolean(allowExperimental),experimental:true,wsl2Available:false,bitsandbytesNative:false,note:'Windows 8 (NT 6.2) é legado/experimental; recomenda-se Windows 10/11.'};
 }
 return {isWindows:true,tier:'unsupported-legacy',label:'Windows legado',release:String(release),build,supported:false,experimental:false,wsl2Available:false,bitsandbytesNative:false,note:'Windows 7 (NT 6.1) e versões anteriores não são suportados.'};
}

export const isSupportedPythonVersion=value=>versionAtLeast(value,'3.10')&&!versionAtLeast(value,'3.13');

export function selectPythonCandidate(results, preference='auto'){
 const compatible=results.filter(item=>item.compatible);
 if(preference==='isolated')return compatible.find(item=>item.managedEnvironment)||null;
 return compatible.find(item=>!item.managedEnvironment)||compatible[0]||results.find(item=>item.modules?.torch)||results.find(item=>item.available)||null;
}

export function buildPythonBootstrapPlan({uvCommand='uv',pythonVersion='3.12',useNpxFallback=false}={}){
 const prefix=useNpxFallback?['--yes','@astral-sh/uv']:[];
 return {
  command:useNpxFallback?'npx':uvCommand,
  version:pythonVersion,
  probeArgs:['--version'],
  installArgs:[...prefix,'python','install',pythonVersion],
  findArgs:[...prefix,'python','find',pythonVersion],
 };
}

function waitForProvision(promise,signal){
 if(!signal)return promise;
 if(signal.aborted)return Promise.reject(Object.assign(new Error('Execução Python cancelada.'),{status:499,code:'WORKFLOW_CANCELLED'}));
 return new Promise((resolve,reject)=>{
  const abort=()=>{signal.removeEventListener('abort',abort);reject(Object.assign(new Error('Execução Python cancelada.'),{status:499,code:'WORKFLOW_CANCELLED'}));};
  signal.addEventListener('abort',abort,{once:true});
  promise.then(value=>{signal.removeEventListener('abort',abort);resolve(value);},error=>{signal.removeEventListener('abort',abort);reject(error);});
 });
}

const WEIGHT_EXT_RE=/\.(safetensors|bin|pt|pth|ckpt)$/i;
async function sumWeightBytes(target){
 if(!target)return 0;
 try{
  const stat=await fs.stat(target);
  if(stat.isFile())return WEIGHT_EXT_RE.test(target)?stat.size:0;
  if(!stat.isDirectory())return 0;
 }catch{return 0;}
 let total=0;
 const walk=async(base,depth=0)=>{
  if(depth>6)return;
  let entries=[];try{entries=await fs.readdir(base,{withFileTypes:true});}catch{return;}
  for(const entry of entries){
   if(entry.isSymbolicLink())continue;
   const full=path.join(base,entry.name);
   if(entry.isDirectory())await walk(full,depth+1);
   else if(entry.isFile()&&WEIGHT_EXT_RE.test(entry.name)){
    try{total+=(await fs.stat(full)).size;}catch{}
   }
  }
 };
 await walk(target);
 return total;
}

function extractDiffusersMeasurement(memory,device){
 if(!memory||typeof memory!=='object')return {allocatedBytes:null,reservedBytes:null,processRssBytes:null,source:'unavailable'};
 const rss=Number.isSafeInteger(Number(memory.processRssBytes))&&Number(memory.processRssBytes)>=0?Number(memory.processRssBytes):null;
 const dev=String(device||'').toLowerCase();
 const [backend,indexStr]=dev.split(':');
 const targetIndex=indexStr!==undefined&&/^\d+$/.test(indexStr)?Number(indexStr):null;
 const pickDevices=list=>!Array.isArray(list)?[]:(targetIndex!==null?list.filter(d=>Number(d.index)===targetIndex):list);
 if(backend==='cuda'&&Array.isArray(memory.cuda?.devices)&&memory.cuda.devices.length){
  const devs=pickDevices(memory.cuda.devices);
  if(devs.length){
   const allocated=devs.reduce((sum,d)=>sum+(Number.isFinite(Number(d.allocatedBytes))?Number(d.allocatedBytes):0),0);
   const reserved=devs.reduce((sum,d)=>sum+(Number.isFinite(Number(d.reservedBytes))?Number(d.reservedBytes):0),0);
   return {allocatedBytes:allocated,reservedBytes:reserved,processRssBytes:rss,source:'torch-cuda-process'};
  }
 }
 if(backend==='rocm'&&Array.isArray(memory.rocm?.devices)&&memory.rocm.devices.length){
  const devs=pickDevices(memory.rocm.devices);
  if(devs.length){
   const allocated=devs.reduce((sum,d)=>sum+(Number.isFinite(Number(d.allocatedBytes))?Number(d.allocatedBytes):0),0);
   const reserved=devs.reduce((sum,d)=>sum+(Number.isFinite(Number(d.reservedBytes))?Number(d.reservedBytes):0),0);
   return {allocatedBytes:allocated,reservedBytes:reserved,processRssBytes:rss,source:'torch-rocm-process'};
  }
 }
 if(backend==='xpu'&&Array.isArray(memory.xpu?.devices)&&memory.xpu.devices.length){
  const devs=pickDevices(memory.xpu.devices);
  if(devs.length){
   const allocated=devs.reduce((sum,d)=>sum+(Number.isFinite(Number(d.allocatedBytes))?Number(d.allocatedBytes):0),0);
   const reserved=devs.reduce((sum,d)=>sum+(Number.isFinite(Number(d.reservedBytes))?Number(d.reservedBytes):0),0);
   return {allocatedBytes:allocated,reservedBytes:reserved,processRssBytes:rss,source:'torch-xpu-process'};
  }
 }
 if(backend==='mps'&&memory.mps?.available){
  const allocated=memory.mps.allocatedBytes!==null&&memory.mps.allocatedBytes!==undefined?Number(memory.mps.allocatedBytes):null;
  const reserved=memory.mps.reservedBytes!==null&&memory.mps.reservedBytes!==undefined?Number(memory.mps.reservedBytes):null;
  return {allocatedBytes:Number.isSafeInteger(allocated)?allocated:null,reservedBytes:Number.isSafeInteger(reserved)?reserved:null,processRssBytes:rss,source:(allocated!==null||reserved!==null)?'torch-mps-process':(rss!==null?'psutil-rss-process':'unavailable')};
 }
 if(backend==='directml'&&memory.directml?.available){
  return {allocatedBytes:null,reservedBytes:null,processRssBytes:rss,source:rss!==null?'psutil-rss-directml-process':'directml-unavailable-vram'};
 }
 return {allocatedBytes:null,reservedBytes:null,processRssBytes:rss,source:rss!==null?'psutil-rss-process':'unavailable'};
}

export function createPythonRuntimeManager({projectRoot=process.cwd(),modelsRoot=path.join(projectRoot,'data','models'),resourceManager=null}={}){
 const cacheRoot=path.resolve(process.env.MULTIAI_MODEL_CACHE_PATH||path.join(projectRoot,'data','cache','diffusers'));
 const diffusersReservations=new Map();
 const cacheKeyToReservation=new Map();
 const runtimeEnv={
  HF_HOME:path.join(cacheRoot,'huggingface'),
  HF_HUB_CACHE:path.join(cacheRoot,'huggingface','hub'),
  TRANSFORMERS_CACHE:path.join(cacheRoot,'huggingface','transformers'),
  TORCH_HOME:path.join(cacheRoot,'torch'),
  PIP_CACHE_DIR:path.join(cacheRoot,'pip')
 };
 const envPath=path.resolve(process.env.MULTIAI_PYTHON_ENV_PATH||path.join(projectRoot,'data','python-runtime','venv'));
 const envPython=process.platform==='win32'?path.join(envPath,'Scripts','python.exe'):path.join(envPath,'bin','python');
 const candidates=[process.env.MULTIAI_PYTHON,process.env.PYTHON,envPython,process.platform==='win32'?'py':'python3','python'].filter(Boolean);
 const uvCommand=process.env.MULTIAI_UV||'uv';
 let cached=null,provisionPromise=null;
 const launcherArgs=(executable,args)=>executable==='py'?['-3',...args]:args;

 async function detect({refresh=false}={}){
  if(cached&&!refresh)return structuredClone(cached);
  const results=[],seen=new Set();
  for(const executable of candidates){
   if(seen.has(executable))continue;
   seen.add(executable);
   try{
    const {stdout}=await run(executable,launcherArgs(executable,['-c',probeCode]),20000,'',undefined,runtimeEnv);
    const data=JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
    const required=['torch','torchvision','diffusers','transformers','accelerate','safetensors','PIL','imageio','imageio_ffmpeg','peft'];
    const missing=required.filter(name=>!data.modules?.[name]);
    const incompatible=[];
    if(!isSupportedPythonVersion(data.python))incompatible.push('Python 3.10–3.12');
    if(!versionAtLeast(data.versions?.torch,'2.2'))incompatible.push('PyTorch >=2.2');
    if(!versionAtLeast(data.versions?.diffusers,'0.32'))incompatible.push('Diffusers >=0.32');
    if(!versionAtLeast(data.versions?.transformers,'4.46'))incompatible.push('Transformers >=4.46');
    if(!versionAtLeast(data.versions?.accelerate,'1.0'))incompatible.push('Accelerate >=1.0');
    if(!versionAtLeast(data.versions?.safetensors,'0.4'))incompatible.push('Safetensors >=0.4');
    if(!versionAtLeast(data.versions?.peft,'0.13'))incompatible.push('PEFT >=0.13');
    results.push({...data,...normalizeAcceleratorInventory(data),available:true,compatible:missing.length===0&&incompatible.length===0,missing,incompatible,managedEnvironment:path.resolve(data.executable)===path.resolve(envPython)});
   }catch(error){results.push({executable,available:false,compatible:false,error:String(error.message||error)});}
  }
  const preference=String(process.env.MULTIAI_PYTHON_PREFERENCE||'auto');
  const compatible=results.filter(item=>item.compatible);
  const preferred=selectPythonCandidate(results,preference);
  const windowsProfile=classifyWindowsRelease();
  cached={
   platform:process.platform,arch:process.arch,host:'backend-node',modelsRoot,
   windowsProfile,
   pythonEnvironment:envPath,cacheRoot,cacheDirectories:runtimeEnv,
   pythonCandidates:results,selected:preferred,compatible:Boolean(preferred?.compatible),features:{peft:Boolean(preferred?.modules?.peft),bitsandbytes:Boolean(preferred?.modules?.bitsandbytes)},
   localExecutionSupported:!['android','ios'].includes(process.platform)&&!['ia32','arm'].includes(process.arch)&&(process.platform!=='win32'||windowsProfile.supported),
   remoteProvidersAvailable:true,provisioning:'not-required',
   automaticInstall:process.env.MULTIAI_AUTO_PROVISION_PYTHON!=='false',
   notes:'Detecta e valida versões de Python/PyTorch/Diffusers antes de reutilizar o ambiente; pesos, Hub e wheels usam o cache compartilhado do MultiAI.'
  };
  return structuredClone(cached);
 }

 async function provision(options={}){
  const signal=options.signal;const report=(phase,label,details={})=>options.onProgress?.({phase,label,details,updatedAt:new Date().toISOString()});report('python-detect','Detectando ambientes Python existentes');
  if(provisionPromise)return waitForProvision(provisionPromise,options.signal);
  provisionPromise=(async()=>{
   const current=await detect({refresh:true});
   if(current.compatible&&(process.env.MULTIAI_PYTHON_PREFERENCE!=='isolated'||current.selected?.managedEnvironment)){report('python-reuse','Reutilizando ambiente Python compatível',{python:current.selected?.executable});report('python-validate','Ambiente existente já passou pelo diagnóstico de compatibilidade');report('python-ready','Runtime compartilhado pronto para uso',{python:current.selected?.executable,torch:current.selected?.torchVersion,diffusers:current.selected?.modules?.diffusers});return {...current,provisioning:current.selected?.managedEnvironment?'reused-isolated':'reused-existing'};}
   if(['android','ios'].includes(process.platform)||process.arch==='ia32'||process.arch==='arm')
    throw Object.assign(new Error('Provisionamento Diffusers indisponível nesta arquitetura/plataforma. Use um backend local compatível ou provedores online.'),{status:501,code:'DIFFUSERS_PLATFORM_UNSUPPORTED',details:current});
   if(process.env.MULTIAI_AUTO_PROVISION_PYTHON==='false')
    throw Object.assign(new Error('Nenhum ambiente compatível encontrado e o provisionamento automático está desativado por configuração.'),{status:503,code:'DIFFUSERS_RUNTIME_UNAVAILABLE',details:current});
   const baseCandidate=current.pythonCandidates.find(item=>item.available&&isSupportedPythonVersion(item.python));
   let base=baseCandidate?.executable;
   if(!base){
    report('python-bootstrap','Instalando Python 3.12 por meio do uv');
    try{
     let useNpxFallback=false;
     try{await run(uvCommand,['--version'],20000,'',signal,runtimeEnv);}
     catch(error){if(error.code==='WORKFLOW_CANCELLED')throw error;useNpxFallback=true;}
     const bootstrap=buildPythonBootstrapPlan({uvCommand,pythonVersion:'3.12',useNpxFallback});
     await run(bootstrap.command,bootstrap.installArgs,1800000,'',signal,runtimeEnv);
     const located=await run(bootstrap.command,bootstrap.findArgs,30000,'',signal,runtimeEnv);
     base=located.stdout.trim().split(/\r?\n/).at(-1);
     if(!base)throw new Error('uv não retornou o caminho do Python instalado.');
     const probe=await run(base,['-c','import sys; print(sys.version.split()[0])'],20000,'',signal,runtimeEnv);
     if(!isSupportedPythonVersion(probe.stdout.trim()))throw new Error('Versão Python provisionada incompatível.');
    }catch(error){throw Object.assign(new Error('Não foi encontrado Python compatível e o bootstrap por uv falhou: '+String(error.message||error)+'. Instale uv ou configure MULTIAI_PYTHON.'),{status:503,code:'PYTHON_BOOTSTRAP_UNAVAILABLE',details:current});}
   }
   report('python-venv','Criando ambiente virtual isolado',{path:envPath});
   await fs.mkdir(path.dirname(envPath),{recursive:true});
   await Promise.all(Object.values(runtimeEnv).map(directory=>fs.mkdir(directory,{recursive:true})));
   await run(base,['-m','venv',envPath],600000,'',signal,runtimeEnv);
   report('python-tooling','Atualizando pip e ferramentas de instalação');
   await run(envPython,['-m','pip','install','--cache-dir',runtimeEnv.PIP_CACHE_DIR,'--disable-pip-version-check','--upgrade','pip'],1200000,'',signal,runtimeEnv);
   const plan=buildPythonInstallPlan({cacheDir:runtimeEnv.PIP_CACHE_DIR,torchIndexUrl:process.env.MULTIAI_TORCH_INDEX_URL||'',platform:process.platform,installBitsAndBytes:process.env.MULTIAI_INSTALL_BITSANDBYTES==='true',torchPackage:process.env.MULTIAI_TORCH_PACKAGE||'torch',torchvisionPackage:process.env.MULTIAI_TORCHVISION_PACKAGE||'torchvision'});
   report('python-torch','Instalando PyTorch e componentes de aceleração',{packages:plan.torchArgs.slice(-4)});
   await run(envPython,plan.torchArgs,7200000,'',signal,runtimeEnv);
   report('python-packages','Instalando Diffusers e bibliotecas de inferência');
   await run(envPython,plan.runtimeArgs,7200000,'',signal,runtimeEnv);
   report('python-validate','Validando PyTorch, Diffusers e dispositivos disponíveis');
   cached=null;
   const installed=await detect({refresh:true});
   if(!installed.compatible)throw Object.assign(new Error('O ambiente isolado foi criado, mas a validação final de PyTorch/Diffusers falhou.'),{status:503,code:'DIFFUSERS_PROVISIONING_VALIDATION_FAILED',details:installed});
   report('python-ready','PyTorch e Diffusers instalados e validados',{python:installed.selected?.executable,torch:installed.selected?.torchVersion,diffusers:installed.selected?.modules?.diffusers});
   return {...installed,provisioning:'installed-isolated'};
  })().finally(()=>{provisionPromise=null;});
  return waitForProvision(provisionPromise,options.signal);
 }

 const profilesRoot=path.resolve(process.env.MULTIAI_PYTHON_PROFILES_PATH||path.join(projectRoot,'data','python-runtime','profiles'));
 const profileRecords=new Map();const profileLocks=new Map();
 const safeProfileId=value=>/^[a-z0-9][a-z0-9-]{0,95}$/.test(String(value||''));
 const profilePaths=(profileId,pythonVersion)=>{if(!safeProfileId(profileId))throw Object.assign(new Error('Identificador de perfil Python inválido.'),{status:400,code:'PYTHON_PROFILE_INVALID'});const version=String(pythonVersion||'3.12').replace(/[^0-9.]/g,'');const envPath=path.join(profilesRoot,profileId,'python-'+version);return {envPath,pythonPath:process.platform==='win32'?path.join(envPath,'Scripts','python.exe'):path.join(envPath,'bin','python'),manifestPath:path.join(profilesRoot,profileId,'profile.json')};};
 const profileEnvironment=profileId=>({...runtimeEnv,MULTIAI_PYTHON_PROFILE:profileId});
 async function readProfile(profileId,legacyPythonPath){const known=profileRecords.get(profileId);if(known)return {...known};const manifestPath=path.join(profilesRoot,profileId,'profile.json');try{const record=JSON.parse(await fs.readFile(manifestPath,'utf8'));if(record&&record.profileId===profileId&&record.pythonPath){profileRecords.set(profileId,record);return {...record};}}catch(error){if(error.code!=='ENOENT')throw error;}if(legacyPythonPath){try{await fs.access(legacyPythonPath);const probe=await run(legacyPythonPath,['-c','import sys,json; print(json.dumps({"version":sys.version.split()[0],"executable":sys.executable}))'],20000,'',undefined,runtimeEnv);const data=JSON.parse(probe.stdout.trim().split(/\r?\n/).at(-1));const record={profileId,pythonPath:data.executable,envPath:path.dirname(path.dirname(data.executable)),pythonVersion:data.version,managed:true,legacy:true,createdAt:null};profileRecords.set(profileId,record);return {...record};}catch(error){if(error.code!=='ENOENT'&&error.status!==422)throw error;}}return null;}
 async function getProfile(profileId,options={}){return readProfile(profileId,options.legacyPythonPath);}
 async function runProfile(profileId,args,options={}){const record=await readProfile(profileId,options.legacyPythonPath);if(!record)throw Object.assign(new Error('Perfil Python ainda não provisionado: '+profileId),{status:503,code:'PYTHON_PROFILE_NOT_FOUND'});return run(record.pythonPath,args,options.timeout===undefined?0:options.timeout,options.input||'',options.signal,{...profileEnvironment(profileId),...(options.env||{})},options.cwd);}
 async function inspectEnvHealth(pythonPath,signal){
  if(!pythonPath)return {ok:false,pipCheckOk:false,error:'Caminho do Python ausente.'};
  try{
   await run(pythonPath,['-c','import sys,pip,venv,ssl;print(sys.version.split()[0])'],20000,'',signal,runtimeEnv);
  }catch(error){
   if(error.code==='WORKFLOW_CANCELLED')throw error;
   return {ok:false,pipCheckOk:false,error:String(error.message||error)};
  }
  try{
   await run(pythonPath,['-m','pip','check'],30000,'',signal,runtimeEnv);
   return {ok:true,pipCheckOk:true,error:null};
  }catch(error){
   if(error.code==='WORKFLOW_CANCELLED')throw error;
   return {ok:true,pipCheckOk:false,error:String(error.message||error)};
  }
 }
 async function provisionProfile(options={}){const report=(phase,label,details={})=>options.onProgress?.({phase,label,details,updatedAt:new Date().toISOString()});report('python-profile-inspect','Verificando perfil Python existente');const profileId=String(options.profileId||'');if(!safeProfileId(profileId))throw Object.assign(new Error('Identificador de perfil Python inválido.'),{status:400,code:'PYTHON_PROFILE_INVALID'});const pythonVersion=String(options.pythonVersion||'3.12');if(!/^3\.\d+(?:\.\d+)?$/.test(pythonVersion))throw Object.assign(new Error('Versão Python do perfil inválida.'),{status:400,code:'PYTHON_PROFILE_VERSION_INVALID'});if(profileLocks.has(profileId)){report('python-profile-wait','Aguardando outra preparação do mesmo perfil Python',{profileId});return waitForProvision(profileLocks.get(profileId),options.signal);}
  const forceRepair=options.forceRepair===true;
  const task=(async()=>{const legacy=await readProfile(profileId,options.legacyPythonPath);const paths=profilePaths(profileId,pythonVersion);let selected=legacy&&legacy.pythonVersion.startsWith(pythonVersion)?legacy:null;
   if(!selected){try{const probe=await run(paths.pythonPath,['-c','import sys; print(sys.version.split()[0])'],20000,'',options.signal,runtimeEnv);if(probe.stdout.trim().startsWith(pythonVersion))selected={profileId,pythonPath:paths.pythonPath,envPath:paths.envPath,pythonVersion:probe.stdout.trim(),managed:true};}catch{}}
   if(selected&&(forceRepair||selected.managed)){
    const health=await inspectEnvHealth(selected.pythonPath,options.signal);
    if(!health.ok||(forceRepair&&!health.pipCheckOk)){
     report('python-repair-cleanup','Removendo ambiente virtual corrompido para reconstrução limpa',{profileId,reason:health.error});
     if(selected.envPath&&path.resolve(selected.envPath).startsWith(path.resolve(profilesRoot))){
      await fs.rm(selected.envPath,{recursive:true,force:true});
     }
     profileRecords.delete(profileId);
     selected=null;
    }
   }
   if(selected)report('python-reuse','Reutilizando perfil Python existente',{profileId,pythonVersion:selected.pythonVersion,legacy:Boolean(selected.legacy)});if(!selected){report('python-detect','Procurando instalação Python compatível',{pythonVersion});const candidates=[options.basePython,process.env.MULTIAI_PYTHON,process.env.PYTHON,pythonVersion==='3.8.10'?process.env.MULTIAI_PYTHON_PYRAMID:null,process.platform==='win32'?'py':'python'+pythonVersion.split('.').slice(0,2).join('.'),process.platform==='win32'?'python':'python3','python'].filter(Boolean);let base=null;for(const executable of [...new Set(candidates)]){try{const args=executable==='py'?['-'+pythonVersion.split('.').slice(0,2).join('.'),'-c','import sys; print(sys.version.split()[0])']:['-c','import sys; print(sys.version.split()[0])'];const probe=await run(executable,args,20000,'',options.signal,runtimeEnv);if(probe.stdout.trim().startsWith(pythonVersion)){base=executable;break;}}catch(error){if(error.code==='WORKFLOW_CANCELLED')throw error;}}
    if(!base){report('python-bootstrap','Instalando Python compatível via uv',{pythonVersion});let useNpxFallback=false;try{await run(uvCommand,['--version'],20000,'',options.signal,runtimeEnv);}catch(error){if(error.code==='WORKFLOW_CANCELLED')throw error;useNpxFallback=true;}const bootstrap=buildPythonBootstrapPlan({uvCommand,pythonVersion,useNpxFallback});await run(bootstrap.command,bootstrap.installArgs,1800000,'',options.signal,runtimeEnv);const located=await run(bootstrap.command,bootstrap.findArgs,30000,'',options.signal,runtimeEnv);base=located.stdout.trim().split(/\r?\n/).at(-1);if(!base)throw Object.assign(new Error('Não foi possível localizar Python '+pythonVersion+' após o bootstrap uv.'),{status:503,code:'PYTHON_PROFILE_BOOTSTRAP_FAILED'});}
    report('python-venv','Criando ambiente virtual isolado',{path:paths.envPath});await fs.mkdir(path.dirname(paths.envPath),{recursive:true,mode:0o700});await run(base,['-m','venv',paths.envPath],600000,'',options.signal,runtimeEnv);const probe=await run(paths.pythonPath,['-c','import sys; print(sys.version.split()[0])'],20000,'',options.signal,runtimeEnv);if(!probe.stdout.trim().startsWith(pythonVersion))throw Object.assign(new Error('O ambiente criado não corresponde à versão Python solicitada.'),{status:503,code:'PYTHON_PROFILE_VERSION_MISMATCH'});selected={profileId,pythonPath:paths.pythonPath,envPath:paths.envPath,pythonVersion:probe.stdout.trim(),managed:true};}
   const torchPackages=Array.isArray(options.torchPackages)?options.torchPackages.filter(x=>typeof x==='string'&&x.trim()):[];const packages=Array.isArray(options.packages)?options.packages.filter(x=>typeof x==='string'&&x.trim()):[];const requirementsHash=createHash('sha256').update(JSON.stringify({pythonVersion,torchPackages,packages,torchIndexUrl:options.torchIndexUrl||''})).digest('hex');let previous={};try{previous=JSON.parse(await fs.readFile(paths.manifestPath,'utf8'));}catch{}
   const healthAfterSelect=forceRepair?await inspectEnvHealth(selected.pythonPath,options.signal):{ok:true,pipCheckOk:true};
   const needsInstall=forceRepair||!healthAfterSelect.pipCheckOk||previous.requirementsHash!==requirementsHash||selected.legacy;if(!needsInstall)report('python-dependencies-check','Dependências já correspondem ao manifesto; instalação dispensada',{profileId});if(needsInstall){report('python-tooling','Atualizando pip, setuptools e wheel');await run(selected.pythonPath,['-m','pip','install','--cache-dir',runtimeEnv.PIP_CACHE_DIR,'--disable-pip-version-check','--upgrade','pip','setuptools','wheel'],1200000,'',options.signal,runtimeEnv);const installFlags=forceRepair?['--cache-dir',runtimeEnv.PIP_CACHE_DIR,'--disable-pip-version-check','--force-reinstall']:['--cache-dir',runtimeEnv.PIP_CACHE_DIR,'--disable-pip-version-check'];if(torchPackages.length){report('python-torch','Instalando PyTorch e componentes de visão/áudio',{packages:torchPackages});const args=['-m','pip','install',...installFlags,...torchPackages];if(options.torchIndexUrl)args.push('--index-url',options.torchIndexUrl);await run(selected.pythonPath,args,7200000,'',options.signal,runtimeEnv);}if(packages.length){report('python-packages','Instalando bibliotecas do adaptador',{count:packages.length,packages});await run(selected.pythonPath,['-m','pip','install',...installFlags,...packages],7200000,'',options.signal,runtimeEnv);}}
   report('python-validate','Validando imports, versões, CUDA e dispositivos');const probe=await run(selected.pythonPath,['-c',probeCode],60000,'',options.signal,runtimeEnv);const diagnostics=JSON.parse(probe.stdout.trim().split(/\r?\n/).at(-1));const record={...selected,profileId,pythonVersion:diagnostics.python,torchVersion:diagnostics.versions?.torch||null,diffusersVersion:diagnostics.versions?.diffusers||null,modules:diagnostics.modules,versions:diagnostics.versions,devices:diagnostics.devices,requirementsHash,torchPackages,packages,legacy:Boolean(selected.legacy),updatedAt:new Date().toISOString()};await fs.mkdir(path.dirname(paths.manifestPath),{recursive:true,mode:0o700});const temporary=paths.manifestPath+'.'+process.pid+'.tmp';await fs.writeFile(temporary,JSON.stringify(record,null,2),{mode:0o600});await fs.rename(temporary,paths.manifestPath);profileRecords.set(profileId,record);return {...record,provisioning:forceRepair?'repaired-profile':selected.legacy?'reused-legacy':previous.requirementsHash===requirementsHash?'reused-profile':'provisioned'};
  })().finally(()=>profileLocks.delete(profileId));profileLocks.set(profileId,task);return waitForProvision(task,options.signal);
 }
 async function repairProfile(profileId,options={}){
  const existing=await readProfile(profileId,options.legacyPythonPath).catch(()=>null);
  return provisionProfile({
   pythonVersion:existing?.pythonVersion||options.pythonVersion||'3.12',
   torchPackages:options.torchPackages??existing?.torchPackages??[],
   packages:options.packages??existing?.packages??[],
   ...options,
   profileId,
   forceRepair:true
  });
 }
 async function refreshProfile(profileId,options={}){const record=await readProfile(profileId,options.legacyPythonPath);if(!record)throw Object.assign(new Error('Perfil Python não encontrado.'),{status:404,code:'PYTHON_PROFILE_NOT_FOUND'});const probe=await run(record.pythonPath,['-c',probeCode],60000,'',options.signal,runtimeEnv);const diagnostics=JSON.parse(probe.stdout.trim().split(/\r?\n/).at(-1));const updated={...record,pythonVersion:diagnostics.python,torchVersion:diagnostics.versions?.torch||null,diffusersVersion:diagnostics.versions?.diffusers||null,modules:diagnostics.modules,versions:diagnostics.versions,devices:diagnostics.devices,updatedAt:new Date().toISOString()};const manifestPath=path.join(profilesRoot,profileId,'profile.json');await fs.mkdir(path.dirname(manifestPath),{recursive:true,mode:0o700});await fs.writeFile(manifestPath,JSON.stringify(updated,null,2),{mode:0o600});profileRecords.set(profileId,updated);return {...updated};}
 async function listProfiles(){let entries=[];try{entries=await fs.readdir(profilesRoot,{withFileTypes:true});}catch(error){if(error.code!=='ENOENT')throw error;}const profiles=[];for(const entry of entries){if(!entry.isDirectory()||!safeProfileId(entry.name))continue;const record=await readProfile(entry.name).catch(()=>null);if(record)profiles.push(record);}return profiles;}
 async function syncUvProfile(profileId,sourceDir,options={}){const record=await readProfile(profileId,options.legacyPythonPath);if(!record)throw Object.assign(new Error('Perfil Python não provisionado para sincronização uv.'),{status:503,code:'PYTHON_PROFILE_NOT_FOUND'});const env={...profileEnvironment(profileId),VIRTUAL_ENV:record.envPath,UV_PROJECT_ENVIRONMENT:record.envPath};try{return await run(uvCommand,['sync','--locked','--active'],0,'',options.signal,env,sourceDir);}catch(error){if(error.code==='WORKFLOW_CANCELLED')throw error;return run('npx',['--yes','@astral-sh/uv','sync','--locked','--active'],0,'',options.signal,env,sourceDir);}}


 async function validateModelProfile(modelId,options={}){
  const spec=resolvePythonModelProfile(modelId);
  const profileId=String(options.profileId||spec.profileId);
  const record=await readProfile(profileId);
  if(!record)throw Object.assign(new Error('Perfil Python não provisionado para '+modelId+'.'),{status:503,code:'PYTHON_PROFILE_NOT_FOUND'});
  let pipCheck={ok:true,error:null};
  try{await run(record.pythonPath,['-m','pip','check'],60000,'',options.signal,runtimeEnv);}
  catch(error){if(error.code==='WORKFLOW_CANCELLED')throw error;pipCheck={ok:false,error:String(error.message||error)};}
  const code=[
   'import importlib.util,importlib.metadata,json,sys,torch',
   'required='+JSON.stringify(spec.imports),
   'imports={}',
   'for name in required:',
   ' try: imports[name]=bool(importlib.util.find_spec(name))',
   ' except Exception: imports[name]=False',
   'versions={}',
   'for name in '+JSON.stringify(spec.requiredDistributions)+':',
   ' try: versions[name]=importlib.metadata.version(name)',
   ' except Exception: versions[name]=None',
   'result={"python":sys.version.split()[0],"imports":imports,"versions":versions,"torchSmoke":False,"accelerators":{"cpu":False},"acceleratorErrors":{}}',
   'try:',
   ' x=torch.ones((2,2),dtype=torch.float32); result["torchSmoke"]=bool(torch.equal(x@x,torch.full((2,2),2.0))); result["accelerators"]["cpu"]=result["torchSmoke"]',
   'except Exception as exc: result["acceleratorErrors"]["cpu"]=str(exc)',
   'if torch.cuda.is_available():',
   ' try: y=torch.ones((2,2),device="cuda"); torch.cuda.synchronize(); result["accelerators"]["cuda"]=bool(torch.equal(y@y,torch.full((2,2),2.0,device="cuda")))',
   ' except Exception as exc: result["acceleratorErrors"]["cuda"]=str(exc)',
   'if hasattr(torch,"xpu") and torch.xpu.is_available():',
   ' try: y=torch.ones((2,2),device="xpu"); torch.xpu.synchronize(); result["accelerators"]["xpu"]=bool(torch.equal(y@y,torch.full((2,2),2.0,device="xpu")))',
   ' except Exception as exc: result["acceleratorErrors"]["xpu"]=str(exc)',
   'if hasattr(torch.backends,"mps") and torch.backends.mps.is_available():',
   ' try: y=torch.ones((2,2),device="mps"); result["accelerators"]["mps"]=bool(torch.equal(y@y,torch.full((2,2),2.0,device="mps")))',
   ' except Exception as exc: result["acceleratorErrors"]["mps"]=str(exc)',
   'print(json.dumps(result))'
  ].join('\\n');
  const probe=await run(record.pythonPath,['-c',code],120000,'',options.signal,runtimeEnv);
  const diagnostics=JSON.parse(probe.stdout.trim().split(/\\r?\\n/).at(-1));
  const missingImports=spec.imports.filter(name=>!diagnostics.imports?.[name]);
  const missingVersions=spec.requiredDistributions.filter(name=>!diagnostics.versions?.[name]);
  const ok=pipCheck.ok&&missingImports.length===0&&missingVersions.length===0&&diagnostics.torchSmoke===true;
  const validation={modelId:spec.modelId,family:spec.family,profileId,ok,pipCheckOk:pipCheck.ok,pipCheckError:pipCheck.error,missingImports,missingVersions,diagnostics,validatedAt:new Date().toISOString()};
  const updated={...record,validation};
  const manifestPath=path.join(profilesRoot,profileId,'profile.json');
  await fs.mkdir(path.dirname(manifestPath),{recursive:true,mode:0o700});
  const temporary=manifestPath+'.'+process.pid+'.validation.tmp';
  await fs.writeFile(temporary,JSON.stringify(updated,null,2),{mode:0o600});
  await fs.rename(temporary,manifestPath);
  profileRecords.set(profileId,updated);
  return validation;
 }
 async function provisionModelProfile(modelId,options={}){
  const spec=resolvePythonModelProfile(modelId);
  const profile=await provisionProfile({profileId:spec.profileId,pythonVersion:spec.pythonVersion,torchPackages:spec.torchPackages,packages:spec.packages,torchIndexUrl:options.torchIndexUrl??process.env.MULTIAI_TORCH_INDEX_URL,basePython:options.basePython,signal:options.signal,onProgress:options.onProgress});
  const validation=await validateModelProfile(modelId,options);
  if(!validation.ok)throw Object.assign(new Error('Dependências do perfil '+spec.family+' foram instaladas, mas a validação operacional falhou.'),{status:503,code:'PYTHON_MODEL_PROFILE_VALIDATION_FAILED',details:validation});
  return {...profile,modelProfile:spec,validation,provisioning:'validated-model-profile'};
 }
\n async function invoke(operation,payload={},options={}){
  let state=await detect();
  if(!state.selected?.compatible)state=await provision({signal:options.signal});
  if(!state.selected?.compatible)throw Object.assign(new Error('Nenhum ambiente Python compatível com PyTorch e Diffusers está disponível.'),{code:'DIFFUSERS_RUNTIME_UNAVAILABLE',status:503,details:state});
  const worker=path.join(projectRoot,'server','python','diffusers_worker.py');
  const persistentOps=new Set(['load_model','sample','generate_video']);
  const transientOps=new Set(['apply_lora','load_vae','load_controlnet']);
  const shouldReserve=Boolean(resourceManager&&(persistentOps.has(operation)||transientOps.has(operation)));
  let reservationId=null;
  let reusedReservation=false;
  if(shouldReserve){
   const modelPath=payload.modelPath?String(payload.modelPath):'';
   const modelId=String(payload.modelId||(modelPath?path.basename(modelPath):'unknown'));
   const mode=String(payload.mode||(payload.imagePath?'image-to-video':'text-to-video'));
   const requestedDevice=String(payload.device||'auto').toLowerCase();
   const device=requestedDevice==='auto'
    ?(state.selected?.cuda?.available?'cuda'
      :state.selected?.rocm?.available?'rocm'
      :state.selected?.xpu?.available?'xpu'
      :state.selected?.mps?.available?'mps'
      :state.selected?.directml?.available?'directml'
      :'cpu')
    :requestedDevice;
   const extraPaths=[];
   if(payload.vaePath)extraPaths.push(String(payload.vaePath));
   if(payload.loraPath)extraPaths.push(String(payload.loraPath));
   if(Array.isArray(payload.loras))for(const item of payload.loras)if(item?.path)extraPaths.push(String(item.path));
   if(payload.controlnetPath)extraPaths.push(String(payload.controlnetPath));
   if(payload.motionAdapterPath)extraPaths.push(String(payload.motionAdapterPath));
   let totalBytes=modelPath?await sumWeightBytes(modelPath):0;
   const seen=new Set(modelPath?[path.resolve(modelPath)]:[]);
   for(const extra of extraPaths){
    const resolved=path.resolve(extra);
    if(seen.has(resolved))continue;
    seen.add(resolved);
    totalBytes+=await sumWeightBytes(resolved);
   }
   const isTransient=transientOps.has(operation);
   reservationId=isTransient
    ?('diffusers:transient:'+operation+':'+modelId+':'+Date.now()+':'+Math.random().toString(36).slice(2,8))
    :('diffusers:'+modelId+':'+mode+':'+path.basename(modelPath||'default')+':'+device);
   const reserved=await resourceManager.reserve({
    id:reservationId,
    runtime:'diffusers',
    modelId,
    device,
    estimatedBytes:totalBytes>0?estimateDiffusersWorkingSetBytes({weightBytes:totalBytes,operation,payload,device}):null,
    estimationStatus:totalBytes>0?'conservative-working-set-estimate':'unavailable',
    metadata:{operation,mode,offload:String(payload.offload||'none'),quantization:String(payload.quantization||'none'),transient:isTransient}
   });
   reusedReservation=Boolean(reserved?.reused);
   if(!isTransient)diffusersReservations.set(reservationId,{modelId,modelPath,device});
  }
  try{
   const result=await invokePersistentPythonWorker({
    executable:state.selected.executable,
    workerPath:worker,
    env:runtimeEnv,
    payload:{operation,payload:{modelsRoot,...payload}},
    timeout:options.timeout||3600000,
    signal:options.signal
   });
   if(resourceManager&&result){
    if(Array.isArray(result.evictedCacheKeys)){
     for(const evictedKey of result.evictedCacheKeys){
      const evictedId=cacheKeyToReservation.get(evictedKey);
      if(evictedId){
       cacheKeyToReservation.delete(evictedKey);
       diffusersReservations.delete(evictedId);
       resourceManager.release(evictedId);
      }
     }
    }
    if(reservationId&&persistentOps.has(operation)){
     if(result.cacheKey)cacheKeyToReservation.set(result.cacheKey,reservationId);
     const measured=extractDiffusersMeasurement(result.memory,result.device);
     resourceManager.reconcile(reservationId,{...measured,device:result.device});
    }
    if(operation==='unload'){
     if(Array.isArray(result.unloadedCacheKeys)){
      for(const removedKey of result.unloadedCacheKeys){
       const removedId=cacheKeyToReservation.get(removedKey);
       if(removedId){
        cacheKeyToReservation.delete(removedKey);
        diffusersReservations.delete(removedId);
        resourceManager.release(removedId);
       }
      }
     }
     if(!payload.cacheKey&&!payload.modelPath){
      cacheKeyToReservation.clear();
      diffusersReservations.clear();
      resourceManager.releaseRuntime('diffusers');
     }
    }
   }
   return result;
  }catch(error){
   if(resourceManager&&reservationId&&!reusedReservation){
    diffusersReservations.delete(reservationId);
    resourceManager.release(reservationId);
   }
   throw error;
  }finally{
   if(resourceManager&&reservationId&&transientOps.has(operation)){
    resourceManager.release(reservationId);
   }
  }
 }
 async function unload(payload={},options={}){
  return invoke('unload',payload,options);
 }
 return {detect,provision,invoke,unload,provisionProfile,repairProfile,getProfile,runProfile,refreshProfile,listProfiles,syncUvProfile,provisionModelProfile,validateModelProfile,listPythonModelProfiles,close:closePersistentPythonWorkers,modelsRoot,environmentPath:envPath,profilesRoot,cacheRoot};
}

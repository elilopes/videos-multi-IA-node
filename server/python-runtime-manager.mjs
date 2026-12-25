import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs/promises';
import { invokePersistentPythonWorker, closePersistentPythonWorkers } from './python-worker-client.mjs';

const run=(command,args,timeout=20000,input='',signal,env={})=>new Promise((resolve,reject)=>{
 const child=spawn(command,args,{windowsHide:true,stdio:['pipe','pipe','pipe'],env:{...process.env,...env}});
 let stdout='',stderr='',settled=false;
 const timer=setTimeout(()=>{if(settled)return;settled=true;signal?.removeEventListener('abort',abort);child.kill('SIGKILL');reject(Object.assign(new Error('Tempo limite do processo Python/pip.'),{status:504}));},timeout);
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
"result={'python':sys.version.split()[0],'executable':sys.executable,'platform':platform.platform(),'modules':mods,'versions':versions,'torch':None,'devices':[]}",
"if mods['torch']:",
" import torch",
" result['torch']=torch.__version__",
" result['cuda']={'available':torch.cuda.is_available(),'version':torch.version.cuda}",
" if torch.cuda.is_available():",
"  result['devices']=[{'name':torch.cuda.get_device_name(i),'memoryTotalMB':round(torch.cuda.get_device_properties(i).total_memory/1048576)} for i in range(torch.cuda.device_count())]",
" if hasattr(torch.backends,'mps'): result['mps']={'available':bool(torch.backends.mps.is_available())}",
"print(json.dumps(result))"
].join('\n');

const versionTuple=value=>(String(value||'').match(/\d+/g)||[]).slice(0,3).map(Number);
const versionAtLeast=(value,minimum)=>{
 const a=versionTuple(value),b=versionTuple(minimum);
 if(!a.length)return false;
 for(let i=0;i<Math.max(a.length,b.length);i++){const x=a[i]||0,y=b[i]||0;if(x!==y)return x>y;}
 return true;
};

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

export function createPythonRuntimeManager({projectRoot=process.cwd(),modelsRoot=path.join(projectRoot,'data','models')}={}){
 const cacheRoot=path.resolve(process.env.MULTIAI_MODEL_CACHE_PATH||path.join(projectRoot,'data','cache','diffusers'));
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
    results.push({...data,available:true,compatible:missing.length===0&&incompatible.length===0,missing,incompatible,managedEnvironment:path.resolve(data.executable)===path.resolve(envPython)});
   }catch(error){results.push({executable,available:false,compatible:false,error:String(error.message||error)});}
  }
  const preference=String(process.env.MULTIAI_PYTHON_PREFERENCE||'auto');
  const compatible=results.filter(item=>item.compatible);
  const preferred=selectPythonCandidate(results,preference);
  cached={
   platform:process.platform,arch:process.arch,host:'backend-node',modelsRoot,
   pythonEnvironment:envPath,cacheRoot,cacheDirectories:runtimeEnv,
   pythonCandidates:results,selected:preferred,compatible:Boolean(preferred?.compatible),features:{peft:Boolean(preferred?.modules?.peft),bitsandbytes:Boolean(preferred?.modules?.bitsandbytes)},
   localExecutionSupported:!['android','ios'].includes(process.platform)&&!['ia32','arm'].includes(process.arch),
   remoteProvidersAvailable:true,provisioning:'not-required',
   automaticInstall:process.env.MULTIAI_AUTO_PROVISION_PYTHON!=='false',
   notes:'Detecta e valida versões de Python/PyTorch/Diffusers antes de reutilizar o ambiente; pesos, Hub e wheels usam o cache compartilhado do MultiAI.'
  };
  return structuredClone(cached);
 }

 async function provision(options={}){
  const signal=options.signal;
  if(provisionPromise)return waitForProvision(provisionPromise,options.signal);
  provisionPromise=(async()=>{
   const current=await detect({refresh:true});
   if(current.compatible&&(process.env.MULTIAI_PYTHON_PREFERENCE!=='isolated'||current.selected?.managedEnvironment))return {...current,provisioning:current.selected?.managedEnvironment?'reused-isolated':'reused-existing'};
   if(['android','ios'].includes(process.platform)||process.arch==='ia32'||process.arch==='arm')
    throw Object.assign(new Error('Provisionamento Diffusers indisponível nesta arquitetura/plataforma. Use um backend local compatível ou provedores online.'),{status:501,code:'DIFFUSERS_PLATFORM_UNSUPPORTED',details:current});
   if(process.env.MULTIAI_AUTO_PROVISION_PYTHON==='false')
    throw Object.assign(new Error('Nenhum ambiente compatível encontrado e o provisionamento automático está desativado por configuração.'),{status:503,code:'DIFFUSERS_RUNTIME_UNAVAILABLE',details:current});
   const baseCandidate=current.pythonCandidates.find(item=>item.available&&isSupportedPythonVersion(item.python));
   let base=baseCandidate?.executable;
   if(!base){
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
   await fs.mkdir(path.dirname(envPath),{recursive:true});
   await Promise.all(Object.values(runtimeEnv).map(directory=>fs.mkdir(directory,{recursive:true})));
   await run(base,['-m','venv',envPath],600000,'',signal,runtimeEnv);
   await run(envPython,['-m','pip','install','--cache-dir',runtimeEnv.PIP_CACHE_DIR,'--disable-pip-version-check','--upgrade','pip'],1200000,'',signal,runtimeEnv);
   const plan=buildPythonInstallPlan({cacheDir:runtimeEnv.PIP_CACHE_DIR,torchIndexUrl:process.env.MULTIAI_TORCH_INDEX_URL||'',platform:process.platform,installBitsAndBytes:process.env.MULTIAI_INSTALL_BITSANDBYTES==='true',torchPackage:process.env.MULTIAI_TORCH_PACKAGE||'torch',torchvisionPackage:process.env.MULTIAI_TORCHVISION_PACKAGE||'torchvision'});
   await run(envPython,plan.torchArgs,7200000,'',signal,runtimeEnv);
   await run(envPython,plan.runtimeArgs,7200000,'',signal,runtimeEnv);
   cached=null;
   const installed=await detect({refresh:true});
   if(!installed.compatible)throw Object.assign(new Error('O ambiente isolado foi criado, mas a validação final de PyTorch/Diffusers falhou.'),{status:503,code:'DIFFUSERS_PROVISIONING_VALIDATION_FAILED',details:installed});
   return {...installed,provisioning:'installed-isolated'};
  })().finally(()=>{provisionPromise=null;});
  return waitForProvision(provisionPromise,options.signal);
 }

 async function invoke(operation,payload={},options={}){
  let state=await detect();
  if(!state.selected?.compatible)state=await provision({signal:options.signal});
  if(!state.selected?.compatible)throw Object.assign(new Error('Nenhum ambiente Python compatível com PyTorch e Diffusers está disponível.'),{code:'DIFFUSERS_RUNTIME_UNAVAILABLE',status:503,details:state});
  const worker=path.join(projectRoot,'server','python','diffusers_worker.py');
  return invokePersistentPythonWorker({
   executable:state.selected.executable,
   workerPath:worker,
   env:runtimeEnv,
   payload:{operation,payload:{modelsRoot,...payload}},
   timeout:options.timeout||3600000,
   signal:options.signal
  });
 }
 return {detect,provision,invoke,close:closePersistentPythonWorkers,modelsRoot,environmentPath:envPath,cacheRoot};
}

import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { resolvePythonModelProfile } from './python-model-profiles.mjs';

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const DATA=path.resolve(process.env.MULTIAI_LOCAL_AI_PATH||path.join(ROOT,'data','local-ai'));
const MODELS=path.resolve(process.env.MULTIAI_MODELS_PATH||path.join(ROOT,'data','models'));
const SAFE_ID=/^[a-z0-9][a-z0-9-]{0,63}$/;
const registry={
 wan21:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeSource:{repo:'https://github.com/Wan-Video/Wan2.1',branch:'main'}},
 'wan21-14b':{runtime:['native'],native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeSource:{repo:'https://github.com/Wan-Video/Wan2.1',branch:'main'}},
 wan22:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeSource:{repo:'https://github.com/Wan-Video/Wan2.2',branch:'main'}},
 'wan22-14b':{runtime:['native'],native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeSource:{repo:'https://github.com/Wan-Video/Wan2.2',branch:'main'}},
 ltx096:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeSource:{repo:'https://github.com/Lightricks/LTX-Video',branch:'main'}},
 ltx098:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeSource:{repo:'https://github.com/Lightricks/LTX-Video',branch:'main'}},
 ltx2:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeTorch:['torch==2.7.1','torchvision==0.22.1','torchaudio==2.7.1'],nativeSource:{repo:'https://github.com/Lightricks/LTX-2',branch:'main'}},
 hunyuan13:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeLinuxOnly:true,nativeTorch:['torch==2.7.1','torchvision==0.22.1','torchaudio==2.7.1'],nativeSource:{repo:'https://github.com/Tencent-Hunyuan/HunyuanVideo',branch:'main'}},
 hunyuan15:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeLinuxOnly:true,nativeTorch:['torch==2.6.0','torchvision==0.21.0','torchaudio==2.6.0'],nativeSource:{repo:'https://github.com/Tencent-Hunyuan/HunyuanVideo-1.5',branch:'main'}},
 mochi:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeSource:{repo:'https://github.com/genmoai/mochi',branch:'main'}},
 cog2:{runtime:['diffusers'],native:false},
 cog5:{runtime:['diffusers'],native:false},
 cog15:{runtime:['diffusers'],native:false},
 skyv1:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeSource:{repo:'https://github.com/SkyworkAI/SkyReels-V1',branch:'main'}},
 'minimax-h3':{runtime:['native'],native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeSource:{repo:'https://github.com/MiniMax-AI/MiniMax-H3',branch:'main'}},
 pyramid:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeTorch:['torch==2.1.2','torchvision==0.16.2'],nativePythonVersion:'3.8.10',nativeSource:{repo:'https://github.com/jy0205/Pyramid-Flow',branch:'main'}},
 'pyramid-mini':{runtime:['native'],native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeTorch:['torch==2.1.2','torchvision==0.16.2'],nativePythonVersion:'3.8.10',nativeSource:{repo:'https://github.com/jy0205/Pyramid-Flow',branch:'main'}},
 opensora:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeLinuxOnly:true,nativeTorch:['torch==2.4.0','torchvision==0.19.0'],nativeSource:{repo:'https://github.com/hpcaitech/Open-Sora',branch:'main'}},
 skyv2:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeSource:{repo:'https://github.com/SkyworkAI/SkyReels-V2',branch:'main'}},
 skyv3:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeTorch:['torch==2.8.0','torchvision==0.23.0'],nativeSource:{repo:'https://github.com/SkyworkAI/SkyReels-V3',branch:'main'}},
 ltx23:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeLinuxOnly:true,nativePythonVersion:'3.12',nativeCudaMin:'12.8',nativeTorchMin:'2.7.0',nativeImageToVideo:true,nativeSource:{repo:'https://github.com/Lightricks/LTX-2',branch:'main'}},

 onlyflow:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeLinuxOnly:true,nativeImageToVideo:true,nativePythonVersion:'3.12',nativeTorch:['torch==2.5.1','torchvision==0.20.1','torchaudio==2.5.1'],nativeSource:{repo:'https://github.com/obvious-research/OnlyFlow',branch:'main'}},
 skya1:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeLinuxOnly:true,nativePythonVersion:'3.10',nativeTorch:['torch==2.2.2','torchvision==0.17.2','torchaudio==2.2.2'],nativeSource:{repo:'https://github.com/SkyworkAI/SkyReels-A1',branch:'main'}},
 skya:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeTorch:['torch==2.4.0','torchvision==0.19.0'],nativeSource:{repo:'https://github.com/SkyworkAI/SkyReels-A2',branch:'main'}},

 svd:{runtime:['diffusers'],native:false},

};
const requirements={
 native:['torch==2.5.1','torchvision==0.20.1','safetensors==0.4.5','imageio==2.36.0','imageio-ffmpeg==0.5.1']
};
const run=(command,args,options={})=>new Promise((resolve,reject)=>{
 const child=spawn(command,args,{cwd:ROOT,windowsHide:true,stdio:['ignore','pipe','pipe'],...options});
 let stdout='',stderr='';child.stdout.on('data',d=>stdout+=d);child.stderr.on('data',d=>stderr+=d);
 child.on('error',reject);child.on('close',code=>code===0?resolve({stdout,stderr}):reject(Object.assign(new Error((stderr||stdout||'Processo terminou com código '+code).slice(-5000)),{code,stdout,stderr})));
});
const legacyPythonPath=modelId=>path.join(DATA,'venvs','native-'+modelId,process.platform==='win32'?'Scripts/python.exe':'bin/python');
async function ensureDirs(){await fs.mkdir(path.join(DATA,'venvs'),{recursive:true,mode:0o700});await fs.mkdir(MODELS,{recursive:true,mode:0o700});}
async function modelPath(id){return path.join(MODELS,id);}
const hashFile=file=>new Promise((resolve,reject)=>{const hash=createHash('sha256');const stream=createReadStream(file);stream.on('data',chunk=>hash.update(chunk));stream.on('error',reject);stream.on('end',()=>resolve(hash.digest('hex')));});
async function verifyWeights(id){
 const dir=await modelPath(id);let entries=[];try{entries=await fs.readdir(dir,{withFileTypes:true});}catch{}
 const files=[];const walk=async(base,depth=0)=>{if(depth>5||files.length>10000)return;let list=[];try{list=await fs.readdir(base,{withFileTypes:true});}catch{return;}for(const item of list){const full=path.join(base,item.name);if(item.isDirectory())await walk(full,depth+1);else if(item.isFile())files.push(full);}};
 await walk(dir);const weightFiles=files.filter(f=>/\.(safetensors|bin|pt|pth|ckpt|gguf)$/i.test(f));
 const partialFiles=files.filter(f=>f.endsWith('.partial')||f.endsWith('.partial.meta.json')).map(f=>path.relative(dir,f).split(path.sep).join('/'));
 let manifest=null;try{manifest=JSON.parse(await fs.readFile(path.join(dir,'multiai-model.json'),'utf8'));}catch{}
 const checksumResults=[];
 if(Array.isArray(manifest?.files))for(const item of manifest.files.slice(0,5000)){
  if(typeof item.path!=='string'||typeof item.sha256!=='string')continue;
  const target=path.resolve(dir,item.path);if(!target.startsWith(dir+path.sep))continue;
  try{
   const stat=await fs.stat(target);
   const hash=await hashFile(target);
   const hashOk=hash.toLowerCase()===item.sha256.toLowerCase();
   const sizeOk=item.size===undefined||item.size===null||Number(stat.size)===Number(item.size);
   const sourceOk=!item.sourceSha256||hash.toLowerCase()===String(item.sourceSha256).toLowerCase();
   checksumResults.push({path:item.path,valid:hashOk&&sizeOk&&sourceOk,sizeBytes:stat.size,expectedSizeBytes:item.size??null,sha256:hash,sizeMismatch:!sizeOk,sourceSha256Mismatch:!sourceOk});
  }catch{checksumResults.push({path:item.path,valid:false,missing:true});}
 }
 return {path:dir,directoryExists:entries.length>0,fileCount:files.length,weightCount:weightFiles.length,weightsPresent:weightFiles.length>0,partialFiles,hasIncompleteDownloads:partialFiles.length>0,configPresent:files.some(f=>path.basename(f)==='model_index.json'||path.basename(f)==='config.json')||((id==='skya1'&&files.some(f=>path.basename(f)==='model_index.json')&&files.some(f=>f.includes(path.join('extra_models','FLAME')))&&files.some(f=>f.includes(path.join('extra_models','mediapipe')))&&files.some(f=>f.includes(path.join('extra_models','smirk','SMIRK_em1.pt'))))||(id==='onlyflow'&&files.some(f=>f.includes(path.join('stable-diffusion-v1-5','model_index.json')))&&files.some(f=>f.includes(path.join('ip-adapter','models','ip-adapter_sd15.bin')))&&files.some(f=>f.includes(path.join('ip-adapter','models','image_encoder','model.safetensors')))&&files.some(f=>f.includes(path.join('animatediff-motion-adapter-v1-5-3','config.json')))&&files.some(f=>path.basename(f)==='weights_fp16.ckpt'))||(id==='ltx2'&&['diffusion_models/ltx-2.5-22b-distilled-transformer-bf16.safetensors','text_encoders/gemma4-12b-with-proj-ltx-2.5-bf16.safetensors','vae/ltx-2.5-video-vae-bf16.safetensors','vae/ltx-2.5-audio-vae-bf16.safetensors','latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors'].every(rel=>files.some(f=>f.includes(rel.split('/').join(path.sep)))))||(id==='ltx23'&&files.some(f=>path.basename(f)==='ltx-2.3-22b-distilled-1.1.safetensors')&&files.some(f=>path.basename(f)==='ltx-2.3-spatial-upscaler-x2-1.1.safetensors')&&files.some(f=>f.includes('gemma-3-12b')))||(id==='minimax-h3'&&(files.some(f=>path.basename(f)==='modular_model_index.json')||files.some(f=>path.basename(f)==='model_index.json'))&&files.some(f=>f.includes('transformer')))||(['pyramid','pyramid-mini'].includes(id)&&weightFiles.length>0)||(id==='opensora'&&files.some(f=>path.basename(f)==='Open_Sora_v2.safetensors')&&files.some(f=>path.basename(f)==='hunyuan_vae.safetensors')&&files.some(f=>path.basename(f)==='flux1-dev.safetensors')&&files.some(f=>path.basename(f)==='flux1-dev-ae.safetensors')&&files.some(f=>f.includes(path.join('google','t5-v1_1-xxl')))&&files.some(f=>f.includes(path.join('openai','clip-vit-large-patch14'))))||(id==='mochi'&&files.some(f=>path.basename(f)==='dit.safetensors')&&files.some(f=>path.basename(f)==='decoder.safetensors'))||(id==='ltx096'&&files.some(f=>path.basename(f)==='ltxv-2b-0.9.6-distilled-04-25.safetensors'))||(id==='ltx098'&&files.some(f=>path.basename(f)==='ltxv-13b-0.9.8-distilled.safetensors'||path.basename(f)==='ltxv-2b-0.9.8-distilled.safetensors')&&files.some(f=>path.basename(f)==='ltxv-spatial-upscaler-0.9.8.safetensors'))),manifestPresent:Boolean(manifest),manifestValid:Boolean(manifest&&typeof manifest.revision==='string'&&manifest.revision.trim()&&Array.isArray(manifest.files)&&manifest.files.length>0),revision:manifest?.revision||null,variant:manifest?.variant||'default',checksumResults,checksumsValid:checksumResults.length>0&&checksumResults.every(x=>x.valid),sample:weightFiles.slice(0,10).map(f=>path.relative(dir,f))};
}
async function inspect(runtime,modelId,pythonRuntimeManager){
 const script=path.join(ROOT,'server','local_runtime_worker.py');if(runtime!=='native'||!pythonRuntimeManager)return {installed:false,runtime,pythonPath:legacyPythonPath(modelId)};
 const profileId='native-'+modelId;const legacyPath=legacyPythonPath(modelId);const profile=await pythonRuntimeManager.getProfile(profileId,{legacyPythonPath:legacyPath});if(!profile)return {installed:false,runtime,pythonPath:legacyPath,profileId};
 const {stdout}=await pythonRuntimeManager.runProfile(profileId,[script,'inspect'],{legacyPythonPath:legacyPath,timeout:60000});return {installed:true,runtime,pythonPath:profile.pythonPath,profileId,...JSON.parse(stdout)};
}
export function createLocalVideoRuntime({onGenerate,pythonRuntimeManager=null,resourceManager=null}={}){
 const publishGenerated=async(result,input,outputPath)=>typeof onGenerate==='function'&&input.projectId&&!input.validationTest?await onGenerate(result,input,outputPath):result;
 const install=async(runtime,modelId,{onProgress=()=>{}}={})=>{
  const report=(phase,label,details={})=>{
   if(phase&&typeof phase==='object'){onProgress({phase:String(phase.phase||'running'),label:String(phase.label||phase.phase||''),details:phase.details||{},updatedAt:phase.updatedAt||new Date().toISOString()});return;}
   onProgress({phase,label,details,updatedAt:new Date().toISOString()});
  };
  report('inspect','Verificando configuração do runtime');
  if(runtime==='diffusers'){if(!pythonRuntimeManager)throw Object.assign(new Error('O gerenciador central Python/PyTorch/Diffusers não foi configurado.'),{status:503,code:'DIFFUSERS_RUNTIME_MANAGER_REQUIRED'});return pythonRuntimeManager.provision({onProgress:report});}
  if(runtime!=='native')throw Object.assign(new Error('Somente adaptadores locais nativos possuem ambiente Python específico; Diffusers usa o gerenciador central.'),{status:400});
  if(runtime==='native'&&(!modelId||!registry[modelId]?.native||!registry[modelId]?.nativeSource))throw Object.assign(new Error('Este modelo ainda não possui adaptador nativo oficial integrado.'),{status:409});
  if(!pythonRuntimeManager)throw Object.assign(new Error('O gerenciador unificado de runtimes Python é obrigatório para adaptadores nativos.'),{status:503,code:'PYTHON_RUNTIME_MANAGER_REQUIRED'});
  report('preflight','Conferindo requisitos específicos do modelo',{modelId,platform:process.platform,architecture:process.arch});
  report('directories','Preparando diretórios locais');
  await ensureDirs();
  report('python-detect','Detectando Python e perfil compatível');
  const profileId='native-'+modelId;const legacyPath=legacyPythonPath(modelId);const existingProfile=await pythonRuntimeManager.getProfile(profileId,{legacyPythonPath:legacyPath});
  const pythonVersion=registry[modelId].nativePythonVersion||(existingProfile?.pythonVersion?.match(/^3\.(10|11|12)(?:\.|$)/)?.[0]||'3.12');
  if(registry[modelId].nativeLinuxOnly&&process.platform!=='linux')throw Object.assign(new Error('O pipeline oficial deste modelo requer Linux. Em Windows, execute o backend local em WSL2/Linux e conecte a interface a esse backend.'),{status:400});
  if(modelId==='mochi'&&pythonVersion.startsWith('3.10.'))throw Object.assign(new Error('Mochi oficial exige Python 3.11 ou superior.'),{status:400});
  if(modelId==='skyv3'&&!pythonVersion.startsWith('3.12'))throw Object.assign(new Error('SkyReels-V3 oficial exige Python 3.12.'),{status:400});
  const baseRequirements=['mochi','ltx2','ltx23','minimax-h3'].includes(modelId)?[]:(registry[modelId].nativeTorch||requirements.native);
  const dependencyProfile=resolvePythonModelProfile(modelId);
  const torchPackages=baseRequirements.filter(item=>/^(torch|torchvision|torchaudio)(?:[<=>!~]|$)/i.test(item));const sharedPackages=baseRequirements.filter(item=>!torchPackages.includes(item));
  const customDiffusersProfiles=new Set(['onlyflow','skyv1','skya','ltx096','ltx098','ltx2','ltx23','mochi']);
  for(const packageSpec of dependencyProfile.packages){const name=(packageSpec.match(/^[a-zA-Z0-9_.-]+/)||[''])[0].toLowerCase();if(name==='diffusers'&&customDiffusersProfiles.has(modelId))continue;if(!sharedPackages.some(existing=>(existing.match(/^[a-zA-Z0-9_.-]+/)||[''])[0].toLowerCase()===name))sharedPackages.push(packageSpec);}
  report('python-environment','Criando ou reutilizando ambiente Python',{pythonVersion,profileId,existingProfile:Boolean(existingProfile)});
  report('python-profile','Configurando perfil isolado de dependências do modelo',{profileId,pythonVersion});
  const profile=await pythonRuntimeManager.provisionProfile({onProgress:report,profileId,pythonVersion,basePython:['pyramid','pyramid-mini'].includes(modelId)?(process.env.MULTIAI_PYTHON_PYRAMID||process.env.MULTIAI_PYTHON||'python3'):undefined,legacyPythonPath:legacyPath,torchPackages,packages:sharedPackages,torchIndexUrl:process.env.MULTIAI_TORCH_INDEX_URL||''});
  const py=profile.pythonPath;const runPython=(args,options={})=>pythonRuntimeManager.runProfile(profileId,args,{...options,legacyPythonPath:legacyPath});
  let adapterRequirements=null;let sourceCommit=null;let sourceDir=null;
  if(runtime==='native'){
    const sourceSpec=registry[modelId].nativeSource;
    report('adapter-source','Obtendo código oficial do adaptador',{repository:sourceSpec.repo,branch:sourceSpec.branch});
    sourceDir=path.join(DATA,'sources',modelId);
    await fs.mkdir(path.dirname(sourceDir),{recursive:true,mode:0o700});
    try{await fs.access(path.join(sourceDir,'.git'));}
    catch{await run('git',['clone','--depth','1','--branch',sourceSpec.branch,sourceSpec.repo,sourceDir],{timeout:0});}
    report('adapter-source-verify','Verificando revisão do código oficial');
    const commit=await run('git',['-C',sourceDir,'rev-parse','HEAD']);sourceCommit=commit.stdout.trim();
    const upstreamRequirements=path.join(sourceDir,'requirements.txt');
    try{
      if(['mochi','ltx2'].includes(modelId))throw Object.assign(new Error('Use official uv.lock'),{code:'OFFICIAL_UV_LOCK'});
      const raw=await fs.readFile(upstreamRequirements,'utf8');
      const lines=raw.split(/\r?\n/).map(x=>x.trim()).filter(x=>x&&!x.startsWith('#'));
      const filtered=lines.filter(x=>!/^(-e\s+)?(git\+|torch(?:vision|audio)?(?:[<=>!~].*)?|flash[-_]attn(?:[<=>!~].*)?|gradio(?:[<=>!~].*)?|dashscope(?:[<=>!~].*)?)$/i.test(x)&&!/^--(index-url|extra-index-url)/i.test(x));
      if(filtered.length){
        report('adapter-dependencies','Instalando dependências declaradas pelo adaptador',{count:filtered.length});
        const reqFile=path.join(sourceDir,'.multiai-requirements.txt');
        await fs.writeFile(reqFile,filtered.join('\n')+'\n',{mode:0o600});
        try{await runPython(['-m','pip','install','-r',reqFile],{timeout:0});adapterRequirements=reqFile;}
        finally{await fs.unlink(reqFile).catch(()=>{});}
      }
    }catch(error){if(error.code!=='ENOENT'&&error.code!=='OFFICIAL_UV_LOCK')throw error;}
    if(modelId==='skyv1'){
      report('adapter-dependencies','Instalando versão compatível do Diffusers');
      await runPython(['-m','pip','install','git+https://github.com/huggingface/diffusers.git@464374fb87610c53b2cf81e08d3df628fada3ce4'],{timeout:0});
      adapterRequirements='official SkyReels-V1 Diffusers commit';
    }
    if(modelId==='onlyflow'){
      report('adapter-dependencies','Instalando dependências específicas do OnlyFlow');
      await runPython(['-m','pip','install','git+https://github.com/obvious-research/diffusers.git@d1b988b08f51110670a0a187f998470d913fb85a'],{timeout:0});
      await runPython(['-m','pip','install','transformers','einops','safetensors','webdataset','peft','hydra-core','termcolor','imageio[ffmpeg]','av','numpy>=2.0.0','accelerate','pytorch-ignite','torchmetrics'],{timeout:0});
      await runPython(['-c','from torchvision.models.optical_flow import raft_large, Raft_Large_Weights; raft_large(weights=Raft_Large_Weights.DEFAULT)'],{timeout:0});
      adapterRequirements='official OnlyFlow custom Diffusers, inference dependencies and cached RAFT weights';
    }
    if(modelId==='skya'){
      report('adapter-dependencies','Instalando versão compatível do Diffusers');
      await runPython(['-m','pip','install','git+https://github.com/huggingface/diffusers.git@3c093786ccc9ec4edcd57e59abbb112b3ca8cd2f'],{timeout:0});
      adapterRequirements='pinned official Diffusers commit required by SkyReels-A2';
    }
    if(modelId==='minimax-h3'){
      report('adapter-dependencies','Instalando dependências oficiais do MiniMax');
      await runPython(['-m','pip','install','-r',path.join(sourceDir,'requirements.txt')],{timeout:0});
      adapterRequirements='official MiniMax H3 requirements.txt';
    }
    if(['ltx096','ltx098'].includes(modelId)){
      report('adapter-dependencies','Instalando pacote de inferência LTX');
      await runPython(['-m','pip','install','-e','.[inference]'],{cwd:sourceDir,timeout:0});
      adapterRequirements='official LTX-Video inference extra';
    }
    if(['mochi','ltx2','ltx23'].includes(modelId)){
      report('adapter-dependencies','Sincronizando dependências oficiais com uv');
      await pythonRuntimeManager.syncUvProfile(profileId,sourceDir,{legacyPythonPath:legacyPath});
      adapterRequirements='official uv sync --locked --active';
    }
    report('adapter-config','Registrando código e versão do adaptador',{repository:sourceSpec.repo,commit:sourceCommit});
    await fs.writeFile(path.join(sourceDir,'multiai-source-lock.json'),JSON.stringify({repository:sourceSpec.repo,branch:sourceSpec.branch,commit:sourceCommit,installedAt:new Date().toISOString()},null,2),{mode:0o600});

  }
  report('adapter-validation','Validando imports, versões e integridade de dependências do adaptador',{modelId,family:dependencyProfile.family,runtime});
  const dependencyValidation=await pythonRuntimeManager.validateModelProfile(modelId,{profileId,signal:undefined});
  if(!dependencyValidation.ok)throw Object.assign(new Error('Dependências Python do adaptador '+modelId+' não passaram na validação.'),{status:503,code:'NATIVE_ADAPTER_DEPENDENCIES_INVALID',details:dependencyValidation});
  report('runtime-diagnostics','Verificando PyTorch, Diffusers, aceleradores e módulos');
  const result=await inspect(runtime,modelId,pythonRuntimeManager);
  report('runtime-lock','Coletando versões e registrando manifesto do ambiente');
  const frozen=await runPython(['-m','pip','freeze']);
  const lock={runtime,modelId:modelId||null,python:result.python||null,requirements:baseRequirements,adapterRequirements,sourceRepository:runtime==='native'?registry[modelId].nativeSource.repo:null,sourceCommit,installedPackages:frozen.stdout.split(/\r?\n/).filter(Boolean),installedAt:new Date().toISOString()};
  report('profile-refresh','Atualizando diagnóstico do perfil Python');
  await pythonRuntimeManager.refreshProfile(profileId,{legacyPythonPath:legacyPath});await fs.mkdir(profile.envPath,{recursive:true});await fs.writeFile(path.join(profile.envPath,'multiai-runtime-lock.json'),JSON.stringify(lock,null,2),{mode:0o600});
  report('completed','Runtime preparado e diagnóstico concluído',{python:result.python,torch:result.torch,diffusers:result.diffusers});
  return {runtime,installed:true,modelId,sourceCommit,sourceDir,lock,diagnostics:result,dependencyValidation};
 };
 const validate=async({modelId,runtime})=>{
  if(runtime==='diffusers'){
   if(!SAFE_ID.test(modelId)||!registry[modelId]||!registry[modelId].runtime.includes('diffusers'))throw Object.assign(new Error('Modelo Diffusers desconhecido ou sem adaptador declarado.'),{status:400});
   const weights=await verifyWeights(modelId);
   if(!pythonRuntimeManager)return {modelId,runtime,ready:false,available:false,weights,installationCheck:{ok:false,reason:'O gerenciador central Python/PyTorch/Diffusers não foi configurado.'},notes:'A validação Diffusers é realizada pelo gerenciador central.'};
   const environment=await pythonRuntimeManager.detect();
   let diagnostics=null;let installationCheck={ok:false,reason:'Ambiente compartilhado Python/PyTorch/Diffusers indisponível.'};
   if(environment.compatible){
    try{
     diagnostics=await pythonRuntimeManager.invoke('diagnostics',{modelId,modelPath:weights.path,width:720,height:480,frames:49});
     const adapter=diagnostics?.capabilities?.model;
     installationCheck={ok:Boolean(adapter?.versionCompatible),reason:!adapter?'O gerenciador central não reconhece um adaptador para este modelo.':!adapter.versionCompatible?'A versão instalada do Diffusers não atende ao contrato do adaptador.':'Ambiente, adaptador e versão Diffusers validados.',adapter:adapter||null};
    }catch(error){installationCheck={ok:false,reason:String(error.message||error).slice(0,1000)};}
   }
   const weightsReady=Boolean(weights.weightsPresent&&weights.configPresent&&weights.manifestValid&&weights.checksumsValid);
   const ready=Boolean(environment.compatible&&installationCheck.ok&&weightsReady);
   const notes=!environment.compatible?'Ambiente compartilhado Python/PyTorch/Diffusers indisponível.':!weights.weightsPresent?'Pesos locais ausentes.':!weights.configPresent?'Configuração do pipeline (model_index.json ou config.json) ausente.':!weights.manifestValid?'Registre uma revisão imutável dos pesos antes de gerar.':!weights.checksumsValid?'Um ou mais hashes SHA-256 dos pesos não conferem.':!installationCheck.ok?installationCheck.reason:'Ambiente, adaptador e pesos validados.';
   return {modelId,runtime,ready,available:ready,pythonRuntime:environment,weights,diagnostics,installationCheck,notes};
  }
  if(!SAFE_ID.test(modelId)||!registry[modelId])throw Object.assign(new Error('Modelo offline desconhecido.'),{status:400});
  if(!registry[modelId].runtime.includes(runtime))throw Object.assign(new Error('Runtime não declarado para este modelo.'),{status:400});
  const [environment,weights]=await Promise.all([inspect(runtime,runtime==='native'?modelId:undefined,pythonRuntimeManager),verifyWeights(modelId)]);
  const nativeDir=path.join(ROOT,'server','local-pipelines',modelId);
  const nativeSourceDir=path.join(DATA,'sources',modelId);
  const nativeAdapter=runtime==='native'?Boolean(registry[modelId].native&&await fs.access(path.join(nativeDir,'pipeline.py')).then(()=>true).catch(()=>false)):undefined;
  const nativeSourceInstalled=runtime==='native'?await fs.access(path.join(nativeSourceDir,'multiai-source-lock.json')).then(()=>true).catch(()=>false):undefined;
  let installationCheck;
  if(runtime==='native'&&nativeAdapter&&nativeSourceInstalled&&environment.installed){
   try{
    const {stdout}=await pythonRuntimeManager.runProfile('native-'+modelId,[path.join(ROOT,'server','local_runtime_worker.py'),'preflight','--model-id',modelId,'--source-path',nativeSourceDir],{legacyPythonPath:legacyPythonPath(modelId),timeout:0});
    installationCheck=JSON.parse(stdout);
   }catch(error){installationCheck={ok:false,error:String(error.message||error).slice(-6000)};}
  }

  const available=environment.installed&&environment.pythonSupported&&environment.torch?.available&&environment.dependencyCheck?.ok!==false&&(environment.cuda?.available!==true||environment.cuda?.allocationTest===true);
  const platformCompatible=runtime!=='native'||!registry[modelId].nativeLinuxOnly||process.platform==='linux';
  const runtimePythonVersion=String(typeof environment.python==='string'?environment.python:environment.python?.version||'');
  const modelPythonCompatible=runtime!=='native'||!registry[modelId].nativePythonVersion||runtimePythonVersion===registry[modelId].nativePythonVersion||runtimePythonVersion.startsWith(registry[modelId].nativePythonVersion+'.');
  let driver={available:false,detail:'nvidia-smi indisponível'};
  try{const smi=execFileSync('nvidia-smi',[],{encoding:'utf8',timeout:3000,windowsHide:true,stdio:['ignore','pipe','ignore']});driver={available:true,version:smi.match(/Driver Version:\s*([0-9.]+)/i)?.[1],cudaVersion:smi.match(/CUDA Version:\s*([0-9.]+)/i)?.[1]};}catch{}
  const torchCuda=environment.cuda?.available===true;const allocationTest=environment.cuda?.allocationTest===true;const requiresCuda=runtime==='native'&&registry[modelId].nativeRequiresCuda===true;const cudaVersion=String(environment.cuda?.version||'');const cudaParts=cudaVersion.split('.').map(Number);const minCuda=String(registry[modelId]?.nativeCudaMin||'0.0').split('.').map(Number);const cudaVersionCompatible=!registry[modelId]?.nativeCudaMin||(cudaParts[0]>minCuda[0]||(cudaParts[0]===minCuda[0]&&cudaParts[1]>=minCuda[1]));const torchVersion=String(environment.torch?.version||'').split('+')[0].split('.').map(Number);const minTorch=String(registry[modelId]?.nativeTorchMin||'0.0').split('.').map(Number);const torchVersionCompatible=!registry[modelId]?.nativeTorchMin||(torchVersion[0]>minTorch[0]||(torchVersion[0]===minTorch[0]&&torchVersion[1]>=minTorch[1]));const cudaCompatible=requiresCuda?(torchCuda&&allocationTest&&cudaVersionCompatible&&torchVersionCompatible):(driver.available?(torchCuda&&allocationTest):true);const cudaValidation={torchCuda,allocationTest,requiresCuda,torchCudaVersion:environment.cuda?.version||null,minimumCudaVersion:registry[modelId]?.nativeCudaMin||null,torchVersion:environment.torch?.version||null,minimumTorchVersion:registry[modelId]?.nativeTorchMin||null,cudaVersionCompatible,torchVersionCompatible,driver,compatible:cudaCompatible,detail:requiresCuda&&!torchCuda?'Este pipeline oficial exige GPU NVIDIA com PyTorch CUDA; CPU/offload não substitui a GPU.':registry[modelId]?.nativeCudaMin&&!cudaVersionCompatible?'Este pipeline exige CUDA '+registry[modelId].nativeCudaMin+' ou superior.':registry[modelId]?.nativeTorchMin&&!torchVersionCompatible?'Este pipeline exige PyTorch '+registry[modelId].nativeTorchMin+' ou superior.':driver.available&&!torchCuda?'Driver NVIDIA encontrado, mas PyTorch não reconhece CUDA. Reinstale PyTorch com build CUDA compatível.':driver.available&&torchCuda&&!allocationTest?'CUDA detectada, mas a alocação/teste de kernel falhou.':torchCuda?'PyTorch executou operação CUDA de teste.':'Sem CUDA utilizável no ambiente.'};
  return {modelId,runtime,environment,weights,nativeAdapter,nativeSourceInstalled,installationCheck,cudaValidation,
   ready:Boolean(available&&weights.weightsPresent&&weights.configPresent&&nativeAdapter&&nativeSourceInstalled&&installationCheck?.ok&&weights.manifestValid&&weights.checksumsValid&&cudaValidation.compatible&&platformCompatible&&modelPythonCompatible),
   platformCompatible,modelPythonCompatible,
   notes:!weights.manifestValid?'Registre uma revisão imutável dos pesos e gere os hashes SHA-256.':!weights.configPresent?'Configuração do modelo (model_index.json ou config.json) não encontrada.':!weights.checksumsValid?'Um ou mais hashes SHA-256 dos pesos não conferem.':!platformCompatible?'Este adaptador oficial exige Linux. Use Linux/WSL2 para instalar o runtime.':!modelPythonCompatible?'Este adaptador exige Python '+registry[modelId].nativePythonVersion+'.':!cudaValidation.compatible?cudaValidation.detail:!nativeAdapter?'Pipeline oficial nativo ainda não foi integrado para este modelo.':!nativeSourceInstalled?'Código-fonte oficial ainda não instalado.':!installationCheck?.ok?'O CLI oficial não passou no preflight. Consulte installationCheck para ver os imports/dependências ausentes.':!weights.weightsPresent?'Pesos não encontrados em '+weights.path:undefined
  };
 };
 const pinModel=async({modelId,revision})=>{
  if(!SAFE_ID.test(modelId)||!registry[modelId])throw Object.assign(new Error('Modelo offline desconhecido.'),{status:400});
  if(typeof revision!=='string'||!revision.trim()||revision.length>256)throw Object.assign(new Error('Informe uma tag, versão ou commit imutável do modelo.'),{status:400});
  const dir=await modelPath(modelId);const files=[];
  const walk=async(base,depth=0)=>{if(depth>8||files.length>20000)return;for(const item of await fs.readdir(base,{withFileTypes:true})){if(item.name==='multiai-model.json'||item.name.endsWith('.partial'))continue;const full=path.join(base,item.name);if(item.isDirectory())await walk(full,depth+1);else if(item.isFile())files.push(full);}};
  try{await walk(dir);}catch{throw Object.assign(new Error('Diretório de pesos não encontrado: '+dir),{status:404});}
  if(!files.length)throw Object.assign(new Error('Nenhum arquivo encontrado no diretório do modelo '+dir),{status:409});
  let previous={};try{previous=JSON.parse(await fs.readFile(path.join(dir,'multiai-model.json'),'utf8'));}catch{}
  const previousFiles=new Map(Array.isArray(previous.files)?previous.files.map(item=>[item.path,item]):[]);
  const manifest={...previous,modelId,revision:revision.trim(),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),files:[]};
  for(const file of files){const rel=path.relative(dir,file).split(path.sep).join('/');const old=previousFiles.get(rel)||{};manifest.files.push({path:rel,size:(await fs.stat(file)).size,sha256:await hashFile(file),...(old.sourceSha256?{sourceSha256:old.sourceSha256}:{})});}
  const manifestPath=path.join(dir,'multiai-model.json');const temporary=manifestPath+'.tmp';
  await fs.writeFile(temporary,JSON.stringify(manifest,null,2),{mode:0o600});await fs.rename(temporary,manifestPath);
  return {modelId,revision:manifest.revision,files:manifest.files.length,manifestPath};
 };
 const generate=async input=>{
  const {modelId,runtime}=input;
  if(runtime==='diffusers')throw Object.assign(new Error('Geração Diffusers é executada exclusivamente pelo orquestrador de workflows nativos; envie o job para /api/video-orchestrator/jobs.'),{status:409,code:'USE_NATIVE_WORKFLOW_ORCHESTRATOR'});
  if(runtime!=='native')throw Object.assign(new Error('Runtime de geração local não suportado.'),{status:400});
  if(input.transitionMode)throw Object.assign(new Error('Transição com quadro inicial e final ainda não está implementada nos adaptadores offline.'),{status:400});
  const check=await validate({modelId,runtime});
  if(!check.ready)throw Object.assign(new Error(check.notes||'Ambiente local não está pronto. Instale o runtime e os pesos, depois valide novamente.'),{status:409});
  const checkpointVariantModels=['skyv1','skyv2','skyv3','wan21-14b','wan22-14b','ltx23','minimax-h3','pyramid','opensora'];
  if(checkpointVariantModels.includes(modelId)&&input.modelVariant&&input.modelVariant!=='default'&&check.weights?.variant!==input.modelVariant)throw Object.assign(new Error('A variante de pesos instalada ('+(check.weights?.variant||'default')+') não corresponde à tarefa selecionada ('+input.modelVariant+'). Baixe e valide novamente a variante correta.'),{status:409});
  const adapter=path.join(ROOT,'server','local-pipelines',modelId,'pipeline.py');
  const outputDir=path.join(DATA,'outputs');await fs.mkdir(outputDir,{recursive:true});
  const runStamp=Date.now();
  const payloadFile=path.join(outputDir,'native-input-'+modelId+'-'+runStamp+'.json');
  let output=path.join(outputDir,(input.validationTest?'validation-':'')+modelId+'-'+runStamp+'.mp4');
  const reservationId='native-video:'+modelId+':'+runStamp;
  const knownWeightBytes=Number(check.weights?.checksumResults?.reduce((sum,item)=>sum+Number(item.sizeBytes||0),0)||0);
  if(resourceManager){
   await resourceManager.reserve({
    id:reservationId,
    runtime:'native-video',
    modelId,
    device:registry[modelId]?.nativeRequiresCuda?'gpu':'cpu',
    estimatedBytes:knownWeightBytes>0?knownWeightBytes:null,
    estimationStatus:knownWeightBytes>0?'file-size':'unavailable',
    metadata:{variant:input.modelVariant||'default',mode:input.sourceImage?'image-to-video':'text-to-video'}
   });
  }
  await fs.writeFile(payloadFile,JSON.stringify({...input,modelPath:await modelPath(modelId),sourceCodePath:path.join(DATA,'sources',modelId),outputPath:output}),{mode:0o600});
  try{
   await pythonRuntimeManager.runProfile('native-'+modelId,[path.join(ROOT,'server','local_runtime_worker.py'),'native','--adapter',adapter,'--payload-file',payloadFile],{legacyPythonPath:legacyPythonPath(modelId),timeout:input.timeoutMs||0,signal:input.signal});
  }finally{
   await fs.unlink(payloadFile).catch(()=>{});
   resourceManager?.release(reservationId);
  }
  if(String(input.resolution||'').toLowerCase()==='240p'){
   const ratioParts=String(input.aspectRatio||'16:9').split(':').map(Number);
   const ratio=ratioParts.length===2&&ratioParts.every(value=>Number.isFinite(value)&&value>0)?ratioParts[0]/ratioParts[1]:16/9;
   const even=value=>Math.max(2,Math.round(value/2)*2);
   const targetWidth=ratio>=1?even(240*ratio):240;
   const targetHeight=ratio>=1?240:even(240/ratio);
   const lowResolutionPath=output.replace(/\\.mp4$/i,'-240p.mp4');
   await run(process.env.FFMPEG_PATH||'ffmpeg',['-hide_banner','-loglevel','error','-y','-i',output,'-map','0:v:0','-map','0:a?','-vf','scale='+targetWidth+':'+targetHeight+':force_original_aspect_ratio=decrease:flags=lanczos,pad='+targetWidth+':'+targetHeight+':(ow-iw)/2:(oh-ih)/2:color=black,setsar=1','-c:v','libx264','-preset','veryfast','-crf','28','-pix_fmt','yuv420p','-c:a','aac','-b:a','96k','-movflags','+faststart',lowResolutionPath]);
   const lowStat=await fs.stat(lowResolutionPath);
   if(lowStat.size<1024)throw Object.assign(new Error('A conversão 240p terminou sem produzir um vídeo válido.'),{status:422});
   await fs.unlink(output).catch(()=>{});
   output=lowResolutionPath;
  }
  await fs.access(output);
  return publishGenerated({id:'local-'+runStamp,status:'succeeded',resultUrl:'/api/local/videos/'+path.basename(output),resultStorageUri:output,providerId:'local',model:modelId},input,output);
 };
 const testGeneration=async({modelId,runtime,sourceImage,sourceVideo,sourceAudio,referenceImages,modelVariant,device,dtype,task})=>{
  if(!SAFE_ID.test(String(modelId||''))||!registry[modelId])throw Object.assign(new Error('Modelo offline desconhecido.'),{status:400});
  if(!registry[modelId].runtime.includes(runtime))throw Object.assign(new Error('Runtime não declarado para este modelo.'),{status:400});
  if(!['native','diffusers'].includes(runtime))throw Object.assign(new Error('Runtime de validação desconhecido ou aposentado.'),{status:400});
  if(modelId==='skyv3'&&runtime==='native'&&!sourceImage)throw Object.assign(new Error('SkyReels-V3 Reference-to-Video exige uma imagem de referência para o teste.'),{status:400});
  if(modelId==='skyv1'&&runtime==='native'&&modelVariant==='i2v'&&!sourceImage)throw Object.assign(new Error('SkyReels-V1 I2V exige uma imagem de referência para o teste.'),{status:400});
  if(modelId==='skya'&&runtime==='native'&&(!Array.isArray(referenceImages)||referenceImages.length!==3))throw Object.assign(new Error('SkyReels-A2 exige três imagens de referência para o teste: pessoa/elemento, objeto e cenário.'),{status:400});
  if(modelId==='skya1'&&runtime==='native'&&(!sourceImage||(modelVariant==='audio'?!sourceAudio:!sourceVideo)))throw Object.assign(new Error(modelVariant==='audio'?'SkyReels-A1 Audio exige imagem de retrato e áudio de condução.':'SkyReels-A1 Video exige imagem de retrato e vídeo de condução.'),{status:400});
  if(modelId==='onlyflow'&&runtime==='native'&&!sourceVideo)throw Object.assign(new Error('OnlyFlow exige um vídeo-fonte para calcular o fluxo óptico.'),{status:400});
  if(modelId==='minimax-h3'&&runtime==='native'&&modelVariant==='fl2va'&&!sourceImage)throw Object.assign(new Error('MiniMax H3 FL2VA exige imagem inicial ou quadro final.'),{status:400});
  if(modelId==='minimax-h3'&&runtime==='native'&&modelVariant==='t2va'&&sourceImage)throw Object.assign(new Error('MiniMax H3 T2VA é geração por texto/áudio; remova a imagem ou selecione FL2VA.'),{status:400});
  if(modelId==='wan21-14b'&&runtime==='native'&&modelVariant==='i2v480'&&!sourceImage)throw Object.assign(new Error('Wan 2.1 14B I2V exige imagem inicial.'),{status:400});
  if(modelId==='wan21-14b'&&runtime==='native'&&modelVariant==='t2v'&&sourceImage)throw Object.assign(new Error('Wan 2.1 14B T2V não aceita imagem inicial; selecione I2V.'),{status:400});
  if(modelId==='wan22-14b'&&runtime==='native'&&modelVariant==='i2v'&&!sourceImage)throw Object.assign(new Error('Wan 2.2 A14B I2V exige imagem inicial.'),{status:400});
  if(modelId==='wan22-14b'&&runtime==='native'&&modelVariant==='t2v'&&sourceImage)throw Object.assign(new Error('Wan 2.2 A14B T2V não aceita imagem inicial; selecione I2V.'),{status:400});
  if(modelId==='skyv2'&&runtime==='native'&&modelVariant==='i2v'&&!sourceImage)throw Object.assign(new Error('SkyReels V2 I2V exige imagem inicial.'),{status:400});
  if(modelId==='skyv2'&&runtime==='native'&&modelVariant==='t2v'&&sourceImage)throw Object.assign(new Error('SkyReels V2 T2V não aceita imagem inicial; selecione I2V.'),{status:400});
  if(modelId==='skyv1'&&runtime==='native'&&modelVariant==='i2v'&&!sourceImage)throw Object.assign(new Error('SkyReels V1 I2V exige imagem inicial.'),{status:400});
  if(modelId==='skyv1'&&runtime==='native'&&modelVariant==='t2v'&&sourceImage)throw Object.assign(new Error('SkyReels V1 T2V não aceita imagem inicial; selecione I2V.'),{status:400});
  if(modelId==='minimax-h3'&&runtime==='native'&&modelVariant==='ref2va'&&(!Array.isArray(referenceImages)||referenceImages.length<1||referenceImages.length>9))throw Object.assign(new Error('MiniMax H3 Ref2VA exige de 1 a 9 imagens de referência.'),{status:400});
  if(runtime==='diffusers'&&modelId==='svd'&&!sourceImage)throw Object.assign(new Error('Stable Video Diffusion exige uma imagem inicial para o teste.'),{status:400});
  if(sourceImage&&runtime==='native'&&!registry[modelId].nativeImageToVideo)throw Object.assign(new Error('Este adaptador nativo não declara suporte a imagem-para-vídeo; execute o teste de texto-para-vídeo sem imagem.'),{status:400});
  const input={modelId,runtime,modelVariant,device:device||undefined,dtype:dtype||undefined,mode:task||(sourceImage?'image-to-video':'text-to-video'),sourceImage:sourceImage||undefined,sourceVideo:sourceVideo||undefined,sourceAudio:sourceAudio||undefined,referenceImages:Array.isArray(referenceImages)?referenceImages:undefined,prompt:'A cinematic validation shot: a red vintage car drives slowly along a quiet tree-lined road at golden hour, stable camera, natural motion, consistent lighting.',durationSeconds:1,resolution:'480p',seed:42,testMode:true,validationTest:true};
  const generated=await generate(input);
  let outputPath=generated.resultStorageUri;
  let resultUrl=generated.resultUrl;
  
  if(!pythonRuntimeManager)throw Object.assign(new Error('O gerenciador unificado de runtimes Python é obrigatório para verificar o vídeo gerado.'),{status:503,code:'PYTHON_RUNTIME_MANAGER_REQUIRED'});
  const {stdout}=await pythonRuntimeManager.runProfile('native-'+modelId,[path.join(ROOT,'server','local_runtime_worker.py'),'verify-video','--video',outputPath],{legacyPythonPath:legacyPythonPath(modelId),timeout:60000});
  const verification=JSON.parse(stdout);const {path:verifiedPath,...verificationSummary}=verification;
  const validationState=await validate({modelId,runtime});
  const weightsSummary=await verifyWeights(modelId).catch(()=>null);
  const outputSha256=await hashFile(outputPath).catch(()=>null);
  const checkpointFingerprint=weightsSummary?.checksumResults?.length?createHash('sha256').update(JSON.stringify(weightsSummary.checksumResults.map(c=>({path:c.path,sha256:c.sha256||null})))).digest('hex'):null;
  const reportedDevice=(generated.device&&String(generated.device).toLowerCase()!=='auto')?String(generated.device).toLowerCase():(device&&String(device).toLowerCase()!=='auto'?String(device).toLowerCase():(validationState.environment?.selected?.cuda?.available?'cuda':validationState.environment?.selected?.rocm?.available?'rocm':validationState.environment?.selected?.xpu?.available?'xpu':validationState.environment?.selected?.directml?.available?'directml':validationState.environment?.selected?.mps?.available?'mps':null));
  const report={schemaVersion:2,suite:'real-video-models',executionId:randomUUID(),status:'passed',verified:Boolean(verificationSummary?.valid),modelId,runtime,task:task||input.mode,modelVariant:modelVariant||'default',platform:process.platform,arch:process.arch,device:reportedDevice,deviceReported:Boolean(reportedDevice&&reportedDevice!=='auto'),dtype:dtype||null,seed:input.seed,checkpointHash:checkpointFingerprint,outputSha256,torchVersion:validationState.environment?.torch?.version||null,driverVersion:validationState.cudaValidation?.driver?.version||null,cudaVersion:validationState.cudaValidation?.driver?.cudaVersion||null,generatedAt:new Date().toISOString(),executedAt:new Date().toISOString(),installationCheck:validationState.installationCheck,verification:verificationSummary,resultUrl,outputPath};
  const reportDir=path.join(DATA,'outputs','validation-reports');await fs.mkdir(reportDir,{recursive:true});
  await fs.writeFile(path.join(reportDir,modelId+'-'+(task||input.mode)+'-latest-validation.json'),JSON.stringify(report,null,2),{mode:0o600});
  const tests=(await fs.readdir(path.join(DATA,'outputs'))).filter(name=>name.startsWith('validation-'+modelId+'-')&&name.endsWith('.mp4')).sort();
  for(const stale of tests.slice(0,Math.max(0,tests.length-3)))await fs.unlink(path.join(DATA,'outputs',stale)).catch(()=>{});
  return report;
 };
 const readLoraManifest=async dir=>{
  try{const parsed=JSON.parse(await fs.readFile(path.join(dir,'multiai-loras.json'),'utf8'));return parsed&&typeof parsed.files==='object'?parsed:{schemaVersion:1,files:{}};}
  catch{return {schemaVersion:1,files:{}};}
 };
 const writeLoraManifest=async(dir,modelId,manifest)=>{
  const manifestPath=path.join(dir,'multiai-loras.json');
  const temp=manifestPath+'.'+process.pid+'.'+Date.now()+'.tmp';
  await fs.writeFile(temp,JSON.stringify({schemaVersion:1,modelId,updatedAt:new Date().toISOString(),files:manifest.files||{}},null,2),{mode:0o600});
  await fs.rename(temp,manifestPath);
 };
 const listLoras=async modelId=>{
  if(!SAFE_ID.test(String(modelId||''))||!registry[modelId]?.runtime.includes('diffusers'))throw Object.assign(new Error('Modelo Diffusers inválido.'),{status:400});
  const dir=path.join(await modelPath(modelId),'loras');let entries=[];try{entries=await fs.readdir(dir,{withFileTypes:true});}catch(error){if(error.code!=='ENOENT')throw error;}
  const manifest=await readLoraManifest(dir);
  const files=[];for(const entry of entries){
   if(!entry.isFile()||entry.name.startsWith('.')||entry.name.includes('..')||!/^[-A-Za-z0-9_.]+\.(safetensors|bin)$/i.test(entry.name))continue;
   const full=path.join(dir,entry.name);const stat=await fs.stat(full);const digest=await hashFile(full);
   const record=manifest.files?.[entry.name];
   const expectedSha256=record?.sha256&&/^[a-f0-9]{64}$/i.test(String(record.sha256))?String(record.sha256).toLowerCase():null;
   const valid=expectedSha256?digest===expectedSha256&&Number(stat.size)===Number(record.sizeBytes??stat.size):true;
   const integrity=expectedSha256?(valid?'verified':'tampered'):'untracked';
   files.push({name:entry.name,sizeBytes:stat.size,sha256:digest,expectedSha256,valid,integrity});
  }
  return {modelId,files};
 };
 const saveLora=async input=>{
  const modelId=String(input.modelId||'');const filename=String(input.filename||'');const data=String(input.data||'');
  const expectedRaw=input.expectedSha256?String(input.expectedSha256).trim().toLowerCase():null;
  if(!SAFE_ID.test(modelId)||!registry[modelId]?.runtime.includes('diffusers'))throw Object.assign(new Error('Modelo Diffusers inválido.'),{status:400});
  if(!/^[-A-Za-z0-9_.]+\.(safetensors|bin)$/i.test(filename)||filename.startsWith('.')||filename.includes('..'))throw Object.assign(new Error('Nome de LoRA inválido. Use .safetensors ou .bin.'),{status:400});
  if(expectedRaw&&!/^[a-f0-9]{64}$/.test(expectedRaw))throw Object.assign(new Error('Hash SHA-256 esperado inválido para LoRA.'),{status:400});
  const match=data.match(/^data:application\/(?:octet-stream|x-pytorch|x-safetensors);base64,([A-Za-z0-9+/=]+)$/)||data.match(/^data:application\/vnd\.safetensors;base64,([A-Za-z0-9+/=]+)$/)||data.match(/^data:;base64,([A-Za-z0-9+/=]+)$/);
  if(!match)throw Object.assign(new Error('Arquivo LoRA deve ser enviado em base64 com MIME binário válido.'),{status:400});
  const bytes=Buffer.from(match[1],'base64');if(!bytes.length||bytes.length>128*1024*1024)throw Object.assign(new Error('LoRA deve ter entre 1 byte e 128 MiB neste upload.'),{status:413});
  if(bytes.toString('base64').replace(/=+$/,'')!==match[1].replace(/=+$/,''))throw Object.assign(new Error('Base64 de LoRA inválido.'),{status:400});
  const digest=createHash('sha256').update(bytes).digest('hex');
  if(expectedRaw&&digest!==expectedRaw)throw Object.assign(new Error('Integridade SHA-256 da LoRA não confere com o hash esperado.'),{status:409,code:'LORA_SHA256_MISMATCH',actualSha256:digest,expectedSha256:expectedRaw});
  const dir=path.join(await modelPath(modelId),'loras');await fs.mkdir(dir,{recursive:true,mode:0o700});
  const target=path.join(dir,filename);const temp=target+'.'+process.pid+'.'+Date.now()+'.tmp';
  await fs.writeFile(temp,bytes,{flag:'wx',mode:0o600});
  try{await fs.rename(temp,target);}catch(error){await fs.unlink(temp).catch(()=>{});throw error;}
  const manifest=await readLoraManifest(dir);
  manifest.files={...(manifest.files||{}),[filename]:{sizeBytes:bytes.length,sha256:digest,sourceSha256:expectedRaw,updatedAt:new Date().toISOString()}};
  await writeLoraManifest(dir,modelId,manifest);
  return {modelId,name:filename,sizeBytes:bytes.length,sha256:digest,integrity:'verified'};
 };
 const deleteLora=async({modelId,filename})=>{
  const id=String(modelId||'');const name=String(filename||'');
  if(!SAFE_ID.test(id)||!registry[id]?.runtime.includes('diffusers'))throw Object.assign(new Error('Modelo Diffusers inválido.'),{status:400});
  if(!/^[-A-Za-z0-9_.]+\.(safetensors|bin)$/i.test(name)||name.startsWith('.')||name.includes('..'))throw Object.assign(new Error('Nome de LoRA inválido.'),{status:400});
  const dir=path.join(await modelPath(id),'loras');
  const target=path.resolve(dir,name);
  if(!target.startsWith(path.resolve(dir)+path.sep))throw Object.assign(new Error('Caminho de LoRA inválido.'),{status:400});
  try{await fs.unlink(target);}catch(error){if(error.code!=='ENOENT')throw error;throw Object.assign(new Error('LoRA não encontrada.'),{status:404});}
  const manifest=await readLoraManifest(dir);
  if(manifest.files&&name in manifest.files){delete manifest.files[name];await writeLoraManifest(dir,id,manifest);}
  return {modelId:id,name,removed:true};
 };

 const diffusersConfigPath=()=>path.join(DATA,'diffusers-project-configs');
 const validProjectId=value=>/^[a-zA-Z0-9_-]{1,128}$/.test(String(value||''));
 const readDiffusersConfig=async(projectId,modelId)=>{
  if(!validProjectId(projectId)||!SAFE_ID.test(String(modelId||''))||!registry[modelId]?.runtime.includes('diffusers'))throw Object.assign(new Error('Projeto ou modelo Diffusers inválido.'),{status:400});
  const file=path.join(diffusersConfigPath(),projectId+'.json');let data={};
  try{data=JSON.parse(await fs.readFile(file,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
  return data[modelId]||null;
 };
 const saveDiffusersConfig=async input=>{
  const projectId=String(input.projectId||''),modelId=String(input.modelId||'');
  if(!validProjectId(projectId)||!SAFE_ID.test(modelId)||!registry[modelId]?.runtime.includes('diffusers'))throw Object.assign(new Error('Projeto ou modelo Diffusers inválido.'),{status:400});
  const options=input.options||{};
  const deviceRaw=String(options.device||'auto').toLowerCase();
  const validDevice=['auto','cpu','cuda','rocm','xpu','directml','mps'].includes(deviceRaw)||/^(?:cuda|rocm|xpu|directml):\d+$/.test(deviceRaw);
  if(!['none','model','sequential'].includes(options.offload||'none')||!['none','int4','int8'].includes(options.quantization||'none')||!['float16','bfloat16','float32'].includes(options.dtype||'float16')||!validDevice)throw Object.assign(new Error('Opções Diffusers inválidas.'),{status:400});
  if(options.loras!==undefined&&!Array.isArray(options.loras))throw Object.assign(new Error('Lista de LoRAs inválida.'),{status:400});
  const loras=Array.isArray(options.loras)?options.loras:[];
  if(loras.length>8||loras.some(item=>!item||typeof item.name!=='string'||!/^[A-Za-z0-9_.-]+\.(safetensors|bin)$/i.test(item.name)||!Number.isFinite(Number(item.weight))||Number(item.weight)<0||Number(item.weight)>2))throw Object.assign(new Error('Lista de LoRAs inválida.'),{status:400});
  const dir=diffusersConfigPath();await fs.mkdir(dir,{recursive:true,mode:0o700});
  const file=path.join(dir,projectId+'.json');let data={};try{data=JSON.parse(await fs.readFile(file,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
  data[modelId]={...options,updatedAt:new Date().toISOString()};
  const temp=file+'.'+process.pid+'.'+Date.now()+'.tmp';await fs.writeFile(temp,JSON.stringify(data,null,2),{mode:0o600});await fs.rename(temp,file);
  return {projectId,modelId,config:data[modelId]};
 };
 const diffusersDiagnostics=async input=>{
  const modelId=String(input.modelId||'');
  if(!SAFE_ID.test(modelId)||!registry[modelId]?.runtime.includes('diffusers'))throw Object.assign(new Error('Modelo Diffusers inválido.'),{status:400});
  if(!pythonRuntimeManager)return {installed:false,ready:false,modelId,reason:'Gerenciador central Python/PyTorch/Diffusers indisponível.'};
  const environment=await pythonRuntimeManager.detect();
  if(!environment.compatible)return {installed:Boolean(environment.selected?.available),ready:false,modelId,environment,reason:'Ambiente Python/PyTorch/Diffusers incompatível ou incompleto.'};
  const details=await pythonRuntimeManager.invoke('diagnostics',{modelId,modelPath:await modelPath(modelId),dtype:String(input.dtype||'float16'),quantization:String(input.quantization||'none'),device:String(input.device||'auto'),width:Math.max(64,Math.min(4096,Number(input.width)||1280)),height:Math.max(64,Math.min(4096,Number(input.height)||720)),frames:Math.max(1,Math.min(256,Number(input.frames)||49))},{timeout:120000});
  return {installed:true,ready:!details.capabilities?.error,modelId,environment,...details.capabilities,capabilities:details.capabilities,estimate:details.estimate,memoryEstimate:details.estimate,memory:details.memory||details.capabilities?.memory};
 };

 const handle=async(req,res,url,io)=>{
  if(url.pathname==='/api/local-ai/diffusers/manager'&&req.method==='GET'){try{return io.send(res,200,await diffusersDiagnostics({modelId:url.searchParams.get('modelId'),dtype:url.searchParams.get('dtype'),quantization:url.searchParams.get('quantization'),width:url.searchParams.get('width'),height:url.searchParams.get('height'),frames:url.searchParams.get('frames'),device:url.searchParams.get('device')}));}catch(e){return io.send(res,e.status||500,{error:e.message||'Diagnóstico Diffusers falhou.'});}}
  if(url.pathname==='/api/local-ai/diffusers/unload'&&req.method==='POST'){try{if(!pythonRuntimeManager)return io.send(res,503,{error:'Gerenciador central Python/Diffusers indisponível.'});const input=await io.readJson(req,4096).catch(()=>({}));return io.send(res,200,await pythonRuntimeManager.unload(input||{}));}catch(e){return io.send(res,e.status||500,{error:e.message||'Falha ao descarregar modelos Diffusers.'});}}
  if(url.pathname==='/api/local-ai/diffusers/config'&&req.method==='GET'){try{return io.send(res,200,{config:await readDiffusersConfig(url.searchParams.get('projectId'),url.searchParams.get('modelId'))});}catch(e){return io.send(res,e.status||500,{error:e.message||'Falha ao ler configuração Diffusers.'});}}
  if(url.pathname==='/api/local-ai/diffusers/config'&&req.method==='PUT'){try{return io.send(res,200,{result:await saveDiffusersConfig(await io.readJson(req,32768))});}catch(e){return io.send(res,e.status||500,{error:e.message||'Falha ao salvar configuração Diffusers.'});}}
  if(url.pathname==='/api/local-ai/loras'&&req.method==='GET'){try{return io.send(res,200,await listLoras(url.searchParams.get('modelId')));}catch(e){return io.send(res,e.status||500,{error:e.message||'Falha ao listar LoRAs.'});}}
  if(url.pathname==='/api/local-ai/loras'&&req.method==='POST'){try{return io.send(res,201,{result:await saveLora(await io.readJson(req,180*1024*1024))});}catch(e){return io.send(res,e.status||500,{error:e.message||'Falha ao salvar LoRA.'});}}
  if(url.pathname==='/api/local-ai/loras'&&req.method==='DELETE'){try{return io.send(res,200,{result:await deleteLora({modelId:url.searchParams.get('modelId'),filename:url.searchParams.get('filename')})});}catch(e){return io.send(res,e.status||500,{error:e.message||'Falha ao remover LoRA.'});}}
  if(url.pathname==='/api/local-ai/status'&&req.method==='GET'){await ensureDirs();const runtimeState=pythonRuntimeManager?await pythonRuntimeManager.detect():null;const runtimes=[{runtime:'diffusers',installed:Boolean(runtimeState?.selected?.available),ready:Boolean(runtimeState?.compatible),...(runtimeState||{}),reason:runtimeState?.compatible?'Ambiente central validado.':'Ambiente central indisponível ou incompatível.'}];const nativeProfiles=pythonRuntimeManager?await pythonRuntimeManager.listProfiles():[];const nativeModels=await Promise.all(Object.keys(registry).filter(id=>registry[id].native).map(async modelId=>({modelId,...await inspect('native',modelId,pythonRuntimeManager)})));const resources=resourceManager?await resourceManager.snapshot():null;return io.send(res,200,{runtimes,nativeProfiles,nativeModels,models:registry,resourceManager:resources});}
  if(url.pathname==='/api/local-ai/install'&&req.method==='POST'){const input=await io.readJson(req,4096);try{return io.send(res,200,{result:await install(input.runtime,input.modelId)});}catch(e){return io.send(res,e.status||500,{error:e.message||'Instalação falhou.'});}}
  if(url.pathname==='/api/local-ai/test-generation'&&req.method==='POST'){const input=await io.readJson(req,36*1024*1024);try{return io.send(res,200,{result:await testGeneration(input)});}catch(e){return io.send(res,e.status||500,{error:e.message||'Geração real de validação falhou.'});}}
  if(url.pathname==='/api/local-ai/validate'&&req.method==='POST'){const input=await io.readJson(req,4096);try{return io.send(res,200,{result:await validate(input)});}catch(e){return io.send(res,e.status||500,{error:e.message||'Validação falhou.'});}}
  if(url.pathname==='/api/local-ai/pin-model'&&req.method==='POST'){const input=await io.readJson(req,4096);try{return io.send(res,200,{result:await pinModel(input)});}catch(e){return io.send(res,e.status||500,{error:e.message||'Falha ao registrar versão dos pesos.'});}}
  if(url.pathname==='/api/local-ai/models'&&req.method==='GET'){const results=await Promise.all(Object.keys(registry).map(async id=>({id,...await verifyWeights(id)})));return io.send(res,200,{models:results,modelsRoot:MODELS});}
  return false;
 };
 return {handle,install,validate,generate,testGeneration,inspect,pinModel,deleteLora,readDiffusersConfig,saveDiffusersConfig,diffusersDiagnostics};
}

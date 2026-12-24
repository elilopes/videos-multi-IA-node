import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const DATA=path.resolve(process.env.MULTIAI_LOCAL_AI_PATH||path.join(ROOT,'data','local-ai'));
const MODELS=path.resolve(process.env.MULTIAI_MODELS_PATH||path.join(ROOT,'data','models'));
const PYTHON=process.env.MULTIAI_PYTHON|| (process.platform==='win32'?'python':'python3');
const SAFE_ID=/^[a-z0-9][a-z0-9-]{0,63}$/;
const registry={
 wan21:{runtime:['native'],diffusersClass:null,native:true,nativeRequiresCuda:true,nativeSource:{repo:'https://github.com/Wan-Video/Wan2.1',branch:'main'}},
 'wan21-14b':{runtime:['native'],diffusersClass:null,native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeSource:{repo:'https://github.com/Wan-Video/Wan2.1',branch:'main'}},
 wan22:{runtime:['native'],diffusersClass:null,native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeSource:{repo:'https://github.com/Wan-Video/Wan2.2',branch:'main'}},
 'wan22-14b':{runtime:['native'],diffusersClass:null,native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeSource:{repo:'https://github.com/Wan-Video/Wan2.2',branch:'main'}},
 ltx096:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeSource:{repo:'https://github.com/Lightricks/LTX-Video',branch:'main'}},
 ltx098:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeSource:{repo:'https://github.com/Lightricks/LTX-Video',branch:'main'}},
 ltx2:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeTorch:['torch==2.7.1','torchvision==0.22.1','torchaudio==2.7.1'],nativeSource:{repo:'https://github.com/Lightricks/LTX-2',branch:'main'}},
 hunyuan13:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeLinuxOnly:true,nativeTorch:['torch==2.7.1','torchvision==0.22.1','torchaudio==2.7.1'],nativeSource:{repo:'https://github.com/Tencent-Hunyuan/HunyuanVideo',branch:'main'}},
 hunyuan15:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeImageToVideo:true,nativeLinuxOnly:true,nativeTorch:['torch==2.6.0','torchvision==0.21.0','torchaudio==2.6.0'],nativeSource:{repo:'https://github.com/Tencent-Hunyuan/HunyuanVideo-1.5',branch:'main'}},
 mochi:{runtime:['native'],native:true,nativeRequiresCuda:true,nativeSource:{repo:'https://github.com/genmoai/mochi',branch:'main'}},
 cog2:{runtime:['diffusers'],diffusersClass:'CogVideoXPipeline',native:false},
 cog5:{runtime:['diffusers'],diffusersClass:'CogVideoXPipeline',diffusersImageClass:'CogVideoXImageToVideoPipeline',native:false},
 cog15:{runtime:['diffusers'],diffusersClass:'CogVideoXPipeline',diffusersImageClass:'CogVideoXImageToVideoPipeline',native:false},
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

 svd:{runtime:['diffusers'],diffusersClass:'StableVideoDiffusionPipeline',native:false},

};
const requirements={
 diffusers:['torch==2.5.1','torchvision==0.20.1','diffusers==0.32.2','transformers==4.46.3','accelerate==1.1.1','peft==0.14.0','bitsandbytes==0.45.5','psutil==6.1.0','safetensors==0.4.5','imageio==2.36.0','imageio-ffmpeg==0.5.1'],
 native:['torch==2.5.1','torchvision==0.20.1','safetensors==0.4.5','imageio==2.36.0','imageio-ffmpeg==0.5.1']
};
const run=(command,args,options={})=>new Promise((resolve,reject)=>{
 const child=spawn(command,args,{cwd:ROOT,windowsHide:true,stdio:['ignore','pipe','pipe'],...options});
 let stdout='',stderr='';child.stdout.on('data',d=>stdout+=d);child.stderr.on('data',d=>stderr+=d);
 child.on('error',reject);child.on('close',code=>code===0?resolve({stdout,stderr}):reject(Object.assign(new Error((stderr||stdout||'Processo terminou com código '+code).slice(-5000)),{code,stdout,stderr})));
});
const pythonFor=(runtime,modelId)=>path.join(DATA,'venvs',runtime==='native'&&modelId?'native-'+modelId:runtime,process.platform==='win32'?'Scripts/python.exe':'bin/python');
const pythonBaseFor=(runtime,modelId)=>runtime==='native'&&['pyramid','pyramid-mini'].includes(modelId)?(process.env.MULTIAI_PYTHON_PYRAMID||PYTHON):PYTHON;
const pipFor=runtime=>[pythonFor(runtime),['-m','pip']];
async function ensureDirs(){await fs.mkdir(path.join(DATA,'venvs'),{recursive:true,mode:0o700});await fs.mkdir(MODELS,{recursive:true,mode:0o700});}
async function modelPath(id){return path.join(MODELS,id);}
const hashFile=file=>new Promise((resolve,reject)=>{const hash=createHash('sha256');const stream=createReadStream(file);stream.on('data',chunk=>hash.update(chunk));stream.on('error',reject);stream.on('end',()=>resolve(hash.digest('hex')));});
async function verifyWeights(id){
 const dir=await modelPath(id);let entries=[];try{entries=await fs.readdir(dir,{withFileTypes:true});}catch{}
 const files=[];const walk=async(base,depth=0)=>{if(depth>5||files.length>10000)return;let list=[];try{list=await fs.readdir(base,{withFileTypes:true});}catch{return;}for(const item of list){const full=path.join(base,item.name);if(item.isDirectory())await walk(full,depth+1);else if(item.isFile())files.push(full);}};
 await walk(dir);const weightFiles=files.filter(f=>/\.(safetensors|bin|pt|pth|ckpt|gguf)$/i.test(f));
 let manifest=null;try{manifest=JSON.parse(await fs.readFile(path.join(dir,'multiai-model.json'),'utf8'));}catch{}
 const checksumResults=[];
 if(Array.isArray(manifest?.files))for(const item of manifest.files.slice(0,5000)){
  if(typeof item.path!=='string'||typeof item.sha256!=='string')continue;
  const target=path.resolve(dir,item.path);if(!target.startsWith(dir+path.sep))continue;
  try{const hash=await hashFile(target);checksumResults.push({path:item.path,valid:hash.toLowerCase()===item.sha256.toLowerCase()});}catch{checksumResults.push({path:item.path,valid:false,missing:true});}
 }
 return {path:dir,directoryExists:entries.length>0,fileCount:files.length,weightCount:weightFiles.length,weightsPresent:weightFiles.length>0,configPresent:files.some(f=>path.basename(f)==='model_index.json'||path.basename(f)==='config.json')||((id==='skya1'&&files.some(f=>path.basename(f)==='model_index.json')&&files.some(f=>f.includes(path.join('extra_models','FLAME')))&&files.some(f=>f.includes(path.join('extra_models','mediapipe')))&&files.some(f=>f.includes(path.join('extra_models','smirk','SMIRK_em1.pt'))))||(id==='onlyflow'&&files.some(f=>f.includes(path.join('stable-diffusion-v1-5','model_index.json')))&&files.some(f=>f.includes(path.join('ip-adapter','models','ip-adapter_sd15.bin')))&&files.some(f=>f.includes(path.join('ip-adapter','models','image_encoder','model.safetensors')))&&files.some(f=>f.includes(path.join('animatediff-motion-adapter-v1-5-3','config.json')))&&files.some(f=>path.basename(f)==='weights_fp16.ckpt'))||(id==='ltx2'&&['diffusion_models/ltx-2.5-22b-distilled-transformer-bf16.safetensors','text_encoders/gemma4-12b-with-proj-ltx-2.5-bf16.safetensors','vae/ltx-2.5-video-vae-bf16.safetensors','vae/ltx-2.5-audio-vae-bf16.safetensors','latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors'].every(rel=>files.some(f=>f.includes(rel.split('/').join(path.sep)))))||(id==='ltx23'&&files.some(f=>path.basename(f)==='ltx-2.3-22b-distilled-1.1.safetensors')&&files.some(f=>path.basename(f)==='ltx-2.3-spatial-upscaler-x2-1.1.safetensors')&&files.some(f=>f.includes('gemma-3-12b')))||(id==='minimax-h3'&&(files.some(f=>path.basename(f)==='modular_model_index.json')||files.some(f=>path.basename(f)==='model_index.json'))&&files.some(f=>f.includes('transformer')))||(['pyramid','pyramid-mini'].includes(id)&&weightFiles.length>0)||(id==='opensora'&&files.some(f=>path.basename(f)==='Open_Sora_v2.safetensors')&&files.some(f=>path.basename(f)==='hunyuan_vae.safetensors')&&files.some(f=>path.basename(f)==='flux1-dev.safetensors')&&files.some(f=>path.basename(f)==='flux1-dev-ae.safetensors')&&files.some(f=>f.includes(path.join('google','t5-v1_1-xxl')))&&files.some(f=>f.includes(path.join('openai','clip-vit-large-patch14'))))||(id==='mochi'&&files.some(f=>path.basename(f)==='dit.safetensors')&&files.some(f=>path.basename(f)==='decoder.safetensors'))||(id==='ltx096'&&files.some(f=>path.basename(f)==='ltxv-2b-0.9.6-distilled-04-25.safetensors'))||(id==='ltx098'&&files.some(f=>path.basename(f)==='ltxv-13b-0.9.8-distilled.safetensors'||path.basename(f)==='ltxv-2b-0.9.8-distilled.safetensors')&&files.some(f=>path.basename(f)==='ltxv-spatial-upscaler-0.9.8.safetensors'))),manifestPresent:Boolean(manifest),manifestValid:Boolean(manifest&&typeof manifest.revision==='string'&&manifest.revision.trim()&&Array.isArray(manifest.files)&&manifest.files.length>0),revision:manifest?.revision||null,variant:manifest?.variant||'default',checksumResults,checksumsValid:checksumResults.length>0&&checksumResults.every(x=>x.valid),sample:weightFiles.slice(0,10).map(f=>path.relative(dir,f))};
}
async function inspect(runtime,modelId){
 const py=pythonFor(runtime,modelId);try{await fs.access(py);}catch{return {installed:false,runtime,pythonPath:py};}
 const script=path.join(ROOT,'server','local_runtime_worker.py');
 const {stdout}=await run(py,[script,'inspect']);
 return {installed:true,runtime,pythonPath:py,...JSON.parse(stdout)};
}
export function createLocalVideoRuntime({onGenerate}={}){
 const publishGenerated=async(result,input,outputPath)=>typeof onGenerate==='function'&&input.projectId&&!input.validationTest?await onGenerate(result,input,outputPath):result;
 const install=async(runtime,modelId)=>{
  if(!['diffusers','native'].includes(runtime))throw Object.assign(new Error('Somente Diffusers e pipelines nativos possuem ambiente Python gerenciado.'),{status:400});
  if(runtime==='native'&&(!modelId||!registry[modelId]?.native||!registry[modelId]?.nativeSource))throw Object.assign(new Error('Este modelo ainda não possui adaptador nativo oficial integrado.'),{status:409});
  await ensureDirs();
  const selectedPython=pythonBaseFor(runtime,modelId);
  const interpreter=await run(selectedPython,['-c','import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}")']);
  const pythonVersion=interpreter.stdout.trim();
  const supported=runtime==='native'&&registry[modelId].nativePythonVersion?(pythonVersion===registry[modelId].nativePythonVersion||pythonVersion.startsWith(registry[modelId].nativePythonVersion+'.')):['3.10','3.11','3.12'].includes(pythonVersion.slice(0,4));
  if(!supported)throw Object.assign(new Error(runtime==='native'&&registry[modelId].nativePythonVersion?'Este modelo exige Python '+registry[modelId].nativePythonVersion+'. Configure MULTIAI_PYTHON com o executável compatível (Pyramid-Flow usa MULTIAI_PYTHON_PYRAMID).':'O runtime local exige Python 3.10, 3.11 ou 3.12. Encontrado: '+pythonVersion+'. Configure MULTIAI_PYTHON.'),{status:400});
  if(runtime==='native'&&registry[modelId].nativeLinuxOnly&&process.platform!=='linux')throw Object.assign(new Error('O pipeline oficial deste modelo requer Linux. Em Windows, execute o backend local em WSL2/Linux e conecte a interface a esse backend.'),{status:400});
  if(runtime==='native'&&modelId==='mochi'&&pythonVersion.startsWith('3.10.'))throw Object.assign(new Error('Mochi oficial exige Python 3.11 ou superior.'),{status:400});
  if(runtime==='native'&&modelId==='skyv3'&&!pythonVersion.startsWith('3.12.'))throw Object.assign(new Error('SkyReels-V3 oficial recomenda Python 3.12; configure MULTIAI_PYTHON para Python 3.12.'),{status:400});
  const envName=runtime==='native'?'native-'+modelId:runtime;
  const py=pythonFor(runtime,modelId);
  try{await fs.access(py);}catch{await fs.mkdir(path.dirname(py),{recursive:true});await run(selectedPython,['-m','venv',path.join(DATA,'venvs',envName)]);}
  await run(py,['-m','pip','install','--upgrade','pip','setuptools','wheel']);
  const baseRequirements=runtime==='native'&&modelId?(['mochi','ltx2','ltx23','minimax-h3'].includes(modelId)?[]:(registry[modelId].nativeTorch||requirements.native)):requirements[runtime];
  if(baseRequirements.length)await run(py,['-m','pip','install',...baseRequirements]);
  let adapterRequirements=null;let sourceCommit=null;let sourceDir=null;
  if(runtime==='native'){
    const sourceSpec=registry[modelId].nativeSource;
    sourceDir=path.join(DATA,'sources',modelId);
    await fs.mkdir(path.dirname(sourceDir),{recursive:true,mode:0o700});
    try{await fs.access(path.join(sourceDir,'.git'));}
    catch{await run('git',['clone','--depth','1','--branch',sourceSpec.branch,sourceSpec.repo,sourceDir],{timeout:0});}
    const commit=await run('git',['-C',sourceDir,'rev-parse','HEAD']);sourceCommit=commit.stdout.trim();
    const upstreamRequirements=path.join(sourceDir,'requirements.txt');
    try{
      if(['mochi','ltx2'].includes(modelId))throw Object.assign(new Error('Use official uv.lock'),{code:'OFFICIAL_UV_LOCK'});
      const raw=await fs.readFile(upstreamRequirements,'utf8');
      const lines=raw.split(/\r?\n/).map(x=>x.trim()).filter(x=>x&&!x.startsWith('#'));
      const filtered=lines.filter(x=>!/^(-e\s+)?(git\+|torch(?:vision|audio)?(?:[<=>!~].*)?|flash[-_]attn(?:[<=>!~].*)?|gradio(?:[<=>!~].*)?|dashscope(?:[<=>!~].*)?)$/i.test(x)&&!/^--(index-url|extra-index-url)/i.test(x));
      if(filtered.length){
        const reqFile=path.join(sourceDir,'.multiai-requirements.txt');
        await fs.writeFile(reqFile,filtered.join('\n')+'\n',{mode:0o600});
        try{await run(py,['-m','pip','install','-r',reqFile],{timeout:0});adapterRequirements=reqFile;}
        finally{await fs.unlink(reqFile).catch(()=>{});}
      }
    }catch(error){if(error.code!=='ENOENT'&&error.code!=='OFFICIAL_UV_LOCK')throw error;}
    if(modelId==='skyv1'){
      await run(py,['-m','pip','install','git+https://github.com/huggingface/diffusers.git@464374fb87610c53b2cf81e08d3df628fada3ce4'],{timeout:0});
      adapterRequirements='official SkyReels-V1 Diffusers commit';
    }
    if(modelId==='onlyflow'){
      await run(py,['-m','pip','install','git+https://github.com/obvious-research/diffusers.git@d1b988b08f51110670a0a187f998470d913fb85a'],{timeout:0});
      await run(py,['-m','pip','install','transformers','einops','safetensors','webdataset','peft','hydra-core','termcolor','imageio[ffmpeg]','av','numpy>=2.0.0','accelerate','pytorch-ignite','torchmetrics'],{timeout:0});
      await run(py,['-c','from torchvision.models.optical_flow import raft_large, Raft_Large_Weights; raft_large(weights=Raft_Large_Weights.DEFAULT)'],{timeout:0});
      adapterRequirements='official OnlyFlow custom Diffusers, inference dependencies and cached RAFT weights';
    }
    if(modelId==='skya'){
      await run(py,['-m','pip','install','git+https://github.com/huggingface/diffusers.git@3c093786ccc9ec4edcd57e59abbb112b3ca8cd2f'],{timeout:0});
      adapterRequirements='pinned official Diffusers commit required by SkyReels-A2';
    }
    if(modelId==='minimax-h3'){
      await run(py,['-m','pip','install','-r',path.join(sourceDir,'requirements.txt')],{timeout:0});
      adapterRequirements='official MiniMax H3 requirements.txt';
    }
    if(['ltx096','ltx098'].includes(modelId)){
      await run(py,['-m','pip','install','-e','.[inference]'],{cwd:sourceDir,timeout:0});
      adapterRequirements='official LTX-Video inference extra';
    }
    if(['mochi','ltx2','ltx23'].includes(modelId)){
      const uvHome=path.join(DATA,'uv-tools');
      const uvPython=path.join(uvHome,process.platform==='win32'?'Scripts/python.exe':'bin/python');
      const uvBinary=path.join(uvHome,process.platform==='win32'?'Scripts/uv.exe':'bin/uv');
      try{await fs.access(uvBinary);}catch{try{await fs.access(uvPython);}catch{await run(PYTHON,['-m','venv',uvHome]);}await run(uvPython,['-m','pip','install','uv']);}
      const targetEnv=path.join(DATA,'venvs',envName);
      const env={...process.env,VIRTUAL_ENV:targetEnv,UV_PROJECT_ENVIRONMENT:targetEnv};
      await run(uvBinary,['sync','--locked','--active'],{cwd:sourceDir,env,timeout:0});
      adapterRequirements='official uv sync --locked --active';
    }
    await fs.writeFile(path.join(sourceDir,'multiai-source-lock.json'),JSON.stringify({repository:sourceSpec.repo,branch:sourceSpec.branch,commit:sourceCommit,installedAt:new Date().toISOString()},null,2),{mode:0o600});
  }else{
    const adapterDir=path.join(ROOT,'server','local-pipelines',modelId);
    const reqFile=path.join(adapterDir,'requirements.txt');
    try{const raw=await fs.readFile(reqFile,'utf8');const lines=raw.split(/\r?\n/).map(x=>x.trim()).filter(x=>x&&!x.startsWith('#'));if(lines.some(x=>!/^([A-Za-z0-9_.-]+)==[^=]+$/.test(x)))throw new Error('requirements.txt deve fixar cada pacote com ==.');if(lines.length){await run(py,['-m','pip','install','-r',reqFile]);adapterRequirements=reqFile;}}catch(error){if(error.code!=='ENOENT')throw error;}
  }
  const result=await inspect(runtime,modelId);
  const frozen=await run(py,['-m','pip','freeze']);
  const lock={runtime,modelId:modelId||null,python:result.python||null,requirements:baseRequirements,adapterRequirements,sourceRepository:runtime==='native'?registry[modelId].nativeSource.repo:null,sourceCommit,installedPackages:frozen.stdout.split(/\r?\n/).filter(Boolean),installedAt:new Date().toISOString()};
  await fs.writeFile(path.join(DATA,'venvs',envName,'multiai-runtime-lock.json'),JSON.stringify(lock,null,2),{mode:0o600});
  return {runtime,installed:true,modelId,sourceCommit,sourceDir,lock,diagnostics:result};
 };
 const validate=async({modelId,runtime})=>{
  if(runtime==='comfyui')throw Object.assign(new Error('O runtime ComfyUI foi aposentado. Use Diffusers ou os provedores online.'),{status:410,code:'COMFYUI_RUNTIME_DEPRECATED'});
  if(!SAFE_ID.test(modelId)||!registry[modelId])throw Object.assign(new Error('Modelo offline desconhecido.'),{status:400});
  if(!registry[modelId].runtime.includes(runtime))throw Object.assign(new Error('Runtime não declarado para este modelo.'),{status:400});
  const [environment,weights]=await Promise.all([inspect(runtime==='comfyui'?'diffusers':runtime,runtime==='native'?modelId:undefined),verifyWeights(modelId)]);
  const nativeDir=path.join(ROOT,'server','local-pipelines',modelId);
  const nativeSourceDir=path.join(DATA,'sources',modelId);
  const nativeAdapter=runtime==='native'?Boolean(registry[modelId].native&&await fs.access(path.join(nativeDir,'pipeline.py')).then(()=>true).catch(()=>false)):undefined;
  const nativeSourceInstalled=runtime==='native'?await fs.access(path.join(nativeSourceDir,'multiai-source-lock.json')).then(()=>true).catch(()=>false):undefined;
  let installationCheck;
  if(runtime==='native'&&nativeAdapter&&nativeSourceInstalled&&environment.installed){
   try{
    const {stdout}=await run(pythonFor('native',modelId),[path.join(ROOT,'server','local_runtime_worker.py'),'preflight','--model-id',modelId,'--source-path',nativeSourceDir],{timeout:0});
    installationCheck=JSON.parse(stdout);
   }catch(error){installationCheck={ok:false,error:String(error.message||error).slice(-6000)};}
  }
  if(runtime==='diffusers'&&environment.installed&&registry[modelId].diffusersClass){
   try{
    const {stdout}=await run(pythonFor('diffusers'),[path.join(ROOT,'server','local_runtime_worker.py'),'preflight-diffusers','--model-id',modelId],{timeout:0});
    installationCheck=JSON.parse(stdout);
   }catch(error){installationCheck={ok:false,error:String(error.message||error).slice(-6000)};}
  }
  const available=runtime==='comfyui'?false:environment.installed&&environment.pythonSupported&&environment.torch?.available&&environment.dependencyCheck?.ok!==false&&(environment.cuda?.available!==true||environment.cuda?.allocationTest===true);
  const platformCompatible=runtime!=='native'||!registry[modelId].nativeLinuxOnly||process.platform==='linux';
  const runtimePythonVersion=String(typeof environment.python==='string'?environment.python:environment.python?.version||'');
  const modelPythonCompatible=runtime!=='native'||!registry[modelId].nativePythonVersion||runtimePythonVersion===registry[modelId].nativePythonVersion||runtimePythonVersion.startsWith(registry[modelId].nativePythonVersion+'.');
  let driver={available:false,detail:'nvidia-smi indisponível'};
  try{const smi=execFileSync('nvidia-smi',[],{encoding:'utf8',timeout:3000,windowsHide:true,stdio:['ignore','pipe','ignore']});driver={available:true,version:smi.match(/Driver Version:\s*([0-9.]+)/i)?.[1],cudaVersion:smi.match(/CUDA Version:\s*([0-9.]+)/i)?.[1]};}catch{}
  const torchCuda=environment.cuda?.available===true;const allocationTest=environment.cuda?.allocationTest===true;const requiresCuda=runtime==='native'&&registry[modelId].nativeRequiresCuda===true;const cudaVersion=String(environment.cuda?.version||'');const cudaParts=cudaVersion.split('.').map(Number);const minCuda=String(registry[modelId]?.nativeCudaMin||'0.0').split('.').map(Number);const cudaVersionCompatible=!registry[modelId]?.nativeCudaMin||(cudaParts[0]>minCuda[0]||(cudaParts[0]===minCuda[0]&&cudaParts[1]>=minCuda[1]));const torchVersion=String(environment.torch?.version||'').split('+')[0].split('.').map(Number);const minTorch=String(registry[modelId]?.nativeTorchMin||'0.0').split('.').map(Number);const torchVersionCompatible=!registry[modelId]?.nativeTorchMin||(torchVersion[0]>minTorch[0]||(torchVersion[0]===minTorch[0]&&torchVersion[1]>=minTorch[1]));const cudaCompatible=requiresCuda?(torchCuda&&allocationTest&&cudaVersionCompatible&&torchVersionCompatible):(driver.available?(torchCuda&&allocationTest):true);const cudaValidation={torchCuda,allocationTest,requiresCuda,torchCudaVersion:environment.cuda?.version||null,minimumCudaVersion:registry[modelId]?.nativeCudaMin||null,torchVersion:environment.torch?.version||null,minimumTorchVersion:registry[modelId]?.nativeTorchMin||null,cudaVersionCompatible,torchVersionCompatible,driver,compatible:cudaCompatible,detail:requiresCuda&&!torchCuda?'Este pipeline oficial exige GPU NVIDIA com PyTorch CUDA; CPU/offload não substitui a GPU.':registry[modelId]?.nativeCudaMin&&!cudaVersionCompatible?'Este pipeline exige CUDA '+registry[modelId].nativeCudaMin+' ou superior.':registry[modelId]?.nativeTorchMin&&!torchVersionCompatible?'Este pipeline exige PyTorch '+registry[modelId].nativeTorchMin+' ou superior.':driver.available&&!torchCuda?'Driver NVIDIA encontrado, mas PyTorch não reconhece CUDA. Reinstale PyTorch com build CUDA compatível.':driver.available&&torchCuda&&!allocationTest?'CUDA detectada, mas a alocação/teste de kernel falhou.':torchCuda?'PyTorch executou operação CUDA de teste.':'Sem CUDA utilizável no ambiente.'};
  const diffusersSupported=runtime==='diffusers'&&Boolean(registry[modelId].diffusersClass)&&environment.diffusers?.available===true;
  return {modelId,runtime,environment,weights,nativeAdapter,nativeSourceInstalled,installationCheck,diffusersSupported,cudaValidation,ready:Boolean(available&&weights.weightsPresent&&weights.configPresent&&(runtime!=='native'||(nativeAdapter&&nativeSourceInstalled&&installationCheck?.ok))&&(runtime!=='diffusers'||(diffusersSupported&&installationCheck?.ok))&&weights.manifestValid&&weights.checksumsValid&&cudaValidation.compatible&&platformCompatible&&modelPythonCompatible),platformCompatible,modelPythonCompatible,notes:!weights.manifestValid?'Registre uma revisão imutável dos pesos e gere os hashes SHA-256.':!weights.configPresent?'Configuração do modelo (model_index.json ou config.json) não encontrada.':!weights.checksumsValid?'Um ou mais hashes SHA-256 dos pesos não conferem.':!platformCompatible?'Este adaptador oficial exige Linux. Use Linux/WSL2 para instalar o runtime.':!modelPythonCompatible?'Este adaptador exige Python '+registry[modelId].nativePythonVersion+'.':!cudaValidation.compatible?cudaValidation.detail:runtime==='native'&&!nativeAdapter?'Pipeline oficial nativo ainda não foi integrado para este modelo.':runtime==='native'&&!nativeSourceInstalled?'Código-fonte oficial ainda não instalado.':runtime==='native'&&!installationCheck?.ok?'O CLI oficial não passou no preflight. Consulte installationCheck para ver os imports/dependências ausentes.':runtime==='diffusers'&&!diffusersSupported?'Não existe classe Diffusers validada para este modelo no registro atual.':runtime==='diffusers'&&!installationCheck?.ok?'A classe Diffusers ou o exportador de vídeo não passou no preflight. Consulte installationCheck.':!weights.weightsPresent?'Pesos não encontrados em '+weights.path:undefined};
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
 const runComfyUI=async input=>{
  const settings=input.comfySettings;
  if(!settings||typeof settings.workflowJson!=='string'||!settings.workflowJson.trim())throw Object.assign(new Error('Importe e salve um workflow API na página ComfyUI antes de usar este runtime.'),{status:409});
  const base=new URL(String(settings.baseUrl||'http://127.0.0.1:8188'));
  const allowedHosts=new Set(['localhost','127.0.0.1','::1']);
  const configured=process.env.MULTIAI_COMFYUI_BASE_URL;
  if(configured){if(base.origin!==new URL(configured).origin)throw Object.assign(new Error('A URL ComfyUI não corresponde a MULTIAI_COMFYUI_BASE_URL.'),{status:403});}
  else if(!allowedHosts.has(base.hostname))throw Object.assign(new Error('Por segurança, ComfyUI remoto exige configurar MULTIAI_COMFYUI_BASE_URL no backend.'),{status:403});
  if(!['http:','https:'].includes(base.protocol)||base.username||base.password)throw Object.assign(new Error('URL ComfyUI inválida.'),{status:400});
  const headers={};if(typeof settings.apiKey==='string'&&settings.apiKey.trim())headers['X-API-Key']=settings.apiKey.trim();
  let workflow;try{workflow=JSON.parse(settings.workflowJson);}catch{throw Object.assign(new Error('Workflow ComfyUI contém JSON inválido.'),{status:400});}
  if(workflow?.prompt&&typeof workflow.prompt==='object')workflow=workflow.prompt;
  const patch=(nodeId,inputName,value)=>{if(!nodeId)return;const node=workflow?.[String(nodeId)];if(!node?.inputs||!(inputName in node.inputs))throw Object.assign(new Error('Mapeamento ComfyUI inválido: nó '+nodeId+', entrada '+inputName+'.'),{status:400});node.inputs[inputName]=value;};
  patch(settings.promptNodeId,settings.promptInput||'text',input.prompt);
  const outputWidth=input.resolution==='1080p'?1920:['240p','480p'].includes(String(input.resolution).toLowerCase())?832:1280;
  const outputHeight=input.resolution==='1080p'?1080:['240p','480p'].includes(String(input.resolution).toLowerCase())?480:720;
  patch(settings.widthNodeId,settings.widthInput||'width',outputWidth);
  patch(settings.heightNodeId,settings.heightInput||'height',outputHeight);
  patch(settings.framesNodeId,settings.framesInput||'length',Math.max(16,Math.min(241,Math.round((Number(input.durationSeconds)||5)*24))));
  let uploadedImage=null;
  if(input.sourceImage){
   const match=String(input.sourceImage).match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/);
   if(!match)throw Object.assign(new Error('Imagem de referência inválida para ComfyUI.'),{status:400});
   const blob=new Blob([Buffer.from(match[2],'base64')],{type:match[1]==='jpeg'?'image/jpeg':'image/png'});
   const form=new FormData();form.append('image',blob,'multiai-reference.'+(match[1]==='jpeg'?'jpg':'png'));form.append('overwrite','true');
   const uploaded=await fetch(new URL('/upload/image',base),{method:'POST',headers,body:form});
   if(!uploaded.ok)throw Object.assign(new Error('ComfyUI falhou ao receber a imagem (HTTP '+uploaded.status+').'),{status:502});
   uploadedImage=await uploaded.json();
   patch(settings.imageNodeId,settings.imageInput||'image',uploadedImage.name);
  }
  const submitted=await fetch(new URL('/prompt',base),{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify({prompt:workflow,client_id:randomUUID()})});
  const submitBody=await submitted.json().catch(()=>({}));
  if(!submitted.ok||!submitBody.prompt_id)throw Object.assign(new Error('ComfyUI não aceitou o workflow: '+JSON.stringify(submitBody).slice(0,700)),{status:502});
  const promptId=submitBody.prompt_id;const deadline=Date.now()+30*60*1000;
  while(Date.now()<deadline){
   await new Promise(resolve=>setTimeout(resolve,2500));
   const historyResponse=await fetch(new URL('/history/'+encodeURIComponent(promptId),base),{headers});
   if(!historyResponse.ok)continue;
   const history=await historyResponse.json();const entry=history?.[promptId];if(!entry)continue;
   const status=entry.status?.status_str;
   if(status==='error'||entry.status?.messages?.some(message=>message?.[0]==='execution_error'))throw Object.assign(new Error('ComfyUI informou falha: '+JSON.stringify(entry.status?.messages||[]).slice(0,1000)),{status:502});
   if(status==='success'||entry.status?.completed){
    for(const node of Object.values(entry.outputs||{})){
     for(const file of [...(node?.videos||[]),...(node?.gifs||[])]){
      if(!file?.filename||!/\.(mp4|webm|mov|m4v)$/i.test(file.filename))continue;
      const query=new URLSearchParams({filename:file.filename,subfolder:file.subfolder||'',type:file.type||'output'});
      return {id:'comfyui-'+promptId,status:'succeeded',providerId:'local',model:input.modelId,resultUrl:new URL('/view?'+query.toString(),base).toString(),promptId,uploadedImage};
     }
    }
    throw Object.assign(new Error('Workflow terminou, mas não retornou um arquivo de vídeo.'),{status:502});
   }
  }
  throw Object.assign(new Error('Tempo limite aguardando a execução do ComfyUI. Prompt ID: '+promptId),{status:504});
 };
 const generate=async input=>{
  const {modelId,runtime}=input;
  if(runtime==='comfyui')throw Object.assign(new Error('Geração pelo runtime ComfyUI foi desativada. Use a engine nativa MultiAI/Diffusers.'),{status:410,code:'COMFYUI_RUNTIME_DEPRECATED'});
  if(runtime==='comfyui'){
   const result=await runComfyUI(input);
   if(typeof onGenerate!=='function'||!input.projectId||input.validationTest)return result;
   const remote=new URL(result.resultUrl);
   const headers={};if(typeof input.comfySettings?.apiKey==='string'&&input.comfySettings.apiKey.trim())headers['X-API-Key']=input.comfySettings.apiKey.trim();
   const response=await fetch(remote,{headers,signal:AbortSignal.timeout(30*60*1000)});
   if(!response.ok)throw Object.assign(new Error('Não foi possível baixar o MP4 concluído pelo ComfyUI (HTTP '+response.status+').'),{status:502});
   const outputDir=path.join(DATA,'outputs');await fs.mkdir(outputDir,{recursive:true});
   const output=path.join(outputDir,'comfyui-'+Date.now()+'.mp4');
   let size=0;
   const limit=new Transform({transform(chunk,encoding,callback){size+=chunk.length;if(size>250*1024*1024)return callback(Object.assign(new Error('O MP4 do ComfyUI excede o limite de 250 MiB do armazenamento central.'),{status:413}));callback(null,chunk);}});
   try{
    await pipeline(Readable.fromWeb(response.body),limit,createWriteStream(output,{flags:'wx',mode:0o600}));
    return await publishGenerated({...result,resultStorageUri:output},input,output);
   }catch(error){await fs.rm(output,{force:true});throw error;}
  }
  if(input.transitionMode)throw Object.assign(new Error('Transição com quadro inicial e final ainda não está implementada nos adaptadores offline.'),{status:400});
  if(runtime==='diffusers'&&input.mode==='image-to-video'&&modelId!=='svd'&&!registry[modelId]?.diffusersImageClass)throw Object.assign(new Error('Este modelo não declara um pipeline Diffusers imagem-para-vídeo.'),{status:400});
  if(runtime==='diffusers'&&input.mode==='text-to-video'&&modelId==='svd')throw Object.assign(new Error('Stable Video Diffusion exige uma imagem inicial.'),{status:400});
  const check=await validate({modelId,runtime});
  if(!check.ready)throw Object.assign(new Error(check.notes||'Ambiente local não está pronto. Instale o runtime e os pesos, depois valide novamente.'),{status:409});
  const checkpointVariantModels=['skyv1','skyv2','skyv3','wan21-14b','wan22-14b','ltx23','minimax-h3','pyramid','opensora'];
  if(runtime==='native'&&checkpointVariantModels.includes(modelId)&&input.modelVariant&&input.modelVariant!=='default'&&check.weights?.variant!==input.modelVariant)throw Object.assign(new Error('A variante de pesos instalada ('+(check.weights?.variant||'default')+') não corresponde à tarefa selecionada ('+modelVariant+'). Baixe e valide novamente a variante correta.'),{status:409});
  if(runtime==='diffusers'&&['cog5','cog15'].includes(modelId)){const variant=check.weights?.variant||'default';if(input.mode==='image-to-video'&&variant!=='i2v')throw Object.assign(new Error('Para CogVideoX I2V, baixe e valide primeiro a variante oficial i2v deste modelo.'),{status:409});if(input.mode!=='image-to-video'&&variant==='i2v')throw Object.assign(new Error('Os pesos instalados são da variante I2V. Selecione imagem-para-vídeo ou baixe a variante T2V.'),{status:409});}
  if(runtime==='native'){
   const adapter=path.join(ROOT,'server','local-pipelines',modelId,'pipeline.py');
   const payloadFile=path.join(DATA,'outputs','native-input-'+Date.now()+'.json');
   const outputDir=path.join(DATA,'outputs');await fs.mkdir(outputDir,{recursive:true});
   const output=path.join(outputDir,(input.validationTest?'validation-':'')+modelId+'-'+Date.now()+'.mp4');
   await fs.writeFile(payloadFile,JSON.stringify({...input,modelPath:await modelPath(modelId),sourceCodePath:path.join(DATA,'sources',modelId),outputPath:output}),{mode:0o600});
   try{await run(pythonFor('native',modelId),[path.join(ROOT,'server','local_runtime_worker.py'),'native','--adapter',adapter,'--payload-file',payloadFile]);}
   finally{await fs.unlink(payloadFile).catch(()=>{});}
   await fs.access(output);
   return publishGenerated({id:'local-'+Date.now(),status:'succeeded',resultUrl:'/api/local/videos/'+path.basename(output),resultStorageUri:output,providerId:'local',model:modelId},input,output);
  }
  const outputDir=path.join(DATA,'outputs');await fs.mkdir(outputDir,{recursive:true});
  const output=path.join(outputDir,(input.validationTest?'validation-':'')+modelId+'-'+Date.now()+'.mp4');
  const py=pythonFor('diffusers');
  const args=[path.join(ROOT,'server','local_runtime_worker.py'),'generate','--model-id',modelId,'--model-path',(await modelPath(modelId)),'--prompt',String(input.prompt||''),'--output',output,'--duration',String(Math.max(1,Math.min(20,Number(input.durationSeconds)||5))),'--width',String(input.resolution==='1080p'?1920:['240p','480p'].includes(String(input.resolution).toLowerCase())?832:1280),'--height',String(input.resolution==='1080p'?1080:['240p','480p'].includes(String(input.resolution).toLowerCase())?480:720),'--mode',input.mode==='image-to-video'?'image-to-video':'text-to-video','--seed',String(Number.isFinite(Number(input.seed))?Number(input.seed):42)];
  const diffusersOptions=input.diffusersOptions||{};
  if(runtime==='diffusers'){
   const allowedOffload=['none','model','sequential'];const allowedQuantization=['none','int8','int4','fp8'];const allowedDtype=['float16','bfloat16','float32'];
   if(!allowedOffload.includes(diffusersOptions.offload||'none')||!allowedQuantization.includes(diffusersOptions.quantization||'none')||!allowedDtype.includes(diffusersOptions.dtype||'float16')||!Array.isArray(diffusersOptions.loras||[])||(diffusersOptions.loras||[]).length>8)throw Object.assign(new Error('Configuração Diffusers inválida.'),{status:400});
   const optionsFile=path.join(DATA,'outputs','diffusers-options-'+Date.now()+'.json');await fs.writeFile(optionsFile,JSON.stringify({offload:diffusersOptions.offload||'none',quantization:diffusersOptions.quantization||'none',dtype:diffusersOptions.dtype||'float16',loras:diffusersOptions.loras||[]}),{mode:0o600});args.push('--options-file',optionsFile);input._diffusersOptionsFile=optionsFile;
  }
  if(input.validationTest)args.push('--test-mode');
  let tempImage=null;
  if(input.sourceImage){
   const match=String(input.sourceImage).match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/);
   if(!match)throw Object.assign(new Error('Imagem de origem inválida.'),{status:400});
   tempImage=path.join(DATA,'outputs','input-'+Date.now()+'.'+(match[1]==='jpeg'?'jpg':'png'));
   await fs.writeFile(tempImage,Buffer.from(match[2],'base64'),{mode:0o600});args.push('--image-path',tempImage);
  }
  try{await run(py,args,{timeout:0});}finally{if(tempImage)await fs.unlink(tempImage).catch(()=>{});if(input._diffusersOptionsFile)await fs.unlink(input._diffusersOptionsFile).catch(()=>{});}
  return publishGenerated({id:'local-'+Date.now(),status:'succeeded',resultUrl:'/api/local/videos/'+path.basename(output),resultStorageUri:output,providerId:'local',model:modelId},input,output);
 };
 const testGeneration=async({modelId,runtime,sourceImage,sourceVideo,sourceAudio,referenceImages,comfySettings,modelVariant})=>{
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
  const input={modelId,runtime,modelVariant,mode:sourceImage?'image-to-video':'text-to-video',sourceImage:sourceImage||undefined,sourceVideo:sourceVideo||undefined,sourceAudio:sourceAudio||undefined,referenceImages:Array.isArray(referenceImages)?referenceImages:undefined,comfySettings,prompt:'A cinematic validation shot: a red vintage car drives slowly along a quiet tree-lined road at golden hour, stable camera, natural motion, consistent lighting.',durationSeconds:1,resolution:'480p',seed:42,testMode:true,validationTest:true};
  const generated=await generate(input);
  let outputPath=generated.resultStorageUri;
  let resultUrl=generated.resultUrl;
  if(runtime==='comfyui'){
   const remoteUrl=new URL(generated.resultUrl);
   const baseUrl=new URL(String(comfySettings?.baseUrl||'http://127.0.0.1:8188'));
   if(remoteUrl.origin!==baseUrl.origin)throw Object.assign(new Error('O vídeo retornado pelo ComfyUI não pertence ao servidor configurado.'),{status:502});
   if(!/\.mp4$/i.test(remoteUrl.searchParams.get('filename')||''))throw Object.assign(new Error('Para validar o ComfyUI, configure o nó de saída para produzir MP4.'),{status:409});
   const response=await fetch(remoteUrl,{headers:comfySettings?.apiKey?{'X-API-Key':String(comfySettings.apiKey)}:{}});
   if(!response.ok)throw Object.assign(new Error('Não foi possível baixar o vídeo de teste do ComfyUI (HTTP '+response.status+').'),{status:502});
   const declaredSize=Number(response.headers.get('content-length')||0);
   if(declaredSize>256*1024*1024)throw Object.assign(new Error('O vídeo de teste do ComfyUI excede o limite de 256 MiB.'),{status:413});
   const bytes=Buffer.from(await response.arrayBuffer());
   if(bytes.length>256*1024*1024)throw Object.assign(new Error('O vídeo de teste do ComfyUI excede o limite de 256 MiB.'),{status:413});
   const outputDir=path.join(DATA,'outputs');await fs.mkdir(outputDir,{recursive:true});
   outputPath=path.join(outputDir,'validation-comfyui-'+modelId+'-'+Date.now()+'.mp4');
   await fs.writeFile(outputPath,bytes,{mode:0o600});
   resultUrl='/api/local/videos/'+path.basename(outputPath);
  }
  const py=runtime==='comfyui'?PYTHON:pythonFor(runtime,runtime==='native'?modelId:undefined);
  const {stdout}=await run(py,[path.join(ROOT,'server','local_runtime_worker.py'),'verify-video','--video',outputPath],{timeout:0});
  const verification=JSON.parse(stdout);const {path:verifiedPath,...verificationSummary}=verification;
  const report={status:'passed',modelId,runtime,generatedAt:new Date().toISOString(),installationCheck:runtime!=='comfyui'?(await validate({modelId,runtime})).installationCheck:undefined,verification:verificationSummary,resultUrl};
  const reportDir=path.join(DATA,'outputs','validation-reports');await fs.mkdir(reportDir,{recursive:true});
  await fs.writeFile(path.join(reportDir,modelId+'-latest-validation.json'),JSON.stringify(report,null,2),{mode:0o600});
  const tests=(await fs.readdir(path.join(DATA,'outputs'))).filter(name=>name.startsWith('validation-'+modelId+'-')&&name.endsWith('.mp4')).sort();
  for(const stale of tests.slice(0,Math.max(0,tests.length-3)))await fs.unlink(path.join(DATA,'outputs',stale)).catch(()=>{});
  return report;
 };
 const listLoras=async modelId=>{
  if(!SAFE_ID.test(String(modelId||''))||!registry[modelId]?.runtime.includes('diffusers'))throw Object.assign(new Error('Modelo Diffusers inválido.'),{status:400});
  const dir=path.join(await modelPath(modelId),'loras');let entries=[];try{entries=await fs.readdir(dir,{withFileTypes:true});}catch(error){if(error.code!=='ENOENT')throw error;}
  const files=[];for(const entry of entries){if(!entry.isFile()||!/^[-A-Za-z0-9_.]+\.(safetensors|bin)$/i.test(entry.name))continue;const full=path.join(dir,entry.name);const stat=await fs.stat(full);files.push({name:entry.name,sizeBytes:stat.size,sha256:await hashFile(full)});}
  return {modelId,files};
 };
 const saveLora=async input=>{
  const modelId=String(input.modelId||'');const filename=String(input.filename||'');const data=String(input.data||'');
  if(!SAFE_ID.test(modelId)||!registry[modelId]?.runtime.includes('diffusers'))throw Object.assign(new Error('Modelo Diffusers inválido.'),{status:400});
  if(!/^[-A-Za-z0-9_.]+\.(safetensors|bin)$/i.test(filename)||filename==='.'||filename==='..')throw Object.assign(new Error('Nome de LoRA inválido. Use .safetensors ou .bin.'),{status:400});
  const match=data.match(/^data:application\/(?:octet-stream|x-pytorch|x-safetensors);base64,([A-Za-z0-9+/=]+)$/)||data.match(/^data:application\/vnd\.safetensors;base64,([A-Za-z0-9+/=]+)$/)||data.match(/^data:;base64,([A-Za-z0-9+/=]+)$/);
  if(!match)throw Object.assign(new Error('Arquivo LoRA deve ser enviado em base64 com MIME binário válido.'),{status:400});
  const bytes=Buffer.from(match[1],'base64');if(!bytes.length||bytes.length>128*1024*1024)throw Object.assign(new Error('LoRA deve ter entre 1 byte e 128 MiB neste upload.'),{status:413});
  if(bytes.toString('base64').replace(/=+$/,'')!==match[1].replace(/=+$/,''))throw Object.assign(new Error('Base64 de LoRA inválido.'),{status:400});
  const dir=path.join(await modelPath(modelId),'loras');await fs.mkdir(dir,{recursive:true,mode:0o700});
  const target=path.join(dir,filename);const temp=target+'.'+process.pid+'.'+Date.now()+'.tmp';
  await fs.writeFile(temp,bytes,{flag:'wx',mode:0o600});await fs.rename(temp,target);
  return {modelId,name:filename,sizeBytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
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
  if(!['none','model','sequential'].includes(options.offload||'none')||!['none','int4','int8'].includes(options.quantization||'none')||!['float16','bfloat16','float32'].includes(options.dtype||'float16')||!['auto','cpu','cuda'].includes(options.device||'auto'))throw Object.assign(new Error('Opções Diffusers inválidas.'),{status:400});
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
  const py=pythonFor('diffusers');try{await fs.access(py);}catch{return {installed:false,ready:false,reason:'Instale primeiro o ambiente Diffusers.',modelId};}
  const args=[path.join(ROOT,'server','local_runtime_worker.py'),'manager-diagnostics','--model-id',modelId,'--dtype',String(input.dtype||'float16'),'--quantization',String(input.quantization||'none')];
  if(input.includeEstimate!==false)args.push('--model-path',await modelPath(modelId),'--width',String(Math.max(64,Math.min(4096,Number(input.width)||1280))),'--height',String(Math.max(64,Math.min(4096,Number(input.height)||720))),'--frames',String(Math.max(1,Math.min(256,Number(input.frames)||49))));
  try{const result=await run(py,args,{timeout:0});return {installed:true,ready:true,...JSON.parse(result.stdout)};}
  catch(error){return {installed:true,ready:false,modelId,error:error.message};}
 };
 const handle=async(req,res,url,io)=>{
  if(url.pathname==='/api/local-ai/diffusers/manager'&&req.method==='GET'){try{return io.send(res,200,await diffusersDiagnostics({modelId:url.searchParams.get('modelId'),dtype:url.searchParams.get('dtype'),quantization:url.searchParams.get('quantization'),width:url.searchParams.get('width'),height:url.searchParams.get('height'),frames:url.searchParams.get('frames')}));}catch(e){return io.send(res,e.status||500,{error:e.message||'Diagnóstico Diffusers falhou.'});}}
  if(url.pathname==='/api/local-ai/diffusers/config'&&req.method==='GET'){try{return io.send(res,200,{config:await readDiffusersConfig(url.searchParams.get('projectId'),url.searchParams.get('modelId'))});}catch(e){return io.send(res,e.status||500,{error:e.message||'Falha ao ler configuração Diffusers.'});}}
  if(url.pathname==='/api/local-ai/diffusers/config'&&req.method==='PUT'){try{return io.send(res,200,{result:await saveDiffusersConfig(await io.readJson(req,32768))});}catch(e){return io.send(res,e.status||500,{error:e.message||'Falha ao salvar configuração Diffusers.'});}}
  if(url.pathname==='/api/local-ai/loras'&&req.method==='GET'){try{return io.send(res,200,await listLoras(url.searchParams.get('modelId')));}catch(e){return io.send(res,e.status||500,{error:e.message||'Falha ao listar LoRAs.'});}}
  if(url.pathname==='/api/local-ai/loras'&&req.method==='POST'){try{return io.send(res,201,{result:await saveLora(await io.readJson(req,180*1024*1024))});}catch(e){return io.send(res,e.status||500,{error:e.message||'Falha ao salvar LoRA.'});}}
  if(url.pathname==='/api/local-ai/status'&&req.method==='GET'){await ensureDirs();const runtimes=await Promise.all(['diffusers'].map(inspect));const nativeModels=await Promise.all(Object.keys(registry).filter(id=>registry[id].native).map(async modelId=>({modelId,...await inspect('native',modelId)})));return io.send(res,200,{runtimes,nativeModels,models:registry});}
  if(url.pathname==='/api/local-ai/install'&&req.method==='POST'){const input=await io.readJson(req,4096);try{return io.send(res,200,{result:await install(input.runtime,input.modelId)});}catch(e){return io.send(res,e.status||500,{error:e.message||'Instalação falhou.'});}}
  if(url.pathname==='/api/local-ai/test-generation'&&req.method==='POST'){const input=await io.readJson(req,36*1024*1024);try{return io.send(res,200,{result:await testGeneration(input)});}catch(e){return io.send(res,e.status||500,{error:e.message||'Geração real de validação falhou.'});}}
  if(url.pathname==='/api/local-ai/validate'&&req.method==='POST'){const input=await io.readJson(req,4096);try{return io.send(res,200,{result:await validate(input)});}catch(e){return io.send(res,e.status||500,{error:e.message||'Validação falhou.'});}}
  if(url.pathname==='/api/local-ai/pin-model'&&req.method==='POST'){const input=await io.readJson(req,4096);try{return io.send(res,200,{result:await pinModel(input)});}catch(e){return io.send(res,e.status||500,{error:e.message||'Falha ao registrar versão dos pesos.'});}}
  if(url.pathname==='/api/local-ai/models'&&req.method==='GET'){const results=await Promise.all(Object.keys(registry).map(async id=>({id,...await verifyWeights(id)})));return io.send(res,200,{models:results,modelsRoot:MODELS});}
  return false;
 };
 return {handle,install,validate,generate,inspect,pinModel};
}

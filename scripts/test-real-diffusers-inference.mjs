import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createPythonRuntimeManager } from '../server/python-runtime-manager.mjs';
import { createResourceManager } from '../server/resource-manager.mjs';

const root=process.cwd();
const modelsRoot=path.resolve(process.env.MULTIAI_MODELS_ROOT||path.join(root,'data','models'));
const modelPath=String(process.env.MULTIAI_REAL_INFERENCE_MODEL_PATH||'').trim();
if(!modelPath)throw new Error('Configure MULTIAI_REAL_INFERENCE_MODEL_PATH com um checkpoint local dentro de data/models.');
const modelId=String(process.env.MULTIAI_REAL_INFERENCE_MODEL_ID||path.basename(modelPath)).trim();
const imagePath=String(process.env.MULTIAI_REAL_INFERENCE_IMAGE_PATH||'').trim();
if(modelId==='svd'&&!imagePath)throw new Error('Stable Video Diffusion exige MULTIAI_REAL_INFERENCE_IMAGE_PATH.');
const prompt=String(process.env.MULTIAI_REAL_INFERENCE_PROMPT||'A cinematic tracking shot through a quiet futuristic city at dawn.').trim();
const resourceManager=createResourceManager();
const runtime=createPythonRuntimeManager({projectRoot:root,modelsRoot,resourceManager});
let state=await runtime.detect();
if(!state.compatible)state=await runtime.provision();
if(!state.compatible)throw new Error('O ambiente Python/PyTorch/Diffusers não passou na validação de compatibilidade.');;
const expectedDevice=String(process.env.MULTIAI_EXPECTED_DEVICE||'').toLowerCase();;
const requestedDevice=String(process.env.MULTIAI_REAL_INFERENCE_DEVICE||'auto').toLowerCase();;
if(expectedDevice&&!['cuda','mps'].includes(expectedDevice))throw new Error('MULTIAI_EXPECTED_DEVICE deve ser cuda ou mps.');;
if(expectedDevice==='cuda'&&!state.selected?.cuda?.available)throw new Error('Runner da matriz exige CUDA real, mas torch.cuda.is_available() retornou false.');;
if(expectedDevice==='mps'&&!state.selected?.mps?.available)throw new Error('Runner da matriz exige Apple MPS real, mas torch.backends.mps.is_available() retornou false.');;
if(expectedDevice&&requestedDevice!=='auto'&&requestedDevice!==expectedDevice)throw new Error('Dispositivo solicitado '+requestedDevice+' diverge do hardware esperado '+expectedDevice+'.');
let result;
let snapshotDuring=null;
let snapshotAfter=null;
try{
 result=await runtime.invoke('generate_video',{
  modelPath,modelId,prompt,imagePath:imagePath||undefined,
  device:expectedDevice||process.env.MULTIAI_REAL_INFERENCE_DEVICE||'auto',
  offload:process.env.MULTIAI_REAL_INFERENCE_OFFLOAD||'none',
  width:720,height:480,frames:8,fps:8,steps:4,guidanceScale:5,seed:2026,
  scheduler:'euler'
 },{timeout:6*60*60*1000});
 snapshotDuring=await resourceManager.snapshot();
}finally{
 await runtime.unload().catch(()=>{});
 snapshotAfter=await resourceManager.snapshot();
}
const output=path.resolve(String(result.path||''));
await fs.access(output);
const probe=spawnSync('ffprobe',['-v','error','-count_frames','-select_streams','v:0','-show_entries','stream=width,height,nb_read_frames','-of','json',output],{encoding:'utf8',timeout:30000});
if(probe.error)throw probe.error;
if(probe.status!==0)throw new Error('ffprobe não conseguiu validar o vídeo: '+String(probe.stderr||'').slice(-1000));
const stream=JSON.parse(probe.stdout).streams?.[0];
const frameCount=Number(stream?.nb_read_frames),width=Number(stream?.width),height=Number(stream?.height);
if(!stream||!Number.isFinite(width)||!Number.isFinite(height)||!Number.isFinite(frameCount)||width<=0||height<=0||frameCount<1)throw new Error('O resultado de inferência não contém um stream de vídeo válido.');
if((snapshotAfter?.reservations?.length||0)!==0)throw new Error('Vazamento de reserva detectado após unload Diffusers: '+snapshotAfter.reservations.length);
process.stdout.write(JSON.stringify({ok:true,platform:process.platform,arch:process.arch,python:state.selected?.python,torch:state.selected?.torch,cuda:state.selected?.cuda,mps:state.selected?.mps,modelId,output,width,height,frames:frameCount,pipelineClass:result.pipelineClass,device:result.device,resourcesDuring:snapshotDuring,resourcesAfter:snapshotAfter})+'\n');

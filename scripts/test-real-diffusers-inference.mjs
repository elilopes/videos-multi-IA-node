import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createPythonRuntimeManager } from '../server/python-runtime-manager.mjs';
import { createResourceManager } from '../server/resource-manager.mjs';
import { collectHostMemoryTelemetry } from '../server/memory-telemetry.mjs';

const root=process.cwd();
const modelsRoot=path.resolve(process.env.MULTIAI_MODELS_ROOT||path.join(root,'data','models'));
const modelPath=String(process.env.MULTIAI_REAL_INFERENCE_MODEL_PATH||'').trim();
if(!modelPath)throw new Error('Configure MULTIAI_REAL_INFERENCE_MODEL_PATH com um checkpoint local dentro de data/models.');
const modelId=String(process.env.MULTIAI_REAL_INFERENCE_MODEL_ID||path.basename(modelPath)).trim();
const imagePath=String(process.env.MULTIAI_REAL_INFERENCE_IMAGE_PATH||'').trim();
if(modelId==='svd'&&!imagePath)throw new Error('Stable Video Diffusion exige MULTIAI_REAL_INFERENCE_IMAGE_PATH.');
const prompt=String(process.env.MULTIAI_REAL_INFERENCE_PROMPT||'A cinematic tracking shot through a quiet futuristic city at dawn.').trim();
const resourceManager=createResourceManager({telemetry:()=>collectHostMemoryTelemetry()});
const runtime=createPythonRuntimeManager({projectRoot:root,modelsRoot,resourceManager});
let state=await runtime.detect();
if(!state.compatible)state=await runtime.provision();
if(!state.compatible)throw new Error('O ambiente Python/PyTorch/Diffusers não passou na validação de compatibilidade.');
const expectedDevice=String(process.env.MULTIAI_EXPECTED_DEVICE||'').toLowerCase();
const baseExpected=expectedDevice.includes(':')?expectedDevice.split(':',1)[0]:expectedDevice;
const requestedDevice=String(process.env.MULTIAI_REAL_INFERENCE_DEVICE||'auto').toLowerCase();
const baseRequested=requestedDevice.includes(':')?requestedDevice.split(':',1)[0]:requestedDevice;
const allowedBackends=['cuda','rocm','xpu','directml','mps','cpu'];
if(baseExpected&&!allowedBackends.includes(baseExpected))throw new Error('MULTIAI_EXPECTED_DEVICE deve ser cuda, rocm, xpu, directml, mps ou cpu.');
if(baseExpected&&baseExpected!=='cpu'&&!state.selected?.[baseExpected]?.available)throw new Error(`Runner da matriz exige ${baseExpected.toUpperCase()} real, mas o acelerador não está disponível no PyTorch.`);
if(baseExpected&&requestedDevice!=='auto'&&baseRequested!==baseExpected)throw new Error('Dispositivo solicitado '+requestedDevice+' diverge do hardware esperado '+expectedDevice+'.');
let result;
let snapshotDuring=null;
let snapshotAfter=null;
const targetDevice=expectedDevice||process.env.MULTIAI_REAL_INFERENCE_DEVICE||'auto';
try{
 result=await runtime.invoke('generate_video',{
  modelPath,modelId,prompt,imagePath:imagePath||undefined,
  device:targetDevice,
  dtype:baseExpected==='cpu'?'float32':(process.env.MULTIAI_REAL_INFERENCE_DTYPE||undefined),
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
const hostTelemetry=await collectHostMemoryTelemetry().catch(()=>null);
const report={
 suite:'real-diffusers-inference',
 status:'passed',
 verified:true,
 executedAt:new Date().toISOString(),
 ok:true,
 platform:process.platform,
 arch:process.arch,
 python:state.selected?.python,
 torch:state.selected?.torch,
 diffusers:state.selected?.diffusers||null,
 cuda:state.selected?.cuda,
 rocm:state.selected?.rocm,
 xpu:state.selected?.xpu,
 directml:state.selected?.directml,
 mps:state.selected?.mps,
 hostGpu:hostTelemetry?.gpu||null,
 modelId,
 task:imagePath?'image-to-video':'text-to-video',
 output,
 width,
 height,
 frames:frameCount,
 pipelineClass:result.pipelineClass,
 device:result.device,
 resourcesDuring:snapshotDuring,
 resourcesAfter:snapshotAfter
};
if(process.env.MULTIAI_WRITE_VALIDATION_REPORT==='1'){
 const reportDir=path.resolve(process.env.MULTIAI_VALIDATION_REPORT_DIR||path.join(root,'data','local-ai','outputs','validation-reports'));
 await fs.mkdir(reportDir,{recursive:true});
 const backendName=String(result.device||baseExpected||'cpu').split(':')[0];
 await fs.writeFile(path.join(reportDir,`accelerator-${backendName}-latest-validation.json`),JSON.stringify(report,null,2),{mode:0o600});
}
process.stdout.write(JSON.stringify(report)+'\n');

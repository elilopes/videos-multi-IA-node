import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';

const SAFE_ID=/^[a-zA-Z0-9_-]{1,128}$/;
const run=(command,args,timeout=120000)=>new Promise((resolve,reject)=>{
 const child=spawn(command,args,{windowsHide:true,stdio:['ignore','pipe','pipe']});let stdout='',stderr='';
 const timer=setTimeout(()=>{child.kill('SIGKILL');reject(Object.assign(new Error('Processamento excedeu o tempo limite.'),{status:504}));},timeout);
 child.stdout.on('data',chunk=>stdout+=chunk);child.stderr.on('data',chunk=>stderr+=chunk);
 child.on('error',error=>{clearTimeout(timer);reject(error);});
 child.on('close',code=>{clearTimeout(timer);code===0?resolve({stdout,stderr}):reject(Object.assign(new Error((stderr||stdout||'Comando terminou com código '+code).slice(-4000)),{status:422}));});
});
const bad=(message,status=400)=>Object.assign(new Error(message),{status});
async function probe(file){
 const {stdout}=await run(process.env.FFPROBE_PATH||'ffprobe',['-v','error','-show_entries','format=duration:stream=codec_type,width,height,avg_frame_rate','-of','json',file],60000);
 const data=JSON.parse(stdout),streams=data.streams||[],video=streams.find(item=>item.codec_type==='video');
 if(!video||!(Number(data.format?.duration)>0))throw bad('O arquivo não contém um vídeo válido.',422);
 const [n,d]=String(video.avg_frame_rate||'30/1').split('/').map(Number);
 return {duration:Number(data.format.duration),width:Number(video.width),height:Number(video.height),fps:d>0&&n/d>0?Math.min(60,Math.max(1,n/d)):30,audio:streams.some(item=>item.codec_type==='audio')};
}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

/**
 * AI image-to-image restoration for video frames.
 * This deliberately uses a diffusion checkpoint + VAE + KSampler, not FFmpeg
 * image filters, CSS, sharpening kernels, or a super-resolution model.
 */
export function createVideoAIEnhancementService({objectStorage,outputDir,resolveComfyUIEndpoint,rememberComfyUIPrompt,rememberComfyUIHistory}){
 const root=path.resolve(outputDir);
 const baseUrl=()=>String(process.env.MULTIAI_COMFYUI_INTERNAL_URL||process.env.MULTIAI_COMFYUI_URL||'http://127.0.0.1:8189').replace(/\/+$/,'');
 const responseBases=new WeakMap();
 const request=async(requestPath,options={})=>{
  const base=typeof resolveComfyUIEndpoint==='function'?await resolveComfyUIEndpoint(requestPath):baseUrl();
  const url=base+requestPath;
  const response=await fetch(url,{...options,signal:AbortSignal.timeout(options.timeout||30000)});
  if(!response.ok)throw bad('ComfyUI respondeu HTTP '+response.status+' em '+new URL(url).pathname+'.',response.status===404?503:502);
  responseBases.set(response,base);
  return response;
 };
 const status=async()=>{
  try{
   const [stats,models]=await Promise.all([request('/system_stats'),request('/models/checkpoints')]);
   const system=await stats.json(),available=await models.json();
   return {available:true,baseUrl:responseBases.get(stats)||baseUrl(),models:Array.isArray(available)?available:[],device:system?.devices?.[0]?.name||null,method:'AI image-to-image diffusion restoration (CheckpointLoaderSimple + VAEEncode + KSampler + VAEDecode)'};
  }catch(error){return {available:false,baseUrl:baseUrl(),models:[],error:String(error.message||error),method:'AI image-to-image diffusion restoration (ComfyUI)'};}
 };
 const enhance=async input=>{
  const projectId=String(input?.projectId||''),objectId=String(input?.objectId||''),model=String(input?.model||''),strength=String(input?.strength||'balanced');
  if(!SAFE_ID.test(projectId)||!SAFE_ID.test(objectId))throw bad('projectId ou objectId inválido.');
  if(!model||model.length>200||/[\r\n]/.test(model))throw bad('Selecione um checkpoint de difusão disponível no ComfyUI.');
  if(!['subtle','balanced','strong'].includes(strength))throw bad('Intensidade de restauração IA inválida.');
  const denoise={subtle:0.16,balanced:0.23,strong:0.30}[strength];
  const info=await status();if(!info.available)throw bad('ComfyUI indisponível. Inicie o ComfyUI e instale um checkpoint de difusão compatível. '+(info.error||''));
  if(!info.models.includes(model))throw bad('O checkpoint '+model+' não está instalado em ComfyUI/models/checkpoints.');
  const source=await objectStorage.get(projectId,objectId),metadata=await probe(source.path);
  if(metadata.duration>180)throw bad('A edição automática por IA aceita até 3 minutos por operação para controlar o tempo de inferência.',413);
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'multiai-ai-enhancement-')),framesIn=path.join(temp,'input'),framesOut=path.join(temp,'output');
  await fs.mkdir(framesIn);await fs.mkdir(framesOut);
  try{
   await run(process.env.FFMPEG_PATH||'ffmpeg',['-hide_banner','-v','error','-i',source.path,'-map','0:v:0','-vsync','0',path.join(framesIn,'frame-%08d.png')],Math.max(120000,metadata.duration*3000));
   const names=(await fs.readdir(framesIn)).filter(name=>/^frame-\d+\.png$/i.test(name)).sort();
   if(!names.length||names.length>5400)throw bad('Quantidade de frames inválida para edição automática por IA.',413);
   const clientId=randomUUID(),seed=Number(BigInt('0x'+randomUUID().replace(/-/g,'').slice(0,12))%BigInt(2147483647));
   const positive='Perform a careful professional image restoration and natural video color correction on this exact frame. Analyze the actual image and correct only defects that are present: improve exposure and brightness when needed, recover visible shadow and highlight detail, balance contrast, correct white balance and color casts, improve natural color fidelity and lighting, restore realistic saturation, recover fine texture and perceived definition, and improve natural edge clarity without halos. Preserve the exact scene, objects, people, faces, identity, anatomy, clothing, background, camera framing, geometry, text, and all original content. Keep skin tones realistic, gradients smooth, and the result photorealistic. Do not stylize or invent details.';
   const negative='changed identity, different face, altered anatomy, extra fingers, changed objects, changed background, changed composition, crop, zoom, invented objects, text changes, watermark, illustration, painting, cartoon, oversaturated colors, unnatural skin, excessive contrast, clipped highlights, crushed blacks, halos, ringing, oversharpening, plastic texture, heavy denoising, artifacts, banding, flicker-like details';
   for(let index=0;index<names.length;index++){
    const filename=names[index],form=new FormData();form.append('image',new Blob([await fs.readFile(path.join(framesIn,filename))],{type:'image/png'}),filename);form.append('overwrite','true');
    const uploaded=await request('/upload/image',{method:'POST',body:form,timeout:120000}),uploadData=await uploaded.json();
    const prompt={
     '1':{class_type:'LoadImage',inputs:{image:uploadData.name}},
     '2':{class_type:'CheckpointLoaderSimple',inputs:{ckpt_name:model}},
     '3':{class_type:'CLIPTextEncode',inputs:{text:positive,clip:['2',1]}},
     '4':{class_type:'CLIPTextEncode',inputs:{text:negative,clip:['2',1]}},
     '5':{class_type:'VAEEncode',inputs:{pixels:['1',0],vae:['2',2]}},
     '6':{class_type:'KSampler',inputs:{seed,steps:20,cfg:4,sampler_name:'dpmpp_2m',scheduler:'karras',denoise}},
     '7':{class_type:'VAEDecode',inputs:{samples:['6',0],vae:['2',2]}},
     '8':{class_type:'SaveImage',inputs:{images:['7',0],filename_prefix:'MultiAI_AI_Enhanced'}}
    };
    prompt['6'].inputs.model=['2',0];prompt['6'].inputs.positive=['3',0];prompt['6'].inputs.negative=['4',0];prompt['6'].inputs.latent_image=['5',0];
    const queued=await request('/prompt',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({prompt,client_id:clientId}),timeout:30000});
    const queueData=await queued.json();if(queueData.error||!queueData.prompt_id)throw bad('ComfyUI não aceitou o workflow de edição automática: '+JSON.stringify(queueData.error||queueData),502);const submissionEndpoint=responseBases.get(queued)||baseUrl();if(typeof rememberComfyUIPrompt==='function')await rememberComfyUIPrompt(queueData.prompt_id,submissionEndpoint);
    let history=null,finished=false;
    for(let attempt=0;attempt<900;attempt++){await delay(1000);const response=await request('/history/'+queueData.prompt_id,{timeout:30000});const data=await response.json();history=data?.[queueData.prompt_id];if(history?.status?.status_str==='error')throw bad('Falha de inferência IA no frame '+(index+1)+': '+JSON.stringify(history.status.messages||[]).slice(0,1200),422);if(history?.outputs?.['8']?.images?.length){if(typeof rememberComfyUIHistory==='function')await rememberComfyUIHistory(queueData.prompt_id,responseBases.get(response)||submissionEndpoint,JSON.stringify(data));finished=true;break;}}
    if(!finished)throw bad('Tempo limite aguardando a edição IA do frame '+(index+1)+'.',504);
    const imageInfo=history.outputs['8'].images[0],query=new URLSearchParams({filename:imageInfo.filename,subfolder:imageInfo.subfolder||'',type:imageInfo.type||'output'});
    const imageResponse=await request('/view?'+query.toString(),{timeout:120000}),bytes=Buffer.from(await imageResponse.arrayBuffer());
    if(bytes.length<1024)throw bad('ComfyUI retornou um frame de saída inválido.',422);
    await fs.writeFile(path.join(framesOut,filename),bytes);
   }
   const output=path.join(temp,'ai-enhanced.mp4');
   await run(process.env.FFMPEG_PATH||'ffmpeg',['-hide_banner','-y','-v','error','-framerate',String(metadata.fps),'-start_number','1','-i',path.join(framesOut,'frame-%08d.png'),'-i',source.path,'-map','0:v:0','-map','1:a?','-c:v','libx264','-preset','medium','-crf','18','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-shortest','-movflags','+faststart',output],Math.max(180000,metadata.duration*6000));
   const resultInfo=await probe(output);
   if(resultInfo.width!==metadata.width||resultInfo.height!==metadata.height)throw bad('A edição IA alterou a resolução do vídeo. O resultado foi rejeitado para preservar as dimensões originais.',422);
   const id=randomUUID(),stat=await fs.stat(output);
   const stored=await objectStorage.put(createReadStream(output),{projectId,objectId:id,filename:'ai-enhanced-'+id+'.mp4',mimeType:'video/mp4'});
   return {id,objectId:stored.id,filename:'ai-enhanced-'+id+'.mp4',storageUrl:'/api/storage/objects/'+stored.id+'?projectId='+encodeURIComponent(projectId),method:'diffusion-image-to-image-restoration',model,strength,denoise,framesProcessed:names.length,source:{width:metadata.width,height:metadata.height},output:{width:resultInfo.width,height:resultInfo.height},durationSeconds:resultInfo.duration,audioPreserved:metadata.audio,sizeBytes:stat.size,changes:['exposure-and-brightness','contrast','white-balance-and-color','lighting','natural-sharpness','saturation','fine-detail-and-definition']};
  }finally{await fs.rm(temp,{recursive:true,force:true});}
 };
 return {status,enhance};
}

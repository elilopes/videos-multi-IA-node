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
export function createVideoAIUpscalingService({objectStorage,outputDir}){
 const root=path.resolve(outputDir);
 const baseUrl=()=>String(process.env.MULTIAI_COMFYUI_URL||'http://127.0.0.1:8188').replace(/\/+$/,'');
 const request=async(url,options={})=>{const response=await fetch(url,{...options,signal:AbortSignal.timeout(options.timeout||30000)});if(!response.ok)throw bad('ComfyUI respondeu HTTP '+response.status+' em '+new URL(url).pathname+'.',response.status===404?503:502);return response;};
 const status=async()=>{
  try{const [stats,models]=await Promise.all([request(baseUrl()+'/system_stats'),request(baseUrl()+'/models/upscale_models')]);const system=await stats.json(),available=await models.json();return {available:true,baseUrl:baseUrl(),models:Array.isArray(available)?available:[],device:system?.devices?.[0]?.name||null,method:'ComfyUI UpscaleModelLoader + ImageUpscaleWithModel (super-resolução neural)'};}
  catch(error){return {available:false,baseUrl:baseUrl(),models:[],error:String(error.message||error),method:'ComfyUI UpscaleModelLoader + ImageUpscaleWithModel (super-resolução neural)'};}
 };
 const upscale=async input=>{
  const projectId=String(input?.projectId||''),objectId=String(input?.objectId||''),model=String(input?.model||'');
  if(!SAFE_ID.test(projectId)||!SAFE_ID.test(objectId))throw bad('projectId ou objectId inválido.');
  if(!model||model.length>160||/[\\r\\n]/.test(model))throw bad('Selecione um modelo de super-resolução disponível no ComfyUI.');
  const info=await status();if(!info.available)throw bad('ComfyUI indisponível. Inicie o ComfyUI e instale um modelo de upscaling neural. '+(info.error||''));
  if(!info.models.includes(model))throw bad('O modelo '+model+' não está instalado em ComfyUI/models/upscale_models.');
  const source=await objectStorage.get(projectId,objectId),metadata=await probe(source.path);
  if(metadata.duration>300)throw bad('O upscaling de vídeo aceita até 5 minutos por operação para controlar o consumo de GPU.',413);
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'multiai-ai-upscale-')),framesIn=path.join(temp,'input'),framesOut=path.join(temp,'output');
  await fs.mkdir(framesIn);await fs.mkdir(framesOut);
  try{
   await run(process.env.FFMPEG_PATH||'ffmpeg',['-hide_banner','-v','error','-i',source.path,'-map','0:v:0','-vsync','0',path.join(framesIn,'frame-%08d.png')],Math.max(120000,metadata.duration*3000));
   const names=(await fs.readdir(framesIn)).filter(name=>/^frame-\\d+\\.png$/i.test(name)).sort();
   if(!names.length||names.length>9000)throw bad('Quantidade de frames inválida para upscaling.',413);
   const clientId=randomUUID(),origin=baseUrl();
   for(let index=0;index<names.length;index++){
    const form=new FormData();form.append('image',new Blob([await fs.readFile(path.join(framesIn,names[index]))],{type:'image/png'}),names[index]);form.append('overwrite','true');
    const uploaded=await request(origin+'/upload/image',{method:'POST',body:form,timeout:120000});const uploadData=await uploaded.json();
    const prompt={
     '1':{class_type:'LoadImage',inputs:{image:uploadData.name}},
     '2':{class_type:'UpscaleModelLoader',inputs:{model_name:model}},
     '3':{class_type:'ImageUpscaleWithModel',inputs:{upscale_model:['2',0],image:['1',0]}},
     '4':{class_type:'SaveImage',inputs:{images:['3',0],filename_prefix:'MultiAI_AI_Upscale'}}
    };
    const queued=await request(origin+'/prompt',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({prompt,client_id:clientId}),timeout:30000});
    const queueData=await queued.json();if(queueData.error||!queueData.prompt_id)throw bad('ComfyUI não aceitou o workflow de super-resolução: '+JSON.stringify(queueData.error||queueData),502);
    let history=null,finished=false;
    for(let attempt=0;attempt<900;attempt++){await delay(1000);const response=await request(origin+'/history/'+queueData.prompt_id,{timeout:30000});const data=await response.json();history=data?.[queueData.prompt_id];if(history?.status?.status_str==='error')throw bad('Falha de inferência do modelo IA no frame '+(index+1)+': '+JSON.stringify(history.status.messages||[]).slice(0,1200),422);if(history?.outputs?.['4']?.images?.length){finished=true;break;}}
    if(!finished)throw bad('Tempo limite aguardando inferência IA no frame '+(index+1)+'.',504);
    const imageInfo=history.outputs['4'].images[0],query=new URLSearchParams({filename:imageInfo.filename,subfolder:imageInfo.subfolder||'',type:imageInfo.type||'output'});
    const imageResponse=await request(origin+'/view?'+query.toString(),{timeout:120000}),bytes=Buffer.from(await imageResponse.arrayBuffer());
    if(bytes.length<1024)throw bad('ComfyUI retornou um frame de saída inválido.',422);
    await fs.writeFile(path.join(framesOut,names[index]),bytes);
   }
   const output=path.join(temp,'upscaled.mp4');
   await run(process.env.FFMPEG_PATH||'ffmpeg',['-hide_banner','-y','-v','error','-framerate',String(metadata.fps),'-start_number','1','-i',path.join(framesOut,'frame-%08d.png'),'-i',source.path,'-map','0:v:0','-map','1:a?','-c:v','libx264','-preset','medium','-crf','18','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-shortest','-movflags','+faststart',output],Math.max(180000,metadata.duration*6000));
   const resultInfo=await probe(output);if(resultInfo.width<=metadata.width||resultInfo.height<=metadata.height)throw bad('O modelo concluiu, mas não aumentou as dimensões do vídeo. Verifique o modelo escolhido.',422);
   const id=randomUUID(),stat=await fs.stat(output);
   const stored=await objectStorage.put(createReadStream(output),{projectId,objectId:id,filename:'ai-upscaled-'+id+'.mp4',mimeType:'video/mp4'});
   return {id,objectId:stored.id,filename:'ai-upscaled-'+id+'.mp4',storageUrl:'/api/storage/objects/'+stored.id+'?projectId='+encodeURIComponent(projectId),method:'neural-super-resolution',model,framesProcessed:names.length,source:{width:metadata.width,height:metadata.height},output:{width:resultInfo.width,height:resultInfo.height},durationSeconds:resultInfo.duration,audioPreserved:metadata.audio,sizeBytes:stat.size};
  }finally{await fs.rm(temp,{recursive:true,force:true});}
 };
 return {status,upscale};
}

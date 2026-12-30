import { promises as fs } from 'node:fs';
import { createReadStream } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const validId=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(value);
const fail=(message,code='LAST_FRAME_CAPTURE_FAILED')=>Object.assign(new Error(message),{code});
const MAX_VIDEO_BYTES=250*1024*1024;
const MAX_FRAME_BYTES=8*1024*1024;
const sceneOrder=scene=>[scene?.sequenceIndex,scene?.orderIndex,scene?.sceneIndex,scene?.position,scene?.order,scene?.number].map(Number).find(Number.isFinite);
const sequenceKey=scene=>scene?.sequenceId||scene?.productionSequenceId||scene?.storyboardId||scene?.sequence?.id||'';

function findNextScene(snapshot,source){
 const scenes=Array.isArray(snapshot?.collections?.scenes)?snapshot.collections.scenes:[];
 if(validId(source?.nextSceneId)){
  const explicit=scenes.find(item=>item?.id===source.nextSceneId);
  if(explicit)return explicit;
 }
 const sequences=Array.isArray(snapshot?.collections?.productionSequences)?snapshot.collections.productionSequences:[];
 for(const sequence of sequences){
  const ids=Array.isArray(sequence?.sceneIds)?sequence.sceneIds:Array.isArray(sequence?.scenes)?sequence.scenes.map(item=>typeof item==='string'?item:item?.sceneId||item?.id):[];
  const index=ids.indexOf(source.id);
  if(index>=0&&ids[index+1])return scenes.find(item=>item?.id===ids[index+1])||null;
 }
 const key=sequenceKey(source),order=sceneOrder(source);
 if(!key||order===undefined)return null;
 const next=scenes.filter(item=>item?.id!==source.id&&sequenceKey(item)===key&&sceneOrder(item)>order)
  .sort((a,b)=>sceneOrder(a)-sceneOrder(b));
 if(!next.length||next.length>1&&sceneOrder(next[0])===sceneOrder(next[1]))return null;
 return next[0];
}

async function writeResponse(response,target){
 if(!response.ok||!response.body)throw fail('O provedor não disponibilizou o arquivo de vídeo para captura (HTTP '+response.status+').');
 const out=await fs.open(target,'wx',0o600);let size=0;
 try{
  for await(const chunk of response.body){
   size+=chunk.length;if(size>MAX_VIDEO_BYTES)throw fail('O vídeo excede o limite de 250 MiB para extração do último frame.');
   await out.write(chunk);
  }
 }finally{await out.close();}
 if(!size)throw fail('O arquivo de vídeo retornado pelo provedor está vazio.');
}
async function runFfmpeg(binary,input,output,timeoutMs){
 await new Promise((resolve,reject)=>{
  const child=spawn(binary,['-hide_banner','-loglevel','error','-y','-sseof','-0.5','-i',input,'-frames:v','1','-vf','scale=min(640\\,iw):-2','-q:v','5',output],{stdio:['ignore','ignore','pipe'],windowsHide:true});
  let stderr='';let settled=false;
  const timer=setTimeout(()=>{child.kill('SIGKILL');finish(fail('Tempo limite excedido ao extrair o último frame.','LAST_FRAME_TIMEOUT'));},timeoutMs);
  const finish=error=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve();};
  child.stderr.on('data',chunk=>{stderr=(stderr+chunk.toString()).slice(-4000);});
  child.on('error',error=>finish(fail('Não foi possível iniciar FFmpeg: '+error.message,'FFMPEG_UNAVAILABLE')));
  child.on('close',code=>finish(code===0?null:fail('FFmpeg não conseguiu decodificar o último frame: '+stderr.trim().slice(-1200))));
 });
}

export function createLastFrameCaptureService({objectStorage,projectData,fetchVideo=null,ffmpegPath=process.env.MULTIAI_FFMPEG_PATH||'ffmpeg',timeoutMs=60000}={}){
 if(!objectStorage||!projectData)throw new TypeError('Last-frame capture requires objectStorage and projectData.');
 const linkNextScene=async({projectId,sourceScene,assetId,dataUrl,jobId,capturedAt})=>{
  const snapshot=projectData.snapshot(projectId),next=findNextScene(snapshot,sourceScene);
  if(!next)return {status:'no-next-scene'};
  if(next.continuitySourceSceneId===sourceScene.id&&next.startFrameAssetId===assetId&&Array.isArray(next.referenceImages)&&next.referenceImages.some(item=>item?.assetId===assetId&&item?.role==='first_frame'))return {status:'already-linked',sceneId:next.id,assetId};
  const refs=Array.isArray(next.referenceImages)?next.referenceImages:[];
  const withoutPrevious=refs.filter(item=>!(item?.source==='previous-scene-last-frame'||item?.role==='first_frame'&&item?.sourceSceneId===sourceScene.id));
  const reference={id:assetId,assetId,role:'first_frame',source:'previous-scene-last-frame',sourceSceneId:sourceScene.id,jobId};
  const updated={...next,continuitySourceSceneId:sourceScene.id,startFrameAssetId:assetId,lastFrameAssetId:assetId,lastFrameImage:dataUrl,lastFrameCapturedAt:capturedAt,referenceImages:[...withoutPrevious,reference],updatedAt:capturedAt};
  await projectData.sync({projectId,collections:{scenes:[updated]}});
  return {status:'linked',sceneId:next.id,sourceSceneId:sourceScene.id,assetId};
 };
 const capture=async({job,remote={}}={})=>{
  const projectId=String(job?.projectId||''),sceneId=String(job?.sceneId||'');
  if(!validId(projectId)||!validId(sceneId))return {status:'skipped',reason:'scene-not-linked'};
  let snapshot=projectData.snapshot(projectId),scene=(snapshot.collections?.scenes||[]).find(item=>item.id===sceneId);
  if(!scene)return {status:'skipped',reason:'scene-not-found'};
  if(scene.lastFrameJobId===job.id&&scene.lastFrameImage){
   const linked=await linkNextScene({projectId,sourceScene:scene,assetId:scene.lastFrameAssetId,dataUrl:scene.lastFrameImage,jobId:job.id,capturedAt:scene.lastFrameCapturedAt||new Date().toISOString()});
   return {status:'already-captured',sceneId,jobId:job.id,assetId:scene.lastFrameAssetId,nextScene:linked};
  }
  const source=remote.resultUrl||job.resultUrl||remote.resultStorageUri||job.resultStorageUri||'';
  if(typeof source!=='string'||!source)return {status:'skipped',reason:'video-result-unavailable'};
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'multiai-last-frame-'));
  const input=path.join(directory,'source-video'),output=path.join(directory,'last-frame.jpg');
  try{
   if(source.startsWith('/api/storage/objects/')){
    const parsed=new URL(source,'http://multiai.local'),match=parsed.pathname.match(/^\\/api\\/storage\\/objects\\/([a-zA-Z0-9_-]{1,128})$/);
    const sourceProject=parsed.searchParams.get('projectId')||projectId;
    if(!match||sourceProject!==projectId)throw fail('Referência ao vídeo local inválida.');
    const stored=await objectStorage.get(projectId,match[1]);await fs.copyFile(stored.path,input);
   }else if(source.startsWith('file://')){
    const filePath=new URL(source);await fs.copyFile(filePath,input);
   }else if(source.startsWith('gs://')){
    if(typeof fetchVideo!=='function')return {status:'skipped',reason:'gcs-download-not-configured'};
    const response=await fetchVideo(source,{projectId,jobId:job.id});await writeResponse(response,input);
   }else{
    const url=new URL(source);
    if(url.protocol!=='https:')return {status:'skipped',reason:'unsupported-video-uri'};
    const response=await fetch(url,{signal:AbortSignal.timeout(timeoutMs),redirect:'error'});await writeResponse(response,input);
   }
   const stat=await fs.stat(input);if(!stat.size||stat.size>MAX_VIDEO_BYTES)throw fail('O vídeo não atende ao limite de tamanho para extração.');
   await runFfmpeg(ffmpegPath,input,output,timeoutMs);
   const frame=await fs.readFile(output);if(!frame.length||frame.length>MAX_FRAME_BYTES)throw fail('O frame extraído está vazio ou excede 8 MiB.');
   const dataUrl='data:image/jpeg;base64,'+frame.toString('base64');
   const frameObject=await objectStorage.put(createReadStream(output),{projectId,filename:'last-frame-'+sceneId+'-'+job.id+'.jpg',mimeType:'image/jpeg'});
   const timestamp=new Date().toISOString();
   const updatedScene={...scene,lastFrameImage:dataUrl,lastFrameAssetId:frameObject.id,lastFrameSourceUrl:'/api/storage/objects/'+frameObject.id+'?projectId='+encodeURIComponent(projectId),lastFrameCapturedAt:timestamp,lastFrameJobId:job.id,lastFrameProviderId:job.providerId||remote.providerId||'',lastFrameModel:job.model||remote.model||'',updatedAt:timestamp};
   const asset={id:frameObject.id,projectId,runId:job.id,videoId:job.videoId,sceneId,providerId:job.providerId||remote.providerId||'',model:job.model||remote.model||'',filename:frameObject.filename,mimeType:frameObject.mimeType,size:frameObject.size,sourceUrl:updatedScene.lastFrameSourceUrl,status:'available',kind:'video-last-frame',createdAt:timestamp,updatedAt:timestamp};
   await projectData.sync({projectId,collections:{scenes:[updatedScene],assets:[asset]}});
   const linked=await linkNextScene({projectId,sourceScene:updatedScene,assetId:frameObject.id,dataUrl,jobId:job.id,capturedAt:timestamp});
   return {status:'captured',sceneId,jobId:job.id,assetId:frameObject.id,capturedAt:timestamp,nextScene:linked};
  }finally{await fs.rm(directory,{recursive:true,force:true});}
 };
 return {capture};
}

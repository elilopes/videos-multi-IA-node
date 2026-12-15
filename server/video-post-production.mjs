import { promises as fs, createReadStream } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const SAFE_ID=/^[a-zA-Z0-9_-]{1,128}$/;
const TRANSITIONS=new Set(['cut','fade','dissolve','wipe']);
const FORMATS={ '720p':[1280,720], '1080p':[1920,1080], '480p':[854,480] };
const number=(value,fallback,min,max)=>Math.max(min,Math.min(max,Number.isFinite(Number(value))?Number(value):fallback));
const run=(command,args,timeout=30*60*1000)=>new Promise((resolve,reject)=>{
 const child=spawn(command,args,{windowsHide:true,stdio:['ignore','pipe','pipe']});let stdout='',stderr='';
 const timer=setTimeout(()=>{child.kill('SIGKILL');reject(Object.assign(new Error('Renderização excedeu o tempo limite.'),{status:504}));},timeout);
 child.stdout.on('data',part=>stdout+=part);child.stderr.on('data',part=>stderr+=part);
 child.on('error',error=>{clearTimeout(timer);reject(error);});
 child.on('close',code=>{clearTimeout(timer);if(code===0)resolve({stdout,stderr});else reject(Object.assign(new Error((stderr||stdout||'FFmpeg terminou com código '+code).slice(-6000)),{status:422}));});
});
async function probe(file){
 const {stdout}=await run(process.env.FFPROBE_PATH||'ffprobe',['-v','error','-show_entries','format=duration:stream=codec_type,width,height','-of','json',file],60000);
 const data=JSON.parse(stdout),streams=data.streams||[],video=streams.find(x=>x.codec_type==='video');
 return {duration:Number(data.format?.duration)||0,video:video?{width:Number(video.width),height:Number(video.height)}:null,audioPresent:streams.some(x=>x.codec_type==='audio')};
}
export function createVideoPostProductionService({objectStorage,outputDir}){
 const root=path.resolve(outputDir);
 const render=async input=>{
  const projectId=String(input?.projectId||'');
  if(!SAFE_ID.test(projectId))throw Object.assign(new Error('projectId inválido.'),{status:400});
  if(!Array.isArray(input.clips)||!input.clips.length||input.clips.length>100)throw Object.assign(new Error('A timeline precisa conter de 1 a 100 clipes.'),{status:400});
  const format=FORMATS[String(input.format||'1080p').toLowerCase()]?String(input.format).toLowerCase():'1080p';
  const [width,height]=FORMATS[format],fps=number(input.fps,30,24,60);
  await fs.mkdir(root,{recursive:true,mode:0o700});
  const inputs=[],clipData=[];
  for(let i=0;i<input.clips.length;i++){
   const clip=input.clips[i];if(!SAFE_ID.test(String(clip.objectId||'')))throw Object.assign(new Error('Vídeo ausente ou referência inválida no clipe '+(i+1)+'.'),{status:400});
   const item=await objectStorage.get(projectId,String(clip.objectId));
   const media=await probe(item.path);if(!media.video||media.duration<=0)throw Object.assign(new Error('O arquivo do clipe '+(i+1)+' não contém vídeo decodificável.'),{status:422});
   const duration=number(clip.duration,media.duration,.25,media.duration);
   const transition=TRANSITIONS.has(clip.transition)?clip.transition:'cut';
   inputs.push(item.path);clipData.push({clip,media,duration,transition});
  }
  const audioData=[];
  for(const track of (Array.isArray(input.audioTracks)?input.audioTracks:[]).slice(0,40)){
   if(track.muted||!SAFE_ID.test(String(track.assetId||'')))continue;
   const item=await objectStorage.get(projectId,String(track.assetId));
   const media=await probe(item.path);if(!media.audioPresent)throw Object.assign(new Error('A trilha '+String(track.name||'áudio')+' não contém stream de áudio.'),{status:422});
   inputs.push(item.path);audioData.push({track,media,inputIndex:inputs.length-1});
  }
  const filters=[],clipLabels=[],audioLabels=[];
  for(let i=0;i<clipData.length;i++){
   const {clip,duration,media}=clipData[i],brightness=number(clip.brightness,0,-50,50)/100,contrast=number(clip.contrast,100,50,200)/100,saturation=number(clip.saturation,100,0,200)/100;
   const label='v'+i;clipLabels.push(label);
   filters.push('['+i+':v:0]trim=duration='+duration.toFixed(3)+',setpts=PTS-STARTPTS,scale='+width+':'+height+':force_original_aspect_ratio=decrease,pad='+width+':'+height+':(ow-iw)/2:(oh-ih)/2:color=black,fps='+fps+',setsar=1,eq=brightness='+brightness.toFixed(3)+':contrast='+contrast.toFixed(3)+':saturation='+saturation.toFixed(3)+',format=yuv420p,settb=AVTB['+label+']');
   if(media.audioPresent&&number(clip.audioGain,100,0,200)>0){
    let offset=0;for(let j=0;j<i;j++){offset+=clipData[j].duration;const incoming=clipData[j+1];if(incoming.transition!=='cut')offset-=Math.min(number(incoming.clip.transitionSeconds,.5,0,5),clipData[j].duration/2,incoming.duration/2);}
    const a='aclip'+i;audioLabels.push(a);
    filters.push('['+i+':a:0]atrim=duration='+duration.toFixed(3)+',asetpts=PTS-STARTPTS,volume='+(number(clip.audioGain,100,0,200)/100).toFixed(3)+',adelay='+Math.round(offset*1000)+'|'+Math.round(offset*1000)+'['+a+']');
   }
  }
  let current=clipLabels[0],timelineDuration=clipData[0].duration;
  for(let i=1;i<clipData.length;i++){
   const item=clipData[i],transitionSeconds=item.transition==='cut'?0:number(item.clip.transitionSeconds,.5,0,5);
   const duration=Math.min(transitionSeconds,timelineDuration/2,item.duration/2);
   const next='joined'+i;
   if(duration>0){
    const type=item.transition==='dissolve'?'dissolve':item.transition==='wipe'?'wipeleft':'fade';
    filters.push('['+current+']['+clipLabels[i]+']xfade=transition='+type+':duration='+duration.toFixed(3)+':offset='+(timelineDuration-duration).toFixed(3)+'['+next+']');
    timelineDuration+=item.duration-duration;
   }else{
    filters.push('['+current+']['+clipLabels[i]+']concat=n=2:v=1:a=0['+next+']');
    timelineDuration+=item.duration;
   }
   current=next;
  }
  filters.push('['+current+']null[vout]');
  const timelineEnd=timelineDuration;
  for(let i=0;i<audioData.length;i++){
   const {track,media,inputIndex}=audioData[i],start=number(track.startAt,0,0,timelineEnd),duration=number(track.duration,media.duration,.05,media.duration);
   const actual=Math.min(duration,timelineEnd-start);if(actual<=0)continue;
   const gain=number(track.gain,100,0,200)/100,fadeIn=number(track.fadeIn,0,0,actual/2),fadeOut=number(track.fadeOut,0,0,actual/2),label='atrack'+i;
   let chain='['+inputIndex+':a:0]atrim=duration='+actual.toFixed(3)+',asetpts=PTS-STARTPTS,volume='+gain.toFixed(3);
   if(fadeIn>0)chain+=',afade=t=in:st=0:d='+fadeIn.toFixed(3);
   if(fadeOut>0)chain+=',afade=t=out:st='+Math.max(0,actual-fadeOut).toFixed(3)+':d='+fadeOut.toFixed(3);
   chain+=',adelay='+Math.round(start*1000)+'|'+Math.round(start*1000)+'['+label+']';filters.push(chain);audioLabels.push(label);
  }
  if(audioLabels.length){filters.push(audioLabels.map(label=>'['+label+']').join('')+'amix=inputs='+audioLabels.length+':duration=longest:normalize=0,alimiter=limit=0.95[aout]');}
  const id=randomUUID(),output=path.join(root,'export-'+id+'.mp4');
  const args=['-hide_banner','-y','-v','error'];for(const file of inputs)args.push('-i',file);
  args.push('-filter_complex',filters.join(';'),'-map','[vout]');if(audioLabels.length)args.push('-map','[aout]');
  const preset=['ultrafast','veryfast','faster','fast','medium','slow','slower','veryslow'].includes(input.preset)?input.preset:'medium';
  args.push('-t',timelineEnd.toFixed(3),'-r',String(fps),'-c:v','libx264','-preset',preset,'-crf',String(number(input.crf,18,14,28)),'-pix_fmt','yuv420p');
  if(audioLabels.length)args.push('-c:a','aac','-b:a','192k');
  args.push('-movflags','+faststart',output);
  await run(process.env.FFMPEG_PATH||'ffmpeg',args);
  const stat=await fs.stat(output);if(stat.size<1024)throw Object.assign(new Error('FFmpeg produziu um arquivo vazio ou inválido.'),{status:422});
  const metadata=await probe(output);if(!metadata.video||metadata.video.width!==width||metadata.video.height!==height||metadata.duration<=0)throw Object.assign(new Error('A validação final do MP4 falhou: resolução ou duração inválida.'),{status:422});
  const stored=await objectStorage.put(createReadStream(output),{projectId,objectId:id,filename:'timeline-export-'+id+'.mp4',mimeType:'video/mp4'});
  return {id,filename:path.basename(output),resultUrl:'/api/video-post-production/exports/'+id,storageObjectId:stored.id,storageUrl:'/api/storage/objects/'+stored.id+'?projectId='+encodeURIComponent(projectId),format:'mp4',codec:'h264',audioPresent:metadata.audioPresent,width:metadata.video.width,height:metadata.video.height,durationSeconds:metadata.duration,sizeBytes:stat.size};
 };
 const get=async id=>{if(!/^[a-f0-9-]{36}$/.test(String(id)))throw Object.assign(new Error('ID de exportação inválido.'),{status:400});const file=path.join(root,'export-'+id+'.mp4');try{const stat=await fs.stat(file);return {path:file,size:stat.size};}catch{throw Object.assign(new Error('Exportação não encontrada.'),{status:404});}};
 return {render,get};
}

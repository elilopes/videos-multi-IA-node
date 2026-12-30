import { promises as fs, createReadStream } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const SAFE_ID=/^[a-zA-Z0-9_-]{1,128}$/;
const TRANSITIONS=new Set(['cut','fade','dissolve','wipe']);
const FORMATS={ '240p':[426,240], '480p':[854,480], '720p':[1280,720], '1080p':[1920,1080], '1440p':[2560,1440], '4k':[3840,2160] };
const number=(value,fallback,min,max)=>Math.max(min,Math.min(max,Number.isFinite(Number(value))?Number(value):fallback));
const even=value=>Math.max(2,Math.round(value/2)*2);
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
const bad=(message,status=400)=>Object.assign(new Error(message),{status});
function escapeDrawtext(value){return String(value).replace(/\\/g,'\\\\').replace(/:/g,'\\:').replace(/'/g,"\\'").replace(/%/g,'\\%').replace(/,/g,'\\,').replace(/[\r\n]/g,' ');}
function validateVisualEdit(edit,index){
 if(!edit||!['overlay','mask','pixel-mask','text'].includes(edit.kind))throw bad('Efeito visual '+(index+1)+' possui tipo inválido.');
 if(!SAFE_ID.test(String(edit.videoId||''))&&!SAFE_ID.test(String(edit.clipId||'')))throw bad('Efeito visual '+(index+1)+' não está associado a um clipe/vídeo válido.');
 for(const key of ['x','y','width','height']){
  const value=Number(edit[key]);
  if(!Number.isFinite(value)||value<0||value>100||(key==='width'||key==='height')&&value<=0)throw bad('Geometria inválida no efeito visual '+(index+1)+'.');
 }
 if(Number(edit.x)+Number(edit.width)>100.001||Number(edit.y)+Number(edit.height)>100.001)throw bad('O efeito visual '+(index+1)+' ultrapassa os limites do quadro.');
 const start=Number(edit.startAt),duration=Number(edit.duration);
 if(!Number.isFinite(start)||start<0||!Number.isFinite(duration)||duration<=0||duration>86400)throw bad('Intervalo inválido no efeito visual '+(index+1)+'.');
 if(edit.kind==='overlay'&&!SAFE_ID.test(String(edit.assetId||'')))throw bad('Overlay '+(index+1)+' não possui imagem de referência válida.');
 if(edit.perspective!==undefined){const p=edit.perspective;for(const key of ['tlx','tly','trx','try','brx','bry','blx','bly'])if(!Number.isFinite(Number(p?.[key]))||Number(p[key]) < -45||Number(p[key])>45)throw bad('Perspectiva inválida no overlay '+(index+1)+'.');}
 if(edit.lighting!==undefined){const l=edit.lighting;if(!Number.isFinite(Number(l?.brightness))||Number(l.brightness)<-1||Number(l.brightness)>1||!Number.isFinite(Number(l?.contrast))||Number(l.contrast)<50||Number(l.contrast)>200||!Number.isFinite(Number(l?.saturation))||Number(l.saturation)<0||Number(l.saturation)>200||!Number.isFinite(Number(l?.temperature))||Number(l.temperature)<-1||Number(l.temperature)>1)throw bad('Parâmetros de iluminação inválidos no overlay '+(index+1)+'.');}
 if(edit.cameraTrack!==undefined){
  if(edit.cameraTrackApproved!==true||!Array.isArray(edit.cameraTrack)||edit.cameraTrack.length<2||edit.cameraTrack.length>120)throw bad('Rastreamento de câmera precisa estar aprovado e conter de 2 a 120 keyframes.');
  const size=edit.cameraTrackSourceSize;
  if(!Number.isFinite(Number(size?.width))||Number(size.width)<2||!Number.isFinite(Number(size?.height))||Number(size.height)<2)throw bad('Dimensões de origem inválidas no rastreamento de câmera.');
  let previousTime=-1;
  for(const keyframe of edit.cameraTrack){
   if(!Number.isFinite(Number(keyframe?.time))||Number(keyframe.time)<0||Number(keyframe.time)<=previousTime||!Array.isArray(keyframe.homography)||keyframe.homography.length!==9||keyframe.homography.some(value=>!Number.isFinite(Number(value))))throw bad('Keyframe de homografia inválido ou fora de ordem.');
   previousTime=Number(keyframe.time);
  }
 }
 if(edit.shadow!==undefined){const s=edit.shadow;if(typeof s?.enabled!=='boolean'||!Number.isFinite(Number(s?.opacity))||Number(s.opacity)<0||Number(s.opacity)>100||!Number.isFinite(Number(s?.blur))||Number(s.blur)<0||Number(s.blur)>80||!Number.isFinite(Number(s?.offsetX))||Number(s.offsetX)<-100||Number(s.offsetX)>100||!Number.isFinite(Number(s?.offsetY))||Number(s.offsetY)<-100||Number(s.offsetY)>100)throw bad('Parâmetros de sombra inválidos no overlay '+(index+1)+'.');}
 if(edit.kind==='pixel-mask'&&!SAFE_ID.test(String(edit.maskAssetId||'')))throw bad('Máscara por pixels '+(index+1)+' não possui PNG de referência válido.');
 if(edit.kind==='text'&&(typeof edit.text!=='string'||!edit.text.trim()||edit.text.length>160))throw bad('Texto gráfico '+(index+1)+' inválido.');
 if(edit.kind==='mask'&&Array.isArray(edit.keyframes)){
  if(edit.keyframes.length>60)throw bad('Máscara '+(index+1)+' excede o limite de 60 keyframes.');
  for(const kf of edit.keyframes){
   const t=Number(kf?.time);
   if(!Number.isFinite(t)||t<0||t>duration)throw bad('Keyframe fora da duração na máscara '+(index+1)+'.');
   for(const key of ['x','y','width','height']){
    const value=Number(kf?.[key]);
    if(!Number.isFinite(value)||value<0||value>100||(key==='width'||key==='height')&&value<=0)throw bad('Geometria de keyframe inválida na máscara '+(index+1)+'.');
   }
   if(Number(kf.x)+Number(kf.width)>100.001||Number(kf.y)+Number(kf.height)>100.001)throw bad('Keyframe ultrapassa os limites do quadro na máscara '+(index+1)+'.');
  }
 }
}
export function createVideoPostProductionService({objectStorage,outputDir}){
 const root=path.resolve(outputDir);
 const render=async input=>{
  const projectId=String(input?.projectId||'');
  if(!SAFE_ID.test(projectId))throw bad('projectId inválido.');
  if(!Array.isArray(input.clips)||!input.clips.length||input.clips.length>100)throw bad('A timeline precisa conter de 1 a 100 clipes.');
  const visualEdits=Array.isArray(input.visualEdits)?input.visualEdits:[];
  if(visualEdits.length>200)throw bad('A timeline aceita no máximo 200 overlays/mascaramentos.');
  visualEdits.forEach(validateVisualEdit);
  const format=FORMATS[String(input.format||'1080p').toLowerCase()]?String(input.format).toLowerCase():'1080p';
  const [width,height]=FORMATS[format],fps=number(input.fps,30,24,60);
  await fs.mkdir(root,{recursive:true,mode:0o700});
  const inputs=[],clipData=[];
  for(let i=0;i<input.clips.length;i++){
   const clip=input.clips[i];if(!SAFE_ID.test(String(clip.objectId||'')))throw bad('Vídeo ausente ou referência inválida no clipe '+(i+1)+'.');
   const item=await objectStorage.get(projectId,String(clip.objectId));
   const media=await probe(item.path);if(!media.video||media.duration<=0)throw bad('O arquivo do clipe '+(i+1)+' não contém vídeo decodificável.',422);
   const trimStart=number(clip.trimStart,0,0,Math.max(0,media.duration-.25));
    const duration=number(clip.duration,media.duration-trimStart,.25,media.duration-trimStart);
   const transition=TRANSITIONS.has(clip.transition)?clip.transition:'cut';
   inputs.push({path:item.path,type:'video'});clipData.push({clip,media,duration,transition});
  }
  const audioData=[];
  for(const track of (Array.isArray(input.audioTracks)?input.audioTracks:[]).slice(0,40)){
   if(track.muted||!SAFE_ID.test(String(track.assetId||'')))continue;
   const item=await objectStorage.get(projectId,String(track.assetId));
   const media=await probe(item.path);if(!media.audioPresent)throw bad('A trilha '+String(track.name||'áudio')+' não contém stream de áudio.',422);
   inputs.push({path:item.path,type:'audio'});audioData.push({track,media,inputIndex:inputs.length-1});
  }
  const visualAssets=new Map(),pixelMaskAssets=new Map();
  for(const edit of visualEdits){
   const target=clipData.find(({clip})=>edit.clipId?(String(clip.id||'')===String(edit.clipId)||String(clip.objectId||'')===String(edit.clipId)):String(clip.videoId||'')===String(edit.videoId));
   if(!target)throw bad('O efeito visual referencia um vídeo que não está na timeline.');
   if(edit.kind==='overlay'){
    if(visualAssets.has(edit.assetId))continue;
    const item=await objectStorage.get(projectId,String(edit.assetId));
    if(!String(item.metadata?.mimeType||'').toLowerCase().startsWith('image/'))throw bad('O ativo do overlay precisa ser uma imagem.');
    const stat=await fs.stat(item.path);if(stat.size>50*1024*1024)throw bad('A imagem do overlay excede 50 MiB.',413);
    visualAssets.set(edit.assetId,{path:item.path,inputIndex:inputs.length});inputs.push({path:item.path,type:'image'});
   }else if(edit.kind==='pixel-mask'){
    if(pixelMaskAssets.has(edit.maskAssetId))continue;
    const item=await objectStorage.get(projectId,String(edit.maskAssetId));
    if(String(item.metadata?.mimeType||'').toLowerCase()!=='image/png')throw bad('A máscara arbitrária por pixels precisa ser um PNG.');
    const stat=await fs.stat(item.path);if(stat.size>30*1024*1024)throw bad('A máscara PNG excede 30 MiB.',413);
    const maskInfo=await probe(item.path);
    if(!maskInfo.video||Math.abs(maskInfo.video.width/maskInfo.video.height-target.media.video.width/target.media.video.height)>.002)throw bad('A proporção da máscara PNG deve corresponder à do vídeo de origem.');
    pixelMaskAssets.set(edit.maskAssetId,{path:item.path,inputIndex:inputs.length});inputs.push({path:item.path,type:'image'});
   }
  }
  const clipTimelineStarts=[],clipCoordinateStarts=[],clipOverlaps=[];
  let timelineDuration=0,coordinateCursor=0;
  for(let i=0;i<clipData.length;i++){
   const item=clipData[i],transitionSeconds=i===0||item.transition==='cut'?0:number(item.clip.transitionSeconds,.5,0,5);
   const overlap=Math.min(transitionSeconds,timelineDuration/2,item.duration/2);
   clipTimelineStarts.push(timelineDuration-overlap);clipOverlaps.push(overlap);
   clipCoordinateStarts.push(coordinateCursor);
   timelineDuration=timelineDuration-overlap+item.duration;
   coordinateCursor+=item.duration;
  }
  const filters=[],clipLabels=[],audioLabels=[];
  for(let i=0;i<clipData.length;i++){
   const {clip,duration,media}=clipData[i],brightness=number(clip.brightness,0,-50,50)/100,contrast=number(clip.contrast,100,50,200)/100,saturation=number(clip.saturation,100,0,200)/100;
   let current='vbase'+i;clipLabels.push(current);
   let source='clipbase'+i;
   const trimStart=number(clip.trimStart,0,0,Math.max(0,media.duration-duration));
    filters.push('['+i+':v:0]trim=start='+trimStart.toFixed(3)+':duration='+duration.toFixed(3)+',setpts=PTS-STARTPTS['+source+']');
    const rotation=Number(clip.rotation||0);
   if(![0,90,180,270].includes(rotation))throw bad('Rotação inválida no clipe '+(i+1)+'.');
   if(rotation===90||rotation===270){const rotated='cliprotate'+i;filters.push('['+source+']transpose='+(rotation===90?'clock':'cclock')+'['+rotated+']');source=rotated;}
   else if(rotation===180){const rotated='cliprotate'+i;filters.push('['+source+']hflip,vflip['+rotated+']');source=rotated;}
   if(clip.flipHorizontal||clip.flipVertical){const flipped='clipflip'+i,flipChain=[clip.flipHorizontal?'hflip':null,clip.flipVertical?'vflip':null].filter(Boolean).join(',');filters.push('['+source+']'+flipChain+'['+flipped+']');source=flipped;}

   if(clip.stabilize===true){
    const stabilized='clipstab'+i;
    filters.push('['+source+']deshake=rx=32:ry=32:edge=mirror['+stabilized+']');
    source=stabilized;
   }
   const enhancement=['off','balanced','strong'].includes(clip.enhancement)?clip.enhancement:'off';
   if(enhancement!=='off'){
    const enhanced='clipquality'+i;
    const denoise=enhancement==='strong'?'hqdn3d=3:2.5:6:4':'hqdn3d=1.5:1.5:3:3';
    const sharpen=enhancement==='strong'?'unsharp=5:5:0.9:3:3:0.0':'unsharp=5:5:0.55:3:3:0.0';
    filters.push('['+source+']'+denoise+','+sharpen+'['+enhanced+']');
    source=enhanced;
   }
   const cropX=number(clip.cropX,0,0,100),cropY=number(clip.cropY,0,0,100),cropWidth=number(clip.cropWidth,100,1,100),cropHeight=number(clip.cropHeight,100,1,100);
   if(cropX+cropWidth>100.001||cropY+cropHeight>100.001)throw bad('O recorte do clipe '+(i+1)+' ultrapassa os limites do quadro.');
   if(cropX>0||cropY>0||cropWidth<99.999||cropHeight<99.999){
    const rotated=Number(clip.rotation||0)===90||Number(clip.rotation||0)===270,sourceWidth=rotated?media.video.height:media.video.width,sourceHeight=rotated?media.video.width:media.video.height;
    const cropLeft=Math.min(sourceWidth-2,Math.floor(sourceWidth*cropX/100));
    const cropTop=Math.min(sourceHeight-2,Math.floor(sourceHeight*cropY/100));
    const cropW=Math.max(2,Math.min(sourceWidth-cropLeft,Math.floor(sourceWidth*cropWidth/100)));
    const cropH=Math.max(2,Math.min(sourceHeight-cropTop,Math.floor(sourceHeight*cropHeight/100)));
    const cropped='clipcrop'+i;
    filters.push('['+source+']crop='+cropW+':'+cropH+':'+cropLeft+':'+cropTop+'['+cropped+']');
    source=cropped;
   }
   const filterPreset=String(clip.filterPreset||'none'),filterIntensity=number(clip.filterIntensity,70,0,100)/100;
   const frameRate=number(clip.frameRate,fps,1,120),frameRateMode=['drop','blend','motion'].includes(clip.frameRateMode)?clip.frameRateMode:'drop';
   const frameFilters=frameRateMode==='motion'?['minterpolate=fps='+frameRate+':mi_mode=mci:mc_mode=aobmc:me_mode=bidir']:frameRateMode==='blend'?['tblend=all_mode=average','fps='+frameRate]:['fps='+frameRate];
   const filterChain=['scale='+width+':'+height+':force_original_aspect_ratio=decrease:flags=lanczos','pad='+width+':'+height+':(ow-iw)/2:(oh-ih)/2:color=black',...frameFilters,'fps='+fps,'setsar=1','eq=brightness='+brightness.toFixed(3)+':contrast='+contrast.toFixed(3)+':saturation='+saturation.toFixed(3)];
   if(filterPreset==='natural')filterChain.push('eq=contrast='+(1+.025*filterIntensity).toFixed(3)+':saturation='+(1+.025*filterIntensity).toFixed(3));
   else if(filterPreset==='vivid')filterChain.push('eq=contrast='+(1+.10*filterIntensity).toFixed(3)+':saturation='+(1+.42*filterIntensity).toFixed(3));
   else if(filterPreset==='cinematic'){filterChain.push('eq=contrast='+(1+.14*filterIntensity).toFixed(3)+':saturation='+(1-.16*filterIntensity).toFixed(3));filterChain.push('colorbalance=rs='+(0.035*filterIntensity).toFixed(3)+':gs='+(0.005*filterIntensity).toFixed(3)+':bs='+(-0.035*filterIntensity).toFixed(3)+':rh='+(0.045*filterIntensity).toFixed(3)+':gh='+(0.012*filterIntensity).toFixed(3)+':bh='+(-0.045*filterIntensity).toFixed(3));}
   else if(filterPreset==='bw')filterChain.push('hue=s=0');
   else if(filterPreset==='vintage'){filterChain.push('eq=contrast='+(1-.08*filterIntensity).toFixed(3)+':saturation='+(1-.28*filterIntensity).toFixed(3));filterChain.push('colorbalance=rs='+(0.10*filterIntensity).toFixed(3)+':gs='+(0.035*filterIntensity).toFixed(3)+':bs='+(-0.08*filterIntensity).toFixed(3));filterChain.push('vignette=PI/5');}
   else if(filterPreset==='warm')filterChain.push('colorbalance=rs='+(0.10*filterIntensity).toFixed(3)+':gs='+(0.025*filterIntensity).toFixed(3)+':bs='+(-0.10*filterIntensity).toFixed(3));
   else if(filterPreset==='cool')filterChain.push('colorbalance=rs='+(-0.08*filterIntensity).toFixed(3)+':gs='+(0.015*filterIntensity).toFixed(3)+':bs='+(0.10*filterIntensity).toFixed(3));
   else if(filterPreset==='high-contrast')filterChain.push('eq=contrast='+(1+.38*filterIntensity).toFixed(3)+':saturation='+(1+.04*filterIntensity).toFixed(3));
   else if(filterPreset!=='none')throw bad('Preset de filtro não reconhecido no clipe '+(i+1)+'.');
   filterChain.push('format=yuv420p');
   filters.push('['+source+']'+filterChain.join(',')+'['+current+']');
   let effectIndex=0;
   for(const edit of visualEdits){
    if(edit.clipId&&String(edit.clipId)!==String(clip.id||'')&&String(edit.clipId)!==String(clip.objectId||''))continue;
     if(!edit.clipId&&String(edit.videoId)!==String(clip.videoId||''))continue;
    const localStart=Number(edit.startAt)-clipCoordinateStarts[i],localEnd=localStart+Number(edit.duration);
    if(localEnd<=0||localStart>=duration)continue;
    const start=Math.max(0,localStart),end=Math.min(duration,localEnd);
    if(end<=start)continue;
    const x=even(width*Number(edit.x)/100),y=even(height*Number(edit.y)/100);
    const w=Math.min(width-x,even(width*Number(edit.width)/100)),h=Math.min(height-y,even(height*Number(edit.height)/100));
    if(w<2||h<2)throw bad('A região do efeito visual é pequena demais para a resolução de saída.');
    const next='ve'+i+'_'+effectIndex++;
    if(edit.kind==='pixel-mask'){
     const asset=pixelMaskAssets.get(edit.maskAssetId);if(!asset)throw bad('Máscara PNG não encontrada no armazenamento do projeto.',404);
     const base='pm_base'+i+'_'+effectIndex,source='pm_source'+i+'_'+effectIndex,blur='pm_blur'+i+'_'+effectIndex,mask='pm_mask'+i+'_'+effectIndex;
     const radius=number(edit.strength,12,1,100);
     filters.push('['+current+']split=2['+base+']['+source+']');
     filters.push('['+source+']boxblur=luma_radius='+radius+':luma_power=2:chroma_radius='+Math.max(1,Math.round(radius/2))+':chroma_power=2['+blur+']');
     filters.push('['+asset.inputIndex+':v:0]scale='+width+':'+height+':flags=neighbor,format=gray,lut=y=\'if(gte(val,128),255,0)\',setsar=1['+mask+']');
     filters.push('['+base+']['+blur+']['+mask+']maskedmerge=enable=\'between(t,'+start.toFixed(3)+','+end.toFixed(3)+')\':['+next+']');
    }else if(edit.kind==='mask'){
     const radius=number(edit.strength,12,1,100);
     const keyframes=Array.isArray(edit.keyframes)&&edit.keyframes.length>=2?[...edit.keyframes].sort((a,b)=>Number(a.time)-Number(b.time)):null;
     if(keyframes){
      let segCur=current;
      for(let k=0;k<keyframes.length;k++){
       const kf=keyframes[k];
       const segRelStart=Math.max(0,Number(kf.time));
       const segRelEnd=k+1<keyframes.length?Math.min(Number(edit.duration),Number(keyframes[k+1].time)):Number(edit.duration);
       const absStart=Math.max(start,Number(edit.startAt)-clipCoordinateStarts[i]+segRelStart);
       const absEnd=Math.min(end,Number(edit.startAt)-clipCoordinateStarts[i]+segRelEnd);
       if(absEnd<=absStart)continue;
       const kx=even(width*Number(kf.x)/100),ky=even(height*Number(kf.y)/100);
       const kw=Math.min(width-kx,even(width*Number(kf.width)/100)),kh=Math.min(height-ky,even(height*Number(kf.height)/100));
       if(kw<2||kh<2)continue;
       const segNext=k===keyframes.length-1?next:('ve'+i+'_'+effectIndex+'_kf'+k);
       const base='mb'+i+'_'+effectIndex+'_'+k,source='ms'+i+'_'+effectIndex+'_'+k,blur='mf'+i+'_'+effectIndex+'_'+k;
       filters.push('['+segCur+']split=2['+base+']['+source+']');
       filters.push('['+source+']crop='+kw+':'+kh+':'+kx+':'+ky+',boxblur=luma_radius='+radius+':luma_power=2:chroma_radius='+Math.max(1,Math.round(radius/2))+':chroma_power=2['+blur+']');
       filters.push('['+base+']['+blur+']overlay='+kx+':'+ky+':enable=\'between(t,'+absStart.toFixed(3)+','+absEnd.toFixed(3)+')\':['+segNext+']');
       segCur=segNext;
      }
      if(segCur!==next)filters.push('['+segCur+']null['+next+']');
     }else{
      const base='mb'+i+'_'+effectIndex,source='ms'+i+'_'+effectIndex,blur='mf'+i+'_'+effectIndex;
      filters.push('['+current+']split=2['+base+']['+source+']');
      filters.push('['+source+']crop='+w+':'+h+':'+x+':'+y+',boxblur=luma_radius='+radius+':luma_power=2:chroma_radius='+Math.max(1,Math.round(radius/2))+':chroma_power=2['+blur+']');
      filters.push('['+base+']['+blur+']overlay='+x+':'+y+':enable=\'between(t,'+start.toFixed(3)+','+end.toFixed(3)+')\':['+next+']');
     }
    }else if(edit.kind==='text'){
     const fontSize=number(edit.fontSize,56,12,180),color=/^#[0-9a-f]{6}$/i.test(String(edit.color||''))?edit.color:'#ffffff';
     const px=number(edit.x,50,0,100)/100,py=number(edit.y,15,0,100)/100;
     filters.push("["+current+"]drawtext=text='"+escapeDrawtext(edit.text)+"':fontcolor="+color+":fontsize="+fontSize+":x=(w-text_w)*"+px.toFixed(4)+":y=h*"+py.toFixed(4)+":enable='between(t,"+start.toFixed(3)+"\\,"+end.toFixed(3)+")'["+next+"]");
    }else{
     const asset=visualAssets.get(edit.assetId);if(!asset)throw bad('Imagem de overlay não encontrada no armazenamento do projeto.',404);
     const overlay='ov'+i+'_'+effectIndex;
     const p=edit.perspective||{},l=edit.lighting||{brightness:0,contrast:100,saturation:100,temperature:0},s=edit.shadow||{enabled:false,opacity:0,blur:0,offsetX:0,offsetY:0};
     const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
     const corner=(base,delta,limit)=>clamp(base+Number(delta||0)*limit/100,0,limit);
     const x0=corner(0,p.tlx,w-1),y0=corner(0,p.tly,h-1),x1=corner(w-1,p.trx,w-1),y1=corner(0,p.try,h-1);
     const x2=corner(0,p.blx,w-1),y2=corner(h-1,p.bly,h-1),x3=corner(w-1,p.brx,w-1),y3=corner(h-1,p.bry,h-1);
     const temp=clamp(Number(l.temperature||0),-1,1)*.25;
     const colorChain='eq=brightness='+number(l.brightness,0,-1,1).toFixed(3)+':contrast='+(number(l.contrast,100,50,200)/100).toFixed(3)+':saturation='+(number(l.saturation,100,0,200)/100).toFixed(3)+',colorbalance=rs='+temp.toFixed(3)+':gs=0:bs='+(-temp).toFixed(3);
     const trimStart=number(clip.trimStart,0,0,Math.max(0,media.duration-.25));
     let cameraFrames=[];
     if(edit.cameraTrackApproved===true&&Array.isArray(edit.cameraTrack)&&edit.cameraTrack.length>=2){
      const sourceWidth=Number(edit.cameraTrackSourceSize?.width),sourceHeight=Number(edit.cameraTrackSourceSize?.height);
      const baseCorners=[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
      cameraFrames=edit.cameraTrack.map(frame=>{
       const matrix=frame.homography.map(Number),points=baseCorners.map(point=>{
        const sx=point[0]/width*sourceWidth,sy=point[1]/height*sourceHeight;
        const denominator=matrix[6]*sx+matrix[7]*sy+matrix[8];
        if(Math.abs(denominator)<1e-8)return [point[0],point[1]];
        return [((matrix[0]*sx+matrix[1]*sy+matrix[2])/denominator)*width/sourceWidth,((matrix[3]*sx+matrix[4]*sy+matrix[5])/denominator)*height/sourceHeight];
       });
       const minX=Math.min(...points.map(point=>point[0])),minY=Math.min(...points.map(point=>point[1]));
       const maxX=Math.max(...points.map(point=>point[0])),maxY=Math.max(...points.map(point=>point[1]));
       const boxWidth=Math.max(2,even(maxX-minX)),boxHeight=Math.max(2,even(maxY-minY));
       return {time:Math.max(0,Number(frame.time)-trimStart),bx:minX,by:minY,bw:boxWidth,bh:boxHeight,points:points.map(point=>[clamp(point[0]-minX,0,boxWidth-1),clamp(point[1]-minY,0,boxHeight-1)])};
      }).sort((a,b)=>a.time-b.time);
      if(cameraFrames.length&&cameraFrames[0].time>0)cameraFrames.unshift({...cameraFrames[0],time:0});
     }
     if(cameraFrames.length>=2){
      let segmentCurrent=current,segmentCount=0;
      for(let k=0;k<cameraFrames.length;k++){
       const frame=cameraFrames[k],segmentStart=Math.max(start,frame.time),segmentEnd=Math.min(end,k+1<cameraFrames.length?cameraFrames[k+1].time:end);
       if(segmentEnd<=segmentStart)continue;
       const segmentOverlay='ov'+i+'_'+effectIndex+'_cam'+k,segmentNext=k===cameraFrames.length-1?next:'ve'+i+'_'+effectIndex+'_cam'+k;
       const sw=Math.min(width,frame.bw),sh=Math.min(height,frame.bh);
       const perspectiveOptions=frame.points.map((point,index)=>'x'+index+'='+clamp(point[0],0,sw-1).toFixed(2)+':y'+index+'='+clamp(point[1],0,sh-1).toFixed(2)).join(':');
       filters.push('['+asset.inputIndex+':v:0]scale='+sw+':'+sh+':flags=lanczos,format=rgba,'+colorChain+',perspective='+perspectiveOptions+':sense=destination,setsar=1,setpts=PTS-STARTPTS['+segmentOverlay+']');
       let compositeBase=segmentCurrent;
       if(s.enabled===true&&Number(s.opacity)>0){
        const shadowCopy='ovshadowcopy'+i+'_'+effectIndex+'_cam'+k,shadow='ovshadow'+i+'_'+effectIndex+'_cam'+k,shadowed='ovshadowed'+i+'_'+effectIndex+'_cam'+k;
        const alpha=(number(s.opacity,45,0,100)/100).toFixed(3),blur=number(s.blur,12,0,80);
        filters.push('['+segmentOverlay+']split=2[ovshadowbase'+i+'_'+effectIndex+'_cam'+k+']['+shadowCopy+']');
        let shadowChain='colorchannelmixer=rr=0:gg=0:bb=0:aa='+alpha;
        if(blur>0)shadowChain+=',gblur=sigma='+blur.toFixed(2);
        filters.push('['+shadowCopy+']'+shadowChain+'['+shadow+']');
        filters.push('['+segmentCurrent+']['+shadow+']overlay='+Math.round(frame.bx+number(s.offsetX,8,-100,100))+':'+Math.round(frame.by+number(s.offsetY,12,-100,100))+':eof_action=pass:shortest=0:enable=\'between(t,'+segmentStart.toFixed(3)+','+segmentEnd.toFixed(3)+')\':['+shadowed+']');
        compositeBase=shadowed;
       }
       const objectLayer=s.enabled===true&&Number(s.opacity)>0?'ovshadowbase'+i+'_'+effectIndex+'_cam'+k:segmentOverlay;
       filters.push('['+compositeBase+']['+objectLayer+']overlay='+Math.round(frame.bx)+':'+Math.round(frame.by)+':eof_action=pass:shortest=0:enable=\'between(t,'+segmentStart.toFixed(3)+','+segmentEnd.toFixed(3)+')\':['+segmentNext+']');
       segmentCurrent=segmentNext;segmentCount++;
      }
      if(!segmentCount)filters.push('['+current+']null['+next+']');
      else if(segmentCurrent!==next)filters.push('['+segmentCurrent+']null['+next+']');
     }else{
      const x0=corner(0,p.tlx,w-1),y0=corner(0,p.tly,h-1),x1=corner(w-1,p.trx,w-1),y1=corner(0,p.try,h-1);
      const x2=corner(0,p.blx,w-1),y2=corner(h-1,p.bly,h-1),x3=corner(w-1,p.brx,w-1),y3=corner(h-1,p.bry,h-1);
      filters.push('['+asset.inputIndex+':v:0]scale='+w+':'+h+':force_original_aspect_ratio=decrease,pad='+w+':'+h+':(ow-iw)/2:(oh-ih)/2:color=black@0,format=rgba,'+colorChain+',perspective=x0='+x0.toFixed(2)+':y0='+y0.toFixed(2)+':x1='+x1.toFixed(2)+':y1='+y1.toFixed(2)+':x2='+x2.toFixed(2)+':y2='+y2.toFixed(2)+':x3='+x3.toFixed(2)+':y3='+y3.toFixed(2)+':sense=destination,setsar=1,setpts=PTS-STARTPTS['+overlay+']');
      let compositeBase=current;
      if(s.enabled===true&&Number(s.opacity)>0){
       const shadowCopy='ovshadowcopy'+i+'_'+effectIndex,shadow='ovshadow'+i+'_'+effectIndex,shadowed='ovshadowed'+i+'_'+effectIndex;
       const alpha=(number(s.opacity,45,0,100)/100).toFixed(3),blur=number(s.blur,12,0,80);
       filters.push('['+overlay+']split=2[ovshadowbase'+i+'_'+effectIndex+']['+shadowCopy+']');
       let shadowChain='colorchannelmixer=rr=0:gg=0:bb=0:aa='+alpha;
       if(blur>0)shadowChain+=',gblur=sigma='+blur.toFixed(2);
       filters.push('['+shadowCopy+']'+shadowChain+'['+shadow+']');
       filters.push('['+current+']['+shadow+']overlay='+Math.round(x+number(s.offsetX,8,-100,100))+':'+Math.round(y+number(s.offsetY,12,-100,100))+':eof_action=pass:shortest=0:enable=\'between(t,'+start.toFixed(3)+','+end.toFixed(3)+')\':['+shadowed+']');
       compositeBase=shadowed;
      }
      const objectLayer=s.enabled===true&&Number(s.opacity)>0?'ovshadowbase'+i+'_'+effectIndex:overlay;
      filters.push('['+compositeBase+']['+objectLayer+']overlay='+x+':'+y+':eof_action=pass:shortest=0:enable=\'between(t,'+start.toFixed(3)+','+end.toFixed(3)+')\':['+next+']');
     }
    }
    current=next;
   }
   const finalLabel='v'+i;
   if(current!==finalLabel)filters.push('['+current+']null['+finalLabel+']');
   else clipLabels[i]=finalLabel;
   clipLabels[i]=finalLabel;
   if(media.audioPresent&&number(clip.audioGain,100,0,200)>0){
    const a='aclip'+i;audioLabels.push(a);
    filters.push('['+i+':a:0]atrim=start='+number(clip.trimStart,0,0,Math.max(0,media.duration-duration)).toFixed(3)+':duration='+duration.toFixed(3)+',asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo,volume='+(number(clip.audioGain,100,0,200)/100).toFixed(3)+',adelay='+Math.round(clipTimelineStarts[i]*1000)+'|'+Math.round(clipTimelineStarts[i]*1000)+'['+a+']');
   }
  }
  let current=clipLabels[0];
  for(let i=1;i<clipData.length;i++){
   const item=clipData[i],transitionSeconds=item.transition==='cut'?0:number(item.clip.transitionSeconds,.5,0,5);
   const duration=clipOverlaps[i];
   const next='joined'+i;
   if(duration>0){
    const type=item.transition==='dissolve'?'dissolve':item.transition==='wipe'?'wipeleft':'fade';
    filters.push('['+current+']['+clipLabels[i]+']xfade=transition='+type+':duration='+duration.toFixed(3)+':offset='+clipTimelineStarts[i].toFixed(3)+'['+next+']');
   }else filters.push('['+current+']['+clipLabels[i]+']concat=n=2:v=1:a=0['+next+']');
   current=next;
  }
  filters.push('['+current+']null[vout]');
  const timelineEnd=timelineDuration;
  const narrationWindows=audioData
   .filter(({track})=>String(track.kind||'')==='narration')
   .map(({track,media})=>{
    const start=number(track.startAt,0,0,timelineEnd);
    const trimStart=number(track.trimStart,0,0,Math.max(0,media.duration-.05));
    const maxTrackDuration=Math.max(.05,media.duration-trimStart);
    const rawDur=Number(track.duration);
    const dur=number((!Number.isFinite(rawDur)||rawDur<=0)?maxTrackDuration:rawDur,maxTrackDuration,.05,maxTrackDuration);
    const actual=Math.min(dur,timelineEnd-start);
    return actual>0?{start,end:start+actual}:null;
   })
   .filter(Boolean);
  for(let i=0;i<audioData.length;i++){
   const {track,media,inputIndex}=audioData[i],start=number(track.startAt,0,0,timelineEnd);
   const trimStart=number(track.trimStart,0,0,Math.max(0,media.duration-.05));
   const maxTrackDuration=Math.max(.05,media.duration-trimStart);
   const rawTrackDuration=Number(track.duration);
   const requestedDuration=(!Number.isFinite(rawTrackDuration)||rawTrackDuration<=0)?maxTrackDuration:rawTrackDuration;
   const duration=number(requestedDuration,maxTrackDuration,.05,maxTrackDuration);
   const actual=Math.min(duration,timelineEnd-start);if(actual<=0)continue;
   const gain=number(track.gain,100,0,200)/100,fadeIn=number(track.fadeIn,0,0,actual/2),fadeOut=number(track.fadeOut,0,0,actual/2),label='atrack'+i;
   let chain='['+inputIndex+':a:0]atrim=start='+trimStart.toFixed(3)+':duration='+actual.toFixed(3)+',asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo,volume='+gain.toFixed(3);
   if(fadeIn>0)chain+=',afade=t=in:st=0:d='+fadeIn.toFixed(3);
   if(fadeOut>0)chain+=',afade=t=out:st='+Math.max(0,actual-fadeOut).toFixed(3)+':d='+fadeOut.toFixed(3);
   chain+=',adelay='+Math.round(start*1000)+'|'+Math.round(start*1000);
   if(track.ducking===true&&String(track.kind||'')==='music'&&narrationWindows.length){
    const duckExpr=narrationWindows.map(win=>'between(t,'+win.start.toFixed(3)+','+win.end.toFixed(3)+')').join('+');
    chain+=",volume=volume=0.35:enable='"+duckExpr+"'";
   }
   chain+='['+label+']';filters.push(chain);audioLabels.push(label);
  }
  if(audioLabels.length)filters.push(audioLabels.map(label=>'['+label+']').join('')+'amix=inputs='+audioLabels.length+':duration=longest:normalize=0,alimiter=limit=0.95[aout]');
  const id=randomUUID(),output=path.join(root,'export-'+id+'.mp4');
  const args=['-hide_banner','-y','-v','error'];
  for(const item of inputs){if(item.type==='image')args.push('-loop','1','-framerate',String(fps));args.push('-i',item.path);}
  args.push('-filter_complex',filters.join(';'),'-map','[vout]');if(audioLabels.length)args.push('-map','[aout]');
  const preset=['ultrafast','veryfast','faster','fast','medium','slow','slower','veryslow'].includes(input.preset)?input.preset:'medium';
  args.push('-t',timelineEnd.toFixed(3),'-r',String(fps),'-c:v','libx264','-preset',preset,'-crf',String(number(input.crf,18,14,28)),'-pix_fmt','yuv420p');
  if(audioLabels.length)args.push('-c:a','aac','-ar','48000','-b:a','192k');
  args.push('-movflags','+faststart',output);
  await run(process.env.FFMPEG_PATH||'ffmpeg',args);
  const stat=await fs.stat(output);if(stat.size<1024)throw bad('FFmpeg produziu um arquivo vazio ou inválido.',422);
  const metadata=await probe(output);if(!metadata.video||metadata.video.width!==width||metadata.video.height!==height||metadata.duration<=0)throw bad('A validação final do MP4 falhou: resolução ou duração inválida.',422);
  const stored=await objectStorage.put(createReadStream(output),{projectId,objectId:id,filename:'timeline-export-'+id+'.mp4',mimeType:'video/mp4'});
  return {id,filename:path.basename(output),resultUrl:'/api/video-post-production/exports/'+id,storageObjectId:stored.id,storageUrl:'/api/storage/objects/'+stored.id+'?projectId='+encodeURIComponent(projectId),format:'mp4',codec:'h264',audioPresent:metadata.audioPresent,width:metadata.video.width,height:metadata.video.height,durationSeconds:metadata.duration,sizeBytes:stat.size,visualEditsRendered:visualEdits.length,pixelMasksRendered:visualEdits.filter(edit=>edit.kind==='pixel-mask').length,stabilizedClips:clipData.filter(({clip})=>clip.stabilize===true).length,enhancedClips:clipData.filter(({clip})=>['balanced','strong'].includes(clip.enhancement)).length,transformedClips:clipData.filter(({clip})=>Number(clip.rotation||0)!==0||clip.flipHorizontal||clip.flipVertical||Number(clip.cropWidth??100)!==100||Number(clip.cropHeight??100)!==100).length,frameRateConversions:clipData.filter(({clip})=>clip.frameRateMode&&clip.frameRateMode!=='drop').length,compositedLayers:visualEdits.filter(edit=>edit.kind==='overlay').length,filteredClips:clipData.filter(({clip})=>clip.filterPreset&&clip.filterPreset!=='none'&&number(clip.filterIntensity,70,0,100)>0).length};
 };
 const SHORT_FORMATS={ '540p':[540,960], '720p':[720,1280], '1080p':[1080,1920] };
 const extractShort=async input=>{
  const projectId=String(input?.projectId||'');
  if(!SAFE_ID.test(projectId))throw bad('projectId inválido.');
  const objectId=String(input?.objectId||'');
  if(!SAFE_ID.test(objectId))throw bad('objectId de vídeo inválido.');
  const item=await objectStorage.get(projectId,objectId);
  const media=await probe(item.path);
  if(!media.video||media.duration<=0)throw bad('O arquivo de origem não contém vídeo decodificável.',422);
  const startSeconds=number(input.startSeconds,0,0,Math.max(0,media.duration-.25));
  const rawEnd=input.endSeconds!==undefined?Number(input.endSeconds):startSeconds+30;
  const maxDuration=Math.min(180,media.duration-startSeconds);
  const requestedDuration=Number.isFinite(rawEnd)&&rawEnd>startSeconds?rawEnd-startSeconds:30;
  const duration=number(requestedDuration,Math.min(30,maxDuration),.25,Math.max(.25,maxDuration));
  const format=SHORT_FORMATS[String(input.resolution||'1080p').toLowerCase()]?String(input.resolution).toLowerCase():'1080p';
  const [width,height]=SHORT_FORMATS[format];
  const framing=input.framing==='crop'?'crop':'blur';
  const fps=number(input.fps,30,24,60);
  const title=typeof input.title==='string'?input.title.trim().slice(0,120):'';
  await fs.mkdir(root,{recursive:true,mode:0o700});
  const baseFilter=framing==='crop'
   ?`[0:v:0]trim=start=${startSeconds.toFixed(3)}:duration=${duration.toFixed(3)},setpts=PTS-STARTPTS,scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1[vbase]`
   :`[0:v:0]trim=start=${startSeconds.toFixed(3)}:duration=${duration.toFixed(3)},setpts=PTS-STARTPTS,split=2[bgsrc][fgsrc];[bgsrc]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},boxblur=24:2[bg];[fgsrc]scale=${width}:${height}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1[vbase]`;
  const filters=[baseFilter];
  if(title){
   const fontSize=Math.max(20,Math.round(height*0.032));
   filters.push(`[vbase]drawtext=text='${escapeDrawtext(title)}':fontcolor=white:fontsize=${fontSize}:box=1:boxcolor=black@0.55:boxborderw=14:x=(w-text_w)/2:y=h*0.08[vout]`);
  }else{
   filters.push('[vbase]null[vout]');
  }
  if(media.audioPresent){
   filters.push(`[0:a:0]atrim=start=${startSeconds.toFixed(3)}:duration=${duration.toFixed(3)},asetpts=PTS-STARTPTS,aresample=async=1:first_pts=0[aout]`);
  }
  const id=randomUUID(),output=path.join(root,'export-'+id+'.mp4');
  const args=['-hide_banner','-y','-v','error','-i',item.path,'-filter_complex',filters.join(';'),'-map','[vout]'];
  if(media.audioPresent)args.push('-map','[aout]');
  args.push('-t',duration.toFixed(3),'-r',String(fps),'-c:v','libx264','-preset','veryfast','-crf',String(number(input.crf,20,16,28)),'-pix_fmt','yuv420p');
  if(media.audioPresent)args.push('-c:a','aac','-b:a','192k');
  args.push('-movflags','+faststart',output);
  await run(process.env.FFMPEG_PATH||'ffmpeg',args);
  const stat=await fs.stat(output);
  if(stat.size<1024)throw bad('FFmpeg produziu um Short vazio ou inválido.',422);
  const metadata=await probe(output);
  if(!metadata.video||metadata.video.width!==width||metadata.video.height!==height||metadata.duration<=0)throw bad('A validação final do Short 9:16 falhou.',422);
  const safeSlug=(title||'short').toLowerCase().replace(/[^a-z0-9]+/gi,'-').replace(/^-+|-+$/g,'').slice(0,48)||'short';
  const filename=`short-${safeSlug}-${id.slice(0,8)}.mp4`;
  const stored=await objectStorage.put(createReadStream(output),{projectId,objectId:id,filename,mimeType:'video/mp4'});
  return {id,filename,resultUrl:'/api/video-post-production/exports/'+id,storageObjectId:stored.id,storageUrl:'/api/storage/objects/'+stored.id+'?projectId='+encodeURIComponent(projectId),format:'mp4',aspectRatio:'9:16',framing,codec:'h264',audioPresent:metadata.audioPresent,width:metadata.video.width,height:metadata.video.height,startSeconds,durationSeconds:metadata.duration,sizeBytes:stat.size};
 };
 const extractShortsBatch=async input=>{
  const projectId=String(input?.projectId||'');
  if(!SAFE_ID.test(projectId))throw bad('projectId inválido.');
  const objectId=String(input?.objectId||'');
  if(!SAFE_ID.test(objectId))throw bad('objectId de vídeo inválido.');
  const segments=Array.isArray(input?.segments)?input.segments:[];
  if(!segments.length||segments.length>20)throw bad('Informe entre 1 e 20 segmentos para extração em lote.');
  const results=[],errors=[];
  for(let i=0;i<segments.length;i++){
   const seg=segments[i]||{};
   try{
    const extracted=await extractShort({
     projectId,objectId,
     startSeconds:seg.startSeconds,
     endSeconds:seg.endSeconds,
     framing:seg.framing||input.framing||'blur',
     resolution:seg.resolution||input.resolution||'1080p',
     fps:seg.fps||input.fps||30,
     title:seg.title||''
    });
    results.push({index:i,...extracted});
   }catch(error){
    errors.push({index:i,title:String(seg.title||''),error:error?.message||'Falha ao extrair segmento.'});
   }
  }
  return {projectId,total:segments.length,succeeded:results.length,failed:errors.length,results,errors};
 };
 const renderLongVideo=async input=>{
  const projectId=String(input?.projectId||'');
  if(!SAFE_ID.test(projectId))throw bad('projectId inválido.');
  const segments=Array.isArray(input?.segments)?input.segments:[];
  if(!segments.length||segments.length>50)throw bad('A montagem longa precisa conter de 1 a 50 segmentos.');
  const format=FORMATS[String(input.format||'1080p').toLowerCase()]?String(input.format).toLowerCase():'1080p';
  const [width,height]=FORMATS[format],fps=number(input.fps,30,24,60);
  await fs.mkdir(root,{recursive:true,mode:0o700});
  const inputs=[],filters=[],concatLabels=[];
  let totalDuration=0;
  let anyAudio=false;
  for(let i=0;i<segments.length;i++){
   const seg=segments[i]||{};
   if(!SAFE_ID.test(String(seg.objectId||'')))throw bad('Segmento '+(i+1)+' possui objectId inválido.');
   const item=await objectStorage.get(projectId,String(seg.objectId));
   const media=await probe(item.path);
   if(!media.video||media.duration<=0)throw bad('Segmento '+(i+1)+' não contém vídeo decodificável.',422);
   if(media.audioPresent)anyAudio=true;
   inputs.push({path:item.path,media,seg});
  }
  for(let i=0;i<inputs.length;i++){
   const {media,seg}=inputs[i];
   const start=number(seg.startSeconds,0,0,Math.max(0,media.duration-.25));
   const maxDur=media.duration-start;
   const requested=seg.endSeconds!==undefined?Number(seg.endSeconds)-start:maxDur;
   const duration=number(requested,maxDur,.25,Math.max(.25,maxDur));
   totalDuration+=duration;
   filters.push(`[${i}:v:0]trim=start=${start.toFixed(3)}:duration=${duration.toFixed(3)},setpts=PTS-STARTPTS,scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,fps=${fps},setsar=1,format=yuv420p[lv${i}]`);
   if(anyAudio){
    if(media.audioPresent){
     filters.push(`[${i}:a:0]atrim=start=${start.toFixed(3)}:duration=${duration.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000:async=1:first_pts=0,aformat=channel_layouts=stereo[la${i}]`);
    }else{
     filters.push(`anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=${duration.toFixed(3)},asetpts=PTS-STARTPTS[la${i}]`);
    }
    concatLabels.push(`[lv${i}][la${i}]`);
   }else{
    concatLabels.push(`[lv${i}]`);
   }
  }
  filters.push(`${concatLabels.join('')}concat=n=${inputs.length}:v=1:a=${anyAudio?1:0}[vout]${anyAudio?'[aout]':''}`);
  const id=randomUUID(),output=path.join(root,'export-'+id+'.mp4');
  const args=['-hide_banner','-y','-v','error'];
  for(const item of inputs)args.push('-i',item.path);
  args.push('-filter_complex',filters.join(';'),'-map','[vout]');
  if(anyAudio)args.push('-map','[aout]');
  args.push('-r',String(fps),'-c:v','libx264','-preset','veryfast','-crf',String(number(input.crf,20,16,28)),'-pix_fmt','yuv420p');
  if(anyAudio)args.push('-c:a','aac','-b:a','192k');
  args.push('-movflags','+faststart',output);
  await run(process.env.FFMPEG_PATH||'ffmpeg',args);
  const stat=await fs.stat(output);
  if(stat.size<1024)throw bad('FFmpeg produziu um vídeo longo vazio ou inválido.',422);
  const metadata=await probe(output);
  if(!metadata.video||metadata.video.width!==width||metadata.video.height!==height||metadata.duration<=0)throw bad('A validação final do vídeo longo falhou.',422);
  const safeTitle=String(input.title||'long-video').toLowerCase().replace(/[^a-z0-9]+/gi,'-').replace(/^-+|-+$/g,'').slice(0,48)||'long-video';
  const filename=`${safeTitle}-${id.slice(0,8)}.mp4`;
  const stored=await objectStorage.put(createReadStream(output),{projectId,objectId:id,filename,mimeType:'video/mp4'});
  return {id,filename,resultUrl:'/api/video-post-production/exports/'+id,storageObjectId:stored.id,storageUrl:'/api/storage/objects/'+stored.id+'?projectId='+encodeURIComponent(projectId),format:'mp4',codec:'h264',audioPresent:metadata.audioPresent,width:metadata.video.width,height:metadata.video.height,segmentsCount:inputs.length,estimatedDurationSeconds:totalDuration,durationSeconds:metadata.duration,sizeBytes:stat.size};
 };
 const get=async id=>{if(!/^[a-f0-9-]{36}$/.test(String(id)))throw bad('ID de exportação inválido.');const file=path.join(root,'export-'+id+'.mp4');try{const stat=await fs.stat(file);return {path:file,size:stat.size};}catch{throw bad('Exportação não encontrada.',404);}};
 return {render,extractShort,extractShortsBatch,renderLongVideo,get};
}

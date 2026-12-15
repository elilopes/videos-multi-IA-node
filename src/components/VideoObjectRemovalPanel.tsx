import {useEffect,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import {db,makeId,now} from '../lib/db';
import {syncProjectSnapshot,recordProjectEvent} from '../lib/project-sync';
import type {Project,GeneratedVideo} from '../lib/types';
type Props={project:Project;videos:GeneratedVideo[];onNotice:(message:string)=>void};
type Mapping={videoNodeId:string;videoInput:string;maskNodeId:string;maskInput:string;promptNodeId:string;promptInput:string};
type FrameBox={left:number;top:number;width:number;height:number};
async function readImageSize(file:File){const bitmap=await createImageBitmap(file);const size={width:bitmap.width,height:bitmap.height};bitmap.close();return size;}
async function hasRemovalPixels(file:File){const bitmap=await createImageBitmap(file);try{const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;const context=canvas.getContext('2d',{willReadFrequently:true});if(!context)throw Error('Não foi possível ler os pixels da máscara.');context.drawImage(bitmap,0,0);const pixels=context.getImageData(0,0,canvas.width,canvas.height).data;for(let i=0;i<pixels.length;i+=4){if(pixels[i+3]>16&&(pixels[i]*0.2126+pixels[i+1]*0.7152+pixels[i+2]*0.0722)>=128)return true;}return false;}finally{bitmap.close();}}
const field:React.CSSProperties={display:'grid',gap:5,fontSize:12};
const input:React.CSSProperties={width:'100%',padding:8,borderRadius:8,border:'1px solid var(--border,#444)',background:'var(--panel,#171717)',color:'inherit'};
async function uploadComfy(base:string,file:File){
 const form=new FormData();form.append('image',file,file.name);form.append('type','input');form.append('overwrite','true');
 const response=await fetch(base+'/upload/image',{method:'POST',body:form});const result=await response.json().catch(()=>({}));
 if(!response.ok||!result.name)throw Error(result.error?.message||result.error||'ComfyUI não aceitou '+file.name+'. Confirme se o nó de vídeo aceita upload via /upload/image.');
 return {name:result.name,subfolder:result.subfolder||'',type:result.type||'input'};
}
function findOutputVideo(history:any):{filename:string;subfolder:string;type:string;extension:string}|null{
 const accepted=/\.(mp4|webm|mov|mkv)$/i;
 const seen=new Set<any>();
 const visit=(value:any):any|null=>{
  if(!value||typeof value!=='object'||seen.has(value))return null;
  seen.add(value);
  if(typeof value.filename==='string'&&accepted.test(value.filename)){
   const extension=value.filename.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase()||'mp4';
   return {filename:value.filename,subfolder:typeof value.subfolder==='string'?value.subfolder:'',type:typeof value.type==='string'?value.type:'output',extension};
  }
  if(Array.isArray(value)){for(const item of value){const found=visit(item);if(found)return found;}return null;}
  for(const [key,child] of Object.entries(value)){
   // Frame sequences (images) are not valid final video artifacts.
   if(key==='images'||key==='gifs'||key==='videos'||key==='output'||key==='outputs'){
    const found=visit(child);if(found)return found;
   } else if(child&&typeof child==='object'){const found=visit(child);if(found)return found;}
  }
  return null;
 };
 return visit(history?.outputs);
}
export default function VideoObjectRemovalPanel({project,videos,onNotice}:Props){
 const [settings,setSettings]=useState<any>(null),[mapping,setMapping]=useState<Mapping>({videoNodeId:'',videoInput:'video',maskNodeId:'',maskInput:'image',promptNodeId:'',promptInput:'text'});
 const [videoId,setVideoId]=useState(''),[videoFile,setVideoFile]=useState<File|null>(null),[maskFile,setMaskFile]=useState<File|null>(null),[maskSourceKey,setMaskSourceKey]=useState(''),[frameBox,setFrameBox]=useState<FrameBox|null>(null),[prompt,setPrompt]=useState('Reconstruct the background naturally. Preserve camera motion, lighting, texture, perspective and temporal consistency. Remove the masked object completely.');
 const [busy,setBusy]=useState(false),[progress,setProgress]=useState(''),[elapsed,setElapsed]=useState(0),[brushSize,setBrushSize]=useState(32),[previewUrl,setPreviewUrl]=useState(''),[currentTime,setCurrentTime]=useState(0),[duration,setDuration]=useState(0),[playing,setPlaying]=useState(false); 
 const maskCanvasRef=useRef<HTMLCanvasElement|null>(null),videoPreviewRef=useRef<HTMLVideoElement|null>(null),drawingRef=useRef(false);
 const runLockRef=useRef(false);
 const selectedVideo=videos.find(v=>v.id===videoId);
 const maskSourceIdentity=videoFile?'file:'+previewUrl:'video:'+videoId+'|'+previewUrl;
 useEffect(()=>{if(videoFile){const url=URL.createObjectURL(videoFile);setPreviewUrl(url);setCurrentTime(0);setDuration(0);setPlaying(false);return()=>URL.revokeObjectURL(url);}setPreviewUrl(selectedVideo?.url||'');setCurrentTime(0);setDuration(0);setPlaying(false);},[videoFile,selectedVideo?.url]);
 useEffect(()=>{setMaskFile(null);setMaskSourceKey('');setFrameBox(null);const canvas=maskCanvasRef.current;if(canvas){canvas.width=0;canvas.height=0;}},[previewUrl]);
 const updateFrameBox=()=>{const video=videoPreviewRef.current;if(!video||!video.videoWidth||!video.videoHeight)return;const rect=video.getBoundingClientRect();const scale=Math.min(rect.width/video.videoWidth,rect.height/video.videoHeight);const width=video.videoWidth*scale,height=video.videoHeight*scale;setFrameBox({left:(rect.width-width)/2,top:(rect.height-height)/2,width,height});};
 useEffect(()=>{const video=videoPreviewRef.current;if(!video)return;const observer=new ResizeObserver(updateFrameBox);observer.observe(video);return()=>observer.disconnect();},[previewUrl]);
 const syncMaskFile=()=>{const canvas=maskCanvasRef.current;if(!canvas||!canvas.width||!canvas.height)return;const output=document.createElement('canvas');output.width=canvas.width;output.height=canvas.height;const ctx=output.getContext('2d');if(!ctx)return;ctx.fillStyle='#000';ctx.fillRect(0,0,output.width,output.height);ctx.drawImage(canvas,0,0);output.toBlob(blob=>{if(blob){setMaskFile(new File([blob],'object-removal-mask.png',{type:'image/png'}));setMaskSourceKey(maskSourceIdentity);}},'image/png');};
 const beginMask=(event:ReactPointerEvent<HTMLCanvasElement>)=>{const canvas=maskCanvasRef.current;if(!canvas)return;videoPreviewRef.current?.pause();drawingRef.current=true;canvas.setPointerCapture(event.pointerId);const rect=canvas.getBoundingClientRect(),ctx=canvas.getContext('2d');if(!ctx)return;ctx.strokeStyle='#fff';ctx.fillStyle='#fff';ctx.lineWidth=brushSize*Math.max(canvas.width/rect.width,canvas.height/rect.height);ctx.lineCap='round';ctx.lineJoin='round';const x=(event.clientX-rect.left)*canvas.width/rect.width,y=(event.clientY-rect.top)*canvas.height/rect.height;ctx.beginPath();ctx.arc(x,y,ctx.lineWidth/2,0,Math.PI*2);ctx.fill();ctx.beginPath();ctx.moveTo(x,y);};
 const paintMask=(event:ReactPointerEvent<HTMLCanvasElement>)=>{if(!drawingRef.current)return;const canvas=maskCanvasRef.current;if(!canvas)return;const rect=canvas.getBoundingClientRect(),ctx=canvas.getContext('2d');if(!ctx)return;ctx.lineTo((event.clientX-rect.left)*canvas.width/rect.width,(event.clientY-rect.top)*canvas.height/rect.height);ctx.stroke();};
 const endMask=()=>{if(!drawingRef.current)return;drawingRef.current=false;syncMaskFile();};
 const clearMask=()=>{const canvas=maskCanvasRef.current;if(!canvas)return;canvas.getContext('2d')?.clearRect(0,0,canvas.width,canvas.height);setMaskFile(null);setMaskSourceKey('');};
 const prepareMaskCanvas=()=>{const video=videoPreviewRef.current,canvas=maskCanvasRef.current;if(!video||!canvas||!video.videoWidth)return;canvas.width=video.videoWidth;canvas.height=video.videoHeight;setMaskFile(null);setMaskSourceKey('');updateFrameBox();};
 useEffect(()=>{let alive=true;void db.comfySettings.get('default').then(s=>{if(!alive||!s)return;setSettings(s);setMapping({videoNodeId:s.inpaintVideoNodeId||'',videoInput:s.inpaintVideoInput||'video',maskNodeId:s.inpaintMaskNodeId||'',maskInput:s.inpaintMaskInput||'image',promptNodeId:s.inpaintPromptNodeId||'',promptInput:s.inpaintPromptInput||'text'});});return()=>{alive=false;};},[project.id]);
 const setMap=(key:keyof Mapping,value:string)=>setMapping(old=>({...old,[key]:value}));
 const saveMapping=async()=>{const current=await db.comfySettings.get('default');if(!current){onNotice('Configure primeiro a URL e o workflow API no painel ComfyUI.');return;}const next={...current,inpaintVideoNodeId:mapping.videoNodeId,inpaintVideoInput:mapping.videoInput,inpaintMaskNodeId:mapping.maskNodeId,inpaintMaskInput:mapping.maskInput,inpaintPromptNodeId:mapping.promptNodeId,inpaintPromptInput:mapping.promptInput};await db.comfySettings.put(next);setSettings(next);onNotice('Mapeamento do workflow de remoção salvo neste navegador.');};
 const run=async()=>{
  if(runLockRef.current)return;runLockRef.current=true;
  const reject=(message:string)=>{runLockRef.current=false;onNotice(message);};
  const selected=videos.find(v=>v.id===videoId);
  if(!settings?.baseUrl||!settings?.workflowJson){reject('Configure o ComfyUI e importe um workflow API antes de executar.');return;}
  if(!selected&&!videoFile){reject('Selecione um vídeo do projeto ou envie um arquivo de vídeo.');return;}
  if(!maskFile){reject('Envie a máscara-semente PNG do objeto a remover.');return;}
  if(maskSourceKey!==maskSourceIdentity){reject('A máscara não corresponde ao vídeo atualmente selecionado. Desenhe ou carregue a máscara novamente.');return;}
  const preview=videoPreviewRef.current;if(!preview?.videoWidth||!preview.videoHeight){reject('Aguarde o carregamento dos metadados do vídeo antes de enviar a máscara.');return;}
  try{const dimensions=await readImageSize(maskFile);if(dimensions.width!==preview.videoWidth||dimensions.height!==preview.videoHeight){reject('A máscara PNG precisa ter exatamente '+preview.videoWidth+' × '+preview.videoHeight+' pixels para corresponder ao vídeo ('+dimensions.width+' × '+dimensions.height+' recebido).');return;}if(!await hasRemovalPixels(maskFile)){reject('A máscara não contém áreas brancas de remoção. Pinte o objeto de branco ou selecione um PNG com pixels brancos; preto significa preservar.');return;}}catch(error){reject(error instanceof Error?'Não foi possível validar a máscara PNG: '+error.message:'Não foi possível decodificar a máscara PNG. Selecione um arquivo PNG válido.');return;}
  if(!mapping.videoNodeId||!mapping.maskNodeId||!mapping.videoInput||!mapping.maskInput){reject('Configure os nós de entrada de vídeo e máscara.');return;}
  if((videoFile?.size||0)>250*1024*1024||maskFile.size>30*1024*1024){reject('Vídeo: máximo 250 MiB. Máscara: máximo 30 MiB.');return;}
  setBusy(true);setElapsed(0);setProgress('Preparando workflow e enviando os arquivos…');
  const base=String(settings.baseUrl).trim().replace(/\/+$/,'');let timer:ReturnType<typeof setInterval>|undefined;let activeRunId:string|undefined;
  try{
   let source:Blob,sourceName:string;
   if(videoFile){source=videoFile;sourceName=videoFile.name;}
   else{if(!selected?.url)throw Error('O vídeo selecionado não possui URL de origem.');const response=await fetch(selected.url,{credentials:'same-origin'});if(!response.ok)throw Error('Não foi possível recuperar o vídeo original do armazenamento do projeto.');source=await response.blob();sourceName=selected.title.replace(/[^a-z0-9._-]/gi,'_')+'.mp4';}
   if(source.size>250*1024*1024)throw Error('O vídeo excede 250 MiB.');
   const workflow=JSON.parse(settings.workflowJson);
   const patch=(nodeId:string,inputName:string,value:unknown)=>{const node=workflow[nodeId];if(!node?.inputs||!(inputName in node.inputs))throw Error('Mapeamento inválido: nó '+nodeId+' não possui a entrada '+inputName+'.');node.inputs[inputName]=value;};
   if(!workflow[mapping.videoNodeId]||!workflow[mapping.maskNodeId])throw Error('Os IDs dos nós não existem no workflow API importado.');
   const sourceFile=new File([source],sourceName,{type:source.type||'video/mp4'});
   const [uploadedVideo,uploadedMask]=await Promise.all([uploadComfy(base,sourceFile),uploadComfy(base,maskFile)]);
   patch(mapping.videoNodeId,mapping.videoInput,uploadedVideo.name);patch(mapping.maskNodeId,mapping.maskInput,uploadedMask.name);
   if(mapping.promptNodeId&&prompt.trim())patch(mapping.promptNodeId,mapping.promptInput,prompt.trim());
   const queue=await fetch(base+'/prompt',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({prompt:workflow,client_id:'multiai-video-inpainting-'+makeId()})});
   const queued=await queue.json().catch(()=>({}));if(!queue.ok||!queued.prompt_id)throw Error(queued.error?.message||queued.error||'ComfyUI não aceitou o workflow.');
   const promptId=String(queued.prompt_id),runId=makeId(),createdAt=now();activeRunId=runId;
   await db.comfyRuns.add({id:runId,projectId:project.id,promptId,workflowName:'Remoção generativa de objetos',status:'queued',createdAt,updatedAt:createdAt,outputs:[],workflowSnapshot:JSON.stringify(workflow),promptText:prompt});
   await recordProjectEvent({id:makeId(),projectId:project.id,type:'video.inpainting.queued',title:'Remoção generativa enviada ao ComfyUI',description:'Job '+promptId+' · '+sourceName,entityId:promptId,entityType:'comfyRun',createdAt});await syncProjectSnapshot(project.id);
   const started=Date.now();timer=setInterval(()=>setElapsed(Math.floor((Date.now()-started)/1000)),1000);let result:any=null;
   for(let attempt=0;attempt<360;attempt++){
    setProgress('ComfyUI processando · job '+promptId+' · '+Math.floor((Date.now()-started)/1000)+' s');await new Promise(resolve=>setTimeout(resolve,2000));
    const response=await fetch(base+'/history/'+encodeURIComponent(promptId));if(!response.ok)throw Error('Falha ao consultar histórico do ComfyUI (HTTP '+response.status+').');
    const history=await response.json();result=history[promptId]||history;
    const status=String(result?.status?.status_str||'').toLowerCase();
    if(activeRunId&&status!=='error')await db.comfyRuns.update(activeRunId,{status:'running',updatedAt:now()});
    if(status==='error'||result?.status?.messages?.some((m:any)=>JSON.stringify(m).includes('execution_error')))throw Error('Workflow ComfyUI falhou: '+JSON.stringify(result.status.messages||result.status).slice(0,1200));
    if(findOutputVideo(result))break;
    if(status==='success'||status==='completed')break;
   }
   const output=findOutputVideo(result);
   if(!output){const status=String(result?.status?.status_str||'').toLowerCase();if(status==='success'||status==='completed')throw Error('O workflow terminou, mas não retornou um arquivo de vídeo. Configure um nó de saída (ex.: VHS Video Combine); uma sequência de PNGs não é tratada como vídeo final.');throw Error('Tempo limite de 12 minutos: o ComfyUI não publicou um artefato de vídeo.');}
   setProgress('Baixando vídeo reconstruído do ComfyUI…');
   const view=new URL(base+'/view');view.searchParams.set('filename',output.filename);view.searchParams.set('subfolder',output.subfolder);view.searchParams.set('type',output.type);
   const rendered=await fetch(view.toString());if(!rendered.ok)throw Error('Não foi possível baixar o vídeo reconstruído do ComfyUI.');
   const blob=await rendered.blob();if(!blob.size||blob.size>250*1024*1024)throw Error('Vídeo de saída vazio ou maior que 250 MiB.');
   const assetId=makeId(),filename='inpainting-'+(selected?.title||sourceName).replace(/\.[^.]+$/,'').replace(/[^a-z0-9._-]/gi,'_')+'.'+output.extension,sourceUrl='/api/storage/objects/'+assetId+'?projectId='+encodeURIComponent(project.id)+'&filename='+encodeURIComponent(filename);
   const stored=await fetch(sourceUrl,{method:'PUT',credentials:'same-origin',headers:{'content-type':blob.type||({'webm':'video/webm','mov':'video/quicktime','mkv':'video/x-matroska'} as Record<string,string>)[output.extension]||'video/mp4'},body:blob});if(!stored.ok)throw Error('Vídeo reconstruído não pôde ser salvo no armazenamento Node (HTTP '+stored.status+').');
   const record:GeneratedVideo={id:assetId,projectId:project.id,sceneId:selected?.sceneId,title:'Remoção generativa — '+(selected?.title||sourceName),provider:'ComfyUI · Video Inpainting',status:'ready',durationSeconds:selected?.durationSeconds,url:sourceUrl,createdAt:now()};
   await db.videos.add(record);await db.generatedAssets.add({id:assetId,projectId:project.id,runId:promptId,sourceUrl,filename,mimeType:blob.type||({'webm':'video/webm','mov':'video/quicktime','mkv':'video/x-matroska'} as Record<string,string>)[output.extension]||'video/mp4',size:blob.size,providerId:'local',status:'available',createdAt:now()});
   await db.comfyRuns.update(runId,{status:'completed',outputs:[sourceUrl],updatedAt:now()});
   await recordProjectEvent({id:makeId(),projectId:project.id,type:'video.inpainting.completed',title:'Vídeo reconstruído importado',description:record.title+' · '+blob.size+' bytes',entityId:record.id,entityType:'video',createdAt:now()});
   await syncProjectSnapshot(project.id);onNotice('Remoção generativa concluída. O vídeo reconstruído foi salvo como um novo item; o original foi preservado.');
  }catch(error){const message=error instanceof Error?error.message:String(error);if(activeRunId)await db.comfyRuns.update(activeRunId,{status:'failed',error:message,updatedAt:now()}).catch(()=>{});onNotice('Remoção generativa falhou: '+message);}finally{if(timer)clearInterval(timer);runLockRef.current=false;setBusy(false);setProgress('');}
 };
 return <div className="planner-panel" style={{display:'grid',gap:10}}><h3>Remoção generativa completa · ComfyUI</h3><p>Envie o vídeo e uma máscara-semente. O workflow API precisa rastrear a máscara ao longo dos frames (SAM2/Track-Anything ou equivalente), executar video inpainting temporal (ProPainter/E2FGVI ou equivalente) e codificar o vídeo de saída. O original nunca é sobrescrito.</p><label style={field}>Vídeo do projeto<select style={input} value={videoId} onChange={e=>{setVideoId(e.target.value);setVideoFile(null);setMaskFile(null);}}><option value="">Usar arquivo enviado abaixo…</option>{videos.filter(v=>v.status==='ready'&&v.url).map(v=><option key={v.id} value={v.id}>{v.title}</option>)}</select></label><label style={field}>Ou enviar vídeo<input type="file" accept="video/*" onChange={e=>{setVideoFile(e.target.files?.[0]||null);setVideoId('');setMaskFile(null);}}/></label><section style={{display:'grid',gap:8}}><strong style={{fontSize:12}}>Máscara-semente no frame de referência</strong>{previewUrl?<><div style={{position:'relative',width:'100%',maxHeight:420,background:'#080808',overflow:'hidden',borderRadius:8}}><video ref={videoPreviewRef} src={previewUrl} muted playsInline onLoadedMetadata={e=>{prepareMaskCanvas();setDuration(e.currentTarget.duration||0);}} onTimeUpdate={e=>setCurrentTime(e.currentTarget.currentTime)} onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} style={{display:'block',width:'100%',maxHeight:420,objectFit:'contain'}}/><canvas ref={maskCanvasRef} style={{position:'absolute',left:frameBox?.left||0,top:frameBox?.top||0,width:frameBox?.width||0,height:frameBox?.height||0,touchAction:'none',cursor:'crosshair'}} onPointerDown={beginMask} onPointerMove={paintMask} onPointerUp={endMask} onPointerCancel={endMask} onPointerLeave={endMask}/></div><div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}><button type="button" className="secondary-button" onClick={()=>{const v=videoPreviewRef.current;if(!v)return;if(v.paused)void v.play();else v.pause();}}>{playing?'Pausar':'Reproduzir'}</button><input aria-label="Frame de referência" type="range" min="0" max={Math.max(duration,0.01)} step="0.01" value={Math.min(currentTime,duration||0)} onChange={e=>{const v=videoPreviewRef.current;if(v)v.currentTime=Number(e.target.value);setCurrentTime(Number(e.target.value));}} style={{flex:1,minWidth:140}}/><small>{currentTime.toFixed(2)}s / {duration.toFixed(2)}s</small></div></>:<p>Selecione um vídeo para desenhar a máscara diretamente sobre um frame.</p>}<label style={field}>Espessura do pincel: {brushSize}px<input type="range" min="4" max="120" step="2" value={brushSize} onChange={e=>setBrushSize(Number(e.target.value))}/></label><div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}><button type="button" className="secondary-button" onClick={clearMask}>Limpar máscara</button><small>{maskFile?'Máscara PNG pronta para envio.':'Pinte de branco sobre o objeto; áreas pretas serão preservadas.'}</small></div><label style={field}>Ou carregar máscara PNG pronta<input type="file" accept="image/png" onChange={async e=>{const file=e.target.files?.[0];if(!file){setMaskFile(null);setMaskSourceKey('');return;}const video=videoPreviewRef.current;if(!video?.videoWidth||!video.videoHeight){onNotice('Carregue o vídeo e aguarde o frame aparecer antes de selecionar a máscara.');e.currentTarget.value='';return;}try{const dimensions=await readImageSize(file);if(dimensions.width!==video.videoWidth||dimensions.height!==video.videoHeight){onNotice('Dimensões incompatíveis: o vídeo exige '+video.videoWidth+' × '+video.videoHeight+' pixels; a máscara possui '+dimensions.width+' × '+dimensions.height+'.');e.currentTarget.value='';setMaskFile(null);setMaskSourceKey('');return;}setMaskFile(file);setMaskSourceKey(maskSourceIdentity);}catch{onNotice('Arquivo PNG inválido ou não decodificável.');e.currentTarget.value='';setMaskFile(null);setMaskSourceKey('');}}}/></label></section><label style={field}>Instrução de reconstrução<textarea style={{...input,minHeight:64}} value={prompt} onChange={e=>setPrompt(e.target.value)}/></label><details><summary>Mapeamento dos nós do workflow API</summary><p>Informe os IDs dos nós e os nomes exatos das entradas do workflow importado.</p><div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))',gap:8}}>{([['videoNodeId','Nó do vídeo'],['videoInput','Entrada do vídeo'],['maskNodeId','Nó da máscara-semente'],['maskInput','Entrada da máscara'],['promptNodeId','Nó do prompt (opcional)'],['promptInput','Entrada do prompt']] as const).map(([key,label])=><label key={key} style={field}>{label}<input style={input} value={mapping[key]} onChange={e=>setMap(key,e.target.value)}/></label>)}</div><button className="secondary-button" onClick={()=>void saveMapping()}>Salvar mapeamento</button></details><button className="primary-button" disabled={busy||(!videoId&&!videoFile)||!maskFile} onClick={()=>void run()}>{busy?'Processando no ComfyUI…':'Remover objeto e reconstruir vídeo'}</button>{progress&&<p aria-live="polite">{progress} · {elapsed}s</p>}<small>Requer CORS habilitado no ComfyUI para a origem do estúdio e um workflow de vídeo com tracking temporal, inpainting e nó de saída de vídeo. A máscara enviada é uma referência inicial; a propagação é executada pelo tracker do workflow.</small></div>;
}

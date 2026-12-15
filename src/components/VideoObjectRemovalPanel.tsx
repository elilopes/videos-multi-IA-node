import {useEffect,useState} from 'react';
import {db,makeId,now} from '../lib/db';
import {syncProjectSnapshot,recordProjectEvent} from '../lib/project-sync';
import type {Project,GeneratedVideo} from '../lib/types';
type Props={project:Project;videos:GeneratedVideo[];onNotice:(message:string)=>void};
type Mapping={videoNodeId:string;videoInput:string;maskNodeId:string;maskInput:string;promptNodeId:string;promptInput:string};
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
 const [videoId,setVideoId]=useState(''),[videoFile,setVideoFile]=useState<File|null>(null),[maskFile,setMaskFile]=useState<File|null>(null),[prompt,setPrompt]=useState('Reconstruct the background naturally. Preserve camera motion, lighting, texture, perspective and temporal consistency. Remove the masked object completely.');
 const [busy,setBusy]=useState(false),[progress,setProgress]=useState(''),[elapsed,setElapsed]=useState(0);
 useEffect(()=>{let alive=true;void db.comfySettings.get('default').then(s=>{if(!alive||!s)return;setSettings(s);setMapping({videoNodeId:s.inpaintVideoNodeId||'',videoInput:s.inpaintVideoInput||'video',maskNodeId:s.inpaintMaskNodeId||'',maskInput:s.inpaintMaskInput||'image',promptNodeId:s.inpaintPromptNodeId||'',promptInput:s.inpaintPromptInput||'text'});});return()=>{alive=false;};},[project.id]);
 const setMap=(key:keyof Mapping,value:string)=>setMapping(old=>({...old,[key]:value}));
 const saveMapping=async()=>{const current=await db.comfySettings.get('default');if(!current){onNotice('Configure primeiro a URL e o workflow API no painel ComfyUI.');return;}const next={...current,inpaintVideoNodeId:mapping.videoNodeId,inpaintVideoInput:mapping.videoInput,inpaintMaskNodeId:mapping.maskNodeId,inpaintMaskInput:mapping.maskInput,inpaintPromptNodeId:mapping.promptNodeId,inpaintPromptInput:mapping.promptInput};await db.comfySettings.put(next);setSettings(next);onNotice('Mapeamento do workflow de remoção salvo neste navegador.');};
 const run=async()=>{
  const selected=videos.find(v=>v.id===videoId);
  if(!settings?.baseUrl||!settings?.workflowJson){onNotice('Configure o ComfyUI e importe um workflow API antes de executar.');return;}
  if(!selected&&!videoFile){onNotice('Selecione um vídeo do projeto ou envie um arquivo de vídeo.');return;}
  if(!maskFile){onNotice('Envie a máscara-semente PNG do objeto a remover.');return;}
  if(!mapping.videoNodeId||!mapping.maskNodeId||!mapping.videoInput||!mapping.maskInput){onNotice('Configure os nós de entrada de vídeo e máscara.');return;}
  if((videoFile?.size||0)>250*1024*1024||maskFile.size>30*1024*1024){onNotice('Vídeo: máximo 250 MiB. Máscara: máximo 30 MiB.');return;}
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
   await recordProjectEvent({id:makeId(),projectId,type:'video.inpainting.queued',title:'Remoção generativa enviada ao ComfyUI',description:'Job '+promptId+' · '+sourceName,entityId:promptId,entityType:'comfyRun',createdAt});await syncProjectSnapshot(project.id);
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
  }catch(error){const message=error instanceof Error?error.message:String(error);if(activeRunId)await db.comfyRuns.update(activeRunId,{status:'failed',error:message,updatedAt:now()}).catch(()=>{});onNotice('Remoção generativa falhou: '+message);}finally{if(timer)clearInterval(timer);setBusy(false);setProgress('');}
 };
 return <div className="planner-panel" style={{display:'grid',gap:10}}><h3>Remoção generativa completa · ComfyUI</h3><p>Envie o vídeo e uma máscara-semente. O workflow API precisa rastrear a máscara ao longo dos frames (SAM2/Track-Anything ou equivalente), executar video inpainting temporal (ProPainter/E2FGVI ou equivalente) e codificar o vídeo de saída. O original nunca é sobrescrito.</p><label style={field}>Vídeo do projeto<select style={input} value={videoId} onChange={e=>setVideoId(e.target.value)}><option value="">Usar arquivo enviado abaixo…</option>{videos.filter(v=>v.status==='ready'&&v.url).map(v=><option key={v.id} value={v.id}>{v.title}</option>)}</select></label><label style={field}>Ou enviar vídeo<input type="file" accept="video/*" onChange={e=>setVideoFile(e.target.files?.[0]||null)}/></label><label style={field}>Máscara-semente do objeto (PNG; branco = remover, preto = preservar)<input type="file" accept="image/png" onChange={e=>setMaskFile(e.target.files?.[0]||null)}/></label><label style={field}>Instrução de reconstrução<textarea style={{...input,minHeight:64}} value={prompt} onChange={e=>setPrompt(e.target.value)}/></label><details><summary>Mapeamento dos nós do workflow API</summary><p>Informe os IDs dos nós e os nomes exatos das entradas do workflow importado.</p><div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))',gap:8}}>{([['videoNodeId','Nó do vídeo'],['videoInput','Entrada do vídeo'],['maskNodeId','Nó da máscara-semente'],['maskInput','Entrada da máscara'],['promptNodeId','Nó do prompt (opcional)'],['promptInput','Entrada do prompt']] as const).map(([key,label])=><label key={key} style={field}>{label}<input style={input} value={mapping[key]} onChange={e=>setMap(key,e.target.value)}/></label>)}</div><button className="secondary-button" onClick={()=>void saveMapping()}>Salvar mapeamento</button></details><button className="primary-button" disabled={busy||(!videoId&&!videoFile)||!maskFile} onClick={()=>void run()}>{busy?'Processando no ComfyUI…':'Remover objeto e reconstruir vídeo'}</button>{progress&&<p aria-live="polite">{progress} · {elapsed}s</p>}<small>Requer CORS habilitado no ComfyUI para a origem do estúdio e um workflow de vídeo com tracking temporal, inpainting e nó de saída de vídeo. A máscara enviada é uma referência inicial; a propagação é executada pelo tracker do workflow.</small></div>;
}

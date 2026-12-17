import { useEffect, useRef, useState, type ReactNode } from 'react';
import { db } from '../lib/db';
import { syncProjectSnapshot } from '../lib/project-sync';
import { AudioLines, CheckCircle2, CircleAlert, Film, ImagePlus, LoaderCircle } from 'lucide-react';
import SubtitleStudioPanel from './SubtitleStudioPanel';

type Engine={id:string;name:string;repository:string;license:string;tasks:string[];description:string};
type Asset={id:string;name:string;type:'image'|'video'|'audio'};
type Preflight={ready:boolean;status:string;message:string;checks:{id:string;label:string;status:string}[];requirements:{repository:string;license:string}};
type FaceCandidate={id:string;firstSeen:number;lastSeen:number;sampleCount:number;confidence:number;bbox:number[];thumbnail?:string|null};
type FaceScan={scanId:string;duration:number;faces:FaceCandidate[];poseTracking?:{estimator:string;landmarks:string[];coverage:number;handCoverage:number}};
type Job={id:string;kind:string;status:string;stage:string;progress:number;error?:string;result?:{fileName:string;size:number;asset?:any};logs:{at:string;stream:string;message:string}[]};
const taskLabels:Record<string,string>={'image-audio':'Imagem + áudio → avatar falante','video-audio':'Vídeo + áudio → sincronização labial'};
export default function AvatarLipSyncPanel({projectId,onNotice}:{projectId:string;onNotice:(message:string)=>void}){
 const [engines,setEngines]=useState<Engine[]>([]);
 const [engine,setEngine]=useState('musetalk');
 const [task,setTask]=useState('image-audio');
 const [image,setImage]=useState<Asset|null>(null);
 const [video,setVideo]=useState<Asset|null>(null);
 const [audio,setAudio]=useState<Asset|null>(null);
 const [preflight,setPreflight]=useState<Preflight|null>(null);
 const [busy,setBusy]=useState('');
 const [hardware,setHardware]=useState<any>(null);
 const [runtime,setRuntime]=useState<any>(null);
 const [job,setJob]=useState<Job|null>(null);
 const [faceScan,setFaceScan]=useState<FaceScan|null>(null);
 const [selectedFace,setSelectedFace]=useState('');
 const savedJobs=useRef(new Set<string>());
 const current=engines.find(x=>x.id===engine);
 const loadCatalog=async()=>{
  try{const response=await fetch('/api/avatar-lipsync/catalog',{credentials:'same-origin'});const data=await response.json();if(!response.ok)throw new Error(data.error||'Falha ao carregar motores.');setEngines(data.engines||[]);const hw=await fetch('/api/avatar-lipsync/hardware',{credentials:'same-origin'});if(hw.ok)setHardware(await hw.json());}
  catch(e){onNotice(e instanceof Error?e.message:'Falha ao carregar motores.');}
 };
 useEffect(()=>{void loadCatalog();},[]);
 useEffect(()=>{let alive=true;void fetch('/api/avatar-lipsync/status?engine='+encodeURIComponent(engine),{credentials:'same-origin'}).then(r=>r.json()).then(v=>{if(alive)setRuntime(v);}).catch(()=>{});return()=>{alive=false;};},[engine]);
 useEffect(()=>{if(job?.kind==='install'&&job.status==='succeeded'){void fetch('/api/avatar-lipsync/status?engine='+encodeURIComponent(engine),{credentials:'same-origin'}).then(r=>r.json()).then(setRuntime).catch(()=>{});}},[job?.id,job?.status,job?.kind,engine]);
 useEffect(()=>{if(job?.status==='succeeded'&&job.result?.asset&&!savedJobs.current.has(job.id)){void db.generatedAssets.put(job.result.asset).then(()=>{savedJobs.current.add(job.id);return syncProjectSnapshot(projectId);}).then(()=>onNotice('MP4 final salvo automaticamente na biblioteca de mídia do projeto.')).catch(e=>onNotice(e instanceof Error?'MP4 salvo no backend, mas a sincronização local falhou: '+e.message:'Falha ao sincronizar a biblioteca local.'));}},[job?.id,job?.status,job?.result?.asset,projectId,onNotice]);
 useEffect(()=>{if(!job||['succeeded','failed','cancelled'].includes(job.status))return;let alive=true;const timer=window.setInterval(()=>{void fetch('/api/avatar-lipsync/jobs/'+job.id,{credentials:'same-origin'}).then(r=>r.json()).then(v=>{if(alive&&v.job)setJob(v.job);}).catch(()=>{});},1800);return()=>{alive=false;window.clearInterval(timer);};},[job?.id,job?.status]);
 const upload=async(file:File,kind:'image'|'video'|'audio')=>{
  const allowed=kind==='image'?file.type.startsWith('image/'):kind==='video'?file.type.startsWith('video/'):file.type.startsWith('audio/');
  if(!allowed){onNotice('O formato do arquivo não corresponde ao campo selecionado.');return;}
  const limit=kind==='image'?20:kind==='audio'?200:240;
  if(file.size>limit*1024*1024){onNotice('O arquivo excede o limite de '+limit+' MB.');return;}
  setBusy(kind);
  try{
   const id=crypto.randomUUID().replace(/-/g,'');
   const response=await fetch('/api/storage/objects/'+id+'?projectId='+encodeURIComponent(projectId)+'&filename='+encodeURIComponent(file.name),{method:'PUT',credentials:'same-origin',headers:{'content-type':file.type||'application/octet-stream'},body:file});
   const data=await response.json();if(!response.ok)throw new Error(data.error||'Falha ao armazenar arquivo.');
   const asset={id,name:file.name,type:kind};
   if(kind==='image')setImage(asset);else if(kind==='video'){setVideo(asset);setFaceScan(null);setSelectedFace('');}else setAudio(asset);
   setPreflight(null);onNotice('Arquivo armazenado no projeto.');
  }catch(e){onNotice(e instanceof Error?e.message:'Falha no upload.');}finally{setBusy('');}
 };
 const scanFaces=async()=>{if(!video){onNotice('Selecione um vídeo antes de detectar rostos.');return;}setBusy('faces');setFaceScan(null);setSelectedFace('');try{const r=await fetch('/api/avatar-lipsync/faces',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId,videoId:video.id,engine})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Falha na detecção de rostos.');setFaceScan(d.analysis);setSelectedFace('');const pose=d.analysis.poseTracking;onNotice((d.analysis.faces?.length||0)+' pessoa(s) rastreadas. '+(pose?Math.round(pose.coverage*100)+'% das amostras com cabeça, ombros e quadril; mãos visíveis em '+Math.round(pose.handCoverage*100)+'%.':'Detecção corporal indisponível; será usado recorte facial ampliado.')+' Selecione a pessoa que receberá a nova voz.');}catch(e){onNotice(e instanceof Error?e.message:'Falha na análise facial.');}finally{setBusy('');}};
 const check=async()=>{
  if(!audio||(task==='image-audio'&&!image)||(task==='video-audio'&&!video)){onNotice('Adicione os arquivos exigidos pela operação selecionada.');return;}
  setBusy('preflight');setPreflight(null);
  try{
   const response=await fetch('/api/avatar-lipsync/preflight',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId,engine,task,assets:{imageId:image?.id,videoId:video?.id,audioId:audio.id}})});
   const data=await response.json();if(!response.ok)throw new Error(data.error||'Falha na verificação.');
   setPreflight(data.result);
  }catch(e){onNotice(e instanceof Error?e.message:'Falha na verificação do runtime.');}finally{setBusy('');}
 };
 const install=async()=>{setBusy('install');try{const r=await fetch('/api/avatar-lipsync/install',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({engine})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Falha ao iniciar instalação.');setJob(d.job);onNotice('Instalação enfileirada.');}catch(e){onNotice(e instanceof Error?e.message:'Falha ao instalar motor.');}finally{setBusy('');}};
 const generate=async()=>{if(!audio||(task==='image-audio'&&!image)||(task==='video-audio'&&(!video||!faceScan||!selectedFace))){onNotice(task==='video-audio'?'Analise o vídeo e selecione a pessoa que receberá a nova voz.':'Adicione os arquivos exigidos.');return;}setBusy('generate');try{const r=await fetch('/api/avatar-lipsync/jobs',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId,engine,task,assets:{imageId:image?.id,videoId:video?.id,audioId:audio.id},options:task==='video-audio'?{faceScanId:faceScan?.scanId,faceTrackId:selectedFace}:{}})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Falha ao enfileirar inferência.');setJob(d.job);onNotice('Inferência enfileirada.');}catch(e){onNotice(e instanceof Error?e.message:'Falha ao enfileirar.');}finally{setBusy('');}};
 const cancel=async()=>{if(!job)return;const r=await fetch('/api/avatar-lipsync/jobs/'+job.id,{method:'DELETE',credentials:'same-origin'});const d=await r.json();if(r.ok&&d.job)setJob(d.job);};
 const fileField=(label:string,kind:'image'|'video'|'audio',asset:Asset|null,accept:string,icon:ReactNode)=><label className="form-field"><span>{label}</span><span className="secondary-button" style={{display:'flex',alignItems:'center',gap:8,cursor:'pointer'}}>{icon}{busy===kind?<LoaderCircle size={15} className="spin"/>:asset?asset.name:'Selecionar arquivo'}<input type="file" accept={accept} hidden disabled={Boolean(busy)} onChange={e=>{const f=e.target.files?.[0];if(f)void upload(f,kind);e.currentTarget.value='';}}/></span>{asset&&<small>Armazenado · {asset.id}</small>}</label>;
 return <section className="section-block">
  <div className="section-heading"><div><h2>Avatar & Lip Sync Studio</h2><p>Crie um apresentador virtual enquadrado da cintura para cima, com cabeça, tronco e as duas mãos dentro do quadro, ou sincronize a boca de uma pessoa em um vídeo.</p></div><span className="status-pill">Runtime nativo</span></div>
  <div className="form-grid">
   <label className="form-field"><span>Operação</span><select value={task} onChange={e=>{const next=e.target.value;setTask(next);setPreflight(null);setFaceScan(null);setSelectedFace('');const compatible=engines.find(x=>x.tasks.includes(next));if(compatible)setEngine(compatible.id);}}><option value="image-audio">{taskLabels['image-audio']}</option><option value="video-audio">{taskLabels['video-audio']}</option></select></label>
   <label className="form-field"><span>Motor de IA</span><select value={engine} onChange={e=>{setEngine(e.target.value);setPreflight(null);setFaceScan(null);setSelectedFace('');}}>{engines.filter(x=>x.tasks.includes(task)).map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
  </div>
  {task==='image-audio'?fileField('Imagem do avatar · cintura para cima','image',image,'image/*',<ImagePlus size={16}/>):fileField('Vídeo de origem','video',video,'video/*',<Film size={16}/>)}
  {task==='video-audio'&&video&&<div className="section-block"><div className="section-heading"><div><h3>Selecionar pessoa no vídeo</h3><p>Detecte e acompanhe cada rosto ao longo da gravação. A nova voz será aplicada somente à pessoa selecionada.</p></div><button className="secondary-button" disabled={Boolean(busy)||!runtime?.installed} onClick={()=>void scanFaces()}>{busy==='faces'?'Analisando…':'Detectar e rastrear rostos'}</button></div>
   {faceScan&&<div className="character-grid">{faceScan.faces.map((face,i)=><button type="button" key={face.id} className={'character-card character-card-button '+(selectedFace===face.id?'active':'')} onClick={()=>setSelectedFace(face.id)}><div className="character-avatar">{face.thumbnail?<img src={face.thumbnail} alt={'Pessoa '+(i+1)}/>:<Film size={24}/>}</div><div><strong>Pessoa {i+1}</strong><p>{face.sampleCount} amostras · {face.confidence.toFixed(2)} confiança</p><small>{face.firstSeen.toFixed(1)}s–{face.lastSeen.toFixed(1)}s</small></div></button>)}</div>}
   {faceScan&&<p className="planner-note">{faceScan.faces.length} pessoa(s) detectada(s). {faceScan.poseTracking?'MediaPipe Pose · '+Math.round(faceScan.poseTracking.coverage*100)+'% cabeça/ombros/quadril · '+Math.round(faceScan.poseTracking.handCoverage*100)+'% ambas as mãos/pulsos.':'Landmarks corporais indisponíveis; recorte baseado no rosto.'} Selecionada: {faceScan.faces.find(x=>x.id===selectedFace)?'Pessoa '+(faceScan.faces.findIndex(x=>x.id===selectedFace)+1):'nenhuma'}.</p>}
  </div>}
  {task==='image-audio'&&<p className="planner-note">Composição obrigatória do avatar: plano médio da cintura para cima, cabeça completa e ambas as mãos visíveis. Evite enquadramento de rosto ou corpo inteiro; o arquivo de referência deve respeitar esse enquadramento.</p>}
  {fileField('Áudio de voz','audio',audio,'audio/*',<AudioLines size={16}/>)}
  {current&&<p className="planner-note">{current.description} · <a href={current.repository} target="_blank" rel="noreferrer">Repositório oficial</a> · Licença declarada: {current.license}</p>}
  {hardware&&<p className="planner-note">Hardware: {hardware.nvidia?.available?hardware.nvidia.gpus.map((g:any)=>g.name+' · '+g.memoryGB.toFixed(1)+' GB VRAM').join(' / '):'GPU NVIDIA não detectada'} · {hardware.totalMemoryGB} GB RAM</p>}
  {runtime&&<article className="conversation-row"><strong>{runtime.installed?'Ambiente instalado e checkpoints encontrados':'Ambiente incompleto'}</strong><p>Python {runtime.requirements?.python} · PyTorch {runtime.requirements?.torch} · CUDA {runtime.requirements?.cuda} · VRAM mínima {runtime.requirements?.minimumVramGB} GB</p>{runtime.torch?.gpus?.map((g:any)=><small key={g.name}>{g.name} · {g.vramGB} GB</small>)}</article>}
  <div className="context-inline-actions"><button className="secondary-button" disabled={Boolean(busy)||Boolean(job&&!['succeeded','failed','cancelled'].includes(job.status))} onClick={()=>void install()}>{busy==='install'?'Instalando…':'Instalar ambiente + pesos'}</button><button className="secondary-button" disabled={Boolean(busy)} onClick={()=>void check()}>Verificar arquivos</button><button className="primary-button" disabled={Boolean(busy)||!runtime?.installed||!runtime?.hardwareCompatible||(task==='video-audio'&&(!faceScan||!selectedFace))||Boolean(job&&!['succeeded','failed','cancelled'].includes(job.status))} onClick={()=>void generate()}>{busy==='generate'?'Enfileirando…':'Executar inferência'}</button></div>
  {job&&<article className="conversation-row"><strong>{job.kind==='install'?'Instalação':'Inferência'} · {job.status}</strong><p>{job.stage} · {job.progress}%</p><progress max="100" value={job.progress}/>{job.error&&<p>{job.error}</p>}{!['succeeded','failed','cancelled'].includes(job.status)&&<button className="secondary-button" onClick={()=>void cancel()}>Cancelar</button>}{job.status==='succeeded'&&job.result&&<p><a href={'/api/avatar-lipsync/jobs/'+job.id+'/output'}>Baixar MP4 · {job.result.fileName}</a></p>}<details><summary>Logs</summary>{job.logs.slice(-25).map((l,i)=><p key={i}><small>{l.stream}: {l.message}</small></p>)}</details></article>}
  <SubtitleStudioPanel projectId={projectId} onNotice={onNotice}/>
  {preflight&&<article className="conversation-row"><strong>{preflight.ready?'Runtime declarado disponível':'Runtime ainda não instalado/configurado'}</strong><p>{preflight.message}</p>{preflight.checks.map(x=><p key={x.id}>{x.status==='ready'?<CheckCircle2 size={15}/>:<CircleAlert size={15}/>} {x.label}: {x.status}</p>)}<small>O preflight verifica os arquivos e a compatibilidade do runtime; a geração ocorre somente ao iniciar um job de inferência.</small></article>}
 </section>;
}

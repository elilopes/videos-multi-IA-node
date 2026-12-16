import { useEffect, useState, type ReactNode } from 'react';
import { AudioLines, CheckCircle2, CircleAlert, Film, ImagePlus, LoaderCircle, Upload } from 'lucide-react';

type Engine={id:string;name:string;repository:string;license:string;tasks:string[];description:string};
type Asset={id:string;name:string;type:'image'|'video'|'audio'};
type Preflight={ready:boolean;status:string;message:string;checks:{id:string;label:string;status:string}[];requirements:{repository:string;license:string}};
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
 const [loaded,setLoaded]=useState(false);
 const current=engines.find(x=>x.id===engine);
 const loadCatalog=async()=>{
  try{const response=await fetch('/api/avatar-lipsync/catalog',{credentials:'same-origin'});const data=await response.json();if(!response.ok)throw new Error(data.error||'Falha ao carregar motores.');setEngines(data.engines||[]);setLoaded(true);}
  catch(e){onNotice(e instanceof Error?e.message:'Falha ao carregar motores.');}
 };
 useEffect(()=>{void loadCatalog();},[]);
 const upload=async(file:File,kind:'image'|'video'|'audio')=>{
  const allowed=kind==='image'?file.type.startsWith('image/'):kind==='video'?file.type.startsWith('video/'):file.type.startsWith('audio/');
  if(!allowed){onNotice('O formato do arquivo não corresponde ao campo selecionado.');return;}
  const limit=kind==='image'?20:kind==='audio'?200:1024;
  if(file.size>limit*1024*1024){onNotice('O arquivo excede o limite de '+limit+' MB.');return;}
  setBusy(kind);
  try{
   const id=crypto.randomUUID().replace(/-/g,'');
   const response=await fetch('/api/storage/objects/'+id+'?projectId='+encodeURIComponent(projectId)+'&filename='+encodeURIComponent(file.name),{method:'PUT',credentials:'same-origin',headers:{'content-type':file.type||'application/octet-stream'},body:file});
   const data=await response.json();if(!response.ok)throw new Error(data.error||'Falha ao armazenar arquivo.');
   const asset={id,name:file.name,type:kind};
   if(kind==='image')setImage(asset);else if(kind==='video')setVideo(asset);else setAudio(asset);
   setPreflight(null);onNotice('Arquivo armazenado no projeto.');
  }catch(e){onNotice(e instanceof Error?e.message:'Falha no upload.');}finally{setBusy('');}
 };
 const check=async()=>{
  if(!audio||(task==='image-audio'&&!image)||(task==='video-audio'&&!video)){onNotice('Adicione os arquivos exigidos pela operação selecionada.');return;}
  setBusy('preflight');setPreflight(null);
  try{
   const response=await fetch('/api/avatar-lipsync/preflight',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId,engine,task,assets:{imageId:image?.id,videoId:video?.id,audioId:audio.id}})});
   const data=await response.json();if(!response.ok)throw new Error(data.error||'Falha na verificação.');
   setPreflight(data.result);
  }catch(e){onNotice(e instanceof Error?e.message:'Falha na verificação do runtime.');}finally{setBusy('');}
 };
 const fileField=(label:string,kind:'image'|'video'|'audio',asset:Asset|null,accept:string,icon:ReactNode)=><label className="form-field"><span>{label}</span><span className="secondary-button" style={{display:'flex',alignItems:'center',gap:8,cursor:'pointer'}}>{icon}{busy===kind?<LoaderCircle size={15} className="spin"/>:asset?asset.name:'Selecionar arquivo'}<input type="file" accept={accept} hidden disabled={Boolean(busy)} onChange={e=>{const f=e.target.files?.[0];if(f)void upload(f,kind);e.currentTarget.value='';}}/></span>{asset&&<small>Armazenado · {asset.id}</small>}</label>;
 return <section className="section-block">
  <div className="section-heading"><div><h2>Avatar & Lip Sync Studio</h2><p>Crie avatares falantes a partir de imagem e áudio ou sincronize a boca de uma pessoa em um vídeo com uma nova faixa de voz.</p></div><span className="status-pill">Runtime nativo</span></div>
  <div className="form-grid">
   <label className="form-field"><span>Operação</span><select value={task} onChange={e=>{setTask(e.target.value);setPreflight(null);}}><option value="image-audio">{taskLabels['image-audio']}</option><option value="video-audio">{taskLabels['video-audio']}</option></select></label>
   <label className="form-field"><span>Motor de IA</span><select value={engine} onChange={e=>{setEngine(e.target.value);setPreflight(null);}}>{engines.filter(x=>x.tasks.includes(task)).map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
  </div>
  {task==='image-audio'?fileField('Imagem do avatar','image',image,'image/*',<ImagePlus size={16}/>):fileField('Vídeo de origem','video',video,'video/*',<Film size={16}/>)}
  {fileField('Áudio de voz','audio',audio,'audio/*',<AudioLines size={16}/>)}
  {current&&<p className="planner-note">{current.description} · <a href={current.repository} target="_blank" rel="noreferrer">Repositório oficial</a> · Licença declarada: {current.license}</p>}
  <div className="context-inline-actions"><button className="primary-button" disabled={Boolean(busy)} onClick={()=>void check()}>{busy==='preflight'?<LoaderCircle size={15} className="spin"/>:<Upload size={15}/>} Verificar arquivos e runtime</button></div>
  {preflight&&<article className="conversation-row"><strong>{preflight.ready?'Runtime declarado disponível':'Runtime ainda não instalado/configurado'}</strong><p>{preflight.message}</p>{preflight.checks.map(x=><p key={x.id}>{x.status==='ready'?<CheckCircle2 size={15}/>:<CircleAlert size={15}/>} {x.label}: {x.status}</p>)}<small>Esta etapa é somente preflight; nenhum vídeo foi gerado. Próxima etapa: instalar e integrar o runner oficial validado de cada modelo.</small></article>}
 </section>;
}

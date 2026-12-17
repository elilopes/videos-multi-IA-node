import { useEffect, useState } from 'react';
import { Captions, CircleAlert, FileAudio } from 'lucide-react';
import SubtitleTimelineEditor from './SubtitleTimelineEditor';

type Model={id:string;name:string;description:string;size:string};
type Asset={id:string;filename:string;sourceUrl:string;mimeType:string;size:number};
type Job={id:string;kind?:string;status:string;stage:string;progress:number;error?:string;result?:{language?:string;duration?:number;segments?:number;model?:string;assets?:Asset[];pythonVersion?:string;models?:string[]};logs:{at:string;stream:string;message:string}[]};

export default function SubtitleStudioPanel({projectId,onNotice}:{projectId:string;onNotice:(message:string)=>void}){
 const [models,setModels]=useState<Model[]>([]);
 const [model,setModel]=useState('small');
 const [language,setLanguage]=useState('pt');
 const [formats,setFormats]=useState<string[]>(['srt','vtt']);
 const [wordTimestamps,setWordTimestamps]=useState(true);
 const [media,setMedia]=useState<{id:string;name:string;mimeType:string}|null>(null);
 const [busy,setBusy]=useState('');
 const [installed,setInstalled]=useState(false);
 const [status,setStatus]=useState<any>(null);
 const [job,setJob]=useState<Job|null>(null);
 const [libras,setLibras]=useState(false);

 const refreshStatus=async()=>{const r=await fetch('/api/subtitles/status',{credentials:'same-origin'});if(r.ok){const data=await r.json();setStatus(data);setInstalled(Boolean(data.installed));}};
 useEffect(()=>{let alive=true;void Promise.all([fetch('/api/subtitles/catalog',{credentials:'same-origin'}).then(r=>r.json()),fetch('/api/subtitles/status',{credentials:'same-origin'}).then(r=>r.json())]).then(([catalog,state])=>{if(!alive)return;setModels(catalog.models||[]);setStatus(state);setInstalled(Boolean(state.installed));}).catch(e=>onNotice(e instanceof Error?e.message:'Falha ao carregar modelos de legendas.'));return()=>{alive=false;};},[]);
 useEffect(()=>{if(!job||['succeeded','failed','cancelled'].includes(job.status))return;let alive=true;const timer=window.setInterval(()=>{void fetch('/api/subtitles/jobs/'+job.id,{credentials:'same-origin'}).then(r=>r.json()).then(v=>{if(alive&&v.job)setJob(v.job);}).catch(()=>{});},1800);return()=>{alive=false;window.clearInterval(timer);};},[job?.id,job?.status]);
 useEffect(()=>{if(job?.status==='succeeded'){onNotice('Legendas geradas e salvas na biblioteca de mídia do projeto.');void refreshStatus();}},[job?.id,job?.status]);

 const upload=async(file:File)=>{
  if(!file.type.startsWith('audio/')&&!file.type.startsWith('video/')){onNotice('Selecione um arquivo de áudio ou vídeo.');return;}
  if(file.size>240*1024*1024){onNotice('O arquivo excede o limite de 240 MiB.');return;}
  setBusy('upload');
  try{const id=crypto.randomUUID().replace(/-/g,'');const r=await fetch('/api/storage/objects/'+id+'?projectId='+encodeURIComponent(projectId)+'&filename='+encodeURIComponent(file.name),{method:'PUT',credentials:'same-origin',headers:{'content-type':file.type||'application/octet-stream'},body:file});const data=await r.json();if(!r.ok)throw new Error(data.error||'Falha ao armazenar mídia.');setMedia({id,name:file.name,mimeType:file.type});setJob(null);onNotice('Mídia armazenada no projeto para transcrição.');}
  catch(e){onNotice(e instanceof Error?e.message:'Falha no upload.');}finally{setBusy('');}
 };
 const toggleFormat=(value:string)=>setFormats(current=>current.includes(value)?current.filter(x=>x!==value):[...current,value]);
 const install=async()=>{setBusy('install');try{const r=await fetch('/api/subtitles/install',{method:'POST',credentials:'same-origin'});const data=await r.json();if(!r.ok)throw new Error(data.error||'Falha ao iniciar instalação.');setJob(data.job);onNotice('Instalação do faster-whisper enfileirada.');}catch(e){onNotice(e instanceof Error?e.message:'Falha ao instalar o runtime.');}finally{setBusy('');}};
 const transcribe=async()=>{if(!media){onNotice('Selecione primeiro um áudio ou vídeo.');return;}if(!formats.length){onNotice('Selecione ao menos um formato de legenda.');return;}setBusy('transcribe');try{const r=await fetch('/api/subtitles/jobs',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId,mediaId:media.id,model,language,formats,wordTimestamps})});const data=await r.json();if(!r.ok)throw new Error(data.error||'Falha ao iniciar a transcrição.');setJob(data.job);onNotice('Transcrição enfileirada. O primeiro uso pode baixar os pesos do modelo selecionado.');}catch(e){onNotice(e instanceof Error?e.message:'Falha ao iniciar a transcrição.');}finally{setBusy('');}};
 const cancel=async()=>{if(!job)return;const r=await fetch('/api/subtitles/jobs/'+job.id,{method:'DELETE',credentials:'same-origin'});const data=await r.json();if(r.ok&&data.job)setJob(data.job);};

 return <section className="section-block subtitle-studio">
  <div className="section-heading"><div><h3><Captions size={17}/> Legendas automáticas</h3><p>Transcreva áudio ou vídeo, revise os timestamps e publique arquivos de legenda no projeto.</p></div><span className="status-pill">{installed?'Runtime instalado':'Instalação opcional'}</span></div>
  <label className="form-field"><span>Áudio ou vídeo de origem</span><span className="secondary-button" style={{display:'flex',alignItems:'center',gap:8,cursor:'pointer'}}><FileAudio size={16}/>{busy==='upload'?'Enviando…':media?media.name:'Selecionar mídia'}<input type="file" accept="audio/*,video/*" hidden disabled={Boolean(busy)} onChange={e=>{const file=e.target.files?.[0];if(file)void upload(file);e.currentTarget.value='';}}/></span>{media&&<small>{media.mimeType} · arquivo armazenado no projeto</small>}</label>
  <div className="form-grid">
   <label className="form-field"><span>Modelo de transcrição</span><select value={model} onChange={e=>setModel(e.target.value)}>{models.map(x=><option key={x.id} value={x.id}>{x.name} · {x.size}</option>)}</select></label>
   <label className="form-field"><span>Idioma falado</span><select value={language} onChange={e=>setLanguage(e.target.value)}><option value="pt">Português</option><option value="auto">Detectar automaticamente</option><option value="en">Inglês</option><option value="es">Espanhol</option><option value="fr">Francês</option><option value="de">Alemão</option><option value="it">Italiano</option><option value="ja">Japonês</option><option value="zh">Chinês</option></select></label>
  </div>
  {models.find(x=>x.id===model)&&<p className="planner-note">{models.find(x=>x.id===model)?.description} O download dos pesos ocorre no primeiro uso e depende de conexão com a internet; depois o modelo pode ser reutilizado localmente.</p>}
  <div className="form-field"><span>Formatos de saída</span><div className="context-inline-actions">{['srt','vtt','ass','json'].map(x=><label key={x} className="check-row"><input type="checkbox" checked={formats.includes(x)} onChange={()=>toggleFormat(x)}/><span>{x.toUpperCase()}</span></label>)}</div></div>
  <label className="check-row"><input type="checkbox" checked={wordTimestamps} onChange={e=>setWordTimestamps(e.target.checked)}/><span>Gerar timestamps por palavra quando disponíveis</span></label>
  <div className="context-inline-actions"><button className="secondary-button" disabled={Boolean(busy)||Boolean(job&&!['succeeded','failed','cancelled'].includes(job.status))} onClick={()=>void install()}>{busy==='install'?'Instalando…':'Instalar faster-whisper local'}</button><button className="primary-button" disabled={!installed||!media||Boolean(busy)||Boolean(job&&!['succeeded','failed','cancelled'].includes(job.status))} onClick={()=>void transcribe()}>{busy==='transcribe'?'Enfileirando…':'Gerar legendas'}</button></div>
  {status&&!installed&&<p className="planner-note"><CircleAlert size={15}/> Runtime local não instalado. Python 3.10–3.12 e FFmpeg são necessários. A instalação não baixa os modelos acústicos; eles são baixados sob demanda.</p>}
  {job&&<article className="conversation-row"><strong>{job.kind==='install'?'Instalação faster-whisper':'Transcrição'} · {job.status}</strong><p>{job.stage} · {job.progress}%</p><progress max="100" value={job.progress}/>{job.error&&<p>{job.error}</p>}{!['succeeded','failed','cancelled'].includes(job.status)&&<button className="secondary-button" onClick={()=>void cancel()}>Cancelar</button>}{job.status==='succeeded'&&job.result&&job.kind==='install'&&<p>Runtime instalado · Python {job.result.pythonVersion||'validado'}.</p>}{job.status==='succeeded'&&job.result&&job.kind!=='install'&&<><p>{job.result.segments||0} segmentos · idioma detectado: {job.result.language||'não identificado'} · {Number(job.result.duration||0).toFixed(1)} s</p>{(job.result.assets||[]).map(asset=><p key={asset.id}><a href={asset.sourceUrl} download={asset.filename}>{asset.filename}</a> · {(asset.size/1024).toFixed(1)} KiB</p>)}</>}</article>}
  {job?.status==='succeeded'&&job.kind!=='install'&&job.result?.assets?.some(asset=>/\.(srt|vtt)$/i.test(asset.filename))&&<SubtitleTimelineEditor assets={job.result.assets} projectId={projectId} onNotice={onNotice}/>}
  <div className="section-heading"><div><h3>Tradução e sinalização em LIBRAS</h3><p>Função independente das legendas e do lip-sync.</p></div><label className="check-row"><input type="checkbox" checked={libras} onChange={e=>setLibras(e.target.checked)}/><span>Ativar opção LIBRAS</span></label></div>
  {libras&&<article className="conversation-row"><strong>Integração em preparação — ainda não executa tradução</strong><p>O próximo módulo conectará um tradutor Português–LIBRAS autorizado a um player de animações compatível com o rig superior do avatar. A opção está separada, mas não será enviada como tradução concluída até haver provedor, dicionário de sinais e validação linguística licenciados.</p></article>}
 </section>;
}

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Download, RefreshCw, ShieldCheck, Wrench } from 'lucide-react';
import AuthNoticeText from './AuthNoticeText';

type Props={onNotice:(message:string)=>void};

export default function VideoRestorationManager({onNotice}:Props){
 const [status,setStatus]=useState<any>(null);
 const [busy,setBusy]=useState('');
 const [error,setError]=useState('');
 const [weightChecks,setWeightChecks]=useState<Record<string,any>>({});
 const refresh=useCallback(async()=>{
  const response=await fetch('/api/video-restoration-dependencies/status',{credentials:'same-origin'});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error||'Falha ao consultar dependências de restauração.');
  setStatus(data);
 },[]);
 useEffect(()=>{
  let alive=true;
  void refresh().catch(e=>{if(alive)setError(String(e));});
  const timer=window.setInterval(()=>{if(alive)void refresh().catch(e=>setError(String(e)));},15000);
  return()=>{alive=false;window.clearInterval(timer);};
 },[refresh]);
 const install=async(component:string)=>{
  setBusy(component);setError('');
  try{
   const response=await fetch('/api/video-restoration-dependencies/install',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({component})});
   const data=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(data.error||'Falha ao instalar dependências.');
   onNotice('Código e dependências Python preparados. Verifique os adaptadores nativos e os pesos necessários antes de executar.');
   await refresh();
  }catch(e){setError(String(e));}finally{setBusy('');}
 };
 const verifyWeights=async(component:string)=>{
  setBusy('weights:'+component);setError('');
  try{
   const response=await fetch('/api/video-restoration-dependencies/verify-weights',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({component})});
   const data=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(data.error||'Falha ao calcular SHA-256.');
   setWeightChecks(current=>({...current,[component]:data.manifest}));
   onNotice('Inventário SHA-256 local criado. Ele não substitui a verificação do hash publicado pelo fornecedor.');
  }catch(e){setError(String(e));}finally{setBusy('');}
 };
 return <section className="studio-panel">
  <div className="studio-panel-title"><Wrench/><div><h2>Gerenciador de restauração e inpainting de vídeo</h2><p>Diagnostica SAM 2, ProPainter e E2FGVI. A instalação usa repositórios oficiais e ambientes Python isolados por componente.</p></div><button className="secondary-button" onClick={()=>void refresh()} disabled={!!busy}><RefreshCw size={14}/> Atualizar</button></div>
  <div className="studio-footnote"><ShieldCheck size={15}/> O instalador não substitui PyTorch/CUDA existentes nem baixa checkpoints grandes sem autorização. O ambiente isolado herda os pacotes do Python local configurado em MULTIAI_PYTHON.</div>
  {error&&<div className="studio-error" role="alert"><AlertTriangle size={16}/><span><AuthNoticeText message={error}/></span></div>}
  <div className="studio-model-list">{(status?.models||[]).map((model:any)=><article className="studio-model-card" key={model.id} style={{padding:14,border:'1px solid var(--border-color, #444)',borderRadius:10,marginTop:12}}>
   <div style={{display:'flex',justifyContent:'space-between',gap:12,alignItems:'center'}}><strong>{model.label}</strong><span className={'studio-status '+(model.runtimeReady?'online':'offline')}>{model.runtimeReady?'Runtime pronto':model.sourceInstalled?'Parcial':'Não instalado'}</span></div>
   <p className="studio-muted">{model.notes}</p>
   <div className="studio-diagnostics">
    <div><small>Fonte</small><strong>{model.sourceInstalled?'Instalada':'Ausente'}</strong></div>
    <div><small>Python / PyTorch</small><strong>{model.python?.available?(model.python.version+' / '+(model.python.torchVersion||'PyTorch ausente')):'Não detectado'}</strong></div>
    <div><small>CUDA / GPU</small><strong>{model.python?.cuda?(model.python.cudaVersion||'CUDA')+' · '+(model.python.device||'GPU'):'Indisponível'}</strong></div>
    <div><small>Pesos</small><strong>{(model.weightsPresent||[]).length}/{(model.expectedWeights||[]).length}</strong></div>
   </div>
   {model.missingWeights?.length>0&&<p className="studio-muted">Pesos ausentes: {model.missingWeights.join(', ')}. Diretório: <code>{model.weightsDirectory}</code></p>}
   {model.python?.error&&<p className="studio-error-text">{model.python.error}</p>}
   {weightChecks[model.id]&&<p className="studio-muted">Manifesto SHA-256 salvo: {weightChecks[model.id].files?.length||0} arquivo(s). {weightChecks[model.id].integrity}</p>}
   {model.python?.imports&&Object.entries(model.python.imports).filter(([,ok])=>!ok).length>0&&<p className="studio-muted">Imports ausentes: {Object.entries(model.python.imports).filter(([,ok])=>!ok).map(([name])=>name).join(', ')}</p>}
   <div className="studio-actions">
    <button className="secondary-button" disabled={!!busy||!(model.weightsPresent||[]).length} onClick={()=>void verifyWeights(model.id)}>{busy==='weights:'+model.id?'Calculando SHA-256…':'Calcular SHA-256 dos pesos'}</button>
    <button className="primary-button" disabled={!!busy} onClick={()=>void install(model.id)}>{busy===model.id?'Preparando…':<><Download size={14}/> {model.sourceInstalled?'Verificar / instalar dependências':'Instalar código e dependências'}</>}</button>
   </div>
  </article>)}</div>
  <p className="studio-muted">A instalação não baixa checkpoints grandes sem autorização. O status do runtime verifica código, dependências e capacidade CUDA; a compatibilidade do grafo e dos operadores é validada pelo engine nativo antes da execução. A checagem SHA-256 local é um inventário, não uma comparação automática com o hash publicado pelo fornecedor.</p>
 </section>;
}

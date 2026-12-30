import { useCallback, useEffect, useMemo, useState } from 'react';

type MaskFrame={frameIndex:number;assetId:string;sourceUrl:string;approved:boolean};
type VisualEditItem={id:string;kind:'overlay'|'mask'|'pixel-mask';maskSequenceId?:string;sourceAssetId?:string;sourceVideoId?:string;extractFps?:number;maskFrames?:MaskFrame[];reviewStatus?:'pending'|'approved';startAt:number;duration:number;x:number;y:number;width:number;height:number;strength:number};
type ClipOption={id:string;label:string;videoId?:string;assetId?:string;startOffset:number;duration:number};
type TimelineAsset={id:string;projectId:string;runId:string;sourceUrl:string;filename:string;mimeType:string;videoId?:string;sceneId?:string;assetKind?:'video'|'video-continuation'|'video-extension'|'audio'|'image';durationSeconds?:number;providerId?:string;status?:string};
type Dependency={id:string;runtimeReady?:boolean;sourceInstalled?:boolean;missingWeights?:string[];expectedWeights?:string[];licenseReady?:boolean;licenseMode?:string};

const field:React.CSSProperties={display:'grid',gap:4,fontSize:12};
const input:React.CSSProperties={width:'100%',padding:8,borderRadius:8,border:'1px solid var(--border,#444)',background:'var(--panel,#171717)',color:'inherit'};

export default function VideoObjectRemovalPanel({project,clips=[],visualEdits=[],onNotice,onAddToTimeline}:{
 project:{id:string};clips?:ClipOption[];assets?:unknown[];visualEdits?:VisualEditItem[];
 onNotice?:(message:string)=>void;onAddToTimeline?:(asset:TimelineAsset)=>Promise<void>|void;
}) {
 const [sequenceId,setSequenceId]=useState('');
 const [model]=useState<'propainter'>('propainter');
 const [device,setDevice]=useState('auto');
 const [subvideoLength,setSubvideoLength]=useState(20);
 const [busy,setBusy]=useState(false);
 const [result,setResult]=useState<TimelineAsset|null>(null);
 const [dependencies,setDependencies]=useState<Dependency[]>([]);
 const [preparing,setPreparing]=useState(false);
 const sequences=useMemo(()=>visualEdits.filter(item=>item.kind==='pixel-mask'&&item.maskSequenceId&&Array.isArray(item.maskFrames)),[visualEdits]);
 const selected=sequences.find(item=>item.maskSequenceId===sequenceId)||sequences[0];
 const approved=(selected?.maskFrames||[]).filter(frame=>frame.approved);
 const sourceClip=clips.find(clip=>clip.videoId&&clip.videoId===selected?.sourceVideoId)||clips.find(clip=>clip.assetId===selected?.sourceAssetId);
 const propainter=dependencies.find(item=>item.id==='propainter');
 const canRun=Boolean(selected?.reviewStatus==='approved'&&approved.length>=2&&selected.sourceAssetId&&!busy&&propainter?.runtimeReady&&propainter?.licenseReady);
 const loadDependencies=useCallback(async()=>{try{const response=await fetch('/api/video-restoration-dependencies/status',{credentials:'same-origin'});if(!response.ok)return;const data=await response.json();setDependencies(Array.isArray(data.models)?data.models:[]);}catch{}},[]);
 useEffect(()=>{void loadDependencies();},[loadDependencies]);
 const prepareProPainter=async()=>{setPreparing(true);try{const response=await fetch('/api/video-restoration-dependencies/install',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({component:'propainter'})});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Falha ao preparar ProPainter.');onNotice?.('Código e dependências ProPainter preparados. Adicione os três pesos oficiais à pasta indicada e atualize a verificação.');await loadDependencies();}catch(error){onNotice?.(error instanceof Error?error.message:String(error));}finally{setPreparing(false);}};
 const verifyProPainter=async()=>{try{const response=await fetch('/api/video-restoration-dependencies/verify-weights',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({component:'propainter'})});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Falha ao verificar pesos.');await loadDependencies();onNotice?.('Verificação dos pesos ProPainter concluída.');}catch(error){onNotice?.(error instanceof Error?error.message:String(error));}};

 const runInpainting=async()=>{
  if(!selected||!canRun){onNotice?.('Aprove as máscaras da sequência selecionada e confirme pelo menos dois quadros antes de reconstruir o fundo.');return;}
  setBusy(true);setResult(null);
  try{
   const response=await fetch('/api/video-object-removal/inpaint',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId:project.id,sourceAssetId:selected.sourceAssetId,sourceVideoId:selected.sourceVideoId,maskSequenceId:selected.maskSequenceId,extractFps:selected.extractFps||4,model,device,subvideoLength,approvedFrameAssetIds:approved.map(frame=>frame.assetId)})});
   const data=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(data.error||'Falha na reconstrução temporal do fundo.');
   if(!data.asset?.id||!data.asset?.sourceUrl)throw new Error('A inferência terminou sem sincronizar o vídeo reconstruído à biblioteca.');
   setResult(data.asset);await onAddToTimeline?.(data.asset);
   onNotice?.('Objeto removido e fundo reconstruído. O vídeo resultante foi salvo na biblioteca e adicionado à timeline; o original foi preservado.');
  }catch(error){onNotice?.(error instanceof Error?error.message:String(error));}
  finally{setBusy(false);}
 };

 return <section className="panel" style={{display:'grid',gap:10}}>
  <h3>Remoção generativa de objetos e reconstrução do fundo</h3>
  <p style={{margin:0,fontSize:12}}>Use uma sequência de máscaras revisada e aprovada. As máscaras rastreadas são convertidas para a cadência original do vídeo e entregues diretamente ao modelo de inpainting temporal. O arquivo original não é sobrescrito.</p>
  {sequences.length>0?<div style={{display:'grid',gap:8,padding:10,border:'1px solid var(--border,#444)',borderRadius:8}}>
   <label style={field}>Sequência de máscaras aprovada
    <select style={input} value={selected?.maskSequenceId||''} onChange={event=>{setSequenceId(event.target.value);setResult(null);}}>
     {sequences.map(item=><option key={item.id} value={item.maskSequenceId}>{item.maskSequenceId} · {(item.maskFrames||[]).filter(frame=>frame.approved).length}/{item.maskFrames?.length||0} máscaras aprovadas</option>)}
    </select>
   </label>
   {selected&&<div style={{fontSize:12,display:'grid',gap:3}}>
    <span>Vídeo de origem: {sourceClip?.label||selected.sourceAssetId}</span>
    <span>Quadros aprovados: {approved.length} de {selected.maskFrames?.length||0}</span>
    <span>Estado da revisão: {selected.reviewStatus==='approved'?'Aprovada':'Pendente — volte à revisão de máscaras'}</span>
   </div>}
   <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:8}}>
    <label style={field}>Modelo temporal
     <select style={input} value={model} disabled><option value="propainter">ProPainter · reconstrução temporal</option></select>
    </label>
    <label style={field}>Acelerador
     <select style={input} value={device} onChange={event=>setDevice(event.target.value)}><option value="auto">Automático</option><option value="cuda">NVIDIA CUDA</option><option value="cpu">CPU</option></select>
    </label>
    <label style={field}>Memória por lote
     <select style={input} value={subvideoLength} onChange={event=>setSubvideoLength(Number(event.target.value))}><option value={10}>10 quadros · mínimo</option><option value={20}>20 quadros · econômico</option><option value={40}>40 quadros · equilibrado</option><option value={80}>80 quadros · maior consumo</option></select>
    </label>
   </div>
   <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
    <button type="button" className="primary-button" disabled={!canRun} onClick={()=>void runInpainting()}>{busy?'Reconstruindo o fundo…':'Remover objeto e reconstruir fundo'}</button>
    <button type="button" className="secondary-button" disabled={preparing||!propainter?.licenseReady} onClick={()=>void prepareProPainter()}>{preparing?'Preparando…':'Preparar ProPainter'}</button>
    <button type="button" className="secondary-button" onClick={()=>void verifyProPainter()}>Verificar pesos</button>
   </div>
   {!propainter?.licenseReady&&<small>Licença obrigatória: o ProPainter oficial permite apenas uso não comercial. Configure MULTIAI_PROPAINTER_LICENSE_MODE=non-commercial no .env para uso não comercial; para uso comercial, obtenha autorização dos titulares e configure commercial-authorized. Reinicie o backend. A execução e a instalação ficam bloqueadas até essa configuração.</small>}{propainter?.licenseReady&&!propainter?.runtimeReady&&<small>Runtime ProPainter ainda não está pronto. Instale o código/dependências e coloque ProPainter.pth, raft-things.pth e recurrent_flow_completion.pth em data/video-restoration/weights/propainter. O sistema não baixa pesos automaticamente.</small>}
   {selected?.reviewStatus!=='approved'&&<small>O inpainting fica bloqueado até que todas as máscaras necessárias sejam revisadas e aprovadas.</small>}
   {approved.length<2&&<small>São necessárias pelo menos duas máscaras aprovadas para reconstrução temporal.</small>}
  </div>:<small>Primeiro segmente um objeto e gere uma sequência de máscaras no painel de rastreamento. Depois revise e aprove as máscaras.</small>}
  {result&&<div style={{display:'grid',gap:6}}>
   <strong>Vídeo reconstruído</strong>
   <video src={result.sourceUrl} controls playsInline style={{width:'100%',maxHeight:320,background:'#000',borderRadius:8}}/>
   <small>{result.filename} · resultado salvo como novo asset.</small>
  </div>}
  <p style={{margin:0,fontSize:11,opacity:.75}}>ProPainter reconstrói regiões removidas usando informação temporal e espacial dos quadros vizinhos. A qualidade depende da extensão da oclusão, movimento da câmera, duração e disponibilidade dos pesos oficiais.</p>
 </section>;
}

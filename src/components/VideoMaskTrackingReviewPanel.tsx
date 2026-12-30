import { useCallback, useEffect, useRef, useState } from 'react';

type MaskKeyframe = { time: number; x: number; y: number; width: number; height: number };
type VisualEditItem = {
 id: string;
 kind: 'overlay' | 'mask' | 'pixel-mask';
 clipId?: string;
 videoId?: string;
 assetId?: string;
 maskAssetId?: string;
 startAt: number;
 duration: number;
 x: number;
 y: number;
 width: number;
 height: number;
 strength: number;
 keyframes?: MaskKeyframe[];
};

type RestorationDependency = {
 id: string;
 name: string;
 installed?: boolean;
 ready?: boolean;
 weightsVerified?: boolean;
 notes?: string;
};

export default function VideoMaskTrackingReviewPanel({
 visualEdits = [],
 onRemoveVisualEdit,
 onUpdateVisualEdit,
 onNotice,
}: {
 visualEdits?: VisualEditItem[];
 onRemoveVisualEdit?: (id: string) => void;
 onUpdateVisualEdit?: (id: string, patch: Partial<VisualEditItem>) => void;
 onNotice?: (message: string) => void;
 [key: string]: any;
}) {
 const [deps, setDeps] = useState<RestorationDependency[]>([]);
 const [busyComponent, setBusyComponent] = useState('');
 const [selectedMaskId, setSelectedMaskId] = useState('');\n const [selectedClipId,setSelectedClipId]=useState('');\n const [extractFps,setExtractFps]=useState(4);\n const [seedPoints,setSeedPoints]=useState<Array<{x:number;y:number;label:0|1}>>([]);\n const [trackingFrames,setTrackingFrames]=useState<TrackingFrame[]>([]);\n const [trackingBusy,setTrackingBusy]=useState(false);\n const [trackingVideoTime,setTrackingVideoTime]=useState(0);\n const [trackingDevice,setTrackingDevice]=useState('auto');\n const trackingVideoRef=useRef<HTMLVideoElement|null>(null);
 const selectedMask = visualEdits.find(edit => edit.id === selectedMaskId) || visualEdits.find(edit => edit.kind === 'mask' || edit.kind === 'pixel-mask');
 const updateSelectedMask = (patch: Partial<VisualEditItem>) => { if (selectedMask) onUpdateVisualEdit?.(selectedMask.id, patch); };
 const numberField: React.CSSProperties = { width: '100%', minWidth: 0, padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border,#444)', background: 'var(--panel,#171717)', color: 'inherit' };

 const loadStatus = useCallback(async () => {
  try {
   const res = await fetch('/api/video-restoration-dependencies/status', { credentials: 'same-origin' });
   if (!res.ok) return;
   const data = await res.json();
   const list = Array.isArray(data.components)
    ? data.components
    : data && typeof data === 'object'
     ? Object.entries(data).filter(([, v]) => v && typeof v === 'object').map(([id, v]: [string, any]) => ({ id, name: v.name || id, ...v }))
     : [];
   setDeps(list);
  } catch {
   /* backend status optional during unit rendering */
  }
 }, []);

 useEffect(() => {
  void loadStatus();
 }, [loadStatus]);

 const selectedClip=clips.find(item=>item.id===selectedClipId)||clips[0];
 const selectedAsset=assets.find(item=>item.id===(selectedClip?.assetId||''))||(selectedClip?.videoId?assets.find(item=>item.videoId===selectedClip.videoId):undefined)||(!selectedClip?assets.find(item=>String(item.mimeType||'').startsWith('video/')):undefined);
 const sam2=deps.find(item=>item.id==='sam2');
 const addSeedPoint=(event:React.MouseEvent<HTMLVideoElement>)=>{
  const video=trackingVideoRef.current;if(!video||!video.videoWidth||!video.videoHeight)return;
  const rect=video.getBoundingClientRect(),scale=Math.min(rect.width/video.videoWidth,rect.height/video.videoHeight);
  const drawnWidth=video.videoWidth*scale,drawnHeight=video.videoHeight*scale,left=rect.left+(rect.width-drawnWidth)/2,top=rect.top+(rect.height-drawnHeight)/2;
  const px=(event.clientX-left)/drawnWidth*video.videoWidth,py=(event.clientY-top)/drawnHeight*video.videoHeight;
  if(px<0||py<0||px>video.videoWidth||py>video.videoHeight)return;
  setSeedPoints(current=>[...current,{x:Math.round(px),y:Math.round(py),label:event.shiftKey?0:1}]);
 };
 const runTracking=async()=>{
  if(!project?.id||!selectedAsset?.id||!seedPoints.some(point=>point.label===1)){onNotice?.('Selecione um vídeo e marque pelo menos um ponto positivo sobre o objeto.');return;}
  setTrackingBusy(true);setTrackingFrames([]);
  try{
   const response=await fetch('/api/video-object-segmentation/track',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId:project.id,videoAssetId:selectedAsset.id,frameIndex:Math.max(0,Math.floor(trackingVideoTime*extractFps)),objectId:1,points:seedPoints.map(point=>[point.x,point.y]),labels:seedPoints.map(point=>point.label),extractFps,device:trackingDevice})});
   const data=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(data.error||'Falha na segmentação SAM 2 ('+response.status+').');
   const frames=Array.isArray(data.sequence?.frames)?data.sequence.frames:[];
   setTrackingFrames(frames);
   onNotice?.('SAM 2 concluiu a segmentação e o rastreamento em '+frames.length+' quadros. As máscaras foram salvas na biblioteca do projeto.');
   await loadStatus();
  }catch(error){onNotice?.(error instanceof Error?error.message:String(error));}
  finally{setTrackingBusy(false);}
 };
 const runAction = async (endpoint: 'install' | 'verify-weights', component: string) => {
  setBusyComponent(endpoint + ':' + component);
  try {
   const res = await fetch('/api/video-restoration-dependencies/' + endpoint, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ component }),
   });
   const data = await res.json().catch(() => ({}));
   if (!res.ok) throw new Error(data.error || 'Falha na operação de restauração (' + res.status + ').');
   onNotice?.(endpoint === 'install' ? 'Dependência "' + component + '" preparada.' : 'Integridade SHA-256 verificada para "' + component + '".');
   await loadStatus();
  } catch (err) {
   onNotice?.(err instanceof Error ? err.message : String(err));
  } finally {
   setBusyComponent('');
  }
 };

 return (
  <section className="panel native-capability-notice" style={{ display: 'grid', gap: 10 }}>
   <h3>Rastreamento temporal, keyframes e revisão de máscaras</h3>
   <p>
    Máscaras com keyframes temporais, máscaras PNG por pixels e overlays determinísticos configurados na timeline são renderizados
    segmento a segmento no FFmpeg. Abaixo também estão os módulos externos de segmentação/inpainting (SAM2 / ProPainter / E2FGVI) do backend.
   </p>
   {deps.length > 0 && (
    <div style={{ display: 'grid', gap: 6 }}>
     <strong style={{ fontSize: 12 }}>Dependências de tracking & inpainting no servidor</strong>
     {deps.map(dep => (
      <div
       key={dep.id}
       style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 8,
        padding: '6px 8px',
        border: '1px solid var(--border,#444)',
        borderRadius: 6,
       }}
      >
       <small>
        <b>{dep.name || dep.id}</b> · {dep.ready || dep.installed ? 'Disponível' : 'Não instalado'}
        {dep.weightsVerified ? ' · SHA-256 verificado' : ''}
       </small>
       <span style={{ display: 'flex', gap: 6 }}>
        <button
         type="button"
         className="text-button"
         disabled={Boolean(busyComponent)}
         onClick={() => void runAction('install', dep.id)}
        >
         {busyComponent === 'install:' + dep.id ? 'Preparando…' : 'Preparar'}
        </button>
        <button
         type="button"
         className="text-button"
         disabled={Boolean(busyComponent)}
         onClick={() => void runAction('verify-weights', dep.id)}
        >
         {busyComponent === 'verify-weights:' + dep.id ? 'Verificando…' : 'Verificar SHA-256'}
        </button>
       </span>
      </div>
     ))}
    </div>
   )}
   <div style={{display:'grid',gap:10,padding:10,border:'1px solid var(--border,#444)',borderRadius:8}}>
    <strong style={{fontSize:12}}>Segmentação automática e rastreamento SAM 2.1</strong>
    <p style={{margin:0,fontSize:12}}>Escolha o vídeo, pause no quadro de referência e clique no objeto. Clique com Shift em pontos do fundo para excluí-los da máscara. O SAM 2 propaga a identidade do objeto pelos quadros extraídos.</p>
    {sam2&&<small>Runtime: {sam2.runtimeReady?'pronto':sam2.sourceInstalled?'código instalado · dependências/pesos pendentes':'não preparado'} · Pesos encontrados: {(sam2.weightsPresent||[]).join(', ')||'nenhum'}</small>}
    <label style={{display:'grid',gap:4,fontSize:12}}>Clipe de origem
     <select style={numberField} value={selectedClip?.id||''} onChange={event=>{setSelectedClipId(event.target.value);setSeedPoints([]);setTrackingFrames([]);}}>
      {clips.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
     </select>
    </label>
    {selectedAsset?.sourceUrl?<video ref={trackingVideoRef} src={selectedAsset.sourceUrl} controls playsInline preload="metadata" onTimeUpdate={event=>setTrackingVideoTime(event.currentTarget.currentTime)} onLoadedMetadata={event=>setTrackingVideoTime(event.currentTarget.currentTime)} onClick={addSeedPoint} style={{width:'100%',maxHeight:300,background:'#000',objectFit:'contain',cursor:'crosshair',borderRadius:6}}/>:<small>O clipe precisa estar associado a um vídeo armazenado na biblioteca do projeto.</small>}
    <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
     <label style={{display:'grid',gap:3,fontSize:12}}>Quadros por segundo <select style={numberField} value={extractFps} onChange={event=>setExtractFps(Number(event.target.value))}><option value={1}>1 fps · rápido</option><option value={2}>2 fps</option><option value={4}>4 fps · equilibrado</option><option value={8}>8 fps · detalhado</option><option value={12}>12 fps · mais pesado</option></select></label>
     <label style={{display:'grid',gap:3,fontSize:12}}>Dispositivo <select style={numberField} value={trackingDevice} onChange={event=>setTrackingDevice(event.target.value)}><option value="auto">Automático</option><option value="cuda">NVIDIA CUDA</option><option value="cpu">CPU</option></select></label>
     <button type="button" className="text-button" onClick={()=>setSeedPoints([])} disabled={!seedPoints.length}>Limpar pontos ({seedPoints.length})</button>
    </div>
    {seedPoints.length>0&&<small>{seedPoints.map((point,index)=>(point.label?'Objeto':'Fundo')+' '+(index+1)+' · '+point.x+', '+point.y).join(' | ')}</small>}
    <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
     <button type="button" className="primary-button" disabled={trackingBusy||!selectedAsset||!seedPoints.some(point=>point.label===1)||!sam2?.runtimeReady} onClick={()=>void runTracking()}>{trackingBusy?'Segmentando e rastreando…':'Segmentar objeto e rastrear quadros'}</button>
     <button type="button" className="secondary-button" disabled={busyComponent!==''} onClick={()=>void runAction('install','sam2')}>Preparar SAM 2.1</button>
     <button type="button" className="secondary-button" disabled={busyComponent!==''} onClick={()=>void runAction('verify-weights','sam2')}>Verificar pesos</button>
    </div>
    {!sam2?.runtimeReady&&<small>Para executar: prepare o componente SAM 2.1 e coloque um checkpoint oficial (por exemplo, sam2.1_hiera_large.pt) em data/video-restoration/weights/sam2. Os pesos não são baixados automaticamente.</small>}
    {trackingFrames.length>0&&<div style={{display:'grid',gap:6}}>
     <strong style={{fontSize:12}}>Máscaras rastreadas · {trackingFrames.length} quadros</strong>
     <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(110px,1fr))',gap:8}}>
      {trackingFrames.slice(0,24).map(frame=><a key={frame.frameIndex} href={frame.sourceUrl} target="_blank" rel="noreferrer" style={{display:'grid',gap:4,color:'inherit',textDecoration:'none',fontSize:11}}><img src={frame.sourceUrl} alt={'Máscara do objeto no quadro '+frame.frameIndex} loading="lazy" style={{width:'100%',aspectRatio:'16/9',objectFit:'contain',background:'#111',borderRadius:5}}/>Quadro {frame.frameIndex}</a>)}
     </div>
     {trackingFrames.length>24&&<small>Exibindo as primeiras 24 máscaras; todas as {trackingFrames.length} foram salvas na biblioteca do projeto.</small>}
    </div>}
   </div>
   {selectedMask && onUpdateVisualEdit && (
    <div style={{ display: 'grid', gap: 8, padding: 10, border: '1px solid var(--border,#444)', borderRadius: 8 }}>
     <strong style={{ fontSize: 12 }}>Edição manual da máscara</strong>
     <label style={{ display: 'grid', gap: 4, fontSize: 12 }}>
      Máscara selecionada
      <select style={numberField} value={selectedMask.id} onChange={event => setSelectedMaskId(event.target.value)}>
       {visualEdits.filter(edit => edit.kind === 'mask' || edit.kind === 'pixel-mask').map(edit => <option key={edit.id} value={edit.id}>{edit.kind === 'pixel-mask' ? 'Máscara PNG' : 'Máscara regional'} · {edit.id.slice(0, 8)}</option>)}
      </select>
     </label>
     <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(110px,1fr))', gap: 8 }}>
      {(['x','y','width','height','startAt','duration','strength'] as const).map(key => (
       <label key={key} style={{ display: 'grid', gap: 4, fontSize: 12 }}>
        {({x:'Posição X (%)',y:'Posição Y (%)',width:'Largura (%)',height:'Altura (%)',startAt:'Início na timeline (s)',duration:'Duração (s)',strength:'Intensidade'})[key]}
        <input style={numberField} type="number" min={key === 'width' || key === 'height' || key === 'duration' || key === 'strength' ? (key === 'strength' ? 1 : 0.1) : 0} max={key === 'x' || key === 'y' || key === 'width' || key === 'height' ? 100 : key === 'strength' ? 100 : undefined} step={key === 'startAt' || key === 'duration' ? 0.1 : 1} value={selectedMask[key]} onChange={event => { const value = Number(event.target.value); if (!Number.isFinite(value)) return; const limits = {x:[0,98],y:[0,98],width:[2,100-selectedMask.x],height:[2,100-selectedMask.y],startAt:[0,Number.MAX_SAFE_INTEGER],duration:[0.1,Number.MAX_SAFE_INTEGER],strength:[1,100]} as const; const [min,max] = limits[key]; updateSelectedMask({[key]:Math.max(min,Math.min(max,value))}); }} />
       </label>
      ))}
     </div>
     <small>Também é possível arrastar a máscara no preview e redimensioná-la pelos quatro cantos. As alterações ficam registradas no histórico da timeline.</small>
    </div>
   )}
   {visualEdits.length > 0 ? (
    <div style={{ display: 'grid', gap: 6 }}>
     <strong style={{ fontSize: 12 }}>Operações visuais registradas na timeline ({visualEdits.length})</strong>
     {visualEdits.map(edit => (
      <div
       key={edit.id}
       style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 8,
        padding: '6px 8px',
        border: '1px solid var(--border,#444)',
        borderRadius: 6,
       }}
      >
       <small>
        <b>{edit.kind === 'pixel-mask' ? 'Máscara PNG' : edit.kind === 'mask' ? 'Máscara regional' : 'Overlay'}</b> ·{' '}
        {edit.startAt.toFixed(1)}s → {(edit.startAt + edit.duration).toFixed(1)}s · área {edit.x}%/{edit.y}% (
        {edit.width}%×{edit.height}%)
        {Array.isArray(edit.keyframes) && edit.keyframes.length >= 2 ? ` · ${edit.keyframes.length} keyframes de tracking` : ''}
       </small>
       {onRemoveVisualEdit && (
        <button type="button" className="text-button" onClick={() => onRemoveVisualEdit(edit.id)}>
         Remover
        </button>
       )}
      </div>
     ))}
    </div>
   ) : (
    <small>Nenhuma máscara ou sobreposição registrada nesta sequência.</small>
   )}
  </section>
 );
}

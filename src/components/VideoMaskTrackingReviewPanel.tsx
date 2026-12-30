import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

type MaskFrame = { frameIndex:number; assetId:string; sourceUrl:string; approved:boolean };
type VisualEditItem = {
 id:string; kind:'overlay'|'mask'|'pixel-mask'; clipId?:string; videoId?:string; assetId?:string; maskAssetId?:string;
 startAt:number; duration:number; x:number; y:number; width:number; height:number; strength:number;
 maskSequenceId?:string; sourceAssetId?:string; sourceVideoId?:string; extractFps?:number; maskFrames?:MaskFrame[]; reviewStatus?:'pending'|'approved';
};
type ClipOption = { id:string; label:string; videoId?:string; assetId?:string; startOffset:number; duration:number };
type AssetOption = { id:string; sourceUrl:string; filename?:string; mimeType?:string; videoId?:string };
type Dependency = { id:string; name:string; runtimeReady?:boolean; sourceInstalled?:boolean; weightsPresent?:string[]; notes?:string };

const field:React.CSSProperties={display:'grid',gap:4,fontSize:12};
const input:React.CSSProperties={width:'100%',padding:7,borderRadius:7,border:'1px solid var(--border,#444)',background:'var(--panel,#171717)',color:'inherit'};

export default function VideoMaskTrackingReviewPanel({project,clips=[],assets=[],visualEdits=[],onAddVisualEdit,onRemoveVisualEdit,onUpdateVisualEdit,onNotice}:{
 project?:{id:string}; videos?:unknown[]; clips?:ClipOption[]; assets?:AssetOption[]; visualEdits?:VisualEditItem[];
 onAddVisualEdit?:(edit:VisualEditItem)=>Promise<void>|void; onRemoveVisualEdit?:(id:string)=>void;
 onUpdateVisualEdit?:(id:string,patch:Partial<VisualEditItem>)=>void; onNotice?:(message:string)=>void;
}) {
 const [deps,setDeps]=useState<Dependency[]>([]);
 const [selectedClipId,setSelectedClipId]=useState('');
 const [extractFps,setExtractFps]=useState(4);
 const [device,setDevice]=useState('auto');
 const [seedPoints,setSeedPoints]=useState<Array<{x:number;y:number;label:0|1}>>([]);
 const [trackingBusy,setTrackingBusy]=useState(false);
 const [selectingPoints,setSelectingPoints]=useState(false);
 const [trackingTime,setTrackingTime]=useState(0);
 const [activeReviewId,setActiveReviewId]=useState('');
 const [reviewFrameIndex,setReviewFrameIndex]=useState<number|null>(null);
 const videoRef=useRef<HTMLVideoElement|null>(null);
 const reviewVideoRef=useRef<HTMLVideoElement|null>(null);
 const selectedClip=clips.find(item=>item.id===selectedClipId)||clips[0];
 const selectedAsset=selectedClip?.assetId?assets.find(item=>item.id===selectedClip.assetId):selectedClip?.videoId?assets.find(item=>item.videoId===selectedClip.videoId):undefined;
 const sam2=deps.find(item=>item.id==='sam2');
 const sequences=useMemo(()=>visualEdits.filter(item=>item.kind==='pixel-mask'&&item.maskSequenceId&&Array.isArray(item.maskFrames)),[visualEdits]);
 const activeReview=sequences.find(item=>item.id===activeReviewId)||sequences[0];
 const reviewSource=activeReview?.sourceAssetId?assets.find(item=>item.id===activeReview.sourceAssetId):undefined;
 const activeReviewFrame=activeReview?.maskFrames?.find(frame=>frame.frameIndex===reviewFrameIndex)||activeReview?.maskFrames?.[0];
 useEffect(()=>{if(activeReviewFrame&&reviewVideoRef.current){reviewVideoRef.current.currentTime=activeReviewFrame.frameIndex/Math.max(.2,activeReview?.extractFps||4);}},[activeReviewFrame?.frameIndex,activeReview?.extractFps]);

 const loadStatus=useCallback(async()=>{
  try{const response=await fetch('/api/video-restoration-dependencies/status',{credentials:'same-origin'});if(!response.ok)return;const data=await response.json();setDeps(Array.isArray(data.models)?data.models:Array.isArray(data.components)?data.components:[]);}catch{}
 },[]);
 useEffect(()=>{void loadStatus();},[loadStatus]);

 const addSeedPoint=(event:React.MouseEvent<HTMLVideoElement>)=>{
  if(!selectingPoints)return;
  const video=videoRef.current;if(!video||!video.videoWidth||!video.videoHeight)return;
  const rect=video.getBoundingClientRect();const scale=Math.min(rect.width/video.videoWidth,rect.height/video.videoHeight);
  const w=video.videoWidth*scale,h=video.videoHeight*scale,left=rect.left+(rect.width-w)/2,top=rect.top+(rect.height-h)/2;
  const x=(event.clientX-left)/w*video.videoWidth,y=(event.clientY-top)/h*video.videoHeight;
  if(x<0||y<0||x>video.videoWidth||y>video.videoHeight)return;
  setSeedPoints(current=>[...current,{x:Math.round(x),y:Math.round(y),label:event.shiftKey?0:1}]);
 };

 const runTracking=async()=>{
  if(!project?.id||!selectedAsset?.id||!seedPoints.some(point=>point.label===1)){onNotice?.('Selecione um vídeo e marque pelo menos um ponto positivo no objeto.');return;}
  setTrackingBusy(true);
  try{
   const requestedSequenceId='mask-sequence-'+Date.now().toString(36);
   const response=await fetch('/api/video-object-segmentation/track',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId:project.id,videoAssetId:selectedAsset.id,maskSequenceId:requestedSequenceId,frameIndex:Math.max(0,Math.floor(trackingTime*extractFps)),objectId:1,points:seedPoints.map(point=>[point.x,point.y]),labels:seedPoints.map(point=>point.label),extractFps,device})});
   const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Falha no rastreamento SAM 2.');
   const frames=(data.sequence?.frames||[]).map((frame:any)=>({...frame,approved:true}));
   if(!frames.length)throw new Error('O SAM 2 não retornou máscaras para revisão.');
   const sequenceId=String(data.sequence?.maskSequenceId||requestedSequenceId);
   const sequence:VisualEditItem={id:sequenceId,kind:'pixel-mask',maskSequenceId:sequenceId,sourceAssetId:selectedAsset.id,sourceVideoId:selectedClip?.videoId,extractFps,startAt:selectedClip?.startOffset||0,duration:selectedClip?.duration||0,x:0,y:0,width:100,height:100,strength:100,maskFrames:frames,reviewStatus:'pending'};
   await onAddVisualEdit?.(sequence);
   setActiveReviewId(sequenceId);setSeedPoints([]);setSelectingPoints(false);
   onNotice?.('Segmentação concluída. Revise e aprove as máscaras antes de iniciar a reconstrução do fundo.');
   await loadStatus();
  }catch(error){onNotice?.(error instanceof Error?error.message:String(error));}
  finally{setTrackingBusy(false);}
 };

 const updateFrames=(sequence:VisualEditItem,frames:MaskFrame[])=>onUpdateVisualEdit?.(sequence.id,{maskFrames:frames,reviewStatus:'pending'});
 const confirmReview=(sequence:VisualEditItem)=>{const frames=sequence.maskFrames||[];if(frames.filter(frame=>frame.approved).length<2){onNotice?.('Aprove pelo menos duas máscaras para confirmar a revisão.');return;}onUpdateVisualEdit?.(sequence.id,{reviewStatus:'approved'});onNotice?.('Revisão confirmada. Somente as máscaras aprovadas serão enviadas ao inpainting.');};
 const toggleFrame=(sequence:VisualEditItem,frameIndex:number,approved:boolean)=>{
  const frames=(sequence.maskFrames||[]).map(frame=>frame.frameIndex===frameIndex?{...frame,approved}:frame);updateFrames(sequence,frames);
 };
 const approveAll=(sequence:VisualEditItem,approved:boolean)=>updateFrames(sequence,(sequence.maskFrames||[]).map(frame=>({...frame,approved})));

 return <section className="panel" style={{display:'grid',gap:12}}>
  <h3>Segmentação, propagação e revisão temporal de máscaras</h3>
  <p style={{margin:0,fontSize:12}}>Pause o vídeo no quadro de referência, ative Marcar pontos e clique no objeto. Use Shift + clique para marcar regiões de fundo. As máscaras geradas são salvas como sequência revisável; somente quadros aprovados poderão ser enviados ao inpainting.</p>
  <div style={{display:'grid',gap:8,padding:10,border:'1px solid var(--border,#444)',borderRadius:8}}>
   <label style={field}>Clipe de origem
    <select style={input} value={selectedClip?.id||''} onChange={event=>{setSelectedClipId(event.target.value);setSeedPoints([]);}}>
     {clips.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
    </select>
   </label>
   {selectedAsset?.sourceUrl?<video ref={videoRef} src={selectedAsset.sourceUrl} controls playsInline preload="metadata" onTimeUpdate={event=>setTrackingTime(event.currentTarget.currentTime)} onLoadedMetadata={event=>setTrackingTime(event.currentTarget.currentTime)} onClick={addSeedPoint} style={{width:'100%',maxHeight:320,background:'#000',objectFit:'contain',cursor:'crosshair',borderRadius:6}}/>:<small>O clipe selecionado não possui um vídeo acessível na biblioteca do projeto.</small>}
   <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(130px,1fr))',gap:8}}>
    <label style={field}>Amostragem temporal<select style={input} value={extractFps} onChange={event=>setExtractFps(Number(event.target.value))}><option value={1}>1 fps</option><option value={2}>2 fps</option><option value={4}>4 fps</option><option value={8}>8 fps</option><option value={12}>12 fps</option></select></label>
    <label style={field}>Acelerador<select style={input} value={device} onChange={event=>setDevice(event.target.value)}><option value="auto">Automático</option><option value="cuda">CUDA</option><option value="cpu">CPU</option><option value="mps">Apple MPS</option></select></label>
   </div>
   <small>{seedPoints.map((point,index)=>(point.label?'Objeto':'Fundo')+' '+(index+1)+' · '+point.x+','+point.y).join(' | ')||'Nenhum ponto marcado.'}</small>
   <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
    <button type="button" className="secondary-button" onClick={()=>setSelectingPoints(value=>!value)} disabled={!selectedAsset||trackingBusy}>{selectingPoints?'Concluir marcação':'Marcar pontos no vídeo'}</button>
    <button type="button" className="secondary-button" disabled={!seedPoints.length} onClick={()=>setSeedPoints([])}>Limpar pontos</button>
    <button type="button" className="primary-button" disabled={trackingBusy||!selectedAsset||!seedPoints.some(point=>point.label===1)||!sam2?.runtimeReady} onClick={()=>void runTracking()}>{trackingBusy?'Segmentando e propagando…':'Segmentar e propagar máscaras'}</button>
    <button type="button" className="secondary-button" onClick={()=>void fetch('/api/video-restoration-dependencies/install',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({component:'sam2'})}).then(async response=>{const data=await response.json();if(!response.ok)throw new Error(data.error||'Falha ao preparar SAM 2');onNotice?.('SAM 2 preparado. Verifique os pesos oficiais e atualize o status.');await loadStatus();}).catch(error=>onNotice?.(String(error)))}>Preparar SAM 2.1</button>
   </div>
   {!sam2?.runtimeReady&&<small>O rastreamento exige código SAM 2, dependências compatíveis e checkpoint oficial em data/video-restoration/weights/sam2. Os pesos não são baixados automaticamente.</small>}
  </div>
  {sequences.length>0&&<div style={{display:'grid',gap:8}}>
   <strong>Sequências de máscaras ({sequences.length})</strong>
   {sequences.map(sequence=><div key={sequence.id} style={{border:'1px solid var(--border,#444)',borderRadius:8,padding:9,display:'grid',gap:8}}>
    <div style={{display:'flex',justifyContent:'space-between',gap:8,alignItems:'center',flexWrap:'wrap'}}>
     <div><b>Sequência {sequence.maskSequenceId?.slice(-8)}</b><small style={{display:'block'}}>{sequence.maskFrames?.length||0} quadros · {(sequence.maskFrames||[]).filter(frame=>frame.approved).length} aprovados · {sequence.reviewStatus==='approved'?'revisada':'revisão pendente'}</small></div>
     <button type="button" className="secondary-button" onClick={()=>{setActiveReviewId(sequence.id);setReviewFrameIndex(sequence.maskFrames?.[0]?.frameIndex??null);}}>{activeReview?.id===sequence.id?'Selecionada':'Revisar máscaras'}</button>
    </div>
    {activeReview?.id===sequence.id&&<>
     <div style={{display:'grid',gap:8}}>
      {reviewSource?.sourceUrl&&activeReviewFrame&&<div style={{position:'relative',width:'100%',maxHeight:340,background:'#000',borderRadius:7,overflow:'hidden'}}><video ref={reviewVideoRef} src={reviewSource.sourceUrl} controls playsInline onLoadedMetadata={event=>{event.currentTarget.currentTime=activeReviewFrame.frameIndex/Math.max(.2,sequence.extractFps||4);}} style={{display:'block',width:'100%',maxHeight:340,objectFit:'contain'}}/><img src={activeReviewFrame.sourceUrl} alt="Sobreposição da máscara aprovada para revisão" style={{position:'absolute',inset:0,width:'100%',height:'100%',objectFit:'contain',opacity:.48,mixBlendMode:'screen',pointerEvents:'none'}}/></div>}
      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
      <button type="button" className="secondary-button" onClick={()=>approveAll(sequence,true)}>Aprovar todos</button>
      <button type="button" className="secondary-button" onClick={()=>approveAll(sequence,false)}>Rejeitar todos</button>
      <button type="button" className="primary-button" disabled={(sequence.maskFrames||[]).filter(frame=>frame.approved).length<2} onClick={()=>confirmReview(sequence)}>Confirmar revisão ({(sequence.maskFrames||[]).filter(frame=>frame.approved).length} aprovadas)</button>
      <button type="button" className="text-button" onClick={()=>onRemoveVisualEdit?.(sequence.id)}>Excluir sequência</button>
      </div>
     </div>
     <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(125px,1fr))',gap:8}}>
      {(sequence.maskFrames||[]).map(frame=><div key={frame.frameIndex} style={{display:'grid',gap:5,border:'1px solid var(--border,#444)',borderRadius:6,padding:6,opacity:frame.approved?1:.55}}>
       <button type="button" onClick={()=>{setReviewFrameIndex(frame.frameIndex);if(reviewVideoRef.current)reviewVideoRef.current.currentTime=frame.frameIndex/Math.max(.2,sequence.extractFps||4);}} style={{padding:0,border:reviewFrameIndex===frame.frameIndex?'2px solid var(--accent,#7c9cff)':'1px solid var(--border,#444)',background:'#111',borderRadius:5,cursor:'pointer'}}><img src={frame.sourceUrl} alt={'Máscara do quadro '+frame.frameIndex} loading="lazy" style={{display:'block',width:'100%',aspectRatio:'16/9',objectFit:'contain'}}/></button>
       <span style={{fontSize:11}}>Quadro {frame.frameIndex}</span>
       <label style={{fontSize:11,display:'flex',gap:5,alignItems:'center'}}><input type="checkbox" checked={frame.approved} onChange={event=>toggleFrame(sequence,frame.frameIndex,event.target.checked)}/> Aprovar máscara</label>
      </div>)}
     </div>
    </>}
   </div>)}
  </div>}
  {visualEdits.filter(edit=>edit.kind==='mask'||edit.kind==='pixel-mask'&&!edit.maskSequenceId).map(edit=><div key={edit.id} style={{display:'flex',justifyContent:'space-between',gap:8}}><small>Máscara manual · {edit.id.slice(0,8)}</small><button type="button" className="text-button" onClick={()=>onRemoveVisualEdit?.(edit.id)}>Remover</button></div>)}
 </section>;
}

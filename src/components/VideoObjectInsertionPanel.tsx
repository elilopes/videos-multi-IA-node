import { useState } from 'react';
import { db, makeId, now } from '../lib/db';

type ClipOption = { id:string; label:string; videoId?:string; assetId?:string; startOffset:number; duration:number };
type VisualEditItem = {
 id:string; kind:'overlay'|'mask'|'pixel-mask'; clipId?:string; videoId?:string; assetId?:string;
 startAt:number; duration:number; x:number; y:number; width:number; height:number; strength:number;
 perspective?:{tlx:number;tly:number;trx:number;try:number;brx:number;bry:number;blx:number;bly:number};
 lighting?:{brightness:number;contrast:number;saturation:number;temperature:number};
 shadow?:{enabled:boolean;opacity:number;blur:number;offsetX:number;offsetY:number};
 cameraTrack?:Array<{time:number;corners:number[][];confidence:number;homography:number[]}>; cameraTrackApproved?:boolean; cameraTrackSourceSize?:{width:number;height:number};
};
const field:React.CSSProperties={display:'grid',gap:4,fontSize:12};
const inputStyle:React.CSSProperties={width:'100%',padding:7,borderRadius:8,border:'1px solid var(--border,#444)',background:'var(--panel,#171717)',color:'inherit'};
const defaultPerspective={tlx:0,tly:0,trx:0,try:0,brx:0,bry:0,blx:0,bly:0};
export default function VideoObjectInsertionPanel({project,clips=[],visualEdits=[],onAddVisualEdit,onRemoveVisualEdit,onUpdateVisualEdit,onNotice}:{
 project?:{id:string};clips?:ClipOption[];visualEdits?:VisualEditItem[];
 onAddVisualEdit?:(edit:VisualEditItem)=>Promise<void>|void;onRemoveVisualEdit?:(id:string)=>void;
 onUpdateVisualEdit?:(id:string,patch:Partial<VisualEditItem>)=>void;onNotice?:(s:string)=>void;[key:string]:any;
}){
 const [clipId,setClipId]=useState(''),[localStart,setLocalStart]=useState(0),[duration,setDuration]=useState(3);
 const [x,setX]=useState(65),[y,setY]=useState(10),[width,setWidth]=useState(25),[height,setHeight]=useState(25);
 const [busy,setBusy]=useState(false),[perspective,setPerspective]=useState(defaultPerspective);
 const [lighting,setLighting]=useState({brightness:0,contrast:100,saturation:100,temperature:0});
 const [shadow,setShadow]=useState({enabled:true,opacity:45,blur:12,offsetX:8,offsetY:12});
 const [advanced,setAdvanced]=useState(true),[analysis,setAnalysis]=useState<any>(null),[analysisBusy,setAnalysisBusy]=useState(false),[approvedAnalysis,setApprovedAnalysis]=useState<any>(null);
 const selectedClip=clips.find(c=>c.id===clipId)||clips[0];
 const overlays=visualEdits.filter(e=>e.kind==='overlay');
 const analyzeSelectedScene=async()=>{
  if(!project?.id||!selectedClip?.assetId){onNotice?.('O clipe precisa estar associado a um arquivo de vídeo da biblioteca do projeto.');return;}
  setAnalysisBusy(true);setAnalysis(null);setApprovedAnalysis(null);
  try{
   const response=await fetch('/api/video-scene-analysis/analyze',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId:project.id,videoAssetId:selectedClip.assetId})});
   const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Falha ao analisar a cena.');
   if(!data.analysis?.geometry?.trajectory?.length)throw new Error('A análise não encontrou uma trajetória de câmera utilizável.');
   setAnalysis(data.analysis);
   onNotice?.('Análise concluída. Confira confiança, perspectiva e iluminação; nada foi aplicado ainda.');
  }catch(error){onNotice?.(error instanceof Error?error.message:String(error));}
  finally{setAnalysisBusy(false);}
 };
 const approveSceneAnalysis=()=>{
  if(!analysis)return;
  setApprovedAnalysis(analysis);
  if(analysis.lighting)setLighting({brightness:analysis.lighting.brightness,contrast:analysis.lighting.contrast,saturation:analysis.lighting.saturation,temperature:analysis.lighting.temperature});
  onNotice?.('Estimativas aprovadas. A próxima inserção receberá a trajetória de câmera e os ajustes de iluminação; você ainda poderá revisar os controles antes de inserir.');
 };
 const uploadAndInsertOverlay=async(file?:File)=>{
  if(!file||!project?.id||!selectedClip||!onAddVisualEdit)return;
  if(!file.type.startsWith('image/')){onNotice?.('Selecione uma imagem PNG, WebP ou JPEG.');return;}
  if(file.size>50*1024*1024){onNotice?.('A imagem excede o limite de 50 MiB.');return;}
  setBusy(true);
  try{
   const assetId=makeId(),safeName='overlay-'+file.name.replace(/[^a-z0-9._-]/gi,'-');
   const upload=await fetch('/api/storage/objects/'+assetId+'?projectId='+encodeURIComponent(project.id)+'&filename='+encodeURIComponent(safeName),{method:'PUT',credentials:'same-origin',headers:{'content-type':file.type||'image/png'},body:file});
   if(!upload.ok){const err=await upload.json().catch(()=>({}));throw new Error(err.error||'Falha ao salvar imagem no armazenamento.');}
   const sourceUrl='/api/storage/objects/'+assetId+'?projectId='+encodeURIComponent(project.id);
   await db.generatedAssets.put({id:assetId,projectId:project.id,runId:'timeline-object-insertion',sourceUrl,filename:safeName,mimeType:file.type||'image/png',size:file.size,assetKind:'image',providerId:'local',status:'available',createdAt:now(),updatedAt:now()});
   const safeX=Math.max(0,Math.min(98,Number(x)||0)),safeY=Math.max(0,Math.min(98,Number(y)||0));
   const safeW=Math.max(2,Math.min(100-safeX,Number(width)||20)),safeH=Math.max(2,Math.min(100-safeY,Number(height)||20));
   const safeStart=Math.max(0,Math.min(selectedClip.duration-.1,Number(localStart)||0));
   const safeDuration=Math.max(.1,Math.min(selectedClip.duration-safeStart,Number(duration)||selectedClip.duration));
   const cameraTrack=(approvedAnalysis?.geometry?.trajectory||[]).filter((_:any,index:number,all:any[])=>index%Math.max(1,Math.ceil(all.length/60))===0||index===all.length-1).map((frame:any)=>({time:Number(frame.time)||0,corners:Array.isArray(frame.corners)?frame.corners.map((point:number[])=>[Number(point[0]),Number(point[1])]):[],confidence:Number(frame.confidence)||0,homography:Array.isArray(frame.homography)?frame.homography.map(Number):[]})).filter((frame:any)=>frame.corners.length===4&&frame.homography.length===9);\n   await onAddVisualEdit({id:makeId(),kind:'overlay',clipId:selectedClip.id,videoId:selectedClip.videoId,assetId,startAt:selectedClip.startOffset+safeStart,duration:safeDuration,x:safeX,y:safeY,width:safeW,height:safeH,strength:1,perspective:{...perspective},lighting:{...lighting},shadow:{...shadow},...(approvedAnalysis&&cameraTrack.length>=2?{cameraTrack,cameraTrackApproved:true,cameraTrackSourceSize:{width:Number(approvedAnalysis.video?.width)||0,height:Number(approvedAnalysis.video?.height)||0}}: {})});
   onNotice?.('Objeto inserido na trilha de efeitos visuais. Perspectiva, iluminação e sombra serão aplicadas na prévia renderizada/exportação.');
  }catch(error){onNotice?.('Falha ao inserir imagem: '+(error instanceof Error?error.message:String(error)));}
  finally{setBusy(false);}
 };
 return <section className="panel native-capability-notice" style={{display:'grid',gap:10}}>
  <h3>Inserção e composição de objetos em vídeo</h3>
  <p>Insira PNG/WebP/JPEG em um clipe, ajuste posição e duração e configure deformação em perspectiva, integração luminosa e sombra projetada. Os parâmetros ficam salvos na sequência da timeline e são consumidos pelo renderizador FFmpeg.</p>
  {clips.length>0&&onAddVisualEdit?<div style={{display:'grid',gap:8,padding:10,border:'1px solid var(--border,#444)',borderRadius:8}}>
   <label style={field}>Clipe alvo<select style={inputStyle} value={selectedClip?.id||''} onChange={e=>{setClipId(e.target.value);setAnalysis(null);setApprovedAnalysis(null);}}>{clips.map(c=><option key={c.id} value={c.id}>{c.label} ({c.duration.toFixed(1)} s)</option>)}</select></label>
   <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:8}}>
    <button type="button" className="secondary-button" disabled={analysisBusy||!selectedClip?.assetId} onClick={()=>void analyzeSelectedScene()}>{analysisBusy?'Analisando câmera e luz…':'Analisar geometria, câmera e iluminação'}</button>
    {analysis&&<small>{analysis.samples} amostras · confiança da câmera {(Number(analysis.geometry?.confidence||0)*100).toFixed(0)}% · {analysis.video?.width}×{analysis.video?.height}</small>}
   </div>
   {analysis&&<div style={{display:'grid',gap:6,padding:9,border:'1px solid var(--border,#444)',borderRadius:8}}>
    <strong style={{fontSize:12}}>Proposta automática · ainda não aplicada</strong>
    <small>Iluminação estimada: brilho {analysis.lighting?.measured?.brightness} · contraste {analysis.lighting?.measured?.contrast} · saturação {analysis.lighting?.measured?.saturation} · temperatura {analysis.lighting?.measured?.temperature}.</small>
    <small>Rastreamento de perspectiva: {analysis.geometry?.trajectory?.length||0} keyframes; confiança mediana {(Number(analysis.geometry?.confidence||0)*100).toFixed(0)}%.</small>
    <small>{analysis.geometry?.limitations}</small>
    <button type="button" className="secondary-button" onClick={approveSceneAnalysis} disabled={Boolean(approvedAnalysis)}>{approvedAnalysis?'Estimativas aprovadas':'Aprovar e usar nesta inserção'}</button>
    {approvedAnalysis&&<small>Os ajustes só serão gravados quando você inserir a imagem. Nenhuma composição existente foi alterada.</small>}
   </div>}
   <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(110px,1fr))',gap:8}}>
    {([['Início no clipe (s)',localStart,setLocalStart],['Duração (s)',duration,setDuration],['X (%)',x,setX],['Y (%)',y,setY],['Largura (%)',width,setWidth],['Altura (%)',height,setHeight]] as const).map(([label,value,set])=><label key={label} style={field}>{label}<input style={inputStyle} type="number" min="0" step=".1" value={value} onChange={e=>set(Number(e.target.value))}/></label>)}
   </div>
   <details open={advanced}><summary onClick={e=>{e.preventDefault();setAdvanced(v=>!v);}}>Perspectiva, iluminação e sombras</summary>
    <strong style={{fontSize:12}}>Perspectiva · deslocamento dos quatro cantos (%)</strong>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(110px,1fr))',gap:8}}>
     {(['tlx','tly','trx','try','brx','bry','blx','bly'] as const).map(key=><label key={key} style={field}>{({tlx:'Topo esquerdo X',tly:'Topo esquerdo Y',trx:'Topo direito X',try:'Topo direito Y',brx:'Base direita X',bry:'Base direita Y',blx:'Base esquerda X',bly:'Base esquerda Y'})[key]}<input style={inputStyle} type="number" min="-45" max="45" value={perspective[key]} onChange={e=>setPerspective(p=>({...p,[key]:Math.max(-45,Math.min(45,Number(e.target.value)||0))}))}/></label>)}
    </div>
    <strong style={{fontSize:12}}>Iluminação e cor</strong>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(110px,1fr))',gap:8}}>
     {([['Brilho',lighting.brightness,'brightness',-1,1,.05],['Contraste',lighting.contrast,'contrast',50,200,1],['Saturação',lighting.saturation,'saturation',0,200,1],['Temperatura',lighting.temperature,'temperature',-1,1,.05]] as const).map(([label,value,key,min,max,step])=><label key={key} style={field}>{label}<input style={inputStyle} type="number" min={min} max={max} step={step} value={value} onChange={e=>setLighting(v=>({...v,[key]:Number(e.target.value)}))}/></label>)}
    </div>
    <label style={{display:'flex',gap:8,alignItems:'center',fontSize:12}}><input type="checkbox" checked={shadow.enabled} onChange={e=>setShadow(v=>({...v,enabled:e.target.checked}))}/> Sombra projetada</label>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(110px,1fr))',gap:8}}>
     {([['Opacidade (%)',shadow.opacity,'opacity',0,100],['Desfoque (px)',shadow.blur,'blur',0,80],['Deslocamento X',shadow.offsetX,'offsetX',-100,100],['Deslocamento Y',shadow.offsetY,'offsetY',-100,100]] as const).map(([label,value,key,min,max])=><label key={key} style={field}>{label}<input style={inputStyle} type="number" min={min} max={max} value={value} onChange={e=>setShadow(v=>({...v,[key]:Number(e.target.value)}))}/></label>)}
    </div>
   </details>
   <label style={field}>Imagem do objeto (PNG com transparência recomendado)<input type="file" accept="image/png,image/webp,image/jpeg" disabled={busy} onChange={e=>{const file=e.target.files?.[0];if(file)void uploadAndInsertOverlay(file);e.currentTarget.value='';}}/></label>
  </div>:<small>Adicione clipes à timeline para habilitar a inserção de objetos.</small>}
  {overlays.length>0&&<div style={{display:'grid',gap:6}}><strong style={{fontSize:12}}>Objetos inseridos ({overlays.length})</strong>{overlays.map(edit=><div key={edit.id} style={{display:'grid',gap:5,padding:'7px 0',borderBottom:'1px solid var(--border,#444)'}}>
   <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8}}><small>{edit.x}%×{edit.y}% · {edit.width}%×{edit.height}% · {edit.startAt.toFixed(1)}–{(edit.startAt+edit.duration).toFixed(1)}s</small>{onRemoveVisualEdit&&<button type="button" className="text-button" onClick={()=>onRemoveVisualEdit(edit.id)}>Remover</button>}</div>
   <small>{edit.perspective?'Perspectiva configurada':'Perspectiva neutra'} · {edit.lighting?'Iluminação integrada':'Luz padrão'} · {edit.shadow?.enabled?'Sombra ativa':'Sem sombra'}</small>
  </div>)}</div>}
 </section>;
}

import {useEffect,useMemo,useState} from 'react';
import {db,makeId,now} from '../lib/db';
import {recordProjectEvent,syncProjectSnapshot} from '../lib/project-sync';
import type {Project} from '../lib/types';
import PromptQualityPanel from './PromptQualityPanel';

type Operation={type:string;reason?:string;clipId?:string;duration?:number;transition?:'cut'|'fade'|'dissolve'|'wipe';transitionSeconds?:number;brightness?:number;contrast?:number;saturation?:number;audioGain?:number;text?:string;startAt?:number;x?:number;y?:number;fontSize?:number;color?:string};
type Plan={summary:string;operations:Operation[]};
const inputStyle:React.CSSProperties={width:'100%',padding:10,borderRadius:8,border:'1px solid var(--border,#444)',background:'var(--panel,#171717)',color:'inherit'};
export default function CreativeEditingAgentPanel({project,onNotice}:{project:Project;onNotice:(message:string)=>void}){
 const [sequences,setSequences]=useState<any[]>([]),[sequenceId,setSequenceId]=useState(''),[prompt,setPrompt]=useState(''),[providerId,setProviderId]=useState<'openai'|'openai-compatible'|'local-gguf'>('openai'),[model,setModel]=useState('gpt-4o-mini'),[localModels,setLocalModels]=useState<Array<{id:string;name:string}>>([]),[plan,setPlan]=useState<Plan|null>(null),[busy,setBusy]=useState(false),[transcript,setTranscript]=useState(''),[shortsPlan,setShortsPlan]=useState<any[]>([]),[videoAssets,setVideoAssets]=useState<Array<{id:string;filename:string;sourceUrl:string;durationSeconds?:number}>>([]),[shortSourceId,setShortSourceId]=useState(''),[shortFraming,setShortFraming]=useState<'blur'|'crop'>('blur'),[extractingIndex,setExtractingIndex]=useState<number|null>(null),[extractedShorts,setExtractedShorts]=useState<Record<number,{filename:string;storageUrl:string;durationSeconds:number;width:number;height:number}>>({});
 const active=sequences.find(s=>s.id===sequenceId);
 const load=async()=>{const [rows,assets]=await Promise.all([db.productionSequences.where('projectId').equals(project.id).toArray(),db.generatedAssets.where('projectId').equals(project.id).toArray()]);setSequences(rows);if(!sequenceId&&rows[0])setSequenceId(rows[0].id);const storedVideos=assets.filter((a:any)=>String(a.mimeType||'').startsWith('video/')&&String(a.sourceUrl||'').startsWith('/api/storage/objects/'));setVideoAssets(storedVideos);if(!shortSourceId&&storedVideos[0])setShortSourceId(storedVideos[0].id);};
 useEffect(()=>{setSequenceId('');setPlan(null);setExtractedShorts({});void load();},[project.id]);
 useEffect(()=>{let active=true;void fetch('/api/local-ai/gguf/models',{credentials:'same-origin'}).then(r=>r.ok?r.json():null).then(data=>{if(active&&Array.isArray(data?.models))setLocalModels(data.models);}).catch(()=>{});return()=>{active=false;};},[]);
 const clipLabels=useMemo(()=>new Map((active?.clips||[]).map((c:any,i:number)=>[c.id,'Clipe '+(i+1)+' · '+(c.duration||0)+'s'])),[active]);
 const requestPlan=async()=>{if(!active||!prompt.trim())return;setBusy(true);setPlan(null);try{const response=await fetch('/api/edit-director/plan',{method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',body:JSON.stringify({projectId:project.id,projectTitle:project.title,providerId,model,prompt,sequence:active})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Falha ao planejar edição.');setPlan(data.plan);onNotice('Plano preparado. Revise as operações antes de aprovar.');}catch(error){onNotice(String(error));}finally{setBusy(false);}};
 const approve=async()=>{if(!active||!plan)return;const timestamp=now();const previous=await db.productionSequences.get(active.id);if(!previous)return;const versions=await db.timelineVersions.where('sequenceId').equals(active.id).toArray();const version=versions.reduce((n:any,v:any)=>Math.max(n,v.version),0)+1;const checkpoint={id:makeId(),projectId:project.id,sequenceId:active.id,version,title:previous.title,clips:previous.clips,audioTracks:previous.audioTracks||[],visualEdits:previous.visualEdits||[],reason:'Checkpoint antes da aprovação do agente de edição',source:'agent' as const,createdAt:timestamp};
 let next={...previous,clips:[...previous.clips],visualEdits:[...(previous.visualEdits||[])]};
 for(const op of plan.operations){if(op.type==='set_clip_duration')next.clips=next.clips.map((c:any)=>c.id===op.clipId?{...c,duration:op.duration}:c);if(op.type==='set_transition')next.clips=next.clips.map((c:any)=>c.id===op.clipId?{...c,transition:op.transition,transitionSeconds:op.transitionSeconds}:c);if(op.type==='set_color')next.clips=next.clips.map((c:any)=>c.id===op.clipId?{...c,brightness:op.brightness,contrast:op.contrast,saturation:op.saturation}:c);if(op.type==='set_audio_gain')next.clips=next.clips.map((c:any)=>c.id===op.clipId?{...c,audioGain:op.audioGain}:c);if(op.type==='add_title'){const clip=next.clips.find((c:any)=>c.id===op.clipId)||next.clips.find((c:any)=>c.videoId);if(clip?.videoId)next.visualEdits.push({id:makeId(),kind:'text',clipId:clip.id,videoId:clip.videoId,text:op.text,startAt:op.startAt||0,duration:op.duration||3,x:op.x??50,y:op.y??15,width:1,height:1,fontSize:op.fontSize||56,color:op.color||'#ffffff'});}}
 next={...next,updatedAt:timestamp};
 try{await db.transaction('rw',[db.productionSequences,db.timelineVersions],async()=>{await db.timelineVersions.add(checkpoint);await db.productionSequences.put(next);});await recordProjectEvent({id:makeId(),projectId:project.id,type:'timeline.agent.approved',title:'Plano do agente aplicado',description:plan.summary+' · '+plan.operations.length+' operações',entityId:active.id,entityType:'productionSequence',createdAt:timestamp});await syncProjectSnapshot(project.id);setPlan(null);await load();onNotice('Alterações aprovadas e salvas. Checkpoint v'+version+' preservado para reversão.');}catch(error){onNotice('Não foi possível salvar o plano: '+String(error));}
 };
 const analyzeShorts=async()=>{if(!transcript.trim())return;setBusy(true);try{const response=await fetch('/api/edit-director/shorts',{method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',body:JSON.stringify({providerId,model,transcript})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Falha na análise.');setShortsPlan(data.highlights||[]);setExtractedShorts({});onNotice('Sugestões de momentos geradas. Confirme os timestamps e extraia os Shorts em 9:16 via FFmpeg.');}catch(error){onNotice(String(error));}finally{setBusy(false);}};
 const extractShort=async(highlight:any,index:number)=>{
  const source=videoAssets.find(a=>a.id===shortSourceId);
  if(!source){onNotice('Selecione um vídeo salvo no armazenamento central para extrair o Short.');return;}
  const match=source.sourceUrl.match(/\/api\/storage\/objects\/([^?]+)/);
  const objectId=match?decodeURIComponent(match[1]):source.id;
  setExtractingIndex(index);
  try{
   const response=await fetch('/api/video-post-production/extract-short',{method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',body:JSON.stringify({projectId:project.id,objectId,startSeconds:Number(highlight.startSeconds)||0,endSeconds:Number(highlight.endSeconds)||undefined,framing:shortFraming,resolution:'1080p',title:String(highlight.title||'')})});
   const data=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(data.error||'Falha ao extrair Short 9:16.');
   const result=data.result;
   const asset={id:result.storageObjectId||result.id,projectId:project.id,runId:'short-extract-'+result.id,sourceUrl:result.storageUrl,filename:result.filename,mimeType:'video/mp4',size:result.sizeBytes,assetKind:'video' as const,durationSeconds:result.durationSeconds,providerId:'local' as const,model:'ffmpeg-shorts-9x16',status:'available' as const,createdAt:now(),updatedAt:now()};
   await db.generatedAssets.put(asset);
   await syncProjectSnapshot(project.id).catch(()=>{});
   setExtractedShorts(current=>({...current,[index]:{filename:result.filename,storageUrl:result.storageUrl,durationSeconds:result.durationSeconds,width:result.width,height:result.height}}));
   onNotice(`Short 9:16 extraído (${result.width}×${result.height} · ${result.durationSeconds.toFixed(1)}s) e salvo na biblioteca de mídia.`);
  }catch(error){onNotice(error instanceof Error?error.message:String(error));}
  finally{setExtractingIndex(null);}
 };
 const extractAllShorts=async()=>{
  const source=videoAssets.find(a=>a.id===shortSourceId);
  if(!source||!shortsPlan.length){onNotice('Analise uma transcrição e selecione um vídeo salvo para extrair em lote.');return;}
  const match=source.sourceUrl.match(/\/api\/storage\/objects\/([^?]+)/);
  const objectId=match?decodeURIComponent(match[1]):source.id;
  setExtractingIndex(-1);
  try{
   const response=await fetch('/api/video-post-production/extract-shorts-batch',{method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',body:JSON.stringify({projectId:project.id,objectId,framing:shortFraming,resolution:'1080p',segments:shortsPlan.map(h=>({startSeconds:Number(h.startSeconds)||0,endSeconds:Number(h.endSeconds)||undefined,title:String(h.title||'')}))})});
   const data=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(data.error||'Falha na extração em lote de Shorts.');
   const nextMap={...extractedShorts};
   for(const result of data.results||[]){
    await db.generatedAssets.put({id:result.storageObjectId||result.id,projectId:project.id,runId:'short-extract-'+result.id,sourceUrl:result.storageUrl,filename:result.filename,mimeType:'video/mp4',size:result.sizeBytes,assetKind:'video' as const,durationSeconds:result.durationSeconds,providerId:'local' as const,model:'ffmpeg-shorts-9x16',status:'available' as const,createdAt:now(),updatedAt:now()});
    nextMap[result.index]={filename:result.filename,storageUrl:result.storageUrl,durationSeconds:result.durationSeconds,width:result.width,height:result.height};
   }
   await syncProjectSnapshot(project.id).catch(()=>{});
   setExtractedShorts(nextMap);
   onNotice(`Lote concluído: ${data.succeeded}/${data.total} Shorts 9:16 salvos na biblioteca de mídia.`);
  }catch(error){onNotice(error instanceof Error?error.message:String(error));}
  finally{setExtractingIndex(null);}
 };
 return <section className="section-block">
  <div className="section-heading"><div><h2>Agente de edição e ferramentas criativas</h2><p>O agente propõe alterações sobre a sequência existente. Nada é aplicado sem aprovação.</p></div></div>
  <div className="settings-card" style={{marginBottom:14}}>
   <h3>Editar por linguagem natural</h3>
   <label style={{display:'grid',gap:6,marginTop:10}}>Sequência de destino<select style={inputStyle} value={sequenceId} onChange={e=>{setSequenceId(e.target.value);setPlan(null);}}><option value="">Selecione uma sequência</option>{sequences.map(s=><option key={s.id} value={s.id}>{s.title} · {s.clips.length} clipes</option>)}</select></label>
   <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))',gap:10,marginTop:10}}><label style={{display:'grid',gap:6}}>Provedor<select style={inputStyle} value={providerId} onChange={e=>{const p=e.target.value as typeof providerId;setProviderId(p);setModel(p==='openai'?'gpt-4o-mini':p==='local-gguf'?(localModels[0]?.id||''):'llama3.1');}}><option value="openai">OpenAI</option><option value="openai-compatible">OpenAI-compatible</option><option value="local-gguf">Multi IA local · GGUF</option></select></label><label style={{display:'grid',gap:6}}>Modelo{providerId==='local-gguf'?<select style={inputStyle} value={model} onChange={e=>setModel(e.target.value)}><option value="">Selecione um GGUF registrado</option>{localModels.map(item=><option key={item.id} value={item.id}>{item.name} · {item.id}</option>)}</select>:<input style={inputStyle} value={model} onChange={e=>setModel(e.target.value)} maxLength={200}/>}</label></div>
   <label style={{display:'grid',gap:6,marginTop:10}}>Instrução de edição<textarea style={inputStyle} rows={3} value={prompt} onChange={e=>setPrompt(e.target.value)} placeholder="Ex.: aplique uma transição dissolve entre os clipes 1 e 2, aumente o contraste do clipe 3 e reduza seu áudio para 70%."/></label><PromptQualityPanel text={prompt} json="" projectContext={JSON.stringify({projectTitle:project.title,sequenceTitle:active?.title,clips:(active?.clips||[]).map((clip:any)=>({id:clip.id,duration:clip.duration,transition:clip.transition}))})} onApplyText={setPrompt} onApplyJson={()=>{}}/>
   <button className="primary-button" disabled={!active||!prompt.trim()||busy} onClick={()=>void requestPlan()}>{busy?'Analisando…':'Gerar plano de edição'}</button>
   {plan&&<div style={{marginTop:14,padding:12,border:'1px solid var(--border,#444)',borderRadius:10}}><strong>Pré-visualização do plano</strong><p>{plan.summary}</p><ol>{plan.operations.map((op,i)=><li key={i} style={{marginBottom:8}}><strong>{op.type}</strong> {op.clipId&&'· '+(clipLabels.get(op.clipId)||op.clipId)}<p>{op.reason||JSON.stringify(op)}</p></li>)}</ol><div className="modal-actions"><button className="secondary-button" onClick={()=>setPlan(null)}>Descartar</button><button className="primary-button" onClick={()=>void approve()}>Aprovar e aplicar {plan.operations.length} alterações</button></div></div>}
   {!sequences.length&&<p className="chat-disclaimer">Crie uma sequência no editor audiovisual para habilitar o agente.</p>}
  </div>
  <div className="settings-card">
   <h3>Detector e extração real de Shorts (9:16)</h3>
   <p>Forneça uma transcrição com timestamps para receber sugestões de ganchos e trechos. Cada destaque pode ser cortado e re-enquadrado em 1080×1920 via FFmpeg diretamente do vídeo salvo no projeto.</p>
   <textarea style={inputStyle} rows={5} value={transcript} onChange={e=>setTranscript(e.target.value)} placeholder="[00:01:12] A ideia principal é...&#10;[00:01:38] O maior erro que as pessoas cometem..."/>
   <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:10,marginTop:10,marginBottom:10}}>
    <label style={{display:'grid',gap:6}}>Vídeo de origem (armazenamento central)<select style={inputStyle} value={shortSourceId} onChange={e=>setShortSourceId(e.target.value)}><option value="">Selecione um vídeo salvo</option>{videoAssets.map(v=><option key={v.id} value={v.id}>{v.filename}{v.durationSeconds?` · ${v.durationSeconds.toFixed(1)}s`:''}</option>)}</select></label>
    <label style={{display:'grid',gap:6}}>Enquadramento vertical 9:16<select style={inputStyle} value={shortFraming} onChange={e=>setShortFraming(e.target.value as 'blur'|'crop')}><option value="blur">Fundo desfocado (preserva quadro inteiro)</option><option value="crop">Recorte central (tela cheia)</option></select></label>
   </div>
   <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
    <button className="secondary-button" disabled={!transcript.trim()||busy} onClick={()=>void analyzeShorts()}>Analisar transcrição</button>
    {shortsPlan.length>0&&<button type="button" className="primary-button" disabled={!shortSourceId||extractingIndex!==null} onClick={()=>void extractAllShorts()}>{extractingIndex===-1?'Extraindo lote…':`Extrair todos os ${shortsPlan.length} Shorts (Lote)`}</button>}
   </div>
   {shortsPlan.length>0&&<ol style={{marginTop:12}}>{shortsPlan.map((h,i)=><li key={i} style={{marginBottom:12}}><strong>{h.title}</strong> · {h.startSeconds}s–{h.endSeconds}s · score {h.score}/100<p>{h.hook} — {h.reason}</p><div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}><button type="button" className="secondary-button" disabled={!shortSourceId||extractingIndex!==null} onClick={()=>void extractShort(h,i)}>{extractingIndex===i?'Extraindo 9:16…':'Extrair Short 9:16 (FFmpeg)'}</button>{extractedShorts[i]&&<a className="text-button" href={extractedShorts[i].storageUrl+(extractedShorts[i].storageUrl.includes('?')?'&':'?')+'download=1'} download={extractedShorts[i].filename}>Baixar {extractedShorts[i].filename} ({extractedShorts[i].width}×{extractedShorts[i].height} · {extractedShorts[i].durationSeconds.toFixed(1)}s)</a>}</div></li>)}</ol>}
  </div>
  <p className="chat-disclaimer">A extração de Shorts usa FFmpeg local e salva o MP4 9:16 na Biblioteca de mídia. O editor atual, a timeline, máscaras, tracking, renderização FFmpeg e histórico de versões continuam sendo reutilizados.</p>
 </section>;
}

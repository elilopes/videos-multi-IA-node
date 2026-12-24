import { useEffect, useMemo, useState } from 'react';
import { Play, RefreshCw } from 'lucide-react';
import { db, makeId, now } from '../lib/db';
import { recordProjectEvent, syncProjectSnapshot } from '../lib/project-sync';
import type { Scene } from '../lib/types';
import { convertComfyVisualWorkflow } from '../lib/comfyui-workflow-converter.mjs';
import { classifyComfyOutputAsset, getComfyMediaUploadAdapter, getComfyUploadedInputValue, parseComfyMediaMappings } from '../lib/comfyui-media-mapping.mjs';

type Workflow={id:string;projectId:string;name:string;format:'api'|'visual';workflowJson:string;workflowSourceJson:string;createdAt:string;updatedAt:string;revision:number};
type Run={id:string;projectId?:string;sceneId?:string;promptId:string;workflowName:string;sourceModule?:'project'|'conversation'|'agent'|'script'|'storyboard'|'production'|'timeline'|'characters'|'editor'|'media';timelineSequenceId?:string;executionJobId?:string;status:'queued'|'running'|'completed'|'failed'|'cancelled';createdAt:string;updatedAt:string;outputs:string[];error?:string;workflowSnapshot?:string;promptText?:string};
export default function ComfyWorkflowLaunchPanel({projectId,scenes,onNotice,onRefresh,initialPrompt,integrationSource='project'}:{projectId:string;scenes:Scene[];onNotice:(message:string)=>void;onRefresh:()=>Promise<void>;initialPrompt?:string;integrationSource?:'project'|'conversation'|'agent'|'script'|'storyboard'|'production'|'timeline'|'characters'|'editor'|'media'}){
 const [workflows,setWorkflows]=useState<Workflow[]>([]);
 const [workflowId,setWorkflowId]=useState('');
 const [sceneId,setSceneId]=useState('');
 const [prompt,setPrompt]=useState('');
 const [negative,setNegative]=useState('');
 const [referenceFiles,setReferenceFiles]=useState<File[]>([]);
 const [referenceMappings,setReferenceMappings]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [runs,setRuns]=useState<Run[]>([]);
 const [queueJobs,setQueueJobs]=useState<any[]>([]);
 const [queueSnapshot,setQueueSnapshot]=useState<any>(null);
 const [sequences,setSequences]=useState<any[]>([]);
 const [timelineSequenceId,setTimelineSequenceId]=useState('');
 const [activePromptId,setActivePromptId]=useState('');
 const [connection,setConnection]=useState<any>(null);
 useEffect(()=>{if(initialPrompt?.trim())setPrompt(current=>current.trim()?current:initialPrompt.trim());},[initialPrompt]);
 const base=window.location.origin+'/api/comfyui/proxy';
 const scene=useMemo(()=>scenes.find(item=>item.id===sceneId),[scenes,sceneId]);
 const selected=useMemo(()=>workflows.find(item=>item.id===workflowId),[workflows,workflowId]);
 const load=async()=>{
  if(!projectId)return;
  const local=await db.comfyWorkflows.where('projectId').equals(projectId).reverse().sortBy('updatedAt');
  let remote:Workflow[]=[];
  try{const response=await fetch('/api/comfyui/workflow-storage/workflows?projectId='+encodeURIComponent(projectId),{credentials:'same-origin'});const data=await response.json().catch(()=>({}));if(response.ok&&Array.isArray(data.workflows))remote=data.workflows;}catch{}
  const merged=new Map<string,Workflow>();for(const item of [...remote,...local])merged.set(item.id,item);
  const all=[...merged.values()].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  setWorkflows(all);if(!all.some(item=>item.id===workflowId))setWorkflowId(all[0]?.id||'');
  const existingRuns=await db.comfyRuns.where('projectId').equals(projectId).reverse().sortBy('createdAt');setRuns(existingRuns);const activeRun=existingRuns.filter(item=>item.executionJobId&&['queued','running'].includes(item.status)).sort((a,b)=>a.createdAt.localeCompare(b.createdAt))[0];if(activeRun){setActivePromptId(activeRun.executionJobId!);setBusy(true);}else{setActivePromptId('');setBusy(false);}try{const queueResponse=await fetch('/api/comfyui/execution-jobs?projectId='+encodeURIComponent(projectId),{credentials:'same-origin'});const queueData=await queueResponse.json();if(queueResponse.ok){setQueueJobs(queueData.jobs||[]);setQueueSnapshot(queueData);}}catch{}
 };
 useEffect(()=>{void load();setSceneId('');setTimelineSequenceId('');void db.productionSequences.where('projectId').equals(projectId).toArray().then(rows=>{setSequences(rows);setTimelineSequenceId(rows[0]?.id||'');});},[projectId]);
 useEffect(()=>{let alive=true;void db.comfySettings.get('default').then(value=>{if(alive)setConnection(value||{connectionMode:'local',baseUrl:'http://127.0.0.1:8189'});});return()=>{alive=false;};},[]);
 const request=async(path:string,init:RequestInit={})=>{
  const headers=new Headers({'content-type':'application/json','X-ComfyUI-Connection-Mode':connection?.connectionMode||'local'});
  if(typeof FormData!=='undefined'&&init.body instanceof FormData)headers.delete('content-type');
  if(connection?.connectionMode==='remote')headers.set('X-ComfyUI-Base-URL',String(connection.baseUrl||'').replace(/\/+$/,''));
  new Headers(init.headers).forEach((v,k)=>headers.set(k,v));
  const response=await fetch(base+path,{...init,credentials:'same-origin',headers});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error||'ComfyUI respondeu HTTP '+response.status+'.');
  return data;
 };
 const refreshRuns=async()=>{setRuns(await db.comfyRuns.where('projectId').equals(projectId).reverse().sortBy('createdAt'));try{const response=await fetch('/api/comfyui/execution-jobs?projectId='+encodeURIComponent(projectId),{credentials:'same-origin'});const data=await response.json();if(response.ok){setQueueJobs(data.jobs||[]);setQueueSnapshot(data);}}catch{}};
 const execute=async()=>{
  if(!selected||selected.format==='api'&&!selected.workflowJson.trim()||selected.format==='visual'&&!selected.workflowSourceJson.trim()){setError('Selecione um workflow com JSON original válido para conversão ou execução.');return;}
  if(!scene){setError('Selecione a cena que receberá o resultado.');return;}
  if(!prompt.trim()){setError('Informe o prompt desta execução.');return;}
  setBusy(true);setError('');
  try{
   const settings=await db.comfySettings.get('default');
   if(!settings?.promptNodeId||!settings?.promptInput)throw new Error('Configure o nó e a entrada do prompt na aba Workflows do ComfyUI.');
   let graph:any;
   if(selected.format==='visual'){
    const visual=JSON.parse(selected.workflowSourceJson);
    const objectInfo=await request('/object_info');
    const mappings=parseComfyMediaMappings(referenceMappings);
    const converted=convertComfyVisualWorkflow(visual,objectInfo,{allowComboInputs:new Set(mappings.map(item=>item.nodeId+'.'+item.inputName))});
    if(!converted.ok){
     const details=converted.errors.slice(0,12).map((item:any)=>[
      '['+item.code+']',
      item.nodeId?'nó #'+item.nodeId+' ('+item.nodeType+')':'workflow',
      item.input?'entrada '+item.input:'',
      item.message,
     ].filter(Boolean).join(' · '));
     throw new Error('Conversão visual bloqueada. Nenhum grafo foi enviado ao ComfyUI.\n'+details.join('\n'));
    }
    graph=converted.prompt;
    if(converted.warnings.length)setError('Conversão concluída com avisos: '+converted.warnings.map((item:any)=>item.message).join(' · '));
   }else{
    const parsed=JSON.parse(selected.workflowJson);
    graph=parsed?.prompt&&typeof parsed.prompt==='object'?parsed.prompt:parsed;
   }
   const node=graph?.[settings.promptNodeId];
   if(!node?.inputs||!(settings.promptInput in node.inputs))throw new Error('O mapeamento do prompt não existe neste workflow. Revise a configuração na aba Workflows.');
   const contextResponse=await fetch('/api/project-data/context/build',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId,sceneId:scene.id,characterIds:scene.characterIds||[]})});
   const contextData=await contextResponse.json().catch(()=>({}));
   if(!contextResponse.ok)throw new Error(contextData.error||'Falha ao carregar contexto do projeto.');
   const production=await db.productionSettings.get(projectId);
   const continuity=production?.visualContinuity;
   const promptParts=[prompt.trim()];
   if(continuity?.visualMemoryEnabled&&contextData.context?.promptAppendix)promptParts.push('CONTEXTO DO PROJETO E CONTINUIDADE:\n'+contextData.context.promptAppendix);
   if(scene.synopsis)promptParts.push('CONTEXTO DA CENA: '+scene.synopsis);
   node.inputs[settings.promptInput]=promptParts.join('\n\n');
   if(settings.negativeNodeId&&graph[settings.negativeNodeId]?.inputs&&settings.negativeInput in graph[settings.negativeNodeId].inputs)graph[settings.negativeNodeId].inputs[settings.negativeInput]=negative;
   // Uploads explicitos: imagens pelo endpoint padrão e vídeos/áudios apenas
   // nos nós de upload conhecidos do VideoHelperSuite.
   const mappings=parseComfyMediaMappings(referenceMappings);
   if(mappings.length&&!referenceFiles.length)throw new Error('Há mapeamentos de mídia, mas nenhum arquivo foi selecionado.');
   const uploadedByName=new Map<string,string>();
   for(const file of referenceFiles){
    const fileMappings=mappings.filter(item=>item.fileName===file.name);
    if(!fileMappings.length)throw new Error('O arquivo '+file.name+' não está associado a nenhuma entrada. Informe nodeId.inputName='+file.name+'.');
    let adapter:any=null;
    for(const mapping of fileMappings){
     const targetNode=graph[mapping.nodeId];
     if(!targetNode?.inputs||!(mapping.inputName in targetNode.inputs))throw new Error('O nó '+mapping.nodeId+' não possui a entrada API '+mapping.inputName+'.');
     const candidate=getComfyMediaUploadAdapter(targetNode.class_type,mapping.inputName,file);
     if(!candidate)throw new Error('Não há adaptador de upload para '+file.name+' em '+targetNode.class_type+'. Vídeos exigem VHS_LoadVideo/VHS_LoadVideoFFmpeg.video; áudio exige VHS_LoadAudioUpload.audio.');
     if(adapter&&adapter.kind!==candidate.kind)throw new Error('O mesmo arquivo não pode ser associado a entradas de tipos de mídia diferentes.');
     adapter=candidate;
    }
    const form=new FormData();form.append(adapter.formField,file,file.name);form.append('type',adapter.uploadType);form.append('overwrite','true');
    const uploaded=await request(adapter.endpoint,{method:'POST',body:form});
    uploadedByName.set(file.name,getComfyUploadedInputValue(uploaded));
   }
   for(const mapping of mappings){
    const target=graph[mapping.nodeId];
    if(!target?.inputs||!(mapping.inputName in target.inputs))throw new Error('O nó '+mapping.nodeId+' não possui a entrada API '+mapping.inputName+'.');
    const uploadedName=uploadedByName.get(mapping.fileName);
    if(!uploadedName)throw new Error('Arquivo não selecionado para o mapeamento: '+mapping.fileName);
    target.inputs[mapping.inputName]=uploadedName;
   }
   const queueResponse=await fetch('/api/comfyui/execution-jobs',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId,sceneId:scene.id,workflowName:selected.name,sourceModule:integrationSource,timelineSequenceId:timelineSequenceId||undefined,workflow:graph,baseUrl:connection?.connectionMode==='remote'?connection.baseUrl:''})});
   const queueData=await queueResponse.json().catch(()=>({}));if(!queueResponse.ok||!queueData.job?.id)throw new Error(queueData.error||'Falha ao adicionar workflow à fila MultiAI.');
   const queuedJob=queueData.job;
   const run:Run={id:makeId(),projectId,sceneId:scene.id,promptId:queuedJob.promptId||queuedJob.id,executionJobId:queuedJob.id,workflowName:selected.name,sourceModule:integrationSource,timelineSequenceId:timelineSequenceId||undefined,status:'queued',createdAt:now(),updatedAt:now(),outputs:[],workflowSnapshot:JSON.stringify(graph),promptText:prompt.trim()};
   await db.comfyRuns.add(run);await db.scenes.update(scene.id,{status:'generating'});await recordProjectEvent({id:makeId(),projectId,type:'comfyui.workflow.submitted',title:'Workflow ComfyUI enviado',description:selected.name+' · '+scene.title+' · origem: '+integrationSource,entityId:run.id,entityType:'comfyRun',createdAt:now(),metadata:{sourceModule:integrationSource,sceneId:scene.id,timelineSequenceId:timelineSequenceId||undefined}});void syncProjectSnapshot(projectId).catch(()=>{});setActivePromptId(queuedJob.id);await refreshRuns();onNotice('Workflow adicionado à fila central MultiAI. Posição inicial: '+(queueData.queuePositionById?.[queuedJob.id]||queueData.queue?.queuePositionById?.[queuedJob.id]||'aguardando')+'.');
  }catch(e){setError(e instanceof Error?e.message:String(e));setBusy(false);}
 };
 useEffect(()=>{
  if(!activePromptId||!connection)return;
  let stopped=false;
  const poll=async()=>{
   try{
    const response=await fetch('/api/comfyui/execution-jobs/'+encodeURIComponent(activePromptId),{credentials:'same-origin'});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Falha ao consultar fila MultiAI.');
    const queuedJob=data.job;if(!queuedJob)return;
    const status=queuedJob.status==='completed'?'completed':queuedJob.status==='failed'||queuedJob.status==='interrupted'?'failed':queuedJob.status==='cancelled'?'cancelled':queuedJob.status==='running'||queuedJob.status==='cancel_requested'?'running':'queued';
    const outputs=(queuedJob.outputs||[]).map((item:any)=>base+'/view?'+new URLSearchParams({filename:item.filename,subfolder:item.subfolder||'',type:item.type||'output'}).toString());
    const run=await db.comfyRuns.filter(item=>item.executionJobId===activePromptId).first();
    await db.comfyRuns.filter(item=>item.executionJobId===activePromptId).modify({promptId:queuedJob.promptId||activePromptId,status,outputs,updatedAt:now(),error:queuedJob.error||undefined});
    if(status==='completed'&&run){
     let stored=0;const storedVideoAssets:Array<{id:string;filename:string}> = [];
     for(const outputUrl of outputs){
      const filename=new URL(outputUrl).searchParams.get('filename')||'';
      const assetKind=classifyComfyOutputAsset({filename});
      if(!assetKind)continue;
      try{
       const media=await fetch(outputUrl,{credentials:'same-origin'});if(!media.ok)continue;
       const blob=await media.blob();if(!blob.size)continue;
       const assetId=makeId();
       const upload=await fetch('/api/storage/objects/'+assetId+'?projectId='+encodeURIComponent(projectId)+'&filename='+encodeURIComponent(filename),{method:'PUT',credentials:'same-origin',headers:{'content-type':blob.type||(assetKind==='video'?'video/mp4':assetKind==='audio'?'audio/wav':'image/png')},body:blob});
       const uploaded=await upload.json().catch(()=>({}));if(!upload.ok)throw new Error(uploaded.error||'Falha ao arquivar vídeo.');
       await db.generatedAssets.put({id:assetId,projectId,runId:run.id,sourceUrl:'/api/storage/objects/'+assetId+'?projectId='+encodeURIComponent(projectId),filename:uploaded.object?.filename||filename,mimeType:uploaded.object?.mimeType||blob.type||(assetKind==='video'?'video/mp4':assetKind==='audio'?'audio/wav':'image/png'),size:blob.size,sceneId:run.sceneId,assetKind,providerId:'local',status:'available',createdAt:now(),updatedAt:now()});
       stored++;if(assetKind==='video')storedVideoAssets.push({id:assetId,filename:uploaded.object?.filename||filename});
      }catch(storageError){setError('Vídeo gerado, mas não foi arquivado automaticamente: '+(storageError instanceof Error?storageError.message:String(storageError)));}
     }
     if(storedVideoAssets.length&&run.timelineSequenceId){
      const sequence=await db.productionSequences.get(run.timelineSequenceId);
      if(sequence&&sequence.projectId===projectId){
       const existingClips=Array.isArray(sequence.clips)?sequence.clips:[];
       const additions=storedVideoAssets.filter(asset=>!existingClips.some((clip:any)=>clip.assetId===asset.id)).map(asset=>({id:makeId(),sceneId:run.sceneId||'',assetId:asset.id,duration:scene?.durationSeconds||8,transition:'cut',transitionSeconds:.5,brightness:0,contrast:100,saturation:100,audioGain:100}));
       if(additions.length){
        const previous=await db.productionSequences.get(sequence.id);const versions=await db.timelineVersions.where('sequenceId').equals(sequence.id).toArray();const version=versions.reduce((n:number,item:any)=>Math.max(n,item.version),0)+1;const timestamp=now();
        await db.transaction('rw',db.productionSequences,db.timelineVersions,async()=>{await db.timelineVersions.add({id:makeId(),projectId,sequenceId:sequence.id,version,title:previous?.title||sequence.title,clips:previous?.clips||[],videoTracks:previous?.videoTracks||[],audioTracks:previous?.audioTracks||[],visualEdits:previous?.visualEdits||[],reason:'Checkpoint antes de inserir saídas do ComfyUI',source:'user',createdAt:timestamp});await db.productionSequences.put({...sequence,clips:[...existingClips,...additions],videoTracks:sequence.videoTracks?.length?sequence.videoTracks:[{id:makeId(),name:'Vídeo 1'}],updatedAt:timestamp});});
        await recordProjectEvent({id:makeId(),projectId,type:'comfyui.timeline.assets_added',title:'Saídas ComfyUI adicionadas à timeline',description:additions.length+' clipe(s) inserido(s) em '+sequence.title,entityId:sequence.id,entityType:'productionSequence',createdAt:timestamp,metadata:{assetIds:additions.map((clip:any)=>clip.assetId),runId:run.id}});
       }
      }
     }
     if(stored){onNotice(stored+' arquivo(s) de imagem, vídeo ou áudio arquivados na biblioteca do projeto.'+(storedVideoAssets.length&&run.timelineSequenceId?' Saídas de vídeo vinculadas à timeline selecionada.':''));void syncProjectSnapshot(projectId).catch(()=>{});}
    }
    if(status==='completed'&&run?.sceneId)await db.scenes.update(run.sceneId,{status:'ready'});
    if((status==='failed'||status==='cancelled')&&run?.sceneId)await db.scenes.update(run.sceneId,{status:'draft'});
    await refreshRuns();
    if(status==='completed'||status==='failed'||status==='cancelled'){const nextResponse=await fetch('/api/comfyui/execution-jobs?projectId='+encodeURIComponent(projectId),{credentials:'same-origin'});const nextData=await nextResponse.json().catch(()=>({}));setQueueJobs(nextData.jobs||[]);setQueueSnapshot(nextData);const nextJob=(nextData.jobs||[]).filter((item:any)=>item.id!==activePromptId&&['queued','submitting','submitted','running','cancel_requested'].includes(item.status)).sort((a:any,b:any)=>a.createdAt.localeCompare(b.createdAt))[0];setActivePromptId(nextJob?.id||'');setBusy(Boolean(nextJob));if(status==='completed'){onNotice('Workflow concluído. Consulte as saídas no histórico ComfyUI.');await onRefresh();}}
   }catch(e){if(!stopped)setError('Monitoramento ComfyUI: '+(e instanceof Error?e.message:String(e)));}
  };
  void poll();const timer=window.setInterval(()=>{if(!stopped)void poll();},3000);
  return()=>{stopped=true;window.clearInterval(timer);};
 },[activePromptId,connection,projectId]);
 return <section className="section-block">
  <div className="section-heading"><div><h2>Executar workflow ComfyUI no projeto</h2><p>Integração ativa: {integrationSource} · Workflows visuais são convertidos no momento da execução usando /object_info; o original permanece intacto. O grafo só é enviado quando todas as validações passam.</p></div><button className="secondary-button" onClick={()=>void load()}><RefreshCw size={14}/> Atualizar</button></div>
  {!workflows.length?<p className="planner-note">Nenhum workflow disponível. Importe e converta um workflow na página ComfyUI, ou configure a pasta da biblioteca nas Configurações Gerais.</p>:<>
   <label>Workflow<select value={workflowId} onChange={e=>setWorkflowId(e.target.value)}><option value="">Selecione…</option>{workflows.map(item=><option key={item.id} value={item.id}>{item.name} · {item.format==='api'?'API':'visual · conversão automática'}</option>)}</select></label>
   <label>Cena<select value={sceneId} onChange={e=>setSceneId(e.target.value)}><option value="">Selecione uma cena</option>{scenes.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
   {sequences.length>0&&<label>Timeline de destino (opcional)<select value={timelineSequenceId} onChange={e=>setTimelineSequenceId(e.target.value)}><option value="">Não inserir automaticamente</option>{sequences.map(sequence=><option key={sequence.id} value={sequence.id}>{sequence.title}</option>)}</select><small>Vídeos gerados serão adicionados como clipes. Um checkpoint da sequência é criado antes da alteração; imagens e áudios permanecem na biblioteca de mídia.</small></label>}
   <label>Prompt<textarea rows={3} value={prompt} onChange={e=>setPrompt(e.target.value)} placeholder="Descreva o vídeo ou a alteração que deseja gerar."/></label>
   <label>Prompt negativo (opcional)<textarea rows={2} value={negative} onChange={e=>setNegative(e.target.value)}/></label>
   <label>Referências multimodais (imagens, máscaras, vídeos e áudios)<input type="file" accept="image/*,video/*,audio/*,.mp4,.webm,.mov,.m4v,.mkv,.avi,.wav,.mp3,.ogg,.m4a,.flac,.aac,.opus" multiple onChange={e=>setReferenceFiles(Array.from(e.target.files||[]))}/></label>
   {referenceFiles.length>0&&<p className="planner-note">{referenceFiles.map(file=>file.name).join(' · ')}</p>}
   <label>Mapeamento das entradas de mídia (opcional)<textarea rows={3} value={referenceMappings} onChange={e=>setReferenceMappings(e.target.value)} placeholder={'Um mapeamento por linha. Ex.:\n12.image=referencia.png\n18.video=entrada.mp4\n22.audio=trilha.wav'}/></label>
   <p className="planner-note">Cada arquivo pode alimentar uma ou mais entradas do workflow. Imagens e máscaras usam /upload/image; vídeos usam adaptadores explícitos VHS_LoadVideo/VHS_LoadVideoFFmpeg.video; áudio usa VHS_LoadAudioUpload.audio. Informe nodeId.inputName=nome-do-arquivo. Custom nodes não reconhecidos são bloqueados em vez de receberem um upload presumido. As saídas de imagem, vídeo e áudio são arquivadas na biblioteca do projeto.</p>
   <div className="context-inline-actions"><button className="primary-button" disabled={busy||!connection||!selected||!scene||!prompt.trim()} onClick={()=>void execute()}><Play size={14}/>{busy?' Executando…':' Executar workflow na cena'}</button><span className="planner-note">{connection?.connectionMode==='remote'?'Servidor remoto configurado':'Runtime local principal / fallback configurado'}</span></div>
  </>}
  {error&&<p className="error-text" role="alert">{error}</p>}
  {queueSnapshot&&<div className="comfy-run-stats"><span>Fila central: {queueSnapshot.queued} aguardando</span><span>{queueSnapshot.active}/{queueSnapshot.maxConcurrent} slots ativos</span><span>{queueSnapshot.counts?.completed||0} concluídos</span><span>{(queueSnapshot.counts?.failed||0)} falhas</span></div>}
  {queueJobs.slice(0,12).map(job=><article className="conversation-row" key={job.id}><div><strong>{job.workflowName}</strong><small>{job.sourceModule||'projeto'} · {job.status}{queueSnapshot?.queuePositionById?.[job.id]?' · posição '+queueSnapshot.queuePositionById[job.id]:''}</small>{job.nativeQueue&&<small>ComfyUI nativo: {job.nativeQueue.running} em execução · {job.nativeQueue.pending} pendentes</small>}{job.error&&<small className="error-text">{job.error}</small>}{job.outputs?.length>0&&<small>{job.outputs.length} arquivo(s) de saída</small>}</div>{['queued','submitting','submitted','running','cancel_requested'].includes(job.status)&&<button className="secondary-button" onClick={async()=>{try{const r=await fetch('/api/comfyui/execution-jobs/'+job.id+'/cancel',{method:'POST',credentials:'same-origin'});const d=await r.json();if(!r.ok)throw new Error(d.error||'Falha ao cancelar.');await db.comfyRuns.filter(item=>item.executionJobId===job.id).modify({status:d.job.status==='cancelled'?'cancelled':'running',updatedAt:now()});await refreshRuns();if(d.job.status==='cancelled'&&activePromptId===job.id){setActivePromptId('');setBusy(false);}onNotice('Solicitação de cancelamento processada.');}catch(e){setError(e instanceof Error?e.message:String(e));}}}>Cancelar</button>}{['failed','interrupted','cancelled'].includes(job.status)&&<button className="secondary-button" onClick={async()=>{try{const r=await fetch('/api/comfyui/execution-jobs/'+job.id+'/retry',{method:'POST',credentials:'same-origin'});const d=await r.json();if(!r.ok)throw new Error(d.error||'Falha ao retomar.');const original=await db.comfyRuns.filter(item=>item.executionJobId===job.id).first();if(original){const retryRun:Run={...original,id:makeId(),executionJobId:d.job.id,promptId:d.job.promptId||d.job.id,status:'queued',createdAt:now(),updatedAt:now(),outputs:[],error:undefined};await db.comfyRuns.add(retryRun);if(retryRun.sceneId)await db.scenes.update(retryRun.sceneId,{status:'generating'});setActivePromptId(d.job.id);setBusy(true);}await refreshRuns();onNotice('Workflow retomado e reenfileirado.');}catch(e){setError(e instanceof Error?e.message:String(e));}}}>Retomar</button>}</article>)}
  {runs.length>0&&<div className="comfy-run-stats"><span>{runs.length} execuções do projeto</span><span>{runs.filter(r=>r.status==='running'||r.status==='queued').length} ativas</span><span>{runs.filter(r=>r.status==='completed').length} concluídas</span></div>}
  {runs.slice(0,5).map(run=><article className="conversation-row" key={run.id}><div><strong>{run.workflowName}</strong><small>Módulo: {run.sourceModule||'projeto'}{run.timelineSequenceId?' · timeline vinculada':''}</small><small>{run.status} · {new Date(run.updatedAt).toLocaleString('pt-BR')}</small>{run.error&&<small className="error-text">{run.error}</small>}{run.outputs?.length>0&&<small>{run.outputs.length} arquivo(s) de saída</small>}</div></article>)}
 </section>;
}

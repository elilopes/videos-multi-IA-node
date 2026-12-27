import { db, makeId, now } from './db';
import { searchProjectHistory, syncProjectSnapshot, recordProjectEvent } from './project-sync';
import { importScriptAssets } from './script-asset-import';
import { assertToolExecutionAllowed } from './agent-execution-control.mjs';
import { isProviderEnabled } from './provider-preferences';
import type { Project, Scene, Character } from './types';

export type AgentToolId = 'project.inspect'|'project.search'|'script.analyze'|'script.import_assets'|'storyboard.create_scenes'|'library.create_assets'|'video.submit'|'workflow.submit'|'timeline.inspect'|'timeline.edit'|'timeline.restore_version';
export type AgentToolInput = {objective?:string;query?:string;script?:string;documentId?:string;genre?:string;format?:string;targetDuration?:string;scenes?:Array<{title:string;synopsis:string;characterNames?:string[];location?:string;productionNotes?:string;dialogue?:Array<{character:string;line:string}>}>;assets?:Array<{name:string;category:string;description?:string}>;prompt?:string;workflowId?:string;strategy?:'manual'|'automatic';providerId?:'kling'|'runway';durationSeconds?:5|10|15|30;resolution?:'240p'|'480p'|'720p'|'1080p'|'1440p'|'4K';quality?:'low'|'standard'|'high'|'ultra';sceneId?:string;negativePrompt?:string;width?:number;height?:number;frames?:number;seed?:number;sequenceId?:string;sequenceTitle?:string;clips?:Array<{id?:string;sceneId:string;videoId?:string;duration:number;transition?:'cut'|'fade'|'dissolve'|'wipe';transitionSeconds?:number;brightness?:number;contrast?:number;saturation?:number;audioGain?:number}>;audioTracks?:Array<{id:string;assetId:string;name:string;kind:'music'|'sfx'|'narration';startAt:number;duration:number;gain:number;fadeIn:number;fadeOut:number;muted?:boolean}>;visualEdits?:Array<{id?:string;kind:'overlay'|'mask';videoId:string;assetId?:string;startAt:number;duration:number;x:number;y:number;width:number;height:number;strength:number}>;versionId?:string;changeReason?:string};
export const agentStudioTools = [
{id:'project.inspect',name:'Consultar projeto',description:'Lê cenas, personagens, roteiros, ativos, mídia, vídeos, jobs do orquestrador, workflows nativos, configurações de produção e timeline.',approval:false},
{id:'project.search',name:'Pesquisar histórico',description:'Pesquisa lexical/vetorial no histórico central do projeto.',approval:false},
{id:'script.analyze',name:'Analisar roteiro',description:'Executa o serviço real Script Studio e salva a análise no projeto. Requer aprovação.',approval:true},
{id:'script.import_assets',name:'Importar ativos do roteiro',description:'Cria registros reais de personagens, cenários, objetos e cenas. Requer aprovação.',approval:true},
{id:'storyboard.create_scenes',name:'Criar cenas',description:'Cria cenas reais no storyboard do projeto. Requer aprovação.',approval:true},
{id:'library.create_assets',name:'Adicionar ativos',description:'Cria ativos reais na biblioteca do projeto. Requer aprovação.',approval:true},
{id:'video.submit',name:'Enviar geração de vídeo',description:'Envia um job real ao orquestrador de vídeo existente (Kling/Runway), registra o vídeo no projeto e exige aprovação humana.',approval:true},
{id:'workflow.submit',name:'Executar workflow nativo',description:'Envia um workflow MultiAI salvo para a fila central de geração, vinculado a uma cena do projeto. Requer aprovação.',approval:true},
{id:'timeline.inspect',name:'Consultar timeline e versões',description:'Lê sequências, clipes, efeitos audiovisuais e histórico de versões.',approval:false},
{id:'timeline.edit',name:'Editar timeline e tratamento audiovisual',description:'Propõe/aplica montagem, duração, ordem, transições, brilho, contraste, saturação, trilhas de música/efeitos/narração, mixagem e objetos por sobreposição/máscara. Cria versão antes da alteração; requer aprovação.',approval:true},
{id:'timeline.restore_version',name:'Restaurar versão da timeline',description:'Restaura uma versão anterior sem apagar o histórico; cria uma nova versão de restauração. Requer aprovação.',approval:true}
] as const;
const clean=(v:unknown)=>typeof v==='string'?v.trim():v==null?'':String(v).trim();
async function projectExists(id:string):Promise<Project>{const p=await db.projects.get(id);if(!p)throw new Error('Projeto não encontrado.');return p;}

export async function executeAgentTool(args:{toolId:AgentToolId;input:AgentToolInput;projectId:string;providerId:string;model:string;personaId?:string;allowedToolIds:AgentToolId[];approvalGranted?:boolean}):Promise<{summary:string;data?:unknown;createdIds?:string[]}>{
 const {toolId,input,projectId,providerId,model,personaId,allowedToolIds,approvalGranted}=args;
 const definition=agentStudioTools.find(tool=>tool.id===toolId);if(!definition)throw new Error('Ferramenta não registrada: '+toolId);
 assertToolExecutionAllowed({toolId,allowedToolIds,requiresApproval:definition.approval,approvalGranted:Boolean(approvalGranted)});
 const project=await projectExists(projectId);
 if(toolId==='project.inspect'){
  const remoteJobs=await fetch('/api/video-orchestrator/jobs?projectId='+encodeURIComponent(projectId),{credentials:'same-origin'}).then(async response=>{const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Falha ao consultar histórico do orquestrador.');return Array.isArray(data.jobs)?data.jobs:[];}).catch(()=>[]);
  const [scenes,characters,scripts,assets,media,videos,workflows,production,sequences,events]=await Promise.all([
   db.scenes.where('projectId').equals(projectId).toArray(),db.characters.where('projectId').equals(projectId).toArray(),db.scriptDocuments.where('projectId').equals(projectId).toArray(),db.projectAssets.where('projectId').equals(projectId).toArray(),db.generatedAssets.where('projectId').equals(projectId).toArray(),db.videos.where('projectId').equals(projectId).toArray(),db.nativeWorkflows.where('projectId').equals(projectId).toArray(),db.productionSettings.get(projectId),db.productionSequences.where('projectId').equals(projectId).toArray(),db.projectEvents.where('projectId').equals(projectId).reverse().limit(30).toArray()
  ]);
  const data={project:{id:project.id,title:project.title,description:project.description,genre:project.genre},counts:{scenes:scenes.length,characters:characters.length,scripts:scripts.length,assets:assets.length,media:media.length,videos:videos.length,jobs:remoteJobs.length,workflows:workflows.length,sequences:sequences.length},scenes:scenes.map((s:Scene)=>({id:s.id,title:s.title,status:s.status,synopsis:s.synopsis,characterIds:s.characterIds})),characters:characters.map((c:Character)=>({id:c.id,name:c.name,appearance:c.appearance,wardrobe:c.wardrobe,personality:c.personality})),scripts:scripts.map((s:any)=>({id:s.id,title:s.title,task:s.task,createdAt:s.createdAt})),assets:assets.map((a:any)=>({id:a.id,name:a.name,category:a.category,description:a.description})),media:media.map((a:any)=>({id:a.id,filename:a.filename,mimeType:a.mimeType,status:a.status})),videos:videos.map((v:any)=>({id:v.id,title:v.title,status:v.status,provider:v.provider,sceneId:v.sceneId})),jobs:remoteJobs.map((j:any)=>({id:j.id,status:j.status,providerId:j.providerId,runtime:j.plan?.selected?.runtime,model:j.plan?.selected?.model,createdAt:j.createdAt,resultUrl:j.resultUrl,error:j.error})),workflows:workflows.map((w:any)=>({id:w.id,name:w.name,updatedAt:w.updatedAt})),production:production?{mode:production.mode,visualBible:production.visualBible,visualContinuity:production.visualContinuity}:null,sequences:sequences.map((s:any)=>({id:s.id,name:s.name,updatedAt:s.updatedAt})),recentEvents:events.map((e:any)=>({type:e.type,title:e.title,createdAt:e.createdAt}))};
  return {summary:'Snapshot consultado do banco do projeto e do histórico central de geração.',data};
 }
 if(toolId==='project.search'){
  const query=clean(input.query);if(!query)throw new Error('Informe uma consulta.');
  const result=await searchProjectHistory(projectId,query,15);return {summary:result.total+' registros encontrados ('+result.strategy+').',data:result.results};
 }
 if(toolId==='script.analyze'){
  const script=clean(input.script);if(!script)throw new Error('Informe o roteiro integral em input.script.');if(script.length>60000)throw new Error('Roteiro excede 60.000 caracteres.');
  if(!['openai','gemini','claude','openai-compatible'].includes(providerId))throw new Error('Provedor incompatível com Script Studio.');
  const response=await fetch('/api/script-studio',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({task:'analyze',projectId,providerId,model,script,genre:clean(input.genre)||project.genre||'Drama',format:clean(input.format)||'Longa-metragem',targetDuration:clean(input.targetDuration)||'Não definido',audience:'Público geral',tone:'Cinematográfico',language:'Português brasileiro'})});
  const payload=await response.json().catch(()=>({}));if(!response.ok)throw new Error(payload.error||'Falha no serviço Script Studio.');
  const result=payload.result;if(!result||typeof result!=='object')throw new Error('Resposta estruturada da análise ausente.');
  const timestamp=now();const doc={id:makeId(),projectId,task:'analyze' as const,title:clean(result.title)||'Análise de roteiro — '+project.title,sourceText:script,result,providerId,model,createdAt:timestamp,updatedAt:timestamp};
  await db.scriptDocuments.add(doc);await recordProjectEvent({id:makeId(),projectId,type:'agent.script.analyzed',title:'Roteiro analisado por agente',description:doc.title,entityId:doc.id,entityType:'scriptDocument',createdAt:timestamp});await syncProjectSnapshot(projectId);
  return {summary:'Análise real executada e salva no Estúdio de Roteiros: '+doc.title+'.',data:{documentId:doc.id,title:doc.title,result},createdIds:[doc.id]};
 }
 if(toolId==='script.import_assets'){
  const docs=await db.scriptDocuments.where('projectId').equals(projectId).toArray();const doc=(input.documentId?docs.find((d:any)=>d.id===input.documentId):docs.filter((d:any)=>d.task==='analyze').sort((a:any,b)=>b.createdAt.localeCompare(a.createdAt))[0]) as any;
  if(!doc||doc.task!=='analyze')throw new Error('Nenhuma análise salva foi encontrada. Execute script.analyze primeiro.');
  const counts=await importScriptAssets({projectId,documentId:doc.id,result:doc.result,includeCharacters:true,includeLocations:true,includeProps:true,includeOtherAssets:true,includeScenes:true});await syncProjectSnapshot(projectId);
  await recordProjectEvent({id:makeId(),projectId,type:'agent.script.assets.imported',title:'Ativos e cenas importados por agente',description:JSON.stringify(counts),entityId:doc.id,entityType:'scriptDocument',createdAt:now()});
  return {summary:counts.characters+' personagens, '+counts.assets+' ativos e '+counts.scenes+' cenas criados; registros existentes reutilizados quando aplicável.',data:counts};
 }
 if(toolId==='storyboard.create_scenes'){
  const proposed=Array.isArray(input.scenes)?input.scenes:[];if(!proposed.length||proposed.length>30)throw new Error('Informe de 1 a 30 cenas em input.scenes.');
  const characters=await db.characters.where('projectId').equals(projectId).toArray();const byName=new Map(characters.map((c:Character)=>[c.name.toLowerCase(),c.id]));
  const created:Scene[]=proposed.map((item,index)=>({id:makeId(),projectId,title:clean(item.title)||'Cena '+(index+1),synopsis:clean(item.synopsis),status:'draft',characterIds:(item.characterNames||[]).map(n=>byName.get(clean(n).toLowerCase())).filter((id):id is string=>Boolean(id)),createdAt:now(),sceneNumber:index+1,locationDescription:clean(item.location),productionNotes:clean(item.productionNotes),dialogue:(item.dialogue||[]).map(d=>({character:clean(d.character),line:clean(d.line)}))}));
  await db.scenes.bulkAdd(created);for(const scene of created)await recordProjectEvent({id:makeId(),projectId,type:'agent.storyboard.scene.created',title:'Cena criada por agente: '+scene.title,description:scene.synopsis.slice(0,240),entityId:scene.id,entityType:'scene',createdAt:scene.createdAt});await syncProjectSnapshot(projectId);
  return {summary:created.length+' cenas criadas no storyboard.',data:created.map(s=>({id:s.id,title:s.title,sceneNumber:s.sceneNumber})),createdIds:created.map(s=>s.id)};
 }
 if(toolId==='library.create_assets'){
  const proposed=Array.isArray(input.assets)?input.assets:[];if(!proposed.length||proposed.length>100)throw new Error('Informe de 1 a 100 ativos em input.assets.');
  const allowed=new Set(['location','prop','wardrobe','vehicle','creature','visualEffect','soundEffect','music','specialRequirement']);const existing=await db.projectAssets.where('projectId').equals(projectId).toArray();const seen=new Set(existing.map((a:any)=>a.category+'|'+a.name.toLowerCase()));const created:any[]=[];
  for(const item of proposed){const name=clean(item.name),category=item.category as 'location'|'prop'|'wardrobe'|'vehicle'|'creature'|'visualEffect'|'soundEffect'|'music'|'specialRequirement';if(!name||!allowed.has(category)||seen.has(category+'|'+name.toLowerCase()))continue;const record={id:makeId(),projectId,category,name,description:clean(item.description),sourceKey:'agent:'+category+':'+name.toLowerCase(),metadata:{source:'agent-studio'},createdAt:now(),updatedAt:now()};await db.projectAssets.add(record);created.push(record);seen.add(category+'|'+name.toLowerCase());}
  for(const asset of created)await recordProjectEvent({id:makeId(),projectId,type:'agent.library.asset.created',title:'Ativo criado por agente: '+asset.name,description:asset.description.slice(0,240),entityId:asset.id,entityType:'projectAsset',createdAt:asset.createdAt});await syncProjectSnapshot(projectId);
  return {summary:created.length+' ativos adicionados à biblioteca.',data:created.map(a=>({id:a.id,name:a.name,category:a.category})),createdIds:created.map(a=>a.id)};
 }

 if(toolId==='timeline.inspect'){
  const [sequences,versions]=await Promise.all([db.productionSequences.where('projectId').equals(projectId).toArray(),db.timelineVersions.where('projectId').equals(projectId).toArray()]);
  return {summary:sequences.length+' sequências e '+versions.length+' versões de timeline encontradas.',data:{sequences:sequences.map(s=>({id:s.id,title:s.title,clips:s.clips,audioTracks:s.audioTracks||[],visualEdits:s.visualEdits||[],updatedAt:s.updatedAt})),versions:versions.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,100).map(v=>({id:v.id,sequenceId:v.sequenceId,version:v.version,title:v.title,reason:v.reason,source:v.source,createdAt:v.createdAt}))}};
 }
 if(toolId==='timeline.edit'){
  const sequenceId=clean(input.sequenceId);if(!sequenceId)throw new Error('Informe input.sequenceId da sequência a editar.');
  const current=await db.productionSequences.get(sequenceId);if(!current||current.projectId!==projectId)throw new Error('Sequência não pertence ao projeto ativo.');
  if(!Array.isArray(input.clips)||!input.clips.length||input.clips.length>200)throw new Error('Informe de 1 a 200 clipes completos em input.clips.');
  const audioTracks=input.audioTracks??current.audioTracks??[];if(!Array.isArray(audioTracks)||audioTracks.length>100)throw new Error('audioTracks deve conter no máximo 100 trilhas.');const audioAssets=await db.generatedAssets.where('projectId').equals(projectId).toArray();const audioAssetIds=new Set(audioAssets.map(a=>a.id));for(const track of audioTracks){if(!audioAssetIds.has(track.assetId))throw new Error('Arquivo de áudio não pertence ao projeto: '+track.name);if(!['music','sfx','narration'].includes(track.kind))throw new Error('Tipo de trilha inválido.');}
  const visualEdits=input.visualEdits??current.visualEdits??[];if(!Array.isArray(visualEdits)||visualEdits.length>200)throw new Error('visualEdits deve conter no máximo 200 operações.');
  const scenes=await db.scenes.where('projectId').equals(projectId).toArray();const sceneIds=new Set(scenes.map(s=>s.id));const videos=await db.videos.where('projectId').equals(projectId).toArray();const videoIds=new Set(videos.map(v=>v.id));for(const edit of visualEdits){if(!videoIds.has(edit.videoId))throw new Error('Vídeo inválido em uma edição visual.');if(edit.assetId&&!audioAssetIds.has(edit.assetId))throw new Error('Ativo de imagem não pertence ao projeto.');}
  const clips=input.clips.map((c,index)=>{if(!sceneIds.has(c.sceneId))throw new Error('Cena inválida no clipe '+(index+1)+'.');if(c.videoId&&!videoIds.has(c.videoId))throw new Error('Vídeo inválido no clipe '+(index+1)+'.');const transition=['cut','fade','dissolve','wipe'].includes(String(c.transition))?c.transition:'cut';return {id:clean(c.id)||makeId(),sceneId:c.sceneId,videoId:c.videoId,duration:Math.max(.5,Math.min(3600,Number(c.duration)||8)),transition,transitionSeconds:Math.max(0,Math.min(10,Number(c.transitionSeconds)||0)),brightness:Math.max(-100,Math.min(100,Number(c.brightness)||0)),contrast:Math.max(0,Math.min(300,Number(c.contrast??100))),saturation:Math.max(0,Math.min(300,Number(c.saturation??100))),audioGain:Math.max(0,Math.min(300,Number(c.audioGain??100)))};});
  const previous=await db.timelineVersions.where('sequenceId').equals(sequenceId).toArray();const timestamp=now();const version={id:makeId(),projectId,sequenceId,version:(previous.reduce((n,v)=>Math.max(n,v.version),0)+1),title:current.title,clips:current.clips,audioTracks:current.audioTracks||[],visualEdits:current.visualEdits||[],reason:'Antes da edição pelo agente: '+(clean(input.changeReason)||'ajuste audiovisual'),source:'agent' as const,agentPersonaId:personaId,createdAt:timestamp};
  await db.transaction('rw',[db.productionSequences,db.timelineVersions],async()=>{await db.timelineVersions.add(version);await db.productionSequences.put({...current,title:clean(input.sequenceTitle)||current.title,clips,audioTracks,visualEdits,updatedAt:timestamp});});
  await recordProjectEvent({id:makeId(),projectId,type:'agent.timeline.edited',title:'Timeline editada por agente',description:version.reason,entityId:sequenceId,entityType:'productionSequence',createdAt:timestamp});await syncProjectSnapshot(projectId);
  return {summary:'Timeline atualizada com '+clips.length+' clipes. Versão anterior preservada como v'+version.version+'.',data:{sequenceId,version:version.version,clips,audioTracks,visualEdits},createdIds:[version.id]};
 }
 if(toolId==='timeline.restore_version'){
  const versionId=clean(input.versionId);if(!versionId)throw new Error('Informe input.versionId da versão a restaurar.');const target=await db.timelineVersions.get(versionId);if(!target||target.projectId!==projectId)throw new Error('Versão não encontrada neste projeto.');const current=await db.productionSequences.get(target.sequenceId);if(!current||current.projectId!==projectId)throw new Error('Sequência original não encontrada.');const all=await db.timelineVersions.where('sequenceId').equals(current.id).toArray();const timestamp=now();const checkpoint={id:makeId(),projectId,sequenceId:current.id,version:all.reduce((n,v)=>Math.max(n,v.version),0)+1,title:current.title,clips:current.clips,audioTracks:current.audioTracks||[],visualEdits:current.visualEdits||[],reason:'Estado imediatamente anterior à restauração da v'+target.version,source:'restore' as const,restoresVersionId:target.id,createdAt:timestamp};await db.transaction('rw',[db.productionSequences,db.timelineVersions],async()=>{await db.timelineVersions.add(checkpoint);await db.productionSequences.put({...current,title:target.title,clips:target.clips,audioTracks:target.audioTracks||[],visualEdits:target.visualEdits||[],updatedAt:timestamp});});await recordProjectEvent({id:makeId(),projectId,type:'agent.timeline.restored',title:'Versão de timeline restaurada',description:'v'+target.version+' restaurada; checkpoint v'+checkpoint.version+' preservado.',entityId:current.id,entityType:'productionSequence',createdAt:timestamp});await syncProjectSnapshot(projectId);return {summary:'Versão v'+target.version+' restaurada. O estado anterior foi preservado como v'+checkpoint.version+'.',data:{sequenceId:current.id,restoredVersion:target.version,checkpointVersion:checkpoint.version}};
 }
 if(toolId==='workflow.submit'){
  const prompt=clean(input.prompt);if(!prompt)throw new Error('Informe input.prompt para executar o workflow nativo.');
  const sceneId=clean(input.sceneId);if(!sceneId)throw new Error('Informe input.sceneId para vincular o job a uma cena do projeto.');
  const workflowId=clean(input.workflowId);if(!workflowId)throw new Error('Informe input.workflowId com o workflow MultiAI salvo.');
  const scene=await db.scenes.get(sceneId);if(!scene||scene.projectId!==projectId)throw new Error('A cena selecionada não pertence ao projeto ativo.');
  const lookup=await fetch('/api/workflows/native/'+encodeURIComponent(workflowId),{credentials:'same-origin'});
  const lookupData=await lookup.json().catch(()=>({}));if(!lookup.ok||!lookupData.workflow||lookupData.workflow.projectId!==projectId)throw new Error(lookupData.error||'O workflow selecionado não pertence ao projeto.');
  const contextResponse=await fetch('/api/project-data/context/build',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId,sceneId,characterIds:scene.characterIds||[]})});
  const contextData=await contextResponse.json().catch(()=>({}));if(!contextResponse.ok)throw new Error(contextData.error||'Falha ao montar contexto do projeto para o agente.');
  const production=await db.productionSettings.get(projectId);const promptParts=[prompt];
  if(production?.visualContinuity?.visualMemoryEnabled&&contextData.context?.promptAppendix)promptParts.push('CONTEXTO NARRATIVO E CONTINUIDADE DO PROJETO:\n'+contextData.context.promptAppendix);
  if(scene.synopsis)promptParts.push('CENA: '+scene.title+'\n'+scene.synopsis);
  const finalPrompt=promptParts.join('\n\n');
  const response=await fetch('/api/workflows/native/'+encodeURIComponent(workflowId)+'/execute',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({context:{projectId,sceneId,prompt:finalPrompt,overridePrompt:true}})});
  const result=await response.json().catch(()=>({}));if(!response.ok||!result.job)throw new Error(result.error||'Falha ao enviar workflow nativo ao orquestrador.');
  await db.scenes.update(sceneId,{status:'generating'});
  await recordProjectEvent({id:makeId(),projectId,type:'agent.workflow.submitted',title:'Workflow nativo enviado por agente',description:scene.title+' · '+lookupData.workflow.name,entityId:result.job.id,entityType:'videoJob',createdAt:now(),metadata:{workflowId,sourceModule:'agent'}});
  await syncProjectSnapshot(projectId);
  return {summary:'Workflow nativo enviado à fila central de geração. Job: '+result.job.id+'.',data:{jobId:result.job.id,workflowId,sceneId,status:result.job.status},createdIds:[result.job.id]};
 }
 if(toolId==='video.submit'){
  const prompt=clean(input.prompt);if(!prompt)throw new Error('Informe input.prompt para gerar vídeo.');
  const strategy=input.strategy==='automatic'?'automatic':'manual';const requested=input.providerId==='runway'?'runway':'kling';
  const candidates=(strategy==='automatic'?(['kling','runway'] as const):([requested] as const)).filter(id=>isProviderEnabled(id));
  if(!candidates.length)throw new Error('Nenhum provedor de vídeo permitido está habilitado nas configurações.');
  const modelMap={kling:'kling-4.0',runway:'Gen-4.5'};const videoId=makeId();const timestamp=now();
  const video={id:videoId,projectId, title:'Vídeo gerado por agente — '+project.title,provider:strategy==='automatic'?'Roteamento automático':requested,status:'queued' as const,durationSeconds:input.durationSeconds||5,resolution:input.resolution||'720p',quality:input.quality||'standard',createdAt:timestamp};
  await db.videos.add(video);
  const payload:any={projectId,videoId,strategy,allowedProviders:candidates,models:modelMap,prompt:prompt.slice(0,2500),mode:'text-to-video',durationSeconds:video.durationSeconds,variantsCount:1,resolution:video.resolution,quality:video.quality};
  if(strategy==='manual'){payload.providerId=requested;payload.model=modelMap[requested];}
  try{
   const planResponse=await fetch('/api/video-orchestrator/plan',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});
   const planData=await planResponse.json().catch(()=>({}));if(!planResponse.ok)throw new Error(planData.error||'O orquestrador não conseguiu planejar a geração.');
   const response=await fetch('/api/video-orchestrator/jobs',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});
   const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Falha ao enviar job ao orquestrador.');
   const chosen=planData.plan?.selected;const effectiveProvider=chosen?.providerId||requested;const effectiveModel=chosen?.model||modelMap[effectiveProvider as keyof typeof modelMap]||'modelo selecionado';
   await db.videos.update(videoId,{provider:effectiveProvider,status:'generating',structuredPrompt:prompt});
   await recordProjectEvent({id:makeId(),projectId,type:'agent.video.submitted',title:'Geração de vídeo enviada por agente',description:effectiveProvider+' / '+effectiveModel,entityId:videoId,entityType:'video',createdAt:now()});
   await syncProjectSnapshot(projectId);
   return {summary:'Job de vídeo enviado ao orquestrador. Provedor: '+effectiveProvider+'; modelo: '+effectiveModel+'. Acompanhe em Vídeos gerados.',data:{videoId,providerId:effectiveProvider,model:effectiveModel,job:data}};
  }catch(error){await db.videos.update(videoId,{status:'failed'});throw error;}
 }
 throw new Error('Ferramenta não registrada: '+toolId);
}
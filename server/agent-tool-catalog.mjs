import { randomUUID, createHash } from 'node:crypto';
import { getAgentToolSchemas } from '../src/lib/agent-function-calling.mjs';
import { getAgentToolPolicy } from './agent-policy.mjs';
const schema=getAgentToolSchemas();
const policyFor=id=>{const policy=getAgentToolPolicy(id);if(!policy)throw new Error('Agent policy missing for '+id);return policy;};
const definitions=[
['project.inspect','project_inspect','Inspect project collections, video jobs and native workflows.'],
['project.search','project_search','Search project records and narrative history.'],
['script.analyze','script_analyze','Analyze a script using Script Studio and persist the analysis.'],
['script.import_assets','script_import_assets','Import production assets from a saved script analysis.'],
['storyboard.create_scenes','storyboard_create_scenes','Create storyboard scenes in the project.'],
['library.create_assets','library_create_assets','Create production assets in the project library.'],
['video.submit','video_submit','Submit video generation to the MultiAI video orchestrator.'],
['workflow.submit','workflow_submit','Submit a saved native workflow through the unified orchestrator.'],
['timeline.inspect','timeline_inspect','Inspect saved timeline records and versions.'],
['timeline.edit','timeline_edit','Create a version and persist a timeline edit.'],
['timeline.restore_version','timeline_restore_version','Restore a timeline version while preserving a checkpoint.'],
['character.list','character_list','List characters and visual identity metadata in the project.'],
['character.create','character_create','Create a character with visual identity metadata in the project.'],
['media.list','media_list','List project media assets and generated videos.'],
['video.job_status','video_job_status','Inspect the status of video generation jobs in this project.'],
['video.cancel','video_cancel','Cancel a queued or running video job belonging to this project.'],
['workflow.list','workflow_list','List saved native workflows in the project.'],
['character.update','character_update','Update a character visual identity, wardrobe or continuity notes.'],
['scene.update','scene_update','Update a storyboard scene synopsis, camera preset, lighting or cast.'],
['vector_index.stats','vector_index_stats','Inspect vector index coverage and embedding model status.'],
['vector_index.reindex','vector_index_reindex','Rebuild semantic embeddings index for the project.'],
['video.extract_short','video_extract_short','Extract a vertical 9:16 Short via FFmpeg from a stored project video.'],
['consistency.check','consistency_check','Verify consistency across stored files, metadata, cross-references and vector index.']
].map(([id,name,description])=>{const policy=policyFor(id);return {id,name,description,permission:policy.permission,approvalRequired:policy.approval,mutating:policy.approval===true,operationClass:policy.approval===true?'mutating':'read-only',parameters:schema[id]};});
const clean=value=>typeof value==='string'?value.trim():value==null?'':String(value).trim();
const timestamp=()=>new Date().toISOString(),id=()=>randomUUID(),stableVideoId=key=>'agent-'+createHash('sha256').update(String(key)).digest('hex').slice(0,40);
const collection=(snapshot,name)=>Array.isArray(snapshot.collections?.[name])?snapshot.collections[name]:[];
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
export function createAgentToolCatalog({projectData,videoOrchestrator,nativeWorkflowService,runScriptStudio,vectorIndex=null,videoPostProduction=null,consistencyChecker=null}={}){
 if(!projectData||!videoOrchestrator||!nativeWorkflowService||typeof runScriptStudio!=='function')throw new TypeError('Agent catalog requires project data, video orchestrator, native workflows and Script Studio.');
 const tools=definitions.map(definition=>({...definition,idempotencySupport:['video.submit','workflow.submit'].includes(definition.id)?'video-orchestrator-keyed':'unverified',execute:async({input,projectId,idempotencyKey,actorId,signal,providerId,model})=>{
  if(!projectData.projectIds().includes(projectId))throw fail('Project not found or not accessible.',404);
  if(signal?.aborted)throw fail('Execution cancelled.',499);
  const snapshot=projectData.snapshot(projectId);
  if(definition.id==='project.inspect')return {projectId,collections:Object.fromEntries(Object.entries(snapshot.collections||{}).map(([key,value])=>[key,{count:Array.isArray(value)?value.length:0}])),events:(snapshot.events||[]).slice(-30),videoJobs:videoOrchestrator.list().filter(job=>job.projectId===projectId),workflows:nativeWorkflowService.list({projectId}).map(item=>({id:item.id,name:item.name,updatedAt:item.updatedAt}))};
  if(definition.id==='project.search'){const lexical=projectData.retrieve(projectId,input.query,{limit:30});return vectorIndex?await vectorIndex.search(projectId,input.query,lexical.results,20):lexical;}
  if(definition.id==='script.analyze'){
   if(!['openai','openai-compatible','gemini','claude'].includes(providerId))throw fail('Script Studio requires a supported cloud provider.');
   const result=await runScriptStudio({task:'analyze',projectId,providerId,model,script:input.script,genre:input.genre,format:input.format,targetDuration:input.targetDuration});
   const data=result.result||{},doc={id:id(),projectId,task:'analyze',title:clean(data.title)||'Script analysis',sourceText:input.script,result:data,providerId,model,createdAt:timestamp(),updatedAt:timestamp()};
   await projectData.sync({projectId,collections:{scripts:[doc]}});return {documentId:doc.id,title:doc.title,result:data};
  }
  if(definition.id==='script.import_assets'){
   const docs=collection(snapshot,'scripts'),doc=input.documentId?docs.find(item=>item.id===input.documentId):docs.filter(item=>item.task==='analyze').sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)))[0];
   if(!doc||doc.task!=='analyze'||!doc.result)throw fail('Saved script analysis not found in this project.',404);
   const result=doc.result,created={characters:[],environments:[],projectAssets:[],scenes:[]};
   const names=new Set(collection(snapshot,'characters').map(item=>clean(item.name).toLowerCase()));
   for(const item of Array.isArray(result.characters)?result.characters:[]){const name=clean(item.name);if(!name||names.has(name.toLowerCase()))continue;created.characters.push({id:id(),projectId,name,description:clean(item.description),appearance:clean(item.description),sourceDocumentId:doc.id,createdAt:timestamp(),updatedAt:timestamp()});names.add(name.toLowerCase());}
   const seen=new Set(collection(snapshot,'projectAssets').map(item=>clean(item.category)+'|'+clean(item.name).toLowerCase()));
   for(const [key,category] of [['locations','location'],['props','prop'],['wardrobe','wardrobe'],['vehicles','vehicle'],['creatures','creature'],['visualEffects','visualEffect'],['soundEffects','soundEffect'],['music','music'],['specialRequirements','specialRequirement']])for(const item of Array.isArray(result[key])?result[key]:[]){const name=clean(item.name),unique=category+'|'+name.toLowerCase();if(!name||seen.has(unique))continue;const record={id:id(),projectId,name,category,description:clean(item.description),sourceDocumentId:doc.id,createdAt:timestamp(),updatedAt:timestamp()};if(category==='location')created.environments.push(record);else created.projectAssets.push(record);seen.add(unique);}
   for(const item of Array.isArray(result.scenes)?result.scenes:[]){const title=clean(item.heading||item.title||item.scene);if(title)created.scenes.push({id:id(),projectId,title,synopsis:clean(item.summary||item.action),status:'draft',sourceDocumentId:doc.id,createdAt:timestamp(),updatedAt:timestamp()});}
   await projectData.sync({projectId,collections:created});return {documentId:doc.id,created:Object.fromEntries(Object.entries(created).map(([key,value])=>[key,value.length])),createdIds:Object.values(created).flat().map(item=>item.id)};
  }
  if(definition.id==='storyboard.create_scenes'){
   const byName=new Map(collection(snapshot,'characters').map(item=>[clean(item.name).toLowerCase(),item.id]));
   const scenes=input.scenes.map((item,index)=>({id:id(),projectId,title:clean(item.title)||'Scene '+(index+1),synopsis:clean(item.synopsis),status:'draft',characterIds:(item.characterNames||[]).map(name=>byName.get(clean(name).toLowerCase())).filter(Boolean),sceneNumber:index+1,locationDescription:clean(item.location),productionNotes:clean(item.productionNotes),dialogue:item.dialogue||[],createdAt:timestamp(),updatedAt:timestamp()}));
   await projectData.sync({projectId,collections:{scenes}});return {created:scenes.length,scenes:scenes.map(item=>({id:item.id,title:item.title,sceneNumber:item.sceneNumber})),createdIds:scenes.map(item=>item.id)};
  }
  if(definition.id==='library.create_assets'){
   const seen=new Set(collection(snapshot,'projectAssets').map(item=>clean(item.category)+'|'+clean(item.name).toLowerCase())),assets=[];
   for(const item of input.assets){const name=clean(item.name),key=clean(item.category)+'|'+name.toLowerCase();if(!name||seen.has(key))continue;assets.push({id:id(),projectId,name,category:item.category,description:clean(item.description),sourceKey:'agent:'+key,createdAt:timestamp(),updatedAt:timestamp()});seen.add(key);}
   await projectData.sync({projectId,collections:{projectAssets:assets}});return {created:assets.length,assets:assets.map(item=>({id:item.id,name:item.name,category:item.category})),createdIds:assets.map(item=>item.id)};
  }
  if(definition.id==='timeline.inspect')return {sequences:collection(snapshot,'productionSequences'),versions:collection(snapshot,'timelineVersions').sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))).slice(0,100)};
  if(definition.id==='timeline.edit'){
   const current=collection(snapshot,'productionSequences').find(item=>item.id===input.sequenceId);if(!current)throw fail('Timeline sequence not found in this project.',404);
   const sceneIds=new Set(collection(snapshot,'scenes').map(item=>item.id)),videoIds=new Set(collection(snapshot,'videos').map(item=>item.id)),assetIds=new Set(collection(snapshot,'assets').map(item=>item.id));
   for(const clip of input.clips){if(!sceneIds.has(clip.sceneId))throw fail('Timeline clip references a scene outside this project.');if(clip.videoId&&!videoIds.has(clip.videoId))throw fail('Timeline clip references a video outside this project.');}
   for(const track of input.audioTracks||[])if(!assetIds.has(track.assetId))throw fail('Timeline audio track references an asset outside this project.');
   for(const edit of input.visualEdits||[]){if(!videoIds.has(edit.videoId))throw fail('Timeline visual edit references a video outside this project.');if(edit.assetId&&!assetIds.has(edit.assetId))throw fail('Timeline visual edit references an asset outside this project.');}
   const versions=collection(snapshot,'timelineVersions').filter(item=>item.sequenceId===current.id);
   const checkpoint={id:id(),projectId,sequenceId:current.id,version:versions.reduce((max,item)=>Math.max(max,Number(item.version)||0),0)+1,title:current.title,clips:current.clips||[],audioTracks:current.audioTracks||[],visualEdits:current.visualEdits||[],reason:'Before agent edit: '+clean(input.changeReason),source:'agent',createdAt:timestamp()};
   const updated={...current,title:clean(input.sequenceTitle)||current.title,clips:input.clips,audioTracks:input.audioTracks||current.audioTracks||[],visualEdits:input.visualEdits||current.visualEdits||[],updatedAt:timestamp()};
   await projectData.sync({projectId,collections:{timelineVersions:[checkpoint],productionSequences:[updated]}});return {sequenceId:current.id,version:checkpoint.version,clipCount:updated.clips.length,checkpointId:checkpoint.id};
  }
  if(definition.id==='timeline.restore_version'){
   const target=collection(snapshot,'timelineVersions').find(item=>item.id===input.versionId);if(!target)throw fail('Timeline version not found in this project.',404);
   const current=collection(snapshot,'productionSequences').find(item=>item.id===target.sequenceId);if(!current)throw fail('Timeline sequence not found in this project.',404);
   const versions=collection(snapshot,'timelineVersions').filter(item=>item.sequenceId===current.id);
   const checkpoint={id:id(),projectId,sequenceId:current.id,version:versions.reduce((max,item)=>Math.max(max,Number(item.version)||0),0)+1,title:current.title,clips:current.clips||[],audioTracks:current.audioTracks||[],visualEdits:current.visualEdits||[],reason:'Before restoring version '+target.version,source:'restore',createdAt:timestamp()};
   const updated={...current,title:target.title||current.title,clips:target.clips||[],audioTracks:target.audioTracks||[],visualEdits:target.visualEdits||[],updatedAt:timestamp()};
   await projectData.sync({projectId,collections:{timelineVersions:[checkpoint],productionSequences:[updated]}});return {sequenceId:current.id,restoredVersion:target.version,checkpointVersion:checkpoint.version,checkpointId:checkpoint.id};
  }
  if(definition.id==='video.submit'){
   if(input.sceneId&&!collection(snapshot,'scenes').some(item=>item.id===input.sceneId))throw fail('Scene not found in this project.',404);
   const videoId=stableVideoId(idempotencyKey),result=await videoOrchestrator.enqueue({projectId,videoId,sceneId:input.sceneId||undefined,providerId:input.providerId||'kling',strategy:input.strategy||'manual',prompt:input.prompt,negativePrompt:input.negativePrompt,durationSeconds:input.durationSeconds||5,resolution:input.resolution||'720p',quality:input.quality||'standard',width:input.width,height:input.height,frames:input.frames,seed:input.seed,variantsCount:1},{clientId:'agent:'+actorId,idempotencyKey});
   return {videoId,...result};
  }
  if(definition.id==='workflow.submit'){
   if(input.sceneId&&!collection(snapshot,'scenes').some(item=>item.id===input.sceneId))throw fail('Scene not found in this project.',404);
   if(!input.workflowId)throw fail('workflowId is required.');const workflow=nativeWorkflowService.get(input.workflowId);
   if(!workflow||workflow.projectId!==projectId)throw fail('Workflow not found in this project.',404);
   const videoId=stableVideoId(idempotencyKey),result=await videoOrchestrator.enqueue({projectId,videoId,sceneId:input.sceneId||undefined,workflowId:input.workflowId,providerId:'local',localRuntime:'workflow',strategy:'manual',prompt:input.prompt,variantsCount:1},{clientId:'agent:'+actorId,idempotencyKey});
   return {videoId,...result};
  }
  if(definition.id==='character.list'){
   const characters=collection(snapshot,'characters').map(c=>({id:c.id,name:c.name,description:c.description||'',appearance:c.appearance||c.visualIdentity||'',wardrobe:c.wardrobe||'',personality:c.personality||'',visualVersion:c.visualVersion||1}));
   return {count:characters.length,characters};
  }
  if(definition.id==='character.create'){
   const name=clean(input.name);if(!name)throw fail('Character name is required.');
   const existing=collection(snapshot,'characters').find(c=>clean(c.name).toLowerCase()===name.toLowerCase());
   if(existing)return {created:false,existing:true,character:{id:existing.id,name:existing.name}};
   const record={id:id(),projectId,name,description:clean(input.description),visualIdentity:clean(input.appearance||input.description),appearance:clean(input.appearance),wardrobe:clean(input.wardrobe),personality:clean(input.personality),continuityNotes:clean(input.continuityNotes),visualVersion:1,createdAt:timestamp(),updatedAt:timestamp()};
   await projectData.sync({projectId,collections:{characters:[record]}});
   return {created:true,character:{id:record.id,name:record.name,visualVersion:1}};
  }
  if(definition.id==='media.list'){
   const kind=clean(input.kind)||'all';
   const rawAssets=collection(snapshot,'generatedAssets').concat(collection(snapshot,'assets'));
   const seen=new Set();
   const items=rawAssets.filter(item=>{if(!item?.id||seen.has(item.id))return false;seen.add(item.id);const mime=String(item.mimeType||'').toLowerCase();if(kind==='video')return mime.startsWith('video/');if(kind==='audio')return mime.startsWith('audio/');if(kind==='image')return mime.startsWith('image/');return true;}).map(item=>({id:item.id,filename:item.filename||item.name||item.id,mimeType:item.mimeType||'',size:item.size||0,providerId:item.providerId||null,sourceUrl:item.sourceUrl||'',googleDriveFileId:item.googleDriveFileId||null}));
   return {count:items.length,assets:items.slice(0,100)};
  }
  if(definition.id==='video.job_status'){
   const jobs=videoOrchestrator.list().filter(job=>job.projectId===projectId);
   if(input.jobId){
    const job=jobs.find(item=>item.id===input.jobId||item.videoId===input.jobId);
    if(!job)throw fail('Video job not found in this project.',404);
    return {job};
   }
   return {count:jobs.length,jobs:jobs.slice(0,50)};
  }
  if(definition.id==='video.cancel'){
   const job=videoOrchestrator.list().find(item=>item.projectId===projectId&&(item.id===input.jobId||item.videoId===input.jobId));
   if(!job)throw fail('Video job not found in this project.',404);
   if(typeof videoOrchestrator.cancel!=='function')throw fail('Video orchestrator cancellation is unavailable.',501);
   const cancelled=await videoOrchestrator.cancel(job.id);
   return {jobId:job.id,status:cancelled.status,cancelled:cancelled.status==='cancelled'};
  }
  if(definition.id==='workflow.list'){
   const items=nativeWorkflowService.list({projectId}).map(item=>({id:item.id,name:item.name,format:item.format,revision:item.revision,updatedAt:item.updatedAt}));
   return {count:items.length,workflows:items};
  }
  if(definition.id==='character.update'){
   const existing=collection(snapshot,'characters').find(c=>c.id===input.characterId);
   if(!existing)throw fail('Character not found in this project.',404);
   const updated={
    ...existing,
    ...(input.appearance!==undefined?{appearance:clean(input.appearance),visualIdentity:clean(input.appearance)}:{}),
    ...(input.bodyDescription!==undefined?{bodyDescription:clean(input.bodyDescription)}:{}),
    ...(input.wardrobe!==undefined?{wardrobe:clean(input.wardrobe)}:{}),
    ...(input.personality!==undefined?{personality:clean(input.personality)}:{}),
    ...(input.continuityNotes!==undefined?{continuityNotes:clean(input.continuityNotes)}:{}),
    visualVersion:Number(existing.visualVersion||1)+1,
    updatedAt:timestamp()
   };
   await projectData.sync({projectId,collections:{characters:[updated]}});
   return {updated:true,character:{id:updated.id,name:updated.name,visualVersion:updated.visualVersion}};
  }
  if(definition.id==='scene.update'){
   const existing=collection(snapshot,'scenes').find(s=>s.id===input.sceneId);
   if(!existing)throw fail('Scene not found in this project.',404);
   const knownChars=new Set(collection(snapshot,'characters').map(c=>c.id));
   if(Array.isArray(input.characterIds)&&input.characterIds.some(cid=>!knownChars.has(cid)))throw fail('Scene references a character outside this project.');
   const updated={
    ...existing,
    ...(input.title!==undefined?{title:clean(input.title)}:{}),
    ...(input.synopsis!==undefined?{synopsis:clean(input.synopsis)}:{}),
    ...(input.locationDescription!==undefined?{locationDescription:clean(input.locationDescription)}:{}),
    ...(input.wardrobeNotes!==undefined?{wardrobeNotes:clean(input.wardrobeNotes)}:{}),
    ...(input.lightingNotes!==undefined?{lightingNotes:clean(input.lightingNotes)}:{}),
    ...(input.cameraPreset!==undefined?{cameraPreset:clean(input.cameraPreset)}:{}),
    ...(Array.isArray(input.characterIds)?{characterIds:input.characterIds}:{}),
    updatedAt:timestamp()
   };
   await projectData.sync({projectId,collections:{scenes:[updated]}});
   return {updated:true,scene:{id:updated.id,title:updated.title}};
  }
  if(definition.id==='vector_index.stats'){
   if(!vectorIndex)return {available:false,reason:'Vector index is not configured.'};
   return {available:true,stats:vectorIndex.stats(projectId)};
  }
  if(definition.id==='vector_index.reindex'){
   if(!vectorIndex)throw fail('Vector index is not configured.',409);
   const result=vectorIndex.rebuildProject?await vectorIndex.rebuildProject(projectId,snapshot):await vectorIndex.indexProject(projectId,snapshot);
   return {...result,stats:vectorIndex.stats(projectId)};
  }
  if(definition.id==='video.extract_short'){
   if(!videoPostProduction?.extractShort)throw fail('FFmpeg Shorts extractor is unavailable.',501);
   const result=await videoPostProduction.extractShort({projectId,...input});
   return {short:result};
  }
  if(definition.id==='consistency.check'){
   if(!consistencyChecker?.check)throw fail('Consistency checker is unavailable.',501);
   return await consistencyChecker.check(projectId);
  }
  throw fail('Tool implementation unavailable.',501);
 }}));
 const READ_ONLY_TOOLS=new Set(['project.inspect','project.search','timeline.inspect','character.list','media.list','video.job_status','workflow.list','vector_index.stats','consistency.check']);
 const inspectUncertain=({execution,call})=>{
  if(READ_ONLY_TOOLS.has(call.toolId))return {status:'safe_retry',retryable:true,message:'Ferramenta somente leitura sem efeitos colaterais; pode ser reconciliada e repetida com segurança.'};
  if(!['video.submit','workflow.submit'].includes(call.toolId))return {status:'manual_review_required',message:'Esta operação não possui identificador externo reconciliável automaticamente.'};
  const videoId=stableVideoId(execution.id+':'+call.callId);
  const job=videoOrchestrator.list().find(item=>item.videoId===videoId&&item.projectId===execution.projectId);
  if(!job)return {status:'not_found',videoId,message:'Nenhum job correspondente foi encontrado; ausência não prova que o provedor não recebeu a solicitação.'};
  if(job.status==='succeeded')return {status:'completed',videoId,job,result:{videoId,orchestratorJobId:job.id,status:job.status,providerId:job.providerId||'local',model:job.model||null,resultAssetId:job.resultAssetId||null,resultUrl:job.resultUrl||null}};
  if(['queued','submitted','running'].includes(job.status))return {status:'accepted',videoId,job,result:{videoId,orchestratorJobId:job.id,status:job.status,providerId:job.providerId||null,model:job.model||null}};
  if(['failed','cancelled'].includes(job.status))return {status:job.status,videoId,job,message:job.error||job.providerError||'O job terminou sem sucesso.'};
  return {status:'uncertain',videoId,job,message:'O estado do job ainda não permite uma conclusão segura.'};
 };
 for(const tool of tools)if(['video.submit','workflow.submit'].includes(tool.id))tool.inspectCall=inspectUncertain;
 return {list:()=>definitions.map(item=>({...item})),tools,inspectUncertain};
}

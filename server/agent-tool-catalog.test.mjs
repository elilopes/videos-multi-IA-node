import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgentToolCatalog } from './agent-tool-catalog.mjs';

test('catalog exposes only server-implemented tools with explicit permissions and approvals',()=>{
 const projectData={projectIds:()=>['p1'],snapshot:()=>({collections:{scenes:[{}]},events:[]}),retrieve:()=>({results:[],total:0})};
 const videoOrchestrator={list:()=>[],enqueue:async()=>({jobs:[{id:'job'}]})};
 const nativeWorkflowService={list:()=>[],get:()=>null};
 const catalog=createAgentToolCatalog({projectData,videoOrchestrator,nativeWorkflowService,runScriptStudio:async()=>({result:{}})});
 const items=catalog.list();
 assert.deepEqual(items.map(item=>item.id),['project.inspect','project.search','script.analyze','script.import_assets','storyboard.create_scenes','library.create_assets','video.submit','workflow.submit','timeline.inspect','timeline.edit','timeline.restore_version','character.list','character.create','media.list','video.job_status','video.cancel','workflow.list','character.update','scene.update','vector_index.stats','vector_index.reindex','video.extract_short','consistency.check']);
 assert.equal(items.find(item=>item.id==='project.inspect').approvalRequired,false);
 assert.equal(items.find(item=>item.id==='video.submit').approvalRequired,true);
 assert.equal(items.find(item=>item.id==='video.submit').permission,'video:generate');
});

test('project search is scoped to the project supplied by the server execution context',async()=>{
 let searched;
 const projectData={projectIds:()=>['p1'],snapshot:()=>({collections:{},events:[]}),retrieve:(projectId,query,options)=>{searched={projectId,query,options};return {results:[]};}};
 const catalog=createAgentToolCatalog({projectData,videoOrchestrator:{list:()=>[],enqueue:async()=>({})},nativeWorkflowService:{list:()=>[],get:()=>null},runScriptStudio:async()=>({result:{}})});
 const result=await catalog.tools.find(item=>item.id==='project.search').execute({projectId:'p1',actorId:'admin',input:{query:'character'},idempotencyKey:'x'});
 assert.deepEqual(searched,{projectId:'p1',query:'character',options:{limit:30}});
 assert.deepEqual(result,{results:[]});
});

test('catalog refuses unknown projects before any service operation',async()=>{
 let touched=false;
 const catalog=createAgentToolCatalog({projectData:{projectIds:()=>[],snapshot:()=>{touched=true;return {};},retrieve:()=>{touched=true;return {}; }},videoOrchestrator:{list:()=>[],enqueue:async()=>({})},nativeWorkflowService:{list:()=>[],get:()=>null},runScriptStudio:async()=>({result:{}})});
 await assert.rejects(catalog.tools[0].execute({projectId:'missing',input:{}}),/Project not found/);
 assert.equal(touched,false);
});

test('agents retrieve shared project memory through hybrid semantic search',async()=>{
 let searchArgs;
 const projectData={projectIds:()=>['p1'],snapshot:()=>({collections:{},events:[]}),retrieve:(projectId,query,options)=>({results:[{collection:'messages',record:{id:'m1',content:'Lia usa casaco azul.'},relevance:1}],total:1})};
 const vectorIndex={search:async(...args)=>{searchArgs=args;return {results:[{collection:'messages',record:{id:'m1',content:'Lia usa casaco azul.'},matchedContent:'Lia usa casaco azul.',relevance:0.95}],strategy:'hybrid-semantic-rerank',vectorAvailable:true};}};
 const catalog=createAgentToolCatalog({projectData,vectorIndex,videoOrchestrator:{list:()=>[],enqueue:async()=>({})},nativeWorkflowService:{list:()=>[],get:()=>null},runScriptStudio:async()=>({result:{}})});
 const result=await catalog.tools.find(item=>item.id==='project.search').execute({projectId:'p1',actorId:'agent-a',input:{query:'continuidade visual da Lia'},idempotencyKey:'shared-memory'});
 assert.equal(searchArgs[0],'p1');
 assert.equal(searchArgs[1],'continuidade visual da Lia');
 assert.equal(searchArgs[2][0].record.id,'m1');
 assert.equal(result.strategy,'hybrid-semantic-rerank');
 assert.equal(result.results[0].matchedContent,'Lia usa casaco azul.');
});

test('library.create_assets deduplicates against existing projectAssets records',async()=>{
 let synced=null;
 const projectData={projectIds:()=>['p1'],snapshot:()=>({collections:{projectAssets:[{id:'pa1',category:'prop',name:'Chave Antiga'}]},events:[]}),sync:async payload=>{synced=payload;return {accepted:1};},retrieve:()=>({results:[]})};
 const catalog=createAgentToolCatalog({projectData,videoOrchestrator:{list:()=>[],enqueue:async()=>({})},nativeWorkflowService:{list:()=>[],get:()=>null},runScriptStudio:async()=>({result:{}})});
 const result=await catalog.tools.find(item=>item.id==='library.create_assets').execute({projectId:'p1',actorId:'admin',input:{assets:[{name:'Chave Antiga',category:'prop',description:'dup'},{name:'Lanterna',category:'prop',description:'new'}]},idempotencyKey:'k1'});
 assert.equal(result.created,1);
 assert.equal(synced.collections.projectAssets.length,1);
 assert.equal(synced.collections.projectAssets[0].name,'Lanterna');
});

test('expanded studio tools list/create characters, filter media, inspect/cancel jobs and list workflows scoped by project',async()=>{
 let synced=null;let cancelledId=null;
 const projectData={
  projectIds:()=>['p1'],
  snapshot:()=>({collections:{
   characters:[{id:'c1',name:'Ana',appearance:'Cabelo escuro',wardrobe:'Jaqueta vermelha',visualVersion:2}],
   generatedAssets:[{id:'a1',filename:'clip.mp4',mimeType:'video/mp4',sourceUrl:'/api/storage/objects/a1'},{id:'a2',filename:'voice.mp3',mimeType:'audio/mpeg',sourceUrl:'/api/storage/objects/a2'}]
  },events:[]}),
  sync:async payload=>{synced=payload;return {accepted:1};},
  retrieve:()=>({results:[]})
 };
 const videoOrchestrator={
  list:()=>[{id:'job-1',videoId:'v1',projectId:'p1',status:'queued'},{id:'job-other',videoId:'v2',projectId:'p2',status:'queued'}],
  enqueue:async()=>({}),
  cancel:async id=>{cancelledId=id;return {id,status:'cancelled'};}
 };
 const nativeWorkflowService={list:({projectId})=>projectId==='p1'?[{id:'wf1',name:'Fluxo A',format:'visual',revision:3,updatedAt:'2026-01-01'}]:[],get:()=>null};
 const catalog=createAgentToolCatalog({projectData,videoOrchestrator,nativeWorkflowService,runScriptStudio:async()=>({result:{}})});
 const byId=id=>catalog.tools.find(item=>item.id===id);

 const chars=await byId('character.list').execute({projectId:'p1',input:{}});
 assert.equal(chars.count,1);assert.equal(chars.characters[0].name,'Ana');

 const dup=await byId('character.create').execute({projectId:'p1',input:{name:'ana'}});
 assert.equal(dup.created,false);assert.equal(dup.existing,true);

 const created=await byId('character.create').execute({projectId:'p1',input:{name:'Lucas',appearance:'Olhos castanhos',wardrobe:'Camisa azul'}});
 assert.equal(created.created,true);assert.equal(synced.collections.characters[0].name,'Lucas');

 const videos=await byId('media.list').execute({projectId:'p1',input:{kind:'video'}});
 assert.equal(videos.count,1);assert.equal(videos.assets[0].id,'a1');

 const jobs=await byId('video.job_status').execute({projectId:'p1',input:{}});
 assert.equal(jobs.count,1);assert.equal(jobs.jobs[0].id,'job-1');

 await assert.rejects(()=>byId('video.cancel').execute({projectId:'p1',input:{jobId:'job-other'}}),/not found/i);
 const cancelled=await byId('video.cancel').execute({projectId:'p1',input:{jobId:'job-1'}});
 assert.equal(cancelledId,'job-1');assert.equal(cancelled.cancelled,true);

 const wfs=await byId('workflow.list').execute({projectId:'p1',input:{}});
 assert.equal(wfs.count,1);assert.equal(wfs.workflows[0].id,'wf1');
});

test('new agent tools update characters/scenes, inspect/reindex vectors, extract Shorts and run consistency checks',async()=>{
 let synced=null;let shortInput=null;let reindexed=false;
 const projectData={
  projectIds:()=>['p1'],
  snapshot:()=>({collections:{characters:[{id:'c1',name:'Ana',visualVersion:1}],scenes:[{id:'s1',title:'Cena 1',characterIds:['c1']}]},events:[]}),
  sync:async payload=>{synced=payload;return {accepted:1};},
  retrieve:()=>({results:[]})
 };
 const vectorIndex={
  stats:()=>({records:2,model:'local-embed'}),
  indexProject:async()=>{reindexed=true;return {indexed:2};}
 };
 const videoPostProduction={extractShort:async input=>{shortInput=input;return {id:'sh1',width:1080,height:1920};}};
 const consistencyChecker={check:async projectId=>({ok:true,projectId,issueCount:0})};
 const catalog=createAgentToolCatalog({projectData,vectorIndex,videoPostProduction,consistencyChecker,videoOrchestrator:{list:()=>[],enqueue:async()=>({})},nativeWorkflowService:{list:()=>[],get:()=>null},runScriptStudio:async()=>({result:{}})});
 const byId=id=>catalog.tools.find(item=>item.id===id);

 const updatedChar=await byId('character.update').execute({projectId:'p1',input:{characterId:'c1',wardrobe:'Casaco preto',continuityNotes:'Cicatriz no rosto'}});
 assert.equal(updatedChar.updated,true);assert.equal(updatedChar.character.visualVersion,2);assert.equal(synced.collections.characters[0].wardrobe,'Casaco preto');

 const updatedScene=await byId('scene.update').execute({projectId:'p1',input:{sceneId:'s1',cameraPreset:'orbit',lightingNotes:'Neon azul'}});
 assert.equal(updatedScene.updated,true);assert.equal(synced.collections.scenes[0].cameraPreset,'orbit');

 await assert.rejects(()=>byId('scene.update').execute({projectId:'p1',input:{sceneId:'s1',characterIds:['ghost']}}),/outside this project/);

 const stats=await byId('vector_index.stats').execute({projectId:'p1',input:{}});
 assert.equal(stats.available,true);assert.equal(stats.stats.records,2);

 const reindexRes=await byId('vector_index.reindex').execute({projectId:'p1',input:{}});
 assert.equal(reindexed,true);assert.equal(reindexRes.indexed,2);

 const shortRes=await byId('video.extract_short').execute({projectId:'p1',input:{objectId:'obj1',startSeconds:1,endSeconds:5,framing:'crop'}});
 assert.equal(shortInput.projectId,'p1');assert.equal(shortRes.short.width,1080);

 const checkRes=await byId('consistency.check').execute({projectId:'p1',input:{}});
 assert.equal(checkRes.ok,true);assert.equal(checkRes.issueCount,0);

 const readInspection=catalog.inspectUncertain({execution:{id:'ex-1',projectId:'p1'},call:{callId:'c-read',toolId:'project.search'}});
 assert.equal(readInspection.status,'safe_retry');
 assert.equal(readInspection.retryable,true);
 const mutatingInspection=catalog.inspectUncertain({execution:{id:'ex-1',projectId:'p1'},call:{callId:'c-mut',toolId:'timeline.edit'}});
 assert.equal(mutatingInspection.status,'manual_review_required');
});

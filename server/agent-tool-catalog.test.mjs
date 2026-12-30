import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgentToolCatalog } from './agent-tool-catalog.mjs';

test('catalog exposes only server-implemented tools with explicit permissions and approvals',()=>{
 const projectData={projectIds:()=>['p1'],snapshot:()=>({collections:{scenes:[{}]},events:[]}),retrieve:()=>({results:[],total:0})};
 const videoOrchestrator={list:()=>[],enqueue:async()=>({jobs:[{id:'job'}]})};
 const nativeWorkflowService={list:()=>[],get:()=>null};
 const catalog=createAgentToolCatalog({projectData,videoOrchestrator,nativeWorkflowService,runScriptStudio:async()=>({result:{}})});
 const items=catalog.list();
 assert.deepEqual(items.map(item=>item.id),['project.inspect','project.search','script.analyze','script.import_assets','storyboard.create_scenes','library.create_assets','video.submit','workflow.submit','timeline.inspect','timeline.edit','timeline.restore_version']);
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

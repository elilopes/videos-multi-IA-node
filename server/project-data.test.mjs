import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProjectDataService } from './project-data.mjs';

test('central project store persists encrypted snapshots, retrieves history and tracks status changes',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-project-data-'));
 const dataPath=path.join(dir,'project-data.json');
 const encryptData=value=>({cipher:value.split('').reverse().join('')});
 const decryptData=value=>value.cipher.split('').reverse().join('');
 try{
  const store=await createProjectDataService({dataPath,encryptData,decryptData});
  await store.sync({projectId:'project-1',collections:{messages:[{id:'m1',content:'A protagonista usa casaco vermelho',role:'user',createdAt:'2026-12-01T10:00:00.000Z'}],characters:[{id:'c1',name:'Lia',appearance:'cabelo preto',personality:'corajosa',createdAt:'2026-12-01T10:00:00.000Z'}],jobs:[{id:'j1',status:'queued',providerId:'kling',createdAt:'2026-12-01T10:00:00.000Z',updatedAt:'2026-12-01T10:00:00.000Z'}],scripts:[{id:'sc1',title:'Roteiro da floresta',sourceText:'A protagonista encontra um mapa',createdAt:'2026-12-01T10:00:00.000Z',updatedAt:'2026-12-01T10:00:00.000Z'}],projectAssets:[{id:'pa1',name:'Casa abandonada',category:'location',description:'Casa de madeira na floresta',createdAt:'2026-12-01T10:00:00.000Z',updatedAt:'2026-12-01T10:00:00.000Z'}]}});
  const first=store.retrieve('project-1','casaco vermelho',10);
  assert.ok(first.results.some(item=>item.collection==='messages'));
  await store.sync({projectId:'project-1',collections:{jobs:[{id:'j1',status:'succeeded',providerId:'kling',createdAt:'2026-12-01T10:00:00.000Z',updatedAt:'2026-12-01T11:00:00.000Z'}]}});
  const timeline=store.timeline('project-1',{limit:20});
  assert.ok(timeline.events.some(event=>event.type==='jobs.status.changed'));
  const snapshot=store.snapshot('project-1');
  assert.equal(snapshot.collections.characters[0].name,'Lia');
  assert.equal(snapshot.collections.scripts[0].sourceText,'A protagonista encontra um mapa');
  assert.equal(snapshot.collections.projectAssets[0].category,'location');
  assert.ok(store.retrieve('project-1','floresta',10).results.some(item=>item.collection==='scripts'));
  assert.ok(store.retrieve('project-1','madeira',10).results.some(item=>item.collection==='projectAssets'));
  const restored=await createProjectDataService({dataPath,encryptData,decryptData});
  assert.equal(restored.retrieve('project-1','corajosa',10).total>0,true);
  const restoredSnapshot=restored.snapshot('project-1');
  assert.equal(restoredSnapshot.collections.scripts[0].id,'sc1');
  assert.equal(restoredSnapshot.collections.projectAssets[0].name,'Casa abandonada');
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('project creation persists owner metadata and rollback removes an ungranted project',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-project-create-'));
 const dataPath=path.join(dir,'projects.json');
 try{
  const store=await createProjectDataService({dataPath});
  const created=await store.createProject({name:'Novo projeto',description:'Descrição',ownerClientId:'cli_test'});
  assert.match(created.projectId,/^[a-f0-9-]{36}$/);
  assert.equal(store.projectIds().includes(created.projectId),true);
  const snapshot=store.snapshot(created.projectId);
  assert.equal(snapshot.collections.projects[0].name,'Novo projeto');
  assert.equal(snapshot.collections.projects[0].ownerClientId,'cli_test');
  const restored=await createProjectDataService({dataPath});
  assert.equal(restored.snapshot(created.projectId).collections.projects[0].description,'Descrição');
  assert.equal(await restored.removeProject(created.projectId),true);
  assert.equal(restored.projectIds().includes(created.projectId),false);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('persists narrative approvals and reversible character versions without exposing pending suggestions to search',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-narrative-memory-'));
 const dataPath=path.join(dir,'project-data.json');
 try{
  const store=await createProjectDataService({dataPath});
  await store.sync({projectId:'project-memory',collections:{
   narrativeSuggestions:[{id:'suggestion-pending',characterId:'c1',status:'pending',summary:'Lia talvez mude de cidade',narrativeEvents:['Hipótese não aprovada'],createdAt:'2026-12-27T10:00:00.000Z',updatedAt:'2026-12-27T10:00:00.000Z'}],
   characterVersions:[{id:'version-2',characterId:'c1',version:2,changeType:'narrative',title:'Mudança aprovada: Lia',before:{evolution:'Mora em Belém'},after:{evolution:'Mudou para Recife'},evidenceMessageIds:['m1'],evidence:[{messageId:'m1',excerpt:'Vou me mudar para Recife.'}],createdAt:'2026-12-27T10:02:00.000Z'}]
  }});
  const snapshot=store.snapshot('project-memory');
  assert.equal(snapshot.collections.narrativeSuggestions[0].status,'pending');
  assert.equal(snapshot.collections.characterVersions[0].version,2);
  assert.equal(store.retrieve('project-memory','Hipótese não aprovada',20).results.some(x=>x.collection==='narrativeSuggestions'),false);
  assert.ok(store.retrieve('project-memory','Mudou para Recife',20).results.some(x=>x.collection==='characterVersions'));
  assert.equal(store.retrieve('project-memory','Mora em Belém',20).results.some(x=>x.collection==='characterVersions'),false);
  const restored=await createProjectDataService({dataPath});
  assert.equal(restored.snapshot('project-memory').collections.characterVersions[0].evidenceMessageIds[0],'m1');
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('deletes persistent memory records from the central project snapshot',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-project-memory-delete-'));
 const dataPath=path.join(dir,'project-data.json');
 try{
  const store=await createProjectDataService({dataPath});
  await store.sync({projectId:'project-delete',collections:{memories:[{id:'memory-1',title:'Regra persistente',content:'Não alterar a identidade da personagem.',createdAt:'2026-12-27T10:00:00.000Z',updatedAt:'2026-12-27T10:00:00.000Z'}]}});
  assert.equal(store.snapshot('project-delete').collections.memories.length,1);
  await store.sync({projectId:'project-delete',deletions:[{collection:'memories',id:'memory-1'}]});
  assert.equal(store.snapshot('project-delete').collections.memories.length,0);
  const restored=await createProjectDataService({dataPath});
  assert.equal(restored.snapshot('project-delete').collections.memories.length,0);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('automatically notifies the vector index for create, sync, event append, deletion and project removal',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-project-index-lifecycle-'));
 const calls=[];
 try{
  const store=await createProjectDataService({dataPath:path.join(dir,'project-data.json'),onChange:async change=>{calls.push(change);return {indexed:1};}});
  const created=await store.createProject({name:'Projeto indexado'});
  assert.equal(calls[0].projectId,created.projectId);
  assert.equal(calls[0].snapshot.collections.projects[0].name,'Projeto indexado');
  const sync=await store.sync({projectId:created.projectId,collections:{
   storyboards:[{id:'board-1',title:'Storyboard da perseguição',storyboardText:'A personagem atravessa a ponte.'}],
   documents:[{id:'doc-1',title:'Notas de produção',extractedText:'A filmagem acontece na estação ferroviária.'}],
   generationHistory:[{id:'gen-1',generationPrompt:'Plano geral da estação'}]
  }});
  assert.equal(sync.indexing.indexed,1);
  assert.ok(calls.at(-1).snapshot.collections.storyboards);
  assert.ok(calls.at(-1).snapshot.collections.documents);
  await store.appendEvent({projectId:created.projectId,event:{id:'event-1',type:'generation.completed',title:'Geração concluída',description:'Plano de câmera finalizado'}});
  assert.ok(calls.at(-1).snapshot.collections.projectEvents.some(event=>event.id==='event-1'));
  await store.sync({projectId:created.projectId,deletions:[{collection:'documents',id:'doc-1'}]});
  assert.equal(calls.at(-1).snapshot.collections.documents.length,0);
  await store.removeProject(created.projectId);
  assert.equal(calls.at(-1).deleted,true);
 }finally{await rm(dir,{recursive:true,force:true});}
});

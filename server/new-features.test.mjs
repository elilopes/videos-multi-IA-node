import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createVectorIndexService } from './vector-index.mjs';
import { createObjectStorageService } from './object-storage.mjs';
import { createCharacterMemoryService } from './character-memory.mjs';
import { createProjectDataService } from './project-data.mjs';
import { countContextTokens } from './context-tokens.mjs';

test('vector index incrementally embeds changed records and retrieves semantically',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-vector-'));
 try{
  let calls=0;const embed=async inputs=>{calls++;return inputs.map(text=>{const t=text.toLowerCase();return [t.includes('rick')||t.includes('aparência')||t.includes('protagonista')?1:0,t.includes('caveira')||t.includes('mascara')||t.includes('aparência')||t.includes('protagonista')?1:0,t.includes('mansion')?1:0];});};
  const index=await createVectorIndexService({indexPath:path.join(dir,'vectors.json'),embed});
  const snapshot={collections:{characters:[{id:'rick',name:'Rick Taylor',appearance:'Máscara branca de caveira'}],scenes:[{id:'hall',title:'Mansão',synopsis:'Corredor escuro'}]}};
  const first=await index.indexProject('project-a',snapshot);assert.equal(first.indexed,2);assert.equal(calls,1);
  const second=await index.indexProject('project-a',snapshot);assert.equal(second.indexed,0);assert.equal(second.unchanged,2);assert.equal(calls,1);
  const result=await index.search('project-a','aparência do protagonista',[],5);assert.equal(result.strategy,'hybrid-semantic-rerank');assert.equal(result.results[0].record.id,'rick');
  assert.equal(index.stats('project-a').documents,2);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('central object storage writes binary outside project JSON and enforces project scope',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-objects-'));
 try{
  const storage=createObjectStorageService({root:dir,maxBytes:1024});
  const object=await storage.put(Readable.from([Buffer.from('binary-media')]),{projectId:'project-a',objectId:'object_123',filename:'frame.png',mimeType:'image/png'});
  assert.equal(object.size,12);assert.equal(object.projectId,'project-a');
  const stored=await storage.get('project-a','object_123');assert.equal((await readFile(stored.path)).toString(),'binary-media');
  await assert.rejects(()=>storage.get('project-b','object_123'),/não encontrado/);
  await storage.remove('project-a','object_123');await assert.rejects(()=>storage.get('project-a','object_123'),/não encontrado/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('character memory returns reviewable AI suggestions without mutating the character',async()=>{
 let requested=false;const character={id:'rick',name:'Rick Taylor',appearance:'Máscara branca',continuityNotes:'Identidade preservada'};
 const projectData={snapshot:()=>({collections:{characters:[character]}}),retrieve:()=>({results:[{collection:'messages',record:{id:'m1',title:'Rick encontra a criatura',content:'Rick enfrenta o monstro.'}}]})};
 const service=createCharacterMemoryService({projectData,callProvider:async(provider,endpoint,method,body)=>{requested=true;assert.equal(provider,'openai');return {ok:true,body:{choices:[{message:{content:JSON.stringify({summary:'Enfrentou a criatura.',events:['Enfrentou a criatura'],permanentChanges:[],temporaryChanges:['Roupa suja'],unresolvedQuestions:[],confidence:0.8,evidenceIds:['m1']})}}]}};}});
 const suggestion=await service({projectId:'project-a',characterId:'rick'});
 assert.equal(requested,true);assert.equal(suggestion.events[0],'Enfrentou a criatura');assert.equal(character.continuityNotes,'Identidade preservada');
});

test('vector index caches repeated query embeddings and prunes deleted records',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-vector-cache-'));
 try{
  let calls=0;const embed=async inputs=>{calls++;return inputs.map(text=>[text.toLowerCase().includes('rick')?1:0,text.toLowerCase().includes('castle')?1:0]);};
  const index=await createVectorIndexService({indexPath:path.join(dir,'vectors.json'),embed});
  await index.indexProject('p1',{collections:{characters:[{id:'rick',name:'Rick'}],scenes:[{id:'castle',title:'Castle'}]}});
  const afterIndex=calls;
  await index.search('p1','Rick',[],5);const afterFirstSearch=calls;
  await index.search('p1','Rick',[],5);assert.equal(calls,afterFirstSearch);
  assert.equal(index.stats('p1').queryCacheEntries,1);
  assert.ok(afterFirstSearch>afterIndex);
  const pruned=await index.indexProject('p1',{collections:{characters:[{id:'rick',name:'Rick'}]}});
  assert.equal(pruned.removed,1);assert.equal(index.stats('p1').documents,1);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('corrupt vector index is quarantined and can be rebuilt from project snapshot',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-vector-recovery-'));
 try{
  const file=path.join(dir,'vectors.json');await (await import('node:fs/promises')).writeFile(file,'{broken json');
  const index=await createVectorIndexService({indexPath:file,embed:async inputs=>inputs.map(()=>[1,0])});
  assert.equal(index.stats('p1').recovery.corrupt,true);
  const result=await index.indexProject('p1',{collections:{scenes:[{id:'s1',title:'Cena'}]}});
  assert.equal(result.indexed,1);assert.equal(index.stats('p1').documents,1);assert.equal(index.stats('p1').recovery.recovered,true);
  const names=await (await import('node:fs/promises')).readdir(dir);assert.ok(names.some(name=>name.includes('.corrupt-')));
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('provider token counting uses Gemini and Claude multimodal count endpoints',async()=>{
 const calls=[];
 const callProvider=async(provider,endpoint,method,body)=>{calls.push({provider,endpoint,body});return provider==='gemini'?{ok:true,status:200,body:{totalTokens:123}}:{ok:true,status:200,body:{input_tokens:77}};};
 const gemini=await countContextTokens({providerId:'gemini',model:'gemini-2.0-flash',system:'system',messages:[{role:'user',content:'hello'}],images:[{mimeType:'image/png',data:'AAAA'}],callProvider});
 const claude=await countContextTokens({providerId:'claude',model:'claude-3-5-haiku-latest',system:'system',messages:[{role:'user',content:'hello'}],images:[{mimeType:'image/jpeg',data:'BBBB'}],callProvider});
 assert.equal(gemini.inputTokens,123);assert.equal(claude.inputTokens,77);
 assert.match(calls[0].endpoint,/countTokens$/);assert.match(calls[1].endpoint,/count_tokens$/);
 assert.equal(calls[0].body.contents[0].parts[1].inlineData.mimeType,'image/png');
 assert.equal(calls[1].body.messages[0].content[1].source.media_type,'image/jpeg');
});

test('project sync applies deletion tombstones to the authoritative snapshot',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-project-delete-'));
 try{
  const data=await createProjectDataService({dataPath:path.join(dir,'projects.json')});
  await data.sync({projectId:'p1',collections:{memories:[{id:'m1',title:'Keep me'},{id:'m2',title:'Remove me'}]}});
  await data.sync({projectId:'p1',collections:{},deletions:[{collection:'memories',id:'m2'}]});
  const records=data.snapshot('p1').collections.memories;
  assert.equal(records.length,1);assert.equal(records[0].id,'m1');
 }finally{await rm(dir,{recursive:true,force:true});}
});

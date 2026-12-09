import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createVectorIndexService } from './vector-index.mjs';
import { createObjectStorageService } from './object-storage.mjs';
import { createCharacterMemoryService } from './character-memory.mjs';

test('vector index incrementally embeds changed records and retrieves semantically',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-vector-'));
 try{
  let calls=0;const embed=async inputs=>{calls++;return inputs.map(text=>{const t=text.toLowerCase();return [t.includes('rick')||t.includes('aparência')||t.includes('protagonista')?1:0,t.includes('caveira')||t.includes('mascara')||t.includes('aparência')||t.includes('protagonista')?1:0,t.includes('mansion')?1:0];});};
  const index=await createVectorIndexService({indexPath:path.join(dir,'vectors.json'),embed});
  const snapshot={collections:{characters:[{id:'rick',name:'Rick Taylor',appearance:'Máscara branca de caveira'}],scenes:[{id:'hall',title:'Mansão',synopsis:'Corredor escuro'}]}};
  const first=await index.indexProject('project-a',snapshot);assert.equal(first.indexed,2);assert.equal(calls,1);
  const second=await index.indexProject('project-a',snapshot);assert.equal(second.indexed,0);assert.equal(second.unchanged,2);assert.equal(calls,1);
  const result=await index.search('project-a','aparência do protagonista',[],5);assert.equal(result.strategy,'hybrid-rrf');assert.equal(result.results[0].record.id,'rick');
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

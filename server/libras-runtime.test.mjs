import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createLibrasRuntime } from './libras-runtime.mjs';

const csv='pt-br,libras-gloss,is_government_source\n"Bom dia, tudo bem?","BOM DIA BEM",false\n"Eu gosto de aprender","EU APRENDER GOSTAR",false\n';

test('LIBRAS stays unavailable until a corpus or a fully authorized adapter is installed',()=>{
 const service=createLibrasRuntime({corpusPath:path.join(os.tmpdir(),'missing-libras-corpus.csv')});
 const state=service.status();
 assert.equal(state.enabled,false);
 assert.equal(state.corpus.installed,false);
 assert.equal(state.animation.available,false);
});

test('imports the CC BY-SA CSV and translates exact sentence matches to gloss',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-libras-'));
 const corpusPath=path.join(dir,'corpus.csv');
 try{
  const service=createLibrasRuntime({corpusPath});
  await service.importCorpus([Buffer.from(csv)]);
  const state=service.status();
  assert.equal(state.corpus.installed,true);
  assert.equal(state.corpus.entries,2);
  const result=await service.translate({projectId:'project1',text:'Bom dia, tudo bem?'});
  assert.equal(result.segments[0].gloss,'BOM DIA BEM');
  assert.equal(result.segments[0].match,'exact');
  assert.equal(result.animationReady,false);
  assert.equal(result.segments[0].animationClipId,null);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('normalizes case, accents and punctuation for exact corpus matching',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-libras-'));
 try{
  const service=createLibrasRuntime({corpusPath:path.join(dir,'corpus.csv')});
  await service.importCorpus([Buffer.from(csv)]);
  const result=await service.translate({projectId:'project1',text:'BOM DIA TUDO BEM'});
  assert.equal(result.segments[0].match,'exact');
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('does not fabricate a translation for a sentence absent from the corpus',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-libras-'));
 try{
  const service=createLibrasRuntime({corpusPath:path.join(dir,'corpus.csv')});
  await service.importCorpus([Buffer.from(csv)]);
  const result=await service.translate({projectId:'project1',text:'Uma frase completamente desconhecida.'});
  assert.equal(result.segments[0].match,'unmatched');
  assert.equal(result.segments[0].gloss,null);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('validates project and source text before corpus lookup',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-libras-'));
 try{
  const service=createLibrasRuntime({corpusPath:path.join(dir,'corpus.csv')});
  await service.importCorpus([Buffer.from(csv)]);
  await assert.rejects(()=>service.translate({projectId:'../bad',text:'Bom dia'}),/Projeto inválido/);
  await assert.rejects(()=>service.translate({projectId:'project1',text:''}),/Texto vazio/);
  await assert.rejects(()=>service.translate({projectId:'project1',text:'Hello world',language:'en'}),/somente texto de origem em português/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('rejects invalid corpus headers and malformed CSV',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-libras-'));
 try{
  const service=createLibrasRuntime({corpusPath:path.join(dir,'corpus.csv')});
  await assert.rejects(()=>service.importCorpus([Buffer.from('source,target\nhello,OLA')]),/CSV incompatível/);
  await assert.rejects(()=>service.importCorpus([Buffer.from('pt-br,libras-gloss\n"broken,OPEN')]),/aspas não foi fechado/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('authorized adapter output still requires valid animation clip IDs',async()=>{
 const adapter={id:'approved-test',license:{commercialUse:true,animationAssetsCleared:true},rigProfile:'multiai-upper-body-v1',translate:async()=>({segments:[{start:0,end:1,gloss:'BOM DIA'}]})};
 const service=createLibrasRuntime({adapter,corpusPath:path.join(os.tmpdir(),'missing-libras-corpus.csv')});
 await assert.rejects(()=>service.translate({projectId:'project1',text:'Bom dia'}),/Segmento LIBRAS inválido/);
});

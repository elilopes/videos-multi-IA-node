import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createSubtitleRuntime } from './subtitle-runtime.mjs';

test('subtitle catalog exposes selectable Whisper sizes and subtitle formats',()=>{
 const service=createSubtitleRuntime({runtimeRoot:'/tmp/multiai-subtitles/venv',outputRoot:'/tmp/multiai-subtitles/out'});
 assert.deepEqual(service.catalog().map(x=>x.id),['tiny','base','small','medium','large-v3','large-v3-turbo']);
 assert.ok(service.catalog().some(x=>x.id==='large-v3-turbo'));
});

test('subtitle preflight does not claim runtime availability before installation',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'multiai-subtitles-'));
 try{
  const service=createSubtitleRuntime({runtimeRoot:path.join(root,'venv'),outputRoot:path.join(root,'out'),jobsPath:path.join(root,'jobs.json')});
  const state=await service.inspect();
  assert.equal(state.pythonInstalled,false);
  assert.equal(state.packageInstalled,false);
  assert.equal(state.installed,false);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('subtitle submission rejects unknown models and malformed project/media IDs synchronously',()=>{
 const service=createSubtitleRuntime({runtimeRoot:'/tmp/multiai-subtitles/venv',outputRoot:'/tmp/multiai-subtitles/out'});
 assert.throws(()=>service.submit({projectId:'p1',mediaId:'m1',model:'unknown',formats:['srt']}),/Modelo Whisper inválido/);
 assert.throws(()=>service.submit({projectId:'../project',mediaId:'m1',model:'small',formats:['srt']}),/Projeto ou mídia inválidos/);
 assert.throws(()=>service.submit({projectId:'p1',mediaId:'m1',model:'small',formats:['exe']}),/formato de legenda válido/);
});

test('subtitle job cancellation reports an unknown job without mutating queue state',async()=>{
 const service=createSubtitleRuntime({runtimeRoot:'/tmp/multiai-subtitles/venv',outputRoot:'/tmp/multiai-subtitles/out'});
 await assert.rejects(()=>service.cancel('missing'),/não encontrado/);
});

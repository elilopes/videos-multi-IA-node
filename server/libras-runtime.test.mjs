import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibrasRuntime } from './libras-runtime.mjs';

test('LIBRAS remains disabled until commercial rights, animation assets and upper-body rig are verified',()=>{
 const service=createLibrasRuntime();
 const state=service.status();
 assert.equal(state.enabled,false);
 assert.equal(state.state,'awaiting-approved-provider');
 assert.equal(state.rigProfile,'multiai-upper-body-v1');
});

test('LIBRAS translation does not return fabricated signs when no approved provider exists',async()=>{
 const service=createLibrasRuntime();
 await assert.rejects(()=>service.translate({projectId:'project1',text:'Olá, tudo bem?'}),/ainda não está habilitada/);
});

test('LIBRAS translation validates the project and text before contacting a provider',async()=>{
 let called=false;
 const adapter={id:'test',license:{commercialUse:true,animationAssetsCleared:true},rigProfile:'multiai-upper-body-v1',translate:async()=>{called=true;return {segments:[]};}};
 const service=createLibrasRuntime({adapter});
 await assert.rejects(()=>service.translate({projectId:'../bad',text:'Olá'}),/Projeto inválido/);
 await assert.rejects(()=>service.translate({projectId:'project1',text:''}),/Texto vazio/);
 assert.equal(called,false);
});

test('LIBRAS adapter output requires timed glosses and animation clip references',async()=>{
 const adapter={id:'test',license:{commercialUse:true,animationAssetsCleared:true},rigProfile:'multiai-upper-body-v1',translate:async()=>({segments:[{start:0,end:1,gloss:'OLÁ'}]})};
 const service=createLibrasRuntime({adapter});
 await assert.rejects(()=>service.translate({projectId:'project1',text:'Olá'}),/Segmento LIBRAS inválido/);
});

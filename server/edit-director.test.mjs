import test from 'node:test';
import assert from 'node:assert/strict';
import {validateEditPlan,createEditDirectorService} from './edit-director.mjs';
const sequence={title:'Main',clips:[{id:'c1',duration:8}]};
test('validates bounded clip operations and titles',()=>{
 const plan=validateEditPlan({summary:'ok',operations:[{type:'set_color',clipId:'c1',brightness:120,contrast:110,saturation:90},{type:'add_title',text:'Intro',startAt:0,duration:4}]},sequence);
 assert.equal(plan.operations[0].brightness,100);assert.equal(plan.operations[1].text,'Intro');
});
test('rejects unknown clip ids and unsupported operation types',()=>{
 assert.throws(()=>validateEditPlan({operations:[{type:'set_transition',clipId:'missing',transition:'fade'}]},sequence),/inexistente/);
 assert.throws(()=>validateEditPlan({operations:[{type:'run_shell',command:'rm -rf'}]},sequence),/não suportada/);
});
test('rejects oversized plans',()=>assert.throws(()=>validateEditPlan({operations:Array.from({length:31},()=>({type:'add_title',text:'x'}))},sequence),/1 a 30/));
test('calls selected provider and returns validated plan',async()=>{
 let call;
 const service=createEditDirectorService({callProvider:async(...args)=>{call=args;return {ok:true,status:200,body:{choices:[{message:{content:JSON.stringify({summary:'corte',operations:[{type:'set_clip_duration',clipId:'c1',duration:5}]})}}]}};}});
 const result=await service.plan({providerId:'openai',model:'gpt-test',prompt:'Encurte o clipe',sequence});
 assert.equal(call[0],'openai');assert.equal(result.operations[0].duration,5);
});

test('routes creative editing agent plans through the native local GGUF runtime',async()=>{
 let localCalls=0,remoteCalls=0;
 const service=createEditDirectorService({
  callProvider:async()=>{remoteCalls++;throw new Error('remote provider must not be called');},
  callLocal:{chat:async input=>{localCalls++;assert.equal(input.model,'local-editor');return {choices:[{message:{content:JSON.stringify({summary:'Plano local',operations:[{type:'set_clip_duration',clipId:'c1',duration:6}]})}}]};}}
 });
 const result=await service.plan({providerId:'local-gguf',model:'local-editor',prompt:'Ajuste a duração',sequence});
 assert.equal(localCalls,1);assert.equal(remoteCalls,0);assert.equal(result.operations[0].duration,6);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createNarrativeDetectionService } from './narrative-detection.mjs';
const projectData={snapshot:()=>({collections:{characters:[{id:'char_1',name:'Mara',appearance:'Cabelo castanho'}]}})};
const source=[{id:'msg_user',role:'user',content:'Mara decide proteger o irmão.'},{id:'msg_assistant',role:'assistant',content:'A decisão muda a trajetória dela.'}];
const valid={suggestions:[{characterId:'char_1',summary:'Nova decisão.',narrativeEvents:['Protege o irmão.'],temporaryVisualChanges:['Jaqueta molhada nesta cena.'],permanentIdentityChanges:['Cabelo curto permanentemente.'],proposedIdentity:{appearance:'Cabelo curto',unknown:'ignorar'},confidence:.9,evidenceMessageIds:['msg_user','fabricated'],evidence:[{messageId:'msg_user',excerpt:'Trecho inventado.'}]}]};
test('OpenAI-compatible adapter normalizes JSON and validates evidence and identity fields',async()=>{
 let called;const detect=createNarrativeDetectionService({projectData,callProvider:async(id,endpoint,method,body)=>{called={id,endpoint,method,body};return {ok:true,status:200,body:{choices:[{message:{content:JSON.stringify(valid)}}]}};}});
 const result=await detect({projectId:'project_1',providerId:'openai-compatible',model:'qwen2.5:7b',messages:source});
 assert.equal(called.id,'openai-compatible');assert.equal(called.endpoint,'/v1/chat/completions');assert.equal(result.providerUsed.providerId,'openai-compatible');assert.equal(result.suggestions.length,1);assert.deepEqual(result.suggestions[0].evidenceMessageIds,['msg_user']);assert.equal(result.suggestions[0].evidence[0].excerpt,source[0].content);assert.deepEqual(result.suggestions[0].proposedIdentity,{appearance:'Cabelo curto'});
});
test('detector falls back to the next configured model after provider failure',async()=>{
 const calls=[];const detect=createNarrativeDetectionService({projectData,callProvider:async(id)=>{calls.push(id);if(id==='claude')return {ok:false,status:429,body:{}};return {ok:true,status:200,body:{choices:[{message:{content:JSON.stringify({suggestions:[]})}}]}};}});
 const result=await detect({projectId:'project_1',providerId:'claude',model:'claude-model',fallbacks:[{providerId:'openai-compatible',model:'llama3.1'}],messages:source});assert.deepEqual(calls,['claude','openai-compatible']);assert.equal(result.providerUsed.providerId,'openai-compatible');assert.equal(result.attempts[0].status,'failed');
});
test('detector ignores suggestions without source message evidence',async()=>{
 const detect=createNarrativeDetectionService({projectData,callProvider:async()=>({ok:true,status:200,body:{choices:[{message:{content:JSON.stringify({suggestions:[{characterId:'char_1',narrativeEvents:['inventado'],evidenceMessageIds:['missing']}]})}}]}})});
 const result=await detect({projectId:'project_1',messages:source});assert.equal(result.suggestions.length,0);
});

test('OpenAI-compatible provider retries without response_format when JSON mode is unsupported',async()=>{
 const bodies=[];const detect=createNarrativeDetectionService({projectData,callProvider:async(_id,_endpoint,_method,body)=>{bodies.push(body);if(bodies.length===1)return {ok:false,status:400,body:{error:'response_format unsupported'}};return {ok:true,status:200,body:{choices:[{message:{content:JSON.stringify({suggestions:[]})}}]}};}});
 const result=await detect({projectId:'project_1',providerId:'openai-compatible',model:'local-model',messages:source});
 assert.equal(bodies.length,2);assert.equal('response_format' in bodies[0],true);assert.equal('response_format' in bodies[1],false);assert.equal(result.suggestions.length,0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgentProviderAdapter } from './agent-provider-adapters.mjs';

test('OpenAI adapter sends tool definitions and returns the provider body',async()=>{
  let request;
  const adapter=createAgentProviderAdapter({providerCall:async(...args)=>{request=args;return {ok:true,status:200,body:{choices:[{message:{role:'assistant',content:null,tool_calls:[]}}]}};}});
  const tools=[{type:'function',function:{name:'project_inspect',parameters:{type:'object'}}}];
  const result=await adapter.request({providerId:'openai',model:'gpt-test',messages:[{role:'user',content:'inspect'}],tools});
  assert.equal(request[0],'openai');
  assert.equal(request[1],'/v1/chat/completions');
  assert.deepEqual(request[3].tools,tools);
  assert.equal(result.choices[0].message.role,'assistant');
});

test('Gemini adapter maps function responses into functionResponse parts',async()=>{
  let request;
  const adapter=createAgentProviderAdapter({providerCall:async(...args)=>{request=args;return {ok:true,status:200,body:{candidates:[{content:{role:'model',parts:[{text:'done'}]}}]}};}});
  await adapter.request({providerId:'gemini',model:'gemini-test',messages:[
    {role:'user',content:'run'},
    {role:'assistant',content:[{functionCall:{name:'project_inspect',args:{}}}]},
    {functionResponse:{name:'project_inspect',response:{result:'ok'}}}
  ],tools:[{functionDeclarations:[{name:'project_inspect',parameters:{type:'OBJECT'}}]}]});
  assert.equal(request[0],'gemini');
  assert.deepEqual(request[3].contents[2].parts[0].functionResponse,{name:'project_inspect',response:{result:'ok'}});
});

test('Claude adapter groups tool_result blocks into a user message',async()=>{
  let request;
  const adapter=createAgentProviderAdapter({providerCall:async(...args)=>{request=args;return {ok:true,status:200,body:{content:[{type:'text',text:'done'}]}};}});
  await adapter.request({providerId:'claude',model:'claude-test',messages:[
    {role:'user',content:'run'},
    {role:'assistant',content:[{type:'tool_use',id:'call-1',name:'project_inspect',input:{}}]},
    {type:'tool_result',tool_use_id:'call-1',content:'ok'}
  ],tools:[{name:'project_inspect',input_schema:{type:'object'}}]});
  assert.equal(request[0],'claude');
  assert.equal(request[3].messages[2].role,'user');
  assert.equal(request[3].messages[2].content[0].type,'tool_result');
});

test('local adapter forwards tools and tool choice to native runtime',async()=>{
  let request;
  const adapter=createAgentProviderAdapter({providerCall:async()=>{throw new Error('unexpected provider call');},nativeLlmRuntime:{chat:async input=>{request=input;return {choices:[{message:{role:'assistant',content:'local'}}]};}}});
  await adapter.request({providerId:'local',model:'gguf-model',messages:[{role:'user',content:'run'}],tools:[{type:'function'}]});
  assert.deepEqual(request.tools,[{type:'function'}]);
  assert.equal(request.toolChoice,'auto');
});

test('adapter rejects cancelled requests before contacting providers',async()=>{
  let called=false;
  const adapter=createAgentProviderAdapter({providerCall:async()=>{called=true;return {body:{}};}});
  const controller=new AbortController();controller.abort();
  await assert.rejects(adapter.request({providerId:'openai',model:'x',messages:[{role:'user',content:'x'}],signal:controller.signal}),/cancelled/i);
  assert.equal(called,false);
});

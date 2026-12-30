import test from 'node:test';
import assert from 'node:assert/strict';
import {buildProviderToolDefinitions,createProviderToolResult,parseProviderToolResponse,validateProviderToolCalls} from './agent-function-calling.mjs';
const definitions=[{id:'project.search',name:'project_search',description:'Search project',parameters:{type:'object',properties:{query:{type:'string',description:'Search query'}}}}];
for(const provider of ['openai','openai-compatible']){
 test(provider+' builds OpenAI-compatible function schema and parses authorized calls',()=>{
  const tools=buildProviderToolDefinitions(provider,definitions);
  assert.equal(tools[0].function.parameters.required[0],'query');
  const message={role:'assistant',content:'Searching',tool_calls:[{id:'call-1',type:'function',function:{name:'project_search',arguments:'{"query":"scene"}'}}]};
  const parsed=parseProviderToolResponse(provider,{choices:[{message}]},definitions);
  assert.equal(parsed.content,'Searching');assert.equal(parsed.calls.length,1);
  assert.deepEqual(parsed.calls[0],{id:'call-1',name:'project_search',args:{query:'scene'}});
  assert.equal(parsed.assistantMessage,message);
  assert.deepEqual(createProviderToolResult(provider,parsed.calls[0],'{"ok":true}'),{role:'tool',tool_call_id:'call-1',content:'{"ok":true}'});
 });
}
test('Gemini maps nested JSON schema and parses functionCall',()=>{
 const tools=buildProviderToolDefinitions('gemini',[{id:'storyboard.create_scenes',name:'create_scenes',description:'Create scenes',parameters:{type:'object',properties:{scenes:{type:'array',items:{type:'object',properties:{title:{type:'string'}}}}}}}]);
 assert.equal(tools[0].functionDeclarations[0].parameters.properties.scenes.type,'ARRAY');
 assert.equal(tools[0].functionDeclarations[0].parameters.properties.scenes.items.type,'OBJECT');
 const candidate={role:'model',parts:[{text:'Checking'},{functionCall:{name:'create_scenes',args:{scenes:[{title:'Opening',synopsis:'The story begins.'}]}}}]};
 const parsed=parseProviderToolResponse('gemini',{candidates:[{content:candidate}]},[{id:'storyboard.create_scenes',name:'create_scenes',parameters:{type:'object',properties:{scenes:{type:'array',items:{type:'object',properties:{title:{type:'string'}}}}}}}]);
 assert.equal(parsed.content,'Checking');assert.equal(parsed.calls[0].id,'gemini-call-0');
 assert.deepEqual(createProviderToolResult('gemini',parsed.calls[0],'{"ok":true}'),{functionResponse:{name:'create_scenes',response:{result:'{"ok":true}',isError:false}}});
});
test('Claude builds input_schema, parses mixed text/tool_use and preserves assistant blocks',()=>{
 const tools=buildProviderToolDefinitions('claude',definitions);assert.equal(tools[0].input_schema.required[0],'query');
 const blocks=[{type:'text',text:'Checking'},{type:'tool_use',id:'tool-1',name:'project_search',input:{query:'scene'}}];
 const parsed=parseProviderToolResponse('claude',{content:blocks},definitions);
 assert.equal(parsed.content,'Checking');assert.deepEqual(parsed.calls,[{id:'tool-1',name:'project_search',args:{query:'scene'}}]);
 assert.deepEqual(parsed.assistantMessage,{role:'assistant',content:blocks});
 assert.deepEqual(createProviderToolResult('claude',parsed.calls[0],'failure',{isError:true}),{type:'tool_result',tool_use_id:'tool-1',content:'failure',is_error:true});
});
test('tool validation rejects unknown tools, missing fields, wrong types, and extra properties',()=>{
 assert.throws(()=>validateProviderToolCalls([{id:'1',name:'not_allowed',args:{}}],definitions),/outside the authorized catalog/);
 assert.throws(()=>validateProviderToolCalls([{id:'1',name:'project_search',args:{}}],definitions),/missing required field query/);
 assert.throws(()=>validateProviderToolCalls([{id:'1',name:'project_search',args:{query:3}}],definitions),/expected string/);
 assert.throws(()=>validateProviderToolCalls([{id:'1',name:'project_search',args:{query:'x',extra:true}}],definitions),/unknown field extra/);
 assert.throws(()=>validateProviderToolCalls([{id:'1',name:'project_search',args:{query:'x'}},{id:'1',name:'project_search',args:{query:'y'}}],definitions),/duplicate/);
});
test('provider adapters reject malformed arguments, oversized payloads, and unknown protocols',()=>{
 assert.throws(()=>parseProviderToolResponse('openai',{choices:[{message:{tool_calls:[{id:'bad',function:{name:'project_search',arguments:'[]'}}]}}]}),/JSON object/);
 assert.throws(()=>validateProviderToolCalls([{id:'1',name:'project_search',args:{query:'x'.repeat(130*1024)}}],definitions),/exceed/);
 assert.throws(()=>buildProviderToolDefinitions('other',definitions),/Unsupported/);
 assert.throws(()=>createProviderToolResult('other',{id:'1',name:'tool'},'ok'),/Unsupported/);
});
test('getAgentToolSchemas and frontend agent-tools match all server agent-policy tools and accept audio trimStart/masks',async()=>{
 const {readFile}=await import('node:fs/promises');
 const {listAgentTools}=await import('../../server/agent-policy.mjs');
 const {getAgentToolSchemas}=await import('./agent-function-calling.mjs');
 const schemas=getAgentToolSchemas();
 const allPermissions=['project:read','script:analyze','project:write','storyboard:write','library:write','video:generate','workflow:execute','timeline:write','timeline:restore'];
 const policyTools=listAgentTools({permissions:allPermissions});
 assert.equal(policyTools.length,23);
 for(const policy of policyTools){
  assert.ok(schemas[policy.id],`Missing schema in getAgentToolSchemas() for ${policy.id}`);
 }
 const frontendSource=await readFile(new URL('./agent-tools.ts',import.meta.url),'utf8');
 for(const policy of policyTools){
  const pattern=new RegExp(`id:\\s*'${policy.id.replace('.','\\.')}'[^\\n]*?approval:\\s*(true|false)`);
  const match=frontendSource.match(pattern);
  assert.ok(match,`Missing tool ${policy.id} in src/lib/agent-tools.ts`);
  assert.equal(match[1]==='true',policy.approval,`Approval mismatch for ${policy.id}`);
 }
 const timelineDef=[{id:'timeline.edit',name:'timeline_edit',description:'Edit timeline',parameters:schemas['timeline.edit']}];
 const validated=validateProviderToolCalls([{id:'tl-1',name:'timeline_edit',args:{
  sequenceId:'seq-1',
  clips:[{sceneId:'sc-1',duration:4}],
  audioTracks:[{id:'tr-1',assetId:'a1',name:'Narração',kind:'narration',startAt:1.5,trimStart:0.8,duration:4,gain:110,fadeIn:0.1,fadeOut:0.2}],
  visualEdits:[{id:'m1',kind:'mask',clipId:'c1',videoId:'v1',startAt:0.5,duration:2,x:10,y:15,width:25,height:25,strength:30}]
 }}],timelineDef);
 assert.equal(validated.length,1);
});

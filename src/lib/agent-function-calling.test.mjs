import test from 'node:test';
import assert from 'node:assert/strict';
import {buildProviderToolDefinitions,createProviderToolResult,parseProviderToolResponse} from './agent-function-calling.mjs';
const definitions=[{name:'project_search',description:'Search project',parameters:{type:'object',properties:{query:{type:'string',description:'Search query'},limit:{type:'number'},enabled:{type:'boolean'},filters:{type:'array'},options:{type:'object'}}}}];
for(const provider of ['openai','openai-compatible']){
 test(provider+' builds OpenAI-compatible function schema and parses tool calls',()=>{
  const tools=buildProviderToolDefinitions(provider,definitions);
  assert.deepEqual(tools[0],{type:'function',function:{...definitions[0]}});
  const message={role:'assistant',content:'Searching',tool_calls:[{id:'call-1',type:'function',function:{name:'project_search',arguments:'{"query":"scene","limit":3}'}}]};
  const parsed=parseProviderToolResponse(provider,{choices:[{message}]});
  assert.equal(parsed.content,'Searching');assert.equal(parsed.calls.length,1);
  assert.deepEqual(parsed.calls[0],{id:'call-1',name:'project_search',args:{query:'scene',limit:3}});
  assert.equal(parsed.assistantMessage,message);
  assert.deepEqual(createProviderToolResult(provider,parsed.calls[0],'{"ok":true}'),{role:'tool',tool_call_id:'call-1',content:'{"ok":true}'});
 });
}
test('Gemini builds functionDeclarations with native JSON schema types and parses functionCall',()=>{
 const tools=buildProviderToolDefinitions('gemini',definitions);
 const properties=tools[0].functionDeclarations[0].parameters.properties;
 assert.deepEqual(Object.fromEntries(Object.entries(properties).map(([k,v])=>[k,v.type])),{query:'STRING',limit:'NUMBER',enabled:'BOOLEAN',filters:'ARRAY',options:'OBJECT'});
 const candidate={role:'model',parts:[{text:'Checking'},{text:'Still checking'},{functionCall:{name:'project_search',args:{query:'scene'}}}]};
 const parsed=parseProviderToolResponse('gemini',{candidates:[{content:candidate}]});
 assert.equal(parsed.content,'Checking\nStill checking');assert.deepEqual(parsed.calls,[{id:'gemini-call-0',name:'project_search',args:{query:'scene'}}]);assert.equal(parsed.assistantMessage,candidate);
 assert.deepEqual(createProviderToolResult('gemini',parsed.calls[0],'{"ok":true}'),{functionResponse:{name:'project_search',response:{result:'{"ok":true}'}}});
});
test('Claude builds input_schema, parses mixed text/tool_use and preserves assistant blocks',()=>{
 const tools=buildProviderToolDefinitions('claude',definitions);assert.deepEqual(tools[0],{name:'project_search',description:'Search project',input_schema:definitions[0].parameters});
 const blocks=[{type:'text',text:'Checking'},{type:'tool_use',id:'tool-1',name:'project_search',input:{query:'scene'}}];
 const parsed=parseProviderToolResponse('claude',{content:blocks});
 assert.equal(parsed.content,'Checking');assert.deepEqual(parsed.calls,[{id:'tool-1',name:'project_search',args:{query:'scene'}}]);assert.deepEqual(parsed.assistantMessage,{role:'assistant',content:blocks});
 assert.deepEqual(createProviderToolResult('claude',parsed.calls[0],'{"ok":true}'),{type:'tool_result',tool_use_id:'tool-1',content:'{"ok":true}'});
});
test('provider adapters reject malformed arguments and unknown protocols',()=>{
 assert.throws(()=>parseProviderToolResponse('openai',{choices:[{message:{tool_calls:[{id:'bad',function:{name:'project_search',arguments:'[]'}}]}}]}),/JSON object/);
 assert.throws(()=>buildProviderToolDefinitions('other',definitions),/Unsupported/);
 assert.throws(()=>createProviderToolResult('other',{id:'1',name:'tool'},'ok'),/Unsupported/);
});

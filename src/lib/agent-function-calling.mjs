const isRecord=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
const parseArguments=value=>{
 if(typeof value==='string'){const parsed=JSON.parse(value);if(!isRecord(parsed))throw new Error('Tool arguments must be a JSON object.');return parsed;}
 if(value===undefined||value===null)return {};
 if(!isRecord(value))throw new Error('Tool arguments must be a JSON object.');
 return value;
};
const geminiType=value=>{
 if(value?.type==='array')return 'ARRAY';
 if(value?.type==='number'||value?.type==='integer')return 'NUMBER';
 if(value?.type==='boolean')return 'BOOLEAN';
 if(value?.type==='object')return 'OBJECT';
 return 'STRING';
};
export function buildProviderToolDefinitions(providerId,definitions){
 if(!Array.isArray(definitions))throw new TypeError('Tool definitions must be an array.');
 if(providerId==='openai'||providerId==='openai-compatible')return definitions.map(tool=>({type:'function',function:{name:tool.name,description:tool.description,parameters:tool.parameters}}));
 if(providerId==='gemini')return [{functionDeclarations:definitions.map(tool=>({name:tool.name,description:tool.description,parameters:{type:'OBJECT',properties:Object.fromEntries(Object.entries(tool.parameters?.properties||{}).map(([key,value])=>[key,{type:geminiType(value),description:value?.description||key}]))}}))}];
 if(providerId==='claude')return definitions.map(tool=>({name:tool.name,description:tool.description,input_schema:tool.parameters}));
 throw new Error('Unsupported Function Calling provider: '+providerId);
}
export function parseProviderToolResponse(providerId,raw){
 if(providerId==='openai'||providerId==='openai-compatible'){
  const assistantMessage=raw?.choices?.[0]?.message||{};
  return {content:typeof assistantMessage.content==='string'?assistantMessage.content:'',calls:(assistantMessage.tool_calls||[]).map(call=>({id:String(call.id||''),name:String(call.function?.name||''),args:parseArguments(call.function?.arguments)})),assistantMessage};
 }
 if(providerId==='gemini'){
  const assistantMessage=raw?.candidates?.[0]?.content||{role:'model',parts:[]};
  const parts=assistantMessage.parts||[];
  return {content:parts.map(part=>part.text||'').filter(Boolean).join('\\n'),calls:parts.filter(part=>part.functionCall).map((part,index)=>({id:String(part.functionCall.id||('gemini-call-'+index)),name:String(part.functionCall.name||''),args:parseArguments(part.functionCall.args)})),assistantMessage};
 }
 if(providerId==='claude'){
  const assistantMessage=raw?.content||[];
  return {content:assistantMessage.filter(block=>block.type==='text').map(block=>block.text||'').join('\\n'),calls:assistantMessage.filter(block=>block.type==='tool_use').map(block=>({id:String(block.id||''),name:String(block.name||''),args:parseArguments(block.input)})),assistantMessage:{role:'assistant',content:assistantMessage}};
 }
 throw new Error('Unsupported Function Calling provider: '+providerId);
}
export function createProviderToolResult(providerId,call,content){
 if(typeof content!=='string')throw new TypeError('Tool result content must be a string.');
 if(providerId==='openai'||providerId==='openai-compatible')return {role:'tool',tool_call_id:call.id,content};
 if(providerId==='gemini')return {functionResponse:{name:call.name,response:{result:content}}};
 if(providerId==='claude')return {type:'tool_result',tool_use_id:call.id,content};
 throw new Error('Unsupported Function Calling provider: '+providerId);
}

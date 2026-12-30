const isRecord=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
const parseArguments=value=>{
 if(typeof value==='string'){if(value.length>128*1024)throw new Error('Tool arguments exceed 128 KiB.');const parsed=JSON.parse(value);if(!isRecord(parsed))throw new Error('Tool arguments must be a JSON object.');return parsed;}
 if(value===undefined||value===null)return {};
 if(!isRecord(value))throw new Error('Tool arguments must be a JSON object.');
 return value;
};
const string={type:'string'};
const number={type:'number'};
const integer={type:'integer'};
const array=(items,maxItems)=>({type:'array',items,maxItems});
const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const scene=object({title:{type:'string',minLength:1,maxLength:240},synopsis:{type:'string',maxLength:12000},characterNames:array(string,40),location:{type:'string',maxLength:500},productionNotes:{type:'string',maxLength:4000},dialogue:array(object({character:{type:'string',maxLength:160},line:{type:'string',maxLength:4000}},['character','line']),100)},['title','synopsis']);
const asset=object({name:{type:'string',minLength:1,maxLength:240},category:{type:'string',enum:['location','prop','wardrobe','vehicle','creature','visualEffect','soundEffect','music','specialRequirement']},description:{type:'string',maxLength:4000}},['name','category']);
const clip=object({id:{type:'string',maxLength:128},sceneId:{type:'string',minLength:1,maxLength:128},videoId:{type:'string',maxLength:128},duration:{type:'number',minimum:0.5,maximum:3600},transition:{type:'string',enum:['cut','fade','dissolve','wipe']},transitionSeconds:{type:'number',minimum:0,maximum:10},brightness:{type:'number',minimum:-100,maximum:100},contrast:{type:'number',minimum:0,maximum:300},saturation:{type:'number',minimum:0,maximum:300},audioGain:{type:'number',minimum:0,maximum:300}},['sceneId','duration']);
const audioTrack=object({id:{type:'string',maxLength:128},assetId:{type:'string',minLength:1,maxLength:128},name:{type:'string',maxLength:240},kind:{type:'string',enum:['music','sfx','narration']},startAt:number,trimStart:{type:'number',minimum:0,maximum:36000},duration:{type:'number',minimum:0,maximum:36000},gain:{type:'number',minimum:0,maximum:300},fadeIn:{type:'number',minimum:0,maximum:3600},fadeOut:{type:'number',minimum:0,maximum:3600},muted:{type:'boolean'}},['id','assetId','name','kind','startAt','duration','gain','fadeIn','fadeOut']);
const visualEdit=object({id:{type:'string',maxLength:128},kind:{type:'string',enum:['overlay','mask','pixel-mask','text']},clipId:{type:'string',maxLength:128},videoId:{type:'string',minLength:1,maxLength:128},assetId:{type:'string',maxLength:128},maskAssetId:{type:'string',maxLength:128},text:{type:'string',maxLength:160},fontSize:{type:'number',minimum:12,maximum:180},color:{type:'string',maxLength:16},startAt:number,duration:{type:'number',minimum:0,maximum:36000},x:number,y:number,width:{type:'number',minimum:0,maximum:10000},height:{type:'number',minimum:0,maximum:10000},strength:{type:'number',minimum:0,maximum:100}},['kind','videoId','startAt','duration','x','y','width','height','strength']);
const toolSchemas={
 'project.inspect':object({objective:{type:'string',maxLength:1000}}),
 'project.search':object({query:{type:'string',minLength:1,maxLength:2000}},['query']),
 'script.analyze':object({script:{type:'string',minLength:1,maxLength:60000},genre:{type:'string',maxLength:120},format:{type:'string',maxLength:120},targetDuration:{type:'string',maxLength:120}},['script']),
 'script.import_assets':object({documentId:{type:'string',maxLength:128}}),
 'storyboard.create_scenes':object({scenes:array(scene,30)},['scenes']),
 'library.create_assets':object({assets:array(asset,100)},['assets']),
 'video.submit':object({objective:{type:'string',maxLength:1000},prompt:{type:'string',minLength:1,maxLength:12000},providerId:{type:'string',enum:['kling','runway']},strategy:{type:'string',enum:['manual','automatic']},durationSeconds:{type:'integer',enum:[5,10,15,30]},resolution:{type:'string',enum:['240p','480p','720p','1080p','1440p','4K']},quality:{type:'string',enum:['low','standard','high','ultra']},sceneId:{type:'string',maxLength:128},negativePrompt:{type:'string',maxLength:4000},width:{type:'integer',minimum:1,maximum:8192},height:{type:'integer',minimum:1,maximum:8192},frames:{type:'integer',minimum:1,maximum:10000},seed:{type:'integer',minimum:0,maximum:2147483647}},['prompt']),
 'workflow.submit':object({prompt:{type:'string',minLength:1,maxLength:12000},workflowId:{type:'string',maxLength:128},sceneId:{type:'string',maxLength:128},strategy:{type:'string',enum:['manual','automatic']},providerId:{type:'string',maxLength:64},durationSeconds:{type:'integer',minimum:1,maximum:3600},resolution:{type:'string',maxLength:32},quality:{type:'string',maxLength:32}},['prompt']),
 'timeline.inspect':object({objective:{type:'string',maxLength:1000}}),
 'timeline.edit':object({sequenceId:{type:'string',minLength:1,maxLength:128},sequenceTitle:{type:'string',maxLength:240},clips:array(clip,200),audioTracks:array(audioTrack,100),visualEdits:array(visualEdit,200),changeReason:{type:'string',maxLength:2000}},['sequenceId','clips']),
 'timeline.restore_version':object({versionId:{type:'string',minLength:1,maxLength:128}}),
 'character.list':object({objective:{type:'string',maxLength:1000}}),
 'character.create':object({name:{type:'string',minLength:1,maxLength:160},description:{type:'string',maxLength:4000},appearance:{type:'string',maxLength:4000},wardrobe:{type:'string',maxLength:2000},personality:{type:'string',maxLength:2000},continuityNotes:{type:'string',maxLength:2000}},['name']),
 'media.list':object({kind:{type:'string',enum:['all','video','audio','image']}}),
 'video.job_status':object({jobId:{type:'string',minLength:1,maxLength:128}}),
 'video.cancel':object({jobId:{type:'string',minLength:1,maxLength:128}},['jobId']),
 'workflow.list':object({objective:{type:'string',maxLength:1000}}),
 'character.update':object({characterId:{type:'string',minLength:1,maxLength:128},appearance:{type:'string',maxLength:4000},bodyDescription:{type:'string',maxLength:2000},wardrobe:{type:'string',maxLength:2000},personality:{type:'string',maxLength:2000},continuityNotes:{type:'string',maxLength:2000}},['characterId']),
 'scene.update':object({sceneId:{type:'string',minLength:1,maxLength:128},title:{type:'string',minLength:1,maxLength:240},synopsis:{type:'string',maxLength:12000},locationDescription:{type:'string',maxLength:1000},wardrobeNotes:{type:'string',maxLength:2000},lightingNotes:{type:'string',maxLength:1000},cameraPreset:{type:'string',maxLength:64},characterIds:array(string,40)},['sceneId']),
 'vector_index.stats':object({objective:{type:'string',maxLength:1000}}),
 'vector_index.reindex':object({objective:{type:'string',maxLength:1000}}),
 'video.extract_short':object({objectId:{type:'string',minLength:1,maxLength:128},startSeconds:{type:'number',minimum:0,maximum:86400},endSeconds:{type:'number',minimum:0.25,maximum:86400},framing:{type:'string',enum:['blur','crop']},resolution:{type:'string',enum:['540p','720p','1080p']},title:{type:'string',maxLength:120}},['objectId']),
 'consistency.check':object({objective:{type:'string',maxLength:1000}})
};
const geminiType=value=>value?.type==='array'?'ARRAY':value?.type==='number'||value?.type==='integer'?'NUMBER':value?.type==='boolean'?'BOOLEAN':value?.type==='object'?'OBJECT':'STRING';
const toGeminiSchema=schema=>({type:geminiType(schema),...(schema.description?{description:schema.description}:{}),...(schema.enum?{enum:schema.enum}:{}),...(schema.required?{required:schema.required}:{}),...(schema.properties?{properties:Object.fromEntries(Object.entries(schema.properties).map(([key,value])=>[key,toGeminiSchema(value)]))}:{}),...(schema.items?{items:toGeminiSchema(schema.items)}:{})});
function validateValue(value,schema,path){
 if(!schema)return;
 const type=schema.type;
 const valid=type==='object'?isRecord(value):type==='array'?Array.isArray(value):type==='string'?typeof value==='string':type==='integer'?Number.isInteger(value):type==='number'?typeof value==='number'&&Number.isFinite(value):type==='boolean'?typeof value==='boolean':true;
 if(!valid)throw new Error('Invalid '+path+': expected '+type+'.');
 if(type==='string'){if(schema.minLength!=null&&value.length<schema.minLength)throw new Error('Invalid '+path+': value is too short.');if(schema.maxLength!=null&&value.length>schema.maxLength)throw new Error('Invalid '+path+': value is too long.');}
 if(type==='number'||type==='integer'){if(schema.minimum!=null&&value<schema.minimum||schema.maximum!=null&&value>schema.maximum)throw new Error('Invalid '+path+': value is outside allowed bounds.');}
 if(schema.enum&&!schema.enum.includes(value))throw new Error('Invalid '+path+': value is not in the allowed set.');
 if(type==='array'){if(schema.maxItems!=null&&value.length>schema.maxItems)throw new Error('Invalid '+path+': too many items.');value.forEach((item,index)=>validateValue(item,schema.items,path+'['+index+']'));}
 if(type==='object'){for(const key of schema.required||[])if(!(key in value))throw new Error('Invalid '+path+': missing required field '+key+'.');for(const [key,item] of Object.entries(value)){if(schema.properties?.[key])validateValue(item,schema.properties[key],path+'.'+key);else if(schema.additionalProperties===false)throw new Error('Invalid '+path+': unknown field '+key+'.');}}
}
export function validateProviderToolCalls(calls,definitions,{maxCalls=8,maxArgumentBytes=128*1024}={}){
 if(!Array.isArray(calls)||calls.length>maxCalls)throw new Error('Provider requested more than '+maxCalls+' tool calls in one response.');
 const byName=definitions?new Map(definitions.map(tool=>[tool.name,tool])):new Map(Object.entries(toolSchemas).map(([id,parameters])=>[id.replace(/[^a-zA-Z0-9_]/g,'_'),{id,parameters}]));
 const ids=new Set();
 return calls.map((call,index)=>{
  if(!call||typeof call.name!=='string'||!call.name)throw new Error('Tool call '+(index+1)+' has no function name.');
  const definition=byName.get(call.name);if(!definition)throw new Error('Provider requested a tool outside the authorized catalog: '+call.name+'.');
  if(typeof call.id!=='string'||!call.id)throw new Error('Tool call '+call.name+' has no provider call ID.');
  if(ids.has(call.id))throw new Error('Provider returned a duplicate tool call ID.');ids.add(call.id);
  if(!isRecord(call.args))throw new Error('Tool arguments for '+call.name+' must be a JSON object.');
  const encoded=JSON.stringify(call.args);const bytes=typeof TextEncoder!=='undefined'?new TextEncoder().encode(encoded).length:encoded.length;
  if(bytes>maxArgumentBytes)throw new Error('Tool arguments for '+call.name+' exceed '+maxArgumentBytes+' bytes.');
  const schema=toolSchemas[definition.id]||definition.parameters;validateValue(call.args,schema,'arguments for '+call.name);
  return call;
 });
}
export function buildProviderToolDefinitions(providerId,definitions){
 if(!Array.isArray(definitions))throw new TypeError('Tool definitions must be an array.');
 const normalize=tool=>({...tool,parameters:toolSchemas[tool.id]||tool.parameters});
 if(providerId==='openai'||providerId==='openai-compatible')return definitions.map(source=>{const tool=normalize(source);return {type:'function',function:{name:tool.name,description:tool.description,parameters:tool.parameters}};});
 if(providerId==='gemini')return [{functionDeclarations:definitions.map(source=>{const tool=normalize(source);return {name:tool.name,description:tool.description,parameters:toGeminiSchema(tool.parameters)};})}];
 if(providerId==='claude')return definitions.map(source=>{const tool=normalize(source);return {name:tool.name,description:tool.description,input_schema:tool.parameters};});
 throw new Error('Unsupported Function Calling provider: '+providerId);
}
export function parseProviderToolResponse(providerId,raw,definitions){
 let parsed;
 if(providerId==='openai'||providerId==='openai-compatible'){
  const assistantMessage=raw?.choices?.[0]?.message||{};
  parsed={content:typeof assistantMessage.content==='string'?assistantMessage.content:'',calls:(assistantMessage.tool_calls||[]).map(call=>({id:String(call.id||''),name:String(call.function?.name||''),args:parseArguments(call.function?.arguments)})),assistantMessage};
 }else if(providerId==='gemini'){
  const assistantMessage=raw?.candidates?.[0]?.content||{role:'model',parts:[]};const parts=assistantMessage.parts||[];
  parsed={content:parts.map(part=>part.text||'').filter(Boolean).join('\n'),calls:parts.filter(part=>part.functionCall).map((part,index)=>({id:String(part.functionCall.id||'gemini-call-'+index),name:String(part.functionCall.name||''),args:parseArguments(part.functionCall.args)})),assistantMessage};
 }else if(providerId==='claude'){
  const assistantMessage=raw?.content||[];
  parsed={content:assistantMessage.filter(block=>block.type==='text').map(block=>block.text||'').join('\n'),calls:assistantMessage.filter(block=>block.type==='tool_use').map(block=>({id:String(block.id||''),name:String(block.name||''),args:parseArguments(block.input)})),assistantMessage:{role:'assistant',content:assistantMessage}};
 }else throw new Error('Unsupported Function Calling provider: '+providerId);
 validateProviderToolCalls(parsed.calls,definitions);
 return parsed;
}
export function createProviderToolResult(providerId,call,content,{isError=false}={}){
 if(typeof content!=='string')throw new TypeError('Tool result content must be a string.');
 if(providerId==='openai'||providerId==='openai-compatible')return {role:'tool',tool_call_id:call.id,content};
 if(providerId==='gemini')return {functionResponse:{name:call.name,response:{result:content,isError}}};
 if(providerId==='claude')return {type:'tool_result',tool_use_id:call.id,content,is_error:Boolean(isError)};
 throw new Error('Unsupported Function Calling provider: '+providerId);
}

export function getAgentToolSchemas(){ return Object.fromEntries(Object.entries(toolSchemas).map(([id,schema])=>[id,JSON.parse(JSON.stringify(schema))])); }

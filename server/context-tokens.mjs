let openAiTokenizerPromise;
async function openAiTokenizer(){
 if(!openAiTokenizerPromise)openAiTokenizerPromise=import('js-tiktoken').then(m=>m).catch(()=>null);
 return openAiTokenizerPromise;
}
const approximate=(text,ratio=3.6)=>Math.max(1,Math.ceil(new TextEncoder().encode(String(text||'')).length/ratio));
export async function countContextTokens({providerId,model,text='',system='',messages=[],images=[]}){
 const provider=String(providerId||'openai').toLowerCase(),modelName=String(model||'');
 if(provider==='openai'){
  const lib=await openAiTokenizer();let count,encoding='fallback';
  if(lib){try{const enc=/gpt-4o|gpt-4\.1|o[134]/i.test(modelName)?lib.getEncoding('o200k_base'):lib.getEncoding('cl100k_base');count=enc.encode([system,...messages.map(m=>m.content||''),text].join('\n')).length;encoding=/gpt-4o|gpt-4\.1|o[134]/i.test(modelName)?'o200k_base':'cl100k_base';}catch{}}
  if(count===undefined)count=approximate([system,...messages.map(m=>m.content||''),text].join('\n'),3.6);
  const imageTokens=images.reduce((sum,image)=>sum+(image.detail==='low'?85:765),0);
  return {inputTokens:count+imageTokens,method:encoding==='fallback'?'utf8-fallback-plus-image-estimate':'js-tiktoken-'+encoding,imageTokens,exact:false,warning:'A contagem de imagens OpenAI é estimada; o total real depende do modelo, resolução e recortes.'};
 }
 if(provider==='gemini'||provider==='claude'){
  const {callProvider}=arguments[0];
  const contentMessages=messages.map(m=>({role:m.role==='assistant'?'assistant':'user',content:m.content||''}));
  if(provider==='gemini'){
   const contents=contentMessages.map((m,i)=>({role:m.role==='assistant'?'model':'user',parts:[{text:m.content},...(i===contentMessages.length-1?images.map(image=>({inlineData:{mimeType:image.mimeType,data:image.data}})):[])]}));
   const result=await callProvider('gemini','/v1beta/models/'+encodeURIComponent(modelName||'gemini-2.0-flash')+':countTokens','POST',{systemInstruction:{parts:[{text:system||text}]},contents});
   const total=Number(result.body?.totalTokens);
   if(!result.ok||!Number.isFinite(total))throw new Error('Gemini countTokens indisponível (HTTP '+result.status+').');
   return {inputTokens:total,method:'gemini-countTokens',exact:true,imageTokens:null};
  }
  const anthropicMessages=contentMessages.map((m,i)=>({role:m.role,content:[{type:'text',text:m.content},...(i===contentMessages.length-1?images.map(image=>({type:'image',source:{type:'base64',media_type:image.mimeType,data:image.data}})):[])]}));
  const result=await callProvider('claude','/v1/messages/count_tokens','POST',{model:modelName||'claude-3-5-haiku-latest',system:system||text,messages:anthropicMessages});
  const total=Number(result.body?.input_tokens);
  if(!result.ok||!Number.isFinite(total))throw new Error('Anthropic count_tokens indisponível (HTTP '+result.status+').');
  return {inputTokens:total,method:'anthropic-count_tokens',exact:true,imageTokens:null};
 }
 return {inputTokens:approximate([system,text,...messages.map(m=>m.content||'')].join('\n')),method:'utf8-fallback',exact:false,imageTokens:null};
}

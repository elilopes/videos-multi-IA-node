let openAiTokenizerPromise;
async function openAiTokenizer(){
 if(!openAiTokenizerPromise)openAiTokenizerPromise=import('js-tiktoken').then(m=>m).catch(()=>null);
 return openAiTokenizerPromise;
}
const approximate=(text,ratio=3.6)=>Math.max(1,Math.ceil(new TextEncoder().encode(String(text||'')).length/ratio));
function imageDimensions(mime,data){
 try{const b=Buffer.from(data,'base64');if(mime==='image/png'&&b.length>24)return {width:b.readUInt32BE(16),height:b.readUInt32BE(20)};
  if(mime==='image/jpeg'){let p=2;while(p+9<b.length){if(b[p++]!==0xff)continue;let marker=b[p++];while(marker===0xff)marker=b[p++];const len=b.readUInt16BE(p);if(len<2)break;if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker))return {height:b.readUInt16BE(p+3),width:b.readUInt16BE(p+5)};p+=len;}}
 }catch{}return null;
}
function estimateOpenAiImageTokens(image){
 if(image.detail==='low')return 85;
 const size=imageDimensions(image.mimeType,image.data);if(!size?.width||!size?.height)return 765;
 const scale=Math.min(1,2048/Math.max(size.width,size.height));const width=Math.max(1,Math.round(size.width*scale)),height=Math.max(1,Math.round(size.height*scale));
 return 85+170*Math.ceil(width/512)*Math.ceil(height/512);
}
export async function countContextTokens({providerId,model,text='',system='',messages=[],images=[],callProvider}){
 const provider=String(providerId||'openai').toLowerCase(),modelName=String(model||'');
 if(provider==='openai'){
  const lib=await openAiTokenizer();let count,encoding='fallback';
  if(lib){try{const enc=/gpt-4o|gpt-4\.1|o[134]/i.test(modelName)?lib.getEncoding('o200k_base'):lib.getEncoding('cl100k_base');count=enc.encode(system||'').length+enc.encode(text||'').length+messages.reduce((sum,m)=>sum+enc.encode(m.role||'user').length+enc.encode(m.content||'').length+3,3);encoding=/gpt-4o|gpt-4\.1|o[134]/i.test(modelName)?'o200k_base':'cl100k_base';}catch{}}
  if(count===undefined)count=approximate([system,...messages.map(m=>m.role+': '+(m.content||'')),text].join('\n'),3.6);
  const imageTokens=images.reduce((sum,image)=>sum+estimateOpenAiImageTokens(image),0);
  return {inputTokens:count+imageTokens,method:encoding==='fallback'?'utf8-fallback-plus-image-estimate':'js-tiktoken-'+encoding,imageTokens,exact:encoding!=='fallback'&&images.length===0,warning:images.length?'OpenAI text uses its model tokenizer; image tokens are estimated from resolution and high/low detail. The provider may apply different crops.':undefined};
 }
 if(provider==='gemini'||provider==='claude'){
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

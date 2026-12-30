const isRecord=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
const fail=(message,status=400)=>Object.assign(new Error(message),{status});

function geminiContents(messages){
  const contents=[];
  for(const message of messages){
    if(message.role==='system')continue;
    if(message.functionResponse){
      contents.push({role:'user',parts:[{functionResponse:message.functionResponse}]});
      continue;
    }
    if(message.role==='tool'){
      contents.push({role:'user',parts:[{text:String(message.content||'')}]});
      continue;
    }
    if(message.role==='assistant'){
      const parts=Array.isArray(message.content)?message.content:typeof message.content==='string'&&message.content?[{text:message.content}]:[];
      contents.push({role:'model',parts});
    }else{
      const parts=Array.isArray(message.content)?message.content.map(part=>part.type==='text'?{text:part.text}:part.type==='image_url'?{inlineData:{mimeType:String(part.image_url.url).match(/^data:(image\/[a-z0-9.+-]+);base64,/)?.[1]||'image/jpeg',data:String(part.image_url.url).split(',')[1]||''}}:null).filter(Boolean):[{text:String(message.content||'')}];
      contents.push({role:'user',parts});
    }
  }
  return contents;
}
function claudeMessages(messages){
  const result=[];
  for(const message of messages){
    if(message.role==='system')continue;
    if(message.role==='tool'||message.type==='tool_result'){
      const block=message.type==='tool_result'?message:{type:'tool_result',tool_use_id:message.tool_call_id,content:String(message.content||'')};
      const last=result[result.length-1];
      if(last?.role==='user'&&Array.isArray(last.content))last.content.push(block);
      else result.push({role:'user',content:[block]});
      continue;
    }
    if(!['user','assistant'].includes(message.role))throw fail('Unsupported Claude message role.');
    const last=result[result.length-1];
    if(message.role==='user'&&last?.role==='user'&&Array.isArray(last.content)&&Array.isArray(message.content))last.content.push(...message.content);
    else result.push({role:message.role,content:message.content});
  }
  return result;
}
export function createAgentProviderAdapter({providerCall,nativeLlmRuntime}={}){
  if(typeof providerCall!=='function')throw new TypeError('providerCall is required.');
  async function request({providerId,model,messages,tools,signal,maxTokens=4096,temperature=0.2}={}){
    if(!Array.isArray(messages)||!messages.length)throw fail('Agent messages are required.');
    if(signal?.aborted)throw fail('Agent request cancelled.',499);
    let response;
    if(providerId==='openai'||providerId==='openai-compatible'){
      response=await providerCall(providerId,'/v1/chat/completions','POST',{model,messages,tools,tool_choice:tools?.length?'auto':'none',temperature,max_tokens:maxTokens},null,180000,signal);
    }else if(providerId==='gemini'){
      const system=messages.filter(item=>item.role==='system').map(item=>String(item.content||'')).join('\n\n');
      const body={contents:geminiContents(messages),...(system?{systemInstruction:{parts:[{text:system}]}}:{}),...(tools?.length?{tools,toolConfig:{functionCallingConfig:{mode:'AUTO'}}}:{}),generationConfig:{temperature,maxOutputTokens:maxTokens}};
      response=await providerCall('gemini','/v1beta/models/'+encodeURIComponent(model)+':generateContent','POST',body,null,180000,signal);
    }else if(providerId==='claude'){
      const system=messages.filter(item=>item.role==='system').map(item=>String(item.content||'')).join('\n\n');
      const body={model,messages:claudeMessages(messages),max_tokens:maxTokens,temperature,...(system?{system}:{}),...(tools?.length?{tools,tool_choice:{type:'auto'}}:{})};
      response=await providerCall('claude','/v1/messages','POST',body,null,180000,signal);
    }else if(providerId==='local'){
      if(!nativeLlmRuntime||typeof nativeLlmRuntime.chat!=='function')throw fail('Runtime LLM local indisponível.',503);
      response=await nativeLlmRuntime.chat({model,messages,tools,toolChoice:tools?.length?'auto':'none',temperature,maxTokens,signal});
    }else throw fail('Unsupported agent provider: '+String(providerId));
    if(response?.ok===false)throw Object.assign(new Error(response.body?.error?.message||response.body?.message||('Provider request failed (HTTP '+response.status+').')),{status:502,providerStatus:response.status});
    const payload=response?.body??response;
    if(!isRecord(payload))throw fail('Provider returned an invalid response.',502);
    return payload;
  }
  return {request};
}

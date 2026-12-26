const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, Number(value)));
const allowed = new Set(['set_clip_duration','set_transition','set_color','set_audio_gain','add_title']);
const fail = (message, status=400) => Object.assign(new Error(message), {status});

function extractJson(value) {
  if (isObject(value)) return value;
  const text = String(value || '').trim().replace(/^\u0060\u0060\u0060(?:json)?\s*/i,'').replace(/\s*\u0060\u0060\u0060$/,'');
  try { return JSON.parse(text); } catch {
    const match=text.match(/\{[\s\S]*\}/);
    if(match) try{return JSON.parse(match[0]);}catch{}
  }
  throw fail('O modelo não retornou um plano JSON válido.',502);
}

export function validateEditPlan(raw, sequence) {
  const value=extractJson(raw);
  if(!Array.isArray(value.operations)||value.operations.length<1||value.operations.length>30) throw fail('O plano precisa conter de 1 a 30 operações.');
  const clipIds=new Set((sequence.clips||[]).map(c=>String(c.id)));
  const operations=value.operations.map((op,index)=>{
    if(!isObject(op)||!allowed.has(op.type)) throw fail('Operação '+(index+1)+' não suportada.');
    const result={type:op.type,reason:String(op.reason||'').slice(0,400)};
    if(op.type==='set_clip_duration'){
      if(!clipIds.has(String(op.clipId))) throw fail('A operação aponta para um clipe inexistente.');
      result.clipId=String(op.clipId);result.duration=clamp(op.duration,0.5,3600);
    } else if(op.type==='set_transition'){
      if(!clipIds.has(String(op.clipId))) throw fail('A operação aponta para um clipe inexistente.');
      if(!['cut','fade','dissolve','wipe'].includes(op.transition)) throw fail('Transição não suportada.');
      result.clipId=String(op.clipId);result.transition=op.transition;result.transitionSeconds=clamp(op.transitionSeconds??0.5,0,10);
    } else if(op.type==='set_color'){
      if(!clipIds.has(String(op.clipId))) throw fail('A operação aponta para um clipe inexistente.');
      result.clipId=String(op.clipId);result.brightness=clamp(op.brightness??0,-100,100);result.contrast=clamp(op.contrast??100,0,300);result.saturation=clamp(op.saturation??100,0,300);
    } else if(op.type==='set_audio_gain'){
      if(!clipIds.has(String(op.clipId))) throw fail('A operação aponta para um clipe inexistente.');
      result.clipId=String(op.clipId);result.audioGain=clamp(op.audioGain,0,300);
    } else if(op.type==='add_title'){
      result.text=String(op.text||'').trim().slice(0,160);
      if(!result.text) throw fail('Título vazio não permitido.');
      result.startAt=clamp(op.startAt??0,0,3600);result.duration=clamp(op.duration??3,0.5,30);
      result.x=clamp(op.x??50,0,100);result.y=clamp(op.y??15,0,100);
      result.fontSize=clamp(op.fontSize??56,12,180);result.color=/^#[0-9a-f]{6}$/i.test(String(op.color||''))?op.color:'#ffffff';
    }
    return result;
  });
  return {summary:String(value.summary||'Plano de edição proposto.').slice(0,600),operations};
}

export function createEditDirectorService({callProvider,callLocal}) {
  return {
    async plan({providerId,model,prompt,sequence,projectTitle=''}) {
      if(!['openai','openai-compatible','local-gguf'].includes(providerId)) throw fail('Selecione um provedor de linguagem habilitado.');
      if(typeof prompt!=='string'||prompt.trim().length<3||prompt.length>6000) throw fail('Descreva a edição em até 6.000 caracteres.');
      if(!isObject(sequence)||!Array.isArray(sequence.clips)||sequence.clips.length>500) throw fail('Sequência inválida ou grande demais.');
      const compact={title:String(sequence.title||'Sequência').slice(0,120),clips:sequence.clips.map((c,i)=>({id:String(c.id),index:i+1,duration:Number(c.duration)||0,transition:c.transition||'cut',brightness:Number(c.brightness)||0,contrast:Number(c.contrast??100),saturation:Number(c.saturation??100),audioGain:Number(c.audioGain??100),sceneId:String(c.sceneId||'')}))};
      const system='Você é um assistente de edição de vídeo. Retorne SOMENTE JSON válido: {"summary":"...","operations":[...]}. Use somente set_clip_duration {clipId,duration,reason}, set_transition {clipId,transition,transitionSeconds,reason}, set_color {clipId,brightness,contrast,saturation,reason}, set_audio_gain {clipId,audioGain,reason}, add_title {text,startAt,duration,x,y,fontSize,color,reason}. Não invente IDs. Durações em segundos. Valores de cor: brightness -100..100, contrast/saturation 0..300; posição x/y em porcentagem. add_title cria elemento de texto na sequência. No máximo 30 operações. O plano será apenas pré-visualizado e exigirá aprovação humana.';
      const payload={model:String(model||'').slice(0,200),temperature:0.2,maxTokens:4096,messages:[{role:'system',content:system},{role:'user',content:JSON.stringify({projectTitle:String(projectTitle).slice(0,120),request:prompt,sequence:compact})}]};
      let content;
      if(providerId==='local-gguf'){if(!callLocal)throw fail('Runtime local multimodal indisponível.',503);const response=await callLocal.chat(payload);content=response.choices?.[0]?.message?.content;}
      else{const response=await callProvider(providerId,'/v1/chat/completions','POST',{...payload,response_format:{type:'json_object'}});if(!response.ok)throw fail('Provedor recusou o planejamento (HTTP '+response.status+').',502);content=response.body?.choices?.[0]?.message?.content??response.body?.content?.[0]?.text??response.body?.candidates?.[0]?.content?.parts?.[0]?.text;}
      if(!content) throw fail('Resposta do provedor sem conteúdo JSON.',502);
      return validateEditPlan(content,sequence);
    },
    async analyzeShorts({providerId,model,transcript}) {
      if(!['openai','openai-compatible','local-gguf'].includes(providerId)) throw fail('Selecione um provedor de linguagem habilitado.');
      if(typeof transcript!=='string'||transcript.trim().length<30||transcript.length>30000) throw fail('Informe uma transcrição com timestamps (30 a 30.000 caracteres).');
      const system='Analise a transcrição com timestamps e retorne SOMENTE JSON válido: {"highlights":[{"title":"...","startSeconds":12,"endSeconds":42,"score":0-100,"hook":"...","reason":"..."}]}. Gere no máximo 12 momentos de 15 a 90 segundos. Use apenas timestamps presentes ou interpolação conservadora entre timestamps próximos. Não invente timestamps fora do intervalo observado. Score mede força narrativa do trecho, não prevê viralização real. Prefira trechos com contexto completo, gancho, conflito, revelação, opinião ou conclusão.';
      const payload={model:String(model||'').slice(0,200),temperature:0.2,maxTokens:4096,messages:[{role:'system',content:system},{role:'user',content:transcript}]};
      let content;
      if(providerId==='local-gguf'){if(!callLocal)throw fail('Runtime local multimodal indisponível.',503);const response=await callLocal.chat(payload);content=response.choices?.[0]?.message?.content;}
      else{const response=await callProvider(providerId,'/v1/chat/completions','POST',{...payload,response_format:{type:'json_object'}});if(!response.ok)throw fail('Provedor recusou a análise de Shorts (HTTP '+response.status+').',502);content=response.body?.choices?.[0]?.message?.content;}
      if(!content) throw fail('Resposta do provedor sem conteúdo JSON.',502);
      const parsed=extractJson(content);
      if(!Array.isArray(parsed.highlights)) throw fail('A resposta não contém a lista de momentos.',502);
      const highlights=parsed.highlights.slice(0,12).map(item=>{
        const startSeconds=clamp(item.startSeconds,0,86400),endSeconds=clamp(item.endSeconds,0,86400);
        if(endSeconds<=startSeconds||endSeconds-startSeconds<5) throw fail('Um momento sugerido possui intervalo inválido.',502);
        return {title:String(item.title||'Momento').slice(0,120),startSeconds,endSeconds,score:clamp(item.score,0,100),hook:String(item.hook||'').slice(0,240),reason:String(item.reason||'').slice(0,400)};
      });
      return {highlights};
    }
  };
}

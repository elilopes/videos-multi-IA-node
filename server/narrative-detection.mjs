const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const strings=v=>Array.isArray(v)?v.filter(x=>typeof x==='string').map(x=>x.trim()).filter(Boolean).slice(0,12):[];
const SUPPORTED=new Set(['openai','gemini','claude','openai-compatible']);
function parseObject(value){const text=String(value||'').trim(),start=text.indexOf('{'),end=text.lastIndexOf('}');if(start<0||end<start)throw fail('A IA não retornou JSON válido.',502);try{return JSON.parse(text.slice(start,end+1));}catch{throw fail('A IA retornou JSON malformado.',502);}}
async function callStructured(callProvider,selection,system,input){
 const {providerId,model}=selection;if(!SUPPORTED.has(providerId))throw fail('Provedor incompatível. Configure um endpoint OpenAI-compatible para modelos personalizados.',400);
 let endpoint,body,extract;
 if(providerId==='openai'||providerId==='openai-compatible'){endpoint='/v1/chat/completions';body={model,messages:[{role:'system',content:system},{role:'user',content:JSON.stringify(input)}],temperature:0.1,response_format:{type:'json_object'}};extract=r=>r.body?.choices?.[0]?.message?.content||r.body?.choices?.[0]?.text||'';}
 else if(providerId==='claude'){endpoint='/v1/messages';body={model,max_tokens:3000,temperature:0.1,system,messages:[{role:'user',content:JSON.stringify(input)}]};extract=r=>(r.body?.content||[]).map(x=>x.text||'').join('\n');}
 else{endpoint='/v1beta/models/'+encodeURIComponent(model)+':generateContent';body={systemInstruction:{parts:[{text:system}]},contents:[{role:'user',parts:[{text:JSON.stringify(input)}]}],generationConfig:{temperature:0.1,responseMimeType:'application/json'}};extract=r=>(r.body?.candidates?.[0]?.content?.parts||[]).map(x=>x.text||'').join('\n');}
 let response=await callProvider(providerId,endpoint,'POST',body);if(!response?.ok&&providerId==='openai-compatible'&&[400,422].includes(response.status)){const compatibleBody={...body};delete compatibleBody.response_format;response=await callProvider(providerId,endpoint,'POST',compatibleBody);}if(!response?.ok)throw fail('Falha no provedor '+providerId+' (HTTP '+(response?.status||'desconhecido')+').',502);return parseObject(extract(response));
}
const validSelection=v=>v&&typeof v==='object'&&SUPPORTED.has(v.providerId)&&typeof v.model==='string'&&v.model.trim()&&v.model.length<=200;
export function createNarrativeDetectionService({callProvider,projectData}){
 return async({projectId,conversationId,providerId='openai',model='gpt-4o-mini',fallbacks=[],messages=[]})=>{
  if(!/^[a-zA-Z0-9_-]{1,128}$/.test(projectId||''))throw fail('projectId inválido.');
  const sourceMessages=(Array.isArray(messages)?messages:[]).slice(-16).filter(m=>m&&['user','assistant'].includes(m.role)&&typeof m.content==='string').map(m=>({id:String(m.id||''),role:m.role,content:m.content.slice(0,5000),createdAt:m.createdAt||''})).filter(m=>m.id&&m.content.trim());
  if(!sourceMessages.length)return {projectId,conversationId,suggestions:[],providerUsed:null,attempts:[]};
  const snapshot=projectData.snapshot(projectId),characters=(snapshot.collections.characters||[]).map(c=>({id:c.id,name:c.name,appearance:c.appearance||c.visualIdentity||'',bodyDescription:c.bodyDescription||'',wardrobe:c.wardrobe||'',personality:c.personality||'',behavior:c.behavior||'',evolution:c.evolution||'',continuityNotes:c.continuityNotes||''}));
  if(!characters.length)return {projectId,conversationId,suggestions:[],providerUsed:null,attempts:[]};
  const system='Detecte somente acontecimentos novos, explícitos e relevantes nas mensagens. Associe cada sugestão a personagem existente e IDs exatos das mensagens de evidência. Separe narrativeEvents (fatos, relações e evolução psicológica), temporaryVisualChanges (estado temporário, ferimentos, sujeira, iluminação ou figurino episódico) e permanentIdentityChanges (mudança permanente explicitamente solicitada de identidade visual ou traço persistente). Nunca transforme cena, roupa momentânea, pose ou ferimento em identidade permanente. proposedIdentity aceita somente appearance, bodyDescription, wardrobe, personality, behavior, e só campos explicitamente solicitados. Ignore hipóteses, brainstorm rejeitado e ideias condicionais. Não invente fatos. Se não houver mudança relevante, retorne lista vazia. Cada evidência deve ter messageId, role e excerpt literal curto. Retorne JSON: {suggestions:[{characterId,summary,narrativeEvents,temporaryVisualChanges,permanentIdentityChanges,proposedIdentity,confidence,evidenceMessageIds,evidence}]}';
  const selections=[{providerId,model},...(Array.isArray(fallbacks)?fallbacks:[])].filter(validSelection),unique=selections.filter((v,i,a)=>a.findIndex(x=>x.providerId===v.providerId&&x.model===v.model)===i).slice(0,4);
  if(!unique.length)throw fail('Configure um provedor e modelo compatíveis para a detecção narrativa.');
  let result,providerUsed=null;const attempts=[];
  for(const selection of unique){try{result=await callStructured(callProvider,selection,system,{characters,messages:sourceMessages});providerUsed=selection;attempts.push({providerId:selection.providerId,model:selection.model,status:'success'});break;}catch(error){attempts.push({providerId:selection.providerId,model:selection.model,status:'failed',message:String(error?.message||error).slice(0,300)});}}
  if(!result)throw fail('Todos os modelos selecionados falharam na detecção narrativa: '+attempts.map(a=>a.providerId+' ('+a.message+')').join('; '),502);
  const allowed=new Set(characters.map(c=>c.id)),sourceById=new Map(sourceMessages.map(m=>[m.id,m]));
  const suggestions=(Array.isArray(result.suggestions)?result.suggestions:[]).filter(s=>allowed.has(s.characterId)).map(s=>{
   const supplied=Array.isArray(s.evidence)?s.evidence:[],evidenceMessageIds=[...new Set((Array.isArray(s.evidenceMessageIds)?s.evidenceMessageIds:[]).filter(id=>sourceById.has(id)).concat(supplied.filter(e=>sourceById.has(e.messageId)).map(e=>e.messageId)))];
   const evidence=evidenceMessageIds.map(messageId=>{const source=sourceById.get(messageId),candidate=String(supplied.find(e=>e.messageId===messageId)?.excerpt||'').trim();return {messageId,role:source.role,excerpt:candidate&&source.content.includes(candidate)?candidate:source.content.slice(0,400)};});
   const proposedIdentity={};for(const key of ['appearance','bodyDescription','wardrobe','personality','behavior'])if(typeof s.proposedIdentity?.[key]==='string'&&s.proposedIdentity[key].trim())proposedIdentity[key]=s.proposedIdentity[key].trim().slice(0,2000);
   return {characterId:s.characterId,characterName:characters.find(c=>c.id===s.characterId).name,summary:String(s.summary||'').slice(0,1200),narrativeEvents:strings(s.narrativeEvents),temporaryVisualChanges:strings(s.temporaryVisualChanges),permanentIdentityChanges:strings(s.permanentIdentityChanges),proposedIdentity,confidence:Math.max(0,Math.min(1,Number(s.confidence)||0)),evidenceMessageIds,evidence};
  }).filter(s=>s.evidenceMessageIds.length&&(s.narrativeEvents.length||s.temporaryVisualChanges.length||s.permanentIdentityChanges.length));
  return {projectId,conversationId,suggestions,providerUsed,attempts,createdAt:new Date().toISOString()};
 };
}

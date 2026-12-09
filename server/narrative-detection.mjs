const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const parse=value=>{const text=String(value||'').replace(/^\x60\x60\x60(?:json)?/i,'').replace(/\x60\x60\x60$/,'').trim();const a=text.indexOf('{'),b=text.lastIndexOf('}');if(a<0||b<a)throw fail('A IA não retornou JSON válido.',502);return JSON.parse(text.slice(a,b+1));};
async function callStructured(callProvider,providerId,model,system,input){
 let raw='';
 if(providerId==='openai'){const r=await callProvider('openai','/v1/chat/completions','POST',{model,messages:[{role:'system',content:system},{role:'user',content:JSON.stringify(input)}],temperature:0.1,response_format:{type:'json_object'}});if(!r.ok)throw fail('OpenAI HTTP '+r.status,502);raw=r.body?.choices?.[0]?.message?.content||'';}
 else if(providerId==='claude'){const r=await callProvider('claude','/v1/messages','POST',{model,max_tokens:3000,temperature:0.1,system,messages:[{role:'user',content:JSON.stringify(input)}]});if(!r.ok)throw fail('Claude HTTP '+r.status,502);raw=(r.body?.content||[]).map(x=>x.text||'').join('\n');}
 else {const r=await callProvider('gemini','/v1beta/models/'+encodeURIComponent(model)+':generateContent','POST',{systemInstruction:{parts:[{text:system}]},contents:[{role:'user',parts:[{text:JSON.stringify(input)}]}],generationConfig:{temperature:0.1,responseMimeType:'application/json'}});if(!r.ok)throw fail('Gemini HTTP '+r.status,502);raw=r.body?.candidates?.[0]?.content?.parts?.map(x=>x.text||'').join('\n')||'';}
 const text=String(raw).trim();const a=text.indexOf('{'),b=text.lastIndexOf('}');if(a<0||b<a)throw fail('A IA não retornou JSON válido.',502);return JSON.parse(text.slice(a,b+1));
}
const strings=v=>Array.isArray(v)?v.filter(x=>typeof x==='string').map(x=>x.trim()).filter(Boolean).slice(0,12):[];
export function createNarrativeDetectionService({callProvider,projectData}){
 return async({projectId,conversationId,providerId='openai',model='gpt-4o-mini',messages=[]})=>{
  if(!['openai','gemini','claude'].includes(providerId))throw fail('Provedor de análise inválido.');
  if(!/^[a-zA-Z0-9_-]{1,128}$/.test(projectId||''))throw fail('projectId inválido.');
  const sourceMessages=(Array.isArray(messages)?messages:[]).slice(-16).filter(m=>m&&['user','assistant'].includes(m.role)&&typeof m.content==='string').map(m=>({id:String(m.id||''),role:m.role,content:m.content.slice(0,5000),createdAt:m.createdAt||''})).filter(m=>m.id&&m.content.trim());
  if(!sourceMessages.length)return {projectId,conversationId,suggestions:[]};
  const snapshot=projectData.snapshot(projectId);
  const characters=(snapshot.collections.characters||[]).map(c=>({id:c.id,name:c.name,appearance:c.appearance||c.visualIdentity||'',bodyDescription:c.bodyDescription||'',wardrobe:c.wardrobe||'',personality:c.personality||'',behavior:c.behavior||'',evolution:c.evolution||'',continuityNotes:c.continuityNotes||''}));
  if(!characters.length)return {projectId,conversationId,suggestions:[]};
  const system='Detecte somente acontecimentos novos, explícitos e relevantes nas mensagens. Associe cada sugestão a personagem existente e IDs exatos das mensagens de evidência. Separe narrativeEvents (fatos, relações e evolução psicológica), temporaryVisualChanges (estado temporário, ferimentos, sujeira, iluminação ou figurino episódico) e permanentIdentityChanges (mudança permanente explicitamente solicitada de identidade visual ou traço persistente). Nunca transforme cena, roupa momentânea, pose ou ferimento em identidade permanente. proposedIdentity aceita somente appearance, bodyDescription, wardrobe, personality, behavior, e só campos explicitamente solicitados. Ignore hipóteses, brainstorm rejeitado e ideias condicionais. Não invente fatos. Se não houver mudança relevante, retorne lista vazia. Cada evidência deve ter messageId, role e excerpt literal curto. Retorne JSON: {suggestions:[{characterId,summary,narrativeEvents,temporaryVisualChanges,permanentIdentityChanges,proposedIdentity,confidence,evidenceMessageIds,evidence}]}';
  const result=await callStructured(callProvider,providerId,model,system,{characters,messages:sourceMessages});
  const allowed=new Set(characters.map(c=>c.id)),sourceById=new Map(sourceMessages.map(m=>[m.id,m]));
  const suggestions=(Array.isArray(result.suggestions)?result.suggestions:[]).filter(s=>allowed.has(s.characterId)).map(s=>{
   const supplied=Array.isArray(s.evidence)?s.evidence:[];
   const evidenceMessageIds=[...new Set((Array.isArray(s.evidenceMessageIds)?s.evidenceMessageIds:[]).filter(id=>sourceById.has(id)).concat(supplied.filter(e=>sourceById.has(e.messageId)).map(e=>e.messageId)))];
   const evidence=evidenceMessageIds.map(messageId=>{const source=sourceById.get(messageId),candidate=String(supplied.find(e=>e.messageId===messageId)?.excerpt||'').trim();const excerpt=candidate&&source.content.includes(candidate)?candidate:source.content.slice(0,400);return {messageId,role:source.role,excerpt};});
   const proposedIdentity={};for(const key of ['appearance','bodyDescription','wardrobe','personality','behavior'])if(typeof s.proposedIdentity?.[key]==='string'&&s.proposedIdentity[key].trim())proposedIdentity[key]=s.proposedIdentity[key].trim().slice(0,2000);
   return {characterId:s.characterId,characterName:characters.find(c=>c.id===s.characterId).name,summary:String(s.summary||'').slice(0,1200),narrativeEvents:strings(s.narrativeEvents),temporaryVisualChanges:strings(s.temporaryVisualChanges),permanentIdentityChanges:strings(s.permanentIdentityChanges),proposedIdentity,confidence:Math.max(0,Math.min(1,Number(s.confidence)||0)),evidenceMessageIds,evidence};
  }).filter(s=>s.evidenceMessageIds.length&&(s.narrativeEvents.length||s.temporaryVisualChanges.length||s.permanentIdentityChanges.length));
  return {projectId,conversationId,suggestions,createdAt:new Date().toISOString()};
 };
}

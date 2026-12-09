import { invoke } from '@tauri-apps/api/core';
type ProviderId='openai'|'gemini'|'claude';
type SourceMessage={id:string;role:'user'|'assistant';content:string;createdAt?:string};
type CharacterInput={id:string;name:string;appearance?:string;visualIdentity?:string;bodyDescription?:string;wardrobe?:string;personality?:string;behavior?:string;evolution?:string;continuityNotes?:string};
const system='Detecte somente acontecimentos novos, explícitos e relevantes nas mensagens. Associe cada sugestão a personagem existente e IDs exatos das mensagens de evidência. Separe narrativeEvents (fatos, relações e evolução psicológica), temporaryVisualChanges (estado temporário, ferimentos, sujeira, iluminação ou figurino episódico) e permanentIdentityChanges (mudança permanente explicitamente solicitada de identidade visual ou traço persistente). Nunca transforme cena, roupa momentânea, pose ou ferimento em identidade permanente. proposedIdentity aceita somente appearance, bodyDescription, wardrobe, personality, behavior, e só campos explicitamente solicitados. Ignore hipóteses, brainstorm rejeitado e ideias condicionais. Não invente fatos. Se não houver mudança relevante, retorne lista vazia. Cada evidência deve ter messageId, role e excerpt literal curto. Retorne JSON: {suggestions:[{characterId,summary,narrativeEvents,temporaryVisualChanges,permanentIdentityChanges,proposedIdentity,confidence,evidenceMessageIds,evidence}]}';
const strings=(v:unknown)=>Array.isArray(v)?v.filter((x):x is string=>typeof x==='string').map(x=>x.trim()).filter(Boolean).slice(0,12):[];
export async function detectNarrativeChangesNative({providerId,model,characters,messages}:{providerId:ProviderId;model:string;characters:CharacterInput[];messages:SourceMessage[]}){
 let baseUrl='',endpoint='',authMode='bearer',body:any;
 const input=JSON.stringify({characters:characters.map(c=>({id:c.id,name:c.name,appearance:c.appearance||c.visualIdentity||'',bodyDescription:c.bodyDescription||'',wardrobe:c.wardrobe||'',personality:c.personality||'',behavior:c.behavior||'',evolution:c.evolution||'',continuityNotes:c.continuityNotes||''})),messages:messages.slice(-16).map(m=>({...m,content:m.content.slice(0,5000)}))});
 if(providerId==='openai'){baseUrl='https://api.openai.com';endpoint='/v1/chat/completions';body={model,messages:[{role:'system',content:system},{role:'user',content:input}],temperature:0.1,response_format:{type:'json_object'}};}
 else if(providerId==='claude'){baseUrl='https://api.anthropic.com';endpoint='/v1/messages';authMode='x-api-key';body={model,max_tokens:3000,temperature:0.1,system,messages:[{role:'user',content:input}]};}
 else{baseUrl='https://generativelanguage.googleapis.com';endpoint='/v1beta/models/'+encodeURIComponent(model)+':generateContent';authMode='x-goog-api-key';body={systemInstruction:{parts:[{text:system}]},contents:[{role:'user',parts:[{text:input}]}],generationConfig:{temperature:0.1,responseMimeType:'application/json'}};}
 const native=await invoke<{status:number;ok:boolean;body:string}>('secure_provider_request',{providerId,baseUrl,endpoint,method:'POST',authMode,body});
 const response=JSON.parse(native.body||'{}');if(!native.ok)throw new Error(response.error?.message||response.message||'Falha na detecção narrativa (HTTP '+native.status+').');
 let raw='';if(providerId==='openai')raw=response.choices?.[0]?.message?.content||'';else if(providerId==='claude')raw=(response.content||[]).map((p:any)=>p.text||'').join('\n');else raw=(response.candidates?.[0]?.content?.parts||[]).map((p:any)=>p.text||'').join('\n');
 const text=String(raw).trim(),start=text.indexOf('{'),end=text.lastIndexOf('}');if(start<0||end<start)throw new Error('A IA não retornou JSON válido para a memória narrativa.');
 const parsed=JSON.parse(text.slice(start,end+1)),validCharacters=new Set(characters.map(c=>c.id));
 const sourceById=new Map<string,SourceMessage>(messages.map(m=>[m.id,m] as const));
 const suggestions=(Array.isArray(parsed.suggestions)?parsed.suggestions:[]).filter((s:any)=>validCharacters.has(s.characterId)).map((s:any)=>{
  const supplied=Array.isArray(s.evidence)?s.evidence:[];
  const modelIds:string[]=Array.isArray(s.evidenceMessageIds)?s.evidenceMessageIds.filter((id:unknown):id is string=>typeof id==='string'):[];
  const suppliedIds:string[]=supplied.filter((e:any)=>typeof e.messageId==='string'&&sourceById.has(e.messageId)).map((e:any)=>e.messageId as string);
  const evidenceMessageIds:string[]=[...new Set<string>(modelIds.filter(id=>sourceById.has(id)).concat(suppliedIds))];
  const evidence=evidenceMessageIds.map(messageId=>{const source=sourceById.get(messageId)!,candidate=String(supplied.find((e:any)=>e.messageId===messageId)?.excerpt||'').trim();const excerpt=candidate&&source.content.includes(candidate)?candidate:source.content.slice(0,400);return {messageId,role:source.role,excerpt};});
  const proposedIdentity:Record<string,string>={};for(const key of ['appearance','bodyDescription','wardrobe','personality','behavior'])if(typeof s.proposedIdentity?.[key]==='string'&&s.proposedIdentity[key].trim())proposedIdentity[key]=s.proposedIdentity[key].trim().slice(0,2000);
  return {characterId:s.characterId,characterName:characters.find(c=>c.id===s.characterId)?.name||'Personagem',summary:String(s.summary||'').slice(0,1200),narrativeEvents:strings(s.narrativeEvents),temporaryVisualChanges:strings(s.temporaryVisualChanges),permanentIdentityChanges:strings(s.permanentIdentityChanges),proposedIdentity,confidence:Math.max(0,Math.min(1,Number(s.confidence)||0)),evidenceMessageIds,evidence};
 }).filter((s:any)=>s.evidenceMessageIds.length&&(s.narrativeEvents.length||s.temporaryVisualChanges.length||s.permanentIdentityChanges.length));
 return {suggestions};
}

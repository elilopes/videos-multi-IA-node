import { useEffect, useState } from 'react';
import { db, makeId, now } from '../lib/db';
import type { Character } from '../lib/types';
import { hydrateProjectSnapshot, recordProjectEvent, syncProjectSnapshot } from '../lib/project-sync';

type ApprovalState='pending'|'approved'|'rejected'|'not-applicable';
type Suggestion={id:string;projectId:string;conversationId:string;characterId:string;characterName:string;status:'pending'|'approved'|'rejected';narrativeStatus?:ApprovalState;visualStatus?:ApprovalState;summary:string;narrativeEvents:string[];temporaryVisualChanges:string[];permanentIdentityChanges:string[];proposedIdentity:Record<string,string>;confidence:number;evidenceMessageIds:string[];evidence:{messageId:string;role:string;excerpt:string}[];createdAt:string};
type Version={id:string;projectId:string;characterId:string;version:number;changeType:'narrative'|'visual-identity'|'reference-image'|'revert';title:string;before:Record<string,any>;after:Record<string,any>;evidenceMessageIds:string[];evidence:{messageId:string;role:string;excerpt:string}[];sourceSuggestionId?:string;revertsVersionId?:string;createdAt:string};
const append=(base:string,items:string[],prefix='')=>[base,...items.map(x=>prefix+x)].filter(Boolean).join('\n');
const readImage=(file:File)=>new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>typeof reader.result==='string'?resolve(reader.result):reject(new Error('Imagem inválida.'));reader.onerror=()=>reject(new Error('Falha ao ler imagem.'));reader.readAsDataURL(file);});
const previewImage=(source:string)=>new Promise<string|undefined>(resolve=>{
 const image=new Image();
 image.onload=()=>{try{const max=640,scale=Math.min(1,max/Math.max(image.naturalWidth||image.width,image.naturalHeight||image.height));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round((image.naturalWidth||image.width)*scale));canvas.height=Math.max(1,Math.round((image.naturalHeight||image.height)*scale));const context=canvas.getContext('2d');if(!context)return resolve(undefined);context.drawImage(image,0,0,canvas.width,canvas.height);resolve(canvas.toDataURL('image/jpeg',0.78));}catch{resolve(undefined);}};
 image.onerror=()=>resolve(undefined);
 image.src=source;
});
const versionSnapshot=async(character:Character)=>{
 const snapshot={...character};
 if(snapshot.referenceImage)snapshot.referenceImage=await previewImage(snapshot.referenceImage);
 if(Array.isArray(snapshot.referenceImages))snapshot.referenceImages=(await Promise.all(snapshot.referenceImages.map(previewImage))).filter((value):value is string=>Boolean(value));
 return snapshot;
};
export default function CharacterMemoryPanel({projectId,characters,onNotice,onRefresh}:{projectId:string;characters:Character[];onNotice:(message:string)=>void;onRefresh:()=>Promise<void>}){
 const [suggestions,setSuggestions]=useState<Suggestion[]>([]);
 const [versions,setVersions]=useState<Version[]>([]);
 const [busy,setBusy]=useState('');
 const [selectedCompare,setSelectedCompare]=useState<Record<string,string>>({});
 const [pendingVisualApprovalId,setPendingVisualApprovalId]=useState('');
 const [pendingRevertVersionId,setPendingRevertVersionId]=useState('');
 const refreshHistory=async()=>{
  await hydrateProjectSnapshot(projectId).catch(()=>{});
  const [pending,history]=await Promise.all([db.narrativeSuggestions.where('projectId').equals(projectId).toArray(),db.characterVersions.where('projectId').equals(projectId).toArray()]);
  setSuggestions(pending.filter(s=>s.status==='pending').sort((a,b)=>b.createdAt.localeCompare(a.createdAt)));
  setVersions(history.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)));
 };
 useEffect(()=>{void refreshHistory();},[projectId]);
 const getCharacter=(id:string)=>characters.find(c=>c.id===id);
 const makeVersion=async(character:Character,after:Character,changeType:Version['changeType'],title:string,evidenceMessageIds:string[]=[],evidence:Version['evidence']=[],sourceSuggestionId?:string,revertsVersionId?:string)=>{
  const beforeSnapshot=await versionSnapshot(character),afterSnapshot=await versionSnapshot(after);
  let versionRecord:Version|undefined;
  await db.transaction('rw',db.characters,db.characterVersions,db.narrativeSuggestions,async()=>{
   const current=await db.characters.get(character.id);
   if(!current||current.projectId!==projectId)throw new Error('O personagem não existe mais neste projeto.');
   const history=await db.characterVersions.where('characterId').equals(character.id).toArray();
   const existing=sourceSuggestionId?history.find(v=>v.sourceSuggestionId===sourceSuggestionId&&v.changeType===changeType):undefined;
   if(existing)versionRecord=existing;
   else{
    if(current.updatedAt!==character.updatedAt)throw new Error('O personagem foi alterado em outra operação. Atualize o histórico antes de aprovar novamente.');
    const version=(history.reduce((n,v)=>Math.max(n,v.version),0)||0)+1;
    versionRecord={id:makeId(),projectId,characterId:character.id,version,changeType,title,before:beforeSnapshot,after:afterSnapshot,evidenceMessageIds,evidence,sourceSuggestionId,revertsVersionId,createdAt:now()};
    await db.characters.put(after);
    await db.characterVersions.add(versionRecord);
   }
   if(sourceSuggestionId){
    const suggestion=await db.narrativeSuggestions.get(sourceSuggestionId);
    if(suggestion){
     const next={...suggestion,...(changeType==='narrative'?{narrativeStatus:'approved' as const}:{visualStatus:'approved' as const}),updatedAt:now()};
     const narrativeStatus=next.narrativeStatus||((next.narrativeEvents.length||next.temporaryVisualChanges.length)?'pending':'not-applicable');
     const visualStatus=next.visualStatus||(next.permanentIdentityChanges.length?'pending':'not-applicable');
     next.status=(narrativeStatus==='pending'||visualStatus==='pending')?'pending':(narrativeStatus==='rejected'&&visualStatus==='rejected'?'rejected':'approved');
     await db.narrativeSuggestions.put(next);
    }
   }
  });
  await syncProjectSnapshot(projectId);
  await recordProjectEvent({id:makeId(),projectId,type:'character.version.created',title,description:'Versão '+versionRecord!.version+' · '+changeType,entityId:character.id,entityType:'character',createdAt:now(),metadata:{version:versionRecord!.version,changeType,evidenceMessageIds,sourceSuggestionId,revertsVersionId}});
  await refreshHistory();
 };
 const updateSuggestion=async(s:Suggestion,patch:Partial<Suggestion>)=>{
  const current=await db.narrativeSuggestions.get(s.id)||s;
  const next={...current,...patch,updatedAt:now()};
  const n=next.narrativeStatus||((next.narrativeEvents.length||next.temporaryVisualChanges.length)?'pending':'not-applicable');
  const v=next.visualStatus||((next.permanentIdentityChanges.length)?'pending':'not-applicable');
  next.status=(n==='pending'||v==='pending')?'pending':(n==='rejected'&&v==='rejected'?'rejected':'approved');
  await db.narrativeSuggestions.put(next);await syncProjectSnapshot(projectId);await refreshHistory();
 };
 const approveNarrative=async(s:Suggestion)=>{
  const character=getCharacter(s.characterId);if(!character){onNotice('Personagem não encontrado.');return;}
  setBusy(s.id);
  try{
   const after={...character,evolution:append(character.evolution||'',s.narrativeEvents,'• '),temporaryVisualChanges:append(character.temporaryVisualChanges||'',s.temporaryVisualChanges,'• '),continuityNotes:append(character.continuityNotes||'',s.summary?[s.summary]:[],'Síntese narrativa: '),updatedAt:now()};
   await makeVersion(character,after,'narrative','Evolução narrativa aprovada: '+character.name,s.evidenceMessageIds,s.evidence,s.id);
   await onRefresh();onNotice('Evolução narrativa aprovada. A identidade visual permanente não foi alterada.');
  }catch(e){onNotice(e instanceof Error?e.message:'Falha ao aprovar evolução narrativa.');}finally{setBusy('');}
 };
 const approveVisual=async(s:Suggestion)=>{
  const character=getCharacter(s.characterId);if(!character){onNotice('Personagem não encontrado.');return;}
  if(!Object.keys(s.proposedIdentity||{}).length){onNotice('A IA não forneceu campos concretos de identidade para aplicar. Revise a evidência e edite o personagem manualmente.');return;}
  setPendingVisualApprovalId('');
  setBusy(s.id);
  try{
   const after={...character,...s.proposedIdentity,visualVersion:(character.visualVersion||1)+1,updatedAt:now()};
   await makeVersion(character,after,'visual-identity','Identidade visual aprovada: '+character.name,s.evidenceMessageIds,s.evidence,s.id);
   await onRefresh();onNotice('Nova versão da identidade visual aprovada e registrada.');
  }catch(e){onNotice(e instanceof Error?e.message:'Falha ao aprovar identidade visual.');}finally{setBusy('');}
 };
 const reject=async(s:Suggestion)=>{
  await updateSuggestion(s,{status:'rejected',narrativeStatus:s.narrativeStatus==='pending'?'rejected':s.narrativeStatus,visualStatus:s.visualStatus==='pending'?'rejected':s.visualStatus});
  onNotice('Sugestão recusada. Nenhuma alteração foi aplicada.');
 };
 const uploadReference=async(character:Character,file?:File)=>{
  if(!file)return;
  if(!file.type.startsWith('image/')||file.size>8*1024*1024){onNotice('Selecione uma imagem válida de até 8 MB.');return;}
  setBusy(character.id);
  try{
   const referenceImage=await readImage(file);
   const referencePreviews=await Promise.all([...(character.referenceImages||[]).slice(-2),referenceImage].map(previewImage));
   const after={...character,referenceImage,referenceImageUpdatedAt:now(),referenceImages:referencePreviews.filter((value):value is string=>Boolean(value)).slice(-3),visualVersion:(character.visualVersion||1)+1,updatedAt:now()};
   await makeVersion(character,after,'reference-image','Imagem de referência atualizada: '+character.name);
   await onRefresh();await refreshHistory();onNotice('Imagem de referência versionada. A imagem anterior permanece no histórico.');
  }catch(e){onNotice(e instanceof Error?e.message:'Falha ao versionar imagem.');}finally{setBusy('');}
 };
 const revert=async(version:Version)=>{
  const character=getCharacter(version.characterId);if(!character)return;
  setPendingRevertVersionId('');
  setBusy(version.id);
  try{
   const restored={...character,...version.before,id:character.id,projectId:character.projectId,visualVersion:Math.max(character.visualVersion||1,version.before.visualVersion||1)+1,updatedAt:now()};
   await makeVersion(character,restored,'revert','Reversão de '+character.name+' para antes da versão '+version.version,version.evidenceMessageIds,version.evidence,undefined,version.id);
   await onRefresh();await refreshHistory();onNotice('Versão revertida. A reversão também foi registrada como nova versão.');
  }catch(e){onNotice(e instanceof Error?e.message:'Falha ao reverter versão.');}finally{setBusy('');}
 };
 const statusLabel=(s:ApprovalState)=>s==='approved'?'Aprovado':s==='rejected'?'Recusado':s==='not-applicable'?'Não aplicável':'Pendente';
 return <section className="section-block">
  <div className="section-heading"><div><h2>Memória narrativa e continuidade visual</h2><p>As conversas são analisadas automaticamente. Toda alteração fica pendente até aprovação explícita; evolução narrativa e identidade visual são aprovadas separadamente.</p></div><span className="status-pill">{suggestions.length} pendentes</span></div>
  {suggestions.length===0?<p className="planner-note">Nenhuma alteração aguardando revisão. Novos acontecimentos relevantes serão detectados após as respostas da IA no chat Web.</p>:suggestions.map(s=><article className="conversation-row" key={s.id}><div className="memory-suggestion">
   <strong>{s.characterName}</strong><small>{new Date(s.createdAt).toLocaleString('pt-BR')} · confiança indicativa {Math.round(s.confidence*100)}%</small>
   <p>{s.summary}</p>
   {s.narrativeEvents.length>0&&<p><b>Evolução narrativa:</b> {s.narrativeEvents.join(' · ')}</p>}
   {s.temporaryVisualChanges.length>0&&<p><b>Alterações visuais temporárias:</b> {s.temporaryVisualChanges.join(' · ')}</p>}
   {s.permanentIdentityChanges.length>0&&<p><b>Identidade permanente sugerida:</b> {s.permanentIdentityChanges.join(' · ')}</p>}
   {s.evidence.length>0&&<details><summary>Evidências e mensagens de origem ({s.evidence.length})</summary>{s.evidence.map(e=><blockquote key={e.messageId}><small>{e.role==='user'?'Usuário':'Assistente'} · mensagem {e.messageId}</small><p>{e.excerpt}</p></blockquote>)}</details>}
   <small>Estado narrativo: {statusLabel(s.narrativeStatus||((s.narrativeEvents.length||s.temporaryVisualChanges.length)?'pending':'not-applicable'))} · Estado visual: {statusLabel(s.visualStatus||(s.permanentIdentityChanges.length?'pending':'not-applicable'))}</small>
   <div className="context-inline-actions">
    {(s.narrativeStatus||((s.narrativeEvents.length||s.temporaryVisualChanges.length)?'pending':'not-applicable'))==='pending'&&<button className="primary-button" disabled={busy===s.id} onClick={()=>void approveNarrative(s)}>Aprovar evolução narrativa</button>}
    {(s.visualStatus||(s.permanentIdentityChanges.length?'pending':'not-applicable'))==='pending'&&(pendingVisualApprovalId===s.id?<><button className="primary-button" disabled={busy===s.id} onClick={()=>void approveVisual(s)}>Confirmar identidade permanente</button><button className="secondary-button" disabled={busy===s.id} onClick={()=>setPendingVisualApprovalId('')}>Cancelar</button></>:<button className="primary-button" disabled={busy===s.id} onClick={()=>setPendingVisualApprovalId(s.id)}>Aprovar identidade visual</button>)}
    <button className="secondary-button" disabled={busy===s.id} onClick={()=>void reject(s)}>Recusar</button>
   </div>
  </div></article>)}
  <div className="section-heading"><div><h3>Identidade visual e imagens de referência</h3><p>Atualizações de referência criam snapshots antes/depois. A versão anterior pode ser comparada e restaurada.</p></div></div>
  {characters.map(character=><article className="conversation-row" key={character.id}><div><strong>{character.name}</strong><small>Identidade visual v{character.visualVersion||1}</small><p>{character.appearance||character.visualIdentity||character.description}</p><label className="secondary-button">Versionar nova imagem<input type="file" accept="image/*" disabled={busy===character.id} style={{display:'none'}} onChange={e=>{const file=e.target.files?.[0];void uploadReference(character,file);e.currentTarget.value='';}}/></label></div>{character.referenceImage&&<img src={character.referenceImage} alt={'Referência visual atual de '+character.name} style={{width:96,height:96,objectFit:'cover',borderRadius:8}}/>}</article>)}
  <div className="section-heading"><div><h3>Histórico de versões</h3><p>Comparação visual e reversão não apagam versões anteriores.</p></div></div>
  {characters.map(character=>{
   const history=versions.filter(v=>v.characterId===character.id);
   if(!history.length)return null;
   const chosen=history.find(v=>v.id===selectedCompare[character.id])||history[0];
   return <article className="conversation-row" key={'history-'+character.id}><div className="memory-suggestion"><strong>{character.name} · {history.length} versões</strong><select value={chosen.id} onChange={e=>setSelectedCompare(x=>({...x,[character.id]:e.target.value}))}>{history.map(v=><option key={v.id} value={v.id}>v{v.version} · {v.changeType} · {new Date(v.createdAt).toLocaleString('pt-BR')}</option>)}</select>
    <div className="version-compare"><div><b>Antes</b>{chosen.before.referenceImage?<img src={chosen.before.referenceImage} alt="Imagem anterior" style={{width:'100%',maxWidth:220,maxHeight:220,objectFit:'contain'}}/>:<p>Sem imagem</p>}<small>{chosen.before.appearance||chosen.before.visualIdentity||'Identidade não registrada'}</small></div><div><b>Depois</b>{chosen.after.referenceImage?<img src={chosen.after.referenceImage} alt="Imagem posterior" style={{width:'100%',maxWidth:220,maxHeight:220,objectFit:'contain'}}/>:<p>Sem imagem</p>}<small>{chosen.after.appearance||chosen.after.visualIdentity||'Identidade não registrada'}</small></div></div>
    <p>{chosen.title}</p>{chosen.evidenceMessageIds.length>0&&<small>Mensagens de origem: {chosen.evidenceMessageIds.join(', ')}</small>}
    {pendingRevertVersionId===chosen.id?<div className="context-inline-actions"><button className="primary-button" disabled={busy===chosen.id} onClick={()=>void revert(chosen)}>Confirmar reversão para antes da v{chosen.version}</button><button className="secondary-button" disabled={busy===chosen.id} onClick={()=>setPendingRevertVersionId('')}>Cancelar</button></div>:<button className="secondary-button" disabled={busy===chosen.id||!chosen.before.id||history.some(item=>item.revertsVersionId===chosen.id)} onClick={()=>setPendingRevertVersionId(chosen.id)}>{!chosen.before.id?'Versão inicial · sem estado anterior':history.some(item=>item.revertsVersionId===chosen.id)?'Versão já revertida':'Reverter para estado anterior a esta versão'}</button>}
   </div></article>;
  })}
 </section>;
}

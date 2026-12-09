import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const contentOf=r=>[r.title,r.name,r.content,r.text,r.description,r.visualIdentity,r.synopsis,r.summary,r.promptText,r.filename,r.personality,r.appearance,r.wardrobe,r.evolution,r.continuityNotes,r.behavior,r.bodyDescription].filter(Boolean).join('\n').slice(0,24000);
const hash=v=>createHash('sha256').update(v).digest('hex');
const cosine=(a,b)=>{if(!Array.isArray(a)||!Array.isArray(b)||a.length!==b.length||!a.length)return 0;let d=0,x=0,y=0;for(let i=0;i<a.length;i++){d+=a[i]*b[i];x+=a[i]*a[i];y+=b[i]*b[i];}return x&&y?d/Math.sqrt(x*y):0;};
const clamp=(v,min=0,max=1)=>Math.max(min,Math.min(max,v));
const tokens=s=>String(s||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().match(/[\p{L}\p{N}_]{2,}/gu)||[];
const phrase=(q,s)=>{const n=String(q||'').trim().toLocaleLowerCase();return n.length>3&&String(s||'').toLocaleLowerCase().includes(n);};
export async function createVectorIndexService({indexPath,embed,embeddingModel='text-embedding-3-small',maxQueryCache=500}){
 let state={version:2,documents:{},queryCache:{}},recovery={recovered:false,corrupt:false,reason:null};
 const persist=async()=>{await fs.mkdir(path.dirname(indexPath),{recursive:true,mode:0o700});const tmp=indexPath+'.'+process.pid+'.'+randomUUID()+'.tmp';await fs.writeFile(tmp,JSON.stringify(state),{mode:0o600,flag:'wx'});await fs.rename(tmp,indexPath);await fs.chmod(indexPath,0o600).catch(()=>{});};
 try{
  const stored=JSON.parse(await fs.readFile(indexPath,'utf8'));
  if(stored&&[1,2].includes(stored.version)&&stored.documents&&typeof stored.documents==='object'){
   state={version:2,documents:stored.documents,queryCache:stored.queryCache&&typeof stored.queryCache==='object'?stored.queryCache:{}};
  }else throw new Error('schema');
 }catch(e){
  if(e.code!=='ENOENT'){
   recovery={recovered:true,corrupt:true,reason:'Índice inválido; arquivo original preservado para diagnóstico.'};
   try{await fs.rename(indexPath,indexPath+'.corrupt-'+Date.now());}catch{}
  }
 }
 let dirty=false;
 const getQueryVector=async query=>{
  const key=hash(embeddingModel+'\n'+String(query).trim().toLocaleLowerCase());
  const cached=state.queryCache[key];
  if(cached?.model===embeddingModel&&Array.isArray(cached.vector)){cached.usedAt=Date.now();return {vector:cached.vector,cached:true};}
  const result=await embed([query]);const vector=result?.[0];
  if(!Array.isArray(vector)||!vector.length||vector.some(v=>!Number.isFinite(v)))throw new Error('Embedding de consulta inválido.');
  state.queryCache[key]={model:embeddingModel,vector,usedAt:Date.now()};dirty=true;
  const keys=Object.keys(state.queryCache);
  if(keys.length>maxQueryCache){keys.sort((a,b)=>(state.queryCache[a].usedAt||0)-(state.queryCache[b].usedAt||0));for(const old of keys.slice(0,keys.length-maxQueryCache))delete state.queryCache[old];}
  return {vector,cached:false};
 };
 const indexProject=async(projectId,snapshot)=>{
  const entries=[];
  for(const [collection,records] of Object.entries(snapshot.collections||{}))for(const record of records||[]){
   if(!record||typeof record.id!=='string')continue;
   const content=contentOf(record);if(content.trim())entries.push({id:collection+':'+record.id,projectId,collection,recordId:record.id,content,hash:hash(content),record});
  }
  const present=new Set(entries.map(x=>x.id));let removed=0;
  for(const [id,doc] of Object.entries(state.documents))if(doc.projectId===projectId&&!present.has(id)){delete state.documents[id];removed++;dirty=true;}
  const pending=[];let unchanged=0;
  for(const item of entries){const old=state.documents[item.id];if(old?.hash===item.hash&&old.projectId===projectId&&old.model===embeddingModel)unchanged++;else pending.push(item);}
  let indexed=0,failed=0;
  for(let offset=0;offset<pending.length;offset+=64){
   const batch=pending.slice(offset,offset+64);
   try{const vectors=await embed(batch.map(x=>x.content));if(!Array.isArray(vectors)||vectors.length!==batch.length)throw new Error('Lote de embeddings incompleto.');
    batch.forEach((item,i)=>{const vector=vectors[i];if(!Array.isArray(vector)||!vector.length||vector.some(v=>!Number.isFinite(v)))throw new Error('Vetor inválido.');state.documents[item.id]={...item,vector,model:embeddingModel,indexedAt:new Date().toISOString()};indexed++;dirty=true;});
   }catch{failed+=batch.length;}
  }
  if(dirty){await persist();dirty=false;}
  recovery={...recovery,corrupt:false,reason:null};
  return {indexed,unchanged,failed,pending:failed,removed,recovered:recovery.recovered};
 };
 const removeRecords=async(projectId,collection,ids)=>{
  let removed=0;
  for(const id of ids||[]){const key=collection+':'+id;if(state.documents[key]?.projectId===projectId){delete state.documents[key];removed++;}}
  if(removed)await persist();return {removed};
 };
 const search=async(projectId,query,lexical,limit=14)=>{
  let qv=null,cacheHit=false;
  try{const cached=await getQueryVector(query);qv=cached.vector;cacheHit=cached.cached;}catch{}
  if(dirty){await persist();dirty=false;}
  const docs=qv?Object.values(state.documents).filter(d=>d.projectId===projectId&&d.model===embeddingModel).map(d=>({...d,semantic:cosine(qv,d.vector)})).filter(d=>d.semantic>0.08).sort((a,b)=>b.semantic-a.semantic).slice(0,Math.max(40,limit*5)):[];
  const candidates=new Map();
  const add=(key,hit,rank,source,semantic=0)=>{
   const item=candidates.get(key)||{collection:hit.collection,record:hit.record,rrf:0,sources:[],semantic:0,lexical:0};
   item.rrf+=1/(60+rank);item.sources.push(source);item.semantic=Math.max(item.semantic,semantic);
   if(source==='lexical')item.lexical=hit.relevance||0;
   candidates.set(key,item);
  };
  lexical.forEach((h,i)=>add(h.collection+':'+h.record.id,h,i+1,'lexical'));
  docs.forEach((h,i)=>add(h.id,{collection:h.collection,record:h.record||{id:h.recordId,title:h.content,content:h.content}},i+1,'vector',h.semantic));
  const qTerms=new Set(tokens(query));
  const ranked=[...candidates.values()].map(item=>{
   const body=contentOf(item.record),docTerms=tokens(body),overlap=qTerms.size?[...qTerms].filter(t=>docTerms.includes(t)).length/qTerms.size:0;
   const exact=phrase(query,[item.record.title,item.record.name,item.record.content,item.record.synopsis].filter(Boolean).join(' '))?1:0;
   const semantic=clamp(item.semantic),lex=clamp(item.lexical/(item.lexical+4)),fusion=clamp(item.rrf*61);
   const collectionBoost=({memories:0.035,characters:0.03,scenes:0.025,conversations:0.01,messages:0.005})[item.collection]||0;
   const rerank=0.55*semantic+0.22*lex+0.13*overlap+0.07*fusion+0.03*exact+collectionBoost;
   return {...item,relevance:rerank,rerank:{semantic,lexical:lex,termOverlap:overlap,exactPhrase:Boolean(exact)}};
  }).sort((a,b)=>b.relevance-a.relevance).slice(0,Math.max(1,Math.min(30,limit)));
  return {results:ranked,total:candidates.size,strategy:qv?'hybrid-semantic-rerank':'lexical-rerank-fallback',vectorAvailable:Boolean(qv),queryEmbeddingCached:cacheHit};
 };
 return {indexProject,removeRecords,search,stats:projectId=>{const docs=Object.values(state.documents).filter(d=>!projectId||d.projectId===projectId);return {documents:docs.length,models:[...new Set(docs.map(d=>d.model))],queryCacheEntries:Object.keys(state.queryCache).length,recovery};}};
}

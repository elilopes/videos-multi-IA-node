import { db } from './db';

export type ProjectSearchHit = { collection:string; record:Record<string,unknown>; relevance:number; semantic?:number; lexical?:number; matchedContent?:string; matchedChunks?:number; sources?:string[]; rerank?:{semantic:number;lexical:number;termOverlap:number;exactPhrase:boolean} };
const syncedSignatures=new Map<string,string>();
const signature=(value:unknown)=>{const source=JSON.stringify(value);let hash=2166136261;for(let i=0;i<source.length;i++){hash^=source.charCodeAt(i);hash=Math.imul(hash,16777619);}return (hash>>>0).toString(16);};

export type ProjectTimelineEvent = { id:string; projectId:string; type:string; title:string; description?:string; entityId?:string; entityType?:string; createdAt:string; metadata?:Record<string,unknown> };

async function request<T>(path:string, init?:RequestInit):Promise<T>{
  const response=await fetch(path,{...init,credentials:'same-origin',headers:{'content-type':'application/json',...(init?.headers||{})}});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error((data as any).error||'Backend de projetos indisponível (HTTP '+response.status+').');
  return data as T;
}

export async function syncProjectSnapshot(projectId:string){
  const [projects,conversations,messages,scenes,characters,narrativeSuggestions,characterVersions,videos,assets,memories,scripts,projectAssets,personas,crews,splitComparisons,agentRuns,productionSequences,timelineVersions]=await Promise.all([
    db.projects.where('id').equals(projectId).toArray(),
    db.conversations.where('projectId').equals(projectId).toArray(),
    db.messages.where('projectId').equals(projectId).toArray(),
    db.scenes.where('projectId').equals(projectId).toArray(),
    db.characters.where('projectId').equals(projectId).toArray(),
    db.narrativeSuggestions.where('projectId').equals(projectId).toArray(),
    db.characterVersions.where('projectId').equals(projectId).toArray(),
    db.videos.where('projectId').equals(projectId).toArray(),
    db.generatedAssets.where('projectId').equals(projectId).toArray(),
    db.contextMemories.where('projectId').equals(projectId).toArray(),
    db.scriptDocuments.where('projectId').equals(projectId).toArray(),
    db.projectAssets.where('projectId').equals(projectId).toArray(),
    db.personas.where('projectId').equals(projectId).toArray(),
    db.crews.where('projectId').equals(projectId).toArray(),
    db.splitComparisons.where('projectId').equals(projectId).toArray(),
    db.agentRuns.where('projectId').equals(projectId).toArray(),
    db.productionSequences.where('projectId').equals(projectId).toArray(),
    db.timelineVersions.where('projectId').equals(projectId).toArray()
  ]);
  const collections:Record<string,Array<any>>={projects,conversations,messages,scenes,characters,narrativeSuggestions,characterVersions,videos,assets:assets.map(asset=>{const metadata={...asset};delete metadata.blob;return metadata;}),memories,scripts,projectAssets,personas,crews,comparisons:splitComparisons,agentRuns,productionSequences,timelineVersions};
  let accepted=0;
  for(const [name,allRecords] of Object.entries(collections)){
    const currentIds=new Set(allRecords.map(record=>String(record.id)));
    const prefix=projectId+':'+name+':';
    const deletions=[...syncedSignatures.keys()].filter(key=>key.startsWith(prefix)&&!currentIds.has(key.slice(prefix.length))).map(key=>({collection:name,id:key.slice(prefix.length)}));
    const records=allRecords.filter(record=>syncedSignatures.get(prefix+record.id)!==signature(record));
    let chunk:Array<any>=[],bytes=0,first=true;
    const sendChunk=async(force=false)=>{
      if(!chunk.length&&!force)return;
      const result=await request<{accepted:number}>('/api/project-data/sync',{method:'POST',body:JSON.stringify({projectId,collections:chunk.length?{[name]:chunk}:{},deletions:first?deletions:[]})});
      accepted+=result.accepted;
      for(const record of chunk)syncedSignatures.set(prefix+record.id,signature(record));
      for(const item of first?deletions:[])syncedSignatures.delete(prefix+item.id);
      chunk=[];bytes=0;first=false;
    };
    for(const record of records){
      const size=new TextEncoder().encode(JSON.stringify(record)).byteLength;
      if(size>12*1024*1024)throw new Error('Registro '+name+' excede o limite de sincronização de 12 MiB.');
      if(chunk.length&&bytes+size>12*1024*1024)await sendChunk();
      chunk.push(record);bytes+=size;
    }
    await sendChunk(deletions.length>0);
  }
  return {projectId,accepted};
}

export async function deleteProjectRecord(projectId:string,collection:string,id:string){
  if(!projectId||!collection||!id)throw new Error('Identificadores de exclusão inválidos.');
  const result=await request<{accepted:number}>('/api/project-data/sync',{method:'POST',body:JSON.stringify({projectId,deletions:[{collection,id}]})});
  syncedSignatures.delete(projectId+':'+collection+':'+id);
  return result;
}

export async function hydrateProjectSnapshot(projectId:string){
  const params=new URLSearchParams({projectId});
  const snapshot=await request<{collections:Record<string,Array<Record<string,unknown>>>;events?:ProjectTimelineEvent[]}>('/api/project-data/snapshot?'+params.toString());
  const mappings:Array<[string,any]>=[
    ['projects',db.projects],['conversations',db.conversations],['messages',db.messages],['scenes',db.scenes],
    ['characters',db.characters],['narrativeSuggestions',db.narrativeSuggestions],['characterVersions',db.characterVersions],['videos',db.videos],['assets',db.generatedAssets],['memories',db.contextMemories],['scripts',db.scriptDocuments],['projectAssets',db.projectAssets],['personas',db.personas],['crews',db.crews],['comparisons',db.splitComparisons],['agentRuns',db.agentRuns],['productionSequences',db.productionSequences],['timelineVersions',db.timelineVersions]
  ];
  let restored=0;
  for(const [name,table] of mappings){
    const records=snapshot.collections?.[name]||[];
    for(const remote of records){
      if(typeof remote.id!=='string')continue;
      syncedSignatures.set(projectId+':'+name+':'+remote.id,signature(remote));
      if(name==='jobs'&&typeof remote.promptId!=='string')continue;
      const local=await table.get(remote.id);
      const remoteDate=Date.parse(String(remote.updatedAt||remote.createdAt||''))||0;
      const localDate=Date.parse(String(local?.updatedAt||local?.createdAt||''))||0;
      if(!local||remoteDate>localDate){
        const merged={...remote,...(name==='assets'&&local?.blob&&!remote.blob?{blob:local.blob}: {})};
        await table.put(merged);
        restored++;
      }
    }
  }
  if(snapshot.events?.length)await db.projectEvents.bulkPut(snapshot.events);
  return {restored,events:snapshot.events?.length||0};
}

export async function searchProjectHistory(projectId:string,query:string,limit=12){
  const params=new URLSearchParams({projectId,q:query,limit:String(limit)});
  return request<{results:ProjectSearchHit[];total:number;strategy:string}>('/api/project-data/search?'+params.toString());
}

export async function loadProjectTimeline(projectId:string,limit=100){
  const params=new URLSearchParams({projectId,limit:String(limit)});
  return request<{events:ProjectTimelineEvent[];nextCursor:string|null}>('/api/project-data/timeline?'+params.toString());
}

export async function recordProjectEvent(event:ProjectTimelineEvent){
  await db.projectEvents.put(event);
  try{
    await request('/api/project-data/events',{method:'POST',body:JSON.stringify({projectId:event.projectId,event})});
    return 'remote' as const;
  }catch{return 'local' as const;}
}

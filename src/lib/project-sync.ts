import { db } from './db';

export type ProjectSearchHit = { collection:string; record:Record<string,unknown>; relevance:number };
export type ProjectTimelineEvent = { id:string; projectId:string; type:string; title:string; description?:string; entityId?:string; entityType?:string; createdAt:string; metadata?:Record<string,unknown> };

async function request<T>(path:string, init?:RequestInit):Promise<T>{
  const response=await fetch(path,{...init,credentials:'same-origin',headers:{'content-type':'application/json',...(init?.headers||{})}});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error((data as any).error||'Backend de projetos indisponível (HTTP '+response.status+').');
  return data as T;
}

export async function syncProjectSnapshot(projectId:string){
  const remoteJobResult=await request<{jobs:Array<Record<string,unknown>>}>('/api/video-jobs?projectId='+encodeURIComponent(projectId)).catch(()=>({jobs:[]}));
  const [projects,conversations,messages,scenes,characters,videos,assets,comfyJobs,memories]=await Promise.all([
    db.projects.where('id').equals(projectId).toArray(),
    db.conversations.where('projectId').equals(projectId).toArray(),
    db.messages.where('projectId').equals(projectId).toArray(),
    db.scenes.where('projectId').equals(projectId).toArray(),
    db.characters.where('projectId').equals(projectId).toArray(),
    db.videos.where('projectId').equals(projectId).toArray(),
    db.generatedAssets.where('projectId').equals(projectId).toArray(),
    db.comfyRuns.where('projectId').equals(projectId).toArray(),
    db.contextMemories.where('projectId').equals(projectId).toArray()
  ]);
  return request<{projectId:string;accepted:number;updatedAt:string}>('/api/project-data/sync',{method:'POST',body:JSON.stringify({projectId,collections:{
    projects,conversations,messages,scenes,characters,videos,assets,jobs:[...comfyJobs,...remoteJobResult.jobs],memories
  }})});
}

export async function hydrateProjectSnapshot(projectId:string){
  const params=new URLSearchParams({projectId});
  const snapshot=await request<{collections:Record<string,Array<Record<string,unknown>>>;events?:ProjectTimelineEvent[]}>('/api/project-data/snapshot?'+params.toString());
  const mappings:Array<[string,any]>=[
    ['projects',db.projects],['conversations',db.conversations],['messages',db.messages],['scenes',db.scenes],
    ['characters',db.characters],['videos',db.videos],['assets',db.generatedAssets],['memories',db.contextMemories]
  ];
  let restored=0;
  for(const [name,table] of mappings){
    const records=snapshot.collections?.[name]||[];
    for(const remote of records){
      if(typeof remote.id!=='string')continue;
      const local=await table.get(remote.id);
      const remoteDate=Date.parse(String(remote.updatedAt||remote.createdAt||''))||0;
      const localDate=Date.parse(String(local?.updatedAt||local?.createdAt||''))||0;
      if(!local||remoteDate>=localDate){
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

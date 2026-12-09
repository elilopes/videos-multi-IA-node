import { useEffect,useState } from 'react';
import { Clock,RefreshCw,Cloud,HardDrive } from 'lucide-react';
import { db } from '../lib/db';
import { loadProjectTimeline,type ProjectTimelineEvent } from '../lib/project-sync';

const labels:Record<string,string>={ 'project.created':'Projeto criado','scene.created':'Cena criada','character.created':'Personagem criado','conversation.created':'Conversa criada','message.created':'Mensagem registrada','video.draft.created':'Configuração de vídeo criada' };
export default function ProjectTimelinePanel({projectId}:{projectId:string}){
 const [events,setEvents]=useState<ProjectTimelineEvent[]>([]);
 const [source,setSource]=useState<'remote'|'local'>('local');
 const [loading,setLoading]=useState(false);
 const refresh=async()=>{
  setLoading(true);
  const local=await db.projectEvents.where('projectId').equals(projectId).reverse().sortBy('createdAt');
  try{
   const remote=await loadProjectTimeline(projectId,150);
   const merged=new Map<string,ProjectTimelineEvent>();
   for(const e of [...local,...remote.events])merged.set(e.id,e);
   setEvents([...merged.values()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)));
   setSource('remote');
  }catch{
   setEvents(local.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)));
   setSource('local');
  }finally{setLoading(false);}
 };
 useEffect(()=>{void refresh();},[projectId]);
 return <section className="section-block">
  <div className="section-heading"><div><h2>Linha do tempo do projeto</h2><p>Conversas, mensagens, cenas, personagens, jobs, vídeos e arquivos em ordem cronológica.</p></div><button className="text-button" disabled={loading} onClick={()=>void refresh()}><RefreshCw size={14}/> Atualizar</button></div>
  <p className="chat-disclaimer">{source==='remote'?<><Cloud size={13}/> Histórico central consultado no backend Node.js.</>:<><HardDrive size={13}/> Exibindo eventos locais. Entre na sessão do backend para sincronizar o histórico central.</>}</p>
  {events.length?<div className="project-timeline">{events.map(event=><article className="timeline-event" key={event.id}><div className="timeline-marker"><Clock size={14}/></div><div><strong>{labels[event.type]||event.title}</strong><p>{event.description||event.title}</p><small>{new Date(event.createdAt).toLocaleString('pt-BR')} · {event.entityType||event.type}</small></div></article>)}</div>:<p className="planner-note">Ainda não há atividades registradas para este projeto.</p>}
 </section>;
}

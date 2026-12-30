import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { RefreshCw, Save, Plus, Trash2, ShieldCheck, AlertTriangle, CheckCircle2, Play, RotateCcw } from 'lucide-react';
import type { Project } from '../lib/types';
import AuthNoticeText from './AuthNoticeText';

type AgentTool={id:string;name:string;description:string;permission:string;approvalRequired:boolean};
type AgentProfile={id:string;name:string;enabled:boolean;toolIds:string[];permissions:string[];actorIds:string[];projectAccess:Record<string,boolean>;createdAt:string;updatedAt:string};
type UncertainOperation={executionId:string;actorId:string;agentId:string;projectId:string;executionStatus:string;callId:string;toolId:string;name:string;args:Record<string,unknown>;error?:string|null;inspection?:{status:string;result?:Record<string,unknown>;message?:string}};
type PendingCall={callId:string;toolId:string;name?:string;args?:Record<string,unknown>;approvalId?:string|null;approvalGranted?:boolean};
type Execution={id:string;agentId?:string;projectId?:string;status:string;resumable?:boolean;resumableAfterCancel?:boolean;checkpointRound?:number;resumedFromCancelledAt?:string;providerId:string;model:string;finalAnswer?:string;error?:string;rounds:number;totalCalls:number;createdAt?:string;updatedAt?:string;pendingCalls?:PendingCall[];calls:Array<{callId:string;toolId:string;status:string;args?:Record<string,unknown>;result?:Record<string,unknown>;error?:string|null;approvalGranted?:boolean}>};
type ConsistencyReport={ok:boolean;projectId:string;checkedAt:string;storage:{totalObjects:number;totalBytes:number;missingBinaries:number;sizeMismatches:number;orphanedObjects:number};media:{totalRecords:number;referencedObjects:number;brokenStorageRefs:number};references:{characters:number;scenes:number;videos:number;danglingReferences:number};vectorIndex:{available:boolean;totalProjectRecords:number;indexedEntries:number;model:string|null};issueCount:number;errorCount:number;warningCount:number;issues:Array<{severity:'error'|'warning';category:string;code:string;message:string}>};
const panelStyle:CSSProperties={background:'var(--panel, #171a22)',border:'1px solid var(--border, #303541)',borderRadius:12,padding:18,marginBottom:16};
const fieldStyle:React.CSSProperties={width:'100%',padding:'9px 11px',borderRadius:8,border:'1px solid var(--border, #424856)',background:'var(--input, #10131a)',color:'inherit'};
const buttonStyle:React.CSSProperties={display:'inline-flex',alignItems:'center',gap:7,padding:'9px 12px',borderRadius:8,border:'1px solid var(--border, #424856)',background:'var(--button, #252b36)',color:'inherit',cursor:'pointer'};
async function api<T>(url:string,init:RequestInit={}):Promise<T>{
 const response=await fetch(url,{...init,credentials:'same-origin',headers:{'content-type':'application/json',...(init.headers||{})}});
 const data=await response.json().catch(()=>({error:'Resposta inválida do servidor.'}));
 if(!response.ok)throw new Error(data.error||'Falha na solicitação ('+response.status+').');
 return data as T;
}
const errorText=(error:unknown)=>error instanceof Error?error.message:String(error);
export default function AgentAdministrationPanel({projects,onNotice}:{projects:Project[];onNotice:(message:string)=>void}){
 const [profiles,setProfiles]=useState<AgentProfile[]>([]);
 const [tools,setTools]=useState<AgentTool[]>([]);
 const [permissions,setPermissions]=useState<string[]>([]);
 const [selectedId,setSelectedId]=useState('default');
 const [draft,setDraft]=useState<AgentProfile|null>(null);
 const [loading,setLoading]=useState(false);
 const [saving,setSaving]=useState(false);
 const [operations,setOperations]=useState<UncertainOperation[]>([]);
 const [notes,setNotes]=useState<Record<string,string>>({});
 const [busyOperation,setBusyOperation]=useState('');
 const [providerId,setProviderId]=useState('openai');
 const [model,setModel]=useState('gpt-4o-mini');
 const [testProject,setTestProject]=useState('');
 const [testProfile,setTestProfile]=useState('default');
 const [testing,setTesting]=useState(false);
 const [execution,setExecution]=useState<Execution|null>(null);
 const [executions,setExecutions]=useState<Execution[]>([]);
 const [confirmDeleteId,setConfirmDeleteId]=useState('');
 const [testError,setTestError]=useState('');
 const [busyApprovalId,setBusyApprovalId]=useState('');
 const [liveUpdates,setLiveUpdates]=useState(true);
 const [liveMode,setLiveMode]=useState<'off'|'sse'|'polling'>('polling');
 const [consistencyReport,setConsistencyReport]=useState<ConsistencyReport|null>(null);
 const [checkingConsistency,setCheckingConsistency]=useState(false);
 const projectOptions=useMemo(()=>projects.map(project=>({id:project.id,title:project.title})),[projects]);
 const pendingApprovals=useMemo(()=>executions.flatMap(exec=>(exec.status==='pending_approval'?(exec.pendingCalls||[]):[]).filter(call=>Boolean(call.approvalId)).map(call=>({execution:exec,call,approvalId:String(call.approvalId)}))),[executions]);
 const hasActiveExecution=useMemo(()=>executions.some(item=>['running','pending_approval'].includes(item.status)),[executions]);
 const refresh=useCallback(async(silent=false)=>{
  if(!silent)setLoading(true);
  try{
   const [profileData,toolData,operationData,executionData]=await Promise.all([
    api<{profiles:AgentProfile[];permissions:string[]}>('/api/agents/profiles'),
    api<{tools:AgentTool[]}>('/api/agents/tools'),
    api<{operations:UncertainOperation[]}>('/api/agents/reconciliation'),
    api<{executions:Execution[]}>('/api/agents/executions').catch(()=>({executions:[]}))
   ]);
   setProfiles(profileData.profiles);setPermissions(profileData.permissions);setTools(toolData.tools);setOperations(operationData.operations);setExecutions(executionData.executions||[]);
   setSelectedId(current=>profileData.profiles.some(item=>item.id===current)?current:(profileData.profiles[0]?.id||'default'));
  }catch(error){if(!silent)onNotice('Não foi possível carregar a administração de agentes: '+errorText(error));}
  finally{if(!silent)setLoading(false);}
 },[onNotice]);
 useEffect(()=>{void refresh();},[refresh]);
 useEffect(()=>{
  if(!liveUpdates){setLiveMode('off');return;}
  let disposed=false;
  let source:EventSource|null=null;
  let fallbackTimer:number|undefined;
  const startFallback=()=>{
   if(disposed||fallbackTimer!==undefined)return;
   setLiveMode('polling');
   fallbackTimer=window.setInterval(()=>{void refresh(true);},hasActiveExecution?2500:8000);
  };
  if(typeof EventSource!=='undefined'){
   try{
    source=new EventSource('/api/agents/events');
    source.onopen=()=>{
     if(disposed)return;
     setLiveMode('sse');
     if(fallbackTimer!==undefined){window.clearInterval(fallbackTimer);fallbackTimer=undefined;}
    };
    source.onmessage=()=>{if(!disposed)void refresh(true);};
    source.onerror=()=>{source?.close();source=null;startFallback();};
   }catch{startFallback();}
  }else startFallback();
  return()=>{
   disposed=true;
   source?.close();
   if(fallbackTimer!==undefined)window.clearInterval(fallbackTimer);
  };
 },[liveUpdates,hasActiveExecution,refresh]);
 const decideApproval=async(approvalId:string,decision:'approve'|'reject')=>{
  setBusyApprovalId(approvalId);
  try{
   const result=await api<{execution:Execution}>('/api/agents/approvals/'+encodeURIComponent(approvalId)+'/decision',{method:'POST',body:JSON.stringify({decision})});
   setExecutions(current=>[result.execution,...current.filter(item=>item.id!==result.execution.id)]);
   if(execution?.id===result.execution.id)setExecution(result.execution);
   onNotice(decision==='approve'?'Operação aprovada e execução retomada.':'Operação rejeitada; execução atualizada.');
   await refresh(true);
  }catch(error){onNotice('Falha ao processar aprovação: '+errorText(error));}
  finally{setBusyApprovalId('');}
 };
 const cancelExecution=async(executionId:string)=>{
  setBusyApprovalId('cancel:'+executionId);
  try{
   const result=await api<{execution:Execution}>('/api/agents/executions/'+encodeURIComponent(executionId)+'/cancel',{method:'POST'});
   setExecutions(current=>[result.execution,...current.filter(item=>item.id!==result.execution.id)]);
   if(execution?.id===result.execution.id)setExecution(result.execution);
   onNotice('Execução cancelada.');
   await refresh(true);
  }catch(error){onNotice('Falha ao cancelar execução: '+errorText(error));}
  finally{setBusyApprovalId('');}
 };
 const resumeExecution=async(executionId:string,allowCancelled=false)=>{
  setBusyApprovalId('resume:'+executionId);
  try{
   const result=await api<{execution:Execution}>('/api/agents/executions/'+encodeURIComponent(executionId)+'/resume',{method:'POST',body:JSON.stringify({allowCancelled})});
   setExecutions(current=>[result.execution,...current.filter(item=>item.id!==result.execution.id)]);
   if(execution?.id===result.execution.id)setExecution(result.execution);
   onNotice(allowCancelled?'Execução cancelada retomada com autorização: '+result.execution.status+'.':'Execução retomada: '+result.execution.status+'.');
   await refresh(true);
  }catch(error){onNotice('Falha ao retomar execução: '+errorText(error));}
  finally{setBusyApprovalId('');}
 };
 const runConsistencyCheck=async()=>{
  if(!testProject){onNotice('Selecione um projeto para verificar consistência.');return;}
  setCheckingConsistency(true);
  try{
   const report=await api<ConsistencyReport>('/api/project-data/consistency?projectId='+encodeURIComponent(testProject));
   setConsistencyReport(report);
   onNotice(report.ok?'Verificação concluída: nenhum erro estrutural encontrado.':`Verificação concluída: ${report.errorCount} erro(s) e ${report.warningCount} aviso(s).`);
  }catch(error){onNotice('Falha na verificação de consistência: '+errorText(error));}
  finally{setCheckingConsistency(false);}
 };
 useEffect(()=>{
  const selected=profiles.find(item=>item.id===selectedId);
  if(selected)setDraft({...selected,toolIds:[...selected.toolIds],permissions:[...selected.permissions],actorIds:[...selected.actorIds],projectAccess:{...selected.projectAccess}});
  else setDraft(null);
 },[profiles,selectedId]);
 useEffect(()=>{if(!testProject&&projectOptions.length)setTestProject(projectOptions[0].id);},[projectOptions,testProject]);
 const startNew=()=>{
  const id='agent-'+Math.random().toString(36).slice(2,9);
  const next:AgentProfile={id,name:'Novo agente',enabled:true,toolIds:['project.inspect'],permissions:['project:read'],actorIds:['admin-session'],projectAccess:projectOptions.length?Object.fromEntries(projectOptions.map(p=>[p.id,false])):{'*':false},createdAt:'',updatedAt:''};
  setProfiles(current=>[...current,next]);setSelectedId(id);
 };
 const saveProfile=async()=>{
  if(!draft)return;
  setSaving(true);
  try{
   const payload={...draft,projectAccess:draft.projectAccess};
   const result=await api<{profile:AgentProfile}>('/api/agents/profiles'+(profiles.some(item=>item.id===draft.id)?'/'+encodeURIComponent(draft.id):''),{method:profiles.some(item=>item.id===draft.id)?'PUT':'POST',body:JSON.stringify(payload)});
   setProfiles(current=>[...current.filter(item=>item.id!==result.profile.id),result.profile].sort((a,b)=>a.id.localeCompare(b.id)));
   setSelectedId(result.profile.id);onNotice('Perfil de agente salvo.');
  }catch(error){onNotice('Falha ao salvar perfil: '+errorText(error));}
  finally{setSaving(false);}
 };
 const deleteProfile=async(id:string)=>{
  if(id==='default')return;
  setConfirmDeleteId('');
  try{await api('/api/agents/profiles/'+encodeURIComponent(id),{method:'DELETE'});setProfiles(current=>current.filter(item=>item.id!==id));setSelectedId('default');onNotice('Perfil removido.');}
  catch(error){onNotice('Falha ao remover perfil: '+errorText(error));}
 };
 const toggle=(key:'toolIds'|'permissions',value:string)=>{
  if(!draft)return;
  const values=draft[key];setDraft({...draft,[key]:values.includes(value)?values.filter(item=>item!==value):[...values,value]});
 };
 const reconcile=async(operation:UncertainOperation,decision:'confirm_completed'|'confirm_not_executed'|'confirm_failed')=>{
  const key=operation.executionId+':'+operation.callId,note=String(notes[key]||'').trim();
  if(note.length<10){onNotice('Informe uma justificativa com pelo menos 10 caracteres.');return;}
  setBusyOperation(key);
  try{
   await api('/api/agents/executions/'+encodeURIComponent(operation.executionId)+'/calls/'+encodeURIComponent(operation.callId)+'/reconcile',{method:'POST',body:JSON.stringify({decision,note})});
   onNotice('Reconciliação registrada.');setNotes(current=>({...current,[key]:''}));await refresh();
  }catch(error){onNotice('Reconciliação recusada: '+errorText(error));}
  finally{setBusyOperation('');}
 };
 const runProviderTest=async()=>{
  if(!testProject){setTestError('Selecione um projeto.');return;}
  setTesting(true);setExecution(null);setTestError('');
  try{
   const result=await api<{execution:Execution}>('/api/agents/executions',{method:'POST',body:JSON.stringify({
    projectId:testProject,agentId:testProfile,providerId,model:model.trim(),
    allowedToolIds:['project.inspect'],
    systemPrompt:'Você está executando um teste de Function Calling. Para responder, chame obrigatoriamente a ferramenta project.inspect uma única vez para consultar o projeto atual. Não invente resultados e não solicite nenhuma ferramenta que altere dados.',
    messages:[{role:'user',content:'Execute a ferramenta project.inspect para verificar a conexão real de Function Calling e resuma a estrutura do projeto.'}],
    maxTokens:512,temperature:0
   })});
   setExecution(result.execution);
   setExecutions(current=>[result.execution,...current.filter(item=>item.id!==result.execution.id)]);
  }catch(error){setTestError(errorText(error));}
  finally{setTesting(false);}
 };
 const projectLabel=(id:string)=>projectOptions.find(project=>project.id===id)?.title||id;
 return <div className="section-block">
  <div className="section-heading"><div><h2>Administração de agentes</h2><p>Perfis, permissões, aprovações humanas, reconciliação e teste real de Function Calling.</p></div><div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}><label style={{display:'flex',alignItems:'center',gap:6,fontSize:12}}><input type="checkbox" checked={liveUpdates} onChange={e=>setLiveUpdates(e.target.checked)}/> Atualização ao vivo{liveUpdates?(liveMode==='sse'?' (SSE)':hasActiveExecution?' (2,5s)':' (8s)'):''}</label><button type="button" style={buttonStyle} onClick={()=>void refresh()} disabled={loading}><RefreshCw size={15}/> Atualizar</button></div></div>
  <section style={panelStyle}>
   <div className="section-heading"><div><h3>Fila de aprovações pendentes</h3><p>Operações que alteram dados ou enviam jobs aguardam sua aprovação explícita antes da execução.</p></div><span style={{fontSize:12,opacity:.75}}>{pendingApprovals.length} pendente(s)</span></div>
   {pendingApprovals.length===0?<p style={{fontSize:13,opacity:.7}}>Nenhuma operação aguardando aprovação humana.</p>:pendingApprovals.map(({execution:exec,call,approvalId})=><article key={approvalId} style={{border:'1px solid var(--border, #303541)',borderRadius:10,padding:13,marginTop:10}}>
    <div style={{display:'flex',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}><strong>{call.toolId} · {exec.providerId}/{exec.model}</strong><span style={{fontSize:12,opacity:.75}}>Execução {exec.id.slice(0,8)}</span></div>
    <p style={{fontSize:12,opacity:.7,margin:'6px 0'}}>Projeto: {exec.projectId?projectLabel(exec.projectId):'—'} · Agente: {exec.agentId||'default'}</p>
    <details open><summary style={{cursor:'pointer',fontSize:12}}>Argumentos solicitados</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontSize:11}}>{JSON.stringify(call.args||{},null,2)}</pre></details>
    <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:9}}>
     <button type="button" className="primary-button" disabled={busyApprovalId===approvalId} onClick={()=>void decideApproval(approvalId,'approve')}><CheckCircle2 size={14}/>{busyApprovalId===approvalId?'Processando…':'Aprovar e executar'}</button>
     <button type="button" style={buttonStyle} disabled={busyApprovalId===approvalId} onClick={()=>void decideApproval(approvalId,'reject')}><AlertTriangle size={14}/> Rejeitar</button>
     <button type="button" style={buttonStyle} disabled={busyApprovalId==='cancel:'+exec.id} onClick={()=>void cancelExecution(exec.id)}>Cancelar execução</button>
    </div>
   </article>)}
  </section>
  <section style={panelStyle}>
   <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,flexWrap:'wrap'}}><div><h3 style={{margin:'0 0 5px'}}>Perfis e permissões</h3><p style={{margin:0,opacity:.72,fontSize:13}}>As permissões são aplicadas no servidor; ocultar uma ferramenta na interface não substitui a autorização.</p></div><button type="button" style={buttonStyle} onClick={startNew}><Plus size={15}/> Novo perfil</button></div>
   <div className="agent-admin-layout">
    <div><label style={{display:'block',fontSize:12,marginBottom:6}}>Perfil</label><select style={fieldStyle} value={selectedId} onChange={event=>{setSelectedId(event.target.value);setConfirmDeleteId('');}}>{profiles.map(profile=><option key={profile.id} value={profile.id}>{profile.name} ({profile.id})</option>)}</select><div style={{marginTop:12,display:'grid',gap:7}}>{profiles.map(profile=><button type="button" key={profile.id} onClick={()=>{setSelectedId(profile.id);setConfirmDeleteId('');}} style={{...buttonStyle,justifyContent:'space-between',background:selectedId===profile.id?'var(--selected, #303b50)':undefined}}><span>{profile.name}</span><span style={{fontSize:11,opacity:.7}}>{profile.enabled?'Ativo':'Inativo'}</span></button>)}</div></div>
    {draft&&<div style={{display:'grid',gap:13}}>
     <div className="agent-admin-pair"><label style={{fontSize:12}}>Identificador<div style={{marginTop:5}}><input style={fieldStyle} value={draft.id} disabled={profiles.some(item=>item.id===draft.id)} onChange={event=>setDraft({...draft,id:event.target.value})}/></div></label><label style={{fontSize:12}}>Nome<div style={{marginTop:5}}><input style={fieldStyle} value={draft.name} onChange={event=>setDraft({...draft,name:event.target.value})}/></div></label></div>
     <label style={{display:'flex',alignItems:'center',gap:8,fontSize:13}}><input type="checkbox" checked={draft.enabled} onChange={event=>setDraft({...draft,enabled:event.target.checked})}/> Perfil habilitado</label>
     <div><h4 style={{margin:'0 0 8px'}}>Ferramentas permitidas</h4><div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:7}}>{tools.map(tool=><label key={tool.id} style={{display:'flex',alignItems:'flex-start',gap:8,fontSize:12,padding:8,border:'1px solid var(--border, #303541)',borderRadius:8}}><input type="checkbox" checked={draft.toolIds.includes(tool.id)} onChange={()=>toggle('toolIds',tool.id)}/><span><strong>{tool.id}</strong><br/><span style={{opacity:.7}}>{tool.permission}{tool.approvalRequired?' · aprovação humana':''}</span></span></label>)}</div></div>
     <div><h4 style={{margin:'0 0 8px'}}>Permissões</h4><div style={{display:'flex',gap:8,flexWrap:'wrap'}}>{permissions.map(permission=><label key={permission} style={{display:'flex',gap:6,alignItems:'center',fontSize:12,padding:'6px 9px',border:'1px solid var(--border, #303541)',borderRadius:8}}><input type="checkbox" checked={draft.permissions.includes(permission)} onChange={()=>toggle('permissions',permission)}/>{permission}</label>)}</div></div>
     <div><h4 style={{margin:'0 0 8px'}}>ACL por projeto</h4><p style={{fontSize:12,opacity:.7,margin:'0 0 8px'}}>Defina em quais projetos este perfil pode operar.</p><label style={{display:'flex',alignItems:'center',gap:8,fontSize:13,marginBottom:8}}><input type="checkbox" checked={draft.projectAccess['*']===true} onChange={event=>setDraft({...draft,projectAccess:event.target.checked?{'*':true}:Object.fromEntries(projectOptions.map(project=>[project.id,draft.projectAccess[project.id]===true]))})}/> Todos os projetos atuais e futuros</label><div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:7}}>{projectOptions.map(project=><label key={project.id} style={{display:'flex',gap:8,alignItems:'center',fontSize:12}}><input type="checkbox" checked={draft.projectAccess['*']===true||draft.projectAccess[project.id]===true} disabled={draft.projectAccess['*']===true} onChange={event=>setDraft({...draft,projectAccess:{...draft.projectAccess,[project.id]:event.target.checked}})}/>{project.title}</label>)}</div></div>
     <div style={{padding:10,borderRadius:8,background:'rgba(220,160,60,.09)',fontSize:12}}><ShieldCheck size={14} style={{verticalAlign:'middle',marginRight:6}}/>Identidade autorizada nesta instalação: <strong>admin-session</strong>. A gestão de contas individuais depende da futura identidade multiusuário.</div>
     <div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button type="button" style={buttonStyle} onClick={()=>void saveProfile()} disabled={saving}><Save size={15}/>{saving?'Salvando…':'Salvar perfil'}</button>{draft.id!=='default'&&profiles.some(item=>item.id===draft.id)&&(confirmDeleteId===draft.id?<><button type="button" className="primary-button" onClick={()=>void deleteProfile(draft.id)}>Confirmar exclusão</button><button type="button" style={buttonStyle} onClick={()=>setConfirmDeleteId('')}>Cancelar</button></>:<button type="button" style={buttonStyle} onClick={()=>setConfirmDeleteId(draft.id)}><Trash2 size={15}/> Excluir</button>)}</div>
    </div>}
   </div>
  </section>
  <section style={panelStyle}>
   <div className="section-heading"><div><h3>Operações com resultado incerto</h3><p>Confirme somente após verificar o estado real do job no provedor ou no orquestrador.</p></div><span style={{fontSize:12,opacity:.75}}>{operations.length} pendente(s)</span></div>
   {operations.length===0?<p style={{fontSize:13,opacity:.7}}>Nenhuma operação aguardando reconciliação.</p>:operations.map(operation=>{
    const key=operation.executionId+':'+operation.callId,inspection=operation.inspection||{status:'unknown'};
    return <article key={key} style={{border:'1px solid var(--border, #303541)',borderRadius:10,padding:13,marginTop:10}}>
     <div style={{display:'flex',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}><strong>{operation.name} · {operation.toolId}</strong><span style={{fontSize:12,opacity:.75}}>Estado observado: {inspection.status}</span></div>
     <p style={{fontSize:12,opacity:.7,margin:'6px 0'}}>Projeto: {projectLabel(operation.projectId)} · Agente: {operation.agentId} · Execução: {operation.executionId}</p>
     {operation.error&&<p style={{fontSize:12,color:'#e4a45c'}}>{operation.error}</p>}
     <details><summary style={{cursor:'pointer',fontSize:12}}>Argumentos e evidências</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontSize:11}}>{JSON.stringify({args:operation.args,inspection},null,2)}</pre></details>
     <label style={{display:'block',fontSize:12,margin:'10px 0 5px'}}>Justificativa administrativa (mínimo 10 caracteres)</label><textarea style={{...fieldStyle,minHeight:64,resize:'vertical'}} value={notes[key]||''} onChange={event=>setNotes(current=>({...current,[key]:event.target.value}))} placeholder="Descreva como o estado do job foi verificado…"/>
     <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:9}}>
      <button type="button" style={buttonStyle} disabled={busyOperation===key||!['completed','accepted'].includes(inspection.status)||!inspection.result} onClick={()=>void reconcile(operation,'confirm_completed')}><CheckCircle2 size={14}/> Confirmar concluído</button>
      <button type="button" style={buttonStyle} disabled={busyOperation===key} onClick={()=>void reconcile(operation,'confirm_not_executed')}><RotateCcw size={14}/> Confirmar não executado</button>
      <button type="button" style={buttonStyle} disabled={busyOperation===key} onClick={()=>void reconcile(operation,'confirm_failed')}><AlertTriangle size={14}/> Confirmar falha</button>
     </div>
    </article>;
   })}
  </section>
  <section style={panelStyle}>
   <div><h3 style={{margin:'0 0 5px'}}>Teste real de Function Calling</h3><p style={{fontSize:13,opacity:.72,margin:'0 0 14px'}}>Envia uma solicitação ao provedor usando a credencial já guardada no cofre do backend. O teste permite somente a ferramenta de leitura project.inspect; não altera o projeto.</p></div>
   <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(170px,1fr))',gap:10}}>
    <label style={{fontSize:12}}>Projeto<select style={{...fieldStyle,display:'block',marginTop:5}} value={testProject} onChange={event=>setTestProject(event.target.value)}>{projectOptions.map(project=><option key={project.id} value={project.id}>{project.title}</option>)}</select></label>
    <label style={{fontSize:12}}>Perfil<select style={{...fieldStyle,display:'block',marginTop:5}} value={testProfile} onChange={event=>setTestProfile(event.target.value)}>{profiles.map(profile=><option key={profile.id} value={profile.id}>{profile.name}</option>)}</select></label>
    <label style={{fontSize:12}}>Provedor<select style={{...fieldStyle,display:'block',marginTop:5}} value={providerId} onChange={event=>{setProviderId(event.target.value);setModel(event.target.value==='openai'?'gpt-4o-mini':event.target.value==='gemini'?'gemini-2.5-flash':event.target.value==='claude'?'claude-3-5-haiku-latest':'');}}>{[['openai','OpenAI'],['gemini','Gemini'],['claude','Claude'],['openai-compatible','OpenAI-compatible'],['local','LLM local']].map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
    <label style={{fontSize:12}}>Modelo<input style={{...fieldStyle,display:'block',marginTop:5}} value={model} onChange={event=>setModel(event.target.value)} placeholder="Identificador exato do modelo"/></label>
   </div>
   <div style={{fontSize:12,opacity:.78,marginTop:8}}>Permissão necessária: <code>project:read</code> (perfil selecionado: <strong>{testProfile}</strong> · {profiles.find(p=>p.id===testProfile)?.permissions.join(', ')||'padrão'}).</div>
   <button type="button" style={{...buttonStyle,marginTop:10}} disabled={testing||!testProject||!model.trim()} onClick={()=>void runProviderTest()}><Play size={15}/>{testing?'Executando chamada real…':'Executar teste real'}</button>
   {testError&&<p role="alert" style={{color:'#e58d80',fontSize:13}}><AuthNoticeText message={testError}/></p>}
   {execution&&<div style={{marginTop:14,padding:12,borderRadius:9,border:'1px solid var(--border, #303541)'}}><div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}><strong>Resultado: {execution.status}</strong><span style={{fontSize:12,opacity:.7}}>{execution.providerId} · {execution.model}</span></div>{execution.error&&<p style={{color:'#e58d80'}}>{execution.error}</p>}<p style={{fontSize:12}}>Chamadas de ferramenta: {execution.totalCalls} · Rodadas: {execution.rounds}</p>{execution.calls?.map(call=><details key={call.callId} open style={{fontSize:12,margin:'6px 0'}}><summary style={{cursor:'pointer'}}><strong>{call.toolId}</strong>: {call.status}{call.approvalGranted?' · aprovado':''}{call.error?' · '+call.error:''}</summary>{call.args&&<pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontSize:11,opacity:.8,margin:'4px 0'}}>Argumentos: {JSON.stringify(call.args,null,2).slice(0,800)}</pre>}{call.result&&<pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontSize:11,opacity:.9,margin:'4px 0'}}>Resultado: {JSON.stringify(call.result,null,2).slice(0,1200)}</pre>}</details>)}{execution.finalAnswer&&<pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontSize:12}}>{execution.finalAnswer}</pre>}{execution.status==='pending_approval'&&<p style={{fontSize:12,color:'#e4a45c'}}>O provedor solicitou aprovação. Verifique a fila de aprovações antes de prosseguir.</p>}</div>}
  </section>
   <section style={panelStyle}>
   <div className="section-heading"><div><h3>Histórico de execuções no servidor</h3><p>Registro persistente das execuções de agentes, chamadas de ferramentas, aprovações e erros retornados por <code>/api/agents/executions</code>.</p></div><span style={{fontSize:12,opacity:.75}}>{executions.length} execução(ões)</span></div>
   {executions.length===0?<p style={{fontSize:13,opacity:.7}}>Nenhuma execução registrada no servidor até o momento.</p>:executions.slice(0,20).map(item=>{
    const hasUncertainCalls=(item.calls||[]).some(call=>call.status==='uncertain');
    const hasPendingApproval=(item.pendingCalls||[]).some(call=>Boolean(call.approvalId));
    const canResume=item.status==='interrupted'&&!hasUncertainCalls&&!hasPendingApproval;
    const canResumeCancelled=item.status==='cancelled'&&!hasUncertainCalls;
    const canCancel=['running','pending_approval','interrupted'].includes(item.status);
    return <article key={item.id} style={{border:'1px solid var(--border, #303541)',borderRadius:10,padding:12,marginTop:10}}>
     <div style={{display:'flex',justifyContent:'space-between',gap:10,flexWrap:'wrap',alignItems:'center'}}><strong>{item.status} · {item.providerId}/{item.model}</strong><small style={{opacity:.7}}>{item.createdAt?new Date(item.createdAt).toLocaleString('pt-BR'):item.id.slice(0,8)}</small></div>
     <p style={{fontSize:12,opacity:.78,margin:'6px 0'}}>Projeto: {item.projectId?projectLabel(item.projectId):'—'} · Agente: {item.agentId||'default'} · Rodadas: {item.rounds} · Chamadas: {item.totalCalls}{item.checkpointRound?` · Checkpoint R${item.checkpointRound}`:''}</p>
     {item.error&&<p style={{fontSize:12,color:'#e58d80',margin:'4px 0'}}>{item.error}</p>}
     {(canResume||canResumeCancelled||canCancel)&&<div style={{display:'flex',gap:8,flexWrap:'wrap',margin:'8px 0'}}>
      {canResume&&<button type="button" className="primary-button" disabled={busyApprovalId==='resume:'+item.id} onClick={()=>void resumeExecution(item.id,false)}><Play size={14}/>{busyApprovalId==='resume:'+item.id?'Retomando…':'Retomar execução'}</button>}
      {canResumeCancelled&&<button type="button" style={buttonStyle} disabled={busyApprovalId==='resume:'+item.id} onClick={()=>void resumeExecution(item.id,true)}><RotateCcw size={14}/>{busyApprovalId==='resume:'+item.id?'Retomando…':'Retomar após cancelamento'}</button>}
      {canCancel&&<button type="button" style={buttonStyle} disabled={busyApprovalId==='cancel:'+item.id} onClick={()=>void cancelExecution(item.id)}>{busyApprovalId==='cancel:'+item.id?'Cancelando…':'Cancelar execução'}</button>}
     </div>}
     {Boolean(item.calls?.length)&&<details><summary style={{cursor:'pointer',fontSize:12}}>Chamadas de ferramentas ({item.calls.length})</summary><ul style={{fontSize:12,margin:'6px 0',paddingLeft:18}}>{item.calls.map(call=><li key={call.callId} style={{marginBottom:6}}><strong>{call.toolId}</strong> · {call.status}{call.approvalGranted?' · aprovado':''}{call.error?' · '+call.error:''}{call.result&&<pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontSize:11,opacity:.82,margin:'4px 0'}}>{JSON.stringify(call.result,null,2).slice(0,1200)}</pre>}</li>)}</ul></details>}
     {item.finalAnswer&&<details><summary style={{cursor:'pointer',fontSize:12}}>Resposta final</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontSize:12}}>{item.finalAnswer}</pre></details>}
    </article>;
   })}
  </section>
  <section style={panelStyle}>
   <div className="section-heading"><div><h3>Consistência de arquivos, metadados e índices</h3><p>Cruza arquivos físicos no armazenamento central, registros de mídia, referências de cenas/timeline e cobertura do índice vetorial.</p></div><button type="button" style={buttonStyle} disabled={checkingConsistency||!testProject} onClick={()=>void runConsistencyCheck()}><CheckCircle2 size={15}/>{checkingConsistency?'Verificando…':'Verificar consistência'}</button></div>
   {consistencyReport&&<div style={{display:'grid',gap:10,marginTop:8}}>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))',gap:8,fontSize:12}}>
     <div style={{padding:10,border:'1px solid var(--border, #303541)',borderRadius:8}}><strong>Arquivos no disco</strong><br/>{consistencyReport.storage.totalObjects} · {consistencyReport.storage.orphanedObjects} órfão(s) · {consistencyReport.storage.missingBinaries} ausente(s)</div>
     <div style={{padding:10,border:'1px solid var(--border, #303541)',borderRadius:8}}><strong>Mídia e referências</strong><br/>{consistencyReport.media.brokenStorageRefs} link(s) quebrado(s) · {consistencyReport.references.danglingReferences} ref. pendente(s)</div>
     <div style={{padding:10,border:'1px solid var(--border, #303541)',borderRadius:8}}><strong>Índice vetorial</strong><br/>{consistencyReport.vectorIndex.available?`${consistencyReport.vectorIndex.indexedEntries} entrada(s) indexada(s)`:'Indisponível'}</div>
     <div style={{padding:10,border:'1px solid var(--border, #303541)',borderRadius:8}}><strong>Resultado</strong><br/>{consistencyReport.ok?'Íntegro':'Com pendências'} · {consistencyReport.errorCount} erro(s) · {consistencyReport.warningCount} aviso(s)</div>
    </div>
    {consistencyReport.issues.length>0&&<details open><summary style={{cursor:'pointer',fontSize:12}}>Detalhes encontrados ({consistencyReport.issueCount})</summary><ul style={{fontSize:12,margin:'6px 0',paddingLeft:18}}>{consistencyReport.issues.map((issue,idx)=><li key={idx} style={{color:issue.severity==='error'?'#e58d80':'#e4a45c'}}><strong>[{issue.code}]</strong> {issue.message}</li>)}</ul></details>}
   </div>}
  </section>
 </div>;
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, Play, RefreshCw, Square } from 'lucide-react';
import type { Scene } from '../lib/types';

type Workflow={id:string;projectId?:string;name:string;nodes:Array<{id:string;type:string;status?:string;executable?:boolean}>;edges:any[];outputs:any[]};
type Job={id:string;workflowId?:string|null;projectId?:string;status:string;createdAt:string;updatedAt:string;resultUrl?:string;resultAssetId?:string;error?:string|null};
type Props={projectId:string;scenes:Scene[];onNotice:(message:string)=>void;onRefresh:()=>Promise<void>;onOpenAuth?:()=>void;initialPrompt?:string;integrationSource?:'project'|'conversation'|'agent'|'script'|'storyboard'|'production'|'timeline'|'characters'|'editor'|'media'};
class RequestError extends Error{
 status:number;
 isAuthError:boolean;
 constructor(message:string,status:number,isAuthError=false){
  super(message);
  this.name='RequestError';
  this.status=status;
  this.isAuthError=isAuthError;
 }
}
const isAuthMessage=(text:string)=>/sessão expirada|não autenticada|autenticação necessária|faça a autenticação/i.test(text);
const buildError=(status:number,rawBody:string,parsed:Record<string,unknown>,endpoint:string)=>{
 const serverMessage=typeof parsed.error==='string'&&parsed.error.trim()?parsed.error.trim():typeof parsed.message==='string'&&parsed.message.trim()?parsed.message.trim():'';
 const isEmptyOrHtml=!rawBody.trim()||/^\s*<!doctype|^\s*<html/i.test(rawBody);
 if(status===401||status===403||isAuthMessage(serverMessage)){
  return new RequestError('Sessão expirada ou não autenticada, faça a autenticação aqui.',status,true);
 }
 if((status===500||status===502||status===503||status===504)&&isEmptyOrHtml){
  return new RequestError('Não foi possível conectar ao serviço local de execução nativa (HTTP '+status+'). O servidor backend do Multi-AI (porta 8787) parece estar desligado ou inacessível neste ambiente. Inicie o aplicativo completo com "npm start" para ativar a fila nativa e clique em "Atualizar".',status,false);
 }
 if(status===500){
  return new RequestError(serverMessage?'O servidor encontrou um erro interno ao processar a solicitação: '+serverMessage:'O servidor encontrou um erro interno inesperado (HTTP 500). Verifique se o backend local está funcionando corretamente e tente clicar em "Atualizar".',status,false);
 }
 if(status===502||status===503||status===504){
  return new RequestError(serverMessage||'O serviço de execução nativa está temporariamente indisponível (HTTP '+status+'). Aguarde alguns instantes e clique em "Atualizar".',status,false);
 }
 if(status===404){
  return new RequestError(serverMessage||'O recurso solicitado não foi encontrado no backend ('+endpoint+'). Confirme se o servidor local está atualizado.',status,false);
 }
 return new RequestError(serverMessage||'Não foi possível concluir a comunicação com o servidor (HTTP '+status+'). Tente novamente em instantes.',status,false);
};
const toErrorState=(error:unknown):{message:string;isAuth:boolean}=>{
 if(error instanceof RequestError)return {message:error.message,isAuth:error.isAuthError};
 if(error instanceof TypeError)return {message:'Falha de conexão com o servidor local. Verifique se o backend está em execução e tente novamente.',isAuth:false};
 const text=error instanceof Error&&error.message?error.message:String(error);
 if(isAuthMessage(text))return {message:'Sessão expirada ou não autenticada, faça a autenticação aqui.',isAuth:true};
 return {message:text,isAuth:false};
};
const request=async<T,>(url:string,init:RequestInit={}):Promise<T>=>{
 const headers=new Headers({'content-type':'application/json'});
 new Headers(init.headers).forEach((value,key)=>headers.set(key,value));
 const response=await fetch(url,{credentials:'same-origin',...init,headers});
 const rawBody=await response.text().catch(()=>'');
 let data:Record<string,unknown>={};
 if(rawBody.trim()){
  try{data=JSON.parse(rawBody) as Record<string,unknown>;}catch{data={};}
 }
 if(!response.ok)throw buildError(response.status,rawBody,data,url);
 return data as T;
};
export default function NativeWorkflowLaunchPanel({projectId,scenes,onNotice,onOpenAuth,initialPrompt,integrationSource='project'}:Props){
 const [workflows,setWorkflows]=useState<Workflow[]>([]),[workflowId,setWorkflowId]=useState(''),[sceneId,setSceneId]=useState(''),[prompt,setPrompt]=useState(initialPrompt||''),[jobs,setJobs]=useState<Job[]>([]),[busy,setBusy]=useState(false),[cancellingId,setCancellingId]=useState(''),[error,setError]=useState(''),[authError,setAuthError]=useState(false);
 const clearError=()=>{setError('');setAuthError(false);};
 const applyError=(err:unknown)=>{const next=toErrorState(err);setError(next.message);setAuthError(next.isAuth);};
 const selected=useMemo(()=>workflows.find(item=>item.id===workflowId),[workflows,workflowId]);
 const scene=useMemo(()=>scenes.find(item=>item.id===sceneId),[scenes,sceneId]);
 const refresh=useCallback(async()=>{if(!projectId){setWorkflows([]);setJobs([]);clearError();return;}const [workflowData,jobData]=await Promise.all([request<{workflows:Workflow[]}>('/api/workflows/native?projectId='+encodeURIComponent(projectId)),request<{jobs:Job[]}>('/api/workflows/native/jobs?projectId='+encodeURIComponent(projectId))]);setWorkflows(workflowData.workflows||[]);setJobs(jobData.jobs||[]);setWorkflowId(current=>workflowData.workflows?.some(item=>item.id===current)?current:workflowData.workflows?.[0]?.id||'');clearError();},[projectId]);
 useEffect(()=>{void refresh().catch(applyError);},[refresh]);
 useEffect(()=>{const onSession=()=>void refresh().catch(applyError);window.addEventListener('multiai-session-updated',onSession);return()=>window.removeEventListener('multiai-session-updated',onSession);},[refresh]);
 useEffect(()=>{if(initialPrompt?.trim())setPrompt(current=>current.trim()?current:initialPrompt.trim());},[initialPrompt]);
 useEffect(()=>{const timer=window.setInterval(()=>void refresh().catch(()=>{}),3000);return()=>window.clearInterval(timer);},[refresh]);
 const execute=async()=>{if(!selected){setAuthError(false);setError('Salve um workflow nativo no editor antes de executar.');return;}if(!scene){setAuthError(false);setError('Selecione a cena de destino.');return;}if(!prompt.trim()){setAuthError(false);setError('Informe o prompt de geração.');return;}if(selected.nodes.some(node=>node.status==='unsupported'||node.executable===false)){setAuthError(false);setError('O workflow contém nós importados ainda sem adaptadores nativos. Abra o editor e substitua esses nós antes da execução.');return;}setBusy(true);clearError();try{const result=await request<{job:Job}>('/api/workflows/native/'+encodeURIComponent(selected.id)+'/execute',{method:'POST',body:JSON.stringify({context:{projectId,sceneId:scene.id,prompt:prompt.trim(),sourceModule:integrationSource}})});setJobs(old=>[result.job,...old.filter(job=>job.id!==result.job.id)]);onNotice('Workflow nativo adicionado à fila local MultiAI.');}catch(err){applyError(err);}finally{setBusy(false);}};
 const cancelJob=async(jobId:string)=>{setCancellingId(jobId);clearError();try{const result=await request<{job:Job}>('/api/workflows/native/jobs/'+encodeURIComponent(jobId)+'/cancel',{method:'POST'});setJobs(old=>old.map(job=>job.id===jobId?result.job:job));onNotice('Cancelamento solicitado para o job '+jobId.slice(0,8)+'.');}catch(err){applyError(err);}finally{setCancellingId('');}};
 const active=jobs.filter(job=>['queued','running','submitting','cancelling'].includes(job.status));
 return <section className="studio-panel studio-native-launch">
  <div className="studio-panel-title"><Activity/><div><h3>Execução nativa MultiAI</h3><p>Workflows salvos no projeto são executados pela engine nativa MultiAI.</p></div></div>
  {error&&<div className="studio-error" role="alert"><AlertTriangle size={16}/><span>{authError&&onOpenAuth?<>Sessão expirada ou não autenticada, <button type="button" className="studio-error-link" onClick={onOpenAuth}>faça a autenticação aqui.</button></>:error}</span></div>}
  <div className="studio-actions"><label>Workflow<select value={workflowId} onChange={event=>setWorkflowId(event.target.value)}><option value="">Selecione…</option>{workflows.map(item=><option key={item.id} value={item.id}>{item.name} · {item.nodes.length} nós</option>)}</select></label><button className="secondary-button" onClick={()=>void refresh().catch(applyError)}><RefreshCw size={14}/> Atualizar</button></div>
  <div className="studio-actions"><label>Cena<select value={sceneId} onChange={event=>setSceneId(event.target.value)}><option value="">Selecione…</option>{scenes.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}</select></label></div>
  <label>Prompt<textarea rows={3} value={prompt} onChange={event=>setPrompt(event.target.value)} placeholder="Descreva o vídeo que deseja gerar…"/></label>
  <div className="studio-actions"><button className="primary-button" disabled={busy||!selected||!scene} onClick={()=>void execute()}><Play size={14}/> {busy?'Enviando…':'Executar workflow nativo'}</button><span className="studio-muted">{active.length} job(s) em andamento</span></div>
  {jobs.slice(0,5).map(job=><div className="studio-edge" key={job.id}><strong>{job.status}</strong><small>{job.id} · {new Date(job.updatedAt).toLocaleString()}</small>{job.error&&<small className="warning">{job.error}</small>}{job.resultUrl&&<small><a href={job.resultUrl} target="_blank" rel="noreferrer">Abrir vídeo gerado</a></small>}{['queued','running','submitting'].includes(job.status)&&<button type="button" className="secondary-button" disabled={cancellingId===job.id} onClick={()=>void cancelJob(job.id)}><Square size={12}/> {cancellingId===job.id?'Cancelando…':'Cancelar'}</button>}</div>)}
  {!workflows.length&&<p className="studio-muted">Nenhum workflow salvo neste projeto. Abra a seção Workflows nativos para criar ou importar um grafo.</p>}
 </section>;
}

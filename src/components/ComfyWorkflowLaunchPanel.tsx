import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, Play, RefreshCw } from 'lucide-react';
import type { Scene } from '../lib/types';

type Workflow={id:string;projectId?:string;name:string;nodes:Array<{id:string;type:string;status?:string;executable?:boolean}>;edges:any[];outputs:any[]};
type Job={id:string;workflowId:string;projectId?:string;status:string;createdAt:string;updatedAt:string;result?:any;error?:{message:string}};
type Props={projectId:string;scenes:Scene[];onNotice:(message:string)=>void;onRefresh:()=>Promise<void>;initialPrompt?:string;integrationSource?:'project'|'conversation'|'agent'|'script'|'storyboard'|'production'|'timeline'|'characters'|'editor'|'media'};
const request=async<T,>(url:string,init:RequestInit={}):Promise<T>=>{const headers=new Headers({'content-type':'application/json'});new Headers(init.headers).forEach((value,key)=>headers.set(key,value));const response=await fetch(url,{credentials:'same-origin',...init,headers});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'HTTP '+response.status);return data as T;};
export default function ComfyWorkflowLaunchPanel({projectId,scenes,onNotice,initialPrompt,integrationSource='project'}:Props){
 const [workflows,setWorkflows]=useState<Workflow[]>([]),[workflowId,setWorkflowId]=useState(''),[sceneId,setSceneId]=useState(''),[prompt,setPrompt]=useState(initialPrompt||''),[jobs,setJobs]=useState<Job[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const selected=useMemo(()=>workflows.find(item=>item.id===workflowId),[workflows,workflowId]);
 const scene=useMemo(()=>scenes.find(item=>item.id===sceneId),[scenes,sceneId]);
 const refresh=useCallback(async()=>{if(!projectId){setWorkflows([]);setJobs([]);return;}const [workflowData,jobData]=await Promise.all([request<{workflows:Workflow[]}>('/api/workflows/native?projectId='+encodeURIComponent(projectId)),request<{jobs:Job[]}>('/api/workflows/native/jobs?projectId='+encodeURIComponent(projectId))]);setWorkflows(workflowData.workflows||[]);setJobs(jobData.jobs||[]);setWorkflowId(current=>workflowData.workflows?.some(item=>item.id===current)?current:workflowData.workflows?.[0]?.id||'');},[projectId]);
 useEffect(()=>{void refresh().catch(error=>setError(String(error)));},[refresh]);
 useEffect(()=>{if(initialPrompt?.trim())setPrompt(current=>current.trim()?current:initialPrompt.trim());},[initialPrompt]);
 useEffect(()=>{const timer=window.setInterval(()=>void refresh().catch(()=>{}),3000);return()=>window.clearInterval(timer);},[refresh]);
 const execute=async()=>{if(!selected){setError('Salve um workflow nativo no editor antes de executar.');return;}if(!scene){setError('Selecione a cena de destino.');return;}if(!prompt.trim()){setError('Informe o prompt de geração.');return;}if(selected.nodes.some(node=>node.status==='unsupported'||node.executable===false)){setError('O workflow contém nós importados ainda sem adaptadores nativos. Abra o editor e substitua esses nós antes da execução.');return;}setBusy(true);setError('');try{const result=await request<{job:Job}>('/api/workflows/native/'+encodeURIComponent(selected.id)+'/execute',{method:'POST',body:JSON.stringify({context:{projectId,sceneId:scene.id,prompt:prompt.trim(),sourceModule:integrationSource}})});setJobs(old=>[result.job,...old.filter(job=>job.id!==result.job.id)]);onNotice('Workflow nativo adicionado à fila local MultiAI.');}catch(error){setError(String(error));}finally{setBusy(false);}};
 const active=jobs.filter(job=>['queued','running'].includes(job.status));
 return <section className="comfy-panel comfy-native-launch">
  <div className="comfy-panel-title"><Activity/><div><h3>Execução nativa MultiAI</h3><p>Workflows salvos no projeto podem ser executados pela engine local, sem API ou processo ComfyUI.</p></div></div>
  {error&&<div className="comfy-error"><AlertTriangle size={15}/>{error}</div>}
  <div className="comfy-actions"><label>Workflow<select value={workflowId} onChange={event=>setWorkflowId(event.target.value)}><option value="">Selecione…</option>{workflows.map(item=><option key={item.id} value={item.id}>{item.name} · {item.nodes.length} nós</option>)}</select></label><button className="secondary-button" onClick={()=>void refresh()}><RefreshCw size={14}/> Atualizar</button></div>
  <div className="comfy-actions"><label>Cena<select value={sceneId} onChange={event=>setSceneId(event.target.value)}><option value="">Selecione…</option>{scenes.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}</select></label></div>
  <label>Prompt<textarea rows={3} value={prompt} onChange={event=>setPrompt(event.target.value)} placeholder="Descreva o vídeo que deseja gerar…"/></label>
  <div className="comfy-actions"><button className="primary-button" disabled={busy||!selected||!scene} onClick={()=>void execute()}><Play size={14}/> {busy?'Enviando…':'Executar workflow nativo'}</button><span className="comfy-muted">{active.length} job(s) em andamento</span></div>
  {jobs.slice(0,5).map(job=><div className="comfy-edge" key={job.id}><strong>{job.status}</strong><small>{job.id} · {new Date(job.updatedAt).toLocaleString()}</small>{job.error?.message&&<small className="warning">{job.error.message}</small>}{job.result?.assets?.map((asset:any)=><small key={asset.id}><a href={asset.sourceUrl} target="_blank" rel="noreferrer">{asset.filename}</a></small>)}</div>)}
  {!workflows.length&&<p className="comfy-muted">Nenhum workflow salvo neste projeto. Abra a seção Workflows nativos para criar ou importar um grafo.</p>}
 </section>;
}

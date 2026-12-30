import { useEffect, useMemo, useState } from 'react';
import { Copy, Download, FolderOpen, Save, Trash2 } from 'lucide-react';
import { db, makeId, now } from '../lib/db';

type WorkflowFormat = 'api' | 'visual';
type SavedWorkflow = { id:string; projectId:string; name:string; format:WorkflowFormat; workflowJson:string; workflowSourceJson:string; createdAt:string; updatedAt:string; revision:number };
type Props = {
  projectId:string; name:string; format:WorkflowFormat; workflowJson:string; workflowSourceJson:string;
  onLoad:(workflow:SavedWorkflow)=>void; onNotice:(message:string)=>void;
};
export default function NativeWorkflowLibrary({projectId,name,format,workflowJson,workflowSourceJson,onLoad,onNotice}:Props) {
  const [items,setItems]=useState<SavedWorkflow[]>([]);
  const [selected,setSelected]=useState('');
  const [confirmDeleteId,setConfirmDeleteId]=useState('');
  const [busy,setBusy]=useState(false);
  const refresh=async()=>{
    if(!projectId){setItems([]);return;}
    const local=await db.nativeWorkflows.where('projectId').equals(projectId).toArray();
    let remote:SavedWorkflow[]=[];
    try{
      const response=await fetch('/api/workflows/native/storage/workflows?projectId='+encodeURIComponent(projectId),{credentials:'same-origin'});
      const data=await response.json().catch(()=>({}));
      if(response.ok&&Array.isArray(data.workflows))remote=data.workflows;
    }catch{}
    const remoteById=new Map(remote.map(item=>[item.id,item]));
    for(const item of local){
      const copy=remoteById.get(item.id);
      if(!copy||String(item.updatedAt)>String(copy.updatedAt)){
        try{await fetch('/api/workflows/native/storage/workflows',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({workflow:item})});}catch{}
      }
    }
    const merged=new Map<string,SavedWorkflow>();
    for(const item of [...remote,...local]){const previous=merged.get(item.id);if(!previous||String(item.updatedAt)>=String(previous.updatedAt))merged.set(item.id,item);}
    setItems([...merged.values()].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)));
  };
  useEffect(()=>{void refresh();},[projectId]);
  const current=useMemo(()=>items.find(item=>item.id===selected),[items,selected]);
  const save=async()=>{
    if(!projectId){onNotice('Selecione um projeto para salvar o workflow.');return;}
    if(!workflowJson.trim()&&!workflowSourceJson.trim()){onNotice('Importe um workflow visual ou API antes de salvar.');return;}
    setBusy(true);
    try{
      const existing=items.find(item=>item.name.toLocaleLowerCase()===name.trim().toLocaleLowerCase());
      const timestamp=now();
      const record:SavedWorkflow={id:existing?.id||makeId(),projectId,name:name.trim()||'Workflow sem nome',format,workflowJson,workflowSourceJson,createdAt:existing?.createdAt||timestamp,updatedAt:timestamp,revision:(existing?.revision||0)+1};
      await db.nativeWorkflows.put(record);
      let folderSaved=false;
      try{const response=await fetch('/api/workflows/native/storage/workflows',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({workflow:record})});const data=await response.json().catch(()=>({}));if(response.ok)folderSaved=true;else if(response.status!==409)throw new Error(data.error||'Falha ao salvar cópia na pasta.');}catch(error){onNotice('Workflow salvo no navegador, mas a cópia na pasta falhou: '+String(error));}
      await refresh();setSelected(record.id);
      onNotice((existing?'Workflow atualizado':'Workflow salvo')+' na biblioteca do projeto.'+(folderSaved?' Cópia gravada na pasta configurada.':''));
    }catch(error){onNotice('Não foi possível salvar o workflow: '+String(error));}
    finally{setBusy(false);}
  };
  const duplicate=async()=>{
    if(!current)return;
    const copy:SavedWorkflow={...current,id:makeId(),name:current.name+' (cópia)',createdAt:now(),updatedAt:now(),revision:1};
    await db.nativeWorkflows.add(copy);
    try{await fetch('/api/workflows/native/storage/workflows',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({workflow:copy})});}catch{}
    await refresh();setSelected(copy.id);onNotice('Cópia do workflow criada.');
  };
  const remove=async(id:string)=>{
    setConfirmDeleteId('');
    await db.nativeWorkflows.delete(id);
    try{await fetch('/api/workflows/native/storage/workflows?projectId='+encodeURIComponent(projectId)+'&id='+encodeURIComponent(id),{method:'DELETE',credentials:'same-origin'});}catch{}
    setSelected('');await refresh();onNotice('Workflow removido da biblioteca do projeto.');
  };
  const exportCurrent=()=>{
    if(!current)return;
    const data=current.format==='visual'?current.workflowSourceJson:current.workflowJson;
    const blob=new Blob([data],{type:'application/json'});const url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download=(current.name||'workflow').replace(/[^a-z0-9._-]+/gi,'-')+'.json';a.click();URL.revokeObjectURL(url);
  };
  return <section className="studio-panel studio-project-workflows">
    <div className="studio-panel-title"><FolderOpen/><div><h3>Workflows salvos neste projeto</h3><p>Biblioteca persistente por projeto. Guarda o JSON visual original e o grafo API convertido separadamente, com revisão e data de atualização.</p></div></div>
    <div className="studio-actions"><button className="primary-button" disabled={busy} onClick={()=>void save()}><Save size={14}/> {busy?'Salvando…':'Salvar workflow atual'}</button><span className="studio-muted">{items.length} workflow(s) neste projeto</span></div>
    {items.length>0&&<><label>Selecionar workflow salvo<select value={selected} onChange={e=>{setSelected(e.target.value);setConfirmDeleteId('');}}><option value="">Selecione…</option>{items.map(item=><option key={item.id} value={item.id}>{item.name} · revisão {item.revision}</option>)}</select></label>{current&&<><p className="studio-muted">{current.format==='visual'?'Workflow visual':'Workflow API'} · atualizado em {new Date(current.updatedAt).toLocaleString()}</p><div className="studio-actions"><button className="secondary-button" onClick={()=>onLoad(current)}><FolderOpen size={14}/> Carregar no editor/gerador</button><button className="secondary-button" onClick={duplicate}><Copy size={14}/> Duplicar</button><button className="secondary-button" onClick={exportCurrent}><Download size={14}/> Exportar JSON</button>{confirmDeleteId===current.id?<><button className="primary-button" onClick={()=>void remove(current.id)}>Confirmar exclusão</button><button className="secondary-button" onClick={()=>setConfirmDeleteId('')}>Cancelar</button></>:<button className="secondary-button" onClick={()=>setConfirmDeleteId(current.id)}><Trash2 size={14}/> Excluir</button>}</div></>}</>}
  </section>;
}

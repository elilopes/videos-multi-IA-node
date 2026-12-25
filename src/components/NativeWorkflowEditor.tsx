import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Download, FileJson, Link2, Play, Plus, RefreshCw, Save, Upload } from 'lucide-react';
import NativeWorkflowCanvas from './NativeWorkflowCanvas';
import type { Character, Project, Scene } from '../lib/types';
import { db, now } from '../lib/db';

type WorkflowNode={id:string;type:string;label?:string;inputs:Record<string,unknown>;metadata?:Record<string,unknown>;status?:string;executable?:boolean};
type Workflow={format:'multiai.workflow';version:1;id:string;name:string;projectId?:string;nodes:WorkflowNode[];edges:Array<{id:string;from:{node:string;port:string};to:{node:string;port:string}}>;outputs:Array<{node:string;port?:string;name?:string}>;updatedAt?:string};
type CatalogNode={type:string;category:string;title:string;execution:string;inputs?:Record<string,{type?:string;required?:boolean}>;outputs?:string[];outputTypes?:Record<string,string>};
const newId=()=>globalThis.crypto?.randomUUID?.()||'node-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8);
const emptyWorkflow=(projectId:string):Workflow=>({format:'multiai.workflow',version:1,id:newId(),name:'Novo workflow',projectId,nodes:[],edges:[],outputs:[]});
const api=async<T,>(url:string,init:RequestInit={}):Promise<T>=>{const headers=new Headers({'content-type':'application/json'});new Headers(init.headers).forEach((value,key)=>headers.set(key,value));const response=await fetch(url,{credentials:'same-origin',...init,headers});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'HTTP '+response.status);return data as T;};
export default function NativeWorkflowEditor({projects,scenes,characters,activeProjectId,onProjectChange,onNotice}:{projects:Project[];scenes:Scene[];characters:Character[];activeProjectId:string;onProjectChange:(id:string)=>void;onRefresh:()=>Promise<void>;onNotice:(message:string)=>void}){
 const [catalog,setCatalog]=useState<CatalogNode[]>([]),[workflow,setWorkflow]=useState<Workflow>(()=>emptyWorkflow(activeProjectId)),[selected,setSelected]=useState(''),[selectedIds,setSelectedIds]=useState<string[]>([]),[jobs,setJobs]=useState<any[]>([]),[saved,setSaved]=useState<Workflow[]>([]),[savedId,setSavedId]=useState(''),[runtime,setRuntime]=useState<any>(null),[models,setModels]=useState<any[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[report,setReport]=useState<any>(null),[newType,setNewType]=useState('core.constant'),[inputText,setInputText]=useState('{}');
 const fileRef=useRef<HTMLInputElement>(null);
 const current=workflow.nodes.find(node=>node.id===selected);
 const projectScenes=useMemo(()=>scenes.filter(scene=>scene.projectId===activeProjectId),[scenes,activeProjectId]);
 const projectCharacters=useMemo(()=>characters.filter(character=>character.projectId===activeProjectId),[characters,activeProjectId]);
 const refresh=useCallback(async()=>{
  const [nodes,hardware,jobData,workflowData,modelData]=await Promise.all([
   api<{nodes:CatalogNode[]}>('/api/workflows/native/nodes'),
   api<any>('/api/local/python-runtime').catch(()=>null),
   api<{jobs:any[]}>('/api/workflows/native/jobs?projectId='+encodeURIComponent(activeProjectId)).catch(()=>({jobs:[]})),
   api<{workflows:Workflow[]}>('/api/workflows/native?projectId='+encodeURIComponent(activeProjectId)).catch(()=>({workflows:[]})),
   api<{models:any[]}>('/api/local/models').catch(()=>({models:[]})),
  ]);
  setCatalog(nodes.nodes||[]);setRuntime(hardware);setJobs(jobData.jobs||[]);setModels(modelData.models||[]);
  const localRows=await db.nativeWorkflows.where('projectId').equals(activeProjectId).toArray();
  const localNative:Workflow[]=[];
  for(const row of localRows){try{const parsed=JSON.parse(row.workflowJson||row.workflowSourceJson||'{}');if(parsed?.format==='multiai.workflow'&&parsed?.version===1)localNative.push(parsed);}catch{}}
  const merged=new Map<string,Workflow>();for(const item of [...(workflowData.workflows||[]),...localNative])merged.set(item.id,item);setSaved([...merged.values()].sort((a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||''))));
 },[activeProjectId]);
 useEffect(()=>{void refresh().catch(e=>setError(String(e)));},[refresh]);
 useEffect(()=>{const timer=window.setInterval(()=>{void refresh().catch(()=>{});},3000);return()=>window.clearInterval(timer);},[refresh]);
 useEffect(()=>{setWorkflow(emptyWorkflow(activeProjectId));setSelected('');setSelectedIds([]);},[activeProjectId]);
 useEffect(()=>{if(current)setInputText(JSON.stringify(current.inputs||{},null,2));else setInputText('{}');},[selected]);
 const updateNode=(nodeId:string,patch:Partial<WorkflowNode>)=>setWorkflow(old=>({...old,nodes:old.nodes.map(node=>node.id===nodeId?{...node,...patch}:node)}));
 const selectNode=(id:string,additive=false)=>{if(!additive){setSelected(id);setSelectedIds([id]);return;}setSelectedIds(old=>{const next=old.includes(id)?old.filter(item=>item!==id):[...old,id];setSelected(next.includes(id)?id:(next.at(-1)||''));return next;});};
 const moveNodes=(positions:Record<string,{x:number;y:number}>)=>setWorkflow(old=>({...old,nodes:old.nodes.map(node=>{const position=positions[node.id];return position?{...node,metadata:{...(node.metadata||{}),position}}:node;})}));
 const addNode=()=>{const spec=catalog.find(item=>item.type===newType);if(!spec)return;const id=newId();const node:WorkflowNode={id,type:spec.type,label:spec.title,inputs:{}};setWorkflow(old=>({...old,nodes:[...old.nodes,node]}));setSelected(id);setSelectedIds([id]);};
 const removeNodes=(ids:string[])=>{const removed=new Set(ids);setWorkflow(old=>({...old,nodes:old.nodes.filter(node=>!removed.has(node.id)),edges:old.edges.filter(edge=>!removed.has(edge.from.node)&&!removed.has(edge.to.node)),outputs:old.outputs.filter(output=>!removed.has(output.node))}));setSelectedIds(old=>old.filter(id=>!removed.has(id)));if(removed.has(selected))setSelected('');};
 const removeNode=(id:string)=>removeNodes([id]);
 const save=async()=>{setBusy(true);setError('');try{const result=await api<{workflow:Workflow}>('/api/workflows/native',{method:'POST',body:JSON.stringify({workflow:{...workflow,projectId:activeProjectId}})});setWorkflow(result.workflow);setSaved(old=>[result.workflow,...old.filter(item=>item.id!==result.workflow.id)]);setSavedId(result.workflow.id);
  const timestamp=now();await db.nativeWorkflows.put({id:result.workflow.id,projectId:activeProjectId,name:result.workflow.name,format:'api',workflowJson:JSON.stringify(result.workflow),workflowSourceJson:JSON.stringify(result.workflow),createdAt:timestamp,updatedAt:timestamp,revision:1});
  onNotice('Workflow nativo salvo no backend e na biblioteca local do navegador.');}catch(e){setError(String(e));throw e;}finally{setBusy(false);}};
 const execute=async()=>{setBusy(true);setError('');try{await save();const result=await api<{job:any}>('/api/workflows/native/'+encodeURIComponent(workflow.id)+'/execute',{method:'POST',body:JSON.stringify({context:{projectId:activeProjectId}})});setJobs(old=>[result.job,...old.filter(item=>item.id!==result.job.id)]);onNotice('Execução nativa enviada.');}catch(e){setError(String(e));}finally{setBusy(false);}};

 const applyInputs=()=>{try{const parsed=JSON.parse(inputText);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error('As entradas precisam ser um objeto JSON.');updateNode(selected,{inputs:parsed});setError('');}catch(e){setError('JSON de entradas inválido: '+String(e));}};
 const importFile=async(file?:File)=>{if(!file)return;setBusy(true);setError('');try{const source=JSON.parse(await file.text());const converted=await api<any>('/api/workflows/native/import',{method:'POST',body:JSON.stringify({workflow:source,name:file.name.replace(/\\.json$/i,'')})});const saved=await api<{workflow:Workflow}>('/api/workflows/native',{method:'POST',body:JSON.stringify({workflow:{...converted.workflow,projectId:activeProjectId}})});setWorkflow(saved.workflow);setSelected(saved.workflow.nodes[0]?.id||'');setSelectedIds(saved.workflow.nodes[0]?[saved.workflow.nodes[0].id]:[]);setReport(converted.report);
  const timestamp=now();await db.nativeWorkflows.put({id:saved.workflow.id,projectId:activeProjectId,name:saved.workflow.name,format:'api',workflowJson:JSON.stringify(saved.workflow),workflowSourceJson:JSON.stringify(saved.workflow),createdAt:timestamp,updatedAt:timestamp,revision:1});
  onNotice('JSON importado e preservado no formato interno MultiAI.');}catch(e){setError(String(e));}finally{setBusy(false);if(fileRef.current)fileRef.current.value='';}};
 const exportJson=()=>{const blob=new Blob([JSON.stringify(workflow,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const anchor=document.createElement('a');anchor.href=url;anchor.download=(workflow.name||'workflow-multiai').replace(/[^a-z0-9._-]+/gi,'-')+'.json';anchor.click();URL.revokeObjectURL(url);};
 const groups=useMemo(()=>{const map=new Map<string,CatalogNode[]>();for(const item of catalog){const list=map.get(item.category)||[];list.push(item);map.set(item.category,list);}return [...map.entries()];},[catalog]);
 return <section className="native-workflow-page">
  <header className="native-workflow-panel">
   <div className="native-workflow-panel-title"><Activity/><div><h2>Editor de workflows nativos MultiAI</h2><p>Engine própria de grafos. Não inicia, instala, consulta nem utiliza o runtime ComfyUI.</p></div></div>
   <div className="native-workflow-actions"><label>Workflow salvo<select value={savedId} onChange={event=>setSavedId(event.target.value)}><option value="">Atual (não salvo)</option>{saved.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label><button className="secondary-button" disabled={!savedId} onClick={()=>{const item=saved.find(entry=>entry.id===savedId);if(item){setWorkflow(item);setSelected(item.nodes[0]?.id||'');setSelectedIds(item.nodes[0]?[item.nodes[0].id]:[]);}}}>Abrir</button><label>Projeto<select value={activeProjectId} onChange={event=>onProjectChange(event.target.value)}>{projects.map(project=><option key={project.id} value={project.id}>{project.title}</option>)}</select></label><button className="secondary-button" onClick={()=>void refresh()}><RefreshCw size={14}/> Atualizar</button><button className="secondary-button" onClick={()=>fileRef.current?.click()}><Upload size={14}/> Importar JSON</button><input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={event=>void importFile(event.target.files?.[0])}/><button className="secondary-button" onClick={exportJson}><Download size={14}/> Exportar</button><button className="primary-button" disabled={busy} onClick={()=>void save().catch(()=>{})}><Save size={14}/> Salvar</button><button className="primary-button" disabled={busy||workflow.nodes.length===0} onClick={()=>void execute()}><Play size={14}/> Executar</button></div>
  </header>
  {error&&<div className="native-workflow-error"><AlertTriangle size={16}/>{error}</div>}
  {report&&<div className="native-workflow-notice"><FileJson size={16}/> Importação: {report.converted||0} tipos mapeados, {report.unsupported?.length||0} nós ainda não executáveis. O JSON original foi convertido sem prometer compatibilidade inexistente.</div>}
  <div className="native-workflow-grid">
   <aside className="native-workflow-panel">
    <h3>Biblioteca de nós ({catalog.length})</h3><p className="native-workflow-muted">Selecione uma categoria e adicione operadores ao grafo.</p>
    <label>Adicionar nó<select value={newType} onChange={event=>setNewType(event.target.value)}>{groups.map(([category,items])=><optgroup key={category} label={category}>{items.map(item=><option key={item.type} value={item.type}>{item.title} · {item.type}</option>)}</optgroup>)}</select></label>
    <button className="primary-button" onClick={addNode}><Plus size={14}/> Adicionar nó</button>
    <div className="native-workflow-node-list">{workflow.nodes.map(node=><button key={node.id} className={selected===node.id?'native-workflow-node selected':'native-workflow-node'} onClick={()=>setSelected(node.id)}><strong>{node.label||node.type}</strong><small>{node.type} · {node.id.slice(0,8)}</small>{node.executable===false&&<small className="warning">Não executável</small>}</button>)}</div>
   </aside>
   <main className="native-workflow-panel">
    <div className="native-workflow-panel-title"><Link2/><div><h3>Grafo do workflow</h3><p>{workflow.nodes.length} nós · {workflow.edges.length} conexões · formato multiai.workflow@1</p></div></div>
    <label>Nome do workflow<input value={workflow.name} onChange={event=>setWorkflow(old=>({...old,name:event.target.value}))}/></label>
    <NativeWorkflowCanvas nodes={workflow.nodes} edges={workflow.edges} catalog={catalog} selectedNodeId={selected} selectedNodeIds={selectedIds} onSelectNode={selectNode} onMoveNodes={moveNodes} onDeleteNodes={removeNodes} onConnect={(from,to)=>setWorkflow(old=>({...old,edges:[...old.edges,{id:newId(),from,to}]}))} onDeleteNode={removeNode} onRemoveEdge={edgeId=>setWorkflow(old=>({...old,edges:old.edges.filter(edge=>edge.id!==edgeId)}))} onAutoLayout={()=>setWorkflow(old=>({...old,nodes:old.nodes.map((node,index)=>({...node,metadata:{...(node.metadata||{}),position:{x:72+(index%3)*330,y:72+Math.floor(index/3)*230}}}))}))}/>
    {current&&<><h3>Configuração do nó selecionado</h3><p className="native-workflow-muted">{current.type} · {current.id}</p><textarea rows={10} value={inputText} onChange={event=>setInputText(event.target.value)} spellCheck={false}/><button className="secondary-button" onClick={applyInputs}>Aplicar entradas JSON</button></>}
   </main>
   <aside className="native-workflow-panel">
    <h3>Ambiente Diffusers</h3>{runtime?.selected?<><p><CheckCircle2 size={15}/> Python detectado: {runtime.selected.executable}</p><p>PyTorch: {runtime.selected.torch||'não instalado'}</p><p>Diffusers: {runtime.selected.modules?.diffusers?'disponível':'ausente'}</p><p>Compatível: {runtime.compatible?'sim':'não'}</p></>:<p className="native-workflow-muted">Nenhum ambiente Python compatível foi detectado.</p>}
    <p className="native-workflow-muted">O MultiAI reutiliza ambientes compatíveis. Se não encontrar PyTorch e Diffusers, provisiona um ambiente isolado na primeira inferência se houver um Python base instalado (pode exigir vários GB e download prolongado). O bootstrap do próprio interpretador Python ainda não está incluído. Dispositivos móveis sem backend Python compatível devem usar provedores online.</p>
    {!runtime?.compatible&&<button className="secondary-button" disabled={busy} onClick={()=>{setBusy(true);void api<any>('/api/local/python-runtime/provision',{method:'POST',body:'{}'}).then(setRuntime).catch(error=>setError(String(error))).finally(()=>setBusy(false));}}>Preparar ambiente Diffusers</button>}
    <h3>Modelos locais</h3>{models.length?models.map(model=><button className="native-workflow-node" key={model.id} onClick={()=>{if(!current)return;if(current.type==='sampling.k_sampler'||current.type==='video.generate'){const loaderId=newId();const loader:WorkflowNode={id:loaderId,type:'model.checkpoint.load',label:'Load '+model.name,inputs:{model:model.path}};setWorkflow(old=>({...old,nodes:[...old.nodes,loader],edges:[...old.edges.filter(edge=>!(edge.to.node===current.id&&edge.to.port==='model')),{id:newId(),from:{node:loaderId,port:'model'},to:{node:current.id,port:'model'}}]}));return;}const field=current.type==='model.lora.apply'?'lora':current.type==='model.vae.load'?'vae':current.type==='model.controlnet.load'?'controlnet':current.type==='image.load'?'path':'model';const nextInputs={...(current.inputs||{}),[field]:model.path};updateNode(current.id,{inputs:nextInputs});setInputText(JSON.stringify(nextInputs,null,2));}}><strong>{model.name}</strong><small>{model.path} · {model.verified?'manifest verificado':'importado/manual'}</small></button>):<p className="native-workflow-muted">Nenhum modelo na pasta data/models. Configure ou baixe modelos oficiais na biblioteca de modelos.</p>}
    <h3>Jobs recentes</h3>{jobs.slice(0,8).map(job=><div className="native-workflow-edge" key={job.id}><strong>{job.status}</strong><small>{job.id.slice(0,8)} · {job.workflowId}</small>{job.error&&<small className="warning">{typeof job.error==='string'?job.error:job.error.message}</small>}{job.resultUrl&&<small><a href={job.resultUrl} target="_blank" rel="noreferrer">Abrir vídeo gerado</a></small>}</div>)}{!jobs.length&&<p className="native-workflow-muted">Nenhuma execução registrada.</p>}
    <h3>Contexto do projeto</h3><p>{projectScenes.length} cenas · {projectCharacters.length} personagens</p>
   </aside>
  </div>
 </section>;
}

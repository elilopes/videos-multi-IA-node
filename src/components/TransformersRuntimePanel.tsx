import { useEffect, useState } from 'react';
import { Cpu, Download, RefreshCw, Play, Square, ShieldCheck, LoaderCircle, Database } from 'lucide-react';
import AuthNoticeText from './AuthNoticeText';

type Model = { id:string; name:string; repoId?:string|null; modelType?:string|null; architectures?:string[]; weightFormat?:string; sizeBytes?:number; installed:boolean; modelPath:string };
type Runtime = { engine:string; ready:boolean; profileId:string; torch?:string; transformers?:string; cudaAvailable?:boolean; cudaVersion?:string|null; cudaDevices?:Array<{index:number;name:string;backend:string;vendor:string;totalBytes:number;freeBytes:number|null;allocatedBytes:number;reservedBytes:number;capability:number[]|null}>; acceleratorDevices?:Array<{index:number;name:string;backend:string;vendor:string;totalBytes:number|null;freeBytes:number|null;allocatedBytes:number|null;reservedBytes:number|null;capability:number[]|null}>; rocmAvailable?:boolean; rocmVersion?:string|null; xpuAvailable?:boolean; mpsAvailable?:boolean; directmlAvailable?:boolean; supportedDevices?:string[]; recommendedDevice?:string; genericGpuNotes?:string; ram?:{totalBytes:number|null;availableBytes:number|null}; maxResident?:number; resident?:number; residentModels?:Array<{key:string;task:string;lastUsed:number;device:string;backend?:string;fallbackFrom?:string;fallbackReason?:string;deviceMap?:Record<string,string|number>;estimatedWeightBytes?:number}>; maxResidentWeightBytes?:number; estimatedResidentWeightBytes?:number; error?:string };
const request = async (url:string, init?:RequestInit) => {
  const response = await fetch(url,{credentials:'same-origin',...init,headers:{'content-type':'application/json',...(init?.headers||{})}});
  const data = await response.json().catch(()=>({}));
  if(!response.ok) throw new Error(data.error||'Falha na operação Transformers.');
  return data;
};
const bytes = (value=0) => value>=1024**3?(value/1024**3).toFixed(2)+' GB':value>=1024**2?(value/1024**2).toFixed(1)+' MB':value+' bytes';

export default function TransformersRuntimePanel({onNotice}:{onNotice:(message:string)=>void}) {
  const [runtime,setRuntime]=useState<Runtime|null>(null);
  const [models,setModels]=useState<Model[]>([]);
  const [repo,setRepo]=useState('');
  const [id,setId]=useState('');
  const [name,setName]=useState('');
  const [localPath,setLocalPath]=useState('');
  const [task,setTask]=useState('text-generation');
  const [device,setDevice]=useState('auto');
  const [selected,setSelected]=useState('');
  const [prompt,setPrompt]=useState('Explique em uma frase a finalidade deste modelo.');
  const [answer,setAnswer]=useState('');
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const refresh=async()=>{try{const [status,list]=await Promise.all([request('/api/local-ai/transformers/status'),request('/api/local-ai/transformers/models')]);setRuntime(status);setModels(list.models||[]);setError('');}catch(e){setError(String(e));}};
  useEffect(()=>{void refresh();},[]);
  const run=async(key:string,action:()=>Promise<void>)=>{setBusy(key);setError('');try{await action();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy('');}};
  const download=()=>run('download',async()=>{
    if(!repo.trim())throw new Error('Informe o repositório Hugging Face no formato organização/modelo.');
    const modelId=id.trim()||repo.trim().split('/').at(-1)?.toLowerCase().replace(/[^a-z0-9-]+/g,'-');
    const result=await request('/api/local-ai/transformers/download',{method:'POST',body:JSON.stringify({id:modelId,repoId:repo.trim(),name:name.trim()||undefined,revision:'main'})});
    setSelected(result.model.id);setRepo('');onNotice('Checkpoint Transformers baixado e registrado: '+result.model.name);await refresh();
  });
  const register=()=>run('register',async()=>{
    if(!localPath.trim()||!id.trim())throw new Error('Informe o ID e o caminho da pasta local do modelo.');
    const result=await request('/api/local-ai/transformers/register',{method:'POST',body:JSON.stringify({id:id.trim(),name:name.trim()||undefined,modelPath:localPath.trim()})});
    setSelected(result.model.id);onNotice('Modelo Transformers registrado: '+result.model.name);await refresh();
  });
  const validate=(modelId:string)=>run('validate:'+modelId,async()=>{const result=await request('/api/local-ai/transformers/'+encodeURIComponent(modelId)+'/validate',{method:'POST',body:'{}'});if(!result.valid)throw new Error('O modelo não contém pesos reconhecidos.');onNotice('Configuração e pesos Transformers validados.');});
  const load=(modelId:string)=>run('load:'+modelId,async()=>{const result=await request('/api/local-ai/transformers/'+encodeURIComponent(modelId)+'/load',{method:'POST',body:JSON.stringify({task,device,dtype:'auto'})});setSelected(modelId);onNotice(result.fallbackReason?('Modelo carregado com fallback: '+result.fallbackReason):('Modelo Transformers carregado para '+task+' em '+(result.backend||result.device||device)+'.'));await refresh();});
  const unload=()=>run('unload',async()=>{await request('/api/local-ai/transformers/unload',{method:'POST',body:JSON.stringify({})});onNotice('Modelos Transformers descarregados da memória.');await refresh();});
  const generate=()=>run('generate',async()=>{
    if(!selected||!prompt.trim())throw new Error('Selecione um modelo e informe o prompt.');
    if(task==='embeddings'){const result=await request('/api/local-ai/transformers/embeddings',{method:'POST',body:JSON.stringify({id:selected,input:[prompt],device})});const vector=result.data?.[0]||[];setAnswer('Dispositivo: '+(result.backend||result.device||device)+(result.fallbackReason?' ('+result.fallbackReason+')':'')+'\nEmbedding: '+vector.length+' dimensões\n'+JSON.stringify(vector.slice(0,12)));return;}
    if(task==='vision')throw new Error('A inferência de visão Transformers é acionada ao enviar uma imagem em uma conversa do projeto.');
    const result=await request('/api/local-ai/transformers/generate',{method:'POST',body:JSON.stringify({id:selected,prompt,maxTokens:512,temperature:0.7,device})});setAnswer((result.fallbackReason?'[Fallback: '+result.fallbackReason+']\n\n':'')+(result.text||''));
  });
  const detectedBackends=[
    runtime?.cudaAvailable?'CUDA':null,
    runtime?.rocmAvailable?'ROCm':null,
    runtime?.xpuAvailable?'Intel XPU':null,
    runtime?.mpsAvailable?'Apple MPS':null,
    runtime?.directmlAvailable?'DirectML':null
  ].filter(Boolean) as string[];
  const deviceOptions=runtime?.supportedDevices?.length?runtime.supportedDevices:['auto','cuda','rocm','xpu','mps','directml','cpu'];
  return <section className="section-block local-model-section">
    <div className="section-heading"><div><h2><Database size={17}/> Runtime Hugging Face · Transformers</h2><p>Execute checkpoints Transformers diretamente com PyTorch, sem Ollama e sem enviar prompts a APIs externas.</p></div><button className="secondary-button" onClick={()=>void refresh()} disabled={!!busy}><RefreshCw size={14}/> Atualizar</button></div>
    <div className="settings-card" style={{marginBottom:14}}>
      <strong>{runtime?.engine||'Transformers'} · {runtime?.ready?'Ambiente Python pronto':'Ambiente ainda não inicializado'}</strong>
      <p>{runtime?.ready?'PyTorch '+(runtime.torch||'')+' · Transformers '+(runtime.transformers||'')+' · Aceleradores: '+(detectedBackends.length?detectedBackends.join(', '):'nenhum (CPU)')+' · Recomendado: '+(runtime.recommendedDevice||'cpu').toUpperCase():'O ambiente isolado será provisionado na primeira operação de inferência ou download.'}</p>
      {runtime?.ram?.totalBytes?<small>RAM: {bytes(runtime.ram.availableBytes||0)} disponível de {bytes(runtime.ram.totalBytes)}.</small>:null}
      {runtime?.acceleratorDevices?.map(gpu=><small key={gpu.backend+'-'+gpu.index}>GPU {gpu.index} · {gpu.vendor} / {gpu.backend}: {gpu.name}{gpu.totalBytes? ' · memória total '+bytes(gpu.totalBytes):''}{gpu.freeBytes!==null&&gpu.freeBytes!==undefined?' · livre '+bytes(gpu.freeBytes):''}{gpu.allocatedBytes!==null&&gpu.allocatedBytes!==undefined?' · alocada '+bytes(gpu.allocatedBytes):''}{gpu.capability?.length?' · Compute '+gpu.capability.join('.'):''}</small>)}
      {runtime?.genericGpuNotes?<small>{runtime.genericGpuNotes}</small>:null}
      {runtime?.residentModels?.length?<small>Residentes: {runtime.residentModels.map(item=>item.key+' ('+item.task+' · '+(item.backend||item.device)+(item.fallbackFrom?' ← fallback de '+item.fallbackFrom:'')+')').join(' · ')}</small>:null}
      {runtime?.estimatedResidentWeightBytes!==undefined?<small>Pesos residentes estimados: {bytes(runtime.estimatedResidentWeightBytes)}{runtime.maxResidentWeightBytes?' / limite '+bytes(runtime.maxResidentWeightBytes):' · sem limite configurado'}.</small>:null}
      <div className="modal-actions" style={{justifyContent:'flex-start'}}><label>Tarefa<select value={task} onChange={e=>setTask(e.target.value)}><option value="text-generation">Geração de texto</option><option value="embeddings">Embeddings</option><option value="vision">Visão multimodal</option></select></label><label>Dispositivo<select value={device} onChange={e=>setDevice(e.target.value)}>{deviceOptions.map(opt=><option key={opt} value={opt}>{opt==='auto'?'Automático (GPU → CPU)':opt==='cuda'?'NVIDIA CUDA':opt==='rocm'?'AMD ROCm':opt==='xpu'?'Intel XPU':opt==='mps'?'Apple MPS':opt==='directml'?'Windows DirectML':'CPU'}</option>)}</select></label><label>Modelos residentes: {runtime?.resident??0}/{runtime?.maxResident??2}</label><button className="secondary-button" onClick={()=>void unload()} disabled={!!busy||!runtime?.resident}><Square size={14}/> Descarregar todos</button></div>
      {runtime?.error&&<small>{runtime.error}</small>}
    </div>
    <div className="settings-card" style={{marginBottom:14}}>
      <h3>Baixar checkpoint do Hugging Face</h3>
      <label>Repositório<input value={repo} onChange={e=>setRepo(e.target.value)} placeholder="organização/nome-do-modelo"/></label>
      <div className="modal-actions" style={{justifyContent:'flex-start'}}><label>ID local<input value={id} onChange={e=>setId(e.target.value)} placeholder="meu-modelo"/></label><label>Nome de exibição<input value={name} onChange={e=>setName(e.target.value)} placeholder="Nome do checkpoint"/></label><button className="primary-button" disabled={!!busy||!repo.trim()} onClick={()=>void download()}>{busy==='download'?<LoaderCircle size={14} className="spin"/>:<Download size={14}/>} Baixar e registrar</button></div>
      <p>O download usa o token HF_TOKEN/HUGGING_FACE_HUB_TOKEN do backend quando necessário. Repositórios com código remoto personalizado não são executados automaticamente.</p>
    </div>
    <div className="settings-card" style={{marginBottom:14}}>
      <h3>Registrar checkpoint já instalado</h3>
      <label>Caminho completo da pasta com config.json e pesos<input value={localPath} onChange={e=>setLocalPath(e.target.value)} placeholder="C:\Modelos\meu-transformer"/></label>
      <div className="modal-actions" style={{justifyContent:'flex-start'}}><button className="secondary-button" disabled={!!busy||!localPath.trim()||!id.trim()} onClick={()=>void register()}><Database size={14}/> Registrar pasta local</button></div>
    </div>
    <div className="settings-card">
      <h3>Biblioteca Transformers</h3>
      {!models.length?<p>Nenhum checkpoint Transformers registrado.</p>:models.map(model=><div className="provider-row" key={model.id} style={{flexWrap:'wrap'}}>
        <div className="provider-icon"><Cpu size={18}/></div><div className="provider-info"><strong>{model.name}</strong><small>{model.id} · {model.modelType||'arquitetura não identificada'} · {model.weightFormat||'pesos'} · {bytes(model.sizeBytes)}</small><small>{model.architectures?.join(', ')||model.repoId||model.modelPath}</small></div>
        {selected===model.id&&<span className="planned-pill">Selecionado</span>}
        <button className="secondary-button" disabled={!!busy||!model.installed} onClick={()=>void validate(model.id)}><ShieldCheck size={14}/> Validar</button>
        <button className="secondary-button" disabled={!!busy||!model.installed} onClick={()=>void load(model.id)}>{busy==='load:'+model.id?<LoaderCircle size={14} className="spin"/>:<Play size={14}/>} Carregar</button>
        <button className="secondary-button" disabled={!!busy} onClick={()=>setSelected(model.id)}>Selecionar</button>
      </div>)}
    </div>
    <div className="settings-card" style={{marginTop:14}}>
      <h3><Play size={16}/> Testar geração Transformers</h3><label>Prompt<textarea rows={3} value={prompt} onChange={e=>setPrompt(e.target.value)}/></label><button className="primary-button" disabled={!!busy||!selected||task==='vision'} onClick={()=>void generate()}>{busy==='generate'?<LoaderCircle size={14} className="spin"/>:<Play size={14}/>} {task==='embeddings'?'Gerar embedding':'Gerar texto'}</button>{answer&&<pre className="model-result" style={{whiteSpace:'pre-wrap'}}>{answer}</pre>}
    </div>
    {error&&<p className="chat-disclaimer" role="alert"><AuthNoticeText message={error}/></p>}
    <p className="chat-disclaimer">Suporte inicial: AutoTokenizer, AutoModelForCausalLM, AutoModel para embeddings e AutoProcessor com AutoModelForImageTextToText/AutoModelForVision2Seq para visão. Compatibilidade efetiva depende da arquitetura e da versão de Transformers. trust_remote_code permanece desativado.</p>
  </section>;
}

import { useEffect, useState } from 'react';
import { Cpu, Download, RefreshCw, Play, Square, ShieldCheck, MessageSquare, LoaderCircle } from 'lucide-react';
import AuthNoticeText from './AuthNoticeText';

type Model = { id:string; name:string; modelVersion:string; quantization:string|null; sizeBytes:number; sha256:string; formatVersion:number; tensorCount:number; installed:boolean; loaded:boolean; loadedTask?:string[]; projector?:{sizeBytes?:number} };
type Runtime = { engine:string; executable:string; executableAvailable:boolean; ready:boolean; loaded?:{id:string;baseUrl:string;task:string}; instances?:{id:string;task:string;inFlight:number}[]; maxInstances?:number; models:Model[] };
const json = async (url:string, init?:RequestInit) => {
  const response = await fetch(url,{credentials:'same-origin',...init,headers:{'content-type':'application/json',...(init?.headers||{})}});
  const data = await response.json().catch(()=>({}));
  if(!response.ok) throw new Error(data.error||'Falha na operação do runtime local.');
  return data;
};
const bytes = (value:number) => value >= 1024**3 ? (value/1024**3).toFixed(2)+' GB' : value >= 1024**2 ? (value/1024**2).toFixed(1)+' MB' : value+' bytes';

export default function NativeLlmPanel({onNotice}:{onNotice:(message:string)=>void}) {
  const [runtime,setRuntime]=useState<Runtime|null>(null);
  const [sourcePath,setSourcePath]=useState('');
  const [projectorPath,setProjectorPath]=useState('');
  const [projectorModelId,setProjectorModelId]=useState('');
  const [modelId,setModelId]=useState('');
  const [selectedModel,setSelectedModel]=useState('');
  const [task,setTask]=useState('chat');
  const [name,setName]=useState('');
  const [version,setVersion]=useState('1.0');
  const [contextSize,setContextSize]=useState(4096);
  const [gpuLayers,setGpuLayers]=useState('auto');
  const [prompt,setPrompt]=useState('Resuma em uma frase para que serve este modelo.');
  const [answer,setAnswer]=useState('');
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const refresh=async()=>{try{const [status,list]=await Promise.all([json('/api/local-ai/runtime'),json('/api/local-ai/gguf/models')]);setRuntime({...status,models:list.models||[]});setError('');}catch(e){setError(String(e));}};
  useEffect(()=>{void refresh();},[]);
  const run=async(key:string,action:()=>Promise<void>)=>{setBusy(key);setError('');try{await action();}catch(e){setError(String(e));}finally{setBusy('');}};
  const importModel=()=>run('import',async()=>{
    if(!sourcePath.trim())throw new Error('Informe o caminho local completo do arquivo .gguf.');
    const id=modelId.trim()||name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
    const result=await json('/api/local-ai/gguf/import',{method:'POST',body:JSON.stringify({sourcePath:sourcePath.trim(),id,name:name.trim()||undefined,modelVersion:version})});
    onNotice('Modelo GGUF importado e registrado: '+result.model.name);setSourcePath('');await refresh();
  });
  const validate=(id:string)=>run('validate:'+id,async()=>{const result=await json('/api/local-ai/gguf/'+encodeURIComponent(id)+'/validate',{method:'POST',body:'{}'});onNotice(result.valid?'Integridade SHA-256 e cabeçalho GGUF confirmados.':'A validação do modelo falhou.');await refresh();});
  const load=(id:string)=>run('load:'+id,async()=>{await json('/api/local-ai/gguf/'+encodeURIComponent(id)+'/load',{method:'POST',body:JSON.stringify({contextSize,gpuLayers,task})});setSelectedModel(id);onNotice('Modelo '+id+' carregado no runtime nativo para '+task+'.');await refresh();});
  const unload=()=>run('unload',async()=>{await json('/api/local-ai/gguf/unload',{method:'POST',body:'{}'});onNotice('Modelo descarregado da memória.');await refresh();});
  const chat=()=>run('chat',async()=>{
    if(!prompt.trim())throw new Error('Digite uma mensagem para testar o modelo.');
    if(!selectedModel)throw new Error('Selecione o modelo GGUF carregado.');
    if(task==='embeddings'){
      const result=await json('/api/local-ai/embeddings',{method:'POST',body:JSON.stringify({model:selectedModel,input:[prompt]})});
      const vector=result.data?.[0];
      setAnswer('Embedding: '+(vector?.length||0)+' dimensões\n'+JSON.stringify(vector?.slice(0,12)||[]));
      return;
    }
    if(task!=='chat')throw new Error('Para testar visão, envie uma imagem pela conversa multimodal.');
    const result=await json('/api/local-ai/chat',{method:'POST',body:JSON.stringify({model:selectedModel,messages:[{role:'user',content:prompt}],maxTokens:512})});
    setAnswer(result.choices?.[0]?.message?.content||JSON.stringify(result));
  });
  return <section className="section-block local-model-section">
    <div className="section-heading"><div><h2><Cpu size={17}/> Runtime nativo de LLM · GGUF</h2><p>Inferência local gerenciada pelo Multi IA com llama.cpp. Não requer Ollama nem conexão com API externa.</p></div><button className="secondary-button" onClick={()=>void refresh()} disabled={!!busy}><RefreshCw size={14}/> Atualizar</button></div>
    <div className="settings-card" style={{marginBottom:14}}>
      <strong>{runtime?.engine||'llama.cpp'} · {runtime?.executableAvailable?'Executável detectado':'Executável não detectado'}</strong>
      <p>{runtime?.ready?(runtime.instances||[]).map(item=>item.id+' ('+item.task+')').join(' · '):'Nenhum modelo residente.'} {runtime?.ready?'· '+(runtime.instances?.length||0)+'/'+(runtime.maxInstances||3)+' instâncias':''} {runtime?.executableAvailable?'':'Configure MULTIAI_LLAMA_SERVER_PATH para o executável llama-server compatível.'}</p>
      <div className="modal-actions" style={{justifyContent:'flex-start'}}><label>Tarefa<select value={task} onChange={e=>setTask(e.target.value)}><option value="chat">Chat</option><option value="vision">Visão</option><option value="embeddings">Embeddings</option></select></label><label>Contexto<select value={contextSize} onChange={e=>setContextSize(Number(e.target.value))}><option value={2048}>2K</option><option value={4096}>4K</option><option value={8192}>8K</option><option value={16384}>16K</option><option value={32768}>32K</option></select></label><label>Camadas GPU<select value={gpuLayers} onChange={e=>setGpuLayers(e.target.value)}><option value="auto">Automático</option><option value="0">CPU</option><option value="20">20 camadas</option><option value="40">40 camadas</option><option value="80">80 camadas</option></select></label>{runtime?.ready&&<button className="secondary-button" onClick={()=>void unload()} disabled={!!busy}><Square size={14}/> Descarregar</button>}</div>
    </div>
    <div className="settings-card" style={{marginBottom:14}}>
      <h3>Importar e registrar modelo GGUF</h3>
      <p>O arquivo precisa estar acessível no computador que executa o backend Node. Modelos Q4, Q5 e Q8 são preservados na quantização original.</p>
      <label>Caminho completo do arquivo .gguf<input value={sourcePath} onChange={e=>setSourcePath(e.target.value)} placeholder="C:\\Modelos\\modelo-Q4_K_M.gguf ou /models/model-Q5_K_M.gguf"/></label>
      <div className="modal-actions" style={{justifyContent:'flex-start'}}><label>ID<input value={modelId} onChange={e=>setModelId(e.target.value)} placeholder="modelo-local"/></label><label>Nome<input value={name} onChange={e=>setName(e.target.value)} placeholder="Nome do modelo"/></label><label>Versão<input value={version} onChange={e=>setVersion(e.target.value)} placeholder="1.0"/></label><button className="primary-button" disabled={!!busy||!sourcePath.trim()} onClick={()=>void importModel()}>{busy==='import'?<LoaderCircle size={14} className="spin"/>:<Download size={14}/>} Importar GGUF</button></div>
    </div>
    <div className="settings-card" style={{marginBottom:14}}>
      <h3>Projetor multimodal de visão (mmproj)</h3>
      <p>Importe o arquivo mmproj GGUF correspondente ao modelo para habilitar análise local de imagens. O projetor precisa ser compatível com a arquitetura do modelo.</p>
      <div className="modal-actions" style={{justifyContent:'flex-start'}}><label>ID do modelo registrado<input value={projectorModelId} onChange={e=>setProjectorModelId(e.target.value)} placeholder="modelo-local"/></label><label>Caminho do projetor .gguf<input value={projectorPath} onChange={e=>setProjectorPath(e.target.value)} placeholder="C:\\Modelos\\mmproj-model-f16.gguf"/></label><button className="secondary-button" disabled={!!busy||!projectorPath.trim()||!projectorModelId.trim()} onClick={()=>void run('projector',async()=>{const result=await json('/api/local-ai/gguf/projector',{method:'POST',body:JSON.stringify({modelId:projectorModelId.trim(),sourcePath:projectorPath.trim()})});onNotice('Projetor multimodal registrado para '+result.modelId+'.');setProjectorPath('');await refresh();})}><Download size={14}/> Importar mmproj</button></div>
    </div>
    <div className="settings-card">
      <h3>Biblioteca de modelos</h3>
      {!runtime?.models?.length?<p>Nenhum modelo GGUF registrado. Importe um arquivo para começar.</p>:runtime.models.map(model=><div key={model.id} className="provider-row" style={{flexWrap:'wrap'}}>
        <div className="provider-icon"><Cpu size={18}/></div><div className="provider-info"><strong>{model.name}</strong><small>{model.id} · {model.modelVersion} · {model.quantization||'quantização não identificada'} · {bytes(model.sizeBytes)}</small><small>GGUF v{model.formatVersion} · {model.tensorCount.toLocaleString('pt-BR')} tensores · SHA-256 {model.sha256.slice(0,16)}…</small>{(model as any).projector&&<small>Projetor mmproj registrado · {(model as any).projector.sizeBytes?bytes((model as any).projector.sizeBytes):''}</small>}</div>
        {model.loaded&&<span className="planned-pill">Carregado: {(model.loadedTask||[]).join(', ')}</span>}
        <button className="secondary-button" disabled={!!busy||!model.installed} onClick={()=>setSelectedModel(model.id)}>Selecionar</button>
        <button className="secondary-button" disabled={!!busy||!model.installed} onClick={()=>void validate(model.id)}><ShieldCheck size={14}/> Validar</button>
        <button className="secondary-button" disabled={!!busy||!model.installed||(model.loadedTask||[]).includes(task)||!runtime.executableAvailable} onClick={()=>void load(model.id)}>{busy==='load:'+model.id?<LoaderCircle size={14} className="spin"/>:<Play size={14}/>} Carregar</button>
      </div>)}
    </div>
    <div className="settings-card" style={{marginTop:14}}>
      <h3><MessageSquare size={16}/> Testar inferência local</h3><textarea rows={3} value={prompt} onChange={e=>setPrompt(e.target.value)}/><button className="primary-button" disabled={!!busy||!runtime?.ready||!selectedModel||task==='vision'} onClick={()=>void chat()}>{busy==='chat'?<LoaderCircle size={14} className="spin"/>:<Play size={14}/>} {task==='embeddings'?'Gerar embedding':'Executar prompt'}</button>{answer&&<pre className="model-result" style={{whiteSpace:'pre-wrap'}}>{answer}</pre>}
    </div>
    {error&&<p className="chat-disclaimer" role="alert"><AuthNoticeText message={error}/></p>}
    <p className="chat-disclaimer">O runtime mantém múltiplas instâncias residentes de llama.cpp, limitadas por MULTIAI_LLAMA_MAX_INSTANCES, e expõe todas no status. Os servidores filhos escutam somente em localhost. A instalação do llama-server é específica para CPU/GPU e driver; o Multi IA não instala um binário incompatível automaticamente.</p>
  </section>;
}

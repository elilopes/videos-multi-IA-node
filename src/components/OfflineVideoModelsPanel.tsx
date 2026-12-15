import { useEffect, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { Cpu, Download, ExternalLink, LoaderCircle } from 'lucide-react';
import { isProviderEnabled, setProviderEnabled, subscribeProviderPreferences } from '../lib/provider-preferences';

type OfflineVideoModel = {
  id: string;
  family: string;
  variant: string;
  description: string;
  downloads: { label: string; url: string; repo?: string }[];
};

const models: OfflineVideoModel[] = [
  { id:'wan21', family:'Wan 2.1 · Alibaba', variant:'1.3B · T2V', description:'Variante compacta de texto para vídeo.', downloads:[{label:'Pesos oficiais',url:'https://huggingface.co/Wan-AI/Wan2.1-T2V-1.3B',repo:'Wan-AI/Wan2.1-T2V-1.3B'},{label:'Catálogo Wan',url:'https://huggingface.co/Wan-AI/models'}] },
  { id:'wan21-14b', family:'Wan 2.1 · Alibaba', variant:'14B · T2V / I2V', description:'Variantes de 14B para geração e animação de imagem.', downloads:[{label:'Pesos oficiais I2V 14B',url:'https://huggingface.co/Wan-AI/Wan2.1-I2V-14B-480P',repo:'Wan-AI/Wan2.1-I2V-14B-480P'},{label:'Catálogo Wan',url:'https://huggingface.co/Wan-AI/models'}] },
  { id:'wan22', family:'Wan 2.2 · Alibaba', variant:'5B · TI2V', description:'Modelo unificado de texto/imagem para vídeo.', downloads:[{label:'Pesos oficiais',url:'https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B',repo:'Wan-AI/Wan2.2-TI2V-5B'},{label:'Catálogo Wan',url:'https://huggingface.co/Wan-AI/models'}] },
  { id:'wan22-14b', family:'Wan 2.2 · Alibaba', variant:'14B', description:'Variantes de alta capacidade; selecione o checkpoint e workflow compatíveis no catálogo.', downloads:[{label:'Catálogo oficial Wan',url:'https://huggingface.co/Wan-AI/models'}] },
  { id:'ltx096', family:'LTX-Video · Lightricks', variant:'0.9.6', description:'Versão anterior da família LTX-Video.', downloads:[{label:'Repositório oficial',url:'https://huggingface.co/Lightricks/LTX-Video'}] },
  { id:'ltx098', family:'LTX-Video · Lightricks', variant:'0.9.8 · 2B / 13B', description:'Variantes de 2B e 13B; confirme os arquivos e workflows no repositório.', downloads:[{label:'Repositório oficial',url:'https://huggingface.co/Lightricks/LTX-Video'}] },
  { id:'ltx2', family:'LTX-2 · Lightricks', variant:'LTX-2 / LTX-2.5', description:'Família audiovisual para geração de vídeo; requisitos variam por variante.', downloads:[{label:'Pesos LTX-2',url:'https://huggingface.co/Lightricks/LTX-2',repo:'Lightricks/LTX-2'},{label:'Código e instruções',url:'https://github.com/Lightricks/LTX-2'}] },
  { id:'hunyuan13', family:'HunyuanVideo · Tencent', variant:'13B', description:'Modelo de vídeo de grande porte. Requer GPU, memória e workflow compatíveis.', downloads:[{label:'Pesos oficiais',url:'https://huggingface.co/tencent/HunyuanVideo',repo:'tencent/HunyuanVideo'}] },
  { id:'hunyuan15', family:'HunyuanVideo-1.5 · Tencent', variant:'1.5', description:'Nova geração da família HunyuanVideo.', downloads:[{label:'Código e instruções',url:'https://github.com/Tencent-Hunyuan/HunyuanVideo-1.5'}] },
  { id:'mochi', family:'Mochi · Genmo', variant:'1 Preview', description:'Modelo aberto de geração de vídeo.', downloads:[{label:'Pesos oficiais',url:'https://huggingface.co/genmo/mochi-1-preview',repo:'genmo/mochi-1-preview'}] },
  { id:'cog2', family:'CogVideoX · THUDM / Zhipu AI', variant:'2B', description:'Variante de 2B parâmetros.', downloads:[{label:'Código, pesos e instruções',url:'https://github.com/THUDM/CogVideo'}] },
  { id:'cog5', family:'CogVideoX · THUDM / Zhipu AI', variant:'5B', description:'Variante de 5B parâmetros.', downloads:[{label:'Código, pesos e instruções',url:'https://github.com/THUDM/CogVideo'}] },
  { id:'cog15', family:'CogVideoX1.5 · THUDM / Zhipu AI', variant:'5B', description:'Versão 1.5 de 5B parâmetros.', downloads:[{label:'Código, pesos e instruções',url:'https://github.com/THUDM/CogVideo'}] },
  { id:'skyv1', family:'SkyReels · Skywork AI', variant:'V1', description:'Primeira geração SkyReels.', downloads:[{label:'Repositório oficial',url:'https://github.com/SkyworkAI/SkyReels-V2'}] },
  { id:'skyv2', family:'SkyReels · Skywork AI', variant:'V2 · 1.3B / 14B', description:'Variantes de diferentes portes para geração de vídeo.', downloads:[{label:'Repositório oficial',url:'https://github.com/SkyworkAI/SkyReels-V2'}] },
  { id:'skyv3', family:'SkyReels-V3 · Skywork AI', variant:'19B A2V', description:'Modelo de animação de imagem com áudio; verifique os requisitos oficiais.', downloads:[{label:'Pesos oficiais',url:'https://huggingface.co/Skywork/SkyReels-V3-A2V-19B',repo:'Skywork/SkyReels-V3-A2V-19B'}] },
  { id:'skya', family:'SkyReels · Skywork AI', variant:'A1 / A2', description:'Variantes orientadas a animação e áudio; disponibilidade depende dos checkpoints oficiais.', downloads:[{label:'Repositório oficial',url:'https://github.com/SkyworkAI/SkyReels-V2'},{label:'SkyReels V3 A2V',url:'https://huggingface.co/Skywork/SkyReels-V3-A2V-19B'}] },
  { id:'pyramid', family:'Pyramid-Flow', variant:'SD3', description:'Modelo de geração de vídeo baseado em fluxo.', downloads:[{label:'Código e instruções',url:'https://github.com/jy0205/Pyramid-Flow'}] },
  { id:'pyramid-mini', family:'Pyramid-Flow', variant:'miniFLUX', description:'Variante miniFLUX.', downloads:[{label:'Pesos oficiais',url:'https://huggingface.co/rain1011/pyramid-flow-miniflux',repo:'rain1011/pyramid-flow-miniflux'},{label:'Código e instruções',url:'https://github.com/jy0205/Pyramid-Flow'}] },
  { id:'svd', family:'Stable Video Diffusion · Stability AI', variant:'SVD / SVD-XT / SVD-XT 1.1', description:'Família de image-to-video; consulte as variantes e licenças no repositório.', downloads:[{label:'Código e checkpoints',url:'https://github.com/Stability-AI/generative-models'}] },
  { id:'opensora', family:'Open-Sora · HPC-AI Tech', variant:'1.0 / 1.2 / 2.0', description:'Projeto aberto de geração de vídeo; dependências e pesos variam por versão.', downloads:[{label:'Código, pesos e instruções',url:'https://github.com/hpcaitech/Open-Sora'}] }
];

export default function OfflineVideoModelsPanel({onNotice}:{onNotice:(message:string)=>void}) {
  const [busy,setBusy]=useState('');
  const [status,setStatus]=useState('');
  const [,setPreferenceVersion]=useState(0);
  useEffect(()=>subscribeProviderPreferences(()=>setPreferenceVersion(v=>v+1)),[]);
  const toggle=(id:string)=>setProviderEnabled(id,!isProviderEnabled(id));
  const download=async(repo:string,key:string)=>{
    if(!isTauri()){onNotice('O download direto para a pasta local exige o aplicativo desktop. Use o link oficial para baixar no navegador.');return;}
    setBusy(key);setStatus('');
    try{const path=await invoke<string>('download_hf_model',{modelId:'custom:'+repo});setStatus(repo+' baixado em '+path);onNotice('Download concluído: '+repo);}
    catch(e){setStatus(String(e));onNotice('Não foi possível baixar '+repo+'. Confira o Hugging Face CLI, espaço em disco e permissões.');}
    finally{setBusy('');}
  };
  return <section className="section-block local-model-section">
    <div className="section-heading"><div><h2><Cpu size={17}/> Geradores de vídeo offline</h2><p>Catálogo de modelos abertos para execução local. Os links apontam para os repositórios oficiais de código ou pesos.</p></div><span className="planned-pill">Execução via ComfyUI / runtime compatível</span></div>
    <div className="chat-disclaimer">O download dos pesos não instala automaticamente dependências nem garante execução. Confira licença, versão do workflow, VRAM/RAM, espaço em disco e requisitos do modelo. Na Web, use o link oficial; o download direto pelo aplicativo está disponível no desktop Tauri para repositórios Hugging Face.</div>
    <div className="local-model-grid">{models.map(m=><article className="local-model-card" key={m.id}><div className="local-model-top"><div className="provider-icon"><Download size={18}/></div><span className="planned-pill">{m.variant}</span><button className="secondary-button provider-toggle" aria-pressed={isProviderEnabled('offline:'+m.id)} onClick={()=>toggle('offline:'+m.id)}>{isProviderEnabled('offline:'+m.id)?'Ativado':'Desativado'}</button></div><strong>{m.family}</strong><p>{m.description}</p><div className="offline-download-links">{m.downloads.map(link=><div key={link.url+link.label}><a href={link.url} target="_blank" rel="noreferrer">{link.label} <ExternalLink size={12}/></a>{link.repo&&<button className="secondary-button" disabled={!!busy} onClick={()=>void download(link.repo!,m.id)}>{busy===m.id?<><LoaderCircle size={14} className="spin"/> Baixando…</>:<><Download size={14}/> Baixar para desktop</>}</button>}</div>)}</div></article>)}</div>
    {status&&<div className="model-result">{status}</div>}
    <div className="settings-card"><div className="section-heading"><h3>ComfyUI · runtime local</h3><button className="secondary-button provider-toggle" aria-pressed={isProviderEnabled('offline:comfyui')} onClick={()=>toggle('offline:comfyui')}>{isProviderEnabled('offline:comfyui')?'Ativado':'Desativado'}</button></div><p>Interface para carregar workflows e executar os modelos compatíveis deste catálogo. Instale o ComfyUI e os nós/dependências exigidos por cada workflow.</p><a href="https://github.com/comfyanonymous/ComfyUI" target="_blank" rel="noreferrer">Baixar / instalar ComfyUI <ExternalLink size={13}/></a><p><small>O ComfyUI já possui uma área própria no estúdio para conexão, importação de workflow, execução e histórico. A instalação do runtime e dos modelos é feita no computador do usuário.</small></p></div>
  </section>;
}

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Cpu, Download, ExternalLink, LoaderCircle, RefreshCw, Settings2, Trash2, X } from 'lucide-react';
import AuthNoticeText from './AuthNoticeText';
type Runtime='diffusers'|'native';
type Model={id:string;family:string;variant:string;description:string;downloads:{label:string;url:string;repo?:string}[];params:string;vram:string;ram:string;capabilities:string[];limitations:string[];runtimes:Runtime[];nativeNotes:string};
const common=(id:string,family:string,variant:string,description:string,downloads:Model['downloads'],params:string,vram:string,ram:string,capabilities:string[],limitations:string[],runtimes:Runtime[]=['native'],nativeNotes='Use a implementação oficial da versão/checkpoint selecionado.'):Model=>({id,family,variant,description,downloads,params,vram,ram,capabilities,limitations,runtimes,nativeNotes});
const models:Model[]=[
common('wan21','Wan 2.1 · Alibaba','1.3B · T2V','Variante compacta de texto para vídeo.',[{label:'Pesos oficiais',url:'https://huggingface.co/Wan-AI/Wan2.1-T2V-1.3B',repo:'Wan-AI/Wan2.1-T2V-1.3B'},{label:'Catálogo Wan',url:'https://huggingface.co/Wan-AI/models'}],'1,3B','8–12 GB (estimativa)','16 GB+',['Texto para vídeo','Geração local'],['Requer pesos, VAE e tokenizer compatíveis.','VRAM varia conforme resolução, frames e precisão.'],['native']),
common('wan21-14b','Wan 2.1 · Alibaba','14B · T2V / I2V','Variantes 14B para geração e animação de imagem.',[{label:'Pesos oficiais T2V 14B',url:'https://huggingface.co/Wan-AI/Wan2.1-T2V-14B',repo:'Wan-AI/Wan2.1-T2V-14B'},{label:'Pesos oficiais I2V 14B',url:'https://huggingface.co/Wan-AI/Wan2.1-I2V-14B-480P',repo:'Wan-AI/Wan2.1-I2V-14B-480P'},{label:'Catálogo Wan',url:'https://huggingface.co/Wan-AI/models'}],'14B','24–48 GB (estimativa)','32 GB+',['Texto para vídeo','Imagem para vídeo conforme checkpoint'],['Modelo pesado; offload reduz VRAM e velocidade.','Selecionar variante T2V ou I2V correta.'],['native']),
common('wan22','Wan 2.2 · Alibaba','5B · TI2V','Modelo unificado de texto/imagem para vídeo.',[{label:'Pesos oficiais',url:'https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B',repo:'Wan-AI/Wan2.2-TI2V-5B'}],'5B','12–16 GB (estimativa)','24–32 GB',['Texto para vídeo','Imagem para vídeo'],['Confirmar versão de código e checkpoint.'],['native']),
common('wan22-14b','Wan 2.2 · Alibaba','14B','Variantes de alta capacidade.',[{label:'Pesos oficiais T2V 14B',url:'https://huggingface.co/Wan-AI/Wan2.2-T2V-A14B',repo:'Wan-AI/Wan2.2-T2V-A14B'},{label:'Pesos oficiais I2V 14B',url:'https://huggingface.co/Wan-AI/Wan2.2-I2V-A14B',repo:'Wan-AI/Wan2.2-I2V-A14B'},{label:'Catálogo oficial Wan',url:'https://huggingface.co/Wan-AI/models'}],'14B','24–48 GB+ (estimativa)','32–64 GB',['T2V/I2V conforme checkpoint'],['Confirmar checkpoint exato; alto consumo de VRAM.'],['native']),
common('ltx096','LTX-Video · Lightricks','0.9.6 · 2B','Pipeline oficial legado com checkpoint 2B distilled.',[{label:'Checkpoint 0.9.6 oficial',url:'https://huggingface.co/Lightricks/LTX-Video/blob/main/ltxv-2b-0.9.6-distilled-04-25.safetensors'},{label:'Código oficial',url:'https://github.com/Lightricks/LTX-Video'}],'2B','8–16 GB (estimativa)','16–32 GB',['Texto para vídeo','Imagem para vídeo'],['Versão legada; LTX-2.5 é recomendado para novos projetos. Baixe o checkpoint e coloque-o em modelos/ltx096/.'],['native']),
common('ltx098','LTX-Video · Lightricks','0.9.8 · 2B / 13B','Pipeline oficial legado multi-scale distilled.',[{label:'Checkpoint 13B',url:'https://huggingface.co/Lightricks/LTX-Video/blob/main/ltxv-13b-0.9.8-distilled.safetensors'},{label:'Checkpoint 2B',url:'https://huggingface.co/Lightricks/LTX-Video/blob/main/ltxv-2b-0.9.8-distilled.safetensors'},{label:'Spatial upscaler',url:'https://huggingface.co/Lightricks/LTX-Video/blob/main/ltxv-spatial-upscaler-0.9.8.safetensors'},{label:'Código oficial',url:'https://github.com/Lightricks/LTX-Video'}],'2B ou 13B','2B: 8–12 GB; 13B: 24 GB+ (estimativa)','16–32 GB',['Texto para vídeo','Imagem para vídeo'],['Baixe o checkpoint da variante e o spatial upscaler 0.9.8; coloque ambos em modelos/ltx098/. LTX-2.5 é recomendado para novos projetos.'],['native']),
common('ltx2','LTX-2.5 · Lightricks','22B · audiovisual','Geração nativa de vídeo e áudio pelo pipeline oficial LTX-2.5.',[{label:'Pesos oficiais LTX-2.5',url:'https://huggingface.co/Lightricks/LTX-2.5',repo:'Lightricks/LTX-2.5'},{label:'Código oficial',url:'https://github.com/Lightricks/LTX-2'}],'22B','32–80 GB+ (estimativa; FP8/offload pode reduzir VRAM)','64 GB+',['Texto para vídeo','Imagem para vídeo','Áudio e vídeo sincronizados'],['Exige o conjunto completo de componentes split do LTX-2.5 e Gemma 4 LTX.','A instalação oficial usa LTX-Core e LTX-Pipelines; requer CUDA e bastante espaço.'],['native']),
common('ltx23','LTX-2.3 · Lightricks','22B · audiovisual','Geração sincronizada de vídeo e áudio, com checkpoints dev e distilled.',[{label:'Pesos oficiais',url:'https://huggingface.co/Lightricks/LTX-2.3',repo:'Lightricks/LTX-2.3'},{label:'Versão FP8',url:'https://huggingface.co/Lightricks/LTX-2.3-fp8',repo:'Lightricks/LTX-2.3-fp8'},{label:'Código oficial',url:'https://github.com/Lightricks/LTX-2'}],'22B','32–80 GB+ (estimativa; FP8/offload pode reduzir VRAM)','64 GB+',['Texto para vídeo','Imagem para vídeo','Áudio e vídeo sincronizados'],['O adaptador usa checkpoint distilled 1.1 e spatial upscaler; Gemma 3 12B é baixado automaticamente. Exige Linux, Python 3.12 e CUDA >12.7.'],['native']),
common('minimax-h3','MiniMax H3 · MiniMax','33B · FL2VA / Ref2VA','Modelo multimodal aberto para geração de áudio e vídeo, incluindo primeiro/último frame e referências.',[{label:'Pesos oficiais FL2VA / Ref2VA',url:'https://huggingface.co/MiniMaxAI/MiniMax-H3',repo:'MiniMaxAI/MiniMax-H3'},{label:'Documentação oficial do modelo',url:'https://huggingface.co/MiniMaxAI/MiniMax-H3'}],'33B','Multi-GPU; estimativa 80 GB+ total','128 GB+',['Texto para áudio e vídeo','Primeiro/último quadro','Imagem/vídeo/áudio de referência'],['Licença MiniMax H3 Community License; confirme os termos antes de baixar/usar.','O repositório contém famílias FL2VA e Ref2VA e pode exigir várias GPUs.'],['native']),
common('hunyuan13','HunyuanVideo · Tencent','13B','Modelo de vídeo de grande porte.',[{label:'Pesos oficiais',url:'https://huggingface.co/tencent/HunyuanVideo',repo:'tencent/HunyuanVideo'},{label:'Código oficial',url:'https://github.com/Tencent-Hunyuan/HunyuanVideo'}],'13B','45–60 GB+ (estimativa oficial, conforme resolução)','48–64 GB',['Texto para vídeo'],['Exige Linux, GPU NVIDIA CUDA; inferência oficial pode exigir 45–60 GB de VRAM. Em Windows, use WSL2/Linux.'],['native']),
common('hunyuan15','HunyuanVideo-1.5 · Tencent','8.3B · T2V / I2V','Pipeline oficial Tencent para texto e imagem em vídeo.',[{label:'Pesos oficiais',url:'https://huggingface.co/tencent/HunyuanVideo-1.5/tree/main'},{label:'Instruções de checkpoints',url:'https://github.com/Tencent-Hunyuan/HunyuanVideo-1.5/blob/main/checkpoints-download.md'},{label:'Código oficial',url:'https://github.com/Tencent-Hunyuan/HunyuanVideo-1.5'}],'8.3B','14 GB mínimo oficial com offload; varia por resolução','32 GB+',['Texto para vídeo','Imagem para vídeo'],['O checkpoint deve corresponder à tarefa (T2V/I2V) e resolução escolhida.','Linux + NVIDIA CUDA; pesos são componentes grandes.'],['native']),
common('mochi','Mochi · Genmo','10B · Preview · 480p','Pipeline oficial Genmo com CPU offload.',[{label:'Pesos oficiais',url:'https://huggingface.co/genmo/mochi-1-preview',repo:'genmo/mochi-1-preview'},{label:'Código oficial',url:'https://github.com/genmoai/mochi'}],'10B','60 GB (referência oficial em GPU única)','64 GB+',['Texto para vídeo'],['Saída nativa 848×480. Requer Python 3.11+, uv.lock oficial e FFmpeg. CPU offload é suportado; inferência GPU ainda precisa ser validada no hardware.'],['native']),
common('cog2','CogVideoX · THUDM','2B','Variante de 2B parâmetros.',[{label:'Código e pesos',url:'https://github.com/THUDM/CogVideo'}],'2B','8–12 GB (estimativa)','16 GB',['Texto para vídeo','Imagem para vídeo conforme versão'],['Recursos variam entre variantes T2V e I2V.'],['diffusers']),
common('cog5','CogVideoX · THUDM','5B','Variante de 5B parâmetros.',[{label:'Código e pesos',url:'https://github.com/THUDM/CogVideo'}],'5B','16–24 GB (estimativa)','24–32 GB',['Texto para vídeo','Imagem para vídeo conforme pipeline'],['Consumo superior à variante 2B.'],['diffusers']),
common('cog15','CogVideoX1.5 · THUDM','5B','Versão 1.5 de 5B parâmetros.',[{label:'Código e pesos',url:'https://github.com/THUDM/CogVideo'}],'5B','16–24 GB (estimativa)','24–32 GB',['Texto para vídeo','Imagem para vídeo conforme versão 1.5'],['Não intercambiar pesos 1.5 com pipelines anteriores.'],['diffusers']),
common('skyv1','SkyReels V1 · Skywork AI','V1 · Hunyuan T2V / I2V','Modelo human-centric de geração de vídeo com variantes T2V e I2V.',[{label:'Pesos oficiais T2V',url:'https://huggingface.co/Skywork/SkyReels-V1-Hunyuan-T2V',repo:'Skywork/SkyReels-V1-Hunyuan-T2V'},{label:'Pesos oficiais I2V',url:'https://huggingface.co/Skywork/SkyReels-V1-Hunyuan-I2V',repo:'Skywork/SkyReels-V1-Hunyuan-I2V'},{label:'Código oficial',url:'https://github.com/SkyworkAI/SkyReels-V1'}],'Consultar release V1','Não estimável sem checkpoint exato','32 GB+',['Geração conforme release'],['Usa video_generate.py oficial; T2V e I2V exigem repositórios de pesos correspondentes.'],['native']),
common('skyv2','SkyReels · Skywork AI','V2 · 1.3B / 14B','Variantes de diferentes portes.',[{label:'Coleção oficial de pesos',url:'https://huggingface.co/collections/Skywork/skyreels-v2-6801b1b93df627d441d0d0d9'},{label:'Código oficial',url:'https://github.com/SkyworkAI/SkyReels-V2'}],'1.3B ou 14B','1.3B: 12–16 GB; 14B: 24–48 GB (estimativa)','32 GB+',['Geração conforme modo do modelo'],['Coloque o checkpoint em modelos/skyv2/T2V ou modelos/skyv2/I2V; o nome da pasta identifica a tarefa oficial. Consumo varia com resolução e frames.'],['native']),
common('skyv3','SkyReels-V3 · Skywork AI','Reference-to-Video · 19B','Geração de vídeo guiada por imagem de referência.',[{label:'Pesos oficiais Reference2Video',url:'https://huggingface.co/Skywork/SkyReels-V3-Reference2Video',repo:'Skywork/SkyReels-V3-Reference2Video'},{label:'Código oficial',url:'https://github.com/SkyworkAI/SkyReels-V3'}],'19B','48 GB+ (estimativa)','64 GB+',['Imagem de referência para vídeo'],['Pipeline oficial de referência para vídeo; exige imagem inicial, checkpoint e CUDA.'],['native']),
common('skya','SkyReels A2 · Skywork AI','A2 · composição de elementos em vídeo','Framework de geração controlável que compõe elementos visuais em vídeo.',[{label:'Pesos oficiais',url:'https://huggingface.co/Skywork/SkyReels-A2',repo:'Skywork/SkyReels-A2'},{label:'Código oficial',url:'https://github.com/SkyworkAI/SkyReels-A2'}],'14B baseado em Wan 2.1','Validar pelo checkpoint','32–64 GB',['Composição de elementos em vídeo'],['Exige exatamente três imagens de referência (pessoa/elemento, objeto e cenário), CUDA e pesos A2.'],['native']),
common('skya1','SkyReels A1 · Skywork AI','Animação de retrato','Framework para animação de retratos.',[{label:'Pesos oficiais',url:'https://huggingface.co/Skywork/SkyReels-A1',repo:'Skywork/SkyReels-A1'},{label:'Código oficial',url:'https://github.com/SkyworkAI/SkyReels-A1'}],'Modelo de animação','Validar pelo checkpoint','32 GB+',['Animação de retrato / imagem para vídeo'],['Exige retrato + vídeo de condução; FLAME, MediaPipe e SMIRK; Linux, Python 3.10 e CUDA. Áudio também exige assets DiffPoseTalk baixados manualmente do Google Drive oficial.'],['native']),
common('pyramid','Pyramid-Flow','SD3','Modelo de geração de vídeo baseado em fluxo.',[{label:'Código oficial',url:'https://github.com/jy0205/Pyramid-Flow'}],'Conforme configuração','24 GB+ (estimativa)','32 GB',['Texto para vídeo'],['O runtime oficial requer Python 3.8.10; configure MULTIAI_PYTHON_PYRAMID e use CUDA.'],['native']),
common('pyramid-mini','Pyramid-Flow','miniFLUX','Variante miniFLUX.',[{label:'Pesos oficiais',url:'https://huggingface.co/rain1011/pyramid-flow-miniflux',repo:'rain1011/pyramid-flow-miniflux'},{label:'Código oficial',url:'https://github.com/jy0205/Pyramid-Flow'}],'Conforme card do modelo','Validar pelo release','24 GB',['Geração conforme pipeline miniFLUX'],['O runtime oficial requer Python 3.8.10; configure MULTIAI_PYTHON_PYRAMID e use CUDA.'],['native']),
common('svd','Stable Video Diffusion · Stability AI','SVD / XT / XT 1.1','Família image-to-video.',[{label:'Código e checkpoints',url:'https://github.com/Stability-AI/generative-models'}],'Varia por SVD/XT','8–16 GB (estimativa)','16–32 GB',['Imagem para vídeo','Clipes curtos'],['Exige imagem inicial; não é T2V nativo.','Verificar licença e limites de frames.'],['diffusers']),
common('opensora','Open-Sora · HPC-AI Tech','1.0 / 1.2 / 2.0','Projeto aberto de geração de vídeo com snapshots oficiais para as famílias 1.x e 2.0.',[{label:'Pesos oficiais Open-Sora 1.x',url:'https://huggingface.co/hpcai-tech/Open-Sora',repo:'hpcai-tech/Open-Sora'},{label:'Pesos oficiais Open-Sora 2.0',url:'https://huggingface.co/hpcai-tech/Open-Sora-v2',repo:'hpcai-tech/Open-Sora-v2'},{label:'Código oficial',url:'https://github.com/hpcaitech/Open-Sora'}],'Varia por release','32–80 GB+ (estimativa)','64 GB+',['Texto para vídeo conforme release'],['Open-Sora 2.0 requer o código e as dependências correspondentes.','A geração pelo estúdio depende de workflow/custom nodes compatíveis; não há adaptador nativo Node/Python integrado.'],['native']),
common('onlyflow','OnlyFlow · Obvious Research','Condicionamento por fluxo óptico','Pipeline nativo video-to-video que reinterpreta um vídeo-fonte com condicionamento por fluxo óptico; não é T2V/I2V autônomo.',[{label:'Pesos oficiais',url:'https://huggingface.co/obvious-research/onlyflow',repo:'obvious-research/onlyflow'},{label:'Artigo e código',url:'https://arxiv.org/abs/2411.10501'}],'Componente auxiliar','Depende do pipeline hospedeiro','Depende do pipeline hospedeiro',['Condicionamento de movimento por optical flow'],['Exige vídeo-fonte, Linux, Python 3.12, CUDA, Stable Diffusion 1.5, IP-Adapter SD15, AnimateDiff e RAFT; os pesos auxiliares são baixados e verificados.'],['native'])
];

type Hardware={platform?:string;arch?:string;cpuCount?:number;ramTotalGB?:number;ramFreeGB?:number;gpu?:{name:string;memoryTotalMB?:number;memoryFreeMB?:number;memoryType?:string;sharedMemory?:boolean;sharedMemoryMaxMB?:number;driver?:string}[];cuda?:{available:boolean;version?:string;detail?:string};torchHardware?:{accelerator?:string;device?:string;torchVersion?:string;devices?:any[]};gpuDetection?:string;detection?:string};
const STORAGE='multiai-native-offline-runtime-v2';
const formatModelSize=(bytes:number)=>{
 if(!Number.isFinite(bytes)||bytes<=0)return '0 MiB';
 if(bytes>=1024**3)return (bytes/1024**3).toFixed(2).replace('.',',')+' GiB ('+Math.round(bytes/1024/1024).toLocaleString('pt-BR')+' MiB)';
 if(bytes>=1024**2)return (bytes/1024**2).toFixed(1).replace('.',',')+' MiB';
 return Math.round(bytes/1024).toLocaleString('pt-BR')+' KiB';
};
const formatShortSize=(bytes:number)=>{
 if(!Number.isFinite(bytes)||bytes<=0)return '0 MiB';
 if(bytes>=1024**3)return (bytes/1024**3).toFixed(2).replace('.',',')+' GiB';
 if(bytes>=1024**2)return (bytes/1024**2).toFixed(1).replace('.',',')+' MiB';
 return Math.round(bytes/1024).toLocaleString('pt-BR')+' KiB';
};
const formatPercent=(value?:number)=>{
 const n=Number(value||0);
 if(!Number.isFinite(n)||n<=0)return '0%';
 if(n>=100)return '100%';
 return n.toFixed(1).replace('.',',')+'%';
};
const formatEta=(seconds?:number|null)=>{
 const s=Number(seconds||0);
 if(!Number.isFinite(s)||s<=0)return '';
 const h=Math.floor(s/3600),m=Math.floor((s%3600)/60),rem=Math.floor(s%60);
 if(h>0)return `${h}h ${String(m).padStart(2,'0')}m`;
 if(m>0)return `${m}m ${String(rem).padStart(2,'0')}s`;
 return `${rem}s`;
};
const formatTransferRate=(bytes:number)=>bytes>=1024**2?(bytes/1024**2).toFixed(1).replace('.',',')+' MiB/s':(bytes/1024).toFixed(0)+' KiB/s';
const readApiJson=async(response:Response)=>{const body=await response.text();let data:any;try{data=body?JSON.parse(body):null;}catch{throw new Error('O servidor local respondeu com dados inválidos (HTTP '+response.status+'). Reinicie o MultiAI e tente novamente.');}if(!response.ok)throw new Error(data?.error||'O servidor local não conseguiu concluir a operação (HTTP '+response.status+').');return data;};
const describeRequestError=(error:unknown,action:string,model?:Model)=>{
 const raw=error instanceof Error?error.message:String(error||'');
 if(error instanceof TypeError&&/fetch/i.test(raw)||/failed to fetch|networkerror|load failed/i.test(raw)){
  const operation=action==='prepare'?'preparar o ambiente de execução':action==='download'?'baixar os pesos do modelo':action==='validate'?'validar o modelo':action==='delete'?'remover o modelo':'consultar os serviços locais';
  return 'Não foi possível conectar ao servidor local para '+operation+(model?' de '+model.family:'')+'. O navegador não recebeu uma resposta do backend. Verifique se o terminal do MultiAI continua executando npm start, se não houve erro na inicialização do servidor e se a página está aberta no mesmo endereço/porta do backend. Depois, use “Atualizar diagnóstico” e tente novamente. Detalhe técnico: '+(error instanceof TypeError?'falha de comunicação de rede (TypeError)':raw.replace(/failed to fetch/ig,'falha de comunicação de rede')||'conexão recusada ou interrompida')+'.';
 }
 if(error instanceof TypeError&&/network/i.test(raw))return 'A conexão com o servidor local foi interrompida durante a operação. Verifique o backend e tente novamente. Detalhe técnico: '+raw+'.';
 if(error instanceof Error)return raw||'Ocorreu um erro inesperado durante a operação local.';
 return 'Não foi possível concluir a operação local. '+raw;
};
export default function OfflineVideoModelsPanel({onNotice}:{onNotice:(message:string)=>void}){
 const [selected,setSelected]=useState<Model|null>(null),[runtime,setRuntime]=useState<Runtime>('native'),[variant,setVariant]=useState('default'),[hardware,setHardware]=useState<Hardware|null>(null),[python,setPython]=useState<any>(null),[installedModels,setInstalledModels]=useState<any[]>([]),[busy,setBusy]=useState(''),[error,setError]=useState(''),[confirmDeleteId,setConfirmDeleteId]=useState(''),[downloadProgress,setDownloadProgress]=useState<any>(null),[downloadJobs,setDownloadJobs]=useState<Record<string,any>>({}),[diskPartials,setDiskPartials]=useState<Record<string,any>>({}),[runtimeProgress,setRuntimeProgress]=useState<Record<string,any>>({}),[modelSizes,setModelSizes]=useState<Record<string,any>>({});
 const configPanelRef=useRef<HTMLDivElement|null>(null);
 const pollTokensRef=useRef<Record<string,number>>({});
 const mountedRef=useRef(true);
 const [choices,setChoices]=useState<Record<string,Runtime>>(()=>{try{return JSON.parse(localStorage.getItem(STORAGE)||'{}')}catch{return {}}});
 const runtimeOf=(model:Model):Runtime=>{const saved=choices[model.id];return saved&&model.runtimes.includes(saved)?saved:model.runtimes[0]||'native';};
 useEffect(()=>{mountedRef.current=true;return()=>{mountedRef.current=false;};},[]);
 const pollDownloadJob=async(jobId:string,modelId:string,setBusyState=true)=>{
  const token=(pollTokensRef.current[modelId]||0)+1;
  pollTokensRef.current[modelId]=token;
  if(setBusyState)setBusy('download:'+modelId);
  try{
   let finished=false;
   while(!finished&&mountedRef.current&&pollTokensRef.current[modelId]===token){
    const status=await fetch('/api/local/models/downloads/'+encodeURIComponent(jobId),{credentials:'same-origin'}).then(readApiJson);
    const job=status.job;
    if(!mountedRef.current||pollTokensRef.current[modelId]!==token)return;
    setDownloadProgress({modelId,...job});
    setDownloadJobs(prev=>({...prev,[modelId]:job}));
    if(job.status==='completed'){
     finished=true;
     onNotice('Snapshot oficial baixado e verificado: '+modelId+'.');
     await refresh(false);
    }else if(job.status==='cancelled'||job.status==='interrupted'){
     finished=true;
     setError(job.error||'Download interrompido. Os dados parciais foram preservados.');
     await refresh(false);
    }else if(job.status==='failed'){
     finished=true;
     throw new Error(job.error||'Falha no download do modelo.');
    }else{
     await new Promise(resolve=>window.setTimeout(resolve,1000));
    }
   }
  }catch(e){
   const message=describeRequestError(e,'download',models.find(m=>m.id===modelId));
   if(mountedRef.current){setError(message);onNotice(message);}
  }finally{
   if(setBusyState&&mountedRef.current&&pollTokensRef.current[modelId]===token)setBusy(current=>current==='download:'+modelId?'':current);
  }
 };
 const refresh=async(resumeActive=true)=>{
  const [hardwareResult,pythonResult,modelsResult,downloadsResult]=await Promise.all([
   fetch('/api/local/hardware',{credentials:'same-origin'}).then(readApiJson).catch(()=>null),
   fetch('/api/local/python-runtime',{credentials:'same-origin'}).then(readApiJson).catch(()=>null),
   fetch('/api/local/models',{credentials:'same-origin'}).then(readApiJson).catch(()=>({models:[]})),
   fetch('/api/local/models/downloads',{credentials:'same-origin'}).then(readApiJson).catch(()=>({jobs:[],partials:{}}))
  ]);
  if(!mountedRef.current)return;
  setHardware(hardwareResult);setPython(pythonResult);setInstalledModels(modelsResult.models||[]);
  setDiskPartials(downloadsResult.partials||{});
  const latestByModel:Record<string,any>={};
  for(const job of (Array.isArray(downloadsResult.jobs)?downloadsResult.jobs:[])){
   if(job?.modelId&&!latestByModel[job.modelId])latestByModel[job.modelId]=job;
  }
  setDownloadJobs(latestByModel);
  if(resumeActive){
   const activeJob=(Array.isArray(downloadsResult.jobs)?downloadsResult.jobs:[]).find((j:any)=>['queued','running','cancelling'].includes(j.status));
   if(activeJob){
    setDownloadProgress({modelId:activeJob.modelId,...activeJob});
    void pollDownloadJob(activeJob.id,activeJob.modelId,true);
   }
  }
  void fetch('/api/local/models/sizes',{credentials:'same-origin'}).then(readApiJson).then(data=>{if(mountedRef.current)setModelSizes(data.sizes||{});}).catch(()=>{});
 };
 useEffect(()=>{void refresh(true);},[]);
 useEffect(()=>{if(selected)configPanelRef.current?.scrollIntoView({behavior:'smooth',block:'start'});},[selected]);
 const chooseRuntime=(model:Model,next:Runtime)=>{setRuntime(next);const value={...choices,[model.id]:next};setChoices(value);localStorage.setItem(STORAGE,JSON.stringify(value));window.dispatchEvent(new CustomEvent('multiai-offline-runtime-changed',{detail:{[model.id]:next}}));};
 const request=async(action:string,target:Model|null=selected)=>{
  if(!target)return;setBusy(action+':'+target.id);setError('');
  try{
   if(action==='download'){
    const prior=downloadJobs[target.id]||modelSizes[target.id]||diskPartials[target.id];
    const priorBytes=Number(prior?.completedBytes||prior?.downloadedBytes||prior?.partialBytes||0);
    const priorTotal=Number(prior?.totalBytes||modelSizes[target.id]?.totalBytes||0);
    setDownloadProgress({modelId:target.id,status:'queued',phase:'queued',percent:priorTotal>0?Math.min(99.9,Math.round(priorBytes/priorTotal*1000)/10):0,completedFiles:prior?.completedFiles||0,totalFiles:prior?.totalFiles||modelSizes[target.id]?.files||0,completedBytes:priorBytes,totalBytes:priorTotal,weightsBytes:modelSizes[target.id]?.weightsBytes||0,resumedBytes:priorBytes});
    const response=await fetch('/api/local/models/download',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({modelId:target.id,variant:target.id===selected?.id?variant:'default'})});
    const started=await readApiJson(response);
    const jobId=started.job?.id;
    if(!jobId)throw new Error('O backend não retornou o identificador do download.');
    if(started.job){setDownloadProgress({modelId:target.id,...started.job});setDownloadJobs(prev=>({...prev,[target.id]:started.job}));}
    await pollDownloadJob(jobId,target.id,false);
    return;
   }
   if(action==='prepare'){
    setRuntimeProgress(previous=>({...previous,[target.id]:{modelId:target.id,status:'queued',phase:'queued',label:'Preparação aguardando execução',history:[]}}));
    const response=await fetch('/api/local-ai/install',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({runtime,modelId:target.id})});
    const started=await readApiJson(response);
    const jobId=started.job?.id;
    if(!jobId)throw new Error('O backend não retornou o identificador da preparação.');
    let finished=false;
    while(!finished){
      const status=await fetch('/api/local-ai/install/jobs/'+encodeURIComponent(jobId),{credentials:'same-origin'}).then(readApiJson);
      const job=status.job;
      setRuntimeProgress(previous=>({...previous,[target.id]:{modelId:target.id,...job}}));
      if(job.status==='completed'){
        finished=true;
        if(runtime==='diffusers')setPython(job.result);
        onNotice('Runtime preparado com sucesso para '+target.id+'.');
        await refresh(false);
      }else if(job.status==='failed'){
        throw new Error(job.error||'Falha ao preparar runtime.');
      }else await new Promise(resolve=>window.setTimeout(resolve,1200));
    }
    return;
   }
   if(action==='validate'){
    if(runtime==='diffusers'){const result=await fetch('/api/local/python-runtime?refresh=1',{credentials:'same-origin'}).then(readApiJson);setPython(result);if(!result.compatible)throw new Error('PyTorch e Diffusers ainda não estão disponíveis.');}
    else{const response=await fetch('/api/local-ai/validate',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({runtime:'native',modelId:target.id})});const data=await readApiJson(response);onNotice(data.result?.available?'Adaptador nativo validado.':'Validação concluída; consulte o relatório.');}
    return;
   }
  }catch(e){const message=describeRequestError(e,action,target);setError(message);onNotice(message);}finally{setBusy('');}
 };
 const cancelDownload=async(targetId?:string)=>{
  const jobId=targetId?downloadJobs[targetId]?.id:downloadProgress?.id;
  if(!jobId)return;
  try{
   const result=await readApiJson(await fetch('/api/local/models/downloads/'+encodeURIComponent(jobId)+'/cancel',{method:'POST',credentials:'same-origin'}));
   if(result.job){
    setDownloadProgress((previous:any)=>previous?.id===jobId?{...previous,...result.job}:previous);
    setDownloadJobs(prev=>({...prev,[result.job.modelId]:result.job}));
   }
  }catch(e){const message=describeRequestError(e,'download',selected||undefined);setError(message);onNotice(message);}
 };
 const deleteModel=async(model:Model)=>{
  setBusy('delete:'+model.id);setError('');setConfirmDeleteId('');
  try{
   await readApiJson(await fetch('/api/local/models/'+encodeURIComponent(model.id),{method:'DELETE',credentials:'same-origin'}));
   onNotice('Modelo movido para a lixeira local: '+model.id+'.');await refresh(false);
  }catch(e){const message=describeRequestError(e,'delete',model);setError(message);onNotice(message);}finally{setBusy('');}
 };
 const getModelProgress=(modelId:string)=>{
  if(downloadProgress?.modelId===modelId)return downloadProgress;
  if(downloadJobs[modelId])return downloadJobs[modelId];
  const sizeInfo=modelSizes[modelId];
  const partial=diskPartials[modelId];
  if(partial?.resumable||sizeInfo?.resumable){
   const total=Number(sizeInfo?.totalBytes||0);
   const done=Number(sizeInfo?.downloadedBytes||partial?.downloadedBytes||partial?.partialBytes||0);
   const pct=total>0?Math.min(99.9,Math.round(done/total*1000)/10):0;
   return {modelId,status:'interrupted',phase:'interrupted',percent:pct,completedBytes:done,totalBytes:total,weightsBytes:sizeInfo?.weightsBytes||0,remainingBytes:total>0?Math.max(0,total-done):0,resumedBytes:done,resumable:true};
  }
  return null;
 };
 const activeRuntimeProgress=selected?runtimeProgress[selected.id]:null;
 const selectedDownload=selected?getModelProgress(selected.id):null;
 const selectedSize=selected?modelSizes[selected.id]:null;
 const vram=hardware?.gpu?.reduce((max,gpu)=>Math.max(max,gpu.memoryTotalMB||0),0)||0;
 return <section className="offline-models-panel" style={{display:'grid',gap:14}}>
  <header style={{display:'flex',gap:12,alignItems:'center',justifyContent:'space-between',flexWrap:'wrap'}}><div><h2>Modelos de vídeo locais</h2><p>Biblioteca de pesos e adaptadores nativos. A geração local usa adaptadores nativos e Diffusers.</p></div><button className="secondary-button" onClick={()=>void refresh(true)}><RefreshCw size={14}/> Atualizar diagnóstico</button></header>
  {error&&<div className="studio-error" role="alert"><AlertTriangle size={15}/><span><AuthNoticeText message={error}/></span></div>}
  <div className="studio-panel" style={{display:'grid',gap:6}}><strong>Hardware e runtime</strong><span>{hardware?.platform||navigator.platform} · {hardware?.cpuCount||navigator.hardwareConcurrency||'CPU'} núcleos</span><span>{hardware?.gpu?.length?hardware.gpu.map(gpu=>gpu.name+(gpu.memoryTotalMB?' ('+(gpu.memoryTotalMB/1024).toFixed(1)+' GB reportados)':'')+(gpu.sharedMemory?(gpu.sharedMemoryMaxMB!=null?' · memória compartilhada até '+(gpu.sharedMemoryMaxMB/1024).toFixed(1)+' GB':' · memória compartilhada (limite não informado)'):'')).join(', '):'Nenhum adaptador gráfico detectado pelo backend'}</span><span>CUDA: {hardware?.cuda?.available?'disponível':'não detectado'} · VRAM dedicada reportada: {vram?(vram/1024).toFixed(1)+' GB':'não informada'}</span><span>PyTorch: {python?.selected?.torch||hardware?.torchHardware?.torchVersion||'não detectado'} · Dispositivo: {hardware?.torchHardware?.device||'não identificado'} · Diffusers: {python?.selected?.modules?.diffusers?'disponível':'ausente'}</span><span>{hardware?.cuda?.detail||hardware?.detection||''}</span><span>Execução local: {python?.localExecutionSupported===false?'não suportada nesta plataforma':'dependente do ambiente e do modelo'}</span></div>
  <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(260px,1fr))',gap:10}}>{models.map(model=>{
   const local=installedModels.find(item=>item.id===model.id);
   const sizeInfo=modelSizes[model.id];
   const prog=getModelProgress(model.id);
   const hasResumable=Boolean(!local?.verified&&(prog&&['cancelled','failed','interrupted'].includes(prog.status)||diskPartials[model.id]?.resumable||sizeInfo?.resumable));
   const isActive=Boolean(prog&&['queued','running','cancelling'].includes(prog.status));
   const totalReal=local?.totalBytes||sizeInfo?.totalBytes||prog?.totalBytes||0;
   const weightsReal=local?.weightsBytes||sizeInfo?.weightsBytes||prog?.weightsBytes||0;
   return <article key={model.id} className="studio-panel" style={{display:'grid',gap:7}}>
    <div><strong>{model.family}</strong><div style={{fontSize:11,color:'var(--muted)'}}>{model.variant} · Total: {totalReal?formatModelSize(totalReal):sizeInfo?'indisponível':'consultando tamanho oficial…'}</div>{weightsReal>0&&<div style={{fontSize:11,color:'var(--muted)'}}>Pesos: {formatShortSize(weightsReal)}{sizeInfo?.weightsFiles?` (${sizeInfo.weightsFiles} arq. de pesos / ${sizeInfo.files} no total)`:''}</div>}</div>
    <p>{model.description}</p>
    <div style={{fontSize:10,color:'var(--muted)'}}>Parâmetros: {model.params} · VRAM: {model.vram} · RAM: {model.ram}</div>
    {(isActive||hasResumable)&&prog&&<div style={{display:'grid',gap:4}}>
     <div style={{display:'flex',justifyContent:'space-between',fontSize:11}}><span>{isActive?'Baixando…':'Parcial preservado'}</span><strong>{formatPercent(prog.percent)}</strong></div>
     <div style={{height:6,background:'var(--border)',borderRadius:6,overflow:'hidden'}}><div style={{height:'100%',width:Math.max(0,Math.min(100,prog.percent||0))+'%',background:'var(--accent)',transition:'width .25s'}}/></div>
     <span style={{fontSize:10,color:'var(--muted)'}}>{formatShortSize(prog.completedBytes||0)}{prog.totalBytes>0?' / '+formatShortSize(prog.totalBytes):''}{prog.bytesPerSecond>0?' · '+formatTransferRate(prog.bytesPerSecond):''}{prog.etaSeconds>0?' · ETA '+formatEta(prog.etaSeconds):''}</span>
    </div>}
    <div style={{display:'flex',gap:5,flexWrap:'wrap'}}>{model.capabilities.map(cap=><span key={cap} className="studio-muted">{cap}</span>)}</div>
    <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
     <span className="studio-muted">{local?.verified?'Local: manifest verificado':hasResumable?'Retomável':local?'Pasta parcial/sem manifesto':'Pesos não detectados'}</span>
     {!local?.verified&&<button className={hasResumable?'primary-button':'secondary-button'} disabled={!!busy} onClick={()=>{setSelected(model);setRuntime(runtimeOf(model));setVariant('default');void request('download',model);}}>{busy==='download:'+model.id?<LoaderCircle size={13}/>:<Download size={13}/>} {hasResumable?'Retomar download':'Baixar pesos'}</button>}
     {isActive&&<button className="secondary-button" disabled={prog?.status==='cancelling'} onClick={()=>void cancelDownload(model.id)}><X size={13}/> Cancelar</button>}
     {local&&(confirmDeleteId===model.id?<><button className="secondary-button" disabled={!!busy} onClick={()=>void deleteModel(model)}>{busy==='delete:'+model.id?<LoaderCircle size={13}/>:<Trash2 size={13}/>} Confirmar exclusão</button><button className="secondary-button" disabled={!!busy} onClick={()=>setConfirmDeleteId('')}>Cancelar</button></>:<button className="secondary-button" disabled={!!busy} onClick={()=>setConfirmDeleteId(model.id)}><Trash2 size={13}/> Excluir modelo</button>)}
     <button className="secondary-button" onClick={()=>{setSelected(model);setRuntime(runtimeOf(model));setVariant('default');}}><Settings2 size={13}/> Configurar</button>
    </div>
   </article>;
  })}</div>
  {selected&&<div ref={configPanelRef} className="studio-panel" style={{display:'grid',gap:10,scrollMarginTop:24}}><div style={{display:'flex',justifyContent:'space-between',gap:10}}><div><h3>{selected.family} · {selected.variant}</h3><p>{selected.description}</p>{selectedSize?.available&&<small style={{color:'var(--muted)'}}>Tamanho real: {formatModelSize(selectedSize.totalBytes)}{selectedSize.weightsBytes>0?' · Pesos: '+formatShortSize(selectedSize.weightsBytes):''}{selectedSize.files?' · '+selectedSize.files+' arquivo(s)':''}</small>}</div><button className="icon-button" onClick={()=>setSelected(null)}><X size={16}/></button></div>
   <label>Runtime<select value={runtime} onChange={event=>chooseRuntime(selected,event.target.value as Runtime)}>{selected.runtimes.map(item=><option key={item} value={item}>{item==='diffusers'?'PyTorch + Diffusers':'Adaptador nativo do modelo'}</option>)}</select></label>
   <label>Variante<input value={variant} onChange={event=>setVariant(event.target.value)} placeholder="default, t2v, i2v…"/></label>
   <div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button className="primary-button" disabled={!!busy} onClick={()=>void request('download')}>{busy==='download:'+selected.id?<LoaderCircle size={14}/> :<Download size={14}/>} {selectedDownload&&['cancelled','failed','interrupted'].includes(selectedDownload.status)?'Retomar download':'Baixar pesos oficiais'}</button><button className="secondary-button" disabled={!!busy} onClick={()=>void request('prepare')}>{busy==='prepare:'+selected.id?<LoaderCircle size={14}/>:<Cpu size={14}/>} Preparar runtime</button><button className="secondary-button" disabled={!!busy} onClick={()=>void request('validate')}>{busy==='validate:'+selected.id?<LoaderCircle size={14}/>:<CheckCircle2 size={14}/>} Validar</button></div>
   {activeRuntimeProgress?.modelId===selected.id&&<div className="studio-panel" style={{display:'grid',gap:8}}><div style={{display:'flex',justifyContent:'space-between',gap:8,flexWrap:'wrap'}}><strong>{activeRuntimeProgress.status==='completed'?'Runtime preparado':activeRuntimeProgress.status==='failed'?'Falha ao preparar runtime':'Preparando runtime · '+(activeRuntimeProgress.history?.length||0)+' etapas registradas'}</strong><span>{activeRuntimeProgress.status==='running'?'Em execução':activeRuntimeProgress.status==='completed'?'Concluído':activeRuntimeProgress.status==='failed'?'Falhou':'Aguardando'}</span></div><strong>{activeRuntimeProgress.label||'Aguardando início…'}</strong>{activeRuntimeProgress.details&&Object.keys(activeRuntimeProgress.details).length>0&&<span style={{fontSize:11,color:'var(--muted)',overflowWrap:'anywhere'}}>{Object.entries(activeRuntimeProgress.details).map(([key,value])=>key+': '+(typeof value==='string'?value:JSON.stringify(value))).join(' · ')}</span>}<div style={{display:'grid',gap:5}}>{(activeRuntimeProgress.history||[]).map((item:any,index:number)=><div key={item.phase+'-'+index} style={{display:'flex',gap:8,alignItems:'flex-start',fontSize:12}}><span style={{color:item.status==='failed'?'var(--danger)':item.status==='running'?'var(--accent)':'var(--muted)'}}>{item.status==='completed'?'✓':item.status==='failed'?'!':'•'}</span><span>{item.label}</span></div>)}</div>{activeRuntimeProgress.error&&<div className="studio-error"><AlertTriangle size={14}/>{activeRuntimeProgress.error}</div>}</div>}
   {selectedDownload&&<div className="studio-panel" style={{display:'grid',gap:6}}><div style={{display:'flex',justifyContent:'space-between',gap:8}}><strong>{selectedDownload.status==='completed'?'Download concluído':selectedDownload.status==='failed'?'Falha no download':selectedDownload.status==='interrupted'?'Download interrompido (retomável)':selectedDownload.status==='cancelled'?'Download cancelado (retomável)':selectedDownload.status==='cancelling'?'Cancelando download…':'Download dos pesos oficiais'}</strong><strong>{formatPercent(selectedDownload.percent)}</strong></div><div style={{height:8,background:'var(--border)',borderRadius:8,overflow:'hidden'}}><div style={{height:'100%',width:Math.max(0,Math.min(100,selectedDownload.percent||0))+'%',background:'var(--accent)',transition:'width .25s'}}/></div><span>{['cancelled','interrupted'].includes(selectedDownload.status)?'Arquivos parciais preservados. Clique em “Continuar download” para retomar sem reiniciar do zero.':selectedDownload.status==='cancelling'?'Interrompendo transferência e preservando o arquivo parcial…':selectedDownload.phase==='verifying'?'Verificando integridade SHA-256…':selectedDownload.phase==='inspecting'?'Consultando arquivos oficiais na Hugging Face…':selectedDownload.phase==='completed'?'Manifesto verificado e salvo.':'Arquivos concluídos: '+(selectedDownload.completedFiles||0)+' / '+(selectedDownload.totalFiles||'…')}</span>{selectedDownload.currentFile&&<span style={{fontSize:11,color:'var(--muted)',overflowWrap:'anywhere'}}>Arquivo: {selectedDownload.currentFile}</span>}{selectedDownload.totalBytes>0&&<span style={{fontSize:11,color:'var(--muted)'}}>Progresso real: {formatShortSize(selectedDownload.completedBytes||0)} / {formatShortSize(selectedDownload.totalBytes)}{selectedDownload.remainingBytes>0?' · restante '+formatShortSize(selectedDownload.remainingBytes):''}{selectedDownload.weightsBytes>0?' · pesos: '+formatShortSize(selectedDownload.weightsBytes):''}</span>}{selectedDownload.resumedBytes>0&&<span style={{fontSize:11,color:'var(--muted)'}}>Retomado do disco: {formatShortSize(selectedDownload.resumedBytes)}{selectedDownload.sessionBytes>0?' · transferido nesta sessão: '+formatShortSize(selectedDownload.sessionBytes):''}</span>}{selectedDownload.currentFileBytes>0&&<span style={{fontSize:11,color:'var(--muted)'}}>Arquivo atual: {formatShortSize(selectedDownload.currentFileBytes)}{selectedDownload.currentFileTotalBytes>0?' / '+formatShortSize(selectedDownload.currentFileTotalBytes)+' ('+formatPercent(selectedDownload.currentFileBytes/selectedDownload.currentFileTotalBytes*100)+')':''}{selectedDownload.bytesPerSecond>0?' · '+formatTransferRate(selectedDownload.bytesPerSecond):''}{selectedDownload.etaSeconds>0?' · ETA '+formatEta(selectedDownload.etaSeconds):''}</span>}</div>}
   {selectedDownload&&['queued','running','cancelling'].includes(selectedDownload.status)&&<button className="secondary-button" disabled={selectedDownload.status==='cancelling'} onClick={()=>void cancelDownload(selected.id)}><X size={14}/> {selectedDownload.status==='cancelling'?'Cancelando…':'Cancelar download'}</button>}
   {selectedDownload&&['cancelled','failed','interrupted'].includes(selectedDownload.status)&&<button className="primary-button" disabled={!!busy} onClick={()=>void request('download')}><Download size={14}/> Continuar download</button>}
   <div><strong>Requisitos</strong><p>{selected.limitations.join(' ')}</p></div>
   <div><strong>Downloads oficiais</strong>{selected.downloads.map(item=><p key={item.url}><a href={item.url} target="_blank" rel="noreferrer">{item.label} <ExternalLink size={12}/></a></p>)}</div>
  </div>}
 </section>;
}

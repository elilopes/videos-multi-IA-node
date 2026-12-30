import { useEffect, useState } from 'react';
import { Captions, CircleAlert, FileAudio } from 'lucide-react';
import SubtitleTimelineEditor from './SubtitleTimelineEditor';

type Model={id:string;name:string;description:string;size:string};
type Asset={id:string;filename:string;sourceUrl:string;mimeType:string;size:number};
type Job={id:string;kind?:string;status:string;stage:string;progress:number;error?:string;result?:{language?:string;duration?:number;segments?:number;model?:string;requestedDevice?:string;deviceUsed?:string;computeType?:string;fallbackReason?:string|null;deviceNote?:string|null;assets?:Asset[];pythonVersion?:string;models?:string[]};logs:{at:string;stream:string;message:string}[]};
async function readApiJson(response:Response,operation:string){const raw=await response.text();if(!raw.trim())throw new Error('O backend retornou uma resposta vazia ao '+operation+' (HTTP '+response.status+'). Verifique se o servidor local está ativo e consulte o terminal onde npm run server está executando.');let data:any;try{data=JSON.parse(raw);}catch{throw new Error('O backend retornou conteúdo que não é JSON ao '+operation+' (HTTP '+response.status+'). '+raw.slice(0,300));}if(!response.ok)throw new Error(data?.error||'Falha ao '+operation+' (HTTP '+response.status+').');return data;}

export default function SubtitleStudioPanel({projectId,onNotice}:{projectId:string;onNotice:(message:string)=>void}){
 const [models,setModels]=useState<Model[]>([]);
 const [model,setModel]=useState('small');
 const [language,setLanguage]=useState('pt');
 const [formats,setFormats]=useState<string[]>(['srt','vtt']);
 const [device,setDevice]=useState('auto');
 const [wordTimestamps,setWordTimestamps]=useState(true);
 const [media,setMedia]=useState<{id:string;name:string;mimeType:string}|null>(null);
 const [busy,setBusy]=useState('');
 const [installed,setInstalled]=useState(false);
 const [status,setStatus]=useState<any>(null);
 const [job,setJob]=useState<Job|null>(null);
 const [libras,setLibras]=useState(false);
 const [librasStatus,setLibrasStatus]=useState<any>(null);
 const [librasText,setLibrasText]=useState('');
 const [librasResult,setLibrasResult]=useState<any>(null);
 const [librasBusy,setLibrasBusy]=useState('');
 const [librasAnimation,setLibrasAnimation]=useState<any>(null);
 const [neuralResult,setNeuralResult]=useState<any>(null);
 const [mmsAssetId,setMmsAssetId]=useState('');
 const [reviewerOne,setReviewerOne]=useState('');
 const [reviewerTwo,setReviewerTwo]=useState('');
 const [blenderResult,setBlenderResult]=useState<any>(null);
 const [diagnosticMmsAssetId,setDiagnosticMmsAssetId]=useState('');
 const [diagnosticResult,setDiagnosticResult]=useState<any>(null);
 const [neuralBleu,setNeuralBleu]=useState('');
 const [neuralChrf,setNeuralChrf]=useState('');
 const [neuralTestSamples,setNeuralTestSamples]=useState('');

 const refreshStatus=async()=>{const r=await fetch('/api/subtitles/status',{credentials:'same-origin'});if(r.ok){const data=await r.json();setStatus(data);setInstalled(Boolean(data.installed));}};
 useEffect(()=>{let alive=true;void fetch('/api/libras/status',{credentials:'same-origin'}).then(r=>r.json()).then(v=>{if(alive){setLibrasStatus(v);setLibrasAnimation(v.animation||null);}}).catch(()=>{});return()=>{alive=false;};},[]);
 useEffect(()=>{let alive=true;void Promise.all([fetch('/api/subtitles/catalog',{credentials:'same-origin'}).then(r=>r.json()),fetch('/api/subtitles/status',{credentials:'same-origin'}).then(r=>r.json())]).then(([catalog,state])=>{if(!alive)return;setModels(catalog.models||[]);setStatus(state);setInstalled(Boolean(state.installed));}).catch(e=>onNotice(e instanceof Error?e.message:'Falha ao carregar modelos de legendas.'));return()=>{alive=false;};},[]);
 useEffect(()=>{if(!job||['succeeded','failed','cancelled'].includes(job.status))return;let alive=true;const timer=window.setInterval(()=>{void fetch('/api/subtitles/jobs/'+job.id,{credentials:'same-origin'}).then(r=>readApiJson(r,'consultar o progresso da instalação')).then(v=>{if(alive&&v.job)setJob(v.job);}).catch(e=>{window.clearInterval(timer);if(alive)onNotice(e instanceof Error?e.message:'Falha ao consultar o progresso do faster-whisper.');});},1800);return()=>{alive=false;window.clearInterval(timer);};},[job?.id,job?.status]);
 useEffect(()=>{if(job?.status==='succeeded'){onNotice('Legendas geradas e salvas na biblioteca de mídia do projeto.');void refreshStatus();}},[job?.id,job?.status]);

 const upload=async(file:File)=>{
  if(!file.type.startsWith('audio/')&&!file.type.startsWith('video/')){onNotice('Selecione um arquivo de áudio ou vídeo.');return;}
  if(file.size>240*1024*1024){onNotice('O arquivo excede o limite de 240 MiB.');return;}
  setBusy('upload');
  try{const id=crypto.randomUUID().replace(/-/g,'');const r=await fetch('/api/storage/objects/'+id+'?projectId='+encodeURIComponent(projectId)+'&filename='+encodeURIComponent(file.name),{method:'PUT',credentials:'same-origin',headers:{'content-type':file.type||'application/octet-stream'},body:file});const data=await r.json();if(!r.ok)throw new Error(data.error||'Falha ao armazenar mídia.');setMedia({id,name:file.name,mimeType:file.type});setJob(null);onNotice('Mídia armazenada no projeto para transcrição.');}
  catch(e){onNotice(e instanceof Error?e.message:'Falha no upload.');}finally{setBusy('');}
 };
 const toggleFormat=(value:string)=>setFormats(current=>current.includes(value)?current.filter(x=>x!==value):[...current,value]);
 const install=async()=>{setBusy('install');try{const r=await fetch('/api/subtitles/install',{method:'POST',credentials:'same-origin'});const data=await readApiJson(r,'iniciar a instalação do faster-whisper');if(!data.job)throw new Error('O backend aceitou a requisição, mas não retornou o identificador do trabalho de instalação.');setJob(data.job);onNotice('Instalação do faster-whisper enfileirada. Acompanhe o progresso e os logs abaixo.');}catch(e){onNotice(e instanceof Error?e.message:'Falha ao instalar o runtime.');}finally{setBusy('');}};
 const transcribe=async()=>{if(!media){onNotice('Selecione primeiro um áudio ou vídeo.');return;}if(!formats.length){onNotice('Selecione ao menos um formato de legenda.');return;}setBusy('transcribe');try{const r=await fetch('/api/subtitles/jobs',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId,mediaId:media.id,model,language,formats,wordTimestamps,device})});const data=await r.json();if(!r.ok)throw new Error(data.error||'Falha ao iniciar a transcrição.');setJob(data.job);onNotice('Transcrição enfileirada. O primeiro uso pode baixar os pesos do modelo selecionado.');}catch(e){onNotice(e instanceof Error?e.message:'Falha ao iniciar a transcrição.');}finally{setBusy('');}};
 const cancel=async()=>{if(!job)return;const r=await fetch('/api/subtitles/jobs/'+job.id,{method:'DELETE',credentials:'same-origin'});const data=await r.json();if(r.ok&&data.job)setJob(data.job);};
 const importLibrasCorpus=async(file:File)=>{
  if(!file.name.toLowerCase().endsWith('.csv')){onNotice('Selecione o CSV pt-br2libras-gloss.');return;}
  if(file.size>80*1024*1024){onNotice('O CSV excede o limite de 80 MiB.');return;}
  setLibrasBusy('import');
  try{const r=await fetch('/api/libras/corpus',{method:'POST',credentials:'same-origin',headers:{'content-type':'text/csv'},body:file});const data=await r.json();if(!r.ok)throw new Error(data.error||'Falha ao importar corpus.');setLibrasStatus(data.corpus);setLibrasResult(null);onNotice('Corpus LIBRAS importado: '+data.corpus.corpus.entries.toLocaleString('pt-BR')+' pares.');}
  catch(e){onNotice(e instanceof Error?e.message:'Falha ao importar corpus LIBRAS.');}finally{setLibrasBusy('');}
 };
 const useCurrentTranscript=async()=>{
  const asset=job?.result?.assets?.find(item=>/\.(srt|vtt)$/i.test(item.filename));
  if(!asset){onNotice('Gere primeiro uma legenda SRT ou VTT neste painel.');return;}
  setLibrasBusy('transcript');
  try{const r=await fetch(asset.sourceUrl,{credentials:'same-origin'});if(!r.ok)throw new Error('Não foi possível abrir o arquivo de legenda.');const raw=await r.text();const text=raw.replace(/^\uFEFF/,'').replace(/<[^>]+>/g,'').split(/\r?\n/).filter(line=>{const v=line.trim();return v&&!/^\d+$/.test(v)&&!/^WEBVTT$/i.test(v)&&!v.includes('-->');}).join(' ').replace(/\s+/g,' ').trim();if(!text)throw new Error('A legenda não contém texto para traduzir.');setLibrasText(text.slice(0,30000));setLibrasResult(null);onNotice('Texto da transcrição carregado para consulta LIBRAS.');}
  catch(e){onNotice(e instanceof Error?e.message:'Falha ao carregar transcrição.');}finally{setLibrasBusy('');}
 };
 const importLibrasAnimationManifest=async(file:File)=>{
  if(!file.name.toLowerCase().endsWith('.json')){onNotice('Selecione um manifesto JSON de mapeamento LIBRAS.');return;}
  if(file.size>5*1024*1024){onNotice('O manifesto excede 5 MiB.');return;}
  setLibrasBusy('manifest');
  try{const raw=await file.text();const r=await fetch('/api/libras/animation-manifest',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:raw});const data=await r.json();if(!r.ok)throw new Error(data.error||'Falha ao importar manifesto.');setLibrasAnimation(data.animation);onNotice('Manifesto de animação importado. Verifique se o dicionário MMS correspondente está instalado.');}
  catch(e){onNotice(e instanceof Error?e.message:'Falha ao importar manifesto de animação.');}finally{setLibrasBusy('');}
 };
 const exportMmsSequence=async(source:any=librasResult)=>{
  if(!source?.segments?.length){onNotice('Gere primeiro uma sequência de glosas LIBRAS.');return;}
  setLibrasBusy('mms');
  try{const r=await fetch('/api/libras/mms',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({segments:source.segments})});if(!r.ok){const data=await r.json();throw new Error(data.error||'Falha ao preparar sequência MMS.');}const blob=await r.blob();const assetId=crypto.randomUUID().replace(/-/g,'');const stored=await fetch('/api/storage/objects/'+assetId+'?projectId='+encodeURIComponent(projectId)+'&filename=multiai-libras-sequence.mms.csv',{method:'PUT',credentials:'same-origin',headers:{'content-type':'text/csv'},body:blob});const storedData=await stored.json();if(!stored.ok)throw new Error(storedData.error||'Falha ao salvar sequência MMS no projeto.');setMmsAssetId(assetId);const href=URL.createObjectURL(blob);const link=document.createElement('a');link.href=href;link.download='multiai-libras-sequence.mms.csv';link.click();URL.revokeObjectURL(href);onNotice('Sequência MMS salva nos assets do projeto e exportada.');}
  catch(e){onNotice(e instanceof Error?e.message:'Falha ao exportar sequência MMS.');}finally{setLibrasBusy('');}
 };
 const translateLibras=async()=>{
  if(!librasText.trim()){onNotice('Digite ou cole o texto em português para consultar o corpus LIBRAS.');return;}
  setLibrasBusy('translate');
  try{const r=await fetch('/api/libras/translate',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId,text:librasText,language:'pt-BR'})});const data=await r.json();if(!r.ok)throw new Error(data.error||'Falha na consulta LIBRAS.');setLibrasResult(data);onNotice('Consulta ao corpus LIBRAS concluída. Revise as glosas antes de utilizar.');}
  catch(e){onNotice(e instanceof Error?e.message:'Falha na consulta LIBRAS.');}finally{setLibrasBusy('');}
 };

   const translateNeural=async()=>{
   if(!librasText.trim()){onNotice('Digite ou carregue um texto antes da tradução neural.');return;}
   setLibrasBusy('neural');
   try{const r=await fetch('/api/libras/neural/translate',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId,text:librasText,language:'pt-BR'})});const data=await r.json();if(!r.ok)throw new Error(data.error||'Tradutor neural indisponível.');setNeuralResult(data);onNotice('Tradução neural experimental gerada. A revisão humana continua obrigatória.');}
   catch(e){onNotice(e instanceof Error?e.message:'Falha na tradução neural.');}finally{setLibrasBusy('');}
  };
  const approveNeuralModel=async()=>{
   if(!reviewerOne.trim()||!reviewerTwo.trim()||reviewerOne.trim()===reviewerTwo.trim()){onNotice('Informe dois revisores surdos nativos independentes.');return;}
   setLibrasBusy('neural-review');
   try{const r=await fetch('/api/libras/neural/review',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({reviewers:[{id:reviewerOne.trim(),profile:'deaf-native',nativeDeaf:true},{id:reviewerTwo.trim(),profile:'deaf-native',nativeDeaf:true}],metrics:{sacreBLEU:Number(neuralBleu),chrF:Number(neuralChrf)},testSamples:Number(neuralTestSamples)})});const data=await r.json();if(!r.ok)throw new Error(data.error||'Falha ao registrar avaliação humana.');setLibrasStatus((current:any)=>({...current,neural:data.neural}));onNotice('Revisão do checkpoint registrada. A inferência neural foi habilitada.');}
   catch(e){onNotice(e instanceof Error?e.message:'Falha ao registrar revisão do checkpoint.');}finally{setLibrasBusy('');}
  };
  const uploadDiagnosticMms=async(file:File)=>{
   if(!file.name.toLowerCase().endsWith('.csv')){onNotice('Selecione um arquivo CSV MMS.');return;}
   setLibrasBusy('diagnostic-upload');
   try{const id=crypto.randomUUID().replace(/-/g,'');const r=await fetch('/api/storage/objects/'+id+'?projectId='+encodeURIComponent(projectId)+'&filename='+encodeURIComponent('mms-diagnostic-'+file.name),{method:'PUT',credentials:'same-origin',headers:{'content-type':'text/csv'},body:file});const data=await r.json();if(!r.ok)throw new Error(data.error||'Falha ao salvar CSV MMS no projeto.');setDiagnosticMmsAssetId(id);setDiagnosticResult(null);onNotice('CSV MMS salvo. Ele está disponível para pré-visualização técnica, sem aprovação linguística.');}
   catch(e){onNotice(e instanceof Error?e.message:'Falha ao importar CSV MMS.');}finally{setLibrasBusy('');}
  };
  const previewDiagnosticMms=async()=>{
   if(!diagnosticMmsAssetId){onNotice('Importe primeiro um CSV MMS de teste.');return;}
   setLibrasBusy('diagnostic-render');
   try{const r=await fetch('/api/libras/blender/diagnostic-preview',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId,sequenceAssetId:diagnosticMmsAssetId,diagnosticOnly:true})});const data=await r.json();if(!r.ok)throw new Error(data.error||'Falha na pré-visualização MMS.');setDiagnosticResult(data);onNotice('Pré-visualização diagnóstica concluída. Não representa validação LIBRAS.');}
   catch(e){onNotice(e instanceof Error?e.message:'Falha na pré-visualização diagnóstica.');}finally{setLibrasBusy('');}
  };
  const renderMms=async()=>{
   if(!mmsAssetId||!reviewerOne.trim()||!reviewerTwo.trim()||reviewerOne.trim()===reviewerTwo.trim()){onNotice('Informe dois revisores independentes e exporte a sequência MMS.');return;}
   setLibrasBusy('render');
   try{const r=await fetch('/api/libras/blender/render',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({projectId,sequenceAssetId:mmsAssetId,humanReviewApproved:true,reviewers:[{id:reviewerOne.trim(),profile:'deaf-native'},{id:reviewerTwo.trim(),profile:'deaf-native'}]})});const data=await r.json();if(!r.ok)throw new Error(data.error||'Falha no render MMS/Blender.');setBlenderResult(data);onNotice('MMS renderizado. Vídeo e preview de animação foram salvos nos assets do projeto.');}
   catch(e){onNotice(e instanceof Error?e.message:'Falha no render Blender.');}finally{setLibrasBusy('');}
  };

 return <section className="section-block subtitle-studio">
  <div className="section-heading"><div><h3><Captions size={17}/> Legendas automáticas</h3><p>Transcreva áudio ou vídeo, revise os timestamps e publique arquivos de legenda no projeto.</p></div><span className="status-pill">{installed?'Runtime instalado':'Instalação opcional'}</span></div>
  <label className="form-field"><span>Áudio ou vídeo de origem</span><span className="secondary-button" style={{display:'flex',alignItems:'center',gap:8,cursor:'pointer'}}><FileAudio size={16}/>{busy==='upload'?'Enviando…':media?media.name:'Selecionar mídia'}<input type="file" accept="audio/*,video/*" hidden disabled={Boolean(busy)} onChange={e=>{const file=e.target.files?.[0];if(file)void upload(file);e.currentTarget.value='';}}/></span>{media&&<small>{media.mimeType} · arquivo armazenado no projeto</small>}</label>
  <div className="form-grid">
   <label className="form-field"><span>Modelo de transcrição</span><select value={model} onChange={e=>setModel(e.target.value)}>{models.map(x=><option key={x.id} value={x.id}>{x.name} · {x.size}</option>)}</select></label>
   <label className="form-field"><span>Idioma falado</span><select value={language} onChange={e=>setLanguage(e.target.value)}><option value="pt">Português</option><option value="auto">Detectar automaticamente</option><option value="en">Inglês</option><option value="es">Espanhol</option><option value="fr">Francês</option><option value="de">Alemão</option><option value="it">Italiano</option><option value="ja">Japonês</option><option value="zh">Chinês</option></select></label>
   <label className="form-field"><span>Dispositivo</span><select value={device} onChange={e=>setDevice(e.target.value)}>{(status?.supportedDevices||['auto','cuda','rocm','xpu','mps','directml','cpu']).map((opt:string)=><option key={opt} value={opt}>{opt==='auto'?'Automático (CUDA → CPU)':opt==='cuda'?'NVIDIA CUDA':opt==='rocm'?'AMD ROCm (fallback CPU int8)':opt==='xpu'?'Intel XPU (fallback CPU int8)':opt==='mps'?'Apple MPS (fallback CPU int8)':opt==='directml'?'Windows DirectML (fallback CPU int8)':'CPU (int8)'}</option>)}</select></label>
  </div>
  {status?.deviceNote&&<p className="planner-note">{status.deviceNote}{Array.isArray(status.accelerators)&&status.accelerators.length>0?' Detectados: '+status.accelerators.map((a:any)=>`${String(a.backend||'').toUpperCase()} (${a.name})`).join(', ')+'.':''}</p>}
  {models.find(x=>x.id===model)&&<p className="planner-note">{models.find(x=>x.id===model)?.description} O download dos pesos ocorre no primeiro uso e depende de conexão com a internet; depois o modelo pode ser reutilizado localmente.</p>}
  <div className="form-field"><span>Formatos de saída</span><div className="context-inline-actions">{['srt','vtt','ass','json'].map(x=><label key={x} className="check-row"><input type="checkbox" checked={formats.includes(x)} onChange={()=>toggleFormat(x)}/><span>{x.toUpperCase()}</span></label>)}</div></div>
  <label className="check-row"><input type="checkbox" checked={wordTimestamps} onChange={e=>setWordTimestamps(e.target.checked)}/><span>Gerar timestamps por palavra quando disponíveis</span></label>
  <div className="context-inline-actions"><button className="secondary-button" disabled={Boolean(busy)||Boolean(job&&!['succeeded','failed','cancelled'].includes(job.status))} onClick={()=>void install()}>{busy==='install'?'Instalando…':'Instalar faster-whisper local'}</button><button className="primary-button" disabled={!installed||!media||Boolean(busy)||Boolean(job&&!['succeeded','failed','cancelled'].includes(job.status))} onClick={()=>void transcribe()}>{busy==='transcribe'?'Enfileirando…':'Gerar legendas'}</button></div>
  {status&&!installed&&<p className="planner-note"><CircleAlert size={15}/> Runtime local não instalado. Python 3.10–3.12 e FFmpeg são necessários. A instalação não baixa os modelos acústicos; eles são baixados sob demanda.</p>}
  {job&&<article className="conversation-row"><strong>{job.kind==='install'?'Instalação faster-whisper':'Transcrição'} · {job.status}</strong><p>{job.stage} · {job.progress}%</p><progress max="100" value={job.progress}/>{job.error&&<p>{job.error}</p>}{job.logs?.length>0&&<details><summary>Ver logs técnicos da instalação/transcrição</summary><pre className="runtime-log">{job.logs.map(x=>'['+x.stream+'] '+x.message).join('\n')}</pre></details>}{!['succeeded','failed','cancelled'].includes(job.status)&&<button className="secondary-button" onClick={()=>void cancel()}>Cancelar</button>}{job.status==='succeeded'&&job.result&&job.kind==='install'&&<p>Runtime instalado · Python {job.result.pythonVersion||'validado'}.</p>}{job.status==='succeeded'&&job.result&&job.kind!=='install'&&<><p>{job.result.segments||0} segmentos · idioma detectado: {job.result.language||'não identificado'} · {Number(job.result.duration||0).toFixed(1)} s · dispositivo: {String(job.result.deviceUsed||'cpu').toUpperCase()} ({job.result.computeType||'auto'})</p>{job.result.fallbackReason&&<p className="planner-note">{job.result.fallbackReason}</p>}{(job.result.assets||[]).map(asset=><p key={asset.id}><a href={asset.sourceUrl} download={asset.filename}>{asset.filename}</a> · {(asset.size/1024).toFixed(1)} KiB</p>)}</>}</article>}
  {job?.status==='succeeded'&&job.kind!=='install'&&job.result?.assets?.some(asset=>/\.(srt|vtt)$/i.test(asset.filename))&&<SubtitleTimelineEditor assets={job.result.assets} projectId={projectId} onNotice={onNotice}/>}
  <div className="section-heading"><div><h3>Tradução e sinalização em LIBRAS</h3><p>Função independente das legendas e do lip-sync.</p></div><label className="check-row"><input type="checkbox" checked={libras} onChange={e=>setLibras(e.target.checked)}/><span>Ativar opção LIBRAS</span></label></div>
  {libras&&<article className="conversation-row libras-workspace">
   <strong>{librasStatus?.corpus?.installed?'Corpus de glosas LIBRAS instalado':'Instalar corpus de tradução LIBRAS'}</strong>
   <p>Importe a base pt-br2libras-gloss (CSV). O motor faz correspondência exata de frases e mostra sugestões separadas quando não encontra uma correspondência. Não inventa glosas para frases ausentes.</p>
   <label className="form-field"><span>Corpus pt-br2libras-gloss · CC BY-SA 4.0</span><input type="file" accept=".csv,text/csv" disabled={Boolean(librasBusy)} onChange={e=>{const file=e.target.files?.[0];if(file)void importLibrasCorpus(file);e.currentTarget.value='';}}/></label>
   <p className="planner-note"><a href="https://data.mendeley.com/datasets/ryj88ckjww/1" target="_blank" rel="noreferrer">Obter o CSV oficial no Mendeley Data</a></p>
   <p className="planner-note">Fonte: Mendeley Data · DOI 10.17632/ryj88ckjww.1 · Autores: Manuella Lima, Daniel França, Diego Silva, Dilainne Albuquerque, Daniel Lacerda, Rostand Costa, Guido Souza Filho e Tiago Maritan de Araújo (UFPB). A importação requer o CSV obtido na página oficial do conjunto de dados.</p>
   {librasStatus?.corpus?.installed&&<p className="planner-note">Corpus pronto: {Number(librasStatus.corpus.entries).toLocaleString('pt-BR')} pares · versão {librasStatus.corpus.version} · licença {librasStatus.corpus.license}. O uso de adaptações do corpus deve respeitar a atribuição e ShareAlike.</p>}
   <div className="conversation-row"><strong>Laboratório de animação genérica · MMS-Player</strong><p>Importe um CSV MMS de exemplo ou de teste para verificar se o Blender, o dicionário e a animação funcionam. Esta prévia ignora a aprovação linguística porque é exclusivamente diagnóstica. Sinais de outra língua ou movimentos genéricos NÃO são LIBRAS e não podem ser usados na composição final.</p><label className="form-field"><span>Arquivo de sequência MMS (.csv)</span><input type="file" accept=".csv,text/csv" disabled={Boolean(librasBusy)} onChange={e=>{const file=e.target.files?.[0];if(file)void uploadDiagnosticMms(file);e.currentTarget.value='';}}/></label><button className="secondary-button" disabled={!diagnosticMmsAssetId||!librasStatus?.blender?.available||Boolean(librasBusy)} onClick={()=>void previewDiagnosticMms()}>{librasBusy==='diagnostic-render'?'Renderizando prévia…':'Executar animação genérica de diagnóstico'}</button>{diagnosticResult&&<p className="planner-note">Prévia salva: {diagnosticResult.asset?.filename}. Estado linguístico: não validado. {diagnosticResult.notice}</p>}</div>
   <div className="form-field"><span>Dicionário de animações · manifesto JSON</span><input type="file" accept=".json,application/json" disabled={Boolean(librasBusy)} onChange={e=>{const file=e.target.files?.[0];if(file)void importLibrasAnimationManifest(file);e.currentTarget.value='';}}/><small>O manifesto associa cada glosa a um nome de sinal existente no dicionário instalado no MMS-Player. Só importe clipes cujos direitos de uso comercial, adaptação e redistribuição você confirmou.</small></div>
   {librasAnimation?.available&&<p className="planner-note">Manifesto ativo: {librasAnimation.mappedSigns} sinais mapeados · licença declarada: {librasAnimation.license?.name}. O manifesto não instala nem concede direitos sobre os arquivos de animação.</p>}
   <label className="form-field"><span>Texto em português brasileiro</span><textarea rows={5} value={librasText} onChange={e=>setLibrasText(e.target.value)} placeholder="Digite ou cole o texto que deseja consultar no corpus LIBRAS…" maxLength={30000}/></label>
   {job?.status==='succeeded'&&job.result?.assets?.some(asset=>/\.(srt|vtt)$/i.test(asset.filename))&&<button className="secondary-button" disabled={Boolean(librasBusy)} onClick={()=>void useCurrentTranscript()}>{librasBusy==='transcript'?'Carregando transcrição…':'Usar transcrição gerada neste projeto'}</button>}
   <button className="primary-button" disabled={!librasStatus?.corpus?.installed||Boolean(librasBusy)||!librasText.trim()} onClick={()=>void translateLibras()}>{librasBusy==='translate'?'Consultando corpus…':'Consultar corpus exato'}</button>
    <button className="secondary-button" disabled={!librasStatus?.neural?.available||Boolean(librasBusy)||!librasText.trim()} onClick={()=>void translateNeural()}>{librasBusy==='neural'?'Traduzindo…':'Tradutor neural local'}</button>
    {!librasStatus?.neural?.available&&<p className="planner-note">Tradutor neural: {librasStatus?.neural?.reason||'checkpoint ainda não instalado e revisado'}. Treinamento: tools/libras/train_ptbr_libras.py. Não há pesos incluídos no repositório.</p>}
    {librasStatus?.neural?.installed&&!librasStatus?.neural?.linguisticallyReviewed&&<div className="conversation-row"><strong>Revisão linguística do checkpoint neural</strong><p>Informe as métricas calculadas no conjunto de teste reservado e dois revisores surdos nativos. Esta aprovação registra a declaração de revisão; não verifica identidade externamente.</p><label className="form-field"><span>Identificador do revisor surdo nativo 1</span><input value={reviewerOne} onChange={e=>setReviewerOne(e.target.value)} maxLength={128}/></label><label className="form-field"><span>Identificador do revisor surdo nativo 2</span><input value={reviewerTwo} onChange={e=>setReviewerTwo(e.target.value)} maxLength={128}/></label><label className="form-field"><span>sacreBLEU</span><input type="number" min="0" max="100" step="0.01" value={neuralBleu} onChange={e=>setNeuralBleu(e.target.value)}/></label><label className="form-field"><span>chrF</span><input type="number" min="0" max="100" step="0.01" value={neuralChrf} onChange={e=>setNeuralChrf(e.target.value)}/></label><label className="form-field"><span>Amostras revisadas no teste reservado (mínimo 100)</span><input type="number" min="100" step="1" value={neuralTestSamples} onChange={e=>setNeuralTestSamples(e.target.value)}/></label><button className="primary-button" disabled={Boolean(librasBusy)||!neuralBleu||!neuralChrf||Number(neuralTestSamples)<100||!reviewerOne.trim()||!reviewerTwo.trim()} onClick={()=>void approveNeuralModel()}>{librasBusy==='neural-review'?'Registrando…':'Registrar revisão e habilitar modelo'}</button></div>}
   {librasResult&&<button className="secondary-button" disabled={!librasAnimation?.available||Boolean(librasBusy)||!librasResult.segments.every((segment:any)=>segment.gloss)} onClick={()=>void exportMmsSequence()}>{librasBusy==='mms'?'Preparando MMS…':'Exportar sequência MMS'}</button>}
    {neuralResult&&<div className="conversation-row"><strong>Resultado neural · revisão pendente</strong><p>{neuralResult.notice}</p>{neuralResult.segments.map((segment:any,index:number)=><p key={index}><b>{segment.sourceText}</b> → {segment.gloss}</p>)}<button className="secondary-button" disabled={!librasAnimation?.available||Boolean(librasBusy)} onClick={()=>void exportMmsSequence(neuralResult)}>Exportar glosas neurais para sequência MMS</button></div>}
    {mmsAssetId&&<div className="conversation-row"><strong>Render MMS / Blender</strong><p>Sequência salva no projeto. O render usa o avatar/dicionário do MMS-Player; o retargeting para o rig GLB do MultiAI ainda precisa de validação.</p><label className="form-field"><span>Identificador do revisor surdo nativo 1</span><input value={reviewerOne} onChange={e=>setReviewerOne(e.target.value)} maxLength={128}/></label><label className="form-field"><span>Identificador do revisor surdo nativo 2</span><input value={reviewerTwo} onChange={e=>setReviewerTwo(e.target.value)} maxLength={128}/></label><button className="primary-button" disabled={!librasStatus?.blender?.available||Boolean(librasBusy)||!reviewerOne.trim()||!reviewerTwo.trim()} onClick={()=>void renderMms()}>{librasBusy==='render'?'Renderizando…':'Aprovar revisão e renderizar no Blender'}</button>{!librasStatus?.blender?.available&&<p className="planner-note">{librasStatus?.blender?.reason||'Configure Blender, MMS_PLAYER_MAIN e MMS_DICTIONARY_DIR no backend.'}</p>}</div>}
    {blenderResult&&<div className="conversation-row"><strong>Render concluído</strong><p>Vídeo: {blenderResult.asset?.filename}</p><p>Preview de animação: {blenderResult.animationAsset?.filename}</p><p>{blenderResult.retargeting?.note}</p></div>}
   {librasResult&&<div className="libras-results"><strong>Resultado · correspondência exata do corpus</strong>{librasResult.segments.map((segment:any,index:number)=><div className="conversation-row" key={index}><small>{segment.match==='exact'?'Correspondência exata':'Sem correspondência exata'} · {Number(segment.start).toFixed(1)}–{Number(segment.end).toFixed(1)} s (tempo estimado)</small><p><b>Português:</b> {segment.sourceText}</p>{segment.gloss?<p><b>Glosa LIBRAS:</b> {segment.gloss}</p>:<><p>Não há tradução exata para esta frase. Sugestões próximas (não são traduções confirmadas):</p>{(segment.suggestions||[]).map((suggestion:any,i:number)=><p key={i}>{suggestion.sourceText} → {suggestion.gloss} · similaridade {Math.round(suggestion.similarity*100)}%</p>)}</>}</div>)}
    <p className="planner-note">{librasResult.notice} {librasResult.animationReady?'Animação autorizada disponível.':'Esta etapa gera glosa textual; a animação do avatar ainda requer um dicionário de clipes LIBRAS licenciado e validado.'}</p>
   </div>}
  </article>}
 </section>;
}

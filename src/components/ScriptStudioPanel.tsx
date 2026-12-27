import { useEffect, useState } from 'react';
import { isDesktopNative } from '../lib/platformBridge';
import { runScriptStudioNative } from '../lib/script-studio-native';
import { db, makeId, now } from '../lib/db';
import { importScriptAssets } from '../lib/script-asset-import';
import { syncProjectSnapshot } from '../lib/project-sync';

type Task='generate'|'analyze';
type SavedScript={id:string;projectId:string;task:Task;title:string;sourceText:string;result:any;providerId:string;model:string;createdAt:string;updatedAt:string};
const providers=[{id:'openai',label:'OpenAI',model:'gpt-4o-mini'},{id:'gemini',label:'Google Gemini',model:'gemini-2.5-flash'},{id:'claude',label:'Anthropic Claude',model:'claude-3-5-sonnet-latest'},{id:'openai-compatible',label:'OpenAI-compatible / Ollama / LM Studio',model:'llama3.1'}];
const groups:[string,string][]=[['characters','Personagens'],['locations','Cenários e locações'],['props','Objetos de cena'],['wardrobe','Figurinos e maquiagem'],['vehicles','Veículos'],['creatures','Criaturas e animais'],['visualEffects','Efeitos visuais'],['soundEffects','Efeitos sonoros'],['music','Música e trilha'],['specialRequirements','Necessidades especiais']];
export default function ScriptStudioPanel({projectId,projectTitle,onNotice}:{projectId:string;projectTitle:string;onNotice:(message:string)=>void}){
 const [task,setTask]=useState<Task>('generate');
 const [providerId,setProviderId]=useState('openai');
 const [model,setModel]=useState('gpt-4o-mini');
 const [idea,setIdea]=useState('');
 const [script,setScript]=useState('');
 const [genre,setGenre]=useState('Drama');
 const [format,setFormat]=useState('Longa-metragem');
 const [targetDuration,setTargetDuration]=useState('90 minutos');
 const [audience,setAudience]=useState('Público geral');
 const [tone,setTone]=useState('Cinematográfico');
 const [language,setLanguage]=useState('Português brasileiro');
 const [result,setResult]=useState<any>(null);
 const [sourceText,setSourceText]=useState('');
 const [busy,setBusy]=useState(false);
 const [saved,setSaved]=useState<SavedScript[]>([]);
 const [showSaved,setShowSaved]=useState(false);
 const [savedDocumentId,setSavedDocumentId]=useState('');
 const [includeCharacters,setIncludeCharacters]=useState(true);
 const [includeLocations,setIncludeLocations]=useState(true);
 const [includeProps,setIncludeProps]=useState(true);
 const [includeOtherAssets,setIncludeOtherAssets]=useState(false);
 const [includeScenes,setIncludeScenes]=useState(true);
 const [approvedForImport,setApprovedForImport]=useState(false);
 const [importing,setImporting]=useState(false);
 const refresh=async()=>setSaved(await db.scriptDocuments.where('projectId').equals(projectId).reverse().sortBy('createdAt'));
 useEffect(()=>{void refresh();},[projectId]);
 const chooseProvider=(id:string)=>{setProviderId(id);setModel(providers.find(p=>p.id===id)?.model||'');};
 const run=async()=>{
  const source=task==='generate'?idea.trim():script.trim();
  if(!source){onNotice(task==='generate'?'Descreva a ideia que deseja transformar em roteiro.':'Cole o roteiro que deseja analisar.');return;}
  if(task==='generate'&&source.length>12000){onNotice('A ideia deve ter no máximo 12.000 caracteres.');return;}
  if(task==='analyze'&&source.length>60000){onNotice('O roteiro deve ter no máximo 60.000 caracteres.');return;}
  setBusy(true);setResult(null);
  try{
   const payload={task,projectId,providerId,model,idea:task==='generate'?source:undefined,script:task==='analyze'?source:undefined,genre,format,targetDuration,audience,tone,language};
   let generated:any;
   if(isDesktopNative())generated=await runScriptStudioNative(payload as any);
   else{const response=await fetch('/api/script-studio',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});const data=await response.json();if(!response.ok)throw new Error(data.error||'Falha ao executar a tarefa.');generated=data.result;}
   setResult(generated);setSourceText(source);setSavedDocumentId('');setApprovedForImport(false);onNotice(task==='generate'?'Roteiro gerado. Revise o conteúdo e salve no projeto.':'Análise concluída. Revise os ativos extraídos e salve no projeto.');
  }catch(error){onNotice(error instanceof Error?error.message:'Falha ao consultar o provedor.');}
  finally{setBusy(false);}
 };
 const save=async()=>{
  if(!result)return;
  const title=String(result.title||((task==='generate'?'Roteiro':'Análise de ativos')+' — '+new Date().toLocaleDateString('pt-BR')));
  const record:SavedScript={id:makeId(),projectId,task,title,sourceText,result,providerId,model,createdAt:now(),updatedAt:now()};
  await db.scriptDocuments.add(record);setSavedDocumentId(record.id);await refresh();try{await syncProjectSnapshot(projectId);onNotice('Roteiro salvo e sincronizado com o armazenamento central Node.');}catch(error){onNotice('Roteiro salvo localmente; sincronização central pendente: '+(error instanceof Error?error.message:'backend indisponível'));}
 };
 const openSaved=async(id:string)=>{const item=await db.scriptDocuments.get(id);if(!item)return;setTask(item.task);setResult(item.result);setSourceText(item.sourceText);if(item.task==='generate')setIdea(item.sourceText);else setScript(item.sourceText);setProviderId(item.providerId);setModel(item.model);setSavedDocumentId(item.id);setShowSaved(false);setApprovedForImport(false);};
 const saveAndImport=async()=>{if(!result||!approvedForImport)return;setImporting(true);try{let documentId=savedDocumentId;if(!documentId){const timestamp=now();documentId=makeId();const document={id:documentId,projectId,task,title:String(result.title||'Roteiro / análise'),sourceText,result,providerId,model,createdAt:timestamp,updatedAt:timestamp};await db.scriptDocuments.add(document);setSavedDocumentId(documentId);await refresh();}const counts=await importScriptAssets({projectId,documentId,result,includeCharacters,includeLocations,includeProps,includeOtherAssets,includeScenes});let syncMessage='';try{await syncProjectSnapshot(projectId);syncMessage=' Dados sincronizados com o Node central.';}catch(error){syncMessage=' Dados locais preservados; sincronização pendente: '+(error instanceof Error?error.message:'backend indisponível')+'.';}onNotice('Importação concluída: '+counts.characters+' personagens novos, '+counts.assets+' ativos novos, '+counts.scenes+' cenas no storyboard; '+counts.reusedCharacters+' personagens e '+counts.reusedAssets+' ativos já existentes foram reutilizados.'+syncMessage);setApprovedForImport(false);}catch(error){onNotice(error instanceof Error?error.message:'Falha ao importar ativos do roteiro.');}finally{setImporting(false);}};
 const renderAsset=(item:any)=>typeof item==='string'?item:[item.name,item.description,item.scenes?.length?'Cenas: '+item.scenes.join(', '):'',item.importance?'Prioridade: '+item.importance:'',item.notes].filter(Boolean).join(' — ');
 return <section className="section-block">
  <div className="section-heading"><div><h2>Estúdio de roteiros</h2><p>Desenvolva narrativas e converta roteiros em inventários de produção para {projectTitle}.</p></div><button className="text-button" onClick={()=>{setShowSaved(v=>!v);void refresh();}}>{showSaved?'Fechar biblioteca':'Roteiros salvos ('+saved.length+')'}</button></div>
  {showSaved&&<div className="conversation-list">{saved.length?saved.map(item=><article className="conversation-row" key={item.id}><div><strong>{item.title}</strong><small>{item.task==='generate'?'Roteiro completo':'Análise de ativos'} · {new Date(item.createdAt).toLocaleString('pt-BR')}</small></div><button className="secondary-button" onClick={()=>void openSaved(item.id)}>Abrir</button></article>):<p className="planner-note">Ainda não há roteiros ou análises salvos neste projeto.</p>}</div>}
  <div className="planner-panel">
   <div className="planner-fields">
    <label>Função<select value={task} onChange={e=>{setTask(e.target.value as Task);setResult(null);}}><option value="generate">Gerar roteiro — ideia para roteiro completo</option><option value="analyze">Analisar roteiro — extrair ativos</option></select></label>
    <label>Provedor<select value={providerId} onChange={e=>chooseProvider(e.target.value)}>{providers.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
    <label>Modelo<input value={model} onChange={e=>setModel(e.target.value)} placeholder="ID do modelo configurado"/></label>
   </div>
   {task==='generate'?<>
    <div className="planner-fields">
     <label>Gênero<select value={genre} onChange={e=>setGenre(e.target.value)}>{['Drama','Ação','Aventura','Comédia','Terror','Suspense','Ficção científica','Fantasia','Documentário','Romance','Animação','Crime'].map(x=><option key={x}>{x}</option>)}</select></label>
     <label>Formato<select value={format} onChange={e=>setFormat(e.target.value)}>{['Curta-metragem','Média-metragem','Longa-metragem','Série — episódio','Minissérie','Vídeo para YouTube','Documentário','Comercial'].map(x=><option key={x}>{x}</option>)}</select></label>
     <label>Duração pretendida<input value={targetDuration} onChange={e=>setTargetDuration(e.target.value)} placeholder="Ex.: 12 minutos"/></label>
     <label>Público-alvo<input value={audience} onChange={e=>setAudience(e.target.value)}/></label>
     <label>Tom narrativo<input value={tone} onChange={e=>setTone(e.target.value)}/></label>
     <label>Idioma<input value={language} onChange={e=>setLanguage(e.target.value)}/></label>
    </div>
    <label>Ideia / conceito<textarea rows={7} maxLength={12000} value={idea} onChange={e=>setIdea(e.target.value)} placeholder="Descreva a ideia, premissa, personagens, conflito, universo, acontecimentos ou final desejado. Quanto mais contexto, mais direcionado será o roteiro."/></label>
   </>:<label>Roteiro para análise<textarea rows={12} maxLength={60000} value={script} onChange={e=>setScript(e.target.value)} placeholder="Cole o roteiro completo com cenas, ações e diálogos. O sistema identificará os ativos e relacionará sua utilização às cenas."/></label>}
   <button className="primary-button" disabled={busy||!model.trim()} onClick={()=>void run()}>{busy?'Processando com IA…':task==='generate'?'Gerar roteiro completo':'Analisar roteiro e extrair ativos'}</button>
   <p className="planner-note">A execução usa o provedor selecionado e as credenciais configuradas no cofre Node. O resultado só é salvo no projeto quando você selecionar Salvar.</p>
  </div>
  {result&&<div className="section-block">
   <div className="section-heading"><div><h2>{task==='generate'?(result.title||'Roteiro gerado'):'Inventário de ativos extraídos'}</h2><p>{task==='generate'?'Revise o roteiro integral antes de incorporá-lo à produção.':'Ativos identificados no texto, organizados por categoria.'}</p></div><button className="primary-button" onClick={()=>void save()}>Salvar no projeto</button></div>
   {task==='generate'?<div className="planner-panel"><h3>{result.title}</h3>{result.logline&&<p><strong>Logline:</strong> {result.logline}</p>}{result.synopsis&&<p><strong>Sinopse:</strong> {result.synopsis}</p>}{result.theme&&<p><strong>Tema:</strong> {result.theme}</p>}{Array.isArray(result.characters)&&<><h3>Personagens</h3>{result.characters.map((x:any,i:number)=><p key={i}><strong>{x.name}</strong> — {x.description} {x.arc?'· Arco: '+x.arc:''}</p>)}</>}{Array.isArray(result.acts)&&<><h3>Estrutura dramática</h3>{result.acts.map((x:any,i:number)=><p key={i}><strong>{x.name}</strong> — {x.purpose}</p>)}</>}{Array.isArray(result.scenes)&&<><h3>Cenas ({result.scenes.length})</h3>{result.scenes.map((x:any,i:number)=><article className="conversation-row" key={i}><div><strong>{x.number||i+1}. {x.heading}</strong><small>{x.action}</small>{Array.isArray(x.dialogue)&&x.dialogue.map((d:any,j:number)=><p key={j}><strong>{d.character}:</strong> {d.line}</p>)}{x.productionNotes&&<small>Produção: {x.productionNotes}</small>}</div></article>)}</>}{result.fullScript&&<><h3>Roteiro integral</h3><pre style={{whiteSpace:'pre-wrap',fontFamily:'inherit',lineHeight:1.6}}>{result.fullScript}</pre></>}{result.ending&&<p><strong>Desfecho:</strong> {result.ending}</p>}</div>:<div className="planner-panel">{result.productionSummary&&<p>{result.productionSummary}</p>}{groups.map(([key,label])=><div key={key}><h3>{label} ({result[key]?.length||0})</h3>{result[key]?.length?<ul>{result[key].map((x:any,i:number)=><li key={i}>{renderAsset(x)}</li>)}</ul>:<p className="planner-note">Nenhum item identificado.</p>}</div>)}{Array.isArray(result.scenes)&&<><h3>Cenas analisadas ({result.scenes.length})</h3>{result.scenes.map((x:any,i:number)=><article className="conversation-row" key={i}><div><strong>Cena {x.scene||i+1} · {x.heading||''}</strong><small>{x.summary}</small><small>Personagens: {(x.characters||[]).join(', ')||'—'} · Locações: {(x.locations||[]).join(', ')||'—'}</small><small>Ativos: {(x.requiredAssets||[]).join(', ')||'—'}</small></div></article>)}</>}{result.continuityRisks?.length>0&&<><h3>Riscos de continuidade</h3><ul>{result.continuityRisks.map((x:any,i:number)=><li key={i}>{renderAsset(x)}</li>)}</ul></>}{result.missingInformation?.length>0&&<><h3>Informações ausentes</h3><ul>{result.missingInformation.map((x:any,i:number)=><li key={i}>{renderAsset(x)}</li>)}</ul></>}{result.estimatedAssetCounts&&<p><strong>Contagem estimada:</strong> {JSON.stringify(result.estimatedAssetCounts)}</p>}</div>}
  </div>}
  {result&&<div className="section-block">   <div className="planner-panel">
    <h3>Incorporar ao projeto</h3>
    <p>Revise o inventário acima e escolha o que será convertido em registros reutilizáveis. Itens existentes são reconhecidos por nome e categoria; cenas importadas são identificadas pelo roteiro e número.</p>
    <div className="planner-fields">
     <label><input type="checkbox" checked={includeCharacters} onChange={e=>setIncludeCharacters(e.target.checked)}/> Personagens — biblioteca e memória de continuidade</label>
     <label><input type="checkbox" checked={includeLocations} onChange={e=>setIncludeLocations(e.target.checked)}/> Cenários e locações — biblioteca de ativos</label>
     <label><input type="checkbox" checked={includeProps} onChange={e=>setIncludeProps(e.target.checked)}/> Objetos de cena — biblioteca de ativos</label>
     <label><input type="checkbox" checked={includeOtherAssets} onChange={e=>setIncludeOtherAssets(e.target.checked)}/> Figurinos, veículos, criaturas, VFX, SFX e música</label>
     <label><input type="checkbox" checked={includeScenes} onChange={e=>setIncludeScenes(e.target.checked)}/> Cenas — criar storyboard e vincular personagens/ativos</label>
    </div>
    <label><input type="checkbox" checked={approvedForImport} onChange={e=>setApprovedForImport(e.target.checked)}/> Revisei os ativos e aprovo sua incorporação ao projeto.</label>
    <button className="primary-button" disabled={!approvedForImport||importing||(!includeCharacters&&!includeLocations&&!includeProps&&!includeOtherAssets&&!includeScenes)} onClick={()=>void saveAndImport()}>{importing?'Importando ativos…':'Aprovar e incorporar ao projeto'}</button>
    <p className="planner-note">Os personagens entram na biblioteca existente com ficha inicial, versão 1 e memória de continuidade. Cenários e objetos entram na biblioteca de ativos do projeto. As cenas ficam no storyboard como rascunhos e podem alimentar os formulários de geração; nenhuma geração é iniciada automaticamente.</p>
   </div>
  </div>}
 </section>;
}

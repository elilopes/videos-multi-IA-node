import { useEffect, useRef, useState } from 'react';
import { Bot, Users, GitCompareArrows, ListChecks, Trash2, Play, CheckCircle2, LoaderCircle, Route, Video, Save, X } from 'lucide-react';
import { db, makeId, now } from '../lib/db';
import { hydrateProjectSnapshot, recordProjectEvent, searchProjectHistory, syncProjectSnapshot } from '../lib/project-sync';
import { isProviderEnabled } from '../lib/provider-preferences';
import type { Character, Project, Scene } from '../lib/types';
import { agentStudioTools, executeAgentTool, type AgentToolId, type AgentToolInput } from '../lib/agent-tools';
import { buildProviderToolDefinitions, createProviderToolResult, getAgentToolSchemas, parseProviderToolResponse } from '../lib/agent-function-calling.mjs';
import { claimToolExecution, completeToolExecution, markToolExecutionUncertain } from '../lib/agent-execution-control.mjs';
import PromptQualityPanel from './PromptQualityPanel';

type ProviderId='openai'|'gemini'|'claude'|'openai-compatible';
type Persona={id:string;projectId:string;name:string;role:string;description:string;systemPrompt:string;providerId?:ProviderId;model?:string;capabilities:string[];toolPermissions?:AgentToolId[];enabled:boolean;updatedAt:string};
type Crew={id:string;projectId:string;name:string;personaIds:string[];coordinatorPersonaId?:string;enabled:boolean;updatedAt:string};
type AgentToolTrace={id:string;toolId:AgentToolId;status:'requested'|'executed'|'awaiting_approval'|'rejected'|'failed';providerId:ProviderId;model:string;input:AgentToolInput;summary?:string;resultPreview?:string;error?:string;createdAt:string;updatedAt:string};
type AgentContinuation={providerId:ProviderId;model:string;system:string;messages:any[];geminiContents:any[];claudeMessages:any[];pendingCalls:Array<{id:string;name:string;toolId:AgentToolId;traceId:string}>;pendingResponses:any[];toolResults:Record<string,{content:string;status:'executed'|'rejected'}>;totalCalls:number;iterationsUsed:number;startedAt?:number};
type AgentTask={id:string;personaId:string;objective:string;status:'pending'|'approved'|'rejected'|'running'|'awaiting_approval'|'completed'|'failed';output?:string;providerId?:string;model?:string;error?:string;toolId?:AgentToolId;toolInput?:AgentToolInput;toolResult?:unknown;toolTraceId?:string;toolCallId?:string};
type AgentToolExecution={callId:string;toolId:string;status:'executing'|'completed'|'uncertain';startedAt:string;updatedAt:string;result?:{summary:string;data?:unknown;createdIds?:string[]};error?:string};
type AgentRun={id:string;projectId:string;title:string;request:string;videoPrompt?:string;status:'draft'|'approved'|'running'|'completed'|'failed';plan:AgentTask[];outputs:Array<{personaId:string;personaName:string;providerId:string;model:string;content:string}>;toolTrace?:AgentToolTrace[];toolExecutions?:AgentToolExecution[];continuation?:AgentContinuation;createdAt:string;updatedAt:string};
type Comparison={id:string;projectId:string;prompt:string;results:Array<{providerId:string;model:string;content?:string;error?:string;durationMs:number}>;createdAt:string};
type Props={project:Project;scenes:Scene[];characters:Character[];onRefresh:()=>Promise<void>;onNotice:(message:string)=>void};

const providers:ProviderId[]=['openai','gemini','claude','openai-compatible'];
const providerNames:Record<ProviderId,string>={openai:'OpenAI',gemini:'Gemini',claude:'Claude', 'openai-compatible':'OpenAI-compatible / endpoint local'};
const defaults:Record<ProviderId,string>={openai:'gpt-4o-mini',gemini:'gemini-2.0-flash',claude:'claude-3-5-haiku-latest','openai-compatible':'llama3.1'};
const starterRoles=[
 {name:'Roteirista',role:'roteirista',description:'Desenvolve história, estrutura dramática, diálogos e ritmo.',capabilities:['planejar','roteiro','analisar'],prompt:'Você é roteirista audiovisual. Desenvolva histórias coerentes, personagens tridimensionais, conflitos, cenas e diálogos. Preserve o cânone do projeto.'},
 {name:'Analista de roteiro',role:'analista',description:'Analisa estrutura, continuidade, lógica e extrai ativos.',capabilities:['analisar','revisar','ativos'],prompt:'Você é analista de roteiro. Identifique estrutura, furos narrativos, inconsistências, arcos, personagens, cenários, objetos e necessidades de produção. Separe fatos do roteiro de inferências.'},
 {name:'Diretor cinematográfico',role:'diretor',description:'Define linguagem visual, enquadramentos e direção de cena.',capabilities:['planejar','storyboard','video'],prompt:'Você é diretor cinematográfico. Traduza a intenção narrativa em linguagem visual, planos, movimentos de câmera, iluminação, composição, ritmo e prompts de vídeo.'},
 {name:'Diretor de arte',role:'arte',description:'Mantém identidade visual, paleta, cenários e figurinos.',capabilities:['planejar','revisar','continuidade'],prompt:'Você é diretor de arte. Defina identidade visual, paleta, materiais, cenários, figurinos e coerência estética. Não altere identidades permanentes sem aprovação.'},
 {name:'Supervisor de continuidade',role:'continuidade',description:'Verifica personagens, figurino, cenários e sequência temporal.',capabilities:['analisar','revisar','continuidade'],prompt:'Você é supervisor de continuidade. Compare as decisões com a bíblia visual e narrativa do projeto. Aponte conflitos, lacunas e riscos; nunca invente fatos.'},
 {name:'Engenheiro de prompts',role:'prompt-engineer',description:'Prepara prompts específicos para cada modelo de geração.',capabilities:['planejar','prompt','video'],prompt:'Você é engenheiro de prompts multimodais. Crie prompts objetivos e tecnicamente adequados ao modelo de destino, com câmera, movimento, iluminação, ação, estilo e restrições.'},
 {name:'Produtor técnico',role:'produtor',description:'Coordena provedores, dependências, jobs, custos e execução.',capabilities:['coordenar','revisar','video'],prompt:'Você é produtor técnico audiovisual. Organize dependências, etapas, provedores, modelos, riscos, custos e critérios de aceite. Não afirme que um job foi executado sem confirmação do sistema.'}
];

async function callText(providerId:ProviderId,model:string,system:string,user:string,options:{signal?:AbortSignal}={}){
 const started=performance.now();
 let endpoint='',body:any;
 if(providerId==='openai'||providerId==='openai-compatible'){endpoint='/v1/chat/completions';body={model,messages:[{role:'system',content:system},{role:'user',content:user}],temperature:0.55};}
 else if(providerId==='gemini'){endpoint='/v1beta/models/'+encodeURIComponent(model)+':generateContent';body={systemInstruction:{parts:[{text:system}]},contents:[{role:'user',parts:[{text:user}]}],generationConfig:{temperature:0.55}};}
 else {endpoint='/v1/messages';body={model,max_tokens:3000,system,messages:[{role:'user',content:user}]};}
 const response=await fetch('/api/providers/request',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({providerId,endpoint,method:'POST',body}),signal:options.signal});
 const data=await response.json().catch(()=>({}));
 if(!response.ok||!data.ok)throw new Error(data.error||data.body?.error?.message||'Falha HTTP '+response.status+' em '+providerNames[providerId]);
 const raw=typeof data.body==='string'?JSON.parse(data.body):data.body;
 const text=providerId==='gemini'?(raw.candidates?.[0]?.content?.parts||[]).map((x:any)=>x.text||'').join('\n'):providerId==='claude'?(raw.content||[]).map((x:any)=>x.text||'').join('\n'):raw.choices?.[0]?.message?.content||'';
 if(!text.trim())throw new Error('O modelo não retornou conteúdo textual.');
 const durationMs=Math.round(performance.now()-started);updateRouteHealth(providerId,true,durationMs);
 return {content:text,durationMs};
}

const functionName=(id:AgentToolId)=>id.replace(/[^a-zA-Z0-9_]/g,'_');
async function callTextWithTools(providerId:ProviderId,model:string,system:string,user:string,allowedTools:AgentToolId[],options:{executeReadTool?:(toolId:AgentToolId,input:AgentToolInput)=>Promise<unknown>;onToolTrace?:(trace:AgentToolTrace)=>void;maxIterations?:number;maxToolCalls?:number;resume?:AgentContinuation;signal?:AbortSignal}={}){
 const schemaMap=getAgentToolSchemas();
 const definitions=agentStudioTools.filter(tool=>allowedTools.includes(tool.id as AgentToolId)).map(tool=>({id:tool.id as AgentToolId,name:functionName(tool.id as AgentToolId),description:tool.description,approval:Boolean(tool.approval),parameters:schemaMap[tool.id]||{type:'object',properties:{},additionalProperties:true}}));
 const toolTrace:AgentToolTrace[]=[];
 if(!definitions.length)return {...await callText(providerId,model,system,user,{signal:options.signal}),toolCalls:[] as Array<{toolId:AgentToolId;input:AgentToolInput;traceId:string;callId:string;callName:string}>,toolTrace};
 const byName=new Map(definitions.map(t=>[t.name,t]));const maxIterations=Math.max(1,Math.min(4,options.maxIterations??4));const maxToolCalls=Math.max(1,Math.min(8,options.maxToolCalls??8));const pending:Array<{toolId:AgentToolId;input:AgentToolInput;traceId:string;callId:string;callName:string}>=[];let totalCalls=options.resume?.totalCalls||0,content='';
 const controller=new AbortController();const startedAt=options.resume?.startedAt||Date.now();const remainingMs=120000-(Date.now()-startedAt);if(remainingMs<=0)throw new Error('O agente excedeu o tempo total de execução de 120 segundos.');const abortFromCaller=()=>controller.abort(options.signal?.reason);if(options.signal?.aborted)abortFromCaller();else options.signal?.addEventListener('abort',abortFromCaller,{once:true});const timeout=setTimeout(()=>controller.abort(),Math.min(45000,remainingMs));
 const messages:any[]=options.resume?.messages||[{role:'system',content:system},{role:'user',content:user}],geminiContents:any[]=options.resume?.geminiContents||[{role:'user',parts:[{text:user}]}],claudeMessages:any[]=options.resume?.claudeMessages||[{role:'user',content:user}];
 const request=async(body:any,endpoint:string)=>{const response=await fetch('/api/providers/request',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({providerId,endpoint,method:'POST',body}),signal:controller.signal});const data=await response.json().catch(()=>({}));if(!response.ok||!data.ok)throw new Error(data.error||data.body?.error?.message||'Falha no Function Calling de '+providerNames[providerId]);return typeof data.body==='string'?JSON.parse(data.body):data.body;};
 try{
  for(let iteration=options.resume?.iterationsUsed||0;iteration<maxIterations;iteration++){
   if(controller.signal.aborted)throw new Error(options.signal?.aborted?'Ciclo do agente cancelado pelo usuário.':'Function Calling excedeu o tempo limite de 45 segundos.');if(Date.now()-startedAt>=120000)throw new Error('O agente excedeu o tempo total de execução de 120 segundos.');
   let raw:any,calls:any[]=[];
   if(providerId==='openai'||providerId==='openai-compatible'){
    raw=await request({model,messages,tools:buildProviderToolDefinitions(providerId,definitions),tool_choice:'auto',parallel_tool_calls:true,temperature:0.2},'/v1/chat/completions');
    const parsed=parseProviderToolResponse(providerId,raw);content=parsed.content;calls=parsed.calls;
    if(!calls.length){updateRouteHealth(providerId,true,0);return {content,toolCalls:pending,toolTrace};}messages.push(parsed.assistantMessage);
   }else if(providerId==='gemini'){
    raw=await request({systemInstruction:{parts:[{text:system}]},contents:geminiContents,tools:buildProviderToolDefinitions(providerId,definitions),toolConfig:{functionCallingConfig:{mode:'AUTO'}},generationConfig:{temperature:0.2}},'/v1beta/models/'+encodeURIComponent(model)+':generateContent');
    const parsed=parseProviderToolResponse(providerId,raw);content=parsed.content;calls=parsed.calls;
    if(!calls.length){updateRouteHealth(providerId,true,0);return {content,toolCalls:pending,toolTrace};}geminiContents.push(parsed.assistantMessage);
   }else{
    raw=await request({model,max_tokens:3500,system,messages:claudeMessages,tools:buildProviderToolDefinitions(providerId,definitions),tool_choice:{type:'auto'}},'/v1/messages');
    const parsed=parseProviderToolResponse(providerId,raw);content=parsed.content;calls=parsed.calls;
    if(!calls.length){updateRouteHealth(providerId,true,0);return {content,toolCalls:pending,toolTrace};}claudeMessages.push(parsed.assistantMessage);
   }
   if(totalCalls+calls.length>maxToolCalls)throw new Error('O agente excedeu o limite de '+maxToolCalls+' chamadas de ferramentas por execução.');
   const responses:any[]=[];
   for(const call of calls){
    const definition=byName.get(call.name);if(!definition)throw new Error('O provedor solicitou uma ferramenta fora do catálogo autorizado.');
    const input=call.args;if(!input||typeof input!=='object'||Array.isArray(input)||JSON.stringify(input).length>128*1024)throw new Error('Argumentos inválidos ou maiores que 128 KiB para '+definition.id+'.');
    totalCalls++;const trace:AgentToolTrace={id:makeId(),toolId:definition.id,status:'requested',providerId,model,input:input as AgentToolInput,createdAt:now(),updatedAt:now()};toolTrace.push(trace);options.onToolTrace?.({...trace});
    if(definition.approval){trace.status='awaiting_approval';trace.updatedAt=now();options.onToolTrace?.({...trace});pending.push({toolId:definition.id,input:input as AgentToolInput,traceId:trace.id,callId:call.id,callName:call.name});continue;}
    if(!options.executeReadTool)throw new Error('Executor de leitura não foi fornecido para '+definition.id+'.');
    try{const result=await options.executeReadTool(definition.id,input as AgentToolInput);const serialized=JSON.stringify(result??null);const bounded=serialized.length>16000?serialized.slice(0,16000)+' [resultado truncado]':serialized;trace.status='executed';trace.summary=typeof (result as any)?.summary==='string'?(result as any).summary:'Ferramenta de leitura executada.';trace.resultPreview=bounded;trace.updatedAt=now();options.onToolTrace?.({...trace});
     responses.push(createProviderToolResult(providerId,call,bounded));
    }catch(error){trace.status='failed';trace.error=String(error);trace.updatedAt=now();options.onToolTrace?.({...trace});const failure=JSON.stringify({ok:false,error:trace.error,toolId:definition.id});responses.push(createProviderToolResult(providerId,call,failure,{isError:true}));}
   }
   if(controller.signal.aborted)throw new Error(options.signal?.aborted?'Ciclo do agente cancelado pelo usuário.':'Function Calling excedeu o tempo limite de 45 segundos.');
   if(pending.length){updateRouteHealth(providerId,true,0);const continuation:AgentContinuation={providerId,model,system,messages,geminiContents,claudeMessages,pendingCalls:pending.map(({callId,callName,toolId,traceId})=>({id:callId,name:callName,toolId,traceId})),pendingResponses:responses,toolResults:{},totalCalls,iterationsUsed:iteration+1,startedAt};if(JSON.stringify(continuation).length>512*1024)throw new Error('O histórico nativo excedeu o limite seguro de 512 KiB e não pode ser persistido.');return {content,toolCalls:pending,toolTrace,continuation};}
   if(!responses.length)throw new Error('O provedor não produziu resultados de ferramentas utilizáveis.');
   if(providerId==='openai'||providerId==='openai-compatible')messages.push(...responses);else if(providerId==='gemini')geminiContents.push({role:'user',parts:responses});else claudeMessages.push({role:'user',content:responses});
  }
  throw new Error('O agente atingiu o limite de '+maxIterations+' iterações sem concluir o ciclo de ferramentas.');
 }catch(error){updateRouteHealth(providerId,false,0);if(controller.signal.aborted)throw new Error(options.signal?.aborted?'Ciclo do agente cancelado pelo usuário.':'Function Calling excedeu o tempo limite de 45 segundos.');throw error;}finally{clearTimeout(timeout);options.signal?.removeEventListener('abort',abortFromCaller);}
}

function providerToolResult(continuation:AgentContinuation,call:{id:string;name:string;toolId:AgentToolId;traceId:string},content:string){return createProviderToolResult(continuation.providerId,call,content);}
function enabledProviders(){return providers.filter(id=>isProviderEnabled(id));}
function modelFor(id:ProviderId){if(id!=='openai-compatible')return defaults[id];try{return JSON.parse(localStorage.getItem('multiai-provider-openai-compatible')||'{}').model||defaults[id];}catch{return defaults[id];}}
function routeHealth(){try{return JSON.parse(localStorage.getItem('multiai-ai-route-health')||'{}') as Record<string,{latency:number;failures:number;lastFailure?:number}>;}catch{return {};}}
function rankedProviders(list:ProviderId[]){const health=routeHealth();return [...list].sort((a,b)=>{const x=health[a]||{latency:5000,failures:0};const y=health[b]||{latency:5000,failures:0};const penalty=(v:{latency:number;failures:number;lastFailure?:number})=>v.failures*4000+((v.lastFailure&&Date.now()-v.lastFailure<60000)?10000:0)+v.latency;return penalty(x)-penalty(y);});}
function updateRouteHealth(id:ProviderId,ok:boolean,latency:number){const h=routeHealth();const old=h[id]||{latency:latency||5000,failures:0};h[id]=ok?{latency:Math.round(old.latency*.65+latency*.35),failures:0}:{...old,failures:Math.min(10,old.failures+1),lastFailure:Date.now()};try{localStorage.setItem('multiai-ai-route-health',JSON.stringify(h));}catch{}}
function extractJson(text:string){const match=text.match(/\{[\s\S]*\}/);if(!match)throw new Error('O modelo não retornou JSON de plano.');return JSON.parse(match[0]);}

export default function AIWorkbenchPanel({project,scenes,characters,onRefresh,onNotice}:Props){
 const [tab,setTab]=useState<'personas'|'crew'|'split'|'agents'|'routing'>('personas');
 const activeAgentController=useRef<AbortController|null>(null);
 const [agentCancellable,setAgentCancellable]=useState(false);
 const [personas,setPersonas]=useState<Persona[]>([]);
 const [crews,setCrews]=useState<Crew[]>([]);
 const [comparisons,setComparisons]=useState<Comparison[]>([]);
 const [runs,setRuns]=useState<AgentRun[]>([]);
 const [selectedCrew,setSelectedCrew]=useState('');
 const [personaDraft,setPersonaDraft]=useState({name:'',role:'especialista',description:'',systemPrompt:'',providerId:'' as string,model:'',toolPermissions:['project.inspect','project.search'] as AgentToolId[]});
 const [editingPersona,setEditingPersona]=useState('');
 const [crewName,setCrewName]=useState('Equipe de produção');
 const [crewPrompt,setCrewPrompt]=useState('');
 const [crewBusy,setCrewBusy]=useState(false);
 const [crewSelection,setCrewSelection]=useState<string[]>([]);
 const [coordinator,setCoordinator]=useState('');
 const [splitPrompt,setSplitPrompt]=useState('');
 const [splitSelection,setSplitSelection]=useState<ProviderId[]>([]);
 const [splitModels,setSplitModels]=useState<Record<ProviderId,string>>({openai:defaults.openai,gemini:defaults.gemini,claude:defaults.claude,'openai-compatible':defaults['openai-compatible']});
 const [splitBusy,setSplitBusy]=useState(false);
 const [task,setTask]=useState('');
  const [taskObjectiveDrafts,setTaskObjectiveDrafts]=useState<Record<string,string>>({});
 const [runBusy,setRunBusy]=useState(false);
 const [liveToolTraces,setLiveToolTraces]=useState<AgentToolTrace[]>([]);
 const [activeRun,setActiveRun]=useState('');
 const [routingMode,setRoutingMode]=useState<'automatic'|'manual'>('automatic');
 const [routingLoaded,setRoutingLoaded]=useState(false);
 const [preferredProvider,setPreferredProvider]=useState<ProviderId>('openai');
 const [fallbackEnabled,setFallbackEnabled]=useState(true);
 const [videoProvider,setVideoProvider]=useState<'kling'|'runway'>('kling');
 const [videoStrategy,setVideoStrategy]=useState<'manual'|'automatic'>('manual');
 const [videoBusy,setVideoBusy]=useState(false);
 const [videoPrompt,setVideoPrompt]=useState('');
 const available=enabledProviders();
 useEffect(()=>{setRoutingLoaded(false);try{const saved=JSON.parse(localStorage.getItem('multiai-ai-routing-'+project.id)||'{}');if(saved.routingMode==='manual'||saved.routingMode==='automatic')setRoutingMode(saved.routingMode);if(providers.includes(saved.preferredProvider))setPreferredProvider(saved.preferredProvider);if(typeof saved.fallbackEnabled==='boolean')setFallbackEnabled(saved.fallbackEnabled);}catch{}setRoutingLoaded(true);},[project.id]);
 useEffect(()=>{if(routingLoaded)try{localStorage.setItem('multiai-ai-routing-'+project.id,JSON.stringify({routingMode,preferredProvider,fallbackEnabled}));}catch{}},[project.id,routingLoaded,routingMode,preferredProvider,fallbackEnabled]);

 const activeRunRecord=runs.find(x=>x.id===activeRun)||runs[0];

 const load=async()=>{
  await hydrateProjectSnapshot(project.id).catch(()=>{});
  const [p,c,x,r]=await Promise.all([db.personas.where('projectId').equals(project.id).toArray(),db.crews.where('projectId').equals(project.id).toArray(),db.splitComparisons.where('projectId').equals(project.id).toArray(),db.agentRuns.where('projectId').equals(project.id).toArray()]);
  if(!p.length){const seeded=starterRoles.map(v=>({id:makeId(),projectId:project.id,...v,systemPrompt:v.prompt,providerId:undefined,model:undefined,enabled:true,updatedAt:now()} as Persona));await db.personas.bulkAdd(seeded.map(p=>({...p,toolPermissions:['project.inspect','project.search'] as AgentToolId[]})));setPersonas(seeded);void syncProjectSnapshot(project.id).catch(()=>{});}else setPersonas(p);
  setCrews(c);setComparisons(x.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)));setRuns(r.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)));
  if(c.length&&!selectedCrew)setSelectedCrew(c[0].id);
 };
 useEffect(()=>{void load();},[project.id]);
 const saveRecords=async()=>{await syncProjectSnapshot(project.id).catch(()=>{});await onRefresh();};
 const event=async(type:string,title:string,description:string,entityId?:string,entityType?:string)=>recordProjectEvent({id:makeId(),projectId:project.id,type,title,description,entityId,entityType,createdAt:now()});
 const savePersona=async()=>{
  if(!personaDraft.name.trim()||!personaDraft.systemPrompt.trim()){onNotice('Informe o nome e as instruções da persona.');return;}
  const record:Persona={id:editingPersona||makeId(),projectId:project.id,name:personaDraft.name.trim(),role:personaDraft.role.trim()||'especialista',description:personaDraft.description.trim(),systemPrompt:personaDraft.systemPrompt.trim(),toolPermissions:personaDraft.toolPermissions,providerId:(personaDraft.providerId||undefined) as ProviderId|undefined,model:personaDraft.model.trim()||undefined,capabilities:['planejar','analisar','revisar','coordenar','video'],enabled:true,updatedAt:now()};
  await db.personas.put(record);await event('persona.saved','Persona salva: '+record.name,record.description,record.id,'persona');setEditingPersona('');setPersonaDraft({name:'',role:'especialista',description:'',systemPrompt:'',providerId:'',model:'',toolPermissions:['project.inspect','project.search']});await load();await saveRecords();onNotice('Persona salva neste projeto.');
 };
 const editPersona=(p:Persona)=>{setEditingPersona(p.id);setPersonaDraft({name:p.name,role:p.role,description:p.description,systemPrompt:p.systemPrompt,providerId:p.providerId||'',model:p.model||'',toolPermissions:p.toolPermissions||['project.inspect','project.search']});setTab('personas');};
 const deletePersona=async(id:string)=>{await db.personas.delete(id);await db.crews.toCollection().modify(c=>{if(c.projectId===project.id)c.personaIds=c.personaIds.filter((x:string)=>x!==id);});await event('persona.deleted','Persona removida',id,id,'persona');await load();await saveRecords();};
 const saveCrew=async()=>{
  const selected=crewSelection.filter(id=>personas.some(p=>p.id===id));if(!crewName.trim()||!selected.length){onNotice('Defina um nome e selecione ao menos uma persona.');return;}
  const record:Crew={id:makeId(),projectId:project.id,name:crewName.trim(),personaIds:selected,coordinatorPersonaId:coordinator||undefined,enabled:true,updatedAt:now()};
  await db.crews.add(record);setCrewName('Equipe de produção');setCrewSelection([]);setCoordinator('');await event('crew.created','Equipe criada: '+record.name,selected.map(id=>personas.find(p=>p.id===id)?.name).join(', '),record.id,'crew');await load();await saveRecords();setSelectedCrew(record.id);onNotice('Equipe criada e vinculada ao projeto.');
 };
 const runCrewRound=async()=>{
  const crew=crews.find(c=>c.id===selectedCrew);
  const memberIds=crew?.personaIds||crewSelection;
  const members=memberIds.map(id=>personas.find(p=>p.id===id)).filter(Boolean) as Persona[];
  if(!crewPrompt.trim()||!members.length){onNotice('Selecione uma equipe e informe o tema da rodada.');return;}
  setCrewBusy(true);
  const outputs:Array<{personaId:string;personaName:string;providerId:string;model:string;content:string}>=[];
  const plan:AgentTask[]=members.map(p=>({id:makeId(),personaId:p.id,objective:'Contribuir para a discussão: '+crewPrompt,status:'pending'}));
  const run:AgentRun={id:makeId(),projectId:project.id,title:'Crew Mode · '+(crew?.name||'Equipe'),request:crewPrompt,status:'running',plan,outputs,createdAt:now(),updatedAt:now()};
  try{
   await db.agentRuns.add(run);setActiveRun(run.id);
   for(let i=0;i<members.length;i++){
    plan[i]={...plan[i],status:'running'};await db.agentRuns.update(run.id,{plan:[...plan],outputs:[...outputs],updatedAt:now()});
    const prior=outputs.map(o=>o.personaName+' ('+o.providerId+'/'+o.model+'):\n'+o.content).join('\n\n');
    const result=await executePersona(members[i],crewPrompt,prior);
    outputs.push({personaId:members[i].id,personaName:members[i].name,providerId:result.providerId,model:result.model,content:result.content});
    plan[i]={...plan[i],status:'completed',providerId:result.providerId,model:result.model,output:result.content};
    await db.agentRuns.update(run.id,{plan:[...plan],outputs:[...outputs],updatedAt:now()});
   }
   await db.agentRuns.update(run.id,{plan,outputs,status:'completed',updatedAt:now()});
   await event('crew.round.completed','Rodada Crew concluída: '+(crew?.name||'Equipe'),crewPrompt,run.id,'agent-run');
   await load();await saveRecords();onNotice('Rodada concluída. As personas responderam em sequência e consideraram as contribuições anteriores.');
  }catch(error){await db.agentRuns.update(run.id,{plan,outputs,status:'failed',updatedAt:now()});await load();await saveRecords();onNotice('A rodada Crew foi interrompida: '+String(error));}
  finally{setCrewBusy(false);}
 };
 const executePersona=async(persona:Persona,userPrompt:string,prior:string,exclude:ProviderId[]=[] )=>{
  const preferred=persona.providerId&&available.includes(persona.providerId)?persona.providerId:undefined;
  const ordered=routingMode==='manual'?[preferred||preferredProvider,...(fallbackEnabled?rankedProviders(available):[])]:[preferred,...rankedProviders(available)];
  const candidates=[...new Set(ordered.filter((x):x is ProviderId=>Boolean(x)&&available.includes(x as ProviderId)))].filter(x=>!exclude.includes(x));
  let last:unknown;
  for(const providerId of candidates){
   const model=persona.providerId===providerId&&persona.model?persona.model:modelFor(providerId);
   try{
    const permissions=persona.toolPermissions||['project.inspect','project.search'];
    const canInspect=permissions.includes('project.inspect');
    const canSearch=permissions.includes('project.search');
    const [memories,retrieval]=await Promise.all([
     canInspect?db.contextMemories.where('projectId').equals(project.id).toArray():Promise.resolve([] as any[]),
     canSearch?searchProjectHistory(project.id,userPrompt,10).catch(()=>({results:[] as any[]})):Promise.resolve({results:[] as any[]})
    ]);
    const memoryContext=memories.sort((a:any,b:any)=>(a.priority==='high'?-1:0)-(b.priority==='high'?-1:0)).slice(0,30).map((m:any)=>'['+m.category+'] '+m.title+': '+m.content).join('\n');
    const retrievedContext=retrieval.results.map((hit:any)=>{const r=hit.record||{};return '['+hit.collection+' · '+Number(hit.relevance||0).toFixed(2)+'] '+[r.title||r.name,r.content||r.description||r.synopsis||r.sourceText||r.request].filter(Boolean).join(' — ');}).join('\n');
    const context=[
     canInspect?'CONTEXTO DO PROJETO\n'+project.description+'\nGênero: '+project.genre:'',
     canInspect?'CENAS\n'+scenes.slice(0,40).map(s=>s.title+': '+s.synopsis).join('\n'):'',
     canInspect?'PERSONAGENS\n'+characters.slice(0,40).map(c=>c.name+': '+(c.appearance||c.visualIdentity||c.description)+'; figurino: '+(c.wardrobe||'não definido')).join('\n'):'',
     memoryContext?'MEMÓRIAS E DECISÕES\n'+memoryContext:'',
     retrievedContext?'HISTÓRICO RECUPERADO\n'+retrievedContext:'',
     prior?'CONTRIBUIÇÕES ANTERIORES DA EQUIPE\n'+prior.slice(-9000):'',
     'TAREFA\n'+userPrompt
    ].filter(Boolean).join('\n\n').slice(0,24000);
    const result=await callText(providerId,model,persona.systemPrompt+'\n\nVocê trabalha no projeto audiovisual "'+project.title+'". Use o contexto fornecido e responda em português. Não alegue ter executado ações externas. Mudanças permanentes em personagens, memória, cenas e ativos são apenas recomendações até aprovação humana.',context);
    return {...result,providerId,model};
   }catch(error){updateRouteHealth(providerId,false,0);last=error;}
  }
  throw last instanceof Error?last:new Error('Todos os provedores disponíveis falharam.');
 };
 const runSplit=async()=>{
  const targets=splitSelection.filter(id=>available.includes(id));if(!splitPrompt.trim()||!targets.length){onNotice('Escreva um prompt e selecione modelos habilitados.');return;}
  setSplitBusy(true);
  try{
   const results=await Promise.all(targets.map(async providerId=>{const model=(splitModels[providerId]||modelFor(providerId)).trim();try{return {providerId,model,...await callText(providerId,model,'Você é um consultor de produção audiovisual. Responda em português, com análise objetiva.',splitPrompt)};}catch(e){updateRouteHealth(providerId,false,0);return {providerId,model,error:String(e),durationMs:0};}}));
   const record:Comparison={id:makeId(),projectId:project.id,prompt:splitPrompt,results,createdAt:now()};await db.splitComparisons.add(record);await event('model.comparison.completed','Comparação de modelos concluída',splitPrompt.slice(0,220),record.id,'comparison');await load();await saveRecords();
  }catch(e){onNotice(String(e));}finally{setSplitBusy(false);}
 };
 const createAgentPlan=async()=>{
  if(!task.trim()){onNotice('Descreva a tarefa que a equipe deve executar.');return;}
  const crew=crews.find(c=>c.id===selectedCrew);const members=(crew?.personaIds||personas.filter(p=>p.enabled).map(p=>p.id)).map(id=>personas.find(p=>p.id===id)).filter(Boolean) as Persona[];
  if(!members.length){onNotice('Crie uma equipe ou habilite personas para planejar a tarefa.');return;}
  setRunBusy(true);setLiveToolTraces([]);
  const controller=new AbortController();activeAgentController.current=controller;setAgentCancellable(true);
  try{
   const coordinatorPersona=members.find(p=>p.id===crew?.coordinatorPersonaId)||members[0];
   const timelineContext=await db.productionSequences.where('projectId').equals(project.id).toArray();
   const timelineSummary=timelineContext.map(sequence=>({sequenceId:sequence.id,title:sequence.title,clips:sequence.clips.map((clip:any)=>({id:clip.id,sceneId:clip.sceneId,videoId:clip.videoId,duration:clip.duration,transition:clip.transition,transitionSeconds:clip.transitionSeconds,brightness:clip.brightness,contrast:clip.contrast,saturation:clip.saturation,audioGain:clip.audioGain})),audioTracks:sequence.audioTracks||[],visualEdits:sequence.visualEdits||[]}));
   const pushLiveTrace=(trace:AgentToolTrace)=>setLiveToolTraces(prev=>prev.some(item=>item.id===trace.id)?prev.map(item=>item.id===trace.id?trace:item):[...prev,trace]);
   const coordinatorProvider=coordinatorPersona.providerId&&available.includes(coordinatorPersona.providerId)?coordinatorPersona.providerId:(available.includes(preferredProvider)?preferredProvider:available[0]);if(!coordinatorProvider)throw new Error('Nenhum provedor habilitado para Function Calling.');const coordinatorModel=coordinatorPersona.providerId===coordinatorProvider&&coordinatorPersona.model?coordinatorPersona.model:modelFor(coordinatorProvider);const coordinatorPermissions=(coordinatorPersona.toolPermissions||['project.inspect','project.search']).filter(id=>agentStudioTools.some(tool=>tool.id===id));const planText=await callTextWithTools(coordinatorProvider,coordinatorModel,'Você é o coordenador de produção do Multi IA. Use Function Calling nativo quando uma ferramenta for útil. Uma chamada apenas propõe uma operação: nunca a execute nem afirme que foi executada. Respeite o catálogo de funções fornecido.','Planeje a produção para: '+task+'\nEstado atual da timeline: '+JSON.stringify(timelineSummary).slice(0,18000)+'. Equipe: '+members.map(p=>p.name+' ('+p.role+'); permissões: '+JSON.stringify(p.toolPermissions||['project.inspect','project.search'])).join('; ')+'. Selecione 2 a 6 tarefas. Se precisar de ferramenta, emita function calls; para tarefas sem ferramenta, retorne JSON no texto com formato {"title":"...","tasks":[{"personaRole":"nome exato","objective":"...","toolId":null,"toolInput":{}}],"videoPrompt":""}. Não execute alterações.',coordinatorPermissions,{maxToolCalls:6,signal:controller.signal,onToolTrace:pushLiveTrace,executeReadTool:async(toolId,input)=>executeAgentTool({toolId,input,projectId:project.id,providerId:coordinatorProvider,model:coordinatorModel,personaId:coordinatorPersona.id,allowedToolIds:coordinatorPermissions})});
   let parsed:any={title:'Plano de produção audiovisual',tasks:[],videoPrompt:''};if(planText.content.trim()){try{parsed=extractJson(planText.content);}catch(error){if(!planText.toolCalls.length)throw error;}}const functionTasks=planText.toolCalls.map(call=>({personaRole:coordinatorPersona.name,objective:String(call.input.objective||agentStudioTools.find(t=>t.id===call.toolId)?.name||'Executar ferramenta'),toolId:call.toolId,toolInput:call.input,toolTraceId:call.traceId,toolCallId:call.callId}));const combinedTasks=[...(Array.isArray(parsed.tasks)?parsed.tasks:[]).slice(0,Math.max(0,6-functionTasks.length)),...functionTasks];const tasks=combinedTasks.map((t:any)=>{const persona=members.find(p=>p.name.toLowerCase()===String(t.personaRole||'').toLowerCase()||p.role.toLowerCase()===String(t.personaRole||'').toLowerCase())||members[0];const toolId=agentStudioTools.some(tool=>tool.id===t.toolId)?t.toolId as AgentToolId:undefined;const permissions=persona.toolPermissions||['project.inspect','project.search'];const denied=Boolean(t.toolId&&(!toolId||!permissions.includes(toolId)));return {id:makeId(),personaId:persona.id,objective:String(t.objective||'Contribuir para a tarefa'),status:'pending' as const,toolId:toolId&&permissions.includes(toolId)?toolId:undefined,toolInput:(t.toolInput&&typeof t.toolInput==='object'?t.toolInput:{}) as AgentToolInput,toolTraceId:typeof t.toolTraceId==='string'?t.toolTraceId:undefined,toolCallId:typeof t.toolCallId==='string'?t.toolCallId:undefined,error:denied?'Ferramenta solicitada não registrada ou não autorizada para esta persona.':undefined};});
   if(!tasks.length)throw new Error('O plano retornado não contém tarefas executáveis.');
   const record:AgentRun={id:makeId(),projectId:project.id,title:String(parsed.title||'Plano de produção'),request:task,status:'draft',plan:tasks,outputs:[],toolTrace:planText.toolTrace,continuation:planText.continuation,createdAt:now(),updatedAt:now()};
   await db.agentRuns.add(record);for(const trace of planText.toolTrace){await event('agent.tool.'+trace.status,'Ferramenta solicitada: '+trace.toolId,JSON.stringify({providerId:trace.providerId,model:trace.model,summary:trace.summary,input:trace.input}).slice(0,4000),record.id,'agent-run');}setVideoPrompt(String(parsed.videoPrompt||''));await event('agent.plan.created','Plano criado: '+record.title,task,record.id,'agent-run');setTask('');setActiveRun(record.id);await load();await saveRecords();
  }catch(e){onNotice('Não foi possível criar o plano: '+String(e));}finally{if(activeAgentController.current===controller)activeAgentController.current=null;setAgentCancellable(false);setRunBusy(false);setLiveToolTraces([]);}
 };
 const continueNativeRun=async(run:AgentRun,persona:Persona,continuation:AgentContinuation,toolResults:AgentContinuation['toolResults'],plan:AgentTask[],toolTrace:AgentToolTrace[],signal?:AbortSignal)=>{
  const updatedContinuation={...continuation,toolResults};
  if(!updatedContinuation.pendingCalls.every(call=>Boolean(toolResults[call.id]))){
   await db.agentRuns.update(run.id,{plan,toolTrace,continuation:updatedContinuation,status:'running',updatedAt:now()});
   await load();await saveRecords();return false;
  }
  await db.agentRuns.update(run.id,{plan,toolTrace,continuation:updatedContinuation,status:'running',updatedAt:now()});
  const responses=[...updatedContinuation.pendingResponses,...updatedContinuation.pendingCalls.map(call=>providerToolResult(updatedContinuation,call,toolResults[call.id].content))];
  const messages=[...updatedContinuation.messages],geminiContents=[...updatedContinuation.geminiContents],claudeMessages=[...updatedContinuation.claudeMessages];
  if(updatedContinuation.providerId==='openai'||updatedContinuation.providerId==='openai-compatible')messages.push(...responses);
  else if(updatedContinuation.providerId==='gemini')geminiContents.push({role:'user',parts:responses});
  else claudeMessages.push({role:'user',content:responses});
  const pushLiveTrace=(trace:AgentToolTrace)=>setLiveToolTraces(prev=>prev.some(item=>item.id===trace.id)?prev.map(item=>item.id===trace.id?trace:item):[...prev,trace]);
  const resumed=await callTextWithTools(updatedContinuation.providerId,updatedContinuation.model,updatedContinuation.system,'',persona.toolPermissions||[],{
   maxIterations:4,maxToolCalls:6,signal,onToolTrace:pushLiveTrace,executeReadTool:async(toolId,input)=>executeAgentTool({toolId,input,projectId:project.id,providerId:updatedContinuation.providerId,model:updatedContinuation.model,personaId:persona.id,allowedToolIds:persona.toolPermissions||[]}),
   resume:{...updatedContinuation,messages,geminiContents,claudeMessages,pendingCalls:[],pendingResponses:[],toolResults:{}}
  });
  const nextTasks=resumed.toolCalls.map((call:{toolId:AgentToolId;input:AgentToolInput;traceId:string;callId:string})=>({id:makeId(),personaId:persona.id,objective:String(call.input.objective||agentStudioTools.find(t=>t.id===call.toolId)?.name||'Continuar execução do agente'),status:'pending' as const,toolId:call.toolId,toolInput:call.input,toolTraceId:call.traceId,toolCallId:call.callId}));
  const nextPlan=plan.concat(nextTasks);
  const nextTrace=toolTrace.concat(resumed.toolTrace);
  const outputs=resumed.content.trim()?[...run.outputs,{personaId:persona.id,personaName:persona.name,providerId:updatedContinuation.providerId,model:updatedContinuation.model,content:resumed.content}]:run.outputs;
  const hasOpenTasks=nextPlan.some(t=>['pending','approved','awaiting_approval','running'].includes(t.status));
  await db.agentRuns.update(run.id,{plan:nextPlan,outputs,toolTrace:nextTrace,continuation:resumed.continuation,status:hasOpenTasks?'running':'completed',updatedAt:now()});
  for(const trace of resumed.toolTrace)await event('agent.tool.'+trace.status,'Ferramenta na continuação: '+trace.toolId,JSON.stringify({providerId:trace.providerId,model:trace.model,summary:trace.summary,input:trace.input}).slice(0,4000),run.id,'agent-run');
  await event('agent.continuation.resumed','Histórico nativo do provedor restaurado',JSON.stringify({providerId:updatedContinuation.providerId,model:updatedContinuation.model,followUpTools:nextTasks.map(t=>t.toolId)}).slice(0,4000),run.id,'agent-run');
  await load();await saveRecords();return true;
 };
 const retryNativeContinuation=async(run:AgentRun)=>{
  const continuation=run.continuation;if(!continuation||!continuation.pendingCalls.length||!continuation.pendingCalls.every(call=>Boolean(continuation.toolResults[call.id]))){onNotice('Não há uma continuação nativa pronta para retomar.');return;}
  const personaId=run.plan.find(t=>t.toolCallId&&continuation.pendingCalls.some(call=>call.id===t.toolCallId))?.personaId;const persona=personas.find(p=>p.id===personaId);if(!persona){onNotice('Persona necessária para retomar não encontrada.');return;}
  setRunBusy(true);const controller=new AbortController();activeAgentController.current=controller;setAgentCancellable(true);try{await continueNativeRun(run,persona,continuation,continuation.toolResults,run.plan,run.toolTrace||[],controller.signal);onNotice('Continuação nativa retomada.');}catch(error){await db.agentRuns.update(run.id,{status:'failed',updatedAt:now()});await load();onNotice('A retomada ainda falhou; o resultado da ferramenta permanece salvo para nova tentativa: '+String(error));}finally{if(activeAgentController.current===controller)activeAgentController.current=null;setAgentCancellable(false);setRunBusy(false);}
 };
 const decideAgentTask=async(run:AgentRun,item:AgentTask,decision:'approved'|'rejected')=>{
  const objective=(taskObjectiveDrafts[item.id]??item.objective).trim();if(!objective){onNotice('A tarefa precisa ter um objetivo antes da decisão.');return;}setRunBusy(true);
  const plan=run.plan.map(t=>t.id===item.id?{...t,objective,status:decision}:t);
  const toolTrace=(run.toolTrace||[]).map(trace=>trace.id===item.toolTraceId?{...trace,status:decision==='rejected'?'rejected' as const:trace.status,updatedAt:now()}:trace);
  try{
   if(decision==='rejected'&&run.continuation&&item.toolCallId){
    const persona=personas.find(p=>p.id===item.personaId);if(!persona)throw new Error('Persona da chamada não encontrada.');
    const continuation=run.continuation;const call=continuation.pendingCalls.find(x=>x.id===item.toolCallId);if(!call)throw new Error('Chamada nativa pendente não encontrada.');
    const results={...continuation.toolResults,[call.id]:{content:JSON.stringify({ok:false,rejected:true,error:'A operação foi explicitamente rejeitada pelo usuário.'}),status:'rejected' as const}};
    await continueNativeRun(run,persona,continuation,results,plan,toolTrace);
   }else{await db.agentRuns.update(run.id,{plan,toolTrace,updatedAt:now()});await load();await saveRecords();}
   if(item.toolTraceId)await event(decision==='rejected'?'agent.tool.rejected':'agent.tool.approval_granted','Decisão sobre ferramenta: '+(item.toolId||''),decision,run.id,'agent-run');
   setTaskObjectiveDrafts(d=>({...d,[item.id]:objective}));onNotice(decision==='approved'?'Tarefa aprovada para execução.':'Tarefa rejeitada; o agente receberá essa decisão.');
  }catch(error){const current=await db.agentRuns.get(run.id);if(current?.continuation&&current.continuation.pendingCalls.length&&current.continuation.pendingCalls.every((call:AgentContinuation['pendingCalls'][number])=>Boolean(current.continuation?.toolResults[call.id])))await db.agentRuns.update(run.id,{status:'failed',updatedAt:now()});await load();onNotice('Não foi possível concluir a continuação: '+String(error));}finally{setRunBusy(false);}
 };
  const approveAndExecute=async(run:AgentRun)=>{
  if(run.plan.some(t=>t.status==='pending')){onNotice('Revise cada tarefa e aprove ou rejeite individualmente antes de executar.');return;}if(!run.plan.some(t=>t.status==='approved')){onNotice('Não há tarefas aprovadas para executar.');return;}
  const approved={...run,status:'approved' as const,updatedAt:now()};await db.agentRuns.put(approved);await event('agent.plan.approved','Plano aprovado: '+run.title,'A execução foi autorizada pelo usuário.',run.id,'agent-run');setRunBusy(true);
  const outputs=[...run.outputs];let tasks=[...run.plan];
  try{
   for(let i=0;i<tasks.length;i++){
    if(tasks[i].status!=='approved')continue;
    tasks[i]={...tasks[i],status:'running'};await db.agentRuns.update(run.id,{plan:[...tasks],status:'running',updatedAt:now()});await load();
    const persona=personas.find(p=>p.id===tasks[i].personaId);if(!persona)throw new Error('Persona removida durante a execução.');
    const prior=outputs.map(o=>o.personaName+' ('+o.providerId+'/'+o.model+'):\n'+o.content).join('\n\n');
    const taskToolId=tasks[i].toolId;const selectedTool=taskToolId?agentStudioTools.find(tool=>tool.id===taskToolId):undefined;const allowed=persona.toolPermissions||['project.inspect','project.search'];if(taskToolId&&(!selectedTool||!allowed.includes(taskToolId)))throw new Error('Persona sem permissão para ferramenta solicitada.');if(selectedTool?.approval){tasks[i]={...tasks[i],status:'awaiting_approval'};await db.agentRuns.update(run.id,{plan:[...tasks],outputs:[...outputs],status:'running',updatedAt:now()});continue;}let toolContext='';if(selectedTool){const toolProvider=persona.providerId&&available.includes(persona.providerId)?persona.providerId:(available.includes(preferredProvider)?preferredProvider:available[0]);if(!toolProvider)throw new Error('Nenhum provedor de texto habilitado para a ferramenta.');const toolResult=await executeAgentTool({toolId:selectedTool.id,input:tasks[i].toolInput||{},projectId:project.id,providerId:toolProvider,model:persona.providerId===toolProvider&&persona.model?persona.model:modelFor(toolProvider),allowedToolIds:allowed});tasks[i]={...tasks[i],toolResult,output:toolResult.summary};toolContext='\n\nRESULTADO DA FERRAMENTA REAL '+selectedTool.id+':\n'+JSON.stringify(toolResult).slice(0,16000);}const result=await executePersona(persona,tasks[i].objective+'\n\nSolicitação original: '+run.request+toolContext,prior);
    outputs.push({personaId:persona.id,personaName:persona.name,providerId:result.providerId,model:result.model,content:result.content});
    tasks[i]={...tasks[i],status:'completed',providerId:result.providerId,model:result.model,output:result.content};
    await db.agentRuns.update(run.id,{plan:[...tasks],outputs:[...outputs],status:'running',updatedAt:now()});
   }
   const hasOpenTasks=tasks.some(t=>['pending','approved','awaiting_approval','running'].includes(t.status));await db.agentRuns.update(run.id,{plan:tasks,outputs,status:hasOpenTasks?'running':'completed',updatedAt:now()});await event(hasOpenTasks?'agent.run.waiting_approval':'agent.run.completed',hasOpenTasks?'Equipe aguarda decisões sobre ferramentas':'Equipe concluiu: '+run.title,outputs.map(o=>o.personaName+' → '+o.providerId+'/'+o.model).join('; '),run.id,'agent-run');await load();await saveRecords();onNotice(hasOpenTasks?'As tarefas sem alterações foram executadas. Aprove as ferramentas pendentes para continuar.':'Equipe concluiu as tarefas. Revise as contribuições antes de incorporar decisões permanentes.');
  }catch(e){
   await db.agentRuns.update(run.id,{plan:tasks,outputs,status:'failed',updatedAt:now()});await event('agent.run.failed','Execução da equipe falhou',String(e),run.id,'agent-run');await load();await saveRecords();onNotice('A execução foi interrompida: '+String(e));
  }finally{setRunBusy(false);}
 };
 const approveToolTask=async(run:AgentRun,item:AgentTask)=>{
  const persona=personas.find(p=>p.id===item.personaId),tool=agentStudioTools.find(t=>t.id===item.toolId),granted=persona?.toolPermissions||[];
  if(!persona||!tool||!tool.approval||!granted.includes(tool.id)){onNotice('Permissão ou ferramenta inválida.');return;}
  if(!run.continuation||!item.toolCallId){onNotice('O histórico nativo da chamada não está disponível; a execução foi bloqueada para evitar uma retomada inconsistente.');return;}
  setRunBusy(true);const controller=new AbortController();activeAgentController.current=controller;setAgentCancellable(true);
  try{
   const continuation=run.continuation,call=continuation.pendingCalls.find(x=>x.id===item.toolCallId);
   if(!call||call.toolId!==tool.id)throw new Error('A chamada pendente não corresponde à ferramenta aprovada.');
   const toolProvider=persona.providerId&&available.includes(persona.providerId)?persona.providerId:(available.includes(preferredProvider)?preferredProvider:available[0]);
   if(!toolProvider)throw new Error('Nenhum provedor habilitado para executar a ferramenta.');
   const claim=await db.transaction('rw',db.agentRuns,async()=>{
    const latest=await db.agentRuns.get(run.id);if(!latest)throw new Error('Execução do agente não encontrada.');
    const decision=claimToolExecution((latest.toolExecutions||[]) as AgentToolExecution[],{callId:call.id,toolId:tool.id,now:now()});
    if(!decision.replay)await db.agentRuns.update(run.id,{toolExecutions:decision.ledger,updatedAt:now()});
    return decision;
   });
   let result=claim.record.result;
   if(!claim.replay){
    try{
     result=await executeAgentTool({toolId:tool.id,input:item.toolInput||{},projectId:project.id,providerId:toolProvider,model:persona.providerId===toolProvider&&persona.model?persona.model:modelFor(toolProvider),personaId:persona.id,allowedToolIds:granted,approvalGranted:true});
     await db.transaction('rw',db.agentRuns,async()=>{
      const latest=await db.agentRuns.get(run.id);if(!latest)throw new Error('Execução do agente não encontrada após a ferramenta.');
      const ledger=completeToolExecution((latest.toolExecutions||[]) as AgentToolExecution[],call.id,result!,now());
      const savedContinuation=latest.continuation||continuation;
      const savedResults={...savedContinuation.toolResults,[call.id]:{content:JSON.stringify({ok:true,result}).slice(0,16000),status:'executed' as const}};
      await db.agentRuns.update(run.id,{toolExecutions:ledger,continuation:{...savedContinuation,toolResults:savedResults},updatedAt:now()});
     });
    }catch(error){
     await db.transaction('rw',db.agentRuns,async()=>{
      const latest=await db.agentRuns.get(run.id);if(!latest)return;
      await db.agentRuns.update(run.id,{toolExecutions:markToolExecutionUncertain((latest.toolExecutions||[]) as AgentToolExecution[],call.id,String(error),now()),updatedAt:now()});
     });
     throw error;
    }
   }
   if(!result)throw new Error('O registro idempotente da ferramenta não contém resultado recuperável.');
   const results={...continuation.toolResults,[call.id]:{content:JSON.stringify({ok:true,result}).slice(0,16000),status:'executed' as const}};
   const plan=run.plan.map(t=>t.id===item.id?{...t,status:'completed' as const,output:'Ferramenta executada após aprovação: '+tool.id+' — '+result.summary,toolResult:result}:t);
   const toolTrace=(run.toolTrace||[]).map(trace=>trace.id===item.toolTraceId?{...trace,status:'executed' as const,summary:result.summary,resultPreview:JSON.stringify(result).slice(0,16000),updatedAt:now()}:trace);
   await event('agent.tool.executed','Ferramenta aprovada e executada: '+tool.id,result.summary,run.id,'agent-run');
   await continueNativeRun(run,persona,continuation,results,plan,toolTrace,controller.signal);
   onNotice('Resultado registrado no protocolo nativo. O agente continuará quando todas as chamadas paralelas pendentes forem resolvidas.');
  }catch(error){
   const persisted=await db.agentRuns.get(run.id);const resultAlreadySaved=Boolean(persisted?.continuation&&item.toolCallId&&persisted.continuation.toolResults[item.toolCallId]);
   const plan=run.plan.map(t=>t.id===item.id?(resultAlreadySaved?{...t,status:'completed' as const,error:'A ferramenta foi executada; a continuação do modelo falhou e pode ser retomada.'}:{...t,status:'failed' as const,error:String(error)}):t);
   const toolTrace=(run.toolTrace||[]).map(trace=>trace.id===item.toolTraceId?(resultAlreadySaved?{...trace,status:'executed' as const,error:'Execução concluída; continuação pendente.',updatedAt:now()}:{...trace,status:'failed' as const,error:String(error),updatedAt:now()}):trace);
   await db.agentRuns.update(run.id,{plan,toolTrace,status:'failed',updatedAt:now()});await load();await saveRecords();onNotice(resultAlreadySaved?'A ferramenta foi executada. A resposta do modelo falhou; use Retomar agente para continuar.':'Falha na ferramenta: '+String(error));
  }finally{if(activeAgentController.current===controller)activeAgentController.current=null;setAgentCancellable(false);setRunBusy(false);}
 };
 const submitVideo=async()=>{
  const finalVideoPrompt=videoPrompt.trim()||activeRunRecord?.videoPrompt?.trim()||'';
  if(!activeRunRecord||!finalVideoPrompt){onNotice('Crie um plano com prompt de vídeo antes de enviar.');return;}
  const allowedProviders=(videoStrategy==='automatic'?(['kling','runway'] as const).filter(id=>isProviderEnabled(id)):[videoProvider].filter(id=>isProviderEnabled(id)));
  if(!allowedProviders.length){onNotice('Ative ao menos um provedor de vídeo em Provedores de IA.');return;}
  setVideoBusy(true);
  let pendingVideoId='';
  try{
   const videoId=makeId();pendingVideoId=videoId;const modelMap={kling:'kling-4.0',runway:'Gen-4.5'};
   const video={id:videoId,projectId:project.id,sceneId:scenes[0]?.id,title:'Vídeo gerado pela equipe · '+activeRunRecord.title,provider:videoStrategy==='automatic'?'Roteamento automático':videoProvider,status:'queued' as const,createdAt:now()};
   await db.videos.add(video);
   const input:any={projectId:project.id,videoId,sceneId:scenes[0]?.id,strategy:videoStrategy,allowedProviders,models:modelMap,prompt:finalVideoPrompt.slice(0,2500),mode:'text-to-video',durationSeconds:5,variantsCount:1,resolution:'720p',quality:'standard'};
   if(videoStrategy==='manual'){input.providerId=videoProvider;input.model=modelMap[videoProvider];}
   const planResponse=await fetch('/api/video-orchestrator/plan',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const planData=await planResponse.json();if(!planResponse.ok)throw new Error(planData.error||'O provedor não está configurado ou não é compatível.');
   const response=await fetch('/api/video-orchestrator/jobs',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const data=await response.json();if(!response.ok)throw new Error(data.error||'Falha ao enviar job de vídeo.');
   const chosen=planData.plan?.selected;const effectiveProvider=chosen?.providerId||videoProvider;const effectiveModel=chosen?.model||'modelo selecionado';await db.videos.update(videoId,{provider:effectiveProvider,status:'generating',structuredPrompt:finalVideoPrompt});
   await event('agent.video.submitted','Geração de vídeo enviada pela equipe',effectiveProvider+' / '+effectiveModel,videoId,'video');await saveRecords();onNotice('Job enviado ao orquestrador de vídeo. Acompanhe em Vídeos gerados.');
  }catch(e){if(pendingVideoId)await db.videos.update(pendingVideoId,{status:'failed'}).catch(()=>{});onNotice('Não foi possível enviar o vídeo: '+String(e));}finally{setVideoBusy(false);}
 };

 return <section className="ai-workbench">
  <header className="aiw-header"><div><div className="eyebrow"><Bot size={15}/> AI WORKBENCH</div><h2>Equipe de IA do projeto</h2><p>Personas, equipes, comparação de modelos e agentes com execução aprovada.</p></div><span className="aiw-project">{project.title}</span></header>
  <nav className="aiw-tabs">{([['personas','Personas'],['crew','Crew Mode'],['split','Split Chat'],['agents','Agent Studio'],['routing','Roteamento']] as const).map(([id,label])=><button key={id} className={tab===id?'active':''} onClick={()=>setTab(id)}>{label}</button>)}</nav>
  {tab==='personas'&&<div className="aiw-grid"><div className="aiw-panel"><h3>{editingPersona?'Editar persona':'Nova persona'}</h3><label>Nome<input value={personaDraft.name} onChange={e=>setPersonaDraft({...personaDraft,name:e.target.value})} placeholder="Ex.: Supervisor de continuidade"/></label><label>Função<input value={personaDraft.role} onChange={e=>setPersonaDraft({...personaDraft,role:e.target.value})} placeholder="Ex.: continuidade"/></label><label>Descrição<input value={personaDraft.description} onChange={e=>setPersonaDraft({...personaDraft,description:e.target.value})}/></label><label>Provedor preferencial<select value={personaDraft.providerId} onChange={e=>setPersonaDraft({...personaDraft,providerId:e.target.value})}><option value="">Roteamento automático</option>{available.map(p=><option key={p} value={p}>{providerNames[p]}</option>)}</select></label><label>Modelo preferencial<input value={personaDraft.model} onChange={e=>setPersonaDraft({...personaDraft,model:e.target.value})} placeholder="Usa o modelo padrão do provedor"/></label><div className="aiw-permissions"><strong>Permissões de ferramentas do estúdio ({personaDraft.toolPermissions.length}/{agentStudioTools.length})</strong><p>Selecione o que esta persona pode consultar ou executar. Operações de alteração exigem aprovação humana separada.</p><div className="aiw-actions" style={{marginBottom:8}}><button type="button" className="secondary-button" onClick={()=>setPersonaDraft(d=>({...d,toolPermissions:agentStudioTools.filter(t=>!t.approval).map(t=>t.id as AgentToolId)}))}>Somente leitura</button><button type="button" className="secondary-button" onClick={()=>setPersonaDraft(d=>({...d,toolPermissions:agentStudioTools.map(t=>t.id as AgentToolId)}))}>Todas</button><button type="button" className="secondary-button" onClick={()=>setPersonaDraft(d=>({...d,toolPermissions:[]}))}>Limpar</button></div>{agentStudioTools.map(tool=><label key={tool.id}><input type="checkbox" checked={personaDraft.toolPermissions.includes(tool.id)} onChange={e=>setPersonaDraft(d=>({...d,toolPermissions:e.target.checked?[...d.toolPermissions,tool.id]:d.toolPermissions.filter(id=>id!==tool.id)}))}/><span><b>{tool.name}</b> <small>({tool.id})</small><small>{tool.description}{tool.approval?' · aprovação obrigatória':' · leitura'}</small></span></label>)}</div><label>Instruções de sistema<textarea rows={7} value={personaDraft.systemPrompt} onChange={e=>setPersonaDraft({...personaDraft,systemPrompt:e.target.value})} placeholder="Defina a especialidade e as regras desta persona."/></label><PromptQualityPanel text={personaDraft.systemPrompt} json="" characters={characters} projectContext={JSON.stringify({projectTitle:project.title,description:project.description,genre:project.genre,personaName:personaDraft.name,personaRole:personaDraft.role})} onApplyText={value=>setPersonaDraft({...personaDraft,systemPrompt:value})} onApplyJson={()=>{}}/><div className="aiw-actions"><button className="primary-button" onClick={()=>void savePersona()}><Save size={14}/> Salvar persona</button>{editingPersona&&<button className="secondary-button" onClick={()=>{setEditingPersona('');setPersonaDraft({name:'',role:'especialista',description:'',systemPrompt:'',providerId:'',model:'',toolPermissions:['project.inspect','project.search']});}}>Cancelar</button>}</div></div><div className="aiw-panel"><h3>Personas do projeto ({personas.length})</h3>{personas.map(p=><article className="aiw-persona" key={p.id}><div><strong>{p.name}</strong><small>{p.role} · {p.description}</small><p>{p.systemPrompt.slice(0,180)}{p.systemPrompt.length>180?'…':''}</p><small>{p.providerId?providerNames[p.providerId]+'/'+(p.model||modelFor(p.providerId)):'Roteamento automático'} · {(p.toolPermissions||['project.inspect','project.search']).length} ferramentas</small></div><div className="aiw-actions"><button className="secondary-button" onClick={()=>editPersona(p)}>Editar</button><button className="icon-button" title="Excluir persona" onClick={()=>void deletePersona(p.id)}><Trash2 size={14}/></button></div></article>)}</div></div>}
  {tab==='crew'&&<div className="aiw-grid"><div className="aiw-panel"><h3>Montar equipe</h3><label>Nome da equipe<input value={crewName} onChange={e=>setCrewName(e.target.value)}/></label><div className="aiw-checklist">{personas.map(p=><label key={p.id}><input type="checkbox" checked={crewSelection.includes(p.id)} onChange={e=>setCrewSelection(e.target.checked?[...crewSelection,p.id]:crewSelection.filter(x=>x!==p.id))}/><span><b>{p.name}</b><small>{p.description}</small></span></label>)}</div><label>Coordenador<select value={coordinator} onChange={e=>setCoordinator(e.target.value)}><option value="">Primeira persona da equipe</option>{crewSelection.map(id=>personas.find(p=>p.id===id)).filter(Boolean).map(p=><option key={p!.id} value={p!.id}>{p!.name}</option>)}</select></label><button className="primary-button" onClick={()=>void saveCrew()}><Users size={14}/> Salvar equipe</button><div className="aiw-divider"/><h3>Rodada Crew Mode</h3><p>As personas selecionadas discutem a mesma solicitação em sequência; cada agente recebe as contribuições anteriores.</p><label>Tema da rodada<textarea rows={3} value={crewPrompt} onChange={e=>setCrewPrompt(e.target.value)} placeholder="Ex.: avaliem a cena 3 e proponham uma direção visual coerente."/></label><PromptQualityPanel text={crewPrompt} json="" characters={characters} projectContext={JSON.stringify({projectTitle:project.title,description:project.description,genre:project.genre,scenes:scenes.slice(0,20).map(s=>({title:s.title,synopsis:s.synopsis}))})} onApplyText={setCrewPrompt} onApplyJson={()=>{}}/><button className="primary-button" disabled={crewBusy||!crewPrompt.trim()||!(selectedCrew||crewSelection.length)} onClick={()=>void runCrewRound()}>{crewBusy?<LoaderCircle className="spin" size={14}/>:<Play size={14}/>} Executar rodada Crew</button></div><div className="aiw-panel"><h3>Equipes salvas</h3>{crews.length?crews.map(c=><article className="aiw-persona" key={c.id}><div><strong>{c.name}</strong><small>{c.personaIds.map(id=>personas.find(p=>p.id===id)?.name).filter(Boolean).join(' · ')}</small></div><div className="aiw-actions"><button className={selectedCrew===c.id?'primary-button':'secondary-button'} onClick={()=>setSelectedCrew(c.id)}>{selectedCrew===c.id?'Selecionada':'Selecionar'}</button><button className="icon-button" onClick={async()=>{await db.crews.delete(c.id);await load();await saveRecords();}}><Trash2 size={14}/></button></div></article>):<p>Nenhuma equipe criada ainda.</p>}</div></div>}
  {tab==='split'&&<div className="aiw-panel"><div className="aiw-panel-title"><GitCompareArrows/><div><h3>Comparação simultânea de modelos</h3><p>O mesmo prompt é enviado em paralelo. Cada resposta é independente e fica registrada no projeto.</p></div></div><label>Prompt<textarea rows={4} value={splitPrompt} onChange={e=>setSplitPrompt(e.target.value)} placeholder="Compare abordagens para uma cena, roteiro, prompt ou análise..."/></label><PromptQualityPanel text={splitPrompt} json="" characters={characters} projectContext={JSON.stringify({projectTitle:project.title,description:project.description,genre:project.genre})} onApplyText={setSplitPrompt} onApplyJson={()=>{}}/><div className="aiw-checklist aiw-inline">{providers.map(p=><label key={p}><input type="checkbox" checked={splitSelection.includes(p)} disabled={!available.includes(p)} onChange={e=>setSplitSelection(e.target.checked?[...splitSelection,p]:splitSelection.filter(x=>x!==p))}/><span><b>{providerNames[p]}</b><small>{available.includes(p)?modelFor(p):'Provedor desativado'}</small></span></label>)}</div>{splitSelection.map(p=><label key={p}>Modelo para {providerNames[p]}<input value={splitModels[p]} onChange={e=>setSplitModels({...splitModels,[p]:e.target.value})} placeholder={modelFor(p)}/></label>)}<button className="primary-button" disabled={splitBusy||!splitPrompt.trim()||!splitSelection.length} onClick={()=>void runSplit()}>{splitBusy?<LoaderCircle className="spin" size={14}/>:<Play size={14}/>} Comparar modelos em paralelo</button>{comparisons.slice(0,6).map(c=><article className="aiw-comparison" key={c.id}><h4>{c.prompt}</h4><div className="aiw-results">{c.results.map(r=><div className="aiw-result" key={r.providerId}><strong>{providerNames[r.providerId as ProviderId]||r.providerId} · {r.model}</strong><small>{r.durationMs} ms</small>{r.error?<p className="error-text">{r.error}</p>:<p>{r.content}</p>}</div>)}</div></article>)}</div>}
  {tab==='agents'&&<div className="aiw-panel"><div className="aiw-panel-title"><ListChecks/><div><h3>Agent Studio</h3><p>O coordenador planeja, você aprova, e as personas executam as etapas em sequência.</p></div></div><label>Equipe<select value={selectedCrew} onChange={e=>setSelectedCrew(e.target.value)}><option value="">Personas habilitadas do projeto</option>{crews.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label>Solicitação<textarea rows={4} value={task} onChange={e=>setTask(e.target.value)} placeholder="Ex.: analise o roteiro, encontre problemas de continuidade, proponha storyboard e prepare um prompt de geração de vídeo."/></label><PromptQualityPanel text={task} json="" characters={characters} projectContext={JSON.stringify({projectTitle:project.title,description:project.description,genre:project.genre,scenes:scenes.slice(0,20).map(s=>({title:s.title,synopsis:s.synopsis}))})} onApplyText={setTask} onApplyJson={()=>{}}/>{agentCancellable&&<button className="secondary-button" onClick={()=>{activeAgentController.current?.abort();onNotice('Cancelamento solicitado. Uma ferramenta já iniciada pode terminar; novas chamadas do modelo serão interrompidas.');}}>Cancelar ciclo do agente</button>}<button className="primary-button" disabled={runBusy||!task.trim()} onClick={()=>void createAgentPlan()}>{runBusy?<LoaderCircle className="spin" size={14}/>:<ListChecks size={14}/>} Criar plano para aprovação</button>{liveToolTraces.length>0&&<div className="aiw-live-trace" role="status" aria-live="polite"><strong>Execução de ferramentas em tempo real ({liveToolTraces.length})</strong><ol>{liveToolTraces.map(trace=><li key={trace.id}><b>{trace.toolId}</b> · <span>{trace.status}</span> · <small>{trace.providerId}/{trace.model}</small>{trace.summary&&<p>{trace.summary}</p>}{trace.error&&<p className="error-text">{trace.error}</p>}{trace.resultPreview&&<details><summary>Resultado</summary><pre>{trace.resultPreview}</pre></details>}</li>)}</ol></div>}{runs.slice(0,8).map(r=><article className="aiw-run" key={r.id}><div className="aiw-run-head"><div><strong>{r.title}</strong><small>{new Date(r.createdAt).toLocaleString('pt-BR')} · {r.status}</small></div>{r.status==='failed'&&r.continuation&&r.continuation.pendingCalls.length>0&&r.continuation.pendingCalls.every(call=>Boolean(r.continuation?.toolResults[call.id]))&&<button className="secondary-button" disabled={runBusy} onClick={()=>void retryNativeContinuation(r)}><Play size={14}/> Retomar agente</button>}{(r.status==='draft'||r.status==='running')&&r.plan.some(t=>t.status==='approved')&&<button className="primary-button" disabled={runBusy||r.plan.some(t=>t.status==='pending'||t.status==='running')||!r.plan.some(t=>t.status==='approved')} onClick={()=>void approveAndExecute(r)}><CheckCircle2 size={14}/> Executar tarefas aprovadas</button>}</div><p>{r.request}</p>{Boolean(r.toolTrace?.length)&&<details><summary>Histórico de ferramentas ({r.toolTrace?.length||0})</summary><ol>{r.toolTrace?.map(trace=><li key={trace.id}><b>{trace.toolId}</b> · {trace.status} · {trace.providerId}/{trace.model}<p>{trace.summary||trace.error||'Chamada registrada.'}</p>{trace.resultPreview&&<pre>{trace.resultPreview}</pre>}</li>)}</ol></details>}{Boolean(r.toolExecutions?.length)&&<details><summary>Registro idempotente de operações ({r.toolExecutions?.length||0})</summary><ul>{r.toolExecutions?.map(entry=><li key={entry.callId}><b>{entry.toolId}</b> · {entry.status} · {entry.callId}{entry.error?<p className="error-text">{entry.error} Verifique o destino antes de qualquer nova operação.</p>:null}</li>)}</ul></details>}<ol>{r.plan.map(t=>{const taskToolDef=t.toolId?agentStudioTools.find(item=>item.id===t.toolId):undefined;return <li key={t.id} style={{padding:'10px 0',borderBottom:'1px solid var(--border,#444)'}}><b>{personas.find(p=>p.id===t.personaId)?.name||'Persona removida'}</b> <small>({t.status}{t.providerId?' · '+t.providerId+'/'+t.model:''})</small><label style={{display:'grid',gap:6,marginTop:8}}>Objetivo da tarefa<textarea rows={3} value={taskObjectiveDrafts[t.id]??t.objective} disabled={runBusy||t.status==='running'||t.status==='completed'||t.status==='awaiting_approval'} onChange={e=>setTaskObjectiveDrafts(d=>({...d,[t.id]:e.target.value}))}/></label>{t.status==='pending'&&<><PromptQualityPanel text={taskObjectiveDrafts[t.id]??t.objective} json="" characters={characters} projectContext={JSON.stringify({projectTitle:project.title,request:r.request,persona:personas.find(p=>p.id===t.personaId)?.name,taskTool:t.toolId||null})} onApplyText={value=>setTaskObjectiveDrafts(d=>({...d,[t.id]:value}))} onApplyJson={()=>{}}/><div className="aiw-actions"><button className="primary-button" disabled={runBusy||!(taskObjectiveDrafts[t.id]??t.objective).trim()} onClick={()=>void decideAgentTask(r,t,'approved')}><CheckCircle2 size={14}/> Aprovar tarefa</button><button className="secondary-button" disabled={runBusy} onClick={()=>void decideAgentTask(r,t,'rejected')}><X size={14}/> Rejeitar tarefa</button></div></>}{t.status==='approved'&&<button className="secondary-button" disabled={runBusy} onClick={()=>void decideAgentTask(r,t,'rejected')}>Revogar aprovação</button>}{t.toolId&&<div style={{marginTop:6}}><small>Ferramenta: <b>{t.toolId}</b>{taskToolDef?.approval?' · requer aprovação explícita':' · somente leitura'}</small>{t.toolInput&&Object.keys(t.toolInput).length>0&&<details><summary style={{fontSize:12,cursor:'pointer'}}>Parâmetros da chamada</summary><pre style={{fontSize:11,whiteSpace:'pre-wrap'}}>{JSON.stringify(t.toolInput,null,2)}</pre></details>}</div>}{t.status==='awaiting_approval'&&<div className="aiw-actions" style={{marginTop:6}}><button className="primary-button" disabled={runBusy} onClick={()=>void approveToolTask(r,t)}><CheckCircle2 size={14}/> Aprovar e executar ferramenta</button><button className="secondary-button" disabled={runBusy} onClick={()=>void decideAgentTask(r,t,'rejected')}><X size={14}/> Rejeitar ferramenta</button></div>}{t.error&&<p className="error-text">{t.error}</p>}{t.output&&<details><summary>Ver resultado</summary><pre>{t.output}</pre></details>}</li>;})}</ol>{r.outputs.length>0&&<div className="aiw-outputs">{r.outputs.map((o,i)=><details key={i}><summary>{o.personaName} · {o.providerId}/{o.model}</summary><pre>{o.content}</pre></details>)}</div>}</article>)}</div>}
  {tab==='routing'&&<div className="aiw-panel"><div className="aiw-panel-title"><Route/><div><h3>Roteamento de modelos</h3><p>Defina roteamento automático ou preferência manual. O sistema tenta alternativas habilitadas em caso de falha e registra o provedor efetivo.</p></div></div><label>Estratégia<select value={routingMode} onChange={e=>setRoutingMode(e.target.value as 'automatic'|'manual')}><option value="automatic">Automático: melhor rota observada entre provedores habilitados, com fallback</option><option value="manual">Manual: provedor preferencial, com fallback opcional</option></select></label><label>Provedor preferencial<select value={preferredProvider} onChange={e=>setPreferredProvider(e.target.value as ProviderId)}>{available.map(p=><option value={p}>{providerNames[p]}</option>)}</select></label><label><input type="checkbox" checked={fallbackEnabled} onChange={e=>setFallbackEnabled(e.target.checked)}/> Permitir fallback para outros provedores habilitados</label><div className="aiw-route-list">{providers.map(p=>{const health=routeHealth()[p];return <div key={p}><span>{providerNames[p]}</span><b>{isProviderEnabled(p)?'Habilitado':'Desabilitado'}</b><small>{modelFor(p)} · {health?'latência média '+health.latency+' ms · falhas recentes '+health.failures:'sem histórico de execução'}</small></div>;})}</div></div>}
  {activeRunRecord?.status==='completed'&&<div className="aiw-panel aiw-video-panel"><div className="aiw-panel-title"><Video/><div><h3>Geração de vídeo a partir do trabalho da equipe</h3><p>Envie o prompt preparado pela equipe ao orquestrador existente. A geração só é iniciada após este comando.</p></div></div><label>Prompt final<textarea rows={4} value={activeRunRecord.videoPrompt||videoPrompt} onChange={e=>{setVideoPrompt(e.target.value);void db.agentRuns.update(activeRunRecord.id,{videoPrompt:e.target.value,updatedAt:now()}).then(()=>void saveRecords());}}/></label><PromptQualityPanel text={activeRunRecord.videoPrompt||videoPrompt} json="" characters={characters} projectContext={JSON.stringify({projectTitle:project.title,description:project.description,genre:project.genre,scenes:scenes.slice(0,20).map(s=>({title:s.title,synopsis:s.synopsis}))})} onApplyText={value=>{setVideoPrompt(value);void db.agentRuns.update(activeRunRecord.id,{videoPrompt:value,updatedAt:now()}).then(()=>void saveRecords());}} onApplyJson={()=>{}}/><label>Estratégia de geração<select value={videoStrategy} onChange={e=>setVideoStrategy(e.target.value as 'manual'|'automatic')}><option value="manual">Manual</option><option value="automatic">Automática: menor custo configurado com fallback</option></select></label>{videoStrategy==='manual'&&<label>Provedor de vídeo<select value={videoProvider} onChange={e=>setVideoProvider(e.target.value as 'kling'|'runway')}><option value="kling">Kling 4.0</option><option value="runway">Runway Gen-4.5</option></select></label>}<button className="primary-button" disabled={videoBusy||!(videoPrompt.trim()||activeRunRecord.videoPrompt?.trim())} onClick={()=>void submitVideo()}>{videoBusy?<LoaderCircle className="spin" size={14}/>:<Video size={14}/>} Enviar para geração real de vídeo</button></div>}
 </section>;
}

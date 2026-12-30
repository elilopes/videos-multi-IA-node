import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildProviderToolDefinitions, parseProviderToolResponse, createProviderToolResult, validateProviderToolCalls, getAgentToolSchemas } from '../src/lib/agent-function-calling.mjs';

const record=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const clone=value=>JSON.parse(JSON.stringify(value));
const safeError=error=>String(error?.message||error||'Unknown error').slice(0,2000);

function hasToolResultInMessages(messages,callId){
 for(const message of messages||[]){
  if(!message||typeof message!=='object')continue;
  if(message.role==='tool'&&message.tool_call_id===callId)return true;
  if(Array.isArray(message.content)){
   if(message.content.some(block=>block&&block.type==='tool_result'&&block.tool_use_id===callId))return true;
  }
  if(Array.isArray(message.parts)){
   if(message.parts.some(part=>part?.functionResponse?.id===callId))return true;
  }
 }
 return false;
}

export function createAgentExecutionService({filePath,adapter,tools,authorize,inspectCall=null,now=()=>new Date().toISOString(),maxRounds=12,maxCalls=40,maxParallel=4,maxRuntimeMs=10*60*1000}={}){
 if(!filePath||!adapter?.request||!Array.isArray(tools)||typeof authorize!=='function')throw new TypeError('Agent execution service requires persistence, adapter, tools and authorization.');
 const registry=new Map(tools.map(tool=>[tool.id,tool]));
 const protocol=providerId=>providerId==='local'?'openai-compatible':providerId;
 const definitionsFor=execution=>tools.filter(tool=>execution.allowedToolIds.includes(tool.id)).map(tool=>({id:tool.id,name:tool.name,description:tool.description,parameters:tool.parameters||getAgentToolSchemas()[tool.id]}));
 if(registry.size!==tools.length||tools.some(tool=>!tool?.id||typeof tool.execute!=='function'))throw new TypeError('Agent tool registry contains invalid or duplicate entries.');
 let state={version:1,executions:{},approvals:{}},writeChain=Promise.resolve();
 const controllers=new Map();
 const listeners=new Set();
 function subscribe(listener){
  if(typeof listener!=='function')return ()=>{};
  listeners.add(listener);
  return ()=>listeners.delete(listener);
 }
 function emit(event){
  for(const listener of [...listeners]){
   try{listener(event);}catch{/* subscriber errors must not break execution */}
  }
 }
 async function persist(){
  const snapshot=JSON.stringify(state);
  writeChain=writeChain.then(async()=>{await mkdir(path.dirname(filePath),{recursive:true});const temp=filePath+'.'+process.pid+'.tmp';await writeFile(temp,snapshot,{mode:0o600});await rename(temp,filePath);});
  return writeChain;
 }
 function hasPendingApprovals(execution){
  return (execution.pendingCalls||[]).some(item=>item.approvalId&&state.approvals[item.approvalId]?.status==='pending');
 }
 function appendToolResult(execution,item,result,error=null){
  if(hasToolResultInMessages(execution.messages,item.callId))return;
  execution.messages.push(createProviderToolResult(protocol(execution.providerId),{id:item.callId,name:item.name||item.toolId},JSON.stringify(error?{error:safeError(error)}:result||{}),{isError:Boolean(error)}));
 }
 function ensureToolResultsInMessages(execution){
  if(!Array.isArray(execution.messages))execution.messages=[];
  for(const call of execution.calls||[]){
   if(!['completed','failed','not_executed'].includes(call.status))continue;
   if(hasToolResultInMessages(execution.messages,call.callId))continue;
   const tool=registry.get(call.toolId);
   const toolName=call.name||tool?.name||call.toolId||'tool';
   const isError=call.status!=='completed';
   const payload=isError
    ?JSON.stringify({error:call.error||'Tool execution did not complete.',...(call.reconciliation?{reconciliationNote:call.reconciliation.note}:{})})
    :JSON.stringify(call.result||{});
   execution.messages.push(createProviderToolResult(protocol(execution.providerId),{id:call.callId,name:toolName},payload,{isError}));
  }
 }
 async function tryAutoReconcileExecution(execution,crashedWhileExecuting=new Set()){
  if(execution.status!=='interrupted')return 0;
  let count=0;
  for(const call of execution.calls||[]){
   if(call.status!=='uncertain')continue;
   const tool=registry.get(call.toolId);
   let inspection=null;
   const inspector=typeof inspectCall==='function'?inspectCall:tool?.inspectCall;
   if(typeof inspector==='function'){
    try{inspection=await Promise.resolve(inspector({execution:publicExecution(execution),call:clone(call),idempotencyKey:call.idempotencyKey}));}catch(error){inspection={status:'inspection_error',message:safeError(error)};}
   }
   const crashedReadOnly=!inspection&&crashedWhileExecuting.has(execution.id+':'+call.callId)&&tool&&!tool.approvalRequired&&tool.mutating!==true&&tool.sideEffecting!==true&&tool.operationClass!=='mutating';
   if(inspection&&['completed','accepted'].includes(inspection.status)&&record(inspection.result)&&JSON.stringify(inspection.result).length<=256*1024){
    const note='Reconciliado automaticamente com estado autoritativo ('+inspection.status+').';
    call.reconciliation={decision:'confirm_completed',note,decidedBy:'system-auto-recovery',decidedAt:now(),inspectionSource:typeof inspectCall==='function'?'service-inspector':(tool?.inspectCall?'tool-inspector':'manual')};
    call.status='completed';
    call.result=clone(inspection.result);
    call.error=null;
    call.updatedAt=now();
    count++;
   }else if(inspection&&['failed','cancelled'].includes(inspection.status)&&(inspection.job||inspection.authoritative===true)){
    const note='Estado autoritativo observado no orquestrador: '+inspection.status+'.';
    call.reconciliation={decision:'confirm_failed',note,decidedBy:'system-auto-recovery',decidedAt:now()};
    call.status='failed';
    call.error=safeError(inspection.message||'Execução autoritativa terminou sem sucesso.');
    call.updatedAt=now();
    count++;
   }else if(((inspection&&inspection.status==='safe_retry'&&inspection.retryable===true)||crashedReadOnly)&&(!tool||(!tool.approvalRequired&&tool.mutating!==true&&tool.sideEffecting!==true&&tool.operationClass!=='mutating'))){
    const note='Operação somente leitura interrompida antes de concluir; liberada para repetição segura.';
    call.reconciliation={decision:'confirm_not_executed',note,decidedBy:'system-auto-recovery',decidedAt:now()};
    call.status='not_executed';
    call.error='Execução interrompida durante consulta somente leitura; pode ser repetida com segurança.';
    call.updatedAt=now();
    count++;
   }
  }
  ensureToolResultsInMessages(execution);
  return count;
 }
 function publicExecution(execution){
  const copy=clone(execution);
  delete copy.messages;delete copy.systemPrompt;
  return copy;
 }
 function get(id){const item=state.executions[id];return item?publicExecution(item):null;}
 function list({projectId}={}){return Object.values(state.executions).filter(item=>!projectId||item.projectId===projectId).sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||''))).map(publicExecution);}
 async function save(event){
  await persist();
  emit(event||{type:'execution.updated',at:now()});
 }
 async function executeCall(execution,call,signal){
  const tool=registry.get(call.toolId);
  if(!tool)throw fail('Tool is not registered: '+call.toolId,404);
  await authorize({actorId:execution.actorId,agentId:execution.agentId,projectId:execution.projectId,toolId:call.toolId,permission:tool.permission,operation:tool.operation||call.toolId,approvalGranted:call.approvalGranted===true,phase:'execute'});
  const fingerprint=JSON.stringify({toolId:call.toolId,args:call.args});
  const existing=execution.calls.find(item=>item.callId===call.callId);
  if(existing){
   if(existing.fingerprint!==fingerprint)throw fail('Provider call ID was reused with a different tool or argument payload.',409);
   if(existing.status==='completed')return existing.result;
   if(existing.status==='executing'||existing.status==='uncertain')throw fail('Duplicate or uncertain tool call blocked; reconciliation is required.',409);
   if(existing.status==='rejected')throw fail('Tool call was rejected.',403);
  }
  const mutating=tool.mutating===true||tool.sideEffecting===true||tool.operationClass==='mutating';
  const idempotencyKey=execution.id+':'+call.callId;
  const entry=existing||{callId:call.callId,toolId:call.toolId,name:tool.name,args:clone(call.args),fingerprint,operationClass:mutating?'mutating':'read-only',idempotencyKey,createdAt:now()};
  entry.operationClass=mutating?'mutating':'read-only';entry.idempotencyKey=idempotencyKey;
  entry.idempotency={key:idempotencyKey,scope:'agent-execution-tool-call',guarantee:tool.idempotencySupport||'unverified',dispatchCount:Number(entry.dispatchCount||0)+1};
  entry.dispatchCount=entry.idempotency.dispatchCount;
  if(!existing)execution.calls.push(entry);
  entry.status='executing';entry.dispatchStartedAt=now();entry.updatedAt=now();await save();
  try{
   const result=await tool.execute({input:call.args,projectId:execution.projectId,actorId:execution.actorId,agentId:execution.agentId,signal,providerId:execution.providerId,model:execution.model,idempotencyKey});
   if(signal.aborted)throw fail('Execution cancelled after tool returned; outcome requires reconciliation.',499);
   if(!record(result))throw fail('Tool must return a JSON object.',502);
   if(JSON.stringify(result).length>256*1024)throw fail('Tool result exceeds 256 KiB; the external operation may have completed and requires reconciliation.',502);
   entry.status='completed';entry.result=result;entry.updatedAt=now();await save();return result;
  }catch(error){
   entry.status=(mutating||tool.approvalRequired)&&error?.definitive!==true?'uncertain':'failed';entry.error=safeError(error);entry.updatedAt=now();await save();throw error;
  }
 }
 async function runLoop(execution,signal){
  const started=Date.now();
  for(let round=execution.rounds;round<maxRounds;round++){
   if(signal.aborted){execution.status='cancelled';execution.resumable=false;execution.updatedAt=now();await save();return get(execution.id);}
   if(Date.now()-started>maxRuntimeMs){execution.status='failed';execution.error='Agent execution time limit exceeded.';execution.updatedAt=now();await save();return get(execution.id);}
   if(JSON.stringify(execution.messages).length>1024*1024){execution.status='failed';execution.error='Agent conversation context exceeded 1 MiB.';execution.updatedAt=now();await save();return get(execution.id);}
   execution.rounds=round+1;execution.checkpointRound=execution.rounds;execution.stateSnapshot={rounds:execution.rounds,totalCalls:execution.totalCalls,callsCount:(execution.calls||[]).length,updatedAt:now()};execution.resumable=false;await save();
   if(signal.aborted){execution.status='cancelled';execution.resumable=false;execution.updatedAt=now();await save();return get(execution.id);}
   const definitions=definitionsFor(execution);
   let parsed;
   try {
    const response=await adapter.request({providerId:execution.providerId,model:execution.model,messages:execution.messages,tools:buildProviderToolDefinitions(protocol(execution.providerId),definitions),signal,maxTokens:execution.maxTokens,temperature:execution.temperature});
    parsed=parseProviderToolResponse(protocol(execution.providerId),response,definitions);
   } catch(error) {
    execution.status=signal.aborted?'cancelled':'failed';execution.resumable=false;execution.error=safeError(error);execution.updatedAt=now();await save();return get(execution.id);
   }
   execution.messages.push(parsed.assistantMessage);
   if(!parsed.calls.length){execution.status='completed';execution.resumable=false;execution.error=null;execution.finalAnswer=parsed.content;execution.updatedAt=now();await save();return get(execution.id);}
   const calls=validateProviderToolCalls(parsed.calls,definitions,{maxCalls:Math.min(8,maxCalls-execution.totalCalls)}).map((call,index)=>({...call,id:execution.providerId==='gemini'?call.id+'-'+execution.rounds+'-'+index:call.id,toolId:definitions.find(item=>item.name===call.name).id}));
   execution.totalCalls+=calls.length;
   const pending=[];
   for(const call of calls){
    const tool=registry.get(call.toolId);
    const approvalId=tool.approvalRequired?randomUUID():null;
    const item={callId:call.id,name:call.name,toolId:call.toolId,args:call.args,approvalGranted:false,approvalId};
    if(tool.approvalRequired){
      const approval={id:approvalId,executionId:execution.id,callId:call.id,toolId:call.toolId,args:call.args,status:'pending',createdAt:now(),updatedAt:now()};
      state.approvals[approvalId]=approval;pending.push(item);
    }else pending.push(item);
   }
   if(pending.some(item=>item.approvalId)){
    execution.pendingCalls=pending;execution.status='pending_approval';execution.resumable=false;execution.updatedAt=now();await save();return get(execution.id);
   }
   for(let i=0;i<pending.length;i+=maxParallel){
    const batch=pending.slice(i,i+maxParallel);
    const results=await Promise.all(batch.map(async call=>{
      try{return {call,result:await executeCall(execution,call,signal)};}
      catch(error){return {call,error};}
    }));
    for(const item of results){
     const callState=(execution.calls||[]).find(call=>call.callId===item.call.callId);
     if(callState?.status==='uncertain')continue;
     if(!hasToolResultInMessages(execution.messages,item.call.callId)){
      execution.messages.push(createProviderToolResult(protocol(execution.providerId),{id:item.call.callId,name:item.call.name},JSON.stringify(item.error?{error:safeError(item.error)}:item.result),{isError:Boolean(item.error)}));
     }
    }
   }
   if((execution.calls||[]).some(call=>call.status==='uncertain')){
    execution.status='interrupted';execution.resumable=false;execution.error='Uma ou mais operações precisam de reconciliação antes de continuar.';execution.updatedAt=now();await save();return get(execution.id);
   }
   await save();
  }
  execution.status='failed';execution.resumable=false;execution.error='Agent round limit exceeded.';execution.updatedAt=now();await save();return get(execution.id);
 }
 async function resume(id,actorId,options={}){
  const execution=state.executions[id];
  if(!execution)throw fail('Execution not found.',404);
  if(String(actorId)!==execution.actorId)throw fail('Execution actor mismatch.',403);
  if(execution.status==='cancelled'&&options?.allowCancelled!==true)throw fail('Cancelled executions cannot be resumed.',409);
  if(execution.status==='completed')throw fail('Execution is already completed.',409);
  if(['running','pending_approval'].includes(execution.status))throw fail('Execution cannot be resumed in status '+execution.status+'.',409);
  if((execution.calls||[]).some(item=>item.status==='uncertain'))throw fail('Uncertain operations must be reconciled before resuming.',409);
  if(execution.status==='cancelled'){
   execution.resumedFromCancelledAt=now();
   execution.pendingCalls=clone(execution.cancelledPendingCalls||[]);
   execution.cancelledPendingCalls=[];
   execution.resumableAfterCancel=false;
   for(const item of execution.pendingCalls){
    if(!item.approvalId)continue;
    const approval=state.approvals[item.approvalId];
    if(approval?.status==='cancelled'){approval.status='pending';approval.updatedAt=now();approval.resumedAfterCancelAt=now();}
   }
   if(hasPendingApprovals(execution)){
    execution.status='pending_approval';execution.resumable=false;execution.updatedAt=now();await save();return get(execution.id);
   }
  }
  if(hasPendingApprovals(execution))throw fail('Pending approvals must be decided before resuming.',409);
  // An explicitly authorized resume leaves the cancelled state before dispatching work.
  // Otherwise the post-dispatch cancellation guard would mistake this new run for the old one.
  execution.status='running';execution.resumable=false;execution.error=null;execution.updatedAt=now();
  ensureToolResultsInMessages(execution);
  const controller=new AbortController();controllers.set(execution.id,controller);
  try{
   const pending=[...(execution.pendingCalls||[])];
   execution.pendingCalls=[];
   for(let i=0;i<pending.length;i+=maxParallel){
    const batch=pending.slice(i,i+maxParallel).filter(item=>{
     const approval=item.approvalId?state.approvals[item.approvalId]:null;
     return !item.approvalId||approval?.status==='approved';
    });
    const results=await Promise.all(batch.map(async item=>{
     const existing=(execution.calls||[]).find(call=>call.callId===item.callId);
     if(existing&&['completed','failed','not_executed','rejected'].includes(existing.status)){
      return {item,result:existing.result,error:existing.status==='completed'?null:existing.error||'Tool call did not complete.'};
     }
     try{return {item,result:await executeCall(execution,{...item,approvalGranted:item.approvalId?true:item.approvalGranted},controller.signal)};}
     catch(error){return {item,error};}
    }));
    for(const result of results){
     const callState=(execution.calls||[]).find(call=>call.callId===result.item.callId);
     if(callState?.status!=='uncertain')appendToolResult(execution,result.item,result.result,result.error);
    }
   }
   if((execution.calls||[]).some(call=>call.status==='uncertain')){
    execution.status=controller.signal.aborted?'cancelled':'interrupted';execution.resumable=false;execution.error='Uma ou mais operações precisam de reconciliação antes de continuar.';execution.updatedAt=now();await save();return get(execution.id);
   }
   if(controller.signal.aborted||execution.status==='cancelled'){
    execution.status='cancelled';execution.resumable=false;execution.updatedAt=now();await save();return get(execution.id);
   }
   execution.status='running';execution.resumable=false;execution.error=null;execution.updatedAt=now();
   await save();
   return await runLoop(execution,controller.signal);
  }finally{controllers.delete(execution.id);}
 }
 async function recover({autoReconcile=true,autoResume=false}={}){
  try{const saved=JSON.parse(await readFile(filePath,'utf8'));if(saved?.version===1&&record(saved.executions)&&record(saved.approvals))state=saved;}
  catch(error){if(error.code!=='ENOENT')throw new Error('Agent execution recovery failed: '+safeError(error));}
  let autoReconciled=0;
  const resumableIds=[];
  const crashedWhileExecuting=new Set();
  for(const execution of Object.values(state.executions)){
   if(execution.status==='running'){execution.status='interrupted';execution.updatedAt=now();execution.error='Process restarted; resume requires an explicit recovery decision.';}
   for(const call of execution.calls||[])if(call.status==='executing'){call.status='uncertain';call.error='Process restarted while tool outcome was unknown.';call.updatedAt=now();crashedWhileExecuting.add(execution.id+':'+call.callId);}
   if(execution.status==='pending_approval'&&!hasPendingApprovals(execution))execution.status='interrupted';
   if(execution.status==='interrupted'){
    if(autoReconcile)autoReconciled+=await tryAutoReconcileExecution(execution,crashedWhileExecuting);
    const hasUncertain=(execution.calls||[]).some(item=>item.status==='uncertain');
    const hasPendingApproval=hasPendingApprovals(execution);
    execution.resumable=!hasUncertain&&!hasPendingApproval;
    if(execution.resumable){
     resumableIds.push(execution.id);
     if(autoReconciled>0)execution.error='Operações incertas reconciliadas automaticamente; execução pronta para retomada segura.';
    }
   }else{
    execution.resumable=false;
   }
  }
  await persist();
  if(autoResume==='await'){
   for(const id of resumableIds){await resume(id,state.executions[id].actorId).catch(()=>{});}
  }else if(autoResume===true){
   for(const id of resumableIds){void resume(id,state.executions[id].actorId).catch(()=>{});}
  }
  return {recovered:Object.keys(state.executions).length,autoReconciled,resumableIds};
 }
 async function start(input){
  if(!record(input)||!['openai','openai-compatible','gemini','claude','local'].includes(input.providerId)||typeof input.model!=='string'||!input.model||!Array.isArray(input.messages)||!input.messages.length)throw fail('Invalid agent execution request.');
  const projectId=String(input.projectId||'');if(!/^[A-Za-z0-9_-]{1,128}$/.test(projectId))throw fail('Invalid project ID.');
  const allowedToolIds=[...new Set(Array.isArray(input.allowedToolIds)?input.allowedToolIds:[])];
  if(!allowedToolIds.length||allowedToolIds.length>64||allowedToolIds.some(id=>!registry.has(id)))throw fail('Agent tool allowlist is invalid.',403);
  for(const toolId of allowedToolIds){const tool=registry.get(toolId);await authorize({actorId:input.actorId,agentId:input.agentId,projectId,toolId,permission:tool.permission,operation:tool.operation||toolId,approvalGranted:false,phase:'preflight'});}
  const id=randomUUID(),execution={id,actorId:String(input.actorId),agentId:String(input.agentId||'default'),projectId,providerId:input.providerId,model:input.model,allowedToolIds,messages:clone(input.messages),systemPrompt:String(input.systemPrompt||''),status:'running',resumable:false,calls:[],pendingCalls:[],rounds:0,totalCalls:0,maxTokens:Math.max(256,Math.min(8192,Number(input.maxTokens)||4096)),temperature:Math.max(0,Math.min(2,Number(input.temperature)||0.2)),createdAt:now(),updatedAt:now()};
  if(execution.systemPrompt)execution.messages.unshift({role:'system',content:execution.systemPrompt});
  if(JSON.stringify(execution.messages).length>512*1024)throw fail('Agent context exceeds 512 KiB.',413);
  state.executions[id]=execution;const controller=new AbortController();controllers.set(id,controller);await save();
  try{return await runLoop(execution,controller.signal);}finally{controllers.delete(id);}
 }
 async function decideApproval({approvalId,actorId,decision}={}){
  const approval=state.approvals[approvalId],execution=approval&&state.executions[approval.executionId];
  if(!approval||!execution)throw fail('Approval not found.',404);
  if(approval.status!=='pending'||!['pending_approval','interrupted'].includes(execution.status))throw fail('Approval is no longer pending.',409);
  if(!['approve','reject'].includes(decision))throw fail('Invalid approval decision.');
  if(String(actorId)!==execution.actorId)throw fail('Approval actor does not own this execution.',403);
  approval.status=decision==='approve'?'approved':'rejected';approval.decidedBy=String(actorId);approval.updatedAt=now();
  const call=execution.pendingCalls.find(item=>item.approvalId===approvalId);
  if(!call)throw fail('Pending tool call not found.',409);
  const controller=new AbortController();controllers.set(execution.id,controller);
  try{
   if(decision==='approve'){
    await authorize({actorId:execution.actorId,agentId:execution.agentId,projectId:execution.projectId,toolId:call.toolId,permission:registry.get(call.toolId).permission,operation:registry.get(call.toolId).operation||call.toolId,approvalGranted:true,phase:'execute'});
    call.approvalGranted=true;
    const result=await executeCall(execution,call,controller.signal);
    if(!hasToolResultInMessages(execution.messages,call.callId))execution.messages.push(createProviderToolResult(protocol(execution.providerId),{id:call.callId,name:call.name},JSON.stringify(result)));
   }else{
    const entry={callId:call.callId,toolId:call.toolId,status:'rejected',error:'Human approval rejected.',updatedAt:now()};execution.calls.push(entry);
    if(!hasToolResultInMessages(execution.messages,call.callId))execution.messages.push(createProviderToolResult(protocol(execution.providerId),{id:call.callId,name:call.name},'Human approval rejected.',{isError:true}));
   }
   execution.pendingCalls=execution.pendingCalls.filter(item=>item.approvalId!==approvalId);
   if(hasPendingApprovals(execution)){execution.status='pending_approval';await save();return get(execution.id);}
   const ready=execution.pendingCalls;execution.pendingCalls=[];
   for(let i=0;i<ready.length;i+=maxParallel){
    const batch=ready.slice(i,i+maxParallel);
    const results=await Promise.all(batch.map(async item=>{try{return {item,result:await executeCall(execution,item,controller.signal)};}catch(error){return {item,error};}}));
    for(const item of results){
     if(!hasToolResultInMessages(execution.messages,item.item.callId)){
      execution.messages.push(createProviderToolResult(protocol(execution.providerId),{id:item.item.callId,name:item.item.name},JSON.stringify(item.error?{error:safeError(item.error)}:item.result),{isError:Boolean(item.error)}));
     }
    }
   }
   execution.status='running';await save();return await runLoop(execution,controller.signal);
  }catch(error){
   const failedCall=(execution.calls||[]).find(item=>item.callId===call.callId);
   if(failedCall?.status==='uncertain'){
    execution.status=controller.signal.aborted||execution.status==='cancelled'?'cancelled':(hasPendingApprovals(execution)?'pending_approval':'interrupted');
    execution.resumable=false;execution.error='A execução da ferramenta foi interrompida e exige reconciliação antes de continuar.';
   }else{
    execution.status='failed';execution.error=safeError(error);
   }
   execution.updatedAt=now();await save();throw error;
  }
  finally{controllers.delete(execution.id);}
 }
 function listUncertain({projectId}={}) {
  return Object.values(state.executions).filter(execution=>!projectId||execution.projectId===projectId)
   .flatMap(execution=>(execution.calls||[]).filter(call=>call.status==='uncertain').map(call=>({
    executionId:execution.id,actorId:execution.actorId,agentId:execution.agentId,projectId:execution.projectId,
    executionStatus:execution.status,callId:call.callId,toolId:call.toolId,name:call.name||registry.get(call.toolId)?.name||call.toolId,
    args:clone(call.args||{}),error:call.error||null,createdAt:call.createdAt,updatedAt:call.updatedAt
   })));
 }
 async function reconcile({executionId,callId,actorId,decision,result,note}={}) {
  const execution=state.executions[executionId];if(!execution)throw fail('Execution not found.',404);
  if(String(actorId)!==execution.actorId)throw fail('Execution actor mismatch.',403);
  if(!['confirm_completed','confirm_not_executed','confirm_failed'].includes(decision))throw fail('Invalid reconciliation decision.');
  const call=(execution.calls||[]).find(item=>item.callId===callId);
  if(!call||call.status!=='uncertain')throw fail('Uncertain operation not found.',404);
  const explanation=String(note||'').trim();if(explanation.length<10||explanation.length>1000)throw fail('A reconciliation note of 10 to 1000 characters is required.');
  const tool=registry.get(call.toolId);if(!tool)throw fail('Tool is not registered.',404);
  if(decision==='confirm_completed'&&(!record(result)||JSON.stringify(result).length>256*1024))throw fail('A verified JSON result is required to confirm completion.');
  call.reconciliation={decision,note:explanation,decidedBy:String(actorId),decidedAt:now()};
  call.status=decision==='confirm_completed'?'completed':decision==='confirm_not_executed'?'not_executed':'failed';
  if(decision==='confirm_completed')call.result=clone(result);
  else call.error=decision==='confirm_not_executed'?'Administrator confirmed that the operation was not executed.':'Administrator confirmed that the operation failed.';
  call.updatedAt=now();
  const payload=decision==='confirm_completed'?result:{error:call.error,reconciliationNote:explanation};
  if(!hasToolResultInMessages(execution.messages,call.callId)){
   execution.messages.push(createProviderToolResult(protocol(execution.providerId),{id:call.callId,name:call.name||tool.name},JSON.stringify(payload),{isError:decision!=='confirm_completed'}));
  }
  ensureToolResultsInMessages(execution);
  call.reconciliation.inspectionSource=typeof inspectCall==='function'?'service-inspector':(tool.inspectCall?'tool-inspector':'manual');
  const stillUncertain=(execution.calls||[]).some(item=>item.status==='uncertain');
  const stillPendingApproval=hasPendingApprovals(execution);
  if(execution.status==='pending_approval'&&!stillPendingApproval)execution.status='interrupted';
  execution.resumable=execution.status==='interrupted'&&!stillUncertain&&!stillPendingApproval;
  await save();
  if(execution.resumable){
   execution.error=null;execution.updatedAt=now();await save();
   return await resume(execution.id,actorId);
  }
  return get(execution.id);
 }
 async function cancel(id,actorId){
  const execution=state.executions[id];if(!execution)throw fail('Execution not found.',404);
  if(String(actorId)!==execution.actorId)throw fail('Execution actor mismatch.',403);
  if(['completed','failed','cancelled'].includes(execution.status))return get(id);
  controllers.get(id)?.abort();
  execution.cancelledPendingCalls=clone(execution.pendingCalls||[]);
  execution.status='cancelled';execution.resumable=false;execution.resumableAfterCancel=!(execution.calls||[]).some(item=>item.status==='uncertain');execution.updatedAt=now();execution.pendingCalls=[];
  for(const approval of Object.values(state.approvals))if(approval.executionId===id&&approval.status==='pending'){approval.status='cancelled';approval.updatedAt=now();}
  await save();return get(id);
 }
 return {recover,start,resume,get,list,listUncertain,reconcile,cancel,decideApproval,subscribe,inspectUncertain:async({executionId,callId,actorId}={})=>{const execution=state.executions[executionId];if(!execution)throw fail('Execution not found.',404);if(String(actorId)!==execution.actorId)throw fail('Execution actor mismatch.',403);const call=(execution.calls||[]).find(item=>item.callId===callId);if(!call||call.status!=='uncertain')throw fail('Uncertain operation not found.',404);const tool=registry.get(call.toolId),inspector=typeof inspectCall==='function'?inspectCall:tool?.inspectCall;if(typeof inspector!=='function')return {status:'manual_review_required',executionId,callId,toolId:call.toolId,idempotencyKey:call.idempotencyKey};return await inspector({execution:publicExecution(execution),call:clone(call),idempotencyKey:call.idempotencyKey});},close:()=>Promise.allSettled([...controllers.keys()].map(id=>cancel(id,state.executions[id].actorId)))};
}

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildProviderToolDefinitions, parseProviderToolResponse, createProviderToolResult, validateProviderToolCalls, getAgentToolSchemas } from '../src/lib/agent-function-calling.mjs';

const record=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const clone=value=>JSON.parse(JSON.stringify(value));
const safeError=error=>String(error?.message||error||'Unknown error').slice(0,2000);

export function createAgentExecutionService({filePath,adapter,tools,authorize,now=()=>new Date().toISOString(),maxRounds=12,maxCalls=40,maxParallel=4,maxRuntimeMs=10*60*1000}={}){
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
 async function recover(){
  try{const saved=JSON.parse(await readFile(filePath,'utf8'));if(saved?.version===1&&record(saved.executions)&&record(saved.approvals))state=saved;}
  catch(error){if(error.code!=='ENOENT')throw new Error('Agent execution recovery failed: '+safeError(error));}
  for(const execution of Object.values(state.executions)){
   if(execution.status==='running'){execution.status='interrupted';execution.updatedAt=now();execution.error='Process restarted; resume requires an explicit recovery decision.';}
   for(const call of execution.calls||[])if(call.status==='executing'){call.status='uncertain';call.error='Process restarted while tool outcome was unknown.';call.updatedAt=now();}
  }
  await persist();
  return {recovered:Object.keys(state.executions).length};
 }
 function publicExecution(execution){
  const copy=clone(execution);
  delete copy.messages;delete copy.systemPrompt;
  return copy;
 }
 function get(id){const item=state.executions[id];return item?publicExecution(item):null;}
 function list({projectId}={}){return Object.values(state.executions).filter(item=>!projectId||item.projectId===projectId).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(publicExecution);}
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
  const entry=existing||{callId:call.callId,toolId:call.toolId,name:tool.name,args:clone(call.args),fingerprint,createdAt:now()};
  if(!existing)execution.calls.push(entry);
  entry.status='executing';entry.updatedAt=now();await save();
  try{
   const result=await tool.execute({input:call.args,projectId:execution.projectId,actorId:execution.actorId,agentId:execution.agentId,signal,providerId:execution.providerId,model:execution.model,idempotencyKey:execution.id+':'+call.callId});
   if(signal.aborted)throw fail('Execution cancelled after tool returned; outcome requires reconciliation.',499);
   if(!record(result))throw fail('Tool must return a JSON object.',502);
   if(JSON.stringify(result).length>256*1024)throw fail('Tool result exceeds 256 KiB; the external operation may have completed and requires reconciliation.',502);
   entry.status='completed';entry.result=result;entry.updatedAt=now();await save();return result;
  }catch(error){
   entry.status=tool.approvalRequired?'uncertain':'failed';entry.error=safeError(error);entry.updatedAt=now();await save();throw error;
  }
 }
 async function runLoop(execution,signal){
  const started=Date.now();
  for(let round=execution.rounds;round<maxRounds;round++){
   if(signal.aborted){execution.status='cancelled';execution.updatedAt=now();await save();return get(execution.id);}
   if(Date.now()-started>maxRuntimeMs){execution.status='failed';execution.error='Agent execution time limit exceeded.';execution.updatedAt=now();await save();return get(execution.id);}
   if(JSON.stringify(execution.messages).length>1024*1024){execution.status='failed';execution.error='Agent conversation context exceeded 1 MiB.';execution.updatedAt=now();await save();return get(execution.id);}
   execution.rounds=round+1;await save();
   if(signal.aborted){execution.status='cancelled';execution.updatedAt=now();await save();return get(execution.id);}
   const definitions=definitionsFor(execution);
   let parsed;
   try {
    const response=await adapter.request({providerId:execution.providerId,model:execution.model,messages:execution.messages,tools:buildProviderToolDefinitions(protocol(execution.providerId),definitions),signal,maxTokens:execution.maxTokens,temperature:execution.temperature});
    parsed=parseProviderToolResponse(protocol(execution.providerId),response,definitions);
   } catch(error) {
    execution.status=signal.aborted?'cancelled':'failed';execution.error=safeError(error);execution.updatedAt=now();await save();return get(execution.id);
   }
   execution.messages.push(parsed.assistantMessage);
   if(!parsed.calls.length){execution.status='completed';execution.finalAnswer=parsed.content;execution.updatedAt=now();await save();return get(execution.id);}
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
    execution.pendingCalls=pending;execution.status='pending_approval';execution.updatedAt=now();await save();return get(execution.id);
   }
   for(let i=0;i<pending.length;i+=maxParallel){
    const batch=pending.slice(i,i+maxParallel);
    const results=await Promise.all(batch.map(async call=>{
      try{return {call,result:await executeCall(execution,call,signal)};}
      catch(error){return {call,error};}
    }));
    for(const item of results)execution.messages.push(createProviderToolResult(protocol(execution.providerId),{id:item.call.callId,name:item.call.name},JSON.stringify(item.error?{error:safeError(item.error)}:item.result),{isError:Boolean(item.error)}));
   }
   await save();
  }
  execution.status='failed';execution.error='Agent round limit exceeded.';execution.updatedAt=now();await save();return get(execution.id);
 }
 async function start(input){
  if(!record(input)||!['openai','openai-compatible','gemini','claude','local'].includes(input.providerId)||typeof input.model!=='string'||!input.model||!Array.isArray(input.messages)||!input.messages.length)throw fail('Invalid agent execution request.');
  const projectId=String(input.projectId||'');if(!/^[A-Za-z0-9_-]{1,128}$/.test(projectId))throw fail('Invalid project ID.');
  const allowedToolIds=[...new Set(Array.isArray(input.allowedToolIds)?input.allowedToolIds:[])];
  if(!allowedToolIds.length||allowedToolIds.length>64||allowedToolIds.some(id=>!registry.has(id)))throw fail('Agent tool allowlist is invalid.',403);
  for(const toolId of allowedToolIds){const tool=registry.get(toolId);await authorize({actorId:input.actorId,agentId:input.agentId,projectId,toolId,permission:tool.permission,operation:tool.operation||toolId,approvalGranted:false,phase:'preflight'});}
  const id=randomUUID(),execution={id,actorId:String(input.actorId),agentId:String(input.agentId||'default'),projectId,providerId:input.providerId,model:input.model,allowedToolIds,messages:clone(input.messages),systemPrompt:String(input.systemPrompt||''),status:'running',calls:[],pendingCalls:[],rounds:0,totalCalls:0,maxTokens:Math.max(256,Math.min(8192,Number(input.maxTokens)||4096)),temperature:Math.max(0,Math.min(2,Number(input.temperature)||0.2)),createdAt:now(),updatedAt:now()};
  if(execution.systemPrompt)execution.messages.unshift({role:'system',content:execution.systemPrompt});
  if(JSON.stringify(execution.messages).length>512*1024)throw fail('Agent context exceeds 512 KiB.',413);
  state.executions[id]=execution;const controller=new AbortController();controllers.set(id,controller);await save();
  try{return await runLoop(execution,controller.signal);}finally{controllers.delete(id);}
 }
 async function decideApproval({approvalId,actorId,decision}={}){
  const approval=state.approvals[approvalId],execution=approval&&state.executions[approval.executionId];
  if(!approval||!execution)throw fail('Approval not found.',404);
  if(approval.status!=='pending'||execution.status!=='pending_approval')throw fail('Approval is no longer pending.',409);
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
    execution.messages.push(createProviderToolResult(protocol(execution.providerId),{id:call.callId,name:call.name},JSON.stringify(result)));
   }else{
    const entry={callId:call.callId,toolId:call.toolId,status:'rejected',error:'Human approval rejected.',updatedAt:now()};execution.calls.push(entry);
    execution.messages.push(createProviderToolResult(protocol(execution.providerId),{id:call.callId,name:call.name},'Human approval rejected.',{isError:true}));
   }
   execution.pendingCalls=execution.pendingCalls.filter(item=>item.approvalId!==approvalId);
   if(execution.pendingCalls.some(item=>item.approvalId)){execution.status='pending_approval';await save();return get(execution.id);}
   const ready=execution.pendingCalls;execution.pendingCalls=[];
   for(let i=0;i<ready.length;i+=maxParallel){
    const batch=ready.slice(i,i+maxParallel);
    const results=await Promise.all(batch.map(async item=>{try{return {item,result:await executeCall(execution,item,controller.signal)};}catch(error){return {item,error};}}));
    for(const item of results)execution.messages.push(createProviderToolResult(protocol(execution.providerId),{id:item.item.callId,name:item.item.name},JSON.stringify(item.error?{error:safeError(item.error)}:item.result),{isError:Boolean(item.error)}));
   }
   execution.status='running';await save();return await runLoop(execution,controller.signal);
  }catch(error){execution.status='failed';execution.error=safeError(error);execution.updatedAt=now();await save();throw error;}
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
  execution.messages.push(createProviderToolResult(protocol(execution.providerId),{id:call.callId,name:call.name||tool.name},JSON.stringify(payload),{isError:decision!=='confirm_completed'}));
  await save();
  if(!(execution.calls||[]).some(item=>item.status==='uncertain')&&execution.status==='interrupted'&&!execution.pendingCalls?.some(item=>item.approvalId)){
   execution.status='running';execution.error=null;execution.updatedAt=now();
   const controller=new AbortController();controllers.set(execution.id,controller);
   try{return await runLoop(execution,controller.signal);}finally{controllers.delete(execution.id);}
  }
  return get(execution.id);
 }
 async function cancel(id,actorId){
  const execution=state.executions[id];if(!execution)throw fail('Execution not found.',404);
  if(String(actorId)!==execution.actorId)throw fail('Execution actor mismatch.',403);
  if(['completed','failed','cancelled'].includes(execution.status))return get(id);
  controllers.get(id)?.abort();
  execution.status='cancelled';execution.updatedAt=now();execution.pendingCalls=[];
  for(const approval of Object.values(state.approvals))if(approval.executionId===id&&approval.status==='pending'){approval.status='cancelled';approval.updatedAt=now();}
  await save();return get(id);
 }
 return {recover,start,get,list,listUncertain,reconcile,cancel,decideApproval,subscribe,close:()=>Promise.allSettled([...controllers.keys()].map(id=>cancel(id,state.executions[id].actorId)))};
}

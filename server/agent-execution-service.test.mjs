import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAgentExecutionService } from './agent-execution-service.mjs';
import { getAgentToolSchemas } from '../src/lib/agent-function-calling.mjs';

const tools=[{id:'project.search',name:'project_search',description:'Search',permission:'project:read',approvalRequired:false,parameters:getAgentToolSchemas()['project.search'],execute:async({input})=>({query:input.query,found:true})}];
const input={actorId:'admin',agentId:'default',projectId:'project-1',providerId:'openai',model:'test-model',messages:[{role:'user',content:'search'}],allowedToolIds:['project.search']};
const toolResponse=(id,query)=>({choices:[{message:{role:'assistant',content:null,tool_calls:[{id,type:'function',function:{name:'project_search',arguments:JSON.stringify({query})}}]}}]});
const finalResponse=text=>({choices:[{message:{role:'assistant',content:text,tool_calls:[]}}]});
async function fixture(adapter,toolset=tools){
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-agent-execution-'));
 const service=createAgentExecutionService({filePath:path.join(dir,'executions.json'),adapter,tools:toolset,authorize:async()=>true,maxParallel:3});
 return {dir,service};
}

test('executes a model -> tool -> model cycle and persists final result',async()=>{
 const {dir,service}=await fixture({request:async({messages})=>messages.some(item=>item.role==='tool')?finalResponse('search completed'):toolResponse('call-1','character')});
 try{
  await service.recover();
  const result=await service.start(input);
  assert.equal(result.status,'completed');
  assert.equal(result.finalAnswer,'search completed');
  assert.equal(result.calls[0].status,'completed');
  const saved=JSON.parse(await readFile(path.join(dir,'executions.json'),'utf8'));
  assert.equal(saved.executions[result.id].messages.some(item=>item.role==='tool'),true);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('runs parallel tool calls with bounded concurrency and preserves call IDs',async()=>{
 let active=0,maxActive=0;
 const parallelTools=tools.map(tool=>({...tool,execute:async({input})=>{active++;maxActive=Math.max(maxActive,active);await new Promise(resolve=>setTimeout(resolve,15));active--;return {query:input.query};}}));
 const adapter={request:async({messages})=>messages.filter(item=>item.role==='tool').length===2?finalResponse('parallel done'):{choices:[{message:{role:'assistant',content:null,tool_calls:['a','b'].map((id)=>({id,type:'function',function:{name:'project_search',arguments:JSON.stringify({query:id})}}))}}]}};
 const {dir,service}=await fixture(adapter,parallelTools);
 try{await service.recover();const result=await service.start(input);assert.equal(result.status,'completed');assert.equal(result.calls.length,2);assert.equal(maxActive,2);}finally{await rm(dir,{recursive:true,force:true});}
});

test('human approval executes the protected tool once and resumes the model loop',async()=>{
 let executions=0;
 const protectedTool={...tools[0],approvalRequired:true,execute:async()=>{executions++;return {created:true};}};
 const adapter={request:async({messages})=>messages.some(item=>item.role==='tool')?finalResponse('approved and resumed'):toolResponse('approval-call','create asset')};
 const {dir,service}=await fixture(adapter,[protectedTool]);
 try{
  await service.recover();const pending=await service.start(input);assert.equal(pending.status,'pending_approval');assert.equal(executions,0);
  const approvalId=pending.pendingCalls[0].approvalId;
  const result=await service.decideApproval({approvalId,actorId:'admin',decision:'approve'});
  assert.equal(result.status,'completed');assert.equal(result.finalAnswer,'approved and resumed');assert.equal(executions,1);
  await assert.rejects(service.decideApproval({approvalId,actorId:'admin',decision:'approve'}),/no longer pending/i);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('rejection returns an error tool result and resumes without executing the operation',async()=>{
 let executions=0;
 const protectedTool={...tools[0],approvalRequired:true,execute:async()=>{executions++;return {created:true};}};
 const adapter={request:async({messages})=>messages.some(item=>item.role==='tool')?finalResponse('rejection handled'):toolResponse('reject-call','create asset')};
 const {dir,service}=await fixture(adapter,[protectedTool]);
 try{
  await service.recover();const pending=await service.start(input);
  const result=await service.decideApproval({approvalId:pending.pendingCalls[0].approvalId,actorId:'admin',decision:'reject'});
  assert.equal(result.status,'completed');assert.equal(executions,0);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('recovery marks in-flight executions interrupted and side-effect calls uncertain',async()=>{
 const {dir,service}=await fixture({request:async()=>finalResponse('unused')});
 try{
  const file=path.join(dir,'executions.json');
  await writeFile(file,JSON.stringify({version:1,executions:{e1:{id:'e1',status:'running',calls:[{callId:'c1',status:'executing'}],createdAt:'2026-01-01T00:00:00.000Z'}},approvals:{}}));
  await service.recover();
  const result=service.get('e1');assert.equal(result.status,'interrupted');assert.equal(result.calls[0].status,'uncertain');
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('cancel is owner-scoped and aborts an active model request',async()=>{
 const adapter={request:async({signal})=>await new Promise((resolve,reject)=>{signal.addEventListener('abort',()=>reject(Object.assign(new Error('aborted'),{status:499})),{once:true});})};
 const {dir,service}=await fixture(adapter);
 try{
  await service.recover();
  const running=service.start(input);
  await new Promise(resolve=>setTimeout(resolve,5));
  const id=service.list()[0].id;
  await assert.rejects(service.cancel(id,'other-user'),/actor mismatch/i);
  const cancelled=await service.cancel(id,'admin');assert.equal(cancelled.status,'cancelled');
  const settled=await running;assert.equal(settled.status,'cancelled');
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('resuming a cancelled approval restores the approval request instead of dropping the pending tool call',async()=>{
 let executions=0;
 const protectedTool={...tools[0],approvalRequired:true,execute:async()=>{executions++;return {created:true};}};
 const adapter={request:async({messages})=>messages.some(item=>item.role==='tool')?finalResponse('resumed after cancellation'):toolResponse('cancelled-approval-call','create asset')};
 const {dir,service}=await fixture(adapter,[protectedTool]);
 try{
  await service.recover();
  const pending=await service.start(input);
  assert.equal(pending.status,'pending_approval');
  const approvalId=pending.pendingCalls[0].approvalId;
  const cancelled=await service.cancel(pending.id,'admin');
  assert.equal(cancelled.status,'cancelled');
  assert.equal(cancelled.cancelledPendingCalls.length,1);
  const resumed=await service.resume(pending.id,'admin',{allowCancelled:true});
  assert.equal(resumed.status,'pending_approval');
  assert.equal(resumed.pendingCalls[0].approvalId,approvalId);
  const saved=JSON.parse(await readFile(path.join(dir,'executions.json'),'utf8'));
  assert.equal(saved.approvals[approvalId].status,'pending');
  const completed=await service.decideApproval({approvalId,actorId:'admin',decision:'approve'});
  assert.equal(completed.status,'completed');
  assert.equal(completed.finalAnswer,'resumed after cancellation');
  assert.equal(executions,1);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('local provider approval and rejection map tool results to openai-compatible protocol',async()=>{
 let executions=0;
 const protectedTool={...tools[0],approvalRequired:true,execute:async()=>{executions++;return {created:true};}};
 const adapter={request:async({messages})=>messages.some(item=>item.role==='tool')?finalResponse('local resumed'):toolResponse('local-call','asset')};
 const {dir,service}=await fixture(adapter,[protectedTool]);
 try{
  await service.recover();
  const localInput={...input,providerId:'local'};
  const pendingApprove=await service.start(localInput);
  assert.equal(pendingApprove.status,'pending_approval');
  const approved=await service.decideApproval({approvalId:pendingApprove.pendingCalls[0].approvalId,actorId:'admin',decision:'approve'});
  assert.equal(approved.status,'completed');assert.equal(approved.finalAnswer,'local resumed');assert.equal(executions,1);
  const pendingReject=await service.start(localInput);
  const rejected=await service.decideApproval({approvalId:pendingReject.pendingCalls[0].approvalId,actorId:'admin',decision:'reject'});
  assert.equal(rejected.status,'completed');assert.equal(executions,1);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('mutating tool failures remain uncertain and retain a stable idempotency key',async()=>{
 const mutatingTool={...tools[0],mutating:true,operationClass:'mutating',execute:async()=>{throw new Error('connection reset after remote request');}};
 const adapter={request:async({messages})=>messages.some(item=>item.role==='tool')?finalResponse('reconciled later'):toolResponse('mutating-call',mutatingTool.name)};
 const {dir,service}=await fixture(adapter,[mutatingTool]);
 try{
  await service.recover();
  const result=await service.start(input);
  assert.equal(result.calls[0].status,'uncertain');
  assert.equal(result.calls[0].operationClass,'mutating');
  assert.equal(result.calls[0].idempotencyKey,result.id+':mutating-call');
  await assert.rejects(service.resume(result.id,'admin'),/uncertain operations/i);
 }finally{await rm(dir,{recursive:true,force:true});}
});


test('uses a tool-level authoritative inspector during recovery without requiring a global inspector',async()=>{
 const mutatingTool={...tools[0],mutating:true,operationClass:'mutating',idempotencySupport:'native',execute:async()=>{throw new Error('connection lost after dispatch');},inspectCall:async({call,idempotencyKey})=>({status:'completed',result:{operationId:idempotencyKey,confirmed:true},authoritative:true})};
 const adapter={request:async({messages})=>messages.some(item=>item.role==='tool')?finalResponse('recovered'):toolResponse('inspect-call','mutate')};
 const {dir,service}=await fixture(adapter,[mutatingTool]);
 try{
  await service.recover();
  const result=await service.start(input);
  assert.equal(result.calls[0].status,'uncertain');
  const saved=JSON.parse(await readFile(path.join(dir,'executions.json'),'utf8'));
  saved.executions[result.id].status='interrupted';
  await writeFile(path.join(dir,'executions.json'),JSON.stringify(saved));
  const recovered=await service.recover();
  assert.equal(recovered.autoReconciled,1);
  assert.equal(service.get(result.id).calls[0].status,'completed');
  assert.equal(service.get(result.id).calls[0].reconciliation.inspectionSource,'tool-inspector');
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('exposes a read-only inspection endpoint for uncertain operations',async()=>{
 const mutatingTool={...tools[0],mutating:true,operationClass:'mutating',execute:async()=>{throw new Error('remote outcome unknown');},inspectCall:async({idempotencyKey})=>({status:'accepted',result:{idempotencyKey}})};
 const adapter={request:async()=>toolResponse('inspect-api-call','mutate')};
 const {dir,service}=await fixture(adapter,[mutatingTool]);
 try{
  await service.recover();const result=await service.start(input);
  const inspected=await service.inspectUncertain({executionId:result.id,callId:'inspect-api-call',actorId:'admin'});
  assert.equal(inspected.status,'accepted');
  assert.equal(inspected.result.idempotencyKey,result.id+':inspect-api-call');
 }finally{await rm(dir,{recursive:true,force:true});}
});

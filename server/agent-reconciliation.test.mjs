import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createAgentExecutionService} from './agent-execution-service.mjs';
const tool={id:'project.search',name:'project_search',permission:'project:read',approvalRequired:false,parameters:{type:'object',properties:{query:{type:'string'}},required:['query']},execute:async({input})=>({query:input.query,found:true})};
const finalResponse=text=>({choices:[{message:{role:'assistant',content:text,tool_calls:[]}}]});
test('reconciles uncertain operation once, records evidence and resumes interrupted model loop',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-reconcile-'));
 const file=path.join(dir,'executions.json');
 const service=createAgentExecutionService({filePath:file,adapter:{request:async({messages})=>messages.some(item=>item.role==='tool')?finalResponse('reconciled safely'):finalResponse('unexpected')},tools:[tool],authorize:async()=>true});
 try{
  const args={query:'recover'},callId='uncertain-call';
  await writeFile(file,JSON.stringify({version:1,executions:{e2:{id:'e2',actorId:'admin',agentId:'default',projectId:'project-1',providerId:'openai',model:'test-model',allowedToolIds:['project.search'],messages:[{role:'user',content:'search'},{role:'assistant',content:null,tool_calls:[{id:callId,type:'function',function:{name:'project_search',arguments:JSON.stringify(args)}}]}],systemPrompt:'',status:'interrupted',calls:[{callId,toolId:'project.search',name:'project_search',args,fingerprint:JSON.stringify({toolId:'project.search',args}),status:'uncertain'}],pendingCalls:[],rounds:1,totalCalls:1,createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-01T00:00:00.000Z'}},approvals:{}}));
  await service.recover();assert.equal(service.listUncertain().length,1);
  const result=await service.reconcile({executionId:'e2',callId,actorId:'admin',decision:'confirm_completed',result:{query:'recover',found:true},note:'Verified against authoritative project records.'});
  assert.equal(result.status,'completed');assert.equal(result.finalAnswer,'reconciled safely');assert.equal(service.listUncertain().length,0);
  await assert.rejects(service.reconcile({executionId:'e2',callId,actorId:'admin',decision:'confirm_completed',result:{},note:'duplicate reconciliation'}),/not found/i);
  const saved=JSON.parse(await readFile(file,'utf8'));assert.equal(saved.executions.e2.calls[0].reconciliation.decidedBy,'admin');
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('does not accept unverified completion results or unauthorized actors',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-reconcile-deny-')),file=path.join(dir,'executions.json');
 const service=createAgentExecutionService({filePath:file,adapter:{request:async()=>finalResponse('unused')},tools:[tool],authorize:async()=>true});
 try{
  await writeFile(file,JSON.stringify({version:1,executions:{e:{id:'e',actorId:'admin',agentId:'default',projectId:'p',providerId:'openai',model:'m',allowedToolIds:['project.search'],messages:[],status:'interrupted',calls:[{callId:'c',toolId:'project.search',status:'uncertain'}],pendingCalls:[],rounds:1,totalCalls:1}},approvals:{}}));
  await service.recover();
  await assert.rejects(service.reconcile({executionId:'e',callId:'c',actorId:'intruder',decision:'confirm_not_executed',note:'Verified not executed'}),/actor mismatch/i);
  await assert.rejects(service.reconcile({executionId:'e',callId:'c',actorId:'admin',decision:'confirm_completed',result:null,note:'No authoritative result'}),/verified JSON result/i);
 }finally{await rm(dir,{recursive:true,force:true});}
});

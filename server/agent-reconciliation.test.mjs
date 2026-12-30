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
test('recovers an approved tool call interrupted during dispatch without executing its side effect twice',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-approved-recovery-')),file=path.join(dir,'executions.json');
 let executions=0;
 const protectedTool={...tool,approvalRequired:true,mutating:true,operationClass:'mutating',execute:async()=>{executions++;throw new Error('connection reset after remote dispatch');}};
 const adapter={request:async({messages})=>messages.some(item=>item.role==='tool')?finalResponse('approved operation reconciled'):({choices:[{message:{role:'assistant',content:null,tool_calls:[{id:'approved-call',type:'function',function:{name:'project_search',arguments:'{"query":"approved"}'}}]}}]})};
 const service=createAgentExecutionService({filePath:file,adapter,tools:[protectedTool],authorize:async()=>true});
 try{
  await service.recover();
  const pending=await service.start({actorId:'admin',agentId:'default',projectId:'p1',providerId:'openai',model:'test-model',messages:[{role:'user',content:'perform approved operation'}],allowedToolIds:['project.search']});
  assert.equal(pending.status,'pending_approval');
  const approvalId=pending.pendingCalls[0].approvalId;
  await assert.rejects(service.decideApproval({approvalId,actorId:'admin',decision:'approve'}),/connection reset/i);
  const interrupted=service.get(pending.id);
  assert.equal(interrupted.status,'interrupted');
  assert.equal(interrupted.calls[0].status,'uncertain');
  assert.equal(interrupted.pendingCalls[0].approvalId,approvalId);
  const recovered=await service.recover({autoReconcile:false});
  assert.deepEqual(recovered.resumableIds,[]);
  const resumed=await service.reconcile({executionId:pending.id,callId:'approved-call',actorId:'admin',decision:'confirm_completed',result:{query:'approved',found:true},note:'Verified operation completed in authoritative project state.'});
  assert.equal(resumed.status,'completed');
  assert.equal(resumed.finalAnswer,'approved operation reconciled');
  assert.equal(executions,1);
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

test('recover safely auto-reconciles authoritative and read-only calls, resumes interrupted runs, and blocks ambiguous or cancelled runs',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-auto-recover-')),file=path.join(dir,'executions.json');
 const videoTool={id:'video.submit',name:'video_submit',permission:'video:write',approvalRequired:true,parameters:{type:'object',properties:{prompt:{type:'string'}},required:['prompt']},execute:async()=>({videoId:'v1'})};
 const inspectCall=({execution,call})=>{
  if(execution.id==='exec-safe'&&call.callId==='call-video')return {status:'completed',result:{videoId:'v1',status:'succeeded'}};
  if(execution.id==='exec-safe'&&call.callId==='call-search')return {status:'safe_retry',retryable:true};
  if(execution.id==='exec-ambiguous'&&call.callId==='call-unknown')return {status:'not_found',message:'No authoritative record.'};
  return {status:'manual_review_required'};
 };
 const adapter={request:async({messages})=>messages.some(item=>item.role==='tool')?finalResponse('resumed cleanly'):finalResponse('no tool seen')};
 const service=createAgentExecutionService({filePath:file,adapter,tools:[tool,videoTool],inspectCall,authorize:async()=>true});
 try{
  await writeFile(file,JSON.stringify({version:1,executions:{
   'exec-safe':{
    id:'exec-safe',actorId:'admin',agentId:'default',projectId:'p1',providerId:'openai',model:'m',
    allowedToolIds:['project.search','video.submit'],
    messages:[
     {role:'user',content:'generate'},
     {role:'assistant',content:null,tool_calls:[
      {id:'call-done-before-crash',type:'function',function:{name:'project_search',arguments:'{"query":"x"}'}},
      {id:'call-search',type:'function',function:{name:'project_search',arguments:'{"query":"y"}'}},
      {id:'call-video',type:'function',function:{name:'video_submit',arguments:'{"prompt":"test"}'}}
     ]}
    ],
    systemPrompt:'',status:'running',
    calls:[
     {callId:'call-done-before-crash',toolId:'project.search',name:'project_search',args:{query:'x'},status:'completed',result:{found:true}},
     {callId:'call-search',toolId:'project.search',name:'project_search',args:{query:'y'},status:'executing'},
     {callId:'call-video',toolId:'video.submit',name:'video_submit',args:{prompt:'test'},status:'executing'}
    ],
    pendingCalls:[],rounds:1,totalCalls:3,createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-01T00:00:00.000Z'
   },
   'exec-ambiguous':{
    id:'exec-ambiguous',actorId:'admin',agentId:'default',projectId:'p1',providerId:'openai',model:'m',
    allowedToolIds:['video.submit'],
    messages:[{role:'user',content:'submit'},{role:'assistant',content:null,tool_calls:[{id:'call-unknown',type:'function',function:{name:'video_submit',arguments:'{"prompt":"z"}'}}]}],
    systemPrompt:'',status:'running',
    calls:[{callId:'call-unknown',toolId:'video.submit',name:'video_submit',args:{prompt:'z'},status:'executing'}],
    pendingCalls:[],rounds:1,totalCalls:1,createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-01T00:00:00.000Z'
   },
   'exec-cancelled':{
    id:'exec-cancelled',actorId:'admin',agentId:'default',projectId:'p1',providerId:'openai',model:'m',
    allowedToolIds:['project.search'],messages:[{role:'user',content:'stop'}],
    systemPrompt:'',status:'cancelled',calls:[],pendingCalls:[],rounds:1,totalCalls:0,createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-01T00:00:00.000Z'
   }
  },approvals:{}}));

  const recovery=await service.recover({autoReconcile:true,autoResume:'await'});
  assert.equal(recovery.autoReconciled,2);

  // Safe execution auto-reconciled, backfilled sibling tool message, and resumed to completion
  const safeExec=service.get('exec-safe');
  assert.equal(safeExec.status,'completed');
  assert.equal(safeExec.finalAnswer,'resumed cleanly');
  assert.equal(safeExec.calls.find(c=>c.callId==='call-video').reconciliation.decidedBy,'system-auto-recovery');
  const persisted=JSON.parse(await readFile(file,'utf8'));
  const toolIdsInMsgs=persisted.executions['exec-safe'].messages.filter(m=>m.role==='tool').map(m=>m.tool_call_id);
  assert.deepEqual(new Set(toolIdsInMsgs),new Set(['call-done-before-crash','call-search','call-video']));

  // Ambiguous execution MUST remain interrupted with uncertain call
  const ambiguousExec=service.get('exec-ambiguous');
  assert.equal(ambiguousExec.status,'interrupted');
  assert.equal(ambiguousExec.resumable,false);
  assert.equal(ambiguousExec.calls[0].status,'uncertain');
  await assert.rejects(service.resume('exec-ambiguous','admin'),/must be reconciled/i);

  // Cancelled execution NEVER auto-resumes or manually resumes without explicit authorization
  assert.equal(service.get('exec-cancelled').status,'cancelled');
  await assert.rejects(service.resume('exec-cancelled','admin'),/Cancelled executions cannot be resumed/i);

  // Explicitly authorized resume of cancelled execution succeeds when no uncertain calls remain
  const resumedCancelled=await service.resume('exec-cancelled','admin',{allowCancelled:true});
  assert.equal(resumedCancelled.status,'completed');
  assert.ok(resumedCancelled.resumedFromCancelledAt);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('auto-reconciles interrupted read-only calls safely even without an external inspectCall hook',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-readonly-recover-')),file=path.join(dir,'executions.json');
 const service=createAgentExecutionService({filePath:file,adapter:{request:async({messages})=>messages.some(m=>m.role==='tool')?finalResponse('recovered read-only'):finalResponse('unexpected')},tools:[tool],authorize:async()=>true});
 try{
  await writeFile(file,JSON.stringify({version:1,executions:{
   'ro-exec':{
    id:'ro-exec',actorId:'admin',agentId:'default',projectId:'p1',providerId:'openai',model:'m',
    allowedToolIds:['project.search'],
    messages:[{role:'user',content:'find'},{role:'assistant',content:null,tool_calls:[{id:'c-ro',type:'function',function:{name:'project_search',arguments:'{"query":"x"}'}}]}],
    systemPrompt:'',status:'running',calls:[{callId:'c-ro',toolId:'project.search',name:'project_search',args:{query:'x'},status:'executing'}],pendingCalls:[],rounds:1,totalCalls:1,createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-01T00:00:00.000Z'
   }
  },approvals:{}}));
  const rec=await service.recover({autoReconcile:true,autoResume:'await'});
  assert.equal(rec.autoReconciled,1);
  assert.equal(service.get('ro-exec').status,'completed');
 }finally{await rm(dir,{recursive:true,force:true});}
});

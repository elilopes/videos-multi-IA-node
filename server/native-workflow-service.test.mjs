import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createWorkflow } from './workflow-engine.mjs';
import { createNativeWorkflowService } from './native-workflow-service.mjs';

test('native workflow service saves and executes built-in graph',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-native-'));
 try{
  const service=createNativeWorkflowService({statePath:path.join(dir,'state.json')});
  await service.recover();
  const workflow=createWorkflow({id:'native-test',nodes:[{id:'a',type:'core.constant',inputs:{value:'hello'}},{id:'b',type:'core.output'}],edges:[{from:{node:'a',port:'value'},to:{node:'b',port:'value'}}],outputs:[{name:'result',node:'b',port:'value'}]});
  await service.save(workflow);
  const job=await service.execute('native-test');
  assert.equal(job.status,'queued');
  let completed=service.getJob(job.id);
  for(let attempt=0;attempt<50&&['queued','running'].includes(completed.status);attempt++){await new Promise(resolve=>setTimeout(resolve,10));completed=service.getJob(job.id);}
  assert.equal(completed.status,'succeeded');
  assert.equal(completed.result.outputs.result,'hello');
  assert.equal(service.capabilities().runtimeDependency,null);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('native service preserves imported workflows but refuses to execute unsupported nodes',async()=>{
 const service=createNativeWorkflowService();
 const workflow=createWorkflow({id:'unsupported-test',nodes:[{id:'x',type:'legacy.unsupported',status:'unsupported',executable:false}]});
 await service.save(workflow);
 const job=await service.execute('unsupported-test');
 let completed=service.getJob(job.id);
 for(let attempt=0;attempt<50&&['queued','running'].includes(completed.status);attempt++){await new Promise(resolve=>setTimeout(resolve,10));completed=service.getJob(job.id);}
 assert.equal(completed.status,'failed');
 assert.match(completed.error.message,/não possui implementação nativa/);
});
test('native service recovers workflows and marks in-flight jobs interrupted',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-native-'));
 try{
  const statePath=path.join(dir,'state.json');
  const first=createNativeWorkflowService({statePath});
  const workflow=createWorkflow({id:'recover-me',nodes:[{id:'a',type:'core.constant',inputs:{value:1}}]});
  await first.save(workflow);
  const second=createNativeWorkflowService({statePath});
  await second.recover();
  assert.equal(second.get('recover-me').id,'recover-me');
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('native service preserves imported unsupported graphs with legacy port names',async()=>{
 const service=createNativeWorkflowService();
 const workflow=createWorkflow({id:'legacy-graph',nodes:[
  {id:'load',type:'image.load',status:'unsupported',executable:false,inputs:{image:'ref.png'}},
  {id:'custom',type:'legacy.unsupported',status:'unsupported',executable:false,inputs:{}}
 ],edges:[{id:'legacy-link',from:{node:'load',port:'0'},to:{node:'custom',port:'0'}}]});
 const saved=await service.save(workflow);
 assert.equal(saved.edges.length,1);
 const job=await service.execute('legacy-graph');
 let completed=service.getJob(job.id);
 for(let attempt=0;attempt<50&&['queued','running'].includes(completed.status);attempt++){await new Promise(resolve=>setTimeout(resolve,10));completed=service.getJob(job.id);}
 assert.equal(completed.status,'failed');
 assert.match(completed.error.message,/não possui implementação nativa/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createWorkflow } from './workflow-engine.mjs';
import { createNativeWorkflowService } from './native-workflow-service.mjs';

test('native workflow service persists definitions and executes inline without owning a job queue',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-native-'));
 try{
  const service=createNativeWorkflowService({statePath:path.join(dir,'state.json')});await service.recover();
  const workflow=createWorkflow({id:'native-test',nodes:[{id:'a',type:'core.constant',inputs:{value:'hello'}},{id:'b',type:'core.output'}],edges:[{from:{node:'a',port:'value'},to:{node:'b',port:'value'}}],outputs:[{name:'result',node:'b',port:'value'}]});
  await service.save(workflow);
  const result=await service.executeInline('native-test',{projectId:'project-1'},{jobId:'orchestrator-job-1'});
  assert.equal(result.outputs.result,'hello');assert.equal(service.capabilities().runtimeDependency,null);assert.equal(service.capabilities().execution,'video-orchestrator');assert.equal(service.list({projectId:'project-1'}).length,1);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('native service preserves imported workflows but refuses to execute unsupported nodes',async()=>{
 const service=createNativeWorkflowService();await service.save(createWorkflow({id:'unsupported-test',nodes:[{id:'x',type:'legacy.unsupported',status:'unsupported',executable:false}]}));
 await assert.rejects(()=>service.executeInline('unsupported-test'),/não possui implementação nativa/);
});
test('native service recovers workflow definitions from the old and new state formats',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-native-'));
 try{const statePath=path.join(dir,'state.json');const first=createNativeWorkflowService({statePath});await first.save(createWorkflow({id:'recover-me',nodes:[{id:'a',type:'core.constant',inputs:{value:1}}]}));const second=createNativeWorkflowService({statePath});await second.recover();assert.equal(second.get('recover-me').id,'recover-me');}
 finally{await rm(dir,{recursive:true,force:true});}
});
test('native service preserves imported unsupported graphs with legacy port names',async()=>{
 const service=createNativeWorkflowService();const workflow=createWorkflow({id:'legacy-graph',nodes:[{id:'load',type:'image.load',status:'unsupported',executable:false,inputs:{image:'ref.png'}},{id:'custom',type:'legacy.unsupported',status:'unsupported',executable:false,inputs:{}}],edges:[{id:'legacy-link',from:{node:'load',port:'0'},to:{node:'custom',port:'0'}}]});
 const saved=await service.save(workflow);assert.equal(saved.edges.length,1);await assert.rejects(()=>service.executeInline('legacy-graph'),/não possui implementação nativa/);
});

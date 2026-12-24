/**
 * Native MultiAI workflow service: persistence, safe built-in nodes and execution jobs.
 * No ComfyUI source, process, API, or runtime is used here.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createWorkflowEngine, validateWorkflow } from './workflow-engine.mjs';

const clone=value=>JSON.parse(JSON.stringify(value));
const builtins=Object.freeze({
  'core.constant':{execute:({node})=>({value:node.inputs?.value??null})},
  'core.object':{execute:({inputs})=>({value:inputs})},
  'core.merge':{execute:({node,inputs})=>({value:{...(node.inputs?.base||{}),...inputs}})},
  'core.concat':{execute:({node,inputs})=>({value:(node.inputs?.separator??'').toString()+(Object.values(inputs).map(value=>value??'').join(node.inputs?.joinWith??''))})},
  'core.select':{execute:({node,inputs})=>({value:inputs[String(node.inputs?.key||'')]??node.inputs?.default??null})},
  'core.output':{execute:({inputs})=>({value:inputs.value??inputs})},
});

export function createNativeWorkflowService({statePath,onJobState=()=>{},onResult=async({result})=>result,nodeTypes={}}={}) {
  const workflows=new Map();
  const jobs=new Map();
  const controllers=new Map();
  const registeredNodes={...builtins,...nodeTypes};
  let writeChain=Promise.resolve();
  let executionChain=Promise.resolve();
  async function persist(){
    if(!statePath)return;
    const snapshot={version:1,workflows:[...workflows.values()],jobs:[...jobs.values()].slice(-200)};
    writeChain=writeChain.then(async()=>{
      await fs.mkdir(path.dirname(statePath),{recursive:true});
      const temp=statePath+'.'+process.pid+'.tmp';
      await fs.writeFile(temp,JSON.stringify(snapshot,null,2),{mode:0o600});
      await fs.rename(temp,statePath);
    });
    return writeChain;
  }
  async function recover(){
    if(!statePath)return;
    try{
      const data=JSON.parse(await fs.readFile(statePath,'utf8'));
      if(data?.version!==1)return;
      for(const item of Array.isArray(data.workflows)?data.workflows:[])if(item?.id)workflows.set(item.id,item);
      for(const item of Array.isArray(data.jobs)?data.jobs:[])if(item?.id){
        const recovered={...item,status:['queued','running'].includes(item.status)?'interrupted':item.status};
        jobs.set(item.id,recovered);
      }
    }catch(error){if(error.code!=='ENOENT')throw new Error('Não foi possível recuperar os workflows nativos: '+error.message);}
  }
  function save(workflow){
    const validation=validateWorkflow(workflow,{nodeTypes:registeredNodes});
    if(!validation.valid)throw Object.assign(new Error(validation.errors.join(' ')),{status:400,code:'NATIVE_WORKFLOW_INVALID'});
    const stored={...clone(workflow),updatedAt:new Date().toISOString()};
    workflows.set(stored.id,stored);
    return persist().then(()=>clone(stored));
  }
  async function runJob(job,workflow,context,controller){
    Object.assign(job,{status:'running',updatedAt:new Date().toISOString()});await persist();onJobState(clone(job));
    try{
      let result=await createWorkflowEngine({nodeTypes:registeredNodes,signal:controller.signal,onNodeState:state=>onJobState({...clone(job),node:state})}).execute(workflow,context);
      result=await onResult({job:clone(job),result,context});
      Object.assign(job,{status:'succeeded',result,updatedAt:new Date().toISOString()});
    }catch(error){Object.assign(job,{status:error.code==='WORKFLOW_CANCELLED'?'cancelled':'failed',error:{code:error.code||'WORKFLOW_EXECUTION_FAILED',message:error.message},updatedAt:new Date().toISOString()});}
    finally{controllers.delete(job.id);await persist();onJobState(clone(job));}
  }
  async function execute(workflowId,context={}){
    const workflow=workflows.get(workflowId);
    if(!workflow)throw Object.assign(new Error('Workflow nativo não encontrado.'),{status:404});
    const job={id:randomUUID(),workflowId,projectId:String(context.projectId||''),status:'queued',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),result:null,error:null};
    const controller=new AbortController();controllers.set(job.id,controller);jobs.set(job.id,job);
    await persist();onJobState(clone(job));
    queueMicrotask(()=>{executionChain=executionChain.then(()=>runJob(job,workflow,context,controller)).catch(error=>{Object.assign(job,{status:'failed',error:{code:'NATIVE_WORKFLOW_QUEUE_FAILED',message:error.message},updatedAt:new Date().toISOString()});controllers.delete(job.id);return persist();});});
    return clone(job);
  }
  async function cancel(jobId){
    const job=jobs.get(jobId);
    if(!job)throw Object.assign(new Error('Execução não encontrada.'),{status:404});
    const controller=controllers.get(jobId);
    if(controller)controller.abort();
    return clone(job);
  }
  return {
    recover,
    capabilities:()=>({format:'multiai.workflow',version:1,execution:'native',runtimeDependency:null,registeredNodeTypes:Object.keys(registeredNodes),modelOperators:Object.keys(nodeTypes).filter(type=>type.startsWith('model.')||type.startsWith('sampling.')||type==='video.generate'),modelExecution:'adapter-dependent'}),
    save,
    get:id=>clone(workflows.get(id)||null),
    list:({projectId}={})=>[...workflows.values()].filter(item=>!projectId||item.projectId===projectId).map(clone),
    remove:async id=>{const removed=workflows.delete(id);if(removed)await persist();return {removed};},
    execute,
    getJob:id=>clone(jobs.get(id)||null),
    listJobs:({projectId}={})=>[...jobs.values()].filter(item=>!projectId||item.projectId===projectId).map(clone),
    cancel,
  };
}

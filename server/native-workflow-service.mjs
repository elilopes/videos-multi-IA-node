/**
 * Native MultiAI workflow definitions and inline graph execution.
 * Job scheduling and history belong exclusively to the video orchestrator.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createWorkflowEngine, validateWorkflow } from './workflow-engine.mjs';
import { createNativeVideoWorkflowNodes, validateNativeArchitectureInputs } from './native-video-workflow-nodes.mjs';

const clone=value=>JSON.parse(JSON.stringify(value));
const builtins=Object.freeze({
  'core.constant':{execute:({node})=>({value:node.inputs?.value??null})},
  'core.object':{execute:({inputs})=>({value:inputs})},
  'core.merge':{execute:({node,inputs})=>({value:{...(node.inputs?.base||{}),...inputs}})},
  'core.concat':{execute:({node,inputs})=>({value:(node.inputs?.separator??'').toString()+(Object.values(inputs).map(value=>value??'').join(node.inputs?.joinWith??''))})},
  'core.select':{execute:({node,inputs})=>({value:inputs[String(node.inputs?.key||'')]??node.inputs?.default??null})},
  'core.output':{execute:({inputs})=>({value:inputs.value??inputs})},
});

export function createNativeWorkflowService({statePath,onNodeState=()=>{},onResult=async({result})=>result,nodeTypes={}}={}) {
  const workflows=new Map();
  const registeredNodes={...builtins,...createNativeVideoWorkflowNodes(),...nodeTypes};
  for(const type of ['video.generate','sampling.k_sampler']){const spec=registeredNodes[type];if(spec){const previous=spec.validateInputs;registeredNodes[type]={...spec,concurrencyGroup:spec.concurrencyGroup||'gpu',validateInputs:args=>[...(typeof previous==='function'?(previous(args)||[]):[]),...validateNativeArchitectureInputs(args)]};}}
  let writeChain=Promise.resolve();
  async function persist(){
    if(!statePath)return;
    const snapshot={version:2,workflows:[...workflows.values()]};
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
      if(![1,2].includes(data?.version))return;
      for(const item of Array.isArray(data.workflows)?data.workflows:[])if(item?.id)workflows.set(item.id,item);
    }catch(error){if(error.code!=='ENOENT')throw new Error('Não foi possível recuperar os workflows nativos: '+error.message);}
  }
  async function save(workflow){
    const validation=validateWorkflow(workflow,{nodeTypes:registeredNodes});
    if(!validation.valid)throw Object.assign(new Error(validation.errors.join(' ')),{status:400,code:'NATIVE_WORKFLOW_INVALID'});
    const stored={...clone(workflow),updatedAt:new Date().toISOString()};
    workflows.set(stored.id,stored);await persist();return clone(stored);
  }
  async function executeInline(workflowId,context={},options={}){
    const workflow=workflows.get(workflowId);
    if(!workflow)throw Object.assign(new Error('Workflow nativo não encontrado.'),{status:404});
    const job={id:options.jobId||context.orchestratorJobId||'inline',workflowId,projectId:String(context.projectId||''),status:'running',createdAt:new Date().toISOString()};
    const result=await createWorkflowEngine({nodeTypes:registeredNodes,signal:options.signal,maxConcurrency:options.maxConcurrency??context.maxConcurrency??4,onNodeState:state=>onNodeState({...job,node:state})}).execute(workflow,{...context,workflowId});
    if(options.signal?.aborted)throw Object.assign(new Error('Execução cancelada antes da publicação do resultado.'),{status:499,code:'WORKFLOW_CANCELLED'});
    return onResult({job,result,context,signal:options.signal});
  }
  return {
    recover,
    capabilities:()=>({format:'multiai.workflow',version:1,execution:'video-orchestrator',runtimeDependency:null,registeredNodeTypes:Object.keys(registeredNodes),modelOperators:Object.keys(registeredNodes).filter(type=>type.startsWith('model.')||type.startsWith('sampling.')||type==='video.generate'),modelExecution:'adapter-dependent',maxConcurrency:32,gpuConcurrency:'serialized-by-resource-group'}),
    catalog:()=>Object.entries(registeredNodes).map(([type,spec])=>({type,category:spec.category||'Core',title:spec.title||type,inputs:spec.inputs||{},outputs:spec.outputs||['value'],outputTypes:spec.outputTypes||{},execution:'native-adapter'})),
    save,get:id=>clone(workflows.get(id)||null),
    list:({projectId}={})=>[...workflows.values()].filter(item=>!projectId||item.projectId===projectId).map(clone),
    remove:async id=>{const removed=workflows.delete(id);if(removed)await persist();return {removed};},
    executeInline,
  };
}

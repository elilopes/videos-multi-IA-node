/**
 * MultiAI native workflow engine.
 * This module deliberately has no ComfyUI runtime, API, process, or source dependency.
 */
import { randomUUID } from 'node:crypto';

export const WORKFLOW_FORMAT = 'multiai.workflow';
export const WORKFLOW_VERSION = 1;

const fail = (message, code='WORKFLOW_INVALID') => Object.assign(new Error(message), { code });
const idPattern = /^[A-Za-z0-9_-]{1,128}$/;
const matchesType=(value,declared)=>{
  const types=Array.isArray(declared)?declared:[declared];
  return types.some(type=>type==='any'||(type==='null'?value===null:type==='array'?Array.isArray(value):type==='object'?value!==null&&typeof value==='object'&&!Array.isArray(value):type==='number'?typeof value==='number'&&Number.isFinite(value):type==='integer'?Number.isInteger(value):typeof value===type));
};

export function createWorkflow({ id=randomUUID(), name='Untitled workflow', nodes=[], edges=[], outputs=[] }={}) {
  return { format: WORKFLOW_FORMAT, version: WORKFLOW_VERSION, id, name, nodes, edges, outputs };
}

export function validateWorkflow(workflow, { nodeTypes }={}) {
  const errors=[];
  if (!workflow || typeof workflow!=='object' || Array.isArray(workflow)) return { valid:false, errors:['Workflow precisa ser um objeto.'] };
  if (workflow.format!==WORKFLOW_FORMAT) errors.push('Formato de workflow não reconhecido.');
  if (workflow.version!==WORKFLOW_VERSION) errors.push('Versão de workflow não suportada: '+String(workflow.version));
  if (!Array.isArray(workflow.nodes) || !Array.isArray(workflow.edges) || !Array.isArray(workflow.outputs)) errors.push('nodes, edges e outputs precisam ser arrays.');
  const nodes=Array.isArray(workflow.nodes)?workflow.nodes:[];
  const edges=Array.isArray(workflow.edges)?workflow.edges:[];
  const ids=new Set();
  for (const node of nodes) {
    if (!node || typeof node!=='object' || !idPattern.test(String(node.id||''))) { errors.push('Nó com identificador inválido.'); continue; }
    if (ids.has(node.id)) errors.push('Identificador de nó duplicado: '+node.id);
    ids.add(node.id);
    if (typeof node.type!=='string' || !node.type.trim()) errors.push('Nó '+node.id+' sem tipo.');
    if (node.inputs!==undefined && (!node.inputs || typeof node.inputs!=='object' || Array.isArray(node.inputs))) errors.push('Entradas do nó '+node.id+' precisam ser um objeto.');
    if (node.status==='unsupported' || node.executable===false) continue;
    const spec=nodeTypes?.[node.type];
    if (nodeTypes && !spec) errors.push('Tipo de nó não registrado: '+node.type);
    if (spec && !spec.execute) errors.push('Tipo de nó sem executor: '+node.type);
    if (spec?.inputs) {
      const configured=node.inputs&&typeof node.inputs==='object'&&!Array.isArray(node.inputs)?node.inputs:{};
      for (const [name,definition] of Object.entries(spec.inputs)) {
        const connected=edges.some(edge=>edge?.to?.node===node.id&&edge?.to?.port===name);
        if (definition.required && configured[name]===undefined && !connected) errors.push('Entrada obrigatória ausente: '+node.id+'.'+name);
        if (configured[name]!==undefined && definition.type && !matchesType(configured[name],definition.type)) errors.push('Tipo inválido na entrada '+node.id+'.'+name+'; esperado '+(Array.isArray(definition.type)?definition.type.join('|'):definition.type)+'.');
      }
    }
  }
  const edgeIds=new Set();const targetPorts=new Set();
  for (const edge of edges) {
    if (!edge || typeof edge!=='object' || !edge.from || !edge.to || !ids.has(edge.from.node) || !ids.has(edge.to.node) || typeof edge.from.port!=='string' || !edge.from.port || typeof edge.to.port!=='string' || !edge.to.port) { errors.push('Conexão malformada ou referencia nó/porta inexistente.'); continue; }
    const key=String(edge.id||[edge.from.node,edge.from.port,edge.to.node,edge.to.port].join(':'));
    if (edgeIds.has(key)) errors.push('Conexão duplicada: '+key);
    edgeIds.add(key);
    const targetPortKey=edge.to.node+'\\0'+edge.to.port;if(targetPorts.has(targetPortKey))errors.push('Mais de uma conexão alimenta a mesma porta: '+edge.to.node+'.'+edge.to.port);targetPorts.add(targetPortKey);
    if (edge.from.node===edge.to.node) errors.push('Conexão de um nó para ele mesmo não é permitida: '+edge.from.node);
    const sourceNode=nodes.find(item=>item.id===edge.from.node);
    const targetNode=nodes.find(item=>item.id===edge.to.node);
    const sourceSpec=nodeTypes?.[sourceNode?.type];
    const targetSpec=nodeTypes?.[targetNode?.type];
    if (sourceNode?.status!=='unsupported' && sourceNode?.executable!==false && sourceSpec?.outputs && !sourceSpec.outputs.includes(String(edge.from.port))) errors.push('Porta de saída inexistente: '+sourceNode.id+'.'+edge.from.port);
    if (targetNode?.status!=='unsupported' && targetNode?.executable!==false && targetSpec?.inputs && !Object.prototype.hasOwnProperty.call(targetSpec.inputs,String(edge.to.port))) errors.push('Porta de entrada inexistente: '+targetNode.id+'.'+edge.to.port);
    if (sourceSpec?.outputTypes?.[edge.from.port] && targetSpec?.inputs?.[edge.to.port]?.type) {
      const sourceType=sourceSpec.outputTypes[edge.from.port];
      const targetType=targetSpec.inputs[edge.to.port].type;
      const accepts=Array.isArray(targetType)?targetType:[targetType];
      if (sourceType!=='any' && !accepts.includes('any') && !accepts.includes(sourceType)) errors.push('Tipos incompatíveis na conexão '+sourceNode.id+'.'+edge.from.port+' ('+sourceType+') → '+targetNode.id+'.'+edge.to.port+' ('+accepts.join('|')+').');
    }
  }
  const outputNames=new Set();
  for (const output of Array.isArray(workflow.outputs)?workflow.outputs:[]) {
    if (!output || typeof output!=='object' || Array.isArray(output)) { errors.push('Descritor de saída inválido.'); continue; }
    if (typeof output.node!=='string' || !ids.has(output.node)) errors.push('Saída referencia nó inexistente.');
    if (output.port!==undefined && (typeof output.port!=='string' || !output.port.trim())) errors.push('Porta de saída do workflow inválida.');
    if (output.name!==undefined && (typeof output.name!=='string' || !output.name.trim())) errors.push('Nome de saída do workflow inválido.');
    const name=String(output.name||output.node||'');
    if (outputNames.has(name)) errors.push('Nome de saída duplicado: '+name);
    outputNames.add(name);
  }
  for (const output of Array.isArray(workflow.outputs)?workflow.outputs:[]) {
    const node=nodes.find(item=>item.id===output?.node);
    const spec=nodeTypes?.[node?.type];
    if (node?.status!=='unsupported' && node?.executable!==false && spec?.outputs && !spec.outputs.includes(String(output.port||'value'))) errors.push('Porta de saída do workflow inexistente: '+node.id+'.'+String(output.port||'value'));
  }
  if (errors.length) return { valid:false, errors };
  try { topologicalOrder(workflow); } catch(error) { errors.push(error.message); }
  return { valid:errors.length===0, errors };
}

export function topologicalOrder(workflow) {
  const nodes=workflow.nodes||[];
  const incoming=new Map(nodes.map(n=>[n.id,0]));
  const outgoing=new Map(nodes.map(n=>[n.id,[]]));
  for (const edge of workflow.edges||[]) {
    if (!incoming.has(edge.from?.node)||!incoming.has(edge.to?.node)) throw fail('Conexão referencia nó inexistente.');
    incoming.set(edge.to.node,incoming.get(edge.to.node)+1);
    outgoing.get(edge.from.node).push(edge.to.node);
  }
  const queue=nodes.filter(n=>incoming.get(n.id)===0).map(n=>n.id);
  const ordered=[];
  while(queue.length){
    const id=queue.shift(); ordered.push(id);
    for(const next of outgoing.get(id)){incoming.set(next,incoming.get(next)-1);if(incoming.get(next)===0)queue.push(next);}
  }
  if(ordered.length!==nodes.length) throw fail('Workflow contém ciclo; a execução exige um grafo acíclico.','WORKFLOW_CYCLE');
  return ordered;
}

export function createWorkflowEngine({ nodeTypes={}, onNodeState=()=>{}, signal }={}) {
  return {
    async execute(workflow, context={}) {
      const validation=validateWorkflow(workflow,{nodeTypes});
      if(!validation.valid) throw fail(validation.errors.join(' '));
      const byId=new Map(workflow.nodes.map(node=>[node.id,node]));
      const results=new Map();
      const edges=workflow.edges||[];
      for(const id of topologicalOrder(workflow)){
        if(signal?.aborted) throw fail('Execução cancelada.','WORKFLOW_CANCELLED');
        const node=byId.get(id);
        if(node.status==='unsupported'||node.executable===false) throw fail('Nó '+id+' ('+node.type+') não possui implementação nativa.','WORKFLOW_UNSUPPORTED_NODE');
        const spec=nodeTypes[node.type];
        const inputs={...(node.inputs||{})};
        for(const edge of edges.filter(item=>item.to.node===id)){
          const source=results.get(edge.from.node);
          if(!source||!Object.prototype.hasOwnProperty.call(source,edge.from.port))throw fail('O nó '+edge.from.node+' não produziu a porta conectada '+edge.from.port+'.','WORKFLOW_OUTPUT_MISSING');
          inputs[edge.to.port]=source[edge.from.port];
        }
        onNodeState({nodeId:id,status:'running'});
        try{
          for(const [name,definition] of Object.entries(spec.inputs||{})){if(definition.required&&inputs[name]===undefined)throw fail('Entrada obrigatória não resolvida em tempo de execução: '+id+'.'+name,'WORKFLOW_INPUT_MISSING');if(inputs[name]!==undefined&&definition.type&&!matchesType(inputs[name],definition.type))throw fail('Tipo inválido em tempo de execução: '+id+'.'+name,'WORKFLOW_INPUT_TYPE');}
          const value=await spec.execute({node,inputs,context,signal});
          if(signal?.aborted)throw fail('Execução cancelada.','WORKFLOW_CANCELLED');
          const normalized=value&&typeof value==='object'&&!Array.isArray(value)?value:{value};
          for (const port of spec.outputs||[]) {
            if (!Object.prototype.hasOwnProperty.call(normalized,port)) throw fail('O nó '+id+' não produziu a saída declarada '+port+'.','WORKFLOW_OUTPUT_MISSING');
            const declaredType=spec.outputTypes?.[port];
            if (declaredType && !matchesType(normalized[port],declaredType)) throw fail('Tipo inválido na saída '+id+'.'+port+'; esperado '+declaredType+'.','WORKFLOW_OUTPUT_TYPE');
          }
          results.set(id,normalized);
          onNodeState({nodeId:id,status:'succeeded'});
        }catch(error){
          onNodeState({nodeId:id,status:'failed',error:String(error?.message||error)});
          throw error;
        }
      }
      const outputs={};
      for(const output of workflow.outputs||[]){
        const result=results.get(output.node);
        outputs[output.name||output.node]=result?.[output.port||'value'] ?? result?.value ?? result;
      }
      return { workflowId:workflow.id, results:Object.fromEntries(results), outputs };
    }
  };
}

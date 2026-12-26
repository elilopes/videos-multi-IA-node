/**
 * MultiAI native workflow engine, independent from external workflow runtimes.
 * Supports typed/structured contracts, architecture validation, bounded DAG concurrency,
 * per-node retry/fallback and observable node lifecycle events.
 */
import { randomUUID } from 'node:crypto';

export const WORKFLOW_FORMAT='multiai.workflow';
export const WORKFLOW_VERSION=1;
const fail=(message,code='WORKFLOW_INVALID')=>Object.assign(new Error(message),{code});
const own=(value,key)=>Object.prototype.hasOwnProperty.call(value,key);
const matchesType=(value,declared)=>{
 const types=Array.isArray(declared)?declared:[declared];
 return types.some(type=>type==='any'||(type==='null'?value===null:type==='array'?Array.isArray(value):type==='object'?value!==null&&typeof value==='object'&&!Array.isArray(value):type==='number'?typeof value==='number'&&Number.isFinite(value):type==='integer'?Number.isSafeInteger(value):typeof value===type));
};
function schemaErrors(value,schema,pathName,errors){
 if(!schema||typeof schema!=='object')return;
 const type=schema.type;
 if(type&&!matchesType(value,type)){errors.push(pathName+' deve ser '+(Array.isArray(type)?type.join('|'):type)+'.');return;}
 if(schema.enum&&!schema.enum.some(item=>Object.is(item,value)))errors.push(pathName+' deve ser um dos valores permitidos.');
 if(typeof value==='number'){
  if(schema.minimum!==undefined&&value<schema.minimum)errors.push(pathName+' abaixo do mínimo '+schema.minimum+'.');
  if(schema.maximum!==undefined&&value>schema.maximum)errors.push(pathName+' acima do máximo '+schema.maximum+'.');
  if(schema.multipleOf&&Math.abs(value/schema.multipleOf-Math.round(value/schema.multipleOf))>1e-8)errors.push(pathName+' deve ser múltiplo de '+schema.multipleOf+'.');
 }
 if(typeof value==='string'){
  if(schema.minLength!==undefined&&value.length<schema.minLength)errors.push(pathName+' é curto demais.');
  if(schema.maxLength!==undefined&&value.length>schema.maxLength)errors.push(pathName+' é longo demais.');
  if(schema.pattern){try{if(!(new RegExp(schema.pattern)).test(value))errors.push(pathName+' possui formato inválido.');}catch{errors.push('Schema contém expressão regular inválida em '+pathName+'.');}}
 }
 if(Array.isArray(value)){
  if(schema.minItems!==undefined&&value.length<schema.minItems)errors.push(pathName+' possui poucos itens.');
  if(schema.maxItems!==undefined&&value.length>schema.maxItems)errors.push(pathName+' excede o limite de itens.');
  if(schema.items)value.forEach((item,index)=>schemaErrors(item,schema.items,pathName+'['+index+']',errors));
 }
 if(value&&typeof value==='object'&&!Array.isArray(value)){
  for(const key of schema.required||[])if(!own(value,key))errors.push(pathName+'.'+key+' é obrigatório.');
  for(const [key,child] of Object.entries(schema.properties||{}))if(own(value,key))schemaErrors(value[key],child,pathName+'.'+key,errors);
  if(schema.additionalProperties===false){for(const key of Object.keys(value))if(!own(schema.properties||{},key))errors.push(pathName+'.'+key+' não é permitido.');}
  else if(schema.additionalProperties&&typeof schema.additionalProperties==='object'){for(const [key,child] of Object.entries(value))if(!own(schema.properties||{},key))schemaErrors(child,schema.additionalProperties,pathName+'.'+key,errors);}
 }
}
export function createWorkflow({id=randomUUID(),name='Untitled workflow',nodes=[],edges=[],outputs=[]}={}){
 return {format:WORKFLOW_FORMAT,version:WORKFLOW_VERSION,id,name,nodes,edges,outputs};
}
export function topologicalOrder(workflow){
 const nodes=workflow.nodes||[],incoming=new Map(nodes.map(n=>[n.id,0])),outgoing=new Map(nodes.map(n=>[n.id,[]]));
 for(const edge of workflow.edges||[]){if(!incoming.has(edge.from?.node)||!incoming.has(edge.to?.node))throw fail('Conexão referencia nó inexistente.');incoming.set(edge.to.node,incoming.get(edge.to.node)+1);outgoing.get(edge.from.node).push(edge.to.node);}
 const queue=nodes.filter(n=>incoming.get(n.id)===0).map(n=>n.id),ordered=[];
 while(queue.length){const id=queue.shift();ordered.push(id);for(const next of outgoing.get(id)){incoming.set(next,incoming.get(next)-1);if(incoming.get(next)===0)queue.push(next);}}
 if(ordered.length!==nodes.length)throw fail('Workflow contém ciclo; a execução exige um grafo acíclico.','WORKFLOW_CYCLE');
 return ordered;
}
export function validateWorkflow(workflow,{nodeTypes}={}){
 const errors=[];
 if(!workflow||typeof workflow!=='object'||Array.isArray(workflow))return {valid:false,errors:['Workflow precisa ser um objeto.']};
 if(workflow.format!==WORKFLOW_FORMAT)errors.push('Formato de workflow não reconhecido.');
 if(workflow.version!==WORKFLOW_VERSION)errors.push('Versão de workflow não suportada: '+String(workflow.version));
 if(!Array.isArray(workflow.nodes)||!Array.isArray(workflow.edges)||!Array.isArray(workflow.outputs))errors.push('nodes, edges e outputs precisam ser arrays.');
 const nodes=Array.isArray(workflow.nodes)?workflow.nodes:[],edges=Array.isArray(workflow.edges)?workflow.edges:[],ids=new Set();
 for(const node of nodes){
  if(!node||typeof node!=='object'||! /^[A-Za-z0-9_-]{1,128}$/.test(String(node.id||''))){errors.push('Nó com identificador inválido.');continue;}
  if(ids.has(node.id))errors.push('Identificador de nó duplicado: '+node.id);ids.add(node.id);
  if(typeof node.type!=='string'||!node.type.trim())errors.push('Nó '+node.id+' sem tipo.');
  if(node.inputs!==undefined&&(!node.inputs||typeof node.inputs!=='object'||Array.isArray(node.inputs)))errors.push('Entradas do nó '+node.id+' precisam ser um objeto.');
  if(node.status==='unsupported'||node.executable===false)continue;
  const spec=nodeTypes?.[node.type];if(nodeTypes&&!spec)errors.push('Tipo de nó não registrado: '+node.type);if(spec&&!spec.execute)errors.push('Tipo de nó sem executor: '+node.type);
  const configured=node.inputs&&typeof node.inputs==='object'&&!Array.isArray(node.inputs)?node.inputs:{};
  for(const [name,definition] of Object.entries(spec?.inputs||{})){
   const connected=edges.some(edge=>edge?.to?.node===node.id&&edge?.to?.port===name);
   if(definition.required&&configured[name]===undefined&&!connected)errors.push('Entrada obrigatória ausente: '+node.id+'.'+name);
   if(configured[name]!==undefined&&definition.type&&!matchesType(configured[name],definition.type))errors.push('Tipo inválido na entrada '+node.id+'.'+name+'; esperado '+(Array.isArray(definition.type)?definition.type.join('|'):definition.type)+'.');
   if(configured[name]!==undefined&&definition.schema)schemaErrors(configured[name],definition.schema,node.id+'.'+name,errors);
  }
  if(spec?.inputSchemas)for(const [name,schema] of Object.entries(spec.inputSchemas))if(configured[name]!==undefined)schemaErrors(configured[name],schema,node.id+'.'+name,errors);
  if(typeof spec?.validateInputs==='function'){try{const result=spec.validateInputs({node,inputs:configured,edges,phase:'static'});if(Array.isArray(result))errors.push(...result.map(message=>node.id+': '+message));}catch(error){errors.push(node.id+': '+String(error?.message||error));}}
 }
 const edgeIds=new Set(),targetPorts=new Set();
 for(const edge of edges){
  if(!edge||typeof edge!=='object'||!edge.from||!edge.to||!ids.has(edge.from.node)||!ids.has(edge.to.node)||typeof edge.from.port!=='string'||!edge.from.port||typeof edge.to.port!=='string'||!edge.to.port){errors.push('Conexão malformada ou referencia nó/porta inexistente.');continue;}
  const key=String(edge.id||[edge.from.node,edge.from.port,edge.to.node,edge.to.port].join(':'));if(edgeIds.has(key))errors.push('Conexão duplicada: '+key);edgeIds.add(key);
  const targetKey=edge.to.node+'\0'+edge.to.port;if(targetPorts.has(targetKey))errors.push('Mais de uma conexão alimenta a mesma porta: '+edge.to.node+'.'+edge.to.port);targetPorts.add(targetKey);
  if(edge.from.node===edge.to.node)errors.push('Conexão de um nó para ele mesmo não é permitida: '+edge.from.node);
  const source=nodes.find(item=>item.id===edge.from.node),target=nodes.find(item=>item.id===edge.to.node),sourceSpec=nodeTypes?.[source?.type],targetSpec=nodeTypes?.[target?.type];
  if(source?.status!=='unsupported'&&source?.executable!==false&&sourceSpec?.outputs&&!sourceSpec.outputs.includes(edge.from.port))errors.push('Porta de saída inexistente: '+source.id+'.'+edge.from.port);
  if(target?.status!=='unsupported'&&target?.executable!==false&&targetSpec?.inputs&&!own(targetSpec.inputs,edge.to.port))errors.push('Porta de entrada inexistente: '+target.id+'.'+edge.to.port);
  const fromType=sourceSpec?.outputTypes?.[edge.from.port],toType=targetSpec?.inputs?.[edge.to.port]?.type;
  if(fromType&&toType){const accepted=Array.isArray(toType)?toType:[toType];if(fromType!=='any'&&!accepted.includes('any')&&!accepted.includes(fromType))errors.push('Tipos incompatíveis na conexão '+source.id+'.'+edge.from.port+' ('+fromType+') → '+target.id+'.'+edge.to.port+' ('+accepted.join('|')+').');}
 }
 const names=new Set();
 for(const output of Array.isArray(workflow.outputs)?workflow.outputs:[]){
  if(!output||typeof output!=='object'||Array.isArray(output)){errors.push('Descritor de saída inválido.');continue;}
  if(typeof output.node!=='string'||!ids.has(output.node))errors.push('Saída referencia nó inexistente.');
  if(output.port!==undefined&&(typeof output.port!=='string'||!output.port.trim()))errors.push('Porta de saída do workflow inválida.');
  if(output.name!==undefined&&(typeof output.name!=='string'||!output.name.trim()))errors.push('Nome de saída do workflow inválido.');
  const name=String(output.name||output.node||'');if(names.has(name))errors.push('Nome de saída duplicado: '+name);names.add(name);
  const node=nodes.find(item=>item.id===output.node),spec=nodeTypes?.[node?.type];if(node?.status!=='unsupported'&&node?.executable!==false&&spec?.outputs&&!spec.outputs.includes(String(output.port||'value')))errors.push('Porta de saída do workflow inexistente: '+node.id+'.'+String(output.port||'value'));
 }
 try{topologicalOrder(workflow);}catch(error){errors.push(error.message);}
 return {valid:errors.length===0,errors};
}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export function createWorkflowEngine({nodeTypes={},onNodeState=()=>{},signal,maxConcurrency=4,retryDelayMs=150}={}){
 const emit=event=>{try{onNodeState(event);}catch{}};
 async function executeNode(node,inputs,context,edges,results,resourceLocks){
  if(node.status==='unsupported'||node.executable===false)throw fail('Nó '+node.id+' ('+node.type+') não possui implementação nativa.','WORKFLOW_UNSUPPORTED_NODE');
  const spec=nodeTypes[node.type],group=spec.concurrencyGroup||node.concurrencyGroup||(spec.resource==='gpu'?'gpu':null);
  const invoke=async()=>{
   const attempts=Math.max(1,Math.min(6,Number(node.retry?.attempts??spec.retry?.attempts??1)||1));
   let lastError;
   for(let attempt=1;attempt<=attempts;attempt++){
    if(signal?.aborted)throw fail('Execução cancelada.','WORKFLOW_CANCELLED');
    const startedAt=Date.now();emit({nodeId:node.id,status:'running',attempt,attempts,startedAt});
    try{
     if(typeof spec.validateInputs==='function'){const problems=spec.validateInputs({node,inputs,context,edges,phase:'runtime'});if(Array.isArray(problems)&&problems.length)throw fail(problems.join(' '),'WORKFLOW_ARCHITECTURE_INVALID');}
     for(const [name,definition] of Object.entries(spec.inputs||{})){if(definition.required&&inputs[name]===undefined)throw fail('Entrada obrigatória não resolvida em tempo de execução: '+node.id+'.'+name,'WORKFLOW_INPUT_MISSING');if(inputs[name]!==undefined&&definition.type&&!matchesType(inputs[name],definition.type))throw fail('Tipo inválido em tempo de execução: '+node.id+'.'+name,'WORKFLOW_INPUT_TYPE');if(inputs[name]!==undefined&&definition.schema){const problems=[];schemaErrors(inputs[name],definition.schema,node.id+'.'+name,problems);if(problems.length)throw fail(problems.join(' '),'WORKFLOW_CONTRACT_INVALID');}}if(spec.inputSchemas)for(const [name,schema] of Object.entries(spec.inputSchemas))if(inputs[name]!==undefined){const problems=[];schemaErrors(inputs[name],schema,node.id+'.'+name,problems);if(problems.length)throw fail(problems.join(' '),'WORKFLOW_CONTRACT_INVALID');}
     const value=await spec.execute({node,inputs,context,signal,attempt,edges,results});
     if(signal?.aborted)throw fail('Execução cancelada.','WORKFLOW_CANCELLED');
     const normalized=value&&typeof value==='object'&&!Array.isArray(value)?value:{value};
     for(const port of spec.outputs||[]){if(!own(normalized,port))throw fail('O nó '+node.id+' não produziu a saída declarada '+port+'.','WORKFLOW_OUTPUT_MISSING');const type=spec.outputTypes?.[port];if(type&&!matchesType(normalized[port],type))throw fail('Tipo inválido na saída '+node.id+'.'+port+'; esperado '+type+'.','WORKFLOW_OUTPUT_TYPE');}
     emit({nodeId:node.id,status:'succeeded',attempt,attempts,durationMs:Date.now()-startedAt});return normalized;
    }catch(error){
     lastError=error;emit({nodeId:node.id,status:'retrying',attempt,attempts,error:String(error?.message||error)});
     if(error?.code==='WORKFLOW_CANCELLED'||attempt===attempts)break;
     const base=Number(node.retry?.delayMs??spec.retry?.delayMs??retryDelayMs);await delay(Math.min(5000,Math.max(0,base)*Math.pow(2,attempt-1)));
    }
   }
   if(node.onError==='continue'&&node.fallback&&typeof node.fallback==='object'){for(const port of spec.outputs||[])if(!own(node.fallback,port))throw Object.assign(lastError||fail('Falha desconhecida no nó.'),{nodeId:node.id});for(const port of spec.outputs||[]){const type=spec.outputTypes?.[port];if(type&&!matchesType(node.fallback[port],type))throw Object.assign(lastError||fail('Fallback possui tipo incompatível.'),{nodeId:node.id});}emit({nodeId:node.id,status:'recovered',error:String(lastError?.message||lastError)});return node.fallback;}
   emit({nodeId:node.id,status:'failed',error:String(lastError?.message||lastError)});throw Object.assign(lastError||fail('Falha desconhecida no nó.'),{nodeId:node.id});
  };
  if(!group)return invoke();
  const previous=resourceLocks.get(group)||Promise.resolve();let release;const current=new Promise(resolve=>{release=resolve;});const chain=previous.then(()=>current);resourceLocks.set(group,chain);await previous;
  try{return await invoke();}finally{release();if(resourceLocks.get(group)===chain)resourceLocks.delete(group);}
 }
 return {async execute(workflow,context={}){
  const validation=validateWorkflow(workflow,{nodeTypes});if(!validation.valid)throw fail(validation.errors.join(' '));
  const byId=new Map(workflow.nodes.map(node=>[node.id,node])),incoming=new Map(workflow.nodes.map(node=>[node.id,0])),dependents=new Map(workflow.nodes.map(node=>[node.id,[]]));
  for(const edge of workflow.edges||[]){incoming.set(edge.to.node,incoming.get(edge.to.node)+1);dependents.get(edge.from.node).push(edge.to.node);}
  const results=new Map(),pending=new Set(workflow.nodes.map(node=>node.id)),locks=new Map(),limit=Math.max(1,Math.min(32,Math.floor(Number(maxConcurrency)||1)));
  while(pending.size){
   if(signal?.aborted)throw fail('Execução cancelada.','WORKFLOW_CANCELLED');
   const ready=[...pending].filter(id=>incoming.get(id)===0);if(!ready.length)throw fail('Não foi possível agendar os nós restantes.','WORKFLOW_CYCLE');
   const batch=ready.slice(0,limit);
   const completed=await Promise.all(batch.map(async id=>{
    const node=byId.get(id),inputs={...(node.inputs||{})};
    for(const edge of (workflow.edges||[]).filter(item=>item.to.node===id)){const source=results.get(edge.from.node);if(!source||!own(source,edge.from.port))throw fail('O nó '+edge.from.node+' não produziu a porta conectada '+edge.from.port+'.','WORKFLOW_OUTPUT_MISSING');inputs[edge.to.port]=source[edge.from.port];}
    const value=await executeNode(node,inputs,context,workflow.edges||[],results,locks);return [id,value];
   }));
   for(const [id,value] of completed){results.set(id,value);pending.delete(id);for(const next of dependents.get(id))incoming.set(next,incoming.get(next)-1);}
  }
  const outputs={};for(const output of workflow.outputs||[]){const result=results.get(output.node);outputs[output.name||output.node]=result?.[output.port||'value']??result?.value??result;}
  return {workflowId:workflow.id,results:Object.fromEntries(results),outputs};
 }};
}

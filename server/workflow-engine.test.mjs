import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkflow, createWorkflowEngine, validateWorkflow, topologicalOrder } from './workflow-engine.mjs';
import { convertWorkflowForImport } from './workflow-import.mjs';
import { createNativeNodeLibrary } from './native-node-library.mjs';

test('workflow engine executes native nodes in dependency order',async()=>{
 const seen=[];
 const workflow=createWorkflow({nodes:[{id:'a',type:'test.source',inputs:{value:4}},{id:'b',type:'test.double'}],edges:[{from:{node:'a',port:'value'},to:{node:'b',port:'value'}}],outputs:[{name:'result',node:'b',port:'value'}]});
 const engine=createWorkflowEngine({nodeTypes:{'test.source':{execute:({node})=>({value:node.inputs.value})},'test.double':{execute:({inputs})=>({value:inputs.value*2})},}});
 const result=await engine.execute(workflow);
 assert.equal(result.outputs.result,8);
 assert.deepEqual(seen,[]);
});
test('workflow validator rejects cycles and duplicate ids',()=>{
 const cyclic=createWorkflow({nodes:[{id:'a',type:'x'},{id:'b',type:'x'}],edges:[{from:{node:'a',port:'v'},to:{node:'b',port:'v'}},{from:{node:'b',port:'v'},to:{node:'a',port:'v'}}]});
 assert.throws(()=>topologicalOrder(cyclic),/ciclo/);
 const duplicate=createWorkflow({nodes:[{id:'a',type:'x'},{id:'a',type:'x'}]});
 assert.equal(validateWorkflow(duplicate).valid,false);
});
test('workflow JSON graph activates only source nodes with registered native adapters',()=>{
 const nodeTypes=createNativeNodeLibrary().nodeTypes;
 const {workflow,report}=convertWorkflowForImport({nodes:[
  {id:1,type:'LoadImage',inputs:{image:'input.png'},outputs:[{name:'IMAGE'}]},
  {id:2,type:'ImageScale',inputs:{image:['1',0],width:512,height:512},outputs:[{name:'IMAGE'}]},
  {id:3,type:'CustomNodeFoo',inputs:{image:['2',0]}}
 ],links:[[7,1,0,2,0],[8,2,0,3,0]]},{nodeTypes});
 assert.equal(workflow.format,'multiai.workflow');
 assert.equal(workflow.nodes[0].type,'image.load');
 assert.equal(workflow.nodes[0].executable,undefined);
 assert.equal(workflow.nodes[0].inputs.path,'input.png');
 assert.equal(workflow.nodes[1].type,'image.transform');
 assert.equal(workflow.nodes[1].executable,undefined);
 assert.equal(workflow.edges.length,1);
 assert.deepEqual(workflow.edges[0],{id:'7',from:{node:'1',port:'image'},to:{node:'2',port:'image'}});
 assert.equal(workflow.nodes[2].executable,false);
 assert.equal(report.converted,2);
 assert.equal(report.canExecute,false);
 assert.ok(report.unsupported.some(node=>node.sourceType==='CustomNodeFoo'));
 assert.equal(validateWorkflow(workflow,{nodeTypes}).valid,true);
});
test('workflow API prompt import maps widget names and connection ports to native contracts',()=>{
 const nodeTypes=createNativeNodeLibrary().nodeTypes;
 const {workflow,report}=convertWorkflowForImport({prompt:{
  '1':{class_type:'LoadImage',inputs:{image:'x.png'}},
  '2':{class_type:'ImageScale',inputs:{image:['1',0],width:640,height:384}}
 }},{nodeTypes});
 assert.equal(workflow.edges.length,1);
 assert.deepEqual(workflow.edges[0].from,{node:'1',port:'image'});
 assert.deepEqual(workflow.edges[0].to,{node:'2',port:'image'});
 assert.equal(workflow.nodes[1].inputs.width,640);
 assert.equal(workflow.nodes[1].inputs.height,384);
 assert.equal(report.converted,2);
 assert.equal(report.canExecute,true);
 assert.equal(validateWorkflow(workflow,{nodeTypes}).valid,true);
});
test('adapted imported nodes execute through the native workflow engine',async()=>{
 const nodeTypes=createNativeNodeLibrary().nodeTypes;
 const {workflow,report}=convertWorkflowForImport({nodes:[
  {id:9,type:'CLIPTextEncode',inputs:{text:'A cinematic ocean at sunset'},outputs:[{name:'CONDITIONING'}]}
 ]},{nodeTypes});
 assert.equal(report.canExecute,true);
 assert.equal(workflow.nodes[0].executable,undefined);
 const result=await createWorkflowEngine({nodeTypes}).execute(workflow);
 assert.equal(result.results['9'].prompt,'A cinematic ocean at sunset');
});
test('importer blocks a known node when the requested source output has no native equivalent',()=>{
 const nodeTypes=createNativeNodeLibrary().nodeTypes;
 const {workflow,report}=convertWorkflowForImport({nodes:[
  {id:1,type:'CheckpointLoaderSimple',inputs:{ckpt_name:'models/base.safetensors'},outputs:[{name:'MODEL'},{name:'CLIP'},{name:'VAE'}]},
  {id:2,type:'CLIPTextEncode',inputs:{text:'cinematic'},outputs:[{name:'CONDITIONING'}]}
 ],links:[[1,1,1,2,0]]},{nodeTypes});
 assert.equal(workflow.edges.length,0);
 assert.equal(workflow.nodes[0].executable,false);
 assert.equal(workflow.nodes[1].executable,false);
 assert.equal(report.canExecute,false);
 assert.ok(report.unsupported.every(node=>node.reason));
});
test('graph JSON widget arrays are reconstructed and mapped to native input names',()=>{
 const nodeTypes=createNativeNodeLibrary().nodeTypes;
 const {workflow}=convertWorkflowForImport({nodes:[
  {id:1,type:'LoadImage',inputs:[{name:'image',type:'STRING',widget:{name:'image'}}],outputs:[{name:'IMAGE'}],widgets_values:['refs/portrait.png']}
 ]},{nodeTypes});
 assert.equal(workflow.nodes[0].type,'image.load');
 assert.equal(workflow.nodes[0].inputs.path,'refs/portrait.png');
 assert.equal(workflow.nodes[0].executable,undefined);
});
test('engine refuses unknown or unsupported nodes instead of silently skipping',async()=>{
 const workflow=createWorkflow({nodes:[{id:'legacy',type:'import.unsupported',status:'unsupported',executable:false}]});
 const engine=createWorkflowEngine();
 await assert.rejects(()=>engine.execute(workflow),/não possui implementação nativa/);
});

test('workflow validator checks declared ports and required typed inputs',()=>{
 const nodeTypes={
  'test.source':{outputs:['value'],execute:()=>({value:'x'})},
  'test.target':{inputs:{prompt:{type:'string',required:true}},execute:()=>({value:'ok'})}
 };
 const missing=createWorkflow({nodes:[{id:'a',type:'test.source'},{id:'b',type:'test.target'}]});
 assert.equal(validateWorkflow(missing,{nodeTypes}).valid,false);
 const valid=createWorkflow({nodes:[{id:'a',type:'test.source'},{id:'b',type:'test.target'}],edges:[{from:{node:'a',port:'value'},to:{node:'b',port:'prompt'}}]});
 assert.equal(validateWorkflow(valid,{nodeTypes}).valid,true);
 const invalid=createWorkflow({nodes:[{id:'a',type:'test.source'},{id:'b',type:'test.target'}],edges:[{from:{node:'a',port:'missing'},to:{node:'b',port:'prompt'}}]});
 assert.equal(validateWorkflow(invalid,{nodeTypes}).valid,false);
});


test('workflow validator rejects incompatible typed edges',()=>{
 const nodeTypes={
  'test.number':{outputs:['value'],outputTypes:{value:'number'},execute:()=>({value:1})},
  'test.text':{inputs:{prompt:{type:'string',required:true}},execute:()=>({value:'ok'})}
 };
 const workflow=createWorkflow({nodes:[{id:'source',type:'test.number'},{id:'target',type:'test.text'}],edges:[{from:{node:'source',port:'value'},to:{node:'target',port:'prompt'}}]});
 const result=validateWorkflow(workflow,{nodeTypes});
 assert.equal(result.valid,false);
 assert.ok(result.errors.some(message=>message.includes('Tipos incompatíveis')));
});

test('validator safely rejects malformed edges and duplicate target connections',()=>{
 const malformed=createWorkflow({nodes:[{id:'a',type:'x'}],edges:[null,{from:{node:'a',port:'value'}}]});
 assert.equal(validateWorkflow(malformed).valid,false);
 const duplicate=createWorkflow({nodes:[{id:'a',type:'x'},{id:'b',type:'x'},{id:'c',type:'x'}],edges:[
  {from:{node:'a',port:'value'},to:{node:'c',port:'input'}},
  {from:{node:'b',port:'value'},to:{node:'c',port:'input'}}
 ]});
 assert.equal(validateWorkflow(duplicate).valid,false);
});
test('runtime enforces union, array and connected output contracts',async()=>{
 const nodeTypes={
  'test.source':{outputs:['value'],outputTypes:{value:'array'},execute:()=>({value:[]})},
  'test.target':{inputs:{value:{type:['string','array'],required:true}},outputs:['result'],execute:({inputs})=>({result:inputs.value.length})}
 };
 const workflow=createWorkflow({nodes:[{id:'a',type:'test.source'},{id:'b',type:'test.target'}],edges:[{from:{node:'a',port:'value'},to:{node:'b',port:'value'}}],outputs:[{node:'b',port:'result'}]});
 const result=await createWorkflowEngine({nodeTypes}).execute(workflow);
 assert.equal(result.outputs.b,0);
 const bad=createWorkflow({nodes:[{id:'a',type:'test.source'},{id:'b',type:'test.target'}],edges:[{from:{node:'a',port:'missing'},to:{node:'b',port:'value'}}]});
 assert.equal(validateWorkflow(bad,{nodeTypes}).valid,false);
});
test('runtime does not substitute a missing named output with generic value',async()=>{
 const nodeTypes={'test.source':{outputs:['value'],execute:()=>({value:1})},'test.target':{inputs:{data:{required:true}},execute:({inputs})=>({value:inputs.data})}};
 const workflow=createWorkflow({nodes:[{id:'a',type:'test.source'},{id:'b',type:'test.target'}],edges:[{from:{node:'a',port:'other'},to:{node:'b',port:'data'}}]});
 await assert.rejects(()=>createWorkflowEngine({nodeTypes}).execute(workflow),/Porta de saída inexistente/);
});

test('typed contracts reject non-finite numbers and invalid workflow output descriptors',()=>{
 const nodeTypes={'test.number':{inputs:{value:{type:'number'}},outputs:['result'],outputTypes:{result:'number'},execute:({inputs})=>({result:inputs.value})}};
 const nonFinite=createWorkflow({nodes:[{id:'a',type:'test.number',inputs:{value:Number.NaN}}]});
 assert.equal(validateWorkflow(nonFinite,{nodeTypes}).valid,false);
 const badOutput=createWorkflow({nodes:[{id:'a',type:'test.number',inputs:{value:2}}],outputs:[{node:'a',port:42,name:'result'}]});
 assert.equal(validateWorkflow(badOutput,{nodeTypes}).valid,false);
});

test('runtime rejects nodes that omit a declared output port',async()=>{
 const nodeTypes={'test.bad':{outputs:['video'],execute:()=>({value:'wrong-port'})}};
 const workflow=createWorkflow({nodes:[{id:'a',type:'test.bad'}],outputs:[{node:'a',port:'video'}]});
 await assert.rejects(()=>createWorkflowEngine({nodeTypes}).execute(workflow),error=>error.code==='WORKFLOW_OUTPUT_MISSING');
});


test('workflow engine runs independent nodes concurrently within the configured limit',async()=>{
 let active=0,peak=0;
 const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const nodeTypes={'test.work':{outputs:['value'],execute:async({node})=>{active++;peak=Math.max(peak,active);await wait(20);active--;return {value:node.inputs.value};}}};
 const workflow=createWorkflow({nodes:[1,2,3,4].map(value=>({id:'n'+value,type:'test.work',inputs:{value}})),outputs:[{name:'last',node:'n4',port:'value'}]});
 const result=await createWorkflowEngine({nodeTypes,maxConcurrency:2}).execute(workflow);
 assert.equal(result.outputs.last,4);assert.equal(peak,2);
});
test('workflow engine retries a failed node and reports attempt lifecycle',async()=>{
 let calls=0;const events=[];
 const nodeTypes={'test.flaky':{outputs:['value'],retry:{attempts:3,delayMs:0},execute:async()=>{calls++;if(calls<2)throw new Error('temporary');return {value:'recovered'};}}};
 const workflow=createWorkflow({nodes:[{id:'retry',type:'test.flaky'}],outputs:[{node:'retry',port:'value'}]});
 const result=await createWorkflowEngine({nodeTypes,onNodeState:event=>events.push(event)}).execute(workflow);
 assert.equal(calls,2);assert.equal(result.outputs.retry,'recovered');assert.ok(events.some(event=>event.status==='retrying'));assert.ok(events.some(event=>event.status==='succeeded'&&event.attempt===2));
});
test('workflow engine applies per-node fallback after exhausted retries',async()=>{
 const nodeTypes={'test.failing':{outputs:['value'],execute:()=>{throw new Error('permanent');}}};
 const workflow=createWorkflow({nodes:[{id:'fallback',type:'test.failing',onError:'continue',fallback:{value:'safe'}}],outputs:[{name:'safe',node:'fallback',port:'value'}]});
 const result=await createWorkflowEngine({nodeTypes}).execute(workflow);
 assert.equal(result.outputs.safe,'safe');
});
test('workflow contracts validate nested arrays, required fields and numeric bounds',()=>{
 const nodeTypes={'test.structured':{inputs:{settings:{type:'object',schema:{type:'object',required:['width','layers'],properties:{width:{type:'integer',minimum:64,maximum:4096},layers:{type:'array',minItems:1,maxItems:2,items:{type:'object',required:['name'],properties:{name:{type:'string',minLength:1}}}}}}}},execute:()=>({value:true})}};
 const valid=createWorkflow({nodes:[{id:'a',type:'test.structured',inputs:{settings:{width:1024,layers:[{name:'base'}]}}}]});
 const invalid=createWorkflow({nodes:[{id:'a',type:'test.structured',inputs:{settings:{width:32,layers:[{}]}}}]});
 assert.equal(validateWorkflow(valid,{nodeTypes}).valid,true);assert.equal(validateWorkflow(invalid,{nodeTypes}).valid,false);
});


test('workflow engine serializes GPU resource groups while allowing bounded CPU work',async()=>{
 let gpuActive=0,gpuPeak=0,cpuActive=0,cpuPeak=0;
 const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const nodeTypes={
  'test.gpu':{outputs:['value'],concurrencyGroup:'gpu',execute:async()=>{gpuActive++;gpuPeak=Math.max(gpuPeak,gpuActive);await wait(15);gpuActive--;return {value:true};}},
  'test.cpu':{outputs:['value'],execute:async()=>{cpuActive++;cpuPeak=Math.max(cpuPeak,cpuActive);await wait(15);cpuActive--;return {value:true};}}
 };
 const nodes=[{id:'g1',type:'test.gpu'},{id:'g2',type:'test.gpu'},{id:'c1',type:'test.cpu'},{id:'c2',type:'test.cpu'}];
 await createWorkflowEngine({nodeTypes,maxConcurrency:4}).execute(createWorkflow({nodes}));
 assert.equal(gpuPeak,1);assert.ok(cpuPeak>=1);
});

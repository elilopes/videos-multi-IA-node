import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeComfyNodeCatalog, queryComfyNodeCatalog, diagnoseComfyWorkflowNodes, createComfyNodeCatalogService } from './comfyui-node-catalog.mjs';

const fixture={
  LoadImage:{display_name:'Load Image',category:'image',input:{required:{image:[['a.png','b.png']] }},output:['IMAGE']},
  VHS_LoadVideo:{category:'video',input:{required:{video:['STRING',{forceInput:true}]}},output:['IMAGE','INT']},
  LoadAudio:{category:'audio',input:{optional:{audio:[['x.wav'],{default:'x.wav'}]}},output:['AUDIO']},
  InpaintModelConditioning:{category:'conditioning',input:{required:{mask:['MASK'],grow_mask_by:['INT',{default:6,min:0,max:64,step:1}]}},output:['CONDITIONING']},
  UpscaleModelLoader:{category:'loaders',input:{required:{model_name:[['4x.pth']]}},output:['UPSCALE_MODEL']},
  CustomNode:{category:'custom/unknown',input:{required:{payload:['MY_CUSTOM_TYPE']}},output:['MY_CUSTOM_TYPE']},
};
test('normaliza categorias, entradas, COMBO, widgets, forceInput e tipos dinâmicos',()=>{
 const catalog=normalizeComfyNodeCatalog(fixture);
 assert.equal(catalog.total,6);assert.equal(catalog.counts.image,1);assert.equal(catalog.counts.video,1);assert.equal(catalog.counts.audio,1);assert.equal(catalog.counts.mask,1);assert.equal(catalog.counts.postprocessing,1);
 const video=catalog.nodes.find(n=>n.id==='VHS_LoadVideo');assert.equal(video.inputs[0].forceInput,true);assert.equal(video.inputs[0].widget,false);
 const combo=catalog.nodes.find(n=>n.id==='LoadAudio').inputs[0];assert.equal(combo.type,'COMBO');assert.deepEqual(combo.choices,['x.wav']);assert.equal(combo.widget,true);
 assert.equal(catalog.nodes.find(n=>n.id==='CustomNode').inputs[0].type,'MY_CUSTOM_TYPE');
});
test('filtra e pagina sem carregar catálogo inteiro',()=>{
 const catalog=normalizeComfyNodeCatalog(fixture);const page=queryComfyNodeCatalog(catalog,{search:'video',pageSize:1});
 assert.equal(page.total,1);assert.equal(page.nodes[0].id,'VHS_LoadVideo');
});
test('diagnostica classes ausentes em workflow visual e API',()=>{
 const catalog=normalizeComfyNodeCatalog(fixture);
 const visual=diagnoseComfyWorkflowNodes({nodes:[{id:1,type:'LoadImage'},{id:2,type:'MissingPackNode'}]},catalog);
 assert.equal(visual.missingCount,1);assert.equal(visual.missing[0].nodeType,'MissingPackNode');
 const api=diagnoseComfyWorkflowNodes({'1':{class_type:'MissingApiNode'}},catalog);
 assert.equal(api.format,'api');assert.equal(api.missingCount,1);
});
test('diagnostica classes ausentes dentro de definições de subgrafos',()=>{
 const catalog=normalizeComfyNodeCatalog(fixture);
 const workflow={nodes:[{id:1,type:'abc-subgraph-uuid'}],definitions:{subgraphs:[{id:'abc-subgraph-uuid',nodes:[{id:2,type:'MissingInsideSubgraph'}]}]}};
 const result=diagnoseComfyWorkflowNodes(workflow,catalog);
 assert.equal(result.missingCount,1);assert.equal(result.missing[0].nodeType,'MissingInsideSubgraph');
});
test('usa cache e inventário stale quando runtime fica indisponível',async()=>{
 let time=0,calls=0,fail=false;const service=createComfyNodeCatalogService({now:()=>time,ttlMs:10,fetchObjectInfo:async()=>{calls++;if(fail)throw new Error('offline');return fixture;}});
 await service.get();await service.get();assert.equal(calls,1);time=20;fail=true;
 const stale=await service.get();assert.equal(stale.cache.stale,true);assert.equal(stale.total,6);assert.equal(calls,2);
});

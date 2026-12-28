import test from 'node:test';
import assert from 'node:assert/strict';
import { createScriptStudioService } from './script-studio.mjs';

const openai=(payload)=>({ok:true,status:200,body:{choices:[{message:{content:JSON.stringify(payload)}}]}});
test('generates a complete screenplay through the selected provider',async()=>{
 let seen;
 const service=createScriptStudioService({callProvider:async(id,endpoint,method,body)=>{seen={id,endpoint,body};return openai({title:'A Última Luz',logline:'Uma jornada.',synopsis:'Sinopse.',characters:[],acts:[],scenes:[],fullScript:'ROTEIRO INTEGRAL'});}});
 const result=await service({task:'generate',projectId:'project_1',providerId:'openai',model:'gpt-4o-mini',idea:'Uma fotógrafa encontra uma cidade submersa.'});
 assert.equal(result.result.fullScript,'ROTEIRO INTEGRAL');
 assert.equal(seen.id,'openai');
 assert.equal(seen.endpoint,'/v1/chat/completions');
 assert.match(seen.body.messages[0].content,/roteiro completo/);
});
test('analyzes a screenplay and normalizes missing asset categories',async()=>{
 const service=createScriptStudioService({callProvider:async()=>openai({productionSummary:'Inventário',characters:[{name:'Lia'}],props:[{name:'Câmera'}],scenes:[]})});
 const result=await service({task:'analyze',projectId:'project_1',providerId:'openai',model:'gpt-4o-mini',script:'CENA 1 — INT. CASA — NOITE'});
 assert.equal(result.result.characters.length,1);
 assert.equal(result.result.props.length,1);
 for(const key of ['locations','wardrobe','vehicles','creatures','visualEffects','soundEffects','music','specialRequirements'])assert.deepEqual(result.result[key],[]);
});
test('rejects invalid task, project and oversized screenplay',async()=>{
 const service=createScriptStudioService({callProvider:async()=>{throw new Error('must not call');}});
 await assert.rejects(service({task:'other',projectId:'p'}),/Tarefa inválida/);
 await assert.rejects(service({task:'generate',projectId:'bad id',idea:'x'}),/projectId inválido/);
 await assert.rejects(service({task:'analyze',projectId:'p',script:'x'.repeat(60001)}),/60.000 caracteres/);
});

test('includes retrieved project context in the model input for screenplay generation',async()=>{
 let userInput;
 const service=createScriptStudioService({callProvider:async(_id,_endpoint,_method,body)=>{userInput=JSON.parse(body.messages[1].content);return openai({title:'Continuidade',fullScript:'ROTEIRO'});}});
 await service({task:'generate',projectId:'project_1',providerId:'openai',model:'gpt-4o-mini',idea:'Lia retorna à estação.',projectContext:'[characters] Lia: usa casaco azul.'});
 assert.match(userInput.projectContext,/casaco azul/);
});
test('includes retrieved project context in the model input for screenplay analysis',async()=>{
 let userInput;
 const service=createScriptStudioService({callProvider:async(_id,_endpoint,_method,body)=>{userInput=JSON.parse(body.messages[1].content);return openai({scenes:[]});}});
 await service({task:'analyze',projectId:'project_1',providerId:'openai',model:'gpt-4o-mini',script:'Cena 1.',projectContext:'[memories] A personagem conhece a estação.'});
 assert.match(userInput.projectContext,/conhece a estação/);
});

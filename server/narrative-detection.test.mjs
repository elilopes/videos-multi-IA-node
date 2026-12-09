import test from 'node:test';
import assert from 'node:assert/strict';
import { createNarrativeDetectionService } from './narrative-detection.mjs';

test('narrative detection keeps exact message lineage and separates temporary from permanent changes',async()=>{
 const projectData={snapshot:()=>({collections:{characters:[{id:'char_1',name:'Mara',appearance:'Cabelo castanho',bodyDescription:'Atlética',wardrobe:'Jaqueta azul',personality:'Reservada'}]}})};
 const callProvider=async(provider,endpoint,method,body)=>({ok:true,status:200,body:{choices:[{message:{content:JSON.stringify({suggestions:[
  {characterId:'char_1',summary:'Mara revela uma nova decisão.',narrativeEvents:['Mara decide proteger o irmão.'],temporaryVisualChanges:['A jaqueta está molhada nesta cena.'],permanentIdentityChanges:['Passa a usar cabelo curto permanentemente.'],proposedIdentity:{appearance:'Cabelo curto',wardrobe:'Roupa que a IA inventou',unknown:'ignorar'},confidence:0.92,evidenceMessageIds:['msg_user','fabricated'],evidence:[{messageId:'msg_user',role:'user',excerpt:'Trecho inventado pelo modelo.'},{messageId:'fabricated',role:'user',excerpt:'inexistente'}]},
  {characterId:'unknown_character',summary:'Inventado',narrativeEvents:['evento'],evidenceMessageIds:['msg_user']}
 ]})}}]}});
 const detect=createNarrativeDetectionService({callProvider,projectData});
 const result=await detect({projectId:'project_1',conversationId:'conv_1',messages:[{id:'msg_user',role:'user',content:'Mara decide proteger o irmão.'},{id:'msg_assistant',role:'assistant',content:'A decisão muda a trajetória dela.'}]});
 assert.equal(result.suggestions.length,1);
 const suggestion=result.suggestions[0];
 assert.deepEqual(suggestion.evidenceMessageIds,['msg_user']);
 assert.equal(suggestion.evidence[0].excerpt,'Mara decide proteger o irmão.');
 assert.deepEqual(suggestion.narrativeEvents,['Mara decide proteger o irmão.']);
 assert.deepEqual(suggestion.temporaryVisualChanges,['A jaqueta está molhada nesta cena.']);
 assert.deepEqual(suggestion.permanentIdentityChanges,['Passa a usar cabelo curto permanentemente.']);
 assert.deepEqual(suggestion.proposedIdentity,{appearance:'Cabelo curto',wardrobe:'Roupa que a IA inventou'});
 assert.equal(suggestion.confidence,0.92);
});

test('narrative detection ignores unsupported suggestions without source message evidence',async()=>{
 const projectData={snapshot:()=>({collections:{characters:[{id:'char_1',name:'Mara'}]}})};
 const callProvider=async()=>({ok:true,status:200,body:{choices:[{message:{content:JSON.stringify({suggestions:[{characterId:'char_1',summary:'Sem fonte',narrativeEvents:['evento'],evidenceMessageIds:['missing']}]})}}]}});
 const detect=createNarrativeDetectionService({callProvider,projectData});
 const result=await detect({projectId:'project_1',messages:[{id:'source_1',role:'user',content:'Texto original.'}]});
 assert.equal(result.suggestions.length,0);
});

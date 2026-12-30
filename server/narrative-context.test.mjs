import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNarrativeContext, validateEnvironment } from './narrative-context.mjs';
test('builds character context from approved character fields and scene cast',()=>{const result=buildNarrativeContext({projectId:'p',collections:{scenes:[{id:'s',title:'Noite na estação',characterIds:['c']}],characters:[{id:'c',name:'Lia',visualIdentity:'Cabelo curto',bodyDescription:'Atlética',wardrobe:'Casaco azul',personality:'Corajosa',behavior:'Observadora',evolution:'Confia em Rui',continuityNotes:'Ferimento no braço já tratado'}]}},{sceneId:'s'});assert.match(result.promptAppendix,/Evolução narrativa aprovada: Confia em Rui/);assert.match(result.promptAppendix,/Corpo e proporções: Atlética/);assert.equal(result.characters.length,1);});
test('automatically matches persistent environment and keeps approved state only',()=>{const result=buildNarrativeContext({projectId:'p',collections:{scenes:[{id:'s',title:'Interior da estação ferroviária antiga'}],environments:[{id:'e',name:'Estação ferroviária antiga',architecturalDescription:'Estrutura de ferro e tijolos',geographicDescription:'Centro da cidade',lighting:'Lâmpadas amarelas',weather:'Chuva',currentState:'Janela quebrada',permanentObjects:[{name:'Relógio',position:'parede norte',status:'present'}],approvedStateUpdates:[{id:'a',approved:true,state:'Relógio parado'},{id:'b',approved:false,state:'Incêndio'}]}]}},{sceneId:'s'});assert.equal(result.environment.id,'e');assert.equal(result.environment.approvedStateUpdates.length,1);assert.match(result.promptAppendix,/parede norte/);});
test('validates environment reference and persistent objects',()=>{const env=validateEnvironment({id:'e',name:'Casa',architecturalDescription:'Casa térrea',permanentObjects:[{name:'Mesa',position:'centro'}]},'p');assert.equal(env.projectId,'p');assert.equal(env.permanentObjects[0].status,'present');assert.throws(()=>validateEnvironment({id:'e',name:'Casa',referenceImage:'not-an-image'},'p'),/Imagem de referência inválida/);});

test('external context can omit continuity and reference images unless explicitly enabled',()=>{
 const snapshot={projectId:'p',collections:{scenes:[{id:'s',title:'Cena',characterIds:['c']}],characters:[{id:'c',name:'Lia',evolution:'Evolução aprovada',continuityNotes:'Cicatriz no braço',referenceImage:'data:image/png;base64,AAAA',referenceImages:['data:image/webp;base64,AAAA']}],environments:[{id:'e',name:'Casa',referenceImage:'data:image/jpeg;base64,AAAA',approvedStateUpdates:[{id:'u',approved:true,state:'Porta quebrada'}]}]}};
 const safe=buildNarrativeContext(snapshot,{sceneId:'s',environmentId:'e',includeContinuity:false,includeReferenceImages:false});
 assert.equal(safe.characters[0].approvedNarrativeEvolution,'');
 assert.equal(safe.characters[0].approvedContinuityNotes,'');
 assert.equal(safe.environment.approvedStateUpdates.length,0);
 assert.equal(safe.environment.permanentObjects.length,0);
 assert.equal(safe.environment.currentState,'');
 assert.equal(safe.characters[0].referenceImage,null);
 assert.equal(safe.environment.referenceImage,null);
 assert.equal(safe.referenceImages.characters.length,0);
 assert.equal(safe.referenceImages.environment.length,0);
 const opted=buildNarrativeContext(snapshot,{sceneId:'s',environmentId:'e',includeContinuity:true,includeReferenceImages:true});
 assert.equal(opted.characters[0].approvedNarrativeEvolution,'Evolução aprovada');
 assert.equal(opted.environment.approvedStateUpdates.length,1);
 assert.equal(opted.referenceImages.characters.length,2);
 assert.equal(opted.referenceImages.environment.length,1);
});
test('internal context callers retain continuity and image defaults',()=>{
 const result=buildNarrativeContext({projectId:'p',collections:{characters:[{id:'c',name:'Lia',evolution:'Evolução interna',referenceImage:'data:image/png;base64,AAAA'}]}},{characterIds:['c']});
 assert.equal(result.characters[0].approvedNarrativeEvolution,'Evolução interna');
 assert.equal(result.characters[0].referenceImage,'data:image/png;base64,AAAA');
});

test('uses only an explicitly linked previous-scene last frame for visual continuity',()=>{
 const frame='data:image/png;base64,AAAA';
 const snapshot={projectId:'p',collections:{
  scenes:[
   {id:'previous',title:'Cena anterior',lastFrameImage:frame,lastFrameCapturedAt:'2026-12-27T10:00:00.000Z'},
   {id:'current',title:'Cena atual',continuitySourceSceneId:'previous',characterIds:['c']},
   {id:'unrelated',title:'Cena sem vínculo',lastFrameImage:'data:image/png;base64,BBBB',lastFrameCapturedAt:'2026-12-27T12:00:00.000Z'}
  ],
  characters:[{id:'c',name:'Lia'}],
  characterVersions:[{id:'v1',characterId:'c',version:2,changeType:'narrative',title:'Lia confiou em Rui',createdAt:'2026-12-27T11:00:00.000Z'}]
 }};
 const result=buildNarrativeContext(snapshot,{sceneId:'current'});
 assert.equal(result.referenceImages.sceneContinuity[0].dataUrl,frame);
 assert.equal(result.referenceImages.sceneContinuity[0].sourceSceneId,'previous');
 assert.equal(result.characters[0].versionHistory[0].title,'Lia confiou em Rui');
 assert.match(result.promptAppendix,/Histórico de alterações aprovadas: v2 Lia confiou em Rui/);
 assert.equal(result.capabilities.temporalImageConditioningAvailable,true);
 const without=buildNarrativeContext(snapshot,{sceneId:'current',includeReferenceImages:false});
 assert.equal(without.referenceImages.sceneContinuity.length,0);
});

test('includes approved temporary visual changes without rewriting permanent identity',()=>{
 const result=buildNarrativeContext({projectId:'p',collections:{characters:[{id:'c',name:'Lia',appearance:'Cabelo curto',wardrobe:'Casaco azul',temporaryVisualChanges:'Molhada pela chuva'}]}},{characterIds:['c']});
 assert.equal(result.characters[0].temporaryVisualChanges,'Molhada pela chuva');
 assert.match(result.promptAppendix,/Alterações visuais temporárias aprovadas: Molhada pela chuva/);
 assert.equal(result.characters[0].appearance,'Cabelo curto');
 assert.equal(result.characters[0].wardrobe,'Casaco azul');
});

test('includes confirmed project reference analysis and rejects invalid reference images with diagnostics',()=>{
 const projectImg='data:image/png;base64,AAAA';
 const result=buildNarrativeContext({
  projectId:'p',
  collections:{
   projects:[{id:'p',title:'Noite',referenceImage:projectImg,referenceImageAnalysis:'Luz fria neon com neblina leve.'}],
   characters:[{id:'c',name:'Lia',appearance:'Olhos verdes',referenceImage:'bad-image-url'}],
  },
 },{characterIds:['c']});
 assert.equal(result.referenceImages.project.length,1);
 assert.equal(result.referenceImages.project[0].dataUrl,projectImg);
 assert.match(result.promptAppendix,/ESTILO VISUAL DO PROJETO \(REFERÊNCIA CONFIRMADA\)/);
 assert.match(result.promptAppendix,/Luz fria neon/);
 assert.equal(result.referenceValidation.rejectedCount,1);
 assert.equal(result.characters[0].referenceImage,null);
 assert.equal(result.identityReadiness[0].status,'incomplete');
 assert.ok(result.identityReadiness[0].missingFields.includes('referenceImage'));
});


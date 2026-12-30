import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareProviderContinuity, getProviderReferenceCapability } from './provider-continuity.mjs';
const image='data:image/png;base64,AAAA';
const context={promptAppendix:'Personagem: Lia; ambiente: estação',characters:[{id:'c'}],environment:{id:'e'},referenceImages:{characters:[{characterId:'c',dataUrl:image}],environment:[]}};
test('adds approved narrative text and image refs to Kling 4',()=>{const out=prepareProviderContinuity({providerId:'kling',model:'kling-4.0',prompt:'Cena',mode:'image-to-video'},context);assert.match(out.prompt,/CONTINUIDADE NARRATIVA APROVADA/);assert.equal(out.referenceImages.length,1);assert.equal(out.continuityReport.referenceImagesApplied,1);});
test('does not send unsupported reference images to Runway text-to-video',()=>{const out=prepareProviderContinuity({providerId:'runway',model:'Gen-4.5',prompt:'Cena',mode:'text-to-video'},context);assert.equal(out.sourceImage,undefined);assert.equal(out.continuityReport.referenceImagesApplied,0);assert.ok(out.continuityReport.warnings.length);});
test('maps Replicate image refs only when model fields are explicitly configured',()=>{const input={providerId:'replicate',model:'owner/model',prompt:'Cena',mode:'image-to-video',modelInput:{prompt:'Cena'},continuityMapping:{promptField:'prompt',imageFields:['image']}};const out=prepareProviderContinuity(input,context);assert.equal(out.modelInput.image,image);assert.match(out.modelInput.prompt,/CONTINUIDADE/);});
test('does not exceed provider prompt limit',()=>{const out=prepareProviderContinuity({providerId:'runway',prompt:'x'.repeat(990)}, {...context,promptAppendix:'y'.repeat(500)});assert.equal(out.prompt.length<=1000,true);assert.equal(out.continuityReport.promptTruncated,true);assert.equal(out.prompt,'x'.repeat(990));});

test('keeps an explicitly supplied first frame alongside Veo continuity references',()=>{const out=prepareProviderContinuity({providerId:'veo',model:'veo-3.1',prompt:'Cena',mode:'image-to-video',sourceImage:image},{...context,referenceImages:{characters:[{characterId:'c',dataUrl:'data:image/png;base64,BBBB'}],environment:[]}});assert.equal(out.referenceImages[0].role,'first_frame');assert.equal(out.referenceImages.length,2);});
test('does not attach extra character images to legacy Kling or Runway text-to-video',()=>{const kling=prepareProviderContinuity({providerId:'kling',model:'kling-2.1',prompt:'Cena',mode:'text-to-video'},context);const runway=prepareProviderContinuity({providerId:'runway',model:'Gen-4.5',prompt:'Cena',mode:'text-to-video'},context);assert.equal(kling.referenceImages?.length||0,0);assert.equal(runway.referenceImages?.length||0,0);});

test('automatically maps common Replicate image fields when the model input schema exposes them',()=>{const out=prepareProviderContinuity({providerId:'fal',model:'owner/model',prompt:'Cena',modelInput:{prompt:'Cena',image:null}},context);assert.equal(out.modelInput.image,image);assert.match(out.modelInput.prompt,/CONTINUIDADE/);});

test('prioritizes an explicitly linked previous-scene last frame as the next image-to-video first frame',()=>{
 const previous='data:image/png;base64,CCCC';
 const out=prepareProviderContinuity({providerId:'kling',model:'kling-4.0',prompt:'Continuação',mode:'image-to-video'},{...context,referenceImages:{sceneContinuity:[{sceneId:'s2',sourceSceneId:'s1',dataUrl:previous}],characters:context.referenceImages.characters,environment:[]}});
 assert.equal(out.referenceImages[0].role,'first_frame');
 assert.equal(out.referenceImages[0].dataUrl,previous);
 assert.equal(out.continuityReport.referenceImagesApplied,2);
});

test('an explicit image-to-video source frame takes precedence over project continuity frame',()=>{
 const explicit='data:image/png;base64,DDDD',previous='data:image/png;base64,EEEE';
 const out=prepareProviderContinuity({providerId:'kling',model:'kling-4.0',prompt:'Cena',mode:'image-to-video',sourceImage:explicit},{...context,referenceImages:{sceneContinuity:[{sceneId:'s2',sourceSceneId:'s1',dataUrl:previous}],characters:[],environment:[]}});
 assert.equal(out.referenceImages[0].role,'first_frame');
 assert.equal(out.referenceImages[0].dataUrl,explicit);
 assert.equal(out.referenceImages.some(item=>item.dataUrl===previous),false);
});

test('maps a requested previous-scene frame to Kling 4.5 first-frame conditioning in text-to-video continuation',()=>{
 const previous='data:image/png;base64,FFFF';
 const out=prepareProviderContinuity({providerId:'kling',model:'kling-4.5-preview',prompt:'Continuação da cena anterior',mode:'text-to-video'},{...context,referenceImages:{sceneContinuity:[{sceneId:'current',sourceSceneId:'previous',dataUrl:previous}],characters:[],environment:[]}});
 assert.equal(out.referenceImages.length,1);
 assert.equal(out.referenceImages[0].role,'first_frame');
 assert.equal(out.referenceImages[0].dataUrl,previous);
 assert.equal(out.continuityReport.referenceImagesApplied,1);
});

test('reports the actual visual conditioning limits without claiming identity guarantees',()=>{
 const kling=prepareProviderContinuity({providerId:'kling',model:'kling-4.5-preview',prompt:'Cena',mode:'text-to-video'},context);
 const veo=prepareProviderContinuity({providerId:'veo',model:'veo-3.1',prompt:'Cena'},context);
 const runway=prepareProviderContinuity({providerId:'runway',model:'Gen-4.5',prompt:'Cena',mode:'text-to-video'},context);
 const replicate=prepareProviderContinuity({providerId:'replicate',model:'owner/model',prompt:'Cena',mode:'image-to-video',modelInput:{prompt:'Cena'},continuityMapping:{imageFields:['image']}},context);
 assert.equal(kling.continuityReport.referenceSupport.kind,'start-end-frames');
 assert.equal(veo.continuityReport.referenceSupport.maxImages,3);
 assert.equal(runway.continuityReport.referenceSupport.kind,'text-only');
 assert.equal(replicate.continuityReport.referenceSupport.kind,'model-schema-mapped');
 for(const item of [kling,veo,runway,replicate])assert.equal(item.continuityReport.identityGuarantee,false);
});

test('counts the explicit source image as visual conditioning for legacy Kling and Runway I2V',()=>{
 const kling=prepareProviderContinuity({providerId:'kling',model:'kling-3.0',prompt:'Cena',mode:'image-to-video',sourceImage:image},context);
 const runway=prepareProviderContinuity({providerId:'runway',model:'Gen-4 Turbo',prompt:'Cena',mode:'image-to-video',sourceImage:image},context);
 assert.equal(kling.continuityReport.referenceImagesApplied,1);
 assert.equal(runway.continuityReport.referenceImagesApplied,1);
 assert.equal(runway.continuityReport.referenceSupport.kind,'source-image');
});

test('never promotes last_frame to first_frame on MiniMax transitions',()=>{
 const start='data:image/png;base64,AAAA';
 const end='data:image/png;base64,BBBB';
 const out=prepareProviderContinuity({
  providerId:'minimax',
  model:'MiniMax-Hailuo-2.3',
  mode:'image-to-video',
  transitionMode:true,
  prompt:'Caminhada contínua',
  referenceImages:[{role:'last_frame',dataUrl:end},{role:'first_frame',dataUrl:start}],
 },context);
 assert.equal(out.referenceImages[0].role,'first_frame');
 assert.equal(out.referenceImages[0].dataUrl,start);
 assert.equal(out.referenceImages[1].role,'last_frame');
 assert.equal(out.referenceImages[1].dataUrl,end);
});

test('prioritizes compact character identity lock when prompt approaches provider limit',()=>{
 const longContext={
  ...context,
  identityPromptAppendix:'PRESERVAR PERSONAGEM — Lia; rosto/aparência: cabelo preto curto; figurino: casaco vermelho',
  promptAppendix:'AMBIENTE LONGO: '+'detalhe '.repeat(260),
 };
 const out=prepareProviderContinuity({providerId:'runway',model:'Gen-4.5',mode:'text-to-video',prompt:'Cena curta.'},longContext);
 assert.equal(out.prompt.length<=1000,true);
 assert.match(out.prompt,/PRESERVAR PERSONAGEM — Lia/);
 assert.equal(out.continuityReport.promptTruncated,true);
 assert.equal(out.continuityReport.identityIncluded,true);
});

test('applies image references even when textual appendix is empty and drops invalid references with warning',()=>{
 const out=prepareProviderContinuity({
  providerId:'kling',
  model:'kling-4.0',
  mode:'image-to-video',
  prompt:'Cena sem texto de contexto',
  referenceImages:[{role:'refer_image',dataUrl:'not-valid-base64'}],
 },{promptAppendix:'',characters:[],referenceImages:{characters:[{characterId:'c1',dataUrl:image}],environment:[]}});
 assert.equal(out.continuityReport.applied,true);
 assert.equal(out.continuityReport.referenceImagesApplied,1);
 assert.equal(out.continuityReport.referenceDeliveryVerification.verified,true);
 assert.equal(out.continuityReport.referenceDeliveryVerification.deliveredTo.referenceImagesCount,1);
 assert.ok(out.continuityReport.warnings.some(w=>/inválido/i.test(w)));
});



test('provider capability contract never claims remote acceptance',()=>{
 const capability=getProviderReferenceCapability('runway','Gen-4.5','text-to-video');
 assert.equal(capability.kind,'text-only');
 assert.equal(capability.maxImages,0);
 assert.equal(capability.remoteAcceptanceVerified,false);
 const out=prepareProviderContinuity({providerId:'kling',model:'kling-4.5-preview',prompt:'Scene',mode:'image-to-video'},context);
 assert.equal(out.continuityReport.referenceDeliveryVerification.remoteAcceptanceVerified,false);
 assert.equal(out.continuityReport.referenceDeliveryVerification.locallyValidatedAndMapped,true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareProviderContinuity } from './provider-continuity.mjs';
const image='data:image/png;base64,AAAA';
const context={promptAppendix:'Personagem: Lia; ambiente: estação',characters:[{id:'c'}],environment:{id:'e'},referenceImages:{characters:[{characterId:'c',dataUrl:image}],environment:[]}};
test('adds approved narrative text and image refs to Kling 4',()=>{const out=prepareProviderContinuity({providerId:'kling',model:'kling-4.0',prompt:'Cena',mode:'image-to-video'},context);assert.match(out.prompt,/CONTINUIDADE NARRATIVA APROVADA/);assert.equal(out.referenceImages.length,1);assert.equal(out.continuityReport.referenceImagesApplied,1);});
test('does not send unsupported reference images to Runway text-to-video',()=>{const out=prepareProviderContinuity({providerId:'runway',model:'Gen-4.5',prompt:'Cena',mode:'text-to-video'},context);assert.equal(out.sourceImage,undefined);assert.equal(out.continuityReport.referenceImagesApplied,0);assert.ok(out.continuityReport.warnings.length);});
test('maps Replicate image refs only when model fields are explicitly configured',()=>{const input={providerId:'replicate',model:'owner/model',prompt:'Cena',mode:'image-to-video',modelInput:{prompt:'Cena'},continuityMapping:{promptField:'prompt',imageFields:['image']}};const out=prepareProviderContinuity(input,context);assert.equal(out.modelInput.image,image);assert.match(out.modelInput.prompt,/CONTINUIDADE/);});
test('does not exceed provider prompt limit',()=>{const out=prepareProviderContinuity({providerId:'runway',prompt:'x'.repeat(990)}, {...context,promptAppendix:'y'.repeat(500)});assert.equal(out.prompt.length,1000);});

import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateVideoGeneration, getVideoModelCapability, listVideoModelCapabilities, validateVideoGenerationRequest } from './video-capabilities.mjs';

test('catalog includes official duration and audio capabilities for connected online models',()=>{
 const kling=getVideoModelCapability('kling','kling-4.5-preview');
 const veo=getVideoModelCapability('veo','veo-3.1-generate-001');
 const runway=getVideoModelCapability('runway','Gen-4.5');
 assert.equal(kling.maxDuration,45);assert.equal(kling.audio.native,true);assert.deepEqual(kling.resolutions,['480p','1080p']);
 assert.deepEqual(veo.durations,[4,6,8]);assert.deepEqual(veo.imageToVideoDurations,[8]);assert.equal(veo.audio.supported,true);
 assert.equal(runway.maxDuration,10);assert.equal(runway.audio.supported,false);
 assert.ok(listVideoModelCapabilities().length>=10);
});

test('validates exact model duration, resolution, image mode and audio restrictions',()=>{
 assert.equal(validateVideoGenerationRequest({providerId:'kling',model:'kling-4.5-preview',durationSeconds:45,resolution:'1080p',mode:'text-to-video',audioMode:'with-audio'}).valid,true);
 assert.equal(validateVideoGenerationRequest({providerId:'kling',model:'kling-4.5-preview',durationSeconds:46,resolution:'1080p',mode:'text-to-video',audioMode:'with-audio'}).valid,false);
 assert.equal(validateVideoGenerationRequest({providerId:'veo',model:'veo-3.1-generate-001',durationSeconds:6,resolution:'720p',mode:'image-to-video',audioMode:'no-audio'}).valid,false);
 assert.equal(validateVideoGenerationRequest({providerId:'runway',model:'Gen-4.5',durationSeconds:10,resolution:'720p',mode:'text-to-video',audioMode:'with-audio'}).valid,false);
});

test('calculates published per-second and per-generation prices by resolution, audio and variants',()=>{
 const kling=estimateVideoGeneration({providerId:'kling',model:'kling-4.5-preview',durationSeconds:10,resolution:'1080p',mode:'text-to-video',audioMode:'with-audio',variantsCount:2});
 assert.equal(kling.estimatedTotal,31.4);assert.equal(kling.currency,'Kling Units');assert.equal(kling.billing,'per-second');
 const veo=estimateVideoGeneration({providerId:'veo',model:'veo-3.1-fast-generate-001',durationSeconds:8,resolution:'1080p',mode:'text-to-video',audioMode:'with-audio',variantsCount:3});
 assert.equal(veo.estimatedTotal,0.36);assert.equal(veo.currency,'USD');assert.equal(veo.billing,'per-generation');
 const silent=estimateVideoGeneration({providerId:'veo',model:'veo-3.1-fast-generate-001',durationSeconds:8,resolution:'1080p',mode:'text-to-video',audioMode:'no-audio'});
 assert.equal(silent.estimatedTotal,0.1);
});

test('unknown aggregator model returns an explicit unverified capability and no fabricated price',()=>{
 const estimate=estimateVideoGeneration({providerId:'fal',model:'fal-ai/custom-video',durationSeconds:8,resolution:'720p',mode:'text-to-video',audioMode:'no-audio'});
 assert.equal(estimate.valid,true);assert.equal(estimate.capabilityVerified,false);assert.equal(estimate.pricingAvailable,false);assert.equal(estimate.estimatedTotal,null);
});

test('does not present a cost estimate as actionable for models without an integrated adapter',()=>{
 const estimate=estimateVideoGeneration({providerId:'veo',model:'veo-3.1-lite-generate-001',durationSeconds:8,resolution:'720p',mode:'text-to-video',audioMode:'with-audio'});
 assert.equal(estimate.valid,false);assert.match(estimate.errors.join(' '),/adaptador ainda não está habilitado/);
});

test('Veo 3.1 Fast rejects 4K while standard Veo 3.1 accepts it',()=>{
 const fast=validateVideoGenerationRequest({providerId:'veo',model:'veo-3.1-fast-generate-001',durationSeconds:8,resolution:'4k',mode:'text-to-video',audioMode:'with-audio'});
 const standard=validateVideoGenerationRequest({providerId:'veo',model:'veo-3.1-generate-001',durationSeconds:8,resolution:'4k',mode:'text-to-video',audioMode:'with-audio'});
 assert.equal(fast.valid,false);assert.equal(standard.valid,true);
});

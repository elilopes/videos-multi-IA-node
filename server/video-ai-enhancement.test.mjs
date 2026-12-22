import test from 'node:test';
import assert from 'node:assert/strict';
import { createVideoAIEnhancementService } from './video-ai-enhancement.mjs';

test('AI video enhancement rejects invalid project and object identifiers before I/O',async()=>{
 let calls=0;
 const service=createVideoAIEnhancementService({objectStorage:{get:async()=>{calls++;throw new Error('unexpected');},put:async()=>{calls++;}},outputDir:'/tmp/multiai-ai-enhancement-test'});
 await assert.rejects(service.enhance({projectId:'../bad',objectId:'video',model:'model.safetensors'}),/projectId ou objectId inválido/);
 assert.equal(calls,0);
});

test('AI video enhancement requires a diffusion checkpoint',async()=>{
 let calls=0;
 const service=createVideoAIEnhancementService({objectStorage:{get:async()=>{calls++;throw new Error('unexpected');},put:async()=>{calls++;}},outputDir:'/tmp/multiai-ai-enhancement-test'});
 await assert.rejects(service.enhance({projectId:'project_1',objectId:'video_1',model:''}),/checkpoint de difusão/);
 assert.equal(calls,0);
});

test('AI video enhancement validates restoration strength',async()=>{
 let calls=0;
 const service=createVideoAIEnhancementService({objectStorage:{get:async()=>{calls++;throw new Error('unexpected');},put:async()=>{calls++;}},outputDir:'/tmp/multiai-ai-enhancement-test'});
 await assert.rejects(service.enhance({projectId:'project_1',objectId:'video_1',model:'sdxl.safetensors',strength:'extreme'}),/Intensidade de restauração IA inválida/);
 assert.equal(calls,0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createVideoAIEnhancementService } from './video-ai-enhancement.mjs';

test('AI video enhancement reports native adapter as not yet available',async()=>{
 const service=createVideoAIEnhancementService();
 const status=await service.status();
 assert.equal(status.available,false);
 assert.equal(status.legacyRuntime,false);
 assert.equal(status.runtime,'native-diffusers');
});

test('AI video enhancement fails explicitly without calling storage or legacy runtimes',async()=>{
 let calls=0;
 const service=createVideoAIEnhancementService({objectStorage:{get:async()=>{calls++;},put:async()=>{calls++;}}});
 await assert.rejects(()=>service.enhance({projectId:'project_1',objectId:'video_1',model:'checkpoint'}),error=>error.status===501&&error.code==='NATIVE_VIDEO_ENHANCEMENT_NOT_READY');
 assert.equal(calls,0);
});

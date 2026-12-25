import test from 'node:test';
import assert from 'node:assert/strict';
import { createVideoAIUpscalingService } from './video-ai-upscaling.mjs';

test('AI upscaling rejects invalid project and object identifiers before accessing storage', async () => {
 const service=createVideoAIUpscalingService({objectStorage:{get:async()=>{throw new Error('storage should not be reached');}},outputDir:'/tmp/multiai-ai-upscale-test'});
 await assert.rejects(service.upscale({projectId:'../project',objectId:'video-1',model:'RealESRGAN_x4plus.pth'}),error=>error.status===400);
 await assert.rejects(service.upscale({projectId:'project-1',objectId:'../video',model:'RealESRGAN_x4plus.pth'}),error=>error.status===400);
});

test('AI upscaling requires an explicit model while the native adapter is unavailable', async () => {
 const service=createVideoAIUpscalingService({objectStorage:{get:async()=>{throw new Error('storage should not be reached');}},outputDir:'/tmp/multiai-ai-upscale-test'});
 await assert.rejects(service.upscale({projectId:'project-1',objectId:'video-1',model:''}),error=>error.status===400);
});

test('AI upscaling reports the native adapter as unavailable',async()=>{
 const service=createVideoAIUpscalingService();
 const status=await service.status();assert.equal(status.available,false);assert.equal(status.runtime,'native-diffusers');
 await assert.rejects(()=>service.upscale({projectId:'project-1',objectId:'video-1',model:'RealESRGAN_x4plus.pth'}),error=>error.status===501&&error.code==='NATIVE_UPSCALING_UNAVAILABLE');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createVideoAIUpscalingService } from './video-ai-upscaling.mjs';

test('AI upscaling rejects invalid project and object identifiers before accessing storage', async () => {
 const service=createVideoAIUpscalingService({objectStorage:{get:async()=>{throw new Error('storage should not be reached');}},outputDir:'/tmp/multiai-ai-upscale-test'});
 await assert.rejects(service.upscale({projectId:'../project',objectId:'video-1',model:'RealESRGAN_x4plus.pth'}),error=>error.status===400);
 await assert.rejects(service.upscale({projectId:'project-1',objectId:'../video',model:'RealESRGAN_x4plus.pth'}),error=>error.status===400);
});

test('AI upscaling requires a model selected from the ComfyUI model catalog', async () => {
 const service=createVideoAIUpscalingService({objectStorage:{get:async()=>{throw new Error('storage should not be reached');}},outputDir:'/tmp/multiai-ai-upscale-test'});
 await assert.rejects(service.upscale({projectId:'project-1',objectId:'video-1',model:''}),error=>error.status===400);
});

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

test('AI video enhancement resolves its ComfyUI requests through the internal-first router',async()=>{
 const originalFetch=globalThis.fetch;
 const endpoints=[];
 const service=createVideoAIEnhancementService({
  objectStorage:{get:async()=>{throw new Error('unexpected');},put:async()=>{}},
  outputDir:'/tmp/multiai-ai-enhancement-routing-test',
  resolveComfyUIEndpoint:async requestPath=>{endpoints.push(requestPath);return 'http://127.0.0.1:8190';}
 });
 globalThis.fetch=async url=>new Response(JSON.stringify(String(url).endsWith('/system_stats')?{system:{},devices:[{name:'test-device'}]}:[]),{status:200,headers:{'content-type':'application/json'}});
 try{
  const result=await service.status();
  assert.equal(result.available,true);
  assert.equal(result.baseUrl,'http://127.0.0.1:8190');
  assert.deepEqual(endpoints.sort(),['/models/checkpoints','/system_stats']);
 }finally{globalThis.fetch=originalFetch;}
});

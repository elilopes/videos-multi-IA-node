import test from 'node:test';
import assert from 'node:assert/strict';
import { submitAggregatorJob, pollAggregatorJob, cancelAggregatorJob } from './aggregator-adapters.mjs';

test('Replicate submits official model predictions and normalizes completion output', async () => {
  const calls=[];
  const submit=await submitAggregatorJob({providerId:'replicate',model:'minimax/video-01',prompt:'A cinematic shot',mode:'text-to-video',callProvider:async(...args)=>{calls.push(args);return {ok:true,status:201,body:{id:'prediction-1',status:'starting'}};}});
  assert.equal(calls[0][1],'/v1/models/minimax/video-01/predictions');
  assert.deepEqual(calls[0][3],{input:{prompt:'A cinematic shot'}});
  assert.equal(submit.providerTaskId,'prediction-1');
  const polled=await pollAggregatorJob({...submit,providerId:'replicate',progress:0},async()=>({ok:true,status:200,body:{id:'prediction-1',status:'succeeded',output:['https://cdn.example/output.mp4']}}));
  assert.equal(polled.status,'succeeded');
  assert.equal(polled.resultUrl,'https://cdn.example/output.mp4');
});

test('Replicate accepts pinned version IDs and cancels with POST', async () => {
  const calls=[];
  const submit=await submitAggregatorJob({providerId:'replicate',model:'owner/model:1234567890abcdef',prompt:'x',mode:'text-to-video',callProvider:async(...args)=>{calls.push(args);return {ok:true,status:201,body:{id:'p2',status:'starting'}};}});
  assert.equal(calls[0][1],'/v1/predictions');
  assert.equal(calls[0][3].version,'1234567890abcdef');
  await cancelAggregatorJob({providerId:'replicate',providerCancelEndpoint:submit.providerCancelEndpoint},async(...args)=>{calls.push(args);return {ok:true,status:200,body:{status:'canceled'}};});
  assert.equal(calls[1][2],'POST');
});

test('fal.ai uses queue URLs returned by the submit response and normalizes result', async () => {
  const calls=[];
  const submit=await submitAggregatorJob({providerId:'fal',model:'fal-ai/kling-video/v2.1/standard/image-to-video',prompt:'A cinematic shot',mode:'text-to-video',callProvider:async(...args)=>{calls.push(args);return {ok:true,status:200,body:{request_id:'fal-1',status:'IN_QUEUE',status_url:'https://queue.fal.run/fal-ai/kling-video/requests/fal-1/status',response_url:'https://queue.fal.run/fal-ai/kling-video/requests/fal-1',cancel_url:'https://queue.fal.run/fal-ai/kling-video/requests/fal-1/cancel'}};}});
  assert.equal(calls[0][1],'/fal-ai/kling-video/v2.1/standard/image-to-video');
  const result=await pollAggregatorJob({...submit,providerId:'fal',progress:0},async(_provider,endpoint)=>endpoint.endsWith('/status')?{ok:true,status:200,body:{status:'COMPLETED'}}:{ok:true,status:200,body:{video:{url:'https://v3.fal.media/files/output.mp4'}}});
  assert.equal(result.status,'succeeded');
  assert.equal(result.resultUrl,'https://v3.fal.media/files/output.mp4');
});

test('fal.ai maps a local image to image_url when the model input does not define another image field', async () => {
  let sent;
  await submitAggregatorJob({providerId:'fal',model:'fal-ai/video-model/image-to-video',prompt:'Animate this image',mode:'image-to-video',images:[{dataUrl:'data:image/png;base64,ZmFrZQ=='}],callProvider:async(...args)=>{sent=args[3];return {ok:true,status:200,body:{request_id:'image-fal',status:'IN_QUEUE',status_url:'https://queue.fal.run/fal-ai/video-model/requests/image-fal/status',response_url:'https://queue.fal.run/fal-ai/video-model/requests/image-fal'}};}});
  assert.equal(sent.image_url,'data:image/png;base64,ZmFrZQ==');
});

test('fal.ai cancellation uses PUT and rejects provider URLs outside queue.fal.run', async () => {
  let call;
  const result=await cancelAggregatorJob({providerId:'fal',providerCancelEndpoint:'/fal-ai/model/requests/fal-1/cancel'},async(...args)=>{call=args;return {ok:true,status:202,body:{status:'CANCELLATION_REQUESTED'}};});
  assert.equal(call[2],'PUT');
  assert.equal(result.status,'cancel_requested');
  await assert.rejects(()=>submitAggregatorJob({providerId:'fal',model:'fal-ai/model',prompt:'x',mode:'text-to-video',callProvider:async()=>({ok:true,status:200,body:{request_id:'bad',status_url:'https://attacker.example/status',response_url:'https://queue.fal.run/result'}})}),/fora do domínio oficial/);
});

test('aggregator model input must be a JSON object and model identifiers are validated', async () => {
  const callProvider=async()=>{throw new Error('must not call');};
  await assert.rejects(()=>submitAggregatorJob({providerId:'replicate',model:'invalid',prompt:'x',mode:'text-to-video',callProvider}),/Modelo Replicate inválido/);
  await assert.rejects(()=>submitAggregatorJob({providerId:'fal',model:'fal-ai/model',prompt:'x',mode:'text-to-video',modelInput:['bad'],callProvider}),/objeto JSON/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createMultimodalRuntime } from './multimodal-runtime.mjs';

function fakeLlm() {
  const calls=[];
  return { calls, loadModel:async input=>{calls.push(['load',input]);return {loaded:true};}, chat:async input=>{calls.push(['chat',input]);return {choices:[{message:{content:'{"plan":"ok","toolCalls":[]}'}}]};}, embeddings:async input=>({data:(Array.isArray(input.input)?input.input:[input.input]).map((_,index)=>({index,embedding:[0.1,0.2]}))}), status:async()=>({ready:true}) };
}
test('unified local chat selects the chat task and reuses native inference',async()=>{
 const llm=fakeLlm(), runtime=createMultimodalRuntime({llm});
 const result=await runtime.chat({model:'local-chat',messages:[{role:'user',content:'hello'}]});
 assert.equal(result.choices[0].message.content,'{"plan":"ok","toolCalls":[]}');
 assert.equal(llm.calls[0][1].task,'chat');
});
test('vision loads the multimodal task and forwards image content',async()=>{
 const llm=fakeLlm(), runtime=createMultimodalRuntime({llm});
 const image='data:image/png;base64,aGVsbG8=';
 await runtime.vision({model:'vision-model',messages:[{role:'user',content:[{type:'text',text:'describe'},{type:'image_url',image_url:{url:image}}]}]});
 assert.equal(llm.calls[0][1].task,'vision');
 assert.equal(llm.calls[1][1].messages[0].content[1].image_url.url,image);
});
test('local embeddings select a dedicated embedding model',async()=>{
 const llm=fakeLlm(), runtime=createMultimodalRuntime({llm,embeddingModel:'embed-model'});
 const vectors=await runtime.embed({input:['one','two']});
 assert.deepEqual(vectors,[[0.1,0.2],[0.1,0.2]]);
 assert.equal(llm.calls[0][1].task,'embeddings');
});
test('audio transcription validates media and uses local Whisper queue',async()=>{
 const llm=fakeLlm(), jobs=[];
 const audio={inspect:async()=>({installed:true}),submit:input=>{jobs.push(input);return {id:'job-1',status:'queued'};}};
 const objectStorage={get:async()=>({metadata:{mimeType:'audio/wav'}})};
 const runtime=createMultimodalRuntime({llm,audio,objectStorage});
 const job=await runtime.transcribe({projectId:'project-1',mediaId:'media-1',audioModel:'small'});
 assert.equal(job.id,'job-1'); assert.equal(jobs[0].model,'small');
 await assert.rejects(()=>runtime.transcribe({projectId:'../bad',mediaId:'media-1'}),/Projeto ou mídia inválidos/);
});
test('local agent planning validates explicit permissions and never executes tools',async()=>{
 const llm=fakeLlm(), runtime=createMultimodalRuntime({llm});
 const plan=await runtime.agentPlan({model:'agent-model',prompt:'inspect project',permissions:['project:read']});
 assert.equal(plan.requiresHumanApproval,false); assert.equal(plan.executed,false); assert.deepEqual(plan.toolCalls,[]);
 assert.deepEqual(plan.permissionsGranted,['project:read']);
 await assert.rejects(()=>runtime.agentPlan({model:'agent-model',prompt:'inspect project'}),/Nenhuma permissão de ferramenta/);
});

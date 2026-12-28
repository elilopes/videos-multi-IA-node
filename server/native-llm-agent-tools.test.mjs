import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createNativeLlmRuntime } from './native-llm-runtime.mjs';

test('local GGUF chat forwards OpenAI-compatible tool calls, tool results and definitions',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-agent-local-'));
  const source=path.join(dir,'agent-Q4_K_M.gguf'),root=path.join(dir,'models');
  const header=Buffer.alloc(24);header.write('GGUF',0,'ascii');header.writeUInt32LE(3,4);header.writeBigUInt64LE(12n,8);header.writeBigUInt64LE(4n,16);await writeFile(source,header);
  let requestBody;
  const runtime=createNativeLlmRuntime({
    modelsRoot:root,readinessTimeoutMs:1000,
    spawnImpl:(_exe,args)=>{const child=new EventEmitter();child.stderr=new EventEmitter();child.exitCode=null;child.signalCode=null;child.kill=signal=>{child.signalCode=signal;child.exitCode=0;queueMicrotask(()=>child.emit('exit',0,signal));return true;};if(args[0]==='--version')queueMicrotask(()=>child.emit('exit',0,null));return child;},
    fetchImpl:async(url,options={})=>url.endsWith('/health')?{ok:true,status:200}:{ok:true,status:200,json:async()=>{requestBody=JSON.parse(options.body);return {choices:[{message:{role:'assistant',content:'ok'}}]};}}
  });
  try{
    await runtime.importModel({sourcePath:source,id:'agent-local'});
    await runtime.loadModel({id:'agent-local',task:'chat'});
    const tools=[{type:'function',function:{name:'project_inspect',parameters:{type:'object',properties:{}}}}];
    await runtime.chat({model:'agent-local',tools,toolChoice:'auto',messages:[
      {role:'user',content:'inspect'},
      {role:'assistant',content:null,tool_calls:[{id:'call-1',type:'function',function:{name:'project_inspect',arguments:'{}'}}]},
      {role:'tool',tool_call_id:'call-1',content:'{"ok":true}'}
    ]});
    assert.deepEqual(requestBody.tools,tools);
    assert.equal(requestBody.tool_choice,'auto');
    assert.equal(requestBody.messages[1].tool_calls[0].id,'call-1');
    assert.equal(requestBody.messages[2].tool_call_id,'call-1');
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('local GGUF chat rejects tool result messages without a call ID',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-agent-local-invalid-'));
  const source=path.join(dir,'agent.gguf'),root=path.join(dir,'models');
  const header=Buffer.alloc(24);header.write('GGUF',0,'ascii');header.writeUInt32LE(3,4);header.writeBigUInt64LE(12n,8);header.writeBigUInt64LE(4n,16);await writeFile(source,header);
  const runtime=createNativeLlmRuntime({modelsRoot:root});
  try{
    await runtime.importModel({sourcePath:source,id:'agent-invalid'});
    await assert.rejects(runtime.chat({model:'agent-invalid',messages:[{role:'tool',content:'orphan'}]}),/Mensagem de resultado de ferramenta sem tool_call_id/);
  }finally{await rm(dir,{recursive:true,force:true});}
});

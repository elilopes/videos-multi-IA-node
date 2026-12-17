import test from 'node:test';
import assert from 'node:assert/strict';
import { createOllamaRuntime } from './ollama-runtime.mjs';

test('Ollama discovery reports installed local models and metadata',async()=>{
 const calls=[];
 const runtime=createOllamaRuntime({baseUrl:'http://127.0.0.1:11434',fetchImpl:async url=>{
  calls.push(String(url));
  return {ok:true,json:async()=>String(url).endsWith('/api/version')?{version:'0.6.8'}:{models:[{name:'qwen2.5:14b',digest:'abc',size:1234,details:{family:'qwen2',parameter_size:'14B',quantization_level:'Q4_K_M',format:'gguf'}}]}};
 }});
 const result=await runtime.detect();
 assert.equal(result.available,true);assert.equal(result.version,'0.6.8');assert.equal(result.count,1);
 assert.equal(result.models[0].name,'qwen2.5:14b');assert.equal(result.models[0].parameterSize,'14B');
 assert.equal(calls.length,2);
});

test('Ollama discovery does not allow remote hosts',()=>{
 assert.throws(()=>createOllamaRuntime({baseUrl:'http://example.com:11434'}),/localhost/);
});

test('Ollama discovery returns unavailable without failing the server',async()=>{
 const runtime=createOllamaRuntime({fetchImpl:async()=>{throw new Error('connection refused');}});
 const result=await runtime.detect();assert.equal(result.available,false);assert.match(result.error,/connection refused/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {createLibrasNeuralRuntime} from './libras-neural-runtime.mjs';

test('neural runtime is unavailable without reviewed local checkpoint',async()=>{
 const runtime=createLibrasNeuralRuntime({root:'/tmp/multiai-libras-test-missing'});
 const status=await runtime.inspect();
 assert.equal(status.available,false);
 assert.equal(status.linguisticallyReviewed,false);
 await assert.rejects(()=>runtime.translate({projectId:'p1',text:'Bom dia'}),/Tradutor neural local indisponível/);
});

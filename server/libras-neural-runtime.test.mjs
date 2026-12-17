import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createLibrasNeuralRuntime} from './libras-neural-runtime.mjs';

test('neural runtime is unavailable without a local checkpoint',async()=>{
 const runtime=createLibrasNeuralRuntime({root:'/tmp/multiai-libras-test-missing'});
 const status=await runtime.inspect();
 assert.equal(status.available,false);
 assert.equal(status.linguisticallyReviewed,false);
 await assert.rejects(()=>runtime.translate({projectId:'p1',text:'Bom dia'}),/Tradutor neural local indisponível/);
});

test('neural runtime accepts a trained checkpoint marked not_evaluated without claiming linguistic approval',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'multiai-libras-'));
 try {
  await fs.mkdir(path.join(root,'checkpoint'));
  await fs.writeFile(path.join(root,'model-manifest.json'),JSON.stringify({
   schemaVersion:2,task:'pt-BR-to-LIBRAS-gloss',modelId:'experimental',checkpointPath:'checkpoint',
   dataset:{id:'fixture'},evaluation:{humanReview:{status:'not_evaluated',approved:false}}
  }));
  const status=await createLibrasNeuralRuntime({root}).inspect();
  assert.equal(status.available,true);
  assert.equal(status.reviewStatus,'not_evaluated');
  assert.equal(status.linguisticallyReviewed,false);
 } finally {
  await fs.rm(root,{recursive:true,force:true});
 }
});

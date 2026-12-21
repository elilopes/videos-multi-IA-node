import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createVideoRestorationDependencyManager } from './video-restoration-dependencies.mjs';
test('exposes only the three allowlisted restoration components',()=>{const manager=createVideoRestorationDependencyManager({root:'/tmp/multiai-video-restoration-test'});assert.deepEqual(manager.catalog().map(x=>x.id),['sam2','propainter','e2fgvi']);});
test('detects restoration nodes in imported API workflow graphs',()=>{const manager=createVideoRestorationDependencyManager({root:'/tmp/multiai-video-restoration-test'});const result=manager.validateWorkflow({'1':{class_type:'SAM2VideoSegmentation'},'2':{class_type:'ProPainterInpaint'},'3':{class_type:'E2FGVI'} });assert.ok(result.every(item=>item.workflowConfigured));});
test('rejects unknown or path-like component identifiers',async()=>{const manager=createVideoRestorationDependencyManager({root:'/tmp/multiai-video-restoration-test'});await assert.rejects(()=>manager.install('../sam2'),/Componente de restauração desconhecido/);});

test('creates a local SHA-256 inventory for present model checkpoints',async()=>{const root=await mkdtemp(path.join(os.tmpdir(),'multiai-restoration-weights-'));try{const dir=path.join(root,'weights','sam2');await mkdir(dir,{recursive:true});await writeFile(path.join(dir,'sam2.1_hiera_tiny.pt'),'checkpoint-test');const manager=createVideoRestorationDependencyManager({root});const manifest=await manager.verifyWeights('sam2');assert.equal(manifest.files.length,1);assert.equal(manifest.files[0].name,'sam2.1_hiera_tiny.pt');assert.equal(manifest.files[0].sha256.length,64);const saved=JSON.parse(await readFile(path.join(dir,'multiai-weights-manifest.json'),'utf8'));assert.equal(saved.files[0].sha256,manifest.files[0].sha256);}finally{await rm(root,{recursive:true,force:true});}});

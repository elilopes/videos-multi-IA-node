import test from 'node:test';
import assert from 'node:assert/strict';
import { createVideoRestorationDependencyManager } from './video-restoration-dependencies.mjs';
test('exposes only the three allowlisted restoration components',()=>{const manager=createVideoRestorationDependencyManager({root:'/tmp/multiai-video-restoration-test'});assert.deepEqual(manager.catalog().map(x=>x.id),['sam2','propainter','e2fgvi']);});
test('detects restoration nodes in imported API workflow graphs',()=>{const manager=createVideoRestorationDependencyManager({root:'/tmp/multiai-video-restoration-test'});const result=manager.validateWorkflow({'1':{class_type:'SAM2VideoSegmentation'},'2':{class_type:'ProPainterInpaint'},'3':{class_type:'E2FGVI'} });assert.ok(result.every(item=>item.workflowConfigured));});
test('rejects unknown or path-like component identifiers',async()=>{const manager=createVideoRestorationDependencyManager({root:'/tmp/multiai-video-restoration-test'});await assert.rejects(()=>manager.install('../sam2'),/Componente de restauração desconhecido/);});

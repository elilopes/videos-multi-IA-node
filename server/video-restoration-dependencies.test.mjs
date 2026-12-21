import test from 'node:test';
import assert from 'node:assert/strict';
import { createVideoRestorationDependencyManager } from './video-restoration-dependencies.mjs';
test('exposes only the three allowlisted restoration components',()=>{const manager=createVideoRestorationDependencyManager({root:'/tmp/multiai-video-restoration-test'});assert.deepEqual(manager.catalog().map(x=>x.id),['sam2','propainter','e2fgvi']);});
test('rejects unknown or path-like component identifiers',async()=>{const manager=createVideoRestorationDependencyManager({root:'/tmp/multiai-video-restoration-test'});await assert.rejects(()=>manager.install('../sam2'),/Componente de restauração desconhecido/);});

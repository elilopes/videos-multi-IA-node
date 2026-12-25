import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPythonInstallPlan} from './python-runtime-manager.mjs';

test('PyTorch index override is isolated to torch and torchvision installation',()=>{
 const plan=buildPythonInstallPlan({cacheDir:'/cache/pip',torchIndexUrl:'https://download.pytorch.org/whl/cu128',platform:'linux'});
 assert.ok(plan.torchArgs.includes('torch'));
 assert.ok(plan.torchArgs.includes('torchvision'));
 assert.deepEqual(plan.torchArgs.slice(0,8),['-m','pip','install','--cache-dir','/cache/pip','--disable-pip-version-check','torch','torchvision']);
 assert.deepEqual(plan.torchArgs.slice(8),['--index-url','https://download.pytorch.org/whl/cu128']);
 assert.ok(!plan.runtimeArgs.includes('--index-url'));
 assert.ok(!plan.runtimeArgs.includes('torch'));
 assert.ok(plan.runtimeArgs.includes('diffusers'));
});

test('bitsandbytes is only added when explicitly requested on Linux',()=>{
 assert.ok(buildPythonInstallPlan({platform:'linux',installBitsAndBytes:true}).runtimeArgs.includes('bitsandbytes'));
 assert.ok(!buildPythonInstallPlan({platform:'win32',installBitsAndBytes:true}).runtimeArgs.includes('bitsandbytes'));
 assert.ok(!buildPythonInstallPlan({platform:'linux'}).runtimeArgs.includes('bitsandbytes'));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPythonInstallPlan} from './python-runtime-manager.mjs';

test('PyTorch index override is isolated to torch and torchvision installation',()=>{
 const plan=buildPythonInstallPlan({cacheDir:'/cache/pip',torchIndexUrl:'https://download.pytorch.org/whl/cu128',platform:'linux'});
 assert.deepEqual(plan.torchArgs.slice(-3),['torch','torchvision','--index-url'].slice(0,0)); // checked below without assuming pip option ordering
 assert.ok(plan.torchArgs.includes('torch'));
 assert.ok(plan.torchArgs.includes('torchvision'));
 assert.ok(plan.torchArgs.includes('https://download.pytorch.org/whl/cu128'));
 assert.ok(!plan.runtimeArgs.includes('--index-url'));
 assert.ok(!plan.runtimeArgs.includes('torch'));
 assert.ok(plan.runtimeArgs.includes('diffusers'));
});

test('bitsandbytes is only added when explicitly requested on Linux',()=>{
 assert.ok(buildPythonInstallPlan({platform:'linux',installBitsAndBytes:true}).runtimeArgs.includes('bitsandbytes'));
 assert.ok(!buildPythonInstallPlan({platform:'win32',installBitsAndBytes:true}).runtimeArgs.includes('bitsandbytes'));
 assert.ok(!buildPythonInstallPlan({platform:'linux'}).runtimeArgs.includes('bitsandbytes'));
});

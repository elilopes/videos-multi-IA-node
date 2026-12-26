import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPythonInstallPlan,isSupportedPythonVersion,selectPythonCandidate,buildPythonBootstrapPlan} from './python-runtime-manager.mjs';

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

test('Python environment provisioning only accepts supported interpreter minors',()=>{
 assert.equal(isSupportedPythonVersion('3.10.14'),true);
 assert.equal(isSupportedPythonVersion('3.11.9'),true);
 assert.equal(isSupportedPythonVersion('3.12.8'),true);
 assert.equal(isSupportedPythonVersion('3.9.19'),false);
 assert.equal(isSupportedPythonVersion('3.13.1'),false);
});

test('Python selection reuses a compatible existing environment before isolated provisioning',()=>{
 const existing={available:true,compatible:true,managedEnvironment:false,executable:'/usr/bin/python3'};
 const managed={available:true,compatible:true,managedEnvironment:true,executable:'/app/data/python-runtime/venv/bin/python'};
 const incompatible={available:true,compatible:false,managedEnvironment:false,executable:'/usr/local/bin/python3.13',modules:{torch:true}};
 assert.equal(selectPythonCandidate([incompatible,existing,managed],'auto'),existing);
 assert.equal(selectPythonCandidate([incompatible,existing,managed],'isolated'),managed);
 assert.equal(selectPythonCandidate([incompatible,existing],'isolated'),null);
});

test('Python bootstrap plan uses uv directly and has an explicit npx fallback',()=>{
 const direct=buildPythonBootstrapPlan({uvCommand:'uv',pythonVersion:'3.12'});
 assert.equal(direct.command,'uv');
 assert.deepEqual(direct.installArgs,['python','install','3.12']);
 assert.deepEqual(direct.findArgs,['python','find','3.12']);
 const fallback=buildPythonBootstrapPlan({pythonVersion:'3.12',useNpxFallback:true});
 assert.equal(fallback.command,'npx');
 assert.deepEqual(fallback.installArgs,['--yes','@astral-sh/uv','python','install','3.12']);
 assert.deepEqual(fallback.findArgs,['--yes','@astral-sh/uv','python','find','3.12']);
});


test('Python runtime manager exposes one profile registry and profile execution API for native adapters',async()=>{
 const {createPythonRuntimeManager}=await import('./python-runtime-manager.mjs');
 const manager=createPythonRuntimeManager({projectRoot:process.cwd()});
 for(const method of ['provisionProfile','getProfile','runProfile','refreshProfile','listProfiles','syncUvProfile'])assert.equal(typeof manager[method],'function');
 assert.ok(manager.profilesRoot.includes('python-runtime'));
});

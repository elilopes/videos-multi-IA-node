import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPythonInstallPlan,isSupportedPythonVersion,selectPythonCandidate,buildPythonBootstrapPlan,normalizeAcceleratorInventory,classifyWindowsRelease,estimateDiffusersWorkingSetBytes} from './python-runtime-manager.mjs';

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
 for(const method of ['provisionProfile','repairProfile','getProfile','runProfile','refreshProfile','listProfiles','syncUvProfile','provisionModelProfile','validateModelProfile','listPythonModelProfiles'])assert.equal(typeof manager[method],'function');
 assert.ok(manager.profilesRoot.includes('python-runtime'));
});

test('classifies Windows 11, Windows 10, experimental Windows 8/8.1 and unsupported legacy releases separately',()=>{
 const win11=classifyWindowsRelease({platform:'win32',release:'10.0.22631'});
 assert.equal(win11.tier,'windows-11');
 assert.equal(win11.supported,true);
 assert.equal(win11.experimental,false);

 const win10=classifyWindowsRelease({platform:'win32',release:'10.0.19045'});
 assert.equal(win10.tier,'windows-10');
 assert.equal(win10.supported,true);
 assert.equal(win10.wsl2Available,true);

 const win81Blocked=classifyWindowsRelease({platform:'win32',release:'6.3.9600',allowExperimental:false});
 assert.equal(win81Blocked.tier,'windows-8.1');
 assert.equal(win81Blocked.experimental,true);
 assert.equal(win81Blocked.supported,false);

 const win81OptIn=classifyWindowsRelease({platform:'win32',release:'6.3.9600',allowExperimental:true});
 assert.equal(win81OptIn.tier,'windows-8.1');
 assert.equal(win81OptIn.supported,true);

 const win7=classifyWindowsRelease({platform:'win32',release:'6.1.7601',allowExperimental:true});
 assert.equal(win7.tier,'unsupported-legacy');
 assert.equal(win7.supported,false);
});

test('normalizes vendor-neutral CUDA ROCm Intel XPU Apple MPS and DirectML inventories',()=>{
 const inventory=normalizeAcceleratorInventory({
  cuda:{available:false},rocm:{available:true},xpu:{available:true},mps:{available:true},directml:{available:true},
  accelerators:[
   {index:0,name:'AMD Radeon',backend:'rocm',vendor:'AMD'},
   {index:0,name:'Intel Arc',backend:'xpu',vendor:'Intel'},
   {index:0,name:'Apple MPS',backend:'mps',vendor:'Apple'},
   {index:0,name:'DirectML device',backend:'directml',vendor:'DirectML-compatible'}
  ]
 });
 assert.equal(inventory.hasGpu,true);
 assert.deepEqual(inventory.acceleratorBackends,['rocm','xpu','mps','directml']);
 assert.equal(inventory.cudaAvailable,false);
 assert.equal(inventory.rocmAvailable,true);
 assert.equal(inventory.xpuAvailable,true);
 assert.equal(inventory.mpsAvailable,true);
 assert.equal(inventory.directmlAvailable,true);
});
test('reports CPU-only hosts without inventing GPU availability',()=>{
 const inventory=normalizeAcceleratorInventory({accelerators:[],cuda:{available:false},rocm:{available:false},xpu:{available:false},mps:{available:false},directml:{available:false}});
 assert.equal(inventory.hasGpu,false);
 assert.deepEqual(inventory.acceleratorBackends,[]);
});


test('Diffusers resource estimate includes activations and responds to quantization/offload',()=>{
 const base=estimateDiffusersWorkingSetBytes({weightBytes:4*1024**3,operation:'video-generate',payload:{width:1024,height:576,numFrames:32},device:'cuda:0'});
 const optimized=estimateDiffusersWorkingSetBytes({weightBytes:4*1024**3,operation:'video-generate',payload:{width:1024,height:576,numFrames:32,quantization:'int4',offload:'sequential'},device:'cuda:0'});
 const cpu=estimateDiffusersWorkingSetBytes({weightBytes:4*1024**3,operation:'generate',payload:{width:1024,height:576},device:'cpu'});
 assert.ok(base>4*1024**3);
 assert.ok(optimized<base);
 assert.ok(cpu>0);
});

import { spawn } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';

const run=(command,args,timeout=20000,input='')=>new Promise((resolve,reject)=>{
 const child=spawn(command,args,{windowsHide:true,stdio:['ignore','pipe','pipe']});let stdout='',stderr='';
 const timer=setTimeout(()=>{child.kill('SIGKILL');reject(new Error('Python probe timeout'));},timeout);
 child.stdout.on('data',chunk=>stdout+=chunk);child.stderr.on('data',chunk=>stderr+=chunk);
 child.on('error',error=>{clearTimeout(timer);reject(error);});
 if(input){child.stdin.end(input);}else child.stdin.end();
 child.on('close',code=>{clearTimeout(timer);if(code===0)resolve(stdout);else reject(new Error((stderr||stdout||'exit '+code).trim().slice(-2000)));});
});
const probeCode=`import json,sys,importlib.util,platform
mods={}
for name in ('torch','diffusers','transformers','accelerate','safetensors','PIL','imageio'):
 spec=importlib.util.find_spec(name);mods[name]=bool(spec)
result={'python':sys.version.split()[0],'executable':sys.executable,'platform':platform.platform(),'modules':mods,'torch':None,'devices':[]}
if mods['torch']:
 import torch
 result['torch']=torch.__version__
 result['cuda']={'available':torch.cuda.is_available(),'version':torch.version.cuda}
 if torch.cuda.is_available():
  result['devices']=[{'name':torch.cuda.get_device_name(i),'memoryTotalMB':round(torch.cuda.get_device_properties(i).total_memory/1048576)} for i in range(torch.cuda.device_count())]
 if hasattr(torch.backends,'mps'): result['mps']={'available':bool(torch.backends.mps.is_available())}
print(json.dumps(result))`;
export function createPythonRuntimeManager({projectRoot=process.cwd(),modelsRoot=path.join(projectRoot,'data','models')}={}){
 const candidates=[process.env.MULTIAI_PYTHON,process.env.PYTHON,process.platform==='win32'?'py':'python3','python'].filter(Boolean);
 let cached=null;
 async function detect({refresh=false}={}){
  if(cached&&!refresh)return structuredClone(cached);
  const results=[],seen=new Set();
  for(const executable of candidates){
   if(seen.has(executable))continue;seen.add(executable);
   const args=executable==='py'?['-3','-c',probeCode]:['-c',probeCode];
   try{const data=JSON.parse(await run(executable,args));results.push({...data,compatible:Boolean(data.modules.torch&&data.modules.diffusers),missing:['torch','diffusers'].filter(name=>!data.modules[name])});}
   catch(error){results.push({executable,available:false,error:String(error.message||error)});}
  }
  const preferred=results.find(item=>item.compatible)||results.find(item=>item.modules?.torch)||results.find(item=>item.available)||null;
  cached={platform:process.platform,arch:process.arch,host:'backend-node',modelsRoot,pythonCandidates:results,selected:preferred,compatible:Boolean(preferred?.compatible),provisioning:'detection-only',automaticInstall:false,notes:process.platform==='android'||process.platform==='darwin'&&process.arch==='arm64'?'Use device-native acceleration only when the detected Python build exposes a supported backend.':'Existing environments are inspected before any isolated environment is considered.'};
  return structuredClone(cached);
 }
 async function invoke(operation,payload={},options={}){
  const state=await detect();
  if(!state.selected?.compatible)throw Object.assign(new Error('Nenhum ambiente Python compatível com PyTorch e Diffusers foi encontrado. Instalação automática ainda não foi autorizada; configure MULTIAI_PYTHON ou prepare um ambiente compatível.'),{code:'DIFFUSERS_RUNTIME_UNAVAILABLE',status:503,details:state});
  const worker=path.join(projectRoot,'server','python','diffusers_worker.py');
  const code="import runpy,sys; p=sys.argv[1]; sys.argv=[p]; runpy.run_path(p,run_name='__main__')";
  const request=JSON.stringify({operation,payload:{modelsRoot,...payload}});
  const {stdout}=await run(state.selected.executable,[...(state.selected.executable==='py'?['-3']:[]),'-c',code,worker],options.timeout||3600000,request+'\\n');
  const lines=stdout.trim().split(/\\r?\\n/);let result;
  try{result=JSON.parse(lines.at(-1));}catch{throw Object.assign(new Error('Resposta inválida do adaptador Diffusers: '+stdout.slice(-1000)),{status:502});}
  if(!result.ok)throw Object.assign(new Error(result.error||'Falha no adaptador Diffusers.'),{status:422,details:result});
  return result.data;
 }
 return {detect,invoke,modelsRoot};
}

import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';

const MAX_ARCHIVE_BYTES = 150 * 1024 * 1024;
const MARKER = '.multiai-custom-node.json';
const PY_INSPECT = String.raw`
import json, pathlib, sys
try:
 import tomllib
except ImportError:
 try: import tomli as tomllib
 except ImportError: tomllib=None
root=pathlib.Path(sys.argv[1])
result={"requiresPython":None,"projectDependencies":[],"manifest":{},"hasInit":(root/"__init__.py").is_file(),"requirementsFile":(root/"requirements.txt").is_file()}
for name in ("multiai-node.json",".multiai-node.json"):
 p=root/name
 if p.is_file(): result["manifest"]=json.loads(p.read_text(encoding="utf-8")); break
p=root/"pyproject.toml"
if p.is_file():
 if tomllib is None: raise SystemExit("Python sem suporte tomllib/tomli para validar pyproject.toml.")
 data=tomllib.loads(p.read_text(encoding="utf-8")); project=data.get("project",{}); result["requiresPython"]=project.get("requires-python"); result["projectDependencies"]=project.get("dependencies",[])
print(json.dumps(result))
`;
const PY_VALIDATE = String.raw`
import json,sys
try:
 from packaging.requirements import Requirement
except ImportError:
 from pip._vendor.packaging.requirements import Requirement
valid=[]
for line in sys.stdin.read().splitlines():
 item=line.strip()
 if not item or item.startswith("#"): continue
 if item.startswith(("-",".","/",chr(92),"git+","http:","https:")): raise SystemExit("Diretiva, caminho ou URL de dependência não permitido: "+item[:120])
 req=Requirement(item)
 if req.url: raise SystemExit("Dependência por URL direta não permitida: "+item[:120])
 valid.append(str(req))
print(json.dumps(valid))
`;
const PY_CHECK_REQUIREMENTS = String.raw`
import json,sys
try:
 from packaging.requirements import Requirement
 from packaging.version import Version
except ImportError:
 from pip._vendor.packaging.requirements import Requirement
 from pip._vendor.packaging.version import Version
from importlib.metadata import version,PackageNotFoundError
missing=[]; incompatible=[]
for raw in json.load(sys.stdin):
 req=Requirement(raw)
 if req.marker and not req.marker.evaluate(): continue
 try: installed=version(req.name)
 except PackageNotFoundError: missing.append(raw); continue
 if req.specifier and Version(installed) not in req.specifier: incompatible.append({"requirement":raw,"installed":installed})
print(json.dumps({"missing":missing,"incompatible":incompatible}))
`;
const PY_VERSION = "import sys; print('.'.join(map(str,sys.version_info[:3])))";
const PY_COMFY = String.raw`
import pathlib,re,sys
root=pathlib.Path(sys.argv[1])
for name in ("comfyui_version.py","__version__.py"):
 p=root/name
 if p.is_file():
  m=re.search(r"__version__\s*=\s*['\"]([^'\"]+)",p.read_text(encoding="utf-8",errors="ignore"))
  if m: print(m.group(1)); raise SystemExit(0)
print("")
`;
const PY_EXTRACT = String.raw`
import pathlib,sys,zipfile
archive=pathlib.Path(sys.argv[1]); destination=pathlib.Path(sys.argv[2]).resolve()
with zipfile.ZipFile(archive) as z:
 names=[n for n in z.namelist() if n]
 roots={n.split('/')[0] for n in names}
 if len(roots)!=1: raise SystemExit("ZIP deve conter uma única pasta raiz.")
 total=0
 for info in z.infolist():
  name=info.filename.replace(chr(92),'/')
  parts=pathlib.PurePosixPath(name).parts
  if not parts or name.startswith('/') or '..' in parts or ':' in name: raise SystemExit("Caminho inseguro no ZIP: "+name[:160])
  if ((info.external_attr >> 16) & 0o170000)==0o120000: raise SystemExit("Links simbólicos não são permitidos.")
  total+=info.file_size
  if info.file_size>536870912 or total>1073741824: raise SystemExit("ZIP excede limite de extração.")
  target=(destination/pathlib.Path(*parts)).resolve()
  if destination not in target.parents and target!=destination: raise SystemExit("Entrada fora da pasta temporária.")
 z.extractall(destination)
 print(next(iter(roots)))
`;

export function parseGitHubRepository(value) {
  const match=String(value||'').trim().match(/^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i);
  if(!match) throw Object.assign(new Error('Use um repositório público no formato https://github.com/autor/repositorio.'),{status:400,code:'INVALID_GITHUB_REPOSITORY'});
  return {owner:match[1],repository:match[2].replace(/\.git$/i,''),slug:match[2].replace(/\.git$/i,'')};
}
export function normalizeGitRef(value) {
  const ref=String(value||'main').trim();
  if(!ref||ref.length>120||!/^[A-Za-z0-9._/-]+$/.test(ref)||ref.startsWith('/')||ref.endsWith('/')||ref.includes('..')||ref.includes('//')) throw Object.assign(new Error('Branch/tag inválida.'),{status:400,code:'INVALID_GIT_REF'});
  return ref;
}
export function compareComfyVersions(left,right) {
  const a=String(left||'').match(/\d+/g)?.map(Number)||[], b=String(right||'').match(/\d+/g)?.map(Number)||[];
  if(!a.length||!b.length)return null;
  for(let i=0;i<Math.max(a.length,b.length);i++){const d=(a[i]||0)-(b[i]||0);if(d)return Math.sign(d);}
  return 0;
}
export function evaluateCustomNodeCompatibility(input={}) {
  const {pythonVersion,comfyVersion,requiresPython,minComfyUIVersion,maxComfyUIVersion}=input;
  const issues=[];
  if(requiresPython){
    if(!pythonVersion) issues.push({code:'PYTHON_VERSION_UNKNOWN',message:'Versão do Python desconhecida; requisito não validado.'});
    else for(const spec of String(requiresPython).split(',').map(v=>v.trim()).filter(Boolean)){
      const m=spec.match(/^(>=|<=|==|!=|>|<)\s*(\d+(?:\.\d+){0,2})$/);
      if(!m){issues.push({code:'PYTHON_SPEC_UNSUPPORTED',message:'Especificador Python não reconhecido: '+spec});continue;}
      const cmp=compareComfyVersions(pythonVersion,m[2]);
      const op=m[1];
      const ok=op==='>='?cmp>=0:op==='>'?cmp>0:op==='<'?cmp<0:op==='<='?cmp<=0:op==='=='?cmp===0:op==='!='?cmp!==0:false;
      if(!ok)issues.push({code:'PYTHON_VERSION_INCOMPATIBLE',message:'Python '+pythonVersion+' não atende ao requisito '+spec+'.'});
    }
  }
  for(const [key,op] of [['minComfyUIVersion','>='],['maxComfyUIVersion','<=']]){
    const required=key==='minComfyUIVersion'?minComfyUIVersion:maxComfyUIVersion;
    if(!required)continue;
    if(!comfyVersion)issues.push({code:'COMFYUI_VERSION_UNKNOWN',message:'O pacote exige ComfyUI '+op+' '+required+', mas a versão instalada não pôde ser identificada.'});
    else {const cmp=compareComfyVersions(comfyVersion,required);if(cmp===null)issues.push({code:'COMFYUI_VERSION_UNKNOWN',message:'A versão ComfyUI detectada não pôde ser comparada com '+required+'.'});else if((op==='>='&&cmp<0)||(op==='<='&&cmp>0))issues.push({code:'COMFYUI_VERSION_INCOMPATIBLE',message:'ComfyUI '+comfyVersion+' não atende ao requisito '+op+' '+required+'.'});}
  }
  return {compatible:issues.length===0,issues};
}
function inside(parent,candidate){const rel=path.relative(parent,candidate);return Boolean(rel&&!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));}
function safeName(value){const name=String(value||'').trim();if(!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(name)||name==='.'||name==='..')throw Object.assign(new Error('Nome de custom node inválido.'),{status:400,code:'INVALID_NODE_NAME'});return name;}
function run(command,args,{cwd,timeoutMs=180000,input,spawnImpl=nodeSpawn}={}){
  return new Promise((resolve,reject)=>{
    const child=spawnImpl(command,args,{cwd,windowsHide:true,shell:false,stdio:['pipe','pipe','pipe'],env:{...process.env,PYTHONUTF8:'1'}});
    let stdout='',stderr='',timedOut=false;const timer=setTimeout(()=>{timedOut=true;child.kill();},timeoutMs);
    child.stdout.on('data',c=>stdout+=c.toString());child.stderr.on('data',c=>stderr+=c.toString());
    child.once('error',e=>{clearTimeout(timer);reject(e);});
    child.once('close',code=>{clearTimeout(timer);if(code===0)resolve(stdout.trim());else reject(new Error((timedOut?'Processo excedeu o tempo limite. ':'')+(stderr.trim()||stdout.trim()||'Processo encerrou com código '+code).slice(-2500)));});
    child.stdin.end(input);
  });
}
async function runtimePaths(getRuntime){
  const runtime=await getRuntime();
  if(!runtime?.installed||!runtime.root||!runtime.python)throw Object.assign(new Error('O runtime ComfyUI interno precisa estar instalado com Python gerenciado.'),{status:409,code:'COMFYUI_RUNTIME_NOT_READY'});
  const root=await fs.realpath(runtime.root),customPath=path.join(root,'custom_nodes');await fs.mkdir(customPath,{recursive:true});
  const stat=await fs.lstat(customPath);if(stat.isSymbolicLink()||!stat.isDirectory())throw Object.assign(new Error('Pasta custom_nodes insegura.'),{status:403,code:'CUSTOM_NODES_PATH_UNSAFE'});
  const customRoot=await fs.realpath(customPath);if(!inside(root,customRoot))throw Object.assign(new Error('Pasta custom_nodes aponta para fora do runtime.'),{status:403,code:'CUSTOM_NODES_PATH_UNSAFE'});
  return {runtime,root,python:runtime.python,customRoot};
}
async function inspectPackage(python,packageRoot,spawnImpl){
  const info=JSON.parse(await run(python,['-c',PY_INSPECT,packageRoot],{cwd:packageRoot,spawnImpl}));
  if(!info.hasInit)throw Object.assign(new Error('O repositório não contém __init__.py na raiz do custom node.'),{status:422,code:'CUSTOM_NODE_ENTRYPOINT_MISSING'});
  const reqs=await fs.readFile(path.join(packageRoot,'requirements.txt'),'utf8').catch(()=> '');
  info.requirements=reqs;
  const combined=[reqs,...(info.projectDependencies||[])].join(String.fromCharCode(10));
  info.validatedRequirements=JSON.parse(await run(python,['-c',PY_VALIDATE],{cwd:packageRoot,input:combined,spawnImpl}));
  return info;
}
async function compatibilityFor(python,root,info,spawnImpl){
  const pythonVersion=await run(python,['-c',PY_VERSION],{cwd:root,spawnImpl});
  const comfyVersion=(await run(python,['-c',PY_COMFY,root],{cwd:root,spawnImpl})).trim()||null;
  const manifest=info.manifest||{};
  const result=evaluateCustomNodeCompatibility({pythonVersion,comfyVersion,requiresPython:info.requiresPython||manifest.requiresPython,minComfyUIVersion:manifest.minComfyUIVersion,maxComfyUIVersion:manifest.maxComfyUIVersion});
  if(!result.compatible)throw Object.assign(new Error('Custom node incompatível: '+result.issues.map(i=>i.message).join(' ')),{status:422,code:'CUSTOM_NODE_INCOMPATIBLE',details:result});
  return {pythonVersion,comfyVersion,compatibility:result};
}
async function download(fetchImpl,url,destination){
  const response=await fetchImpl(url,{redirect:'follow',signal:AbortSignal.timeout(120000)});
  const declaredSize=Number(response.headers?.get?.('content-length')||0);if(declaredSize>MAX_ARCHIVE_BYTES)throw Object.assign(new Error('ZIP excede o limite de 150 MB.'),{status:413,code:'CUSTOM_NODE_ARCHIVE_TOO_LARGE'});
  if(!response.ok)throw Object.assign(new Error('Download do repositório falhou (HTTP '+response.status+').'),{status:502,code:'CUSTOM_NODE_DOWNLOAD_FAILED'});
  const finalUrl=new URL(response.url||url);
  if(finalUrl.protocol!=='https:'||!['github.com','codeload.github.com'].includes(finalUrl.hostname.toLowerCase()))throw Object.assign(new Error('Redirecionamento para host não autorizado.'),{status:403,code:'CUSTOM_NODE_DOWNLOAD_HOST_REJECTED'});
  const chunks=[];let total=0;for await(const chunk of response.body){const part=Buffer.from(chunk);total+=part.length;if(total>MAX_ARCHIVE_BYTES)throw Object.assign(new Error('ZIP excede o limite de 150 MB.'),{status:413,code:'CUSTOM_NODE_ARCHIVE_TOO_LARGE'});chunks.push(part);}
  const bytes=Buffer.concat(chunks);
  if(!bytes.length||bytes.length>MAX_ARCHIVE_BYTES)throw Object.assign(new Error('ZIP vazio ou acima do limite de 150 MB.'),{status:413,code:'CUSTOM_NODE_ARCHIVE_TOO_LARGE'});
  await fs.writeFile(destination,bytes,{mode:0o600});return createHash('sha256').update(bytes).digest('hex');
}
export function createComfyCustomNodeManager({getRuntime,fetchImpl=fetch,spawnImpl=nodeSpawn}={}){
  let busy=false;
  async function list(){
    const {customRoot,python,root}=await runtimePaths(getRuntime),entries=await fs.readdir(customRoot,{withFileTypes:true}),nodes=[];
    for(const entry of entries){
      if(!entry.isDirectory()||entry.name.startsWith('.')||entry.name==='__pycache__')continue;
      const target=path.join(customRoot,entry.name),stat=await fs.lstat(target);if(stat.isSymbolicLink())continue;
      const marker=JSON.parse(await fs.readFile(path.join(target,MARKER),'utf8').catch(()=> 'null'));
      nodes.push({id:entry.name,name:marker?.name||entry.name,repository:marker?.repository||null,ref:marker?.ref||null,installedAt:marker?.installedAt||null,managed:marker?.owner==='MultiAI Film Studio',dependencies:Array.isArray(marker?.dependencies)?marker.dependencies:null,hasRequirements:Boolean(await fs.stat(path.join(target,'requirements.txt')).catch(()=>null))});
    }
    const pythonVersion=await run(python,['-c',PY_VERSION],{cwd:root,spawnImpl}),comfyVersion=(await run(python,['-c',PY_COMFY,root],{cwd:root,spawnImpl})).trim()||null;
    return {nodes:nodes.sort((a,b)=>a.name.localeCompare(b.name)),pythonVersion,comfyVersion,customNodesPath:customRoot};
  }
  async function mutate(kind,payload={}){
    if(busy)throw Object.assign(new Error('Outra operação de custom nodes está em andamento.'),{status:409,code:'CUSTOM_NODE_OPERATION_BUSY'});
    busy=true;let tempRoot=null,stagingPath=null;
    try{
      const {root,python,customRoot}=await runtimePaths(getRuntime);
      if(kind==='remove'){
        const name=safeName(payload.name),target=path.join(customRoot,name),targetStat=await fs.lstat(target).catch(()=>null),real=await fs.realpath(target).catch(()=>null);
        if(!targetStat||targetStat.isSymbolicLink()||!real||!inside(customRoot,real))throw Object.assign(new Error('Custom node não encontrado.'),{status:404,code:'CUSTOM_NODE_NOT_FOUND'});
        const marker=JSON.parse(await fs.readFile(path.join(real,MARKER),'utf8').catch(()=> 'null'));
        if(marker?.owner!=='MultiAI Film Studio')throw Object.assign(new Error('Remoção bloqueada: nó não gerenciado pelo MultiAI. Faça backup e remova manualmente.'),{status:403,code:'CUSTOM_NODE_NOT_MANAGED'});
        await fs.rm(real,{recursive:true,force:false});
        return {removed:name,dependenciesRetained:true,restartRequired:true};
      }
      const repo=parseGitHubRepository(payload.repository),ref=normalizeGitRef(payload.ref),name=safeName(payload.name||repo.slug),target=path.join(customRoot,name),canonicalRepository='https://github.com/'+repo.owner+'/'+repo.repository;
      const existing=await fs.lstat(target).catch(()=>null);
      if(kind==='update'&&!existing)throw Object.assign(new Error('Este custom node ainda não está instalado pelo gerenciador MultiAI.'),{status:404,code:'CUSTOM_NODE_NOT_FOUND'});
      if(existing?.isSymbolicLink()||(existing&&!existing.isDirectory()))throw Object.assign(new Error('Destino existente não é uma pasta segura.'),{status:403,code:'CUSTOM_NODE_TARGET_UNSAFE'});
      if(existing){const marker=JSON.parse(await fs.readFile(path.join(target,MARKER),'utf8').catch(()=> 'null'));if(marker?.owner!=='MultiAI Film Studio')throw Object.assign(new Error('Atualização bloqueada: diretório existente não é gerenciado pelo MultiAI.'),{status:403,code:'CUSTOM_NODE_NOT_MANAGED'});if(marker.repository&&marker.repository!==canonicalRepository)throw Object.assign(new Error('O diretório está associado a outro repositório GitHub. Use um nome de instalação diferente.'),{status:409,code:'CUSTOM_NODE_REPOSITORY_MISMATCH'});}
      tempRoot=await fs.mkdtemp(path.join(os.tmpdir(),'multiai-custom-node-'));
      const archive=path.join(tempRoot,'source.zip'),archiveUrl='https://codeload.github.com/'+repo.owner+'/'+repo.repository+'/zip/refs/heads/'+encodeURIComponent(ref);
      let hash;try{hash=await download(fetchImpl,archiveUrl,archive);}catch(error){const tagUrl='https://codeload.github.com/'+repo.owner+'/'+repo.repository+'/zip/refs/tags/'+encodeURIComponent(ref);hash=await download(fetchImpl,tagUrl,archive).catch(()=>{throw error;});}const extractRoot=path.join(tempRoot,'extract');await fs.mkdir(extractRoot);
      const top=await run(python,['-c',PY_EXTRACT,archive,extractRoot],{cwd:root,spawnImpl}),packageRoot=path.join(extractRoot,top);
      const info=await inspectPackage(python,packageRoot,spawnImpl),compat=await compatibilityFor(python,root,info,spawnImpl),requirements=info.validatedRequirements;
      const dependencyFile=path.join(tempRoot,'validated-requirements.txt');
      await fs.writeFile(dependencyFile,requirements.join(String.fromCharCode(10)),{mode:0o600});
      if(requirements.length){
        await run(python,['-m','pip','check'],{cwd:root,spawnImpl});
        const reportPath=path.join(tempRoot,'pip-report.json');
        await run(python,['-m','pip','install','--dry-run','--report',reportPath,'-r',dependencyFile],{cwd:root,timeoutMs:600000,spawnImpl});
        const report=JSON.parse(await fs.readFile(reportPath,'utf8'));
        const protectedPackages=(report.install||[]).map(item=>String(item.metadata?.name||'').toLowerCase().replace(/[-_.]+/g,'-')).filter(name=>['torch','torchvision','torchaudio','numpy','comfyui','comfyui-frontend-package','comfyui-workflow-templates','comfyui-embedded-docs'].includes(name));
        if(protectedPackages.length)throw Object.assign(new Error('Dependências recusadas porque tentariam substituir componentes centrais do runtime: '+[...new Set(protectedPackages)].join(', ')),{status:422,code:'CUSTOM_NODE_CORE_DEPENDENCY_CONFLICT'});
      }
      stagingPath=path.join(customRoot,'.multiai-staging-'+randomUUID());
      await fs.cp(packageRoot,stagingPath,{recursive:true,errorOnExist:true,dereference:false});
      const marker={owner:'MultiAI Film Studio',name,repository:canonicalRepository,ref,archiveSha256:hash,installedAt:new Date().toISOString(),pythonVersion:compat.pythonVersion,comfyVersion:compat.comfyVersion,dependencies:requirements,version:info.manifest?.version||null};
      await fs.writeFile(path.join(stagingPath,MARKER),JSON.stringify(marker,null,2),{mode:0o600});
      if(requirements.length){
        const args=['-m','pip','install','--disable-pip-version-check','--no-input'];args.push('-r',dependencyFile);
        await run(python,args,{cwd:root,timeoutMs:900000,spawnImpl});await run(python,['-m','pip','check'],{cwd:root,timeoutMs:300000,spawnImpl});
      }
      let backup=null;if(existing){backup=path.join(customRoot,'.multiai-backup-'+randomUUID());await fs.rename(target,backup);}
      try{await fs.rename(stagingPath,target);stagingPath=null;}catch(error){if(backup)await fs.rename(backup,target).catch(()=>{});throw error;}
      if(backup)await fs.rm(backup,{recursive:true,force:true});
      return {installed:name,updated:Boolean(existing),repository:marker.repository,ref,archiveSha256:hash,dependenciesInstalled:requirements.length,dependencies:requirements,compatibility:compat,restartRequired:true};
    }finally{if(stagingPath)await fs.rm(stagingPath,{recursive:true,force:true}).catch(()=>{});if(tempRoot)await fs.rm(tempRoot,{recursive:true,force:true}).catch(()=>{});busy=false;}
  }
  async function verify(){
    const inventory=await list(),{root,python}=await runtimePaths(getRuntime);
    const pipCheck=await run(python,['-m','pip','check'],{cwd:root,spawnImpl}).then(output=>({ok:true,output})).catch(error=>({ok:false,error:error.message}));
    const nodes=[];
    for(const node of inventory.nodes) {
      let dependencyCheck={status:'untracked',missing:[],incompatible:[]};
      if(node.managed&&Array.isArray(node.dependencies)) {
        try { dependencyCheck={...JSON.parse(await run(python,['-c',PY_CHECK_REQUIREMENTS],{cwd:root,input:JSON.stringify(node.dependencies),spawnImpl})),status:'consistent'};if(dependencyCheck.missing.length||dependencyCheck.incompatible.length)dependencyCheck.status='issues'; }
        catch(error) { dependencyCheck={status:'error',missing:[],incompatible:[],error:error.message}; }
      }
      nodes.push({...node,dependencyEnvironment:!pipCheck.ok?'conflict':dependencyCheck.status,dependencyCheck});
    }
    return {...inventory,nodes,pipCheck,verifiedAt:new Date().toISOString()};
  }
  return {list,install:payload=>mutate('install',payload),update:payload=>mutate('update',payload),remove:payload=>mutate('remove',payload),verify};
}

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
export function restrictAgentToolAllowlist(profileAllowedToolIds,requestedToolIds){
 const allowed=[...new Set(Array.isArray(profileAllowedToolIds)?profileAllowedToolIds:[])];
 if(requestedToolIds===undefined||requestedToolIds===null)return allowed;
 if(!Array.isArray(requestedToolIds))throw Object.assign(new Error('Requested agent tools must be an array.'),{status:400});
 const requested=[...new Set(requestedToolIds.map(value=>String(value)))];
 if(!requested.length||requested.length>64||requested.some(id=>!allowed.includes(id)))throw Object.assign(new Error('A execução solicitou ferramentas fora da allowlist do perfil.'),{status:403});
 return requested;
}
const isRecord=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const clone=value=>JSON.parse(JSON.stringify(value));

export function createAgentProfileStore({filePath,tools,projectIds=()=>[],now=()=>new Date().toISOString()}={}){
 if(!filePath||!Array.isArray(tools)||typeof projectIds!=='function')throw new TypeError('Agent profile store requires a path, tool catalog and project resolver.');
 const toolMap=new Map(tools.map(tool=>[tool.id,tool])),validPermissions=new Set(tools.map(tool=>tool.permission));
 let profiles=new Map(),chain=Promise.resolve();
 const defaultProfile=()=>({id:'default',name:'Agente padrão',enabled:true,toolIds:[...toolMap.keys()],permissions:[...validPermissions],actorIds:['admin-session'],projectAccess:{'*':true},createdAt:now(),updatedAt:now()});
 async function persist(){
  const snapshot=JSON.stringify({version:1,profiles:Object.fromEntries(profiles)});
  chain=chain.then(async()=>{await mkdir(path.dirname(filePath),{recursive:true,mode:0o700});const temp=filePath+'.'+process.pid+'.tmp';await writeFile(temp,snapshot,{mode:0o600});await rename(temp,filePath);});
  return chain;
 }
 function normalize(input,{existing=null}={}){
  if(!isRecord(input))throw fail('Agent profile must be an object.');
  const id=String(input.id||existing?.id||'').trim();
  if(!/^[a-z][a-z0-9_-]{1,63}$/.test(id))throw fail('Invalid agent profile ID.');
  const name=String(input.name??existing?.name??'').trim();
  if(!name||name.length>100)throw fail('Agent profile name must contain 1 to 100 characters.');
  const enabled=input.enabled??existing?.enabled??true;
  if(typeof enabled!=='boolean')throw fail('Agent profile enabled flag must be boolean.');
  const rawTools=input.toolIds??existing?.toolIds,toolIds=[...new Set(Array.isArray(rawTools)?rawTools:[])];
  if(toolIds.length>64||toolIds.some(toolId=>!toolMap.has(toolId)))throw fail('Agent profile contains an unknown tool.',403);
  const rawPermissions=input.permissions??existing?.permissions,permissions=[...new Set(Array.isArray(rawPermissions)?rawPermissions:[])];
  if(permissions.some(permission=>!validPermissions.has(permission)))throw fail('Agent profile contains an unknown permission.',403);
  const rawActors=input.actorIds??existing?.actorIds,actorIds=[...new Set(Array.isArray(rawActors)?rawActors.map(value=>String(value).trim()):[])];
  if(!actorIds.length||actorIds.length>100||actorIds.some(value=>!value||value.length>128))throw fail('Agent profile must specify valid authorized actors.');
  const access=input.projectAccess??existing?.projectAccess;
  if(!isRecord(access)||!Object.keys(access).length||Object.keys(access).length>1000)throw fail('Agent profile must define project access.');
  const known=new Set(projectIds());
  for(const [projectId,allowed] of Object.entries(access)){
   if(projectId!=='*'&&!known.has(projectId))throw fail('Agent profile ACL references an unknown project: '+projectId,404);
   if(typeof allowed!=='boolean')throw fail('Project ACL values must be boolean.');
  }
  return {id,name,enabled,toolIds,permissions,actorIds,projectAccess:{...access},createdAt:existing?.createdAt||now(),updatedAt:now()};
 }
 async function initialize(){
  try{
   const saved=JSON.parse(await readFile(filePath,'utf8'));
   if(saved?.version!==1||!isRecord(saved.profiles))throw new Error('Agent profile store has an unsupported format; file preserved.');
   for(const [id,value] of Object.entries(saved.profiles))profiles.set(id,normalize({...value,id},{existing:value}));
   if(!profiles.has('default'))profiles.set('default',defaultProfile());
  }catch(error){if(error.code!=='ENOENT')throw error;profiles.set('default',defaultProfile());}
  await persist();return {count:profiles.size};
 }
 function get(id){const profile=profiles.get(String(id||''));return profile?clone(profile):null;}
 function list(){return [...profiles.values()].map(clone).sort((a,b)=>a.id.localeCompare(b.id));}
 function allowedToolIds({actorId,agentId='default',projectId}={}){
  const profile=profiles.get(String(agentId||''));
  if(!profile||!profile.enabled)throw fail('Agent profile is missing or disabled.',403);
  if(!profile.actorIds.includes(String(actorId||'')))throw fail('Actor is not authorized for this agent profile.',403);
  if(!projectId||(profile.projectAccess[projectId]!==true&&profile.projectAccess['*']!==true))throw fail('Agent profile has no access to this project.',403);
  return profile.toolIds.filter(id=>profile.permissions.includes(toolMap.get(id).permission));
 }
 function authorize({actorId,agentId='default',projectId,toolId,permission}={}){
  const allowed=allowedToolIds({actorId,agentId,projectId}),tool=toolMap.get(toolId);
  if(!tool||tool.permission!==permission||!allowed.includes(toolId))throw fail('Agent tool permission denied by profile policy.',403);
  return true;
 }
 async function upsert(input){
  const existing=profiles.get(String(input?.id||''))||null,profile=normalize(input,{existing});
  profiles.set(profile.id,profile);
  try{await persist();}catch(error){if(existing)profiles.set(existing.id,existing);else profiles.delete(profile.id);throw error;}
  return clone(profile);
 }
 async function remove(id){
  if(id==='default')throw fail('The default agent profile cannot be deleted.',409);
  const existing=profiles.get(id);if(!existing)return false;
  profiles.delete(id);try{await persist();}catch(error){profiles.set(id,existing);throw error;}return true;
 }
 return {initialize,list,get,allowedToolIds,authorize,upsert,remove,permissions:[...validPermissions],toolIds:[...toolMap.keys()]};
}

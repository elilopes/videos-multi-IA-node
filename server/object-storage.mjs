import { promises as fs, createWriteStream } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
const valid=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v);
const safeName=v=>path.basename(String(v||'arquivo')).replace(/[^a-zA-Z0-9._-]/g,'_').slice(0,180)||'arquivo';
export function createObjectStorageService({root,maxBytes=250*1024*1024}){
 if(!root||!Number.isSafeInteger(maxBytes)||maxBytes<1)throw new TypeError('Configuração de armazenamento inválida.');
 const metaRoot=path.join(root,'metadata'),projectMetaRoot=id=>path.join(metaRoot,id);
 const metaPath=(projectId,id)=>path.join(projectMetaRoot(projectId),id+'.json'),legacyMetaPath=id=>path.join(metaRoot,id+'.json');
 const filePath=(projectId,id)=>path.join(root,'objects',projectId,id.slice(0,2),id);
 const put=async(req,{projectId,objectId,filename,mimeType})=>{
  if(!valid(projectId))throw Object.assign(new Error('projectId inválido.'),{status:400});
  const id=valid(objectId)?objectId:randomUUID(),target=filePath(projectId,id),metadataTarget=metaPath(projectId,id);
  const temp=path.join(root,'tmp',projectId+'-'+id+'-'+randomUUID()+'.part');
  await fs.mkdir(path.dirname(temp),{recursive:true,mode:0o700});
  const out=createWriteStream(temp,{flags:'wx',mode:0o600}),digest=createHash('sha256');let size=0,tooLarge=false,outputError=null;
  out.on('error',error=>{outputError=error;});
  try{for await(const rawChunk of req){const chunk=Buffer.from(rawChunk);size+=chunk.length;if(size>maxBytes){tooLarge=true;continue;}if(!tooLarge){digest.update(chunk);if(!out.write(chunk))await once(out,'drain');}}
   if(outputError)throw outputError;await new Promise((resolve,reject)=>{out.once('error',reject);out.end(resolve);});
  }catch(error){out.destroy();await fs.rm(temp,{force:true});if(req.destroyed&&!req.complete)throw Object.assign(new Error('A conexão foi interrompida durante o envio do arquivo.'),{status:400});throw error;}
  if(tooLarge){await fs.rm(temp,{force:true});throw Object.assign(new Error('Arquivo excede o limite configurado de '+maxBytes+' bytes.'),{status:413});}
  if(!size){await fs.rm(temp,{force:true});throw Object.assign(new Error('Arquivo vazio.'),{status:400});}
  await fs.mkdir(path.dirname(target),{recursive:true,mode:0o700});await fs.mkdir(path.dirname(metadataTarget),{recursive:true,mode:0o700});
  const metadata={id,projectId,filename:safeName(filename),mimeType:String(mimeType||'application/octet-stream').slice(0,120),size,sha256:digest.digest('hex'),createdAt:new Date().toISOString(),storage:'node-object-store'};
  const metaTemp=metadataTarget+'.'+randomUUID()+'.tmp';let createdObject=false;
  try{await fs.link(temp,target);createdObject=true;await fs.writeFile(metaTemp,JSON.stringify(metadata),{mode:0o600,flag:'wx'});await fs.link(metaTemp,metadataTarget);}
  catch(error){if(createdObject)await fs.rm(target,{force:true});await fs.rm(metaTemp,{force:true});if(error.code==='EEXIST')throw Object.assign(new Error('ID de objeto já existe neste projeto.'),{status:409});throw error;}
  finally{await fs.rm(temp,{force:true});await fs.rm(metaTemp,{force:true});}
  return metadata;
 };
 const get=async(projectId,id)=>{
  if(!valid(projectId)||!valid(id))throw Object.assign(new Error('Referência inválida.'),{status:400});
  let metadata,usedPath=metaPath(projectId,id);
  try{metadata=JSON.parse(await fs.readFile(usedPath,'utf8'));}
  catch(error){if(error.code!=='ENOENT')throw Object.assign(new Error('Metadados do arquivo inválidos.'),{status:500});usedPath=legacyMetaPath(id);try{metadata=JSON.parse(await fs.readFile(usedPath,'utf8'));}catch(e){if(e.code!=='ENOENT')throw Object.assign(new Error('Metadados do arquivo inválidos.'),{status:500});throw Object.assign(new Error('Arquivo não encontrado.'),{status:404});}}
  if(metadata.projectId!==projectId||metadata.id!==id)throw Object.assign(new Error('Arquivo não encontrado neste projeto.'),{status:404});
  const storedPath=filePath(projectId,id);try{await fs.access(storedPath);}catch{throw Object.assign(new Error('Arquivo não encontrado.'),{status:404});}
  return {metadata,path:storedPath,metadataPath:usedPath};
 };
 const list=async(projectId,{limit=50,offset=0}={})=>{
  if(!valid(projectId))throw Object.assign(new Error('projectId inválido.'),{status:400});
  if(!Number.isInteger(limit)||limit<1||limit>200||!Number.isInteger(offset)||offset<0)throw Object.assign(new Error('Paginação inválida.'),{status:400});
  let names=[];try{names=await fs.readdir(projectMetaRoot(projectId));}catch(e){if(e.code!=='ENOENT')throw e;}
  const records=[];for(const name of names.filter(n=>/^[a-zA-Z0-9_-]{1,128}\.json$/.test(n))){try{const m=JSON.parse(await fs.readFile(path.join(projectMetaRoot(projectId),name),'utf8'));if(m.projectId===projectId&&m.id===name.slice(0,-5))records.push(m);}catch{}}
  records.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
  return {objects:records.slice(offset,offset+limit),page:{limit,offset,total:records.length,hasMore:offset+limit<records.length}};
 };
 const remove=async(projectId,id)=>{const item=await get(projectId,id);await fs.rm(item.path,{force:true});await fs.rm(item.metadataPath,{force:true});return {deleted:true,id};};
 return {put,get,list,remove,maxBytes};
}

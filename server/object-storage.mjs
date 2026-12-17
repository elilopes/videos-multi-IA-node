import { promises as fs, createWriteStream } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
const valid=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v);
const safeName=v=>path.basename(String(v||'arquivo')).replace(/[^a-zA-Z0-9._-]/g,'_').slice(0,180)||'arquivo';
export function createObjectStorageService({root,maxBytes=250*1024*1024}){
 const metaRoot=path.join(root,'metadata');
 const filePath=(projectId,id)=>path.join(root,'objects',projectId,id.slice(0,2),id);
 const put=async(req,{projectId,objectId,filename,mimeType})=>{
  if(!valid(projectId))throw Object.assign(new Error('projectId inválido.'),{status:400});
  const id=valid(objectId)?objectId:randomUUID(),temp=path.join(root,'tmp',id+'.part');
  await fs.mkdir(path.dirname(temp),{recursive:true,mode:0o700});
  const out=createWriteStream(temp,{flags:'wx',mode:0o600}),digest=createHash('sha256');
  let size=0,tooLarge=false,outputError=null;
  out.on('error',error=>{outputError=error;});
  try{
   for await(const rawChunk of req){
    const chunk=Buffer.from(rawChunk);size+=chunk.length;
    if(size>maxBytes){tooLarge=true;continue;}
    if(!tooLarge){digest.update(chunk);if(!out.write(chunk))await once(out,'drain');}
   }
   if(outputError)throw outputError;
   await new Promise((resolve,reject)=>{out.once('error',reject);out.end(resolve);});
  }catch(error){
   out.destroy();await fs.rm(temp,{force:true});
   if(req.destroyed&&!req.complete)throw Object.assign(new Error('A conexão foi interrompida durante o envio do arquivo.'),{status:400});
   throw error;
  }
  if(tooLarge){await fs.rm(temp,{force:true});throw Object.assign(new Error('Arquivo excede o limite de 250 MiB. Reduza o tamanho do vídeo e tente novamente.'),{status:413});}
  if(!size){await fs.rm(temp,{force:true});throw Object.assign(new Error('Arquivo vazio.'),{status:400});}
  const target=filePath(projectId,id);await fs.mkdir(path.dirname(target),{recursive:true,mode:0o700});
  try{await fs.link(temp,target);}catch(error){await fs.rm(temp,{force:true});if(error.code==='EEXIST')throw Object.assign(new Error('ID de objeto já existe.'),{status:409});throw error;}
  await fs.rm(temp,{force:true});
  const metadata={id,projectId,filename:safeName(filename),mimeType:String(mimeType||'application/octet-stream').slice(0,120),size,sha256:digest.digest('hex'),createdAt:new Date().toISOString(),storage:'node-object-store'};
  await fs.mkdir(metaRoot,{recursive:true,mode:0o700});
  const metaTemp=path.join(metaRoot,id+'.'+process.pid+'.tmp');
  await fs.writeFile(metaTemp,JSON.stringify(metadata),{mode:0o600,flag:'wx'});
  await fs.rename(metaTemp,path.join(metaRoot,id+'.json'));
  return metadata;
 };
 const get=async(projectId,id)=>{
  if(!valid(projectId)||!valid(id))throw Object.assign(new Error('Referência inválida.'),{status:400});
  let metadata;try{metadata=JSON.parse(await fs.readFile(path.join(metaRoot,id+'.json'),'utf8'));}catch{throw Object.assign(new Error('Arquivo não encontrado.'),{status:404});}
  if(metadata.projectId!==projectId)throw Object.assign(new Error('Arquivo não encontrado neste projeto.'),{status:404});
  return {metadata,path:filePath(projectId,id)};
 };
 const remove=async(projectId,id)=>{const item=await get(projectId,id);await fs.rm(item.path,{force:true});await fs.rm(path.join(metaRoot,id+'.json'),{force:true});return {deleted:true,id};};
 return {put,get,remove,maxBytes};
}

import { useEffect, useState } from 'react';
import { Download, CloudUpload, RefreshCw, Copy, Film } from 'lucide-react';
import { db } from '../lib/db';
import type { GeneratedAsset } from '../lib/types';
import { hydrateProjectSnapshot, syncProjectSnapshot } from '../lib/project-sync';

declare global { interface Window { google?: { accounts?: { oauth2?: { initTokenClient: (config:{client_id:string;scope:string;callback:(response:{access_token?:string;error?:string})=>void})=>{requestAccessToken:()=>void} } } } } }

const clientId=import.meta.env.VITE_GOOGLE_DRIVE_CLIENT_ID as string|undefined;
function driveToken():Promise<string>{
 return new Promise((resolve,reject)=>{
  const start=()=>{
   const oauth=window.google?.accounts?.oauth2;
   if(!oauth){reject(new Error('Google Identity Services não foi carregado.'));return;}
   const client=oauth.initTokenClient({client_id:clientId!,scope:'https://www.googleapis.com/auth/drive.file',callback:r=>r.access_token?resolve(r.access_token):reject(new Error(r.error||'Autorização do Google Drive não concluída.'))});
   client.requestAccessToken();
  };
  if(window.google?.accounts?.oauth2){start();return;}
  const script=document.createElement('script');script.src='https://accounts.google.com/gsi/client';script.async=true;script.onload=start;script.onerror=()=>reject(new Error('Não foi possível carregar a autenticação Google.'));
  document.head.appendChild(script);
 });
}
export default function MediaLibraryPanel({projectId,onNotice}:{projectId:string;onNotice:(message:string)=>void}){
 const [assets,setAssets]=useState<GeneratedAsset[]>([]);const [busy,setBusy]=useState('');const [uploading,setUploading]=useState(false);const [migrating,setMigrating]=useState(false);
 const refresh=async()=>{await hydrateProjectSnapshot(projectId).catch(()=>{});setAssets(await db.generatedAssets.where('projectId').equals(projectId).reverse().sortBy('createdAt'));};
 useEffect(()=>{void refresh();},[projectId]);
 const uploadCentral=async(file?:File)=>{if(!file)return;if(file.size>250*1024*1024){onNotice("O arquivo excede o limite de 250 MiB.");return;}setUploading(true);try{const response=await fetch("/api/storage/objects/"+crypto.randomUUID()+"?projectId="+encodeURIComponent(projectId)+"&filename="+encodeURIComponent(file.name),{method:"PUT",credentials:"same-origin",headers:{"content-type":file.type||"application/octet-stream"},body:file});const data=await response.json();if(!response.ok)throw new Error(data.error||"Falha ao armazenar arquivo.");const object=data.object;const asset:GeneratedAsset={id:crypto.randomUUID(),projectId,runId:"object-"+object.id,sourceUrl:"/api/storage/objects/"+object.id+"?projectId="+encodeURIComponent(projectId),filename:object.filename,mimeType:object.mimeType,size:object.size,status:"available",createdAt:object.createdAt,updatedAt:object.createdAt};await db.generatedAssets.add(asset);await syncProjectSnapshot(projectId);onNotice("Arquivo armazenado e metadados sincronizados com o projeto.");await refresh();}catch(e){onNotice(e instanceof Error?e.message:"Falha no upload central.");}finally{setUploading(false);}};
 const migrateLocal=async()=>{setMigrating(true);try{const local=await db.generatedAssets.where('projectId').equals(projectId).toArray();const pending=local.filter(asset=>asset.blob);let moved=0;for(const asset of pending){const response=await fetch('/api/storage/objects/'+crypto.randomUUID()+'?projectId='+encodeURIComponent(projectId)+'&filename='+encodeURIComponent(asset.filename),{method:'PUT',credentials:'same-origin',headers:{'content-type':asset.mimeType||'application/octet-stream'},body:asset.blob});const data=await response.json();if(!response.ok)throw new Error(data.error||'Falha ao migrar '+asset.filename);const next={...asset,sourceUrl:'/api/storage/objects/'+data.object.id+'?projectId='+encodeURIComponent(projectId),size:data.object.size,status:'available' as const,updatedAt:new Date().toISOString()};delete next.blob;await db.generatedAssets.put(next);moved++;}if(moved)await syncProjectSnapshot(projectId);onNotice(moved?moved+' arquivo(s) local(is) migrado(s) para o armazenamento central.':'Não há blobs locais pendentes para migrar.');await refresh();}catch(e){onNotice(e instanceof Error?e.message:'Falha na migração dos arquivos locais.');}finally{setMigrating(false);}};
 const saveDrive=async(asset:GeneratedAsset)=>{
  if(!clientId){onNotice('Configure VITE_GOOGLE_DRIVE_CLIENT_ID com o OAuth Client ID Web do Google Cloud para habilitar o Drive.');return;}
  if(!asset.sourceUrl.startsWith('https://')&&!asset.sourceUrl.startsWith('/api/storage/')){onNotice('Este resultado está em Google Cloud Storage (gs://). O envio ao Drive exige primeiro um fluxo autenticado de exportação do GCS.');return;}
  setBusy(asset.id);
  try{
   const token=await driveToken();
   const source=await fetch(asset.sourceUrl,{mode:'cors',credentials:'same-origin'});
   if(!source.ok)throw new Error('O provedor não permitiu buscar o arquivo para transferência ao Drive (HTTP '+source.status+').');
   const blob=await source.blob();
   if(!blob.size)throw new Error('O arquivo remoto retornou vazio.');
   const metadata={name:asset.filename,mimeType:asset.mimeType};
   const boundary='multiai_'+crypto.randomUUID().replace(/-/g,'');
   const body=new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(metadata)+'\r\n--'+boundary+'\r\nContent-Type: '+asset.mimeType+'\r\n\r\n',blob,'\r\n--'+boundary+'--']);
   const upload=await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'multipart/related; boundary='+boundary},body});
   const data=await upload.json().catch(()=>({}));
   if(!upload.ok)throw new Error(data.error?.message||'Google Drive recusou o upload.');
   await db.generatedAssets.update(asset.id,{googleDriveFileId:data.id,googleDriveWebViewLink:typeof data.webViewLink==='string'&&/^https:\/\//i.test(data.webViewLink)?data.webViewLink:undefined,updatedAt:new Date().toISOString()});
   await syncProjectSnapshot(projectId).catch(()=>{});
   onNotice('Vídeo enviado ao Google Drive: '+(data.name||asset.filename));await refresh();
  }catch(e){onNotice(e instanceof Error?e.message:'Falha ao salvar no Google Drive.');}
  finally{setBusy('');}
 };
 const providerLabel=(asset:GeneratedAsset)=>asset.providerId==='veo'?'Google Veo':asset.providerId==='kling'?'Kling':asset.providerId==='runway'?'Runway':asset.providerId==='openai'?'OpenAI Sora':asset.providerId==='byteplus'?'Seedance (BytePlus)':asset.providerId==='minimax'?'Hailuo (MiniMax)':asset.providerId==='replicate'?'Replicate':asset.providerId==='fal'?'fal.ai':asset.providerId==='external'?'Vídeo externo':asset.providerId==='ai-upscale'?'Super-resolução IA':asset.providerId==='ai-enhancement'?'Edição automática IA':asset.providerId==='local'?(asset.model?'IA local · '+asset.model:'Avatar & Lip Sync · Local'):'Provedor local';
 const downloadUrl=(asset:GeneratedAsset)=>asset.sourceUrl.startsWith('/api/storage/')?(asset.sourceUrl+(asset.sourceUrl.includes('?')?'&':'?')+'download=1'):asset.sourceUrl;
 return <section className="section-block">
  <div className="section-heading"><div><h2>Biblioteca de mídia do projeto</h2><p>Arquivos binários no armazenamento central do backend e referências remotas dos provedores.</p></div><div className="context-inline-actions"><label className="secondary-button">{uploading?"Enviando…":"Enviar arquivo"}<input type="file" hidden disabled={uploading||migrating} onChange={e=>void uploadCentral(e.target.files?.[0])}/></label><button className="secondary-button" disabled={migrating||uploading} onClick={()=>void migrateLocal()}>{migrating?"Migrando…":"Migrar arquivos locais"}</button><button className="text-button" onClick={()=>void refresh()}><RefreshCw size={14}/> Atualizar</button></div></div>
  {!assets.length?<p className="planner-note">Nenhum resultado de geração foi registrado na biblioteca deste projeto.</p>:<div className="conversation-list">{assets.map(asset=><article className="conversation-row" key={asset.id}><div className="provider-icon"><Film size={18}/></div><div><strong>{asset.filename}</strong><small>{providerLabel(asset)}{asset.model&&asset.providerId!=='local'?' · '+asset.model:''} · {asset.sourceUrl.startsWith('/api/storage/')?'Object storage central':asset.blob?'Arquivo local':'Arquivo remoto'} · {new Date(asset.createdAt).toLocaleString('pt-BR')}</small>{asset.googleDriveFileId&&<small>Google Drive ID: {asset.googleDriveFileId}{asset.googleDriveWebViewLink&&<> · <a href={asset.googleDriveWebViewLink} target="_blank" rel="noreferrer">Abrir no Drive</a></>}</small>}{asset.sourceUrl.startsWith('gs://')?<small>Destino GCS: {asset.sourceUrl}</small>:<a href={asset.sourceUrl} target="_blank" rel="noreferrer">{asset.sourceUrl.startsWith('/api/storage/')?'Visualizar vídeo salvo':'Abrir arquivo remoto'}</a>}</div><div className="context-inline-actions">{!asset.sourceUrl.startsWith('gs://')&&<a className="secondary-button" href={downloadUrl(asset)} download={asset.filename} target={asset.sourceUrl.startsWith('/api/storage/')?undefined:'_blank'} rel={asset.sourceUrl.startsWith('/api/storage/')?undefined:'noreferrer'}><Download size={14}/> Download manual</a>}<button className="secondary-button" disabled={busy===asset.id||asset.sourceUrl.startsWith('gs://')} onClick={()=>void saveDrive(asset)}><CloudUpload size={14}/>{busy===asset.id?'Enviando…':'Salvar no Drive'}</button><button className="icon-button" title="Copiar localização" onClick={()=>{void navigator.clipboard.writeText(asset.sourceUrl);onNotice('Localização do resultado copiada.');}}><Copy size={14}/></button></div></article>)}</div>}
 </section>;
}

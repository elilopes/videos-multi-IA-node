import { useEffect, useState } from 'react';
import { FolderOpen, Save, RefreshCw, HardDrive } from 'lucide-react';

type StorageSettings={configured:boolean;directory:string;storage?:string};
export default function NativeWorkflowStorageSettings({onNotice}:{onNotice:(message:string)=>void}){
 const [directory,setDirectory]=useState('');
 const [current,setCurrent]=useState<StorageSettings>({configured:false,directory:''});
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const load=async()=>{
  const response=await fetch('/api/workflows/native/storage',{credentials:'same-origin'});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error||'Não foi possível consultar a pasta de workflows.');
  setCurrent(data);setDirectory(data.directory||'');
 };
 useEffect(()=>{void load().catch(e=>setError(String(e)));},[]);
 const save=async()=>{
  setBusy(true);setError('');
  try{
   const response=await fetch('/api/workflows/native/storage',{method:'PUT',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({directory})});
   const data=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(data.error||'Não foi possível configurar a pasta.');
   setCurrent(data);setDirectory(data.directory||'');
   onNotice(data.configured?'Pasta da biblioteca MultiAI configurada e testada.':'Armazenamento em pasta desativado; os workflows continuarão no navegador.');
  }catch(e){setError(String(e));}
  finally{setBusy(false);}
 };
 return <section className="settings-card">
  <div className="settings-icon"><FolderOpen/></div>
  <h3>Biblioteca nativa MultiAI — pasta de workflows</h3>
  <p>Além do IndexedDB do navegador, o MultiAI pode gravar cópias dos workflows em uma pasta do computador que executa o backend Node.js. A pasta é organizada por projeto e os arquivos JSON preservam o workflow visual original e o grafo API.</p>
  <label>Caminho absoluto da pasta<input value={directory} onChange={e=>setDirectory(e.target.value)} placeholder={/Win/.test(navigator.platform)?'C:\\MultiAI\\Workflows':'/home/usuario/MultiAI/Workflows'} spellCheck={false}/></label>
  <div className="context-inline-actions"><button className="primary-button" disabled={busy} onClick={()=>void save()}><Save size={14}/>{busy?' Testando e salvando…':' Salvar e testar pasta'}</button><button className="secondary-button" disabled={busy} onClick={()=>{setDirectory('');void (async()=>{setBusy(true);try{const response=await fetch('/api/workflows/native/storage',{method:'PUT',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({directory:''})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Falha ao desativar pasta.');setCurrent(data);onNotice('Cópia em pasta desativada.');}catch(e){setError(String(e));}finally{setBusy(false);}})();}}><RefreshCw size={14}/> Usar somente navegador</button></div>
  <p><strong>Estado:</strong> {current.configured?'Pasta ativa':'Pasta não configurada'}</p>
  {current.configured&&<p><HardDrive size={13}/> {current.directory}</p>}
  <p className="planner-note">Importante: o caminho é do computador/servidor onde o Node.js está executando, não necessariamente do dispositivo que abriu o navegador. Em hospedagem remota, a pasta ficará no servidor. Para escolher a pasta diretamente no explorador de arquivos do Windows será necessário um seletor nativo na versão desktop; no navegador, informe o caminho absoluto.</p>
  {error&&<p className="error-text" role="alert">{error}</p>}
 </section>;
}

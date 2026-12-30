import { useEffect, useMemo, useState } from 'react';
import { Download, Scissors, Trash2, Save, FolderPlus } from 'lucide-react';
import { db, makeId, now } from '../lib/db';
import { syncProjectSnapshot } from '../lib/project-sync';

type CaptionAsset={id:string;filename:string;sourceUrl:string;mimeType:string;size:number};
type Segment={id:string;start:number;end:number;text:string};
const stamp=(value:number)=>{const ms=Math.max(0,Math.round(value*1000));const h=Math.floor(ms/3600000),m=Math.floor(ms%3600000/60000),s=Math.floor(ms%60000/1000),f=ms%1000;return [String(h).padStart(2,'0'),String(m).padStart(2,'0'),String(s).padStart(2,'0')].join(':')+','+String(f).padStart(3,'0');};
const parseTime=(value:string)=>{const p=value.trim().replace(',','.').split(':').map(Number);if(p.some(Number.isNaN))return NaN;return p.length===3?p[0]*3600+p[1]*60+p[2]:p.length===2?p[0]*60+p[1]:NaN;};
const parseCaptions=(raw:string):Segment[]=>raw.replace(/^\uFEFF/,'').replace(/\r/g,'').split(/\n\s*\n/).map((block,index)=>{const lines=block.trim().split('\n');const timeIndex=lines.findIndex(x=>x.includes('-->'));if(timeIndex<0)return null;const match=lines[timeIndex].match(/([\d:. ,]+)\s*-->\s*([\d:. ,]+)/);if(!match)return null;const start=parseTime(match[1]),end=parseTime(match[2]);if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return null;return{id:'cap-'+index+'-'+start,start,end,text:lines.slice(timeIndex+1).join('\n').trim()};}).filter((x):x is Segment=>Boolean(x)); 
export default function SubtitleTimelineEditor({assets,projectId,onNotice}:{assets:CaptionAsset[];projectId:string;onNotice:(message:string)=>void}){
 const source=useMemo(()=>assets.find(x=>/\.srt$/i.test(x.filename))||assets.find(x=>/\.vtt$/i.test(x.filename)),[assets]);
 const [segments,setSegments]=useState<Segment[]>([]),[selected,setSelected]=useState(''),[loading,setLoading]=useState(false),[saving,setSaving]=useState(false);
 const duration=Math.max(1,...segments.map(x=>x.end));
 useEffect(()=>{let alive=true;if(!source)return;setLoading(true);fetch(source.sourceUrl,{credentials:'same-origin'}).then(r=>{if(!r.ok)throw new Error('Não foi possível carregar o arquivo de legenda.');return r.text();}).then(raw=>{if(!alive)return;const parsed=parseCaptions(raw);setSegments(parsed);setSelected(parsed[0]?.id||'');}).catch(e=>onNotice(e instanceof Error?e.message:'Falha ao abrir legendas.')).finally(()=>{if(alive)setLoading(false);});return()=>{alive=false;};},[source?.id]);
 const active=segments.find(x=>x.id===selected)||null;
 const update=(id:string,patch:Partial<Segment>)=>setSegments(current=>current.map(x=>x.id===id?{...x,...patch}:x));
 const split=()=>{if(!active)return;const words=active.text.trim().split(/\s+/);if(words.length<2){onNotice('O segmento precisa ter pelo menos duas palavras para dividir.');return;}const middle=Math.floor(words.length/2),time=(active.start+active.end)/2;const a={...active,end:time,text:words.slice(0,middle).join(' ')},b={...active,id:active.id+'-b-'+Date.now(),start:time,text:words.slice(middle).join(' ')};setSegments(current=>current.flatMap(x=>x.id===active.id?[a,b]:[x]));setSelected(b.id);};
 const remove=()=>{if(!active)return;const next=segments.filter(x=>x.id!==active.id);setSegments(next);setSelected(next[0]?.id||'');};
 const buildCaptionContent=(format:'srt'|'vtt')=>{const ordered=[...segments].sort((a,b)=>a.start-b.start);const body=ordered.map((x,i)=>format==='srt'?(i+1)+'\n'+stamp(x.start)+' --> '+stamp(x.end)+'\n'+x.text:stamp(x.start).replace(',','.')+' --> '+stamp(x.end).replace(',','.')+'\n'+x.text).join('\n\n');return (format==='vtt'?'WEBVTT\n\n':'')+body+'\n';};
 const exportFile=(format:'srt'|'vtt')=>{const blob=new Blob([buildCaptionContent(format)],{type:format==='srt'?'application/x-subrip':'text/vtt'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='legendas-editadas-'+projectId+'.'+format;a.click();URL.revokeObjectURL(url);onNotice('Arquivo de legenda editado exportado. O original permanece preservado na biblioteca.');};
 const saveToLibrary=async(format:'srt'|'vtt')=>{
  if(!segments.length||!projectId)return;
  setSaving(true);
  try{
   const content=buildCaptionContent(format),mimeType=format==='srt'?'application/x-subrip':'text/vtt';
   const blob=new Blob([content],{type:mimeType}),id=makeId(),filename='legendas-editadas-'+Date.now()+'.'+format;
   const uploadUrl='/api/storage/objects/'+id+'?projectId='+encodeURIComponent(projectId)+'&filename='+encodeURIComponent(filename);
   const response=await fetch(uploadUrl,{method:'PUT',credentials:'same-origin',headers:{'content-type':mimeType},body:blob});
   const data=await response.json().catch(()=>({}));
   if(!response.ok)throw new Error(data.error||'Falha ao enviar legenda para o servidor (HTTP '+response.status+').');
   const sourceUrl='/api/storage/objects/'+id+'?projectId='+encodeURIComponent(projectId);
   await db.generatedAssets.add({id,projectId,runId:'subtitle-editor',sourceUrl,filename:data.object?.filename||filename,mimeType,size:blob.size,providerId:'local',status:'available',createdAt:now(),updatedAt:now()});
   await syncProjectSnapshot(projectId).catch(()=>{});
   onNotice('Legenda editada salva na biblioteca do projeto ('+filename+'). O arquivo original foi preservado.');
  }catch(error){
   onNotice('Falha ao salvar legenda na biblioteca: '+(error instanceof Error?error.message:String(error)));
  }finally{setSaving(false);}
 };
 return <section className="subtitle-timeline-editor">
  <div className="section-heading"><div><h3>Editor de legendas · Timeline</h3><p>Edite texto e tempos, divida ou remova segmentos, salve no projeto ou exporte uma nova versão.</p></div><span className="status-pill">{segments.length} segmentos</span></div>
  {loading?<p>Carregando arquivo de legenda…</p>:!segments.length?<p className="planner-note">Nenhum segmento válido encontrado no arquivo selecionado.</p>:<>
   <div className="subtitle-track" role="list" aria-label="Linha do tempo das legendas">{segments.map((item,index)=><button type="button" role="listitem" key={item.id} className={'subtitle-clip '+(selected===item.id?'selected':'')} style={{left:(item.start/duration*100)+'%',width:(Math.max(.7,(item.end-item.start)/duration*100))+'%'}} title={item.text} onClick={()=>setSelected(item.id)}><span>{index+1}</span></button>)}</div>
   {active&&<div className="subtitle-edit-grid">
    <label className="form-field"><span>Texto do segmento</span><textarea rows={3} value={active.text} onChange={e=>update(active.id,{text:e.target.value})}/></label>
    <div className="form-grid"><label className="form-field"><span>Entrada (segundos)</span><input type="number" min="0" step=".01" value={active.start} onChange={e=>update(active.id,{start:Math.max(0,Math.min(active.end-.01,Number(e.target.value)||0))})}/></label><label className="form-field"><span>Saída (segundos)</span><input type="number" min=".01" step=".01" value={active.end} onChange={e=>update(active.id,{end:Math.max(active.start+.01,Number(e.target.value)||active.start+.01)})}/></label></div>
    <div className="context-inline-actions"><button className="secondary-button" onClick={split}><Scissors size={14}/> Dividir no meio</button><button className="secondary-button" onClick={remove}><Trash2 size={14}/> Excluir segmento</button><button className="primary-button" disabled={saving} onClick={()=>void saveToLibrary('srt')}><FolderPlus size={14}/> {saving?'Salvando…':'Salvar SRT no projeto'}</button><button className="secondary-button" disabled={saving} onClick={()=>void saveToLibrary('vtt')}><FolderPlus size={14}/> Salvar VTT no projeto</button><button className="secondary-button" onClick={()=>exportFile('srt')}><Save size={14}/> Exportar SRT</button><button className="secondary-button" onClick={()=>exportFile('vtt')}><Download size={14}/> Exportar VTT</button></div>
   </div>}
   <div className="subtitle-segment-list">{segments.map(item=><button key={item.id} className={'subtitle-segment-row '+(selected===item.id?'active':'')} onClick={()=>setSelected(item.id)}><small>{stamp(item.start)} – {stamp(item.end)}</small><span>{item.text||'(sem texto)'}</span></button>)}</div>
  </>}
  <p className="planner-note">Salvar no projeto ou exportar cria um novo arquivo SRT/VTT sem sobrescrever o original. O burn-in automático de legendas na renderização FFmpeg ainda depende de conexão dedicada ao pipeline.</p>
 </section>;
}

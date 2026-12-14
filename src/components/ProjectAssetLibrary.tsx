import { useEffect, useState } from 'react';
import { db } from '../lib/db';

const labels:Record<string,string>={location:'Cenário / locação',prop:'Objeto de cena',wardrobe:'Figurino',vehicle:'Veículo',creature:'Criatura / animal',visualEffect:'Efeito visual',soundEffect:'Efeito sonoro',music:'Música',specialRequirement:'Necessidade especial'};
export default function ProjectAssetLibrary({projectId}:{projectId:string}){
 const [assets,setAssets]=useState<any[]>([]);
 const [filter,setFilter]=useState('all');
 const refresh=async()=>setAssets(await db.projectAssets.where('projectId').equals(projectId).sortBy('createdAt'));
 useEffect(()=>{void refresh();},[projectId]);
 const filtered=assets.filter(a=>filter==='all'||a.category===filter);
 return <section className="section-block">
  <div className="section-heading"><div><h2>Biblioteca de ativos do projeto</h2><p>Cenários, objetos e demais ativos extraídos dos roteiros aprovados. Os registros podem ser reutilizados entre cenas.</p></div><span>{assets.length} ativos</span></div>
  <div className="video-history-filters"><button className={filter==='all'?'active':''} onClick={()=>setFilter('all')}>Todos ({assets.length})</button>{Object.entries(labels).map(([key,label])=><button key={key} className={filter===key?'active':''} onClick={()=>setFilter(key)}>{label} ({assets.filter(a=>a.category===key).length})</button>)}</div>
  {filtered.length?<div className="conversation-list">{filtered.map(asset=><article className="conversation-row" key={asset.id}><div><strong>{asset.name}</strong><small>{labels[asset.category]||asset.category} · {asset.description||'Sem descrição'}</small>{asset.sceneNames?.length>0&&<small>Cenas citadas: {asset.sceneNames.join(', ')}</small>}<small>{asset.sourceScriptId?'Importado de roteiro analisado':'Ativo cadastrado no projeto'}</small></div></article>)}</div>:<p className="planner-note">Nenhum ativo nesta categoria. Analise um roteiro e aprove a incorporação de cenários e objetos.</p>}
 </section>;
}

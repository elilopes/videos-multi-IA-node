import { useCallback, useEffect, useState } from 'react';

type MaskKeyframe = { time: number; x: number; y: number; width: number; height: number };
type VisualEditItem = {
 id: string;
 kind: 'overlay' | 'mask' | 'pixel-mask';
 clipId?: string;
 videoId?: string;
 assetId?: string;
 maskAssetId?: string;
 startAt: number;
 duration: number;
 x: number;
 y: number;
 width: number;
 height: number;
 strength: number;
 keyframes?: MaskKeyframe[];
};

type RestorationDependency = {
 id: string;
 name: string;
 installed?: boolean;
 ready?: boolean;
 weightsVerified?: boolean;
 notes?: string;
};

export default function VideoMaskTrackingReviewPanel({
 visualEdits = [],
 onRemoveVisualEdit,
 onUpdateVisualEdit,
 onNotice,
}: {
 visualEdits?: VisualEditItem[];
 onRemoveVisualEdit?: (id: string) => void;
 onUpdateVisualEdit?: (id: string, patch: Partial<VisualEditItem>) => void;
 onNotice?: (message: string) => void;
 [key: string]: any;
}) {
 const [deps, setDeps] = useState<RestorationDependency[]>([]);
 const [busyComponent, setBusyComponent] = useState('');
 const [selectedMaskId, setSelectedMaskId] = useState('');
 const selectedMask = visualEdits.find(edit => edit.id === selectedMaskId) || visualEdits.find(edit => edit.kind === 'mask' || edit.kind === 'pixel-mask');
 const updateSelectedMask = (patch: Partial<VisualEditItem>) => { if (selectedMask) onUpdateVisualEdit?.(selectedMask.id, patch); };
 const numberField: React.CSSProperties = { width: '100%', minWidth: 0, padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border,#444)', background: 'var(--panel,#171717)', color: 'inherit' };

 const loadStatus = useCallback(async () => {
  try {
   const res = await fetch('/api/video-restoration-dependencies/status', { credentials: 'same-origin' });
   if (!res.ok) return;
   const data = await res.json();
   const list = Array.isArray(data.components)
    ? data.components
    : data && typeof data === 'object'
     ? Object.entries(data).filter(([, v]) => v && typeof v === 'object').map(([id, v]: [string, any]) => ({ id, name: v.name || id, ...v }))
     : [];
   setDeps(list);
  } catch {
   /* backend status optional during unit rendering */
  }
 }, []);

 useEffect(() => {
  void loadStatus();
 }, [loadStatus]);

 const runAction = async (endpoint: 'install' | 'verify-weights', component: string) => {
  setBusyComponent(endpoint + ':' + component);
  try {
   const res = await fetch('/api/video-restoration-dependencies/' + endpoint, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ component }),
   });
   const data = await res.json().catch(() => ({}));
   if (!res.ok) throw new Error(data.error || 'Falha na operação de restauração (' + res.status + ').');
   onNotice?.(endpoint === 'install' ? 'Dependência "' + component + '" preparada.' : 'Integridade SHA-256 verificada para "' + component + '".');
   await loadStatus();
  } catch (err) {
   onNotice?.(err instanceof Error ? err.message : String(err));
  } finally {
   setBusyComponent('');
  }
 };

 return (
  <section className="panel native-capability-notice" style={{ display: 'grid', gap: 10 }}>
   <h3>Rastreamento temporal, keyframes e revisão de máscaras</h3>
   <p>
    Máscaras com keyframes temporais, máscaras PNG por pixels e overlays determinísticos configurados na timeline são renderizados
    segmento a segmento no FFmpeg. Abaixo também estão os módulos externos de segmentação/inpainting (SAM2 / ProPainter / E2FGVI) do backend.
   </p>
   {deps.length > 0 && (
    <div style={{ display: 'grid', gap: 6 }}>
     <strong style={{ fontSize: 12 }}>Dependências de tracking & inpainting no servidor</strong>
     {deps.map(dep => (
      <div
       key={dep.id}
       style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 8,
        padding: '6px 8px',
        border: '1px solid var(--border,#444)',
        borderRadius: 6,
       }}
      >
       <small>
        <b>{dep.name || dep.id}</b> · {dep.ready || dep.installed ? 'Disponível' : 'Não instalado'}
        {dep.weightsVerified ? ' · SHA-256 verificado' : ''}
       </small>
       <span style={{ display: 'flex', gap: 6 }}>
        <button
         type="button"
         className="text-button"
         disabled={Boolean(busyComponent)}
         onClick={() => void runAction('install', dep.id)}
        >
         {busyComponent === 'install:' + dep.id ? 'Preparando…' : 'Preparar'}
        </button>
        <button
         type="button"
         className="text-button"
         disabled={Boolean(busyComponent)}
         onClick={() => void runAction('verify-weights', dep.id)}
        >
         {busyComponent === 'verify-weights:' + dep.id ? 'Verificando…' : 'Verificar SHA-256'}
        </button>
       </span>
      </div>
     ))}
    </div>
   )}
   {selectedMask && onUpdateVisualEdit && (
    <div style={{ display: 'grid', gap: 8, padding: 10, border: '1px solid var(--border,#444)', borderRadius: 8 }}>
     <strong style={{ fontSize: 12 }}>Edição manual da máscara</strong>
     <label style={{ display: 'grid', gap: 4, fontSize: 12 }}>
      Máscara selecionada
      <select style={numberField} value={selectedMask.id} onChange={event => setSelectedMaskId(event.target.value)}>
       {visualEdits.filter(edit => edit.kind === 'mask' || edit.kind === 'pixel-mask').map(edit => <option key={edit.id} value={edit.id}>{edit.kind === 'pixel-mask' ? 'Máscara PNG' : 'Máscara regional'} · {edit.id.slice(0, 8)}</option>)}
      </select>
     </label>
     <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(110px,1fr))', gap: 8 }}>
      {(['x','y','width','height','startAt','duration','strength'] as const).map(key => (
       <label key={key} style={{ display: 'grid', gap: 4, fontSize: 12 }}>
        {({x:'Posição X (%)',y:'Posição Y (%)',width:'Largura (%)',height:'Altura (%)',startAt:'Início na timeline (s)',duration:'Duração (s)',strength:'Intensidade'})[key]}
        <input style={numberField} type="number" min={key === 'width' || key === 'height' || key === 'duration' || key === 'strength' ? (key === 'strength' ? 1 : 0.1) : 0} max={key === 'x' || key === 'y' || key === 'width' || key === 'height' ? 100 : key === 'strength' ? 100 : undefined} step={key === 'startAt' || key === 'duration' ? 0.1 : 1} value={selectedMask[key]} onChange={event => { const value = Number(event.target.value); if (!Number.isFinite(value)) return; const limits = {x:[0,98],y:[0,98],width:[2,100-selectedMask.x],height:[2,100-selectedMask.y],startAt:[0,Number.MAX_SAFE_INTEGER],duration:[0.1,Number.MAX_SAFE_INTEGER],strength:[1,100]} as const; const [min,max] = limits[key]; updateSelectedMask({[key]:Math.max(min,Math.min(max,value))}); }} />
       </label>
      ))}
     </div>
     <small>Também é possível arrastar a máscara no preview e redimensioná-la pelos quatro cantos. As alterações ficam registradas no histórico da timeline.</small>
    </div>
   )}
   {visualEdits.length > 0 ? (
    <div style={{ display: 'grid', gap: 6 }}>
     <strong style={{ fontSize: 12 }}>Operações visuais registradas na timeline ({visualEdits.length})</strong>
     {visualEdits.map(edit => (
      <div
       key={edit.id}
       style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 8,
        padding: '6px 8px',
        border: '1px solid var(--border,#444)',
        borderRadius: 6,
       }}
      >
       <small>
        <b>{edit.kind === 'pixel-mask' ? 'Máscara PNG' : edit.kind === 'mask' ? 'Máscara regional' : 'Overlay'}</b> ·{' '}
        {edit.startAt.toFixed(1)}s → {(edit.startAt + edit.duration).toFixed(1)}s · área {edit.x}%/{edit.y}% (
        {edit.width}%×{edit.height}%)
        {Array.isArray(edit.keyframes) && edit.keyframes.length >= 2 ? ` · ${edit.keyframes.length} keyframes de tracking` : ''}
       </small>
       {onRemoveVisualEdit && (
        <button type="button" className="text-button" onClick={() => onRemoveVisualEdit(edit.id)}>
         Remover
        </button>
       )}
      </div>
     ))}
    </div>
   ) : (
    <small>Nenhuma máscara ou sobreposição registrada nesta sequência.</small>
   )}
  </section>
 );
}

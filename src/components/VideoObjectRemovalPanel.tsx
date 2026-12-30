import { useState } from 'react';
import { makeId } from '../lib/db';

type ClipOption = { id: string; label: string; videoId?: string; startOffset: number; duration: number };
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
};

const field: React.CSSProperties = { display: 'grid', gap: 4, fontSize: 12 };
const inputStyle: React.CSSProperties = {
 width: '100%',
 padding: 7,
 borderRadius: 8,
 border: '1px solid var(--border,#444)',
 background: 'var(--panel,#171717)',
 color: 'inherit',
};

export default function VideoObjectRemovalPanel({
 clips = [],
 visualEdits = [],
 onAddVisualEdit,
 onRemoveVisualEdit,
 onNotice,
}: {
 clips?: ClipOption[];
 visualEdits?: VisualEditItem[];
 onAddVisualEdit?: (edit: VisualEditItem) => Promise<void> | void;
 onRemoveVisualEdit?: (id: string) => void;
 onNotice?: (s: string) => void;
 [key: string]: any;
}) {
 const [clipId, setClipId] = useState('');
 const [localStart, setLocalStart] = useState(0);
 const [duration, setDuration] = useState(2);
 const [x, setX] = useState(10);
 const [y, setY] = useState(10);
 const [width, setWidth] = useState(25);
 const [height, setHeight] = useState(25);
 const [strength, setStrength] = useState(18);
 const [busy, setBusy] = useState(false);

 const selectedClip = clips.find(c => c.id === clipId) || clips[0];
 const regionMasks = visualEdits.filter(e => e.kind === 'mask');

 const applyRegionMask = async () => {
  if (!selectedClip || !onAddVisualEdit) {
   onNotice?.('Crie uma sequência com ao menos um clipe para aplicar máscara regional FFmpeg.');
   return;
  }
  const safeX = Math.max(0, Math.min(98, Number(x) || 0));
  const safeY = Math.max(0, Math.min(98, Number(y) || 0));
  const safeW = Math.max(2, Math.min(100 - safeX, Number(width) || 10));
  const safeH = Math.max(2, Math.min(100 - safeY, Number(height) || 10));
  const safeStart = Math.max(0, Math.min(selectedClip.duration - 0.1, Number(localStart) || 0));
  const safeDuration = Math.max(0.1, Math.min(selectedClip.duration - safeStart, Number(duration) || selectedClip.duration));
  setBusy(true);
  try {
   await onAddVisualEdit({
    id: makeId(),
    kind: 'mask',
    clipId: selectedClip.id,
    videoId: selectedClip.videoId,
    startAt: selectedClip.startOffset + safeStart,
    duration: safeDuration,
    x: safeX,
    y: safeY,
    width: safeW,
    height: safeH,
    strength: Math.max(1, Math.min(100, Number(strength) || 18)),
   });
   onNotice?.('Máscara regional FFmpeg adicionada à timeline. Ela ocultará/desfocará a região durante a exportação MP4.');
  } finally {
   setBusy(false);
  }
 };

 return (
  <section className="panel native-capability-notice" style={{ display: 'grid', gap: 10 }}>
   <h3>Remoção / ocultação de objetos em vídeo</h3>
   <p>
    A remoção generativa por inpainting temporal neural ainda não possui checkpoint nativo validado. Para ocultação
    determinística imediata (logs, placas, marcas ou objetos estáticos), utilize a máscara regional FFmpeg abaixo:
   </p>
   {clips.length > 0 && onAddVisualEdit ? (
    <div style={{ display: 'grid', gap: 8, padding: 10, border: '1px solid var(--border,#444)', borderRadius: 8 }}>
     <label style={field}>
      Clipe alvo
      <select style={inputStyle} value={selectedClip?.id || ''} onChange={e => setClipId(e.target.value)}>
       {clips.map(c => (
        <option key={c.id} value={c.id}>
         {c.label} ({c.duration.toFixed(1)} s)
        </option>
       ))}
      </select>
     </label>
     <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(120px,1fr))', gap: 8 }}>
      <label style={field}>
       Início no clipe (s)
       <input style={inputStyle} type="number" min="0" step="0.1" value={localStart} onChange={e => setLocalStart(Number(e.target.value))} />
      </label>
      <label style={field}>
       Duração (s)
       <input style={inputStyle} type="number" min="0.1" step="0.1" value={duration} onChange={e => setDuration(Number(e.target.value))} />
      </label>
      <label style={field}>
       X (%)
       <input style={inputStyle} type="number" min="0" max="98" value={x} onChange={e => setX(Number(e.target.value))} />
      </label>
      <label style={field}>
       Y (%)
       <input style={inputStyle} type="number" min="0" max="98" value={y} onChange={e => setY(Number(e.target.value))} />
      </label>
      <label style={field}>
       Largura (%)
       <input style={inputStyle} type="number" min="2" max={100 - x} value={width} onChange={e => setWidth(Number(e.target.value))} />
      </label>
      <label style={field}>
       Altura (%)
       <input style={inputStyle} type="number" min="2" max={100 - y} value={height} onChange={e => setHeight(Number(e.target.value))} />
      </label>
      <label style={field}>
       Desfoque ({strength})
       <input type="range" min="1" max="100" value={strength} onChange={e => setStrength(Number(e.target.value))} />
      </label>
     </div>
     <button type="button" className="secondary-button" disabled={busy} onClick={() => void applyRegionMask()}>
      {busy ? 'Adicionando máscara…' : 'Aplicar máscara regional FFmpeg na timeline'}
     </button>
    </div>
   ) : (
    <small>Adicione clipes à timeline para habilitar a máscara regional FFmpeg.</small>
   )}
   {regionMasks.length > 0 && (
    <div style={{ display: 'grid', gap: 6 }}>
     <strong style={{ fontSize: 12 }}>Máscaras regionais ativas ({regionMasks.length})</strong>
     {regionMasks.map(edit => (
      <div key={edit.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
       <small>
        Região {edit.x}%×{edit.y}% ({edit.width}%×{edit.height}%) · {edit.startAt.toFixed(1)}s → {(edit.startAt + edit.duration).toFixed(1)}s · força {edit.strength}
       </small>
       {onRemoveVisualEdit && (
        <button type="button" className="text-button" onClick={() => onRemoveVisualEdit(edit.id)}>
         Remover
        </button>
       )}
      </div>
     ))}
    </div>
   )}
  </section>
 );
}

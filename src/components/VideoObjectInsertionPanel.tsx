import { useState } from 'react';
import { db, makeId, now } from '../lib/db';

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

export default function VideoObjectInsertionPanel({
 project,
 clips = [],
 visualEdits = [],
 onAddVisualEdit,
 onRemoveVisualEdit,
 onNotice,
}: {
 project?: { id: string };
 clips?: ClipOption[];
 visualEdits?: VisualEditItem[];
 onAddVisualEdit?: (edit: VisualEditItem) => Promise<void> | void;
 onRemoveVisualEdit?: (id: string) => void;
 onNotice?: (s: string) => void;
 [key: string]: any;
}) {
 const [clipId, setClipId] = useState('');
 const [localStart, setLocalStart] = useState(0);
 const [duration, setDuration] = useState(3);
 const [x, setX] = useState(65);
 const [y, setY] = useState(10);
 const [width, setWidth] = useState(25);
 const [height, setHeight] = useState(25);
 const [busy, setBusy] = useState(false);

 const selectedClip = clips.find(c => c.id === clipId) || clips[0];
 const overlays = visualEdits.filter(e => e.kind === 'overlay');

 const uploadAndInsertOverlay = async (file?: File) => {
  if (!file || !project?.id || !selectedClip || !onAddVisualEdit) return;
  if (!file.type.startsWith('image/')) {
   onNotice?.('Selecione uma imagem PNG, WebP ou JPEG para inserção por sobreposição.');
   return;
  }
  if (file.size > 50 * 1024 * 1024) {
   onNotice?.('A imagem de sobreposição excede o limite de 50 MiB.');
   return;
  }
  setBusy(true);
  try {
   const assetId = makeId();
   const safeName = 'overlay-' + file.name.replace(/[^a-z0-9._-]/gi, '-');
   const upload = await fetch(
    '/api/storage/objects/' + assetId + '?projectId=' + encodeURIComponent(project.id) + '&filename=' + encodeURIComponent(safeName),
    {
     method: 'PUT',
     credentials: 'same-origin',
     headers: { 'content-type': file.type || 'image/png' },
     body: file,
    }
   );
   if (!upload.ok) {
    const err = await upload.json().catch(() => ({}));
    throw new Error(err.error || 'Falha ao salvar imagem de sobreposição no armazenamento.');
   }
   const sourceUrl = '/api/storage/objects/' + assetId + '?projectId=' + encodeURIComponent(project.id);
   await db.generatedAssets.add({
    id: assetId,
    projectId: project.id,
    runId: 'timeline-overlay',
    sourceUrl,
    filename: safeName,
    mimeType: file.type || 'image/png',
    size: file.size,
    assetKind: 'image',
    providerId: 'local',
    status: 'available',
    createdAt: now(),
   });
   const safeX = Math.max(0, Math.min(98, Number(x) || 0));
   const safeY = Math.max(0, Math.min(98, Number(y) || 0));
   const safeW = Math.max(2, Math.min(100 - safeX, Number(width) || 20));
   const safeH = Math.max(2, Math.min(100 - safeY, Number(height) || 20));
   const safeStart = Math.max(0, Math.min(selectedClip.duration - 0.1, Number(localStart) || 0));
   const safeDuration = Math.max(0.1, Math.min(selectedClip.duration - safeStart, Number(duration) || selectedClip.duration));
   await onAddVisualEdit({
    id: makeId(),
    kind: 'overlay',
    clipId: selectedClip.id,
    videoId: selectedClip.videoId,
    assetId,
    startAt: selectedClip.startOffset + safeStart,
    duration: safeDuration,
    x: safeX,
    y: safeY,
    width: safeW,
    height: safeH,
    strength: 1,
   });
   onNotice?.('Objeto/imagem de sobreposição adicionado à timeline. A composição final é renderizada no FFmpeg.');
  } catch (error) {
   onNotice?.('Falha ao inserir imagem: ' + (error instanceof Error ? error.message : String(error)));
  } finally {
   setBusy(false);
  }
 };

 return (
  <section className="panel native-capability-notice" style={{ display: 'grid', gap: 10 }}>
   <h3>Inserção de objetos em vídeo</h3>
   <p>
    A inserção generativa neural com iluminação adaptativa ainda não possui operador temporal validado. Para inserção
    determinística imediata de objetos, logotipos ou elementos gráficos (com transparência RGBA), use a composição FFmpeg abaixo:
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
     </div>
     <label style={field}>
      Imagem do objeto (PNG com transparência recomendado)
      <input
       type="file"
       accept="image/*"
       disabled={busy}
       onChange={e => {
        const file = e.target.files?.[0];
        if (file) void uploadAndInsertOverlay(file);
        e.currentTarget.value = '';
       }}
      />
     </label>
    </div>
   ) : (
    <small>Adicione clipes à timeline para habilitar a inserção por sobreposição FFmpeg.</small>
   )}
   {overlays.length > 0 && (
    <div style={{ display: 'grid', gap: 6 }}>
     <strong style={{ fontSize: 12 }}>Sobreposições ativas ({overlays.length})</strong>
     {overlays.map(edit => (
      <div key={edit.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
       <small>
        Overlay {edit.x}%×{edit.y}% ({edit.width}%×{edit.height}%) · {edit.startAt.toFixed(1)}s → {(edit.startAt + edit.duration).toFixed(1)}s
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

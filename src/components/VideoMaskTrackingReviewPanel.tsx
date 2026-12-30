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

export default function VideoMaskTrackingReviewPanel({
 visualEdits = [],
 onRemoveVisualEdit,
}: {
 visualEdits?: VisualEditItem[];
 onRemoveVisualEdit?: (id: string) => void;
 [key: string]: any;
}) {
 return (
  <section className="panel native-capability-notice" style={{ display: 'grid', gap: 8 }}>
   <h3>Rastreamento e revisão de máscaras</h3>
   <p>
    A segmentação e o rastreamento automático temporal por IA ainda não possuem operador nativo validado. Máscaras
    estáticas, máscaras PNG por pixels e overlays determinísticos configurados na timeline ficam listados abaixo para revisão antes da renderização FFmpeg.
   </p>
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

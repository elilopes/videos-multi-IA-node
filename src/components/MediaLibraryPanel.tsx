import { useEffect, useState } from 'react';
import { Download, CloudUpload, RefreshCw, Copy, Film, Music, Image as ImageIcon, Plus, Clapperboard, Sparkles, Layers } from 'lucide-react';
import { db } from '../lib/db';
import type { GeneratedAsset } from '../lib/types';
import { hydrateProjectSnapshot, syncProjectSnapshot } from '../lib/project-sync';

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            prompt?: string;
            callback: (response: { access_token?: string; error?: string }) => void;
          }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
        };
      };
    };
  }
}

const clientId = import.meta.env.VITE_GOOGLE_DRIVE_CLIENT_ID as string | undefined;
function driveToken(selectAccount = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const start = () => {
      const oauth = window.google?.accounts?.oauth2;
      if (!oauth) {
        reject(new Error('Google Identity Services não foi carregado.'));
        return;
      }
      const client = oauth.initTokenClient({
        client_id: clientId!,
        scope: 'https://www.googleapis.com/auth/drive.file',
        callback: r => (r.access_token ? resolve(r.access_token) : reject(new Error(r.error || 'Autorização do Google Drive não concluída.'))),
      });
      client.requestAccessToken(selectAccount ? { prompt: 'select_account' } : undefined);
    };
    if (window.google?.accounts?.oauth2) {
      start();
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = start;
    script.onerror = () => reject(new Error('Não foi possível carregar a autenticação Google.'));
    document.head.appendChild(script);
  });
}

function classifyMediaAsset(asset: GeneratedAsset): 'video' | 'audio' | 'image' | 'other' {
  const mime = String(asset.mimeType || '').toLowerCase();
  const ext = String(asset.filename || '').split('.').pop()?.toLowerCase() || '';
  if (mime.startsWith('video/') || ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'].includes(ext)) return 'video';
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac'].includes(ext)) return 'audio';
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) return 'image';
  return 'other';
}

export default function MediaLibraryPanel({
  projectId,
  onNotice,
  onAddToTimeline,
  onEditInEditor,
  onAddAudioToTimeline,
  onAddOverlayToTimeline,
  onSendToAnimation,
  embedded = false,
}: {
  projectId: string;
  onNotice: (message: string) => void;
  onAddToTimeline?: (asset: GeneratedAsset) => void;
  onEditInEditor?: (asset: GeneratedAsset) => void;
  onAddAudioToTimeline?: (asset: GeneratedAsset, kind: 'music' | 'sfx' | 'narration') => void;
  onAddOverlayToTimeline?: (asset: GeneratedAsset) => void;
  onSendToAnimation?: (asset: GeneratedAsset, kind: 'image' | 'video') => void;
  embedded?: boolean;
}) {
  const [assets, setAssets] = useState<GeneratedAsset[]>([]);
  const [mediaFilter, setMediaFilter] = useState<'all' | 'video' | 'audio' | 'image'>('all');
  const [audioKinds, setAudioKinds] = useState<Record<string, 'music' | 'sfx' | 'narration'>>({});
  const [busy, setBusy] = useState('');
  const [driveProgress, setDriveProgress] = useState<Record<string, number>>({});
  const [driveSessionToken, setDriveSessionToken] = useState('');
  const [driveAccount, setDriveAccount] = useState<{ displayName?: string; emailAddress?: string } | null>(null);
  const [driveFolders, setDriveFolders] = useState<Array<{ id: string; name: string }>>([]);
  const [driveFolderId, setDriveFolderId] = useState('');
  const [newFolderName, setNewFolderName] = useState('');
  const [driveConnecting, setDriveConnecting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [migrating, setMigrating] = useState(false);

  const refresh = async () => {
    await hydrateProjectSnapshot(projectId).catch(() => {});
    setAssets(await db.generatedAssets.where('projectId').equals(projectId).reverse().sortBy('createdAt'));
  };
  useEffect(() => {
    void refresh();
  }, [projectId]);

  const uploadCentral = async (file?: File) => {
    if (!file) return;
    if (file.size > 250 * 1024 * 1024) {
      onNotice('O arquivo excede o limite de 250 MiB.');
      return;
    }
    setUploading(true);
    try {
      const objectId = crypto.randomUUID();
      const response = await fetch(
        '/api/storage/objects/' + objectId + '?projectId=' + encodeURIComponent(projectId) + '&filename=' + encodeURIComponent(file.name),
        {
          method: 'PUT',
          credentials: 'same-origin',
          headers: { 'content-type': file.type || 'application/octet-stream' },
          body: file,
        }
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Falha ao armazenar arquivo.');
      const object = data.object;
      const mime = String(object.mimeType || file.type || '').toLowerCase();
      const kind = mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : mime.startsWith('image/') ? 'image' : undefined;
      const asset: GeneratedAsset = {
        id: object.id,
        projectId,
        runId: 'object-' + object.id,
        sourceUrl: '/api/storage/objects/' + object.id + '?projectId=' + encodeURIComponent(projectId),
        filename: object.filename,
        mimeType: object.mimeType,
        size: object.size,
        assetKind: kind,
        status: 'available',
        createdAt: object.createdAt,
        updatedAt: object.createdAt,
      };
      await db.generatedAssets.put(asset);
      await syncProjectSnapshot(projectId);
      onNotice('Arquivo armazenado na biblioteca e sincronizado com o projeto.');
      await refresh();
    } catch (e) {
      onNotice(e instanceof Error ? e.message : 'Falha no upload central.');
    } finally {
      setUploading(false);
    }
  };

  const migrateLocal = async () => {
    setMigrating(true);
    try {
      const local = await db.generatedAssets.where('projectId').equals(projectId).toArray();
      const pending = local.filter(asset => asset.blob);
      let moved = 0;
      for (const asset of pending) {
        const response = await fetch(
          '/api/storage/objects/' + crypto.randomUUID() + '?projectId=' + encodeURIComponent(projectId) + '&filename=' + encodeURIComponent(asset.filename),
          {
            method: 'PUT',
            credentials: 'same-origin',
            headers: { 'content-type': asset.mimeType || 'application/octet-stream' },
            body: asset.blob,
          }
        );
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Falha ao migrar ' + asset.filename);
        const next = {
          ...asset,
          sourceUrl: '/api/storage/objects/' + data.object.id + '?projectId=' + encodeURIComponent(projectId),
          size: data.object.size,
          status: 'available' as const,
          updatedAt: new Date().toISOString(),
        };
        delete next.blob;
        await db.generatedAssets.put(next);
        moved++;
      }
      if (moved) await syncProjectSnapshot(projectId);
      onNotice(moved ? moved + ' arquivo(s) local(is) migrado(s) para o armazenamento central.' : 'Não há blobs locais pendentes para migrar.');
      await refresh();
    } catch (e) {
      onNotice(e instanceof Error ? e.message : 'Falha na migração dos arquivos locais.');
    } finally {
      setMigrating(false);
    }
  };

  const connectDrive = async (switchAccount = false): Promise<string> => {
    if (!clientId) {
      throw new Error('Configure VITE_GOOGLE_DRIVE_CLIENT_ID com o OAuth Client ID Web do Google Cloud para habilitar o Drive.');
    }
    setDriveConnecting(true);
    try {
      const token = await driveToken(switchAccount);
      setDriveSessionToken(token);
      const [aboutRes, foldersRes] = await Promise.all([
        fetch('https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)', {
          headers: { Authorization: 'Bearer ' + token },
        }),
        fetch(
          'https://www.googleapis.com/drive/v3/files?q=' +
            encodeURIComponent("mimeType='application/vnd.google-apps.folder' and trashed=false") +
            '&fields=files(id,name)&orderBy=name&pageSize=40',
          { headers: { Authorization: 'Bearer ' + token } }
        ),
      ]);
      if (aboutRes.ok) {
        const about = await aboutRes.json().catch(() => ({}));
        setDriveAccount(about.user || null);
      }
      if (foldersRes.ok) {
        const list = await foldersRes.json().catch(() => ({}));
        setDriveFolders(Array.isArray(list.files) ? list.files : []);
      }
      onNotice(switchAccount ? 'Conta Google Drive alterada.' : 'Google Drive conectado.');
      return token;
    } finally {
      setDriveConnecting(false);
    }
  };

  const createDriveFolder = async () => {
    const name = newFolderName.trim();
    if (!name) return;
    setDriveConnecting(true);
    try {
      const token = driveSessionToken || (await connectDrive(false));
      const res = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder' }),
      });
      const created = await res.json().catch(() => ({}));
      if (!res.ok || !created.id) throw new Error(created.error?.message || 'Não foi possível criar pasta no Google Drive.');
      setDriveFolders(prev => [...prev, { id: created.id, name: created.name || name }]);
      setDriveFolderId(created.id);
      setNewFolderName('');
      onNotice('Pasta "' + (created.name || name) + '" criada no Google Drive.');
    } catch (e) {
      onNotice(e instanceof Error ? e.message : 'Falha ao criar pasta no Drive.');
    } finally {
      setDriveConnecting(false);
    }
  };

  const saveDrive = async (asset: GeneratedAsset) => {
    if (!clientId) {
      onNotice('Configure VITE_GOOGLE_DRIVE_CLIENT_ID com o OAuth Client ID Web do Google Cloud para habilitar o Drive.');
      return;
    }
    if (asset.sourceUrl.startsWith('gs://')) {
      onNotice('Este resultado está em Google Cloud Storage (gs://). O envio ao Drive exige primeiro exportar ou baixar do bucket GCS.');
      return;
    }
    setBusy(asset.id);
    setDriveProgress(prev => ({ ...prev, [asset.id]: 1 }));
    try {
      const token = driveSessionToken || (await connectDrive(false));
      let blob: Blob | undefined = asset.blob;
      if (!blob) {
        const source = await fetch(asset.sourceUrl, {
          mode: asset.sourceUrl.startsWith('https://') ? 'cors' : undefined,
          credentials: 'same-origin',
        });
        if (!source.ok) throw new Error('Não foi possível ler o arquivo de origem para envio (HTTP ' + source.status + ').');
        blob = await source.blob();
      }
      if (!blob.size) throw new Error('O arquivo de origem retornou vazio.');

      const mimeType = asset.mimeType || blob.type || 'application/octet-stream';
      const metadata: Record<string, unknown> = { name: asset.filename, mimeType };
      if (driveFolderId) metadata.parents = [driveFolderId];

      const initRes = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,webViewLink', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': mimeType,
          'X-Upload-Content-Length': String(blob.size),
        },
        body: JSON.stringify(metadata),
      });
      if (!initRes.ok) {
        const err = await initRes.json().catch(() => ({}));
        throw new Error(err.error?.message || 'Google Drive recusou iniciar a sessão de upload.');
      }
      const sessionUri = initRes.headers.get('location');
      if (!sessionUri) throw new Error('Google Drive não retornou URL de sessão resumível.');

      // 2 MiB chunk size (strict multiple of 256 KiB as required by Google Drive resumable uploads)
      const chunkSize = 2 * 1024 * 1024;
      let offset = 0;
      let uploadedFile: { id?: string; name?: string; size?: string; webViewLink?: string } | null = null;
      let attempts = 0;

      while (offset < blob.size) {
        const end = Math.min(offset + chunkSize, blob.size);
        const slice = blob.slice(offset, end);
        const res = await fetch(sessionUri, {
          method: 'PUT',
          headers: {
            'Content-Type': mimeType,
            'Content-Range': `bytes ${offset}-${end - 1}/${blob.size}`,
          },
          body: slice,
        });
        if (res.status === 308) {
          const rangeHeader = res.headers.get('range');
          const match = rangeHeader?.match(/bytes=0-(\d+)/);
          offset = match ? Number(match[1]) + 1 : end;
          attempts = 0;
          setDriveProgress(prev => ({ ...prev, [asset.id]: Math.round((offset / blob.size) * 100) }));
          continue;
        }
        if (res.ok) {
          uploadedFile = await res.json().catch(() => ({}));
          setDriveProgress(prev => ({ ...prev, [asset.id]: 100 }));
          break;
        }
        if ((res.status === 429 || res.status >= 500) && attempts < 3) {
          attempts++;
          await new Promise(r => setTimeout(r, 800 * attempts));
          const check = await fetch(sessionUri, {
            method: 'PUT',
            headers: { 'Content-Range': `bytes */${blob.size}` },
          });
          if (check.status === 308) {
            const match = check.headers.get('range')?.match(/bytes=0-(\d+)/);
            if (match) offset = Number(match[1]) + 1;
          }
          continue;
        }
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error?.message || `Google Drive interrompeu o upload (HTTP ${res.status}).`);
      }

      if (!uploadedFile?.id) throw new Error('O upload concluiu sem retornar o ID do arquivo no Drive.');
      const verifyRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(uploadedFile.id)}?fields=id,name,size,webViewLink`,
        { headers: { Authorization: 'Bearer ' + token } }
      );
      const verified = verifyRes.ok ? await verifyRes.json().catch(() => uploadedFile) : uploadedFile;
      if (verified?.size && Number(verified.size) !== blob.size) {
        throw new Error(`Tamanho divergente após verificação no Drive (${verified.size} vs ${blob.size} bytes).`);
      }

      await db.generatedAssets.update(asset.id, {
        googleDriveFileId: verified.id,
        googleDriveWebViewLink: typeof verified.webViewLink === 'string' && /^https:\/\//i.test(verified.webViewLink) ? verified.webViewLink : undefined,
        updatedAt: new Date().toISOString(),
      });
      await syncProjectSnapshot(projectId).catch(() => {});
      onNotice('Arquivo verificado e salvo no Google Drive: ' + (verified.name || asset.filename));
      await refresh();
    } catch (e) {
      onNotice(e instanceof Error ? e.message : 'Falha ao salvar no Google Drive.');
    } finally {
      setBusy('');
      setDriveProgress(prev => {
        const next = { ...prev };
        delete next[asset.id];
        return next;
      });
    }
  };

  const providerLabel = (asset: GeneratedAsset) =>
    asset.providerId === 'veo' ? 'Google Veo'
      : asset.providerId === 'kling' ? 'Kling'
        : asset.providerId === 'runway' ? 'Runway'
          : asset.providerId === 'openai' ? 'OpenAI Sora'
            : asset.providerId === 'byteplus' ? 'Seedance (BytePlus)'
              : asset.providerId === 'minimax' ? 'Hailuo (MiniMax)'
                : asset.providerId === 'replicate' ? 'Replicate'
                  : asset.providerId === 'fal' ? 'fal.ai'
                    : asset.providerId === 'external' ? 'Vídeo externo'
                      : asset.providerId === 'ai-upscale' ? 'Super-resolução IA'
                        : asset.providerId === 'ai-enhancement' ? 'Edição automática IA'
                          : asset.providerId === 'local' ? (asset.model ? 'IA local · ' + asset.model : 'Avatar & Lip Sync · Local')
                            : 'Provedor local';

  const downloadUrl = (asset: GeneratedAsset) =>
    asset.sourceUrl.startsWith('/api/storage/') ? asset.sourceUrl + (asset.sourceUrl.includes('?') ? '&' : '?') + 'download=1' : asset.sourceUrl;

  const filteredAssets = assets.filter(asset => mediaFilter === 'all' || classifyMediaAsset(asset) === mediaFilter);
  const videoCount = assets.filter(a => classifyMediaAsset(a) === 'video').length;
  const audioCount = assets.filter(a => classifyMediaAsset(a) === 'audio').length;
  const imageCount = assets.filter(a => classifyMediaAsset(a) === 'image').length;

  return (
    <section className="section-block" style={embedded ? { marginTop: 22 } : undefined}>
      <div className="section-heading" style={{ gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2>Biblioteca de mídias do projeto</h2>
          <p>Vídeos, áudios e imagens armazenados no projeto. Envie diretamente para a timeline, editor ou animação de imagem.</p>
        </div>
        <div className="context-inline-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <label className="secondary-button">
            {uploading ? 'Enviando…' : 'Enviar mídia'}
            <input type="file" hidden accept="video/*,audio/*,image/*" disabled={uploading || migrating} onChange={e => { void uploadCentral(e.target.files?.[0]); e.currentTarget.value = ''; }} />
          </label>
          <button className="secondary-button" disabled={migrating || uploading} onClick={() => void migrateLocal()}>
            {migrating ? 'Migrando…' : 'Migrar arquivos locais'}
          </button>
          <button className="text-button" onClick={() => void refresh()}>
            <RefreshCw size={14} /> Atualizar
          </button>
        </div>
      </div>

      {clientId && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border, #333)' }}>
          <small style={{ opacity: 0.85 }}>
            Google Drive: {driveAccount?.emailAddress ? `${driveAccount.displayName || ''} (${driveAccount.emailAddress})` : 'Desconectado'}
          </small>
          <button type="button" className="text-button" disabled={driveConnecting} onClick={() => void connectDrive(Boolean(driveSessionToken))}>
            {driveConnecting ? 'Conectando…' : driveSessionToken ? 'Trocar conta' : 'Conectar Drive'}
          </button>
          {driveSessionToken && (
            <>
              <select
                aria-label="Pasta de destino no Google Drive"
                value={driveFolderId}
                onChange={e => setDriveFolderId(e.target.value)}
                style={{ padding: '5px 8px', borderRadius: 6, background: '#131319', border: '1px solid #393943', color: '#eee', fontSize: 12 }}
              >
                <option value="">Raiz do Drive</option>
                {driveFolders.map(folder => (
                  <option key={folder.id} value={folder.id}>{folder.name}</option>
                ))}
              </select>
              <input
                type="text"
                value={newFolderName}
                onChange={e => setNewFolderName(e.target.value)}
                placeholder="Nova pasta no Drive"
                style={{ padding: '5px 8px', borderRadius: 6, background: '#131319', border: '1px solid #393943', color: '#eee', fontSize: 12, width: 150 }}
              />
              <button type="button" className="text-button" disabled={driveConnecting || !newFolderName.trim()} onClick={() => void createDriveFolder()}>
                Criar pasta
              </button>
            </>
          )}
        </div>
      )}

      {assets.length > 0 && (
        <div className="video-history-filters" style={{ marginBottom: 10 }}>
          <button type="button" className={mediaFilter === 'all' ? 'active' : ''} onClick={() => setMediaFilter('all')}>Todos ({assets.length})</button>
          <button type="button" className={mediaFilter === 'video' ? 'active' : ''} onClick={() => setMediaFilter('video')}>Vídeos ({videoCount})</button>
          <button type="button" className={mediaFilter === 'audio' ? 'active' : ''} onClick={() => setMediaFilter('audio')}>Áudios ({audioCount})</button>
          <button type="button" className={mediaFilter === 'image' ? 'active' : ''} onClick={() => setMediaFilter('image')}>Imagens ({imageCount})</button>
        </div>
      )}

      {!filteredAssets.length ? (
        <p className="planner-note">
          {assets.length ? 'Nenhuma mídia encontrada neste filtro.' : 'Nenhum resultado ou arquivo de mídia registrado na biblioteca deste projeto.'}
        </p>
      ) : (
        <div className="conversation-list">
          {filteredAssets.map(asset => {
            const mediaKind = classifyMediaAsset(asset);
            const hasPlayableUrl = /^(https?:\/\/|\/api\/|data:|blob:)/i.test(String(asset.sourceUrl || ''));
            const selectedAudioKind = audioKinds[asset.id] || 'music';
            return (
              <article className="conversation-row" key={asset.id} style={{ flexWrap: 'wrap', alignItems: 'center' }}>
                <div className="provider-icon">
                  {mediaKind === 'audio' ? <Music size={18} /> : mediaKind === 'image' ? <ImageIcon size={18} /> : <Film size={18} />}
                </div>
                <div style={{ minWidth: 200 }}>
                  <strong>{asset.filename}</strong>
                  <small>
                    {asset.runId?.startsWith('object-') ? (
                      <span style={{ display: 'inline-block', background: '#1e293b', color: '#60a5fa', padding: '1px 6px', borderRadius: 4, fontSize: 10, fontWeight: 600, marginRight: 6, border: '1px solid #3b82f640' }}>
                        Upload do usuário
                      </span>
                    ) : (
                      <span style={{ display: 'inline-block', background: '#3b1c1c', color: '#fb923c', padding: '1px 6px', borderRadius: 4, fontSize: 10, fontWeight: 600, marginRight: 6, border: '1px solid #f9731640' }}>
                        {mediaKind === 'video' ? 'Vídeo gerado' : mediaKind === 'audio' ? 'Áudio gerado' : mediaKind === 'image' ? 'Imagem gerada' : 'Gerado por IA'}
                      </span>
                    )}
                    {providerLabel(asset)}
                    {asset.model && asset.providerId !== 'local' ? ' · ' + asset.model : ''}
                    {asset.durationSeconds ? ' · ' + asset.durationSeconds.toFixed(1) + 's' : ''}
                    {' · '}
                    {asset.sourceUrl.startsWith('/api/storage/') ? 'Object storage central' : asset.blob ? 'Arquivo local' : 'Arquivo remoto'}
                    {' · '}
                    {new Date(asset.createdAt).toLocaleString('pt-BR')}
                  </small>
                  {asset.googleDriveFileId && (
                    <small>
                      Google Drive ID: {asset.googleDriveFileId}
                      {asset.googleDriveWebViewLink && (
                        <> · <a href={asset.googleDriveWebViewLink} target="_blank" rel="noreferrer">Abrir no Drive</a></>
                      )}
                    </small>
                  )}
                  {asset.sourceUrl.startsWith('gs://') ? (
                    <small>Destino GCS: {asset.sourceUrl}</small>
                  ) : (
                    <a href={asset.sourceUrl} target="_blank" rel="noreferrer">
                      {asset.sourceUrl.startsWith('/api/storage/') ? 'Visualizar arquivo salvo' : 'Abrir arquivo remoto'}
                    </a>
                  )}
                </div>

                <div className="context-inline-actions" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  {mediaKind === 'video' && hasPlayableUrl && onAddToTimeline && (
                    <button type="button" className="primary-button" onClick={() => onAddToTimeline(asset)}>
                      <Plus size={14} /> Adicionar à timeline
                    </button>
                  )}
                  {mediaKind === 'video' && hasPlayableUrl && onEditInEditor && (
                    <button type="button" className="secondary-button" onClick={() => onEditInEditor(asset)}>
                      <Clapperboard size={14} /> Abrir no editor
                    </button>
                  )}
                  {mediaKind === 'video' && hasPlayableUrl && onSendToAnimation && (
                    <button type="button" className="secondary-button" onClick={() => onSendToAnimation(asset, 'video')}>
                      <Sparkles size={14} /> Vídeo ref.
                    </button>
                  )}
                  {mediaKind === 'audio' && (hasPlayableUrl || asset.blob) && onAddAudioToTimeline && (
                    <>
                      <select
                        aria-label={'Tipo de trilha para ' + asset.filename}
                        value={selectedAudioKind}
                        onChange={e => setAudioKinds(prev => ({ ...prev, [asset.id]: e.target.value as 'music' | 'sfx' | 'narration' }))}
                        style={{ padding: '7px 8px', borderRadius: 7, background: '#131319', border: '1px solid #393943', color: '#eee', fontSize: 11 }}
                      >
                        <option value="music">Música</option>
                        <option value="narration">Narração</option>
                        <option value="sfx">SFX</option>
                      </select>
                      <button type="button" className="primary-button" onClick={() => onAddAudioToTimeline(asset, selectedAudioKind)}>
                        <Plus size={14} /> Adicionar trilha
                      </button>
                    </>
                  )}
                  {mediaKind === 'image' && (hasPlayableUrl || asset.blob) && onSendToAnimation && (
                    <button type="button" className="primary-button" onClick={() => onSendToAnimation(asset, 'image')}>
                      <Sparkles size={14} /> Animar imagem
                    </button>
                  )}
                  {mediaKind === 'image' && (hasPlayableUrl || asset.blob) && onAddOverlayToTimeline && (
                    <button type="button" className="secondary-button" onClick={() => onAddOverlayToTimeline(asset)}>
                      <Layers size={14} /> Sobrepor na timeline
                    </button>
                  )}
                  {!asset.sourceUrl.startsWith('gs://') && (
                    <a
                      className="secondary-button"
                      href={downloadUrl(asset)}
                      download={asset.filename}
                      target={asset.sourceUrl.startsWith('/api/storage/') ? undefined : '_blank'}
                      rel={asset.sourceUrl.startsWith('/api/storage/') ? undefined : 'noreferrer'}
                    >
                      <Download size={14} /> Baixar
                    </a>
                  )}
                  <button
                    className="secondary-button"
                    disabled={busy === asset.id || asset.sourceUrl.startsWith('gs://')}
                    onClick={() => void saveDrive(asset)}
                  >
                    <CloudUpload size={14} />
                    {busy === asset.id ? `Enviando (${driveProgress[asset.id] ?? 0}%)…` : 'Drive'}
                  </button>
                  <button
                    className="icon-button"
                    title="Copiar localização"
                    onClick={() => {
                      void navigator.clipboard.writeText(asset.sourceUrl);
                      onNotice('Localização do resultado copiada.');
                    }}
                  >
                    <Copy size={14} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

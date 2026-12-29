import { promises as fs, createReadStream } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const fail = (message, code = 'VIDEO_MEDIA_INGEST_FAILED') => Object.assign(new Error(message), { code });
const MAX_VIDEO_BYTES = 250 * 1024 * 1024;

function isPrivateHostname(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return true;
  const ipType = net.isIP(host);
  if (ipType === 4) {
    const parts = host.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  }
  if (ipType === 6) {
    if (host === '::1' || host === '::' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) return true;
  }
  return false;
}

async function fetchPublicHttps(urlString, timeoutMs, extraHeaders = {}, maxRedirects = 3) {
  let current = new URL(urlString);
  let headers = { ...extraHeaders };
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (current.protocol !== 'https:' || isPrivateHostname(current.hostname)) {
      throw fail('URL de vídeo bloqueada pela política de segurança.', 'UNSAFE_VIDEO_URL');
    }
    const response = await fetch(current, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'manual',
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});
      if (!location || hop === maxRedirects) {
        throw fail('Redirecionamento excessivo ou inválido ao baixar vídeo do provedor.');
      }
      const nextUrl = new URL(location, current);
      if (nextUrl.origin !== current.origin) {
        headers = {};
      }
      current = nextUrl;
      continue;
    }
    return response;
  }
  throw fail('Não foi possível resolver a URL do vídeo.');
}

async function writeResponse(response, target) {
  if (!response?.ok || !response.body) {
    throw fail('O provedor não disponibilizou o arquivo de vídeo para armazenamento (HTTP ' + (response?.status || 'desconhecido') + ').');
  }
  const out = await fs.open(target, 'wx', 0o600);
  let size = 0;
  try {
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > MAX_VIDEO_BYTES) throw fail('O vídeo excede o limite de 250 MiB para ingestão na biblioteca.');
      await out.write(chunk);
    }
  } finally {
    await out.close();
  }
  if (!size) throw fail('O arquivo de vídeo retornado pelo provedor está vazio.');
  const contentType = String(response.headers?.get?.('content-type') || '').split(';')[0].trim().toLowerCase();
  return {
    size,
    mimeType: contentType.startsWith('video/') ? contentType : 'video/mp4',
  };
}

export function createVideoMediaIngestService({
  objectStorage,
  projectData,
  fetchVideo = null,
  fetchOpenAiContent = null,
  timeoutMs = 120000,
} = {}) {
  if (!objectStorage || !projectData) {
    throw new TypeError('Video media ingest requires objectStorage and projectData.');
  }

  const ingest = async ({ job, remote = {} } = {}) => {
    const projectId = String(job?.projectId || '');
    if (!validId(projectId) || !validId(job?.id || '')) {
      return { status: 'skipped', reason: 'invalid-job-or-project' };
    }

    const snapshot = projectData.snapshot(projectId);
    const existingAssets = Array.isArray(snapshot.collections?.assets) ? snapshot.collections.assets : [];
    const existing = existingAssets.find(
      a => a && a.runId === job.id && a.kind !== 'video-last-frame' && String(a.mimeType || '').startsWith('video/'),
    );
    if (existing) {
      try {
        await objectStorage.get(projectId, existing.id);
        return { status: 'already-ingested', assetId: existing.id, videoAsset: existing };
      } catch {
        // Object missing on disk; re-ingest cleanly below.
      }
    }

    const source = remote.resultUrl || job.resultUrl || remote.resultStorageUri || job.resultStorageUri || '';
    if (typeof source !== 'string' || !source) {
      return { status: 'skipped', reason: 'video-result-unavailable' };
    }

    if (source.startsWith('/api/storage/objects/')) {
      const parsed = new URL(source, 'http://multiai.local');
      const match = parsed.pathname.match(/^\/api\/storage\/objects\/([a-zA-Z0-9_-]{1,128})$/);
      const sourceProject = parsed.searchParams.get('projectId') || projectId;
      if (!match || sourceProject !== projectId) {
        throw fail('Referência ao vídeo local inválida.');
      }
      const stored = await objectStorage.get(projectId, match[1]);
      const timestamp = new Date().toISOString();
      const videoAsset = existingAssets.find(a => a && a.id === match[1]) || {
        id: stored.metadata.id,
        projectId,
        runId: job.id,
        videoId: job.videoId,
        sceneId: job.sceneId || undefined,
        providerId: job.providerId || remote.providerId || 'local',
        model: job.model || remote.model || '',
        kind: 'generated-video',
        filename: stored.metadata.filename,
        mimeType: stored.metadata.mimeType || 'video/mp4',
        size: stored.metadata.size,
        sourceUrl: source,
        status: 'available',
        createdAt: stored.metadata.createdAt || timestamp,
        updatedAt: timestamp,
      };
      if (!existingAssets.some(a => a && a.id === videoAsset.id)) {
        await projectData.sync({ projectId, collections: { assets: [videoAsset] } });
      }
      return { status: 'already-stored', assetId: videoAsset.id, videoAsset };
    }

    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'multiai-video-ingest-'));
    const tempVideo = path.join(directory, 'source-video.mp4');
    let mimeType = 'video/mp4';

    try {
      if (source.startsWith('file://')) {
        const filePath = new URL(source);
        await fs.copyFile(filePath, tempVideo);
        const stat = await fs.stat(tempVideo);
        if (!stat.size || stat.size > MAX_VIDEO_BYTES) {
          throw fail('O vídeo não atende ao limite de tamanho permitido.');
        }
      } else if (source.startsWith('gs://')) {
        if (typeof fetchVideo !== 'function') {
          return { status: 'skipped', reason: 'gcs-download-not-configured' };
        }
        const response = await fetchVideo(source, { projectId, jobId: job.id });
        const meta = await writeResponse(response, tempVideo);
        mimeType = meta.mimeType;
      } else if (source.startsWith('/v1/videos/')) {
        if (typeof fetchOpenAiContent !== 'function') {
          return { status: 'skipped', reason: 'openai-download-not-configured' };
        }
        const response = await fetchOpenAiContent(source, { projectId, jobId: job.id });
        const meta = await writeResponse(response, tempVideo);
        mimeType = meta.mimeType;
      } else {
        const parsed = new URL(source);
        if (parsed.protocol !== 'https:') {
          return { status: 'skipped', reason: 'unsupported-video-uri' };
        }
        const response = await fetchPublicHttps(source, timeoutMs);
        const meta = await writeResponse(response, tempVideo);
        mimeType = meta.mimeType;
      }

      const extension = mimeType === 'video/webm' ? '.webm' : mimeType === 'video/quicktime' ? '.mov' : '.mp4';
      const safeProvider = String(job.providerId || remote.providerId || 'video').replace(/[^a-z0-9_-]/gi, '');
      const safeVideoId = String(job.videoId || job.id).replace(/[^a-zA-Z0-9_-]/g, '');
      const filename = `video-${safeProvider}-${safeVideoId}${extension}`;
      const stored = await objectStorage.put(createReadStream(tempVideo), {
        projectId,
        filename,
        mimeType,
      });

      const timestamp = new Date().toISOString();
      const videoAsset = {
        id: stored.id,
        projectId,
        runId: job.id,
        videoId: job.videoId,
        ...(job.sceneId ? { sceneId: job.sceneId } : {}),
        providerId: job.providerId || remote.providerId || '',
        model: job.model || remote.model || '',
        kind: 'generated-video',
        filename: stored.filename,
        mimeType: stored.mimeType || mimeType,
        size: stored.size,
        ...(stored.sha256 ? { sha256: stored.sha256 } : {}),
        sourceUrl: `/api/storage/objects/${stored.id}?projectId=${encodeURIComponent(projectId)}`,
        remoteResultUrl: source,
        status: 'available',
        createdAt: stored.createdAt || timestamp,
        updatedAt: timestamp,
      };

      try {
        const saved = await projectData.sync({ projectId, collections: { assets: [videoAsset] } });
        if (saved && saved.accepted === false) {
          throw fail('O ativo de vídeo não pôde ser registrado no projeto.');
        }
      } catch (error) {
        await objectStorage.remove(projectId, stored.id).catch(() => {});
        throw error;
      }

      return { status: 'ingested', assetId: stored.id, videoAsset };
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  };

  return { ingest };
}

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODELS = path.resolve(process.env.MULTIAI_MODELS_PATH || path.join(ROOT, 'data', 'models'));
const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

// Explicit allowlist: only model repositories reviewed as official sources are downloadable.
const SOURCES = Object.freeze({
  wan21: { repo: 'Wan-AI/Wan2.1-T2V-1.3B', version: 'Wan 2.1 T2V 1.3B' },
  'wan21-14b': { repo: 'Wan-AI/Wan2.1-T2V-14B', version: 'Wan 2.1 14B', variants: { t2v: { repo: 'Wan-AI/Wan2.1-T2V-14B', version: 'Wan 2.1 T2V 14B' }, i2v480: { repo: 'Wan-AI/Wan2.1-I2V-14B-480P', version: 'Wan 2.1 I2V 14B 480P' } } },
  wan22: { repo: 'Wan-AI/Wan2.2-TI2V-5B', version: 'Wan 2.2 TI2V 5B' },
  'wan22-14b': { repo: 'Wan-AI/Wan2.2-T2V-A14B', version: 'Wan 2.2 A14B', variants: { t2v: { repo: 'Wan-AI/Wan2.2-T2V-A14B', version: 'Wan 2.2 T2V A14B' }, i2v: { repo: 'Wan-AI/Wan2.2-I2V-A14B', version: 'Wan 2.2 I2V A14B' } } },
  ltx096: { repo: 'Lightricks/LTX-Video', version: 'LTX-Video 0.9.6 (repository snapshot)' },
  ltx098: { repo: 'Lightricks/LTX-Video', version: 'LTX-Video 0.9.8 (repository snapshot)' },
  ltx2: { repo: 'Lightricks/LTX-2.5', version: 'LTX-2.5' },
  ltx23: { repo: 'Lightricks/LTX-2.3', version: 'LTX-2.3', variants: { distilled: { repo: 'Lightricks/LTX-2.3', version: 'LTX-2.3 Distilled 1.1' } } },
  'minimax-h3': { repo: 'MiniMaxAI/MiniMax-H3', version: 'MiniMax H3', variants: { t2va: { repo: 'MiniMaxAI/MiniMax-H3', version: 'MiniMax H3 T2VA' }, fl2va: { repo: 'MiniMaxAI/MiniMax-H3', version: 'MiniMax H3 FL2VA' }, ref2va: { repo: 'MiniMaxAI/MiniMax-H3', version: 'MiniMax H3 Ref2VA' } } },
  onlyflow: { repo: 'obvious-research/OnlyFlow', version: 'OnlyFlow (optical-flow conditioning)' },
  hunyuan13: { repo: 'tencent/HunyuanVideo', version: 'HunyuanVideo' },
  hunyuan15: { repo: 'tencent/HunyuanVideo-1.5', version: 'HunyuanVideo 1.5' },
  mochi: { repo: 'genmo/mochi-1-preview', version: 'Mochi 1 Preview' },
  pyramid: { repo: 'rain1011/pyramid-flow-sd3', version: 'Pyramid-Flow SD3', variants: { sd3: { repo: 'rain1011/pyramid-flow-sd3', version: 'Pyramid-Flow SD3' }, miniflux: { repo: 'rain1011/pyramid-flow-miniflux', version: 'Pyramid-Flow miniFLUX' } } },
  'pyramid-mini': { repo: 'rain1011/pyramid-flow-miniflux', version: 'Pyramid-Flow miniFLUX' },
  opensora: { repo: 'hpcai-tech/Open-Sora-v2', version: 'Open-Sora 2.0', variants: { v1: { repo: 'hpcai-tech/Open-Sora', version: 'Open-Sora 1.0 / 1.2 weights' }, v2: { repo: 'hpcai-tech/Open-Sora-v2', version: 'Open-Sora 2.0' } } },
  cog2: { repo: 'THUDM/CogVideoX-2b', version: 'CogVideoX 2B' },
  cog5: { repo: 'THUDM/CogVideoX-5b', version: 'CogVideoX 5B', variants: { t2v: { repo: 'THUDM/CogVideoX-5b', version: 'CogVideoX 5B T2V' }, i2v: { repo: 'THUDM/CogVideoX-5b-I2V', version: 'CogVideoX 5B I2V' } } },
  cog15: { repo: 'THUDM/CogVideoX1.5-5B', version: 'CogVideoX 1.5 5B', variants: { t2v: { repo: 'THUDM/CogVideoX1.5-5B', version: 'CogVideoX 1.5 5B T2V' }, i2v: { repo: 'THUDM/CogVideoX1.5-5B-I2V', version: 'CogVideoX 1.5 5B I2V' } } },
  svd: { repo: 'stabilityai/stable-video-diffusion-img2vid-xt', version: 'Stable Video Diffusion XT' },
  skyv1: { repo: 'Skywork/SkyReels-V1-Hunyuan-T2V', version: 'SkyReels V1', variants: { t2v: { repo: 'Skywork/SkyReels-V1-Hunyuan-T2V', version: 'SkyReels V1 Hunyuan T2V' }, i2v: { repo: 'Skywork/SkyReels-V1-Hunyuan-I2V', version: 'SkyReels V1 Hunyuan I2V' } } },
  skyv2: { repo: 'Skywork/SkyReels-V2-I2V-14B-720P', version: 'SkyReels V2 14B', variants: { i2v: { repo: 'Skywork/SkyReels-V2-I2V-14B-720P', version: 'SkyReels V2 I2V 14B 720P' }, df: { repo: 'Skywork/SkyReels-V2-DF-14B-720P', version: 'SkyReels V2 Diffusion Forcing 14B 720P' }, t2v: { repo: 'Skywork/SkyReels-V2-T2V-14B-540P-Diffusers', version: 'SkyReels V2 T2V 14B 540P' } } },
  skyv3: { repo: 'Skywork/SkyReels-V3-R2V-14B', version: 'SkyReels V3', variants: { r2v: { repo: 'Skywork/SkyReels-V3-R2V-14B', version: 'SkyReels V3 R2V 14B' }, v2v: { repo: 'Skywork/SkyReels-V3-V2V-14B', version: 'SkyReels V3 V2V 14B' }, a2v: { repo: 'Skywork/SkyReels-V3-A2V-19B', version: 'SkyReels V3 A2V 19B' } } },
  skya: { repo: 'Skywork/SkyReels-A2', version: 'SkyReels A2' },
  skya1: { repo: 'Skywork/SkyReels-A1', version: 'SkyReels A1' }
});

const token = () => process.env.HF_TOKEN || process.env.HUGGING_FACE_HUB_TOKEN || '';
const authHeaders = () => token() ? { Authorization: 'Bearer ' + token() } : {};
const safeRelative = value => {
  if (typeof value !== 'string' || !value || value.includes('\\') || value.startsWith('/') || value.split('/').some(part => !part || part === '.' || part === '..')) return false;
  return true;
};
const hashFile = async file => {
  const hash = createHash('sha256');
  const stream = await fs.open(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let position = 0;
    while (true) {
      const { bytesRead } = await stream.read(buffer, 0, buffer.length, position);
      if (!bytesRead) break;
      hash.update(buffer.subarray(0, bytesRead));
      position += bytesRead;
    }
    return hash.digest('hex');
  } finally { await stream.close(); }
};
const shouldDownload = name => !/(^|\/)(README\.md|LICENSE|NOTICE|\.gitattributes|\.gitignore)$/i.test(name)
  && !/\.(md|markdown|png|jpe?g|webp|gif|svg)$/i.test(name);
const WEIGHT_FILE_RE = /\.(safetensors|bin|pt|pth|ckpt|gguf)$/i;
const isWeightFile = name => WEIGHT_FILE_RE.test(String(name || ''));
const SAFE_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const computePercent = (completedBytes, totalBytes, completedFiles = 0, totalFiles = 0, cap = 99.9) => {
  const safeCompleted = Math.max(0, Number(completedBytes || 0));
  const safeTotal = Math.max(0, Number(totalBytes || 0));
  if (safeTotal > 0) {
    return Math.min(cap, Math.max(0, Math.round((safeCompleted / safeTotal) * 1000) / 10));
  }
  if (totalFiles > 0) {
    return Math.min(cap, Math.max(0, Math.round((Math.max(0, completedFiles) / totalFiles) * 1000) / 10));
  }
  return 0;
};
const parseContentLength = header => {
  const value = Number(String(header || '').trim());
  return Number.isSafeInteger(value) && value > 0 ? value : null;
};

async function readHuggingFaceJson(response, repository) {
  const body = await response.text();
  if (!body.trim()) throw Object.assign(new Error('A Hugging Face retornou uma resposta vazia ao consultar ' + repository + ' (HTTP ' + response.status + '). Tente novamente; se persistir, verifique conexão, limite de requisições ou HF_TOKEN.'), { status: 502 });
  try { return JSON.parse(body); }
  catch {
    const contentType = response.headers.get('content-type') || 'desconhecido';
    throw Object.assign(new Error('A Hugging Face retornou conteúdo inválido ao consultar ' + repository + ' (HTTP ' + response.status + ', tipo ' + contentType + '). A resposta não foi JSON; verifique disponibilidade do serviço, proxy ou autenticação.'), { status: 502 });
  }
}

function parseContentRange(header) {
  const match = String(header || '').trim().match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = match[3] === '*' ? null : Number(match[3]);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return null;
  if (total !== null && (!Number.isSafeInteger(total) || total <= end)) return null;
  return { start, end, total };
}

async function readPartialMeta(metaPath) {
  try { return JSON.parse(await fs.readFile(metaPath, 'utf8')); }
  catch { return null; }
}

async function writePartialMeta(metaPath, meta) {
  const temp = metaPath + '.tmp';
  await fs.writeFile(temp, JSON.stringify(meta, null, 2), { mode: 0o600 });
  await fs.rename(temp, metaPath);
}

async function clearPartial(partial, metaPath) {
  await fs.unlink(partial).catch(() => {});
  await fs.unlink(metaPath).catch(() => {});
}

export async function downloadFile(url, destination, expectedSize, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const expectedSha256 = options.expectedSha256 ? String(options.expectedSha256).toLowerCase() : null;
  const revision = options.revision ? String(options.revision) : null;
  await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
  const partial = destination + '.partial';
  const metaPath = partial + '.meta.json';
  const { createWriteStream } = await import('node:fs');

  for (let attempt = 0; attempt < 2; attempt++) {
    let offset = 0;
    let meta = await readPartialMeta(metaPath);
    try { offset = (await fs.stat(partial)).size; } catch { offset = 0; }

    // Discard stale partials if source URL, revision, size, or expected hash changed.
    if (offset > 0 && meta && (
      (meta.url && meta.url !== url) ||
      (revision && meta.revision && meta.revision !== revision) ||
      (expectedSize && meta.expectedSize && Number(meta.expectedSize) !== Number(expectedSize)) ||
      (expectedSha256 && meta.expectedSha256 && meta.expectedSha256 !== expectedSha256)
    )) {
      await clearPartial(partial, metaPath);
      offset = 0;
      meta = null;
    }

    if (expectedSize && offset > expectedSize) {
      await clearPartial(partial, metaPath);
      offset = 0;
      meta = null;
    }

    if (expectedSize && offset === expectedSize) {
      if (expectedSha256) {
        const digest = await hashFile(partial);
        if (digest !== expectedSha256) {
          await clearPartial(partial, metaPath);
          if (attempt === 0) continue;
          throw Object.assign(new Error('SHA-256 divergente em arquivo parcial completo: ' + path.basename(destination)), { status: 409, code: 'SHA256_MISMATCH' });
        }
      }
      await fs.rename(partial, destination);
      await fs.unlink(metaPath).catch(() => {});
      return offset;
    }

    const headers = { ...authHeaders() };
    if (offset > 0) {
      headers.Range = 'bytes=' + offset + '-';
      if (meta?.etag) headers['If-Range'] = meta.etag;
    }

    const timeoutSignal = AbortSignal.timeout(30 * 60 * 1000);
    const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;
    let response;
    try { response = await fetchImpl(url, { headers, redirect: 'follow', signal }); }
    catch (error) {
      if (options.signal?.aborted) throw Object.assign(new Error('Download cancelado pelo usuário. O arquivo parcial foi preservado para retomada.'), { status: 409, code: 'DOWNLOAD_CANCELLED' });
      throw error;
    }

    if (offset > 0 && (response.status === 416 || response.status === 200)) {
      await response.body?.cancel?.();
      await clearPartial(partial, metaPath);
      if (attempt === 0) continue;
      throw Object.assign(new Error('Não foi possível retomar o download de ' + path.basename(destination) + ' (HTTP ' + response.status + ').'), { status: 502, code: 'DOWNLOAD_RESUME_FAILED' });
    }

    if (!(response.ok || response.status === 206)) {
      throw Object.assign(new Error('Download HF falhou (HTTP ' + response.status + ') em ' + path.basename(destination) + '. Verifique acesso/licença e HF_TOKEN.'), { status: response.status === 401 || response.status === 403 ? 403 : 502 });
    }

    let resuming = false;
    let headerTotal = null;
    if (offset > 0 && response.status === 206) {
      const range = parseContentRange(response.headers?.get?.('content-range'));
      if (!range || range.start !== offset || (expectedSize && range.total !== null && range.total !== expectedSize)) {
        await response.body?.cancel?.();
        await clearPartial(partial, metaPath);
        if (attempt === 0) continue;
        throw Object.assign(new Error('Cabeçalho Content-Range inválido ao retomar ' + path.basename(destination) + '.'), { status: 502, code: 'INVALID_CONTENT_RANGE' });
      }
      headerTotal = range.total;
      resuming = true;
    } else if (response.status === 200) {
      headerTotal = parseContentLength(response.headers?.get?.('content-length'));
    }

    const effectiveExpectedSize = expectedSize || headerTotal || null;
    const etag = response.headers?.get?.('etag') || meta?.etag || null;
    await writePartialMeta(metaPath, {
      url,
      revision,
      expectedSize: effectiveExpectedSize,
      expectedSha256,
      etag,
      updatedAt: new Date().toISOString()
    });

    const flags = resuming ? 'a' : 'w';
    const resumedOffset = resuming ? offset : 0;
    let receivedBytes = 0;
    let lastProgressAt = 0;
    const progressStream = new Transform({
      transform(chunk, encoding, callback) {
        receivedBytes += chunk.length;
        const now = Date.now();
        if (now - lastProgressAt >= 250) {
          lastProgressAt = now;
          options.onProgress?.({ downloadedBytes: resumedOffset + receivedBytes, receivedBytes, resumedBytes: resumedOffset, expectedBytes: effectiveExpectedSize });
        }
        callback(null, chunk);
      }
    });
    options.onProgress?.({ downloadedBytes: resumedOffset, receivedBytes: 0, resumedBytes: resumedOffset, expectedBytes: effectiveExpectedSize });
    try {
      await pipeline(Readable.fromWeb(response.body), progressStream, createWriteStream(partial, { flags, mode: 0o600 }), { signal: options.signal });
    } catch (error) {
      if (options.signal?.aborted || error?.name === 'AbortError') {
        throw Object.assign(new Error('Download cancelado pelo usuário. O arquivo parcial foi preservado para retomada.'), { status: 409, code: 'DOWNLOAD_CANCELLED' });
      }
      throw error;
    }
    options.onProgress?.({ downloadedBytes: resumedOffset + receivedBytes, receivedBytes, resumedBytes: resumedOffset, expectedBytes: effectiveExpectedSize });
    const stat = await fs.stat(partial);
    if (expectedSize && stat.size !== expectedSize) {
      throw Object.assign(new Error('Download incompleto: ' + path.basename(destination) + ' (' + stat.size + '/' + expectedSize + ' bytes). Execute novamente para retomar.'), { status: 502, code: 'DOWNLOAD_INCOMPLETE', receivedBytes: stat.size, expectedBytes: expectedSize });
    }
    if (expectedSha256) {
      const digest = await hashFile(partial);
      if (digest !== expectedSha256) {
        await clearPartial(partial, metaPath);
        throw Object.assign(new Error('SHA-256 divergente da origem oficial: ' + path.basename(destination)), { status: 409, code: 'SHA256_MISMATCH', actualSha256: digest, expectedSha256 });
      }
    }
    await fs.rename(partial, destination);
    await fs.unlink(metaPath).catch(() => {});
    return stat.size;
  }
  throw Object.assign(new Error('Falha ao baixar arquivo após nova tentativa: ' + path.basename(destination)), { status: 502 });
}

export function createLocalModelManager({ modelsRoot = MODELS, fetchImpl = fetch } = {}) {
    const modelsDir = path.resolve(modelsRoot);
    const download = async ({ modelId, revision = 'main', variant = 'default', onProgress = () => {}, signal }) => {
    if (signal?.aborted) throw Object.assign(new Error('Download cancelado pelo usuário. Os arquivos parciais foram preservados.'), { status: 409, code: 'DOWNLOAD_CANCELLED' });
    if (!SAFE_ID.test(String(modelId || ''))) throw Object.assign(new Error('ID de modelo inválido.'), { status: 400 });
    const source = SOURCES[modelId];
    if (!source) throw Object.assign(new Error('Este modelo ainda não possui um repositório oficial único validado para download automático. Use os links oficiais ou importe os pesos manualmente.'), { status: 409 });
    const matchingDefault = source.variants ? Object.values(source.variants).find(item => item.repo === source.repo) : null;
    // Some catalog variants change the task (for example audio/video) without changing the HF repository.
    const selectedSource = source.variants
      ? (source.variants[variant] || (variant === 'default' ? (matchingDefault || Object.values(source.variants)[0]) : null))
      : source;
    if (!selectedSource) throw Object.assign(new Error('Variante não mapeada para este modelo: ' + variant), { status: 400 });
    const repository = selectedSource.repo;
    const modelVersion = selectedSource.version || source.version;
    if (typeof revision !== 'string' || !/^[A-Za-z0-9._/-]{1,128}$/.test(revision) || revision.includes('..')) throw Object.assign(new Error('Revisão inválida.'), { status: 400 });
    const api = new URL('https://huggingface.co/api/models/' + repository + '/revision/' + encodeURIComponent(revision));
    api.searchParams.set('blobs', 'true');
    const metadataResponse = await fetchImpl(api, { headers: authHeaders(), signal: AbortSignal.timeout(30000) });
    if (!metadataResponse.ok) throw Object.assign(new Error('Não foi possível consultar o repositório oficial ' + repository + ' (HTTP ' + metadataResponse.status + '). Modelos gated/privados exigem HF_TOKEN e aceite da licença na Hugging Face.'), { status: metadataResponse.status === 401 || metadataResponse.status === 403 ? 403 : 502 });
    const metadata = await readHuggingFaceJson(metadataResponse, repository);
    const resolvedRevision = metadata.sha;
    if (!/^[a-f0-9]{40}$/i.test(String(resolvedRevision || ''))) throw new Error('A Hugging Face não retornou um commit imutável válido.');
    const siblings = Array.isArray(metadata.siblings) ? metadata.siblings : [];
    const files = siblings.map(item => ({ path: item.rfilename, size: Number(item.size || item.lfs?.size || 0), lfsSha256: item.lfs?.oid && /^[a-f0-9]{64}$/i.test(item.lfs.oid) ? item.lfs.oid.toLowerCase() : null })).filter(item => { const extension = item.path.toLowerCase().split('.').pop(); const checkpoint = ['safetensors', 'bin', 'pt', 'pth', 'ckpt'].includes(extension); return safeRelative(item.path) && shouldDownload(item.path) && (modelId !== 'ltx096' || !checkpoint || item.path.includes('0.9.6')) && (modelId !== 'ltx098' || !checkpoint || item.path.includes('0.9.8')) && (modelId !== 'ltx23' || !checkpoint || ['ltx-2.3-22b-distilled-1.1.safetensors','ltx-2.3-spatial-upscaler-x2-1.1.safetensors'].includes(item.path)) && (modelId !== 'minimax-h3' || (!item.path.startsWith('FL2VA/') && !item.path.startsWith('Ref2VA/') && (variant === 'ref2va' ? !item.path.startsWith('transformer/') : !item.path.startsWith('transformer_ref/')))); });
    const extraRepos = modelId === 'ltx23'
      ? [{ repo: 'google/gemma-3-12b-it-qat-q4_0-unquantized', prefix: 'gemma-3-12b' }]
      : modelId === 'onlyflow'
        ? [
            { repo: 'stable-diffusion-v1-5/stable-diffusion-v1-5', prefix: 'stable-diffusion-v1-5' },
            { repo: 'h94/IP-Adapter', prefix: 'ip-adapter', filter: name => name === 'models/ip-adapter_sd15.bin' || name === 'models/image_encoder/config.json' || name === 'models/image_encoder/model.safetensors' },
            { repo: 'guoyww/animatediff-motion-adapter-v1-5-3', prefix: 'animatediff-motion-adapter-v1-5-3' }
          ]
        : [];
    for (const extra of extraRepos) {
      const extraApi = new URL('https://huggingface.co/api/models/' + extra.repo + '/revision/main');
      extraApi.searchParams.set('blobs', 'true');
      const extraResponse = await fetchImpl(extraApi, { headers: authHeaders(), signal: AbortSignal.timeout(30000) });
      if (!extraResponse.ok) throw Object.assign(new Error('O modelo auxiliar ' + extra.repo + ' exige acesso/aceite de licença na Hugging Face (HTTP ' + extraResponse.status + ').'), { status: extraResponse.status === 401 || extraResponse.status === 403 ? 403 : 502 });
      const extraMetadata = await readHuggingFaceJson(extraResponse, extra.repo);
      if (!/^[a-f0-9]{40}$/i.test(String(extraMetadata.sha || ''))) throw new Error('A Hugging Face não retornou um commit imutável para ' + extra.repo + '.');
      for (const item of (extraMetadata.siblings || [])) {
        if (!safeRelative(item.rfilename) || !shouldDownload(item.rfilename) || (extra.filter && !extra.filter(item.rfilename))) continue;
        files.push({ path: item.rfilename, size: Number(item.size || item.lfs?.size || 0),
          lfsSha256: item.lfs?.oid && /^[a-f0-9]{64}$/i.test(item.lfs.oid) ? item.lfs.oid.toLowerCase() : null,
          repository: extra.repo, destinationPrefix: extra.prefix, sourceRevision: extraMetadata.sha });
      }
    }
    if (!files.length) throw Object.assign(new Error('O repositório não retornou arquivos para download.'), { status: 404 });
    const modelDir = path.resolve(modelsDir, modelId);
    if (!modelDir.startsWith(modelsDir + path.sep)) throw new Error('Destino de instalação inválido.');
    await fs.mkdir(modelDir, { recursive: true, mode: 0o700 });
    let totalBytes = files.reduce((sum, file) => sum + (Number.isFinite(file.size) ? file.size : 0), 0);
    const weightsBytes = files.reduce((sum, file) => sum + (isWeightFile(file.path) && Number.isFinite(file.size) ? file.size : 0), 0);
    const weightsFiles = files.filter(file => isWeightFile(file.path)).length;
    // Pre-scan existing complete and .partial files so resumed downloads show real progress immediately.
    const existingBytesByFile = new Map();
    let initialCompletedBytes = 0;
    let initialResumedFiles = 0;
    for (const file of files) {
      const relativePath = file.destinationPrefix ? file.destinationPrefix + '/' + file.path : file.path;
      const destination = path.resolve(modelDir, ...relativePath.split('/'));
      if (!destination.startsWith(modelDir + path.sep)) continue;
      let existingBytes = 0;
      try {
        const stat = await fs.stat(destination);
        if (stat.isFile() && (!file.size || stat.size === file.size)) {
          existingBytes = stat.size;
          initialResumedFiles += 1;
        }
      } catch {
        try {
          const pstat = await fs.stat(destination + '.partial');
          if (pstat.isFile()) {
            existingBytes = file.size ? Math.min(pstat.size, file.size) : pstat.size;
          }
        } catch {}
      }
      if (existingBytes > 0) {
        existingBytesByFile.set(relativePath, existingBytes);
        initialCompletedBytes += existingBytes;
      }
    }
    const remainingToDownload = Math.max(0, totalBytes - initialCompletedBytes);
    if (remainingToDownload > 0 && fs.statfs) {
      const disk = await fs.statfs(modelsDir);
      const free = Number(disk.bavail) * Number(disk.bsize);
      if (free < remainingToDownload * 1.05) throw Object.assign(new Error('Espaço em disco insuficiente. Necessário aproximadamente ' + Math.ceil(remainingToDownload / 1024 ** 3) + ' GiB livres; disponível ' + Math.floor(free / 1024 ** 3) + ' GiB.'), { status: 507 });
    }
    const manifest = { schemaVersion: 1, modelId, modelVersion, variant, source: 'huggingface', repository, requestedRevision: revision, revision: resolvedRevision, downloadedAt: new Date().toISOString(), totalBytes: 0, weightsBytes: 0, files: [] };
    let completedFiles = 0;
    let completedBytes = 0;
    let sessionBytes = 0;
    let pendingPreexistingBytes = initialCompletedBytes;
    const emitDownloadProgress = (extra = {}) => {
      const currentTotal = Math.max(totalBytes, completedBytes);
      const effectiveCompleted = Math.min(currentTotal || Number.MAX_SAFE_INTEGER, Number(extra.completedBytes ?? (completedBytes + pendingPreexistingBytes)));
      const remainingBytes = currentTotal > 0 ? Math.max(0, currentTotal - effectiveCompleted) : 0;
      const pct = extra.percent !== undefined ? extra.percent : computePercent(effectiveCompleted, currentTotal, completedFiles, files.length, 99.9);
      onProgress({
        phase: 'downloading',
        completedFiles,
        totalFiles: files.length,
        completedBytes: effectiveCompleted,
        totalBytes: currentTotal,
        weightsBytes,
        weightsFiles,
        resumedBytes: initialCompletedBytes,
        resumedFiles: initialResumedFiles,
        sessionBytes,
        remainingBytes,
        currentFile: null,
        percent: pct,
        ...extra,
      });
    };
    emitDownloadProgress({ completedBytes: initialCompletedBytes });
    for (const file of files) {
      if (signal?.aborted) throw Object.assign(new Error('Download cancelado pelo usuário. Os arquivos parciais foram preservados.'), { status: 409, code: 'DOWNLOAD_CANCELLED' });
      const relativePath = file.destinationPrefix ? file.destinationPrefix + '/' + file.path : file.path;
      const destination = path.resolve(modelDir, ...relativePath.split('/'));
      if (!destination.startsWith(modelDir + path.sep)) throw new Error('Caminho de arquivo fora do diretório do modelo.');
      const fileRepository = file.repository || repository;
      const preExistingForFile = existingBytesByFile.get(relativePath) || 0;
      const otherPreexisting = Math.max(0, pendingPreexistingBytes - preExistingForFile);
      emitDownloadProgress({
        currentFile: relativePath,
        completedBytes: completedBytes + pendingPreexistingBytes,
        currentFileBytes: preExistingForFile,
        currentFileTotalBytes: file.size || 0,
      });
      const fileRevision = file.sourceRevision || resolvedRevision;
      const url = 'https://huggingface.co/' + fileRepository + '/resolve/' + fileRevision + '/' + file.path.split('/').map(encodeURIComponent).join('/') + '?download=true';
      let size;
      let sha256;
      try {
        const existing = await fs.stat(destination);
        const currentHash = await hashFile(destination);
        if ((!file.size || existing.size === file.size) && (!file.lfsSha256 || currentHash === file.lfsSha256)) { size = existing.size; sha256 = currentHash; }
      } catch {}
      if (sha256 === undefined) {
        const baseSessionBytes = sessionBytes;
        size = await downloadFile(url, destination, file.size || undefined, {
          expectedSha256: file.lfsSha256, revision: fileRevision, fetchImpl, signal,
          onProgress: transfer => {
            sessionBytes = baseSessionBytes + Number(transfer.receivedBytes || 0);
            const fileExpected = Number(transfer.expectedBytes || file.size || 0);
            if (!file.size && fileExpected > 0) {
              file.size = fileExpected;
              totalBytes += fileExpected;
            }
            const nextCompleted = completedBytes + otherPreexisting + Number(transfer.downloadedBytes || 0);
            emitDownloadProgress({
              completedBytes: nextCompleted,
              currentFile: relativePath,
              currentFileBytes: Number(transfer.downloadedBytes || 0),
              currentFileTotalBytes: fileExpected,
              sessionBytes,
              percent: computePercent(nextCompleted, Math.max(totalBytes, nextCompleted), completedFiles, files.length, 99.9),
            });
          }
        });
        sha256 = await hashFile(destination);
      }
      if (file.lfsSha256 && sha256 !== file.lfsSha256) throw new Error('SHA-256 divergente da origem oficial: ' + file.path);
      if (!file.size && size > 0) {
        file.size = size;
        totalBytes += size;
      }
      pendingPreexistingBytes = otherPreexisting;
      manifest.totalBytes += size;
      if (isWeightFile(relativePath)) manifest.weightsBytes += size;
      completedFiles += 1;
      completedBytes += size;
      const doneSoFar = completedBytes + pendingPreexistingBytes;
      emitDownloadProgress({
        completedBytes: doneSoFar,
        currentFile: relativePath,
        currentFileBytes: size,
        currentFileTotalBytes: file.size || size,
        percent: computePercent(doneSoFar, Math.max(totalBytes, doneSoFar), completedFiles, files.length, 99.9),
      });
      manifest.files.push({ path: relativePath, size, sha256, sourceSha256: file.lfsSha256, isWeight: isWeightFile(relativePath), ...(fileRepository !== repository ? { repository: fileRepository, revision: fileRevision } : {}) });
    }
    const manifestPath = path.join(modelDir, 'multiai-model.json');
    const tempManifest = manifestPath + '.tmp';
    await fs.writeFile(tempManifest, JSON.stringify(manifest, null, 2), { mode: 0o600 });
    await fs.rename(tempManifest, manifestPath);
    emitDownloadProgress({ phase: 'verifying', completedFiles: files.length, totalFiles: files.length, completedBytes: manifest.totalBytes, totalBytes: manifest.totalBytes, remainingBytes: 0, currentFile: null, percent: 99.9 });
    const result = { modelId, repository, revision: resolvedRevision, version: modelVersion, variant, files: manifest.files.length, weightsFiles, totalBytes: manifest.totalBytes, weightsBytes: manifest.weightsBytes, manifestPath, integrity: 'verified', manifest };
    return result;
  };
  const inspectPartialState = async dir => {
    let partialBytes = 0;
    const partialFiles = [];
    let installedBytes = 0;
    const walk = async (base, depth = 0) => {
      if (depth > 8) return;
      let entries = [];
      try { entries = await fs.readdir(base, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        const full = path.join(base, entry.name);
        if (entry.isDirectory()) await walk(full, depth + 1);
        else if (entry.isFile()) {
          if (entry.name.endsWith('.partial.meta.json') || entry.name === 'multiai-model.json') continue;
          try {
            const stat = await fs.stat(full);
            if (entry.name.endsWith('.partial')) {
              partialBytes += stat.size;
              partialFiles.push({ path: path.relative(dir, full).split(path.sep).join('/'), sizeBytes: stat.size });
            } else {
              installedBytes += stat.size;
            }
          } catch {}
        }
      }
    };
    await walk(dir);
    return {
      partialBytes,
      partialFiles,
      partialCount: partialFiles.length,
      installedBytes,
      downloadedBytes: installedBytes + partialBytes,
      resumable: partialBytes > 0 || partialFiles.length > 0,
    };
  };
  const listPartials = async () => {
    await fs.mkdir(modelsDir, { recursive: true, mode: 0o700 });
    let entries = [];
    try { entries = await fs.readdir(modelsDir, { withFileTypes: true }); } catch { return {}; }
    const result = {};
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || !SAFE_ID.test(entry.name)) continue;
      const state = await inspectPartialState(path.join(modelsDir, entry.name));
      if (state.resumable) {
        result[entry.name] = state;
      }
    }
    return result;
  };
  const sizeCache = new Map();
  const estimateRepoSize = async ({ repository, revision = 'main', filterFn = null, modelId = null, variant = 'default' }) => {
    const repo = String(repository || '').trim();
    if (!SAFE_REPO_RE.test(repo)) throw Object.assign(new Error('Repositório Hugging Face inválido.'), { status: 400 });
    const rev = String(revision || 'main').trim();
    if (!/^[A-Za-z0-9._/-]{1,128}$/.test(rev) || rev.includes('..')) throw Object.assign(new Error('Revisão inválida.'), { status: 400 });
    const cacheKey = `repo:${repo}:${rev}:${modelId || ''}:${variant || ''}`;
    const cached = sizeCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    const api = new URL('https://huggingface.co/api/models/' + repo + '/revision/' + encodeURIComponent(rev));
    api.searchParams.set('blobs', 'true');
    const response = await fetchImpl(api, { headers: authHeaders(), signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw Object.assign(new Error('Não foi possível consultar o tamanho oficial de ' + repo + ' (HTTP ' + response.status + ').'), { status: response.status === 401 || response.status === 403 ? 403 : 502 });
    const metadata = await readHuggingFaceJson(response, repo);
    let totalBytes = 0;
    let weightsBytes = 0;
    let files = 0;
    let weightsFiles = 0;
    for (const file of metadata.siblings || []) {
      const name = file.rfilename;
      if (!safeRelative(name) || !shouldDownload(name)) continue;
      if (filterFn && !filterFn(name)) continue;
      const fileSize = Number(file.size || file.lfs?.size || 0);
      totalBytes += fileSize;
      files += 1;
      if (isWeightFile(name)) {
        weightsBytes += fileSize;
        weightsFiles += 1;
      }
    }
    const value = {
      repository: repo,
      revision: metadata.sha || rev,
      totalBytes,
      weightsBytes,
      otherBytes: Math.max(0, totalBytes - weightsBytes),
      files,
      weightsFiles,
      available: totalBytes > 0,
    };
    sizeCache.set(cacheKey, { value, expiresAt: Date.now() + 6 * 60 * 60 * 1000 });
    return value;
  };
  const estimateSize = async ({ modelId, variant = 'default' }) => {
    if (!SAFE_ID.test(String(modelId || ''))) throw Object.assign(new Error('ID de modelo inválido.'), { status: 400 });
    const source = SOURCES[modelId];
    if (!source) return { modelId, available: false, reason: 'Sem repositório oficial cadastrado.' };
    const matchingDefault = source.variants ? Object.values(source.variants).find(item => item.repo === source.repo) : null;
    const selectedSource = source.variants
      ? (source.variants[variant] || (variant === 'default' ? (matchingDefault || Object.values(source.variants)[0]) : null))
      : source;
    if (!selectedSource) throw Object.assign(new Error('Variante não mapeada para este modelo: ' + variant), { status: 400 });
    const repositories = [{ repo: selectedSource.repo, prefix: '' }];
    if (modelId === 'ltx23') repositories.push({ repo: 'google/gemma-3-12b-it-qat-q4_0-unquantized', prefix: 'gemma-3-12b' });
    if (modelId === 'onlyflow') repositories.push(
      { repo: 'stable-diffusion-v1-5/stable-diffusion-v1-5', prefix: 'stable-diffusion-v1-5' },
      { repo: 'h94/IP-Adapter', prefix: 'ip-adapter', filter: name => name === 'models/ip-adapter_sd15.bin' || name === 'models/image_encoder/config.json' || name === 'models/image_encoder/model.safetensors' },
      { repo: 'guoyww/animatediff-motion-adapter-v1-5-3', prefix: 'animatediff-motion-adapter-v1-5-3' }
    );
    let totalBytes = 0;
    let weightsBytes = 0;
    let files = 0;
    let weightsFiles = 0;
    for (const item of repositories) {
      const repoInfo = await estimateRepoSize({
        repository: item.repo,
        revision: 'main',
        modelId,
        variant: `${variant}:${item.prefix}`,
        filterFn: name => {
          const extension = String(name).toLowerCase().split('.').pop();
          const checkpoint = ['safetensors', 'bin', 'pt', 'pth', 'ckpt'].includes(extension);
          return (!item.filter || item.filter(name))
            && (modelId !== 'ltx096' || !checkpoint || name.includes('0.9.6'))
            && (modelId !== 'ltx098' || !checkpoint || name.includes('0.9.8'))
            && (modelId !== 'ltx23' || item.prefix !== '' || !checkpoint || ['ltx-2.3-22b-distilled-1.1.safetensors','ltx-2.3-spatial-upscaler-x2-1.1.safetensors'].includes(name))
            && (modelId !== 'minimax-h3' || (!name.startsWith('FL2VA/') && !name.startsWith('Ref2VA/') && (variant === 'ref2va' ? !name.startsWith('transformer/') : !name.startsWith('transformer_ref/'))));
        },
      });
      totalBytes += repoInfo.totalBytes;
      weightsBytes += repoInfo.weightsBytes;
      files += repoInfo.files;
      weightsFiles += repoInfo.weightsFiles;
    }
    const localState = await inspectPartialState(path.join(modelsDir, modelId));
    const localBytes = Math.min(totalBytes || localState.downloadedBytes, localState.downloadedBytes);
    const remainingBytes = totalBytes > 0 ? Math.max(0, totalBytes - localBytes) : 0;
    return {
      modelId,
      repository: selectedSource.repo,
      variant,
      totalBytes,
      weightsBytes,
      otherBytes: Math.max(0, totalBytes - weightsBytes),
      files,
      weightsFiles,
      available: totalBytes > 0,
      partialBytes: localState.partialBytes,
      partialFiles: localState.partialFiles,
      installedBytes: localState.installedBytes,
      downloadedBytes: localBytes,
      remainingBytes,
      resumable: localState.resumable,
      localPercent: totalBytes > 0 ? computePercent(localBytes, totalBytes, 0, 0, 99.9) : 0,
    };
  };
  const estimateSizes = async () => {
    const ids = Object.keys(SOURCES);
    const results = {};
    let cursor = 0;
    const workers = Array.from({ length: Math.min(3, ids.length) }, async () => {
      while (cursor < ids.length) {
        const modelId = ids[cursor++];
        try { results[modelId] = await estimateSize({ modelId }); }
        catch (error) {
          const localState = await inspectPartialState(path.join(modelsDir, modelId)).catch(() => null);
          results[modelId] = { modelId, available: false, error: error.message || 'Consulta indisponível.', ...(localState?.resumable ? localState : {}) };
        }
      }
    });
    await Promise.all(workers);
    return results;
  };
  const list = async () => {
    await fs.mkdir(modelsDir, { recursive: true, mode: 0o700 });
    const entries = await fs.readdir(modelsDir, { withFileTypes: true });
    const models = [];
    for (const entry of entries.filter(item => item.isDirectory() && !item.name.startsWith('.'))) {
      const modelDir = path.resolve(modelsDir, entry.name);
      try {
        const manifest = JSON.parse(await fs.readFile(path.join(modelDir, 'multiai-model.json'), 'utf8'));
        const weightsBytes = manifest.weightsBytes !== undefined
          ? Number(manifest.weightsBytes || 0)
          : Array.isArray(manifest.files)
            ? manifest.files.reduce((sum, f) => sum + (f.isWeight || isWeightFile(f.path) ? Number(f.size || 0) : 0), 0)
            : 0;
        models.push({ id: entry.name, path: entry.name, name: manifest.modelVersion || entry.name, repository: manifest.repository || '', revision: manifest.revision || '', variant: manifest.variant || 'default', files: Array.isArray(manifest.files) ? manifest.files.length : 0, totalBytes: Number(manifest.totalBytes || 0), weightsBytes, verified: manifest.schemaVersion === 1 });
      } catch {
        const localState = await inspectPartialState(modelDir).catch(() => ({ installedBytes: 0, partialBytes: 0, resumable: false }));
        models.push({ id: entry.name, path: entry.name, name: entry.name, verified: false, files: 0, totalBytes: localState.installedBytes || 0, weightsBytes: 0, partialBytes: localState.partialBytes || 0, resumable: Boolean(localState.resumable) });
      }
    }
    return models.sort((a,b)=>a.name.localeCompare(b.name));
  };
  const trashDir = () => path.join(modelsDir, '.trash');
  const resolveModelDir = modelId => {
    const id = String(modelId || '').trim();
    if (!SAFE_ID.test(id)) throw Object.assign(new Error('ID de modelo inválido.'), { status: 400 });
    const dir = path.resolve(modelsDir, id);
    if (!dir.startsWith(modelsDir + path.sep)) throw Object.assign(new Error('Caminho de modelo inválido.'), { status: 400 });
    return { id, dir };
  };
  const verify = async ({ modelId }) => {
    const { id, dir } = resolveModelDir(modelId);
    let manifest;
    try { manifest = JSON.parse(await fs.readFile(path.join(dir, 'multiai-model.json'), 'utf8')); }
    catch { return { modelId: id, valid: false, integrity: 'untracked', reason: 'Manifesto multiai-model.json ausente ou ilegível.', filesChecked: 0, errors: [], partialFiles: [] }; }
    const partialFiles = [];
    const walkPartials = async (base, depth = 0) => {
      if (depth > 8) return;
      let entries = [];
      try { entries = await fs.readdir(base, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        const full = path.join(base, entry.name);
        if (entry.isDirectory()) await walkPartials(full, depth + 1);
        else if (entry.isFile() && (entry.name.endsWith('.partial') || entry.name.endsWith('.partial.meta.json'))) {
          partialFiles.push(path.relative(dir, full).split(path.sep).join('/'));
        }
      }
    };
    await walkPartials(dir);
    const records = Array.isArray(manifest.files) ? manifest.files : [];
    const errors = [];
    let allHashed = records.length > 0;
    for (const record of records) {
      const target = path.resolve(dir, ...String(record.path || '').split('/'));
      if (!target.startsWith(dir + path.sep)) {
        errors.push({ path: record.path, reason: 'unsafe-path' });
        continue;
      }
      try {
        const stat = await fs.lstat(target);
        if (!stat.isFile() || stat.isSymbolicLink()) {
          errors.push({ path: record.path, reason: 'not-regular-file' });
          continue;
        }
        if (record.size && stat.size !== Number(record.size)) {
          errors.push({ path: record.path, reason: 'size-mismatch', expectedSize: Number(record.size), actualSize: stat.size });
          continue;
        }
        const expected = record.sourceSha256 || record.sha256 || null;
        if (!expected) { allHashed = false; continue; }
        const actual = await hashFile(target);
        if (actual !== String(expected).toLowerCase()) {
          errors.push({ path: record.path, reason: 'sha256-mismatch', expectedSha256: expected, actualSha256: actual });
        }
      } catch {
        errors.push({ path: record.path, reason: 'missing' });
      }
    }
    const integrity = partialFiles.length > 0
      ? 'incomplete'
      : errors.length > 0
        ? (errors.some(e => e.reason === 'sha256-mismatch' || e.reason === 'size-mismatch') ? 'tampered' : 'incomplete')
        : allHashed ? 'verified' : 'declared';
    return { modelId: id, revision: manifest.revision || null, valid: integrity === 'verified', integrity, filesChecked: records.length, errors, partialFiles };
  };
  const cleanupPartials = async ({ modelId }) => {
    const { id, dir } = resolveModelDir(modelId);
    const removed = [];
    const walk = async (base, depth = 0) => {
      if (depth > 8) return;
      let entries = [];
      try { entries = await fs.readdir(base, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        const full = path.join(base, entry.name);
        if (entry.isDirectory()) await walk(full, depth + 1);
        else if (entry.isFile() && (entry.name.endsWith('.partial') || entry.name.endsWith('.partial.meta.json'))) {
          await fs.unlink(full).catch(() => {});
          removed.push(path.relative(dir, full).split(path.sep).join('/'));
        }
      }
    };
    await walk(dir);
    return { modelId: id, removedCount: removed.length, removed };
  };
  const remove = async ({ modelId, permanent = false } = {}) => {
    const { id, dir } = resolveModelDir(modelId);
    try { await fs.access(dir); } catch { throw Object.assign(new Error('Modelo não encontrado localmente: ' + id), { status: 404 }); }
    if (permanent) {
      await fs.rm(dir, { recursive: true, force: true });
      return { modelId: id, removed: true, permanent: true, restorable: false };
    }
    await fs.mkdir(trashDir(), { recursive: true, mode: 0o700 });
    const backupName = `${id}.${Date.now()}`;
    const backupPath = path.join(trashDir(), backupName);
    await fs.rename(dir, backupPath);
    return { modelId: id, removed: true, permanent: false, restorable: true, backupId: backupName };
  };
  const restore = async ({ modelId, backupId } = {}) => {
    const { id, dir } = resolveModelDir(modelId);
    try { await fs.access(dir); throw Object.assign(new Error('Já existe uma instalação ativa para ' + id + '. Remova-a antes de restaurar.'), { status: 409 }); }
    catch (error) { if (error.status === 409) throw error; }
    let entries = [];
    try { entries = await fs.readdir(trashDir()); } catch { throw Object.assign(new Error('Nenhum backup disponível para restauração.'), { status: 404 }); }
    const candidates = entries.filter(name => name.startsWith(id + '.')).sort().reverse();
    const chosen = backupId ? candidates.find(name => name === backupId) : candidates[0];
    if (!chosen) throw Object.assign(new Error('Backup não encontrado para o modelo: ' + id), { status: 404 });
    const source = path.resolve(trashDir(), chosen);
    if (!source.startsWith(trashDir() + path.sep)) throw Object.assign(new Error('Identificador de backup inválido.'), { status: 400 });
    await fs.rename(source, dir);
    return { modelId: id, restored: true, backupId: chosen };
  };
  return { download, list, downloadFile, verify, cleanupPartials, remove, restore, estimateSize, estimateRepoSize, estimateSizes, inspectPartialState, listPartials };
}

import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createResourceManager } from '../server/resource-manager.mjs';
import { collectHostMemoryTelemetry } from '../server/memory-telemetry.mjs';
import { getActivePythonWorkers } from '../server/python-worker-client.mjs';

const execFileAsync = promisify(execFile);

/**
 * Independent ffprobe verification for local files or authenticated `/api/storage/objects/...` URLs.
 * Never returns a stub `{ valid: true }` — executes ffprobe and checks video stream & duration.
 */
export async function verifyMediaWithFfprobe(targetPathOrUrl, { baseUrl = '', cookieHeader = '', execImpl = execFileAsync } = {}) {
  if (!targetPathOrUrl) {
    throw new Error('Caminho ou URL do vídeo gerado não fornecido para verificação ffprobe.');
  }
  let localFile = String(targetPathOrUrl);
  let tempFile = null;
  let downloadedBytes = null;

  try {
    if (/^https?:\/\//i.test(localFile) || localFile.startsWith('/api/')) {
      const targetUrl = localFile.startsWith('/api/')
        ? `${String(baseUrl || 'http://127.0.0.1:3000').replace(/\/$/, '')}${localFile}`
        : localFile;
      const headers = cookieHeader ? { cookie: cookieHeader } : {};
      const res = await fetch(targetUrl, { headers, signal: AbortSignal.timeout(30000) });
      if (!res.ok) {
        throw new Error(`Falha ao recuperar vídeo persistido em ${targetUrl} (HTTP ${res.status}).`);
      }
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length < 512) {
        throw new Error(`Arquivo de vídeo recuperado é pequeno demais (${bytes.length} bytes).`);
      }
      downloadedBytes = bytes.length;
      tempFile = path.join(os.tmpdir(), `multiai-ffprobe-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp4`);
      await fs.writeFile(tempFile, bytes);
      localFile = tempFile;
    } else {
      const stat = await fs.stat(localFile);
      if (!stat.isFile() || stat.size < 512) {
        throw new Error(`Arquivo de vídeo local inválido ou vazio (${stat.size} bytes): ${localFile}`);
      }
      downloadedBytes = stat.size;
    }

    const { stdout } = await execImpl(
      process.env.FFPROBE_BIN || 'ffprobe',
      ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', localFile],
      { timeout: 15000, windowsHide: true }
    );
    const parsed = JSON.parse(String(stdout || '{}'));
    const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
    const video = streams.find(stream => stream.codec_type === 'video') || null;
    const durationSeconds = Number(parsed?.format?.duration ?? video?.duration ?? 0);
    const valid = Boolean(video && Number(video.width) > 0 && Number(video.height) > 0 && Number.isFinite(durationSeconds) && durationSeconds > 0);
    return {
      valid,
      source: 'ffprobe',
      sizeBytes: downloadedBytes,
      durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : null,
      video: video ? { codec_name: video.codec_name, width: video.width, height: video.height, avg_frame_rate: video.avg_frame_rate } : null,
    };
  } finally {
    if (tempFile) await fs.unlink(tempFile).catch(() => {});
  }
}

/**
 * Integrated end-to-end local production homologation runner:
 * 1) Select model from unified inventory
 * 2) Validate compatibility & real checksum integrity
 * 3) Reserve shared memory budget
 * 4) Execute generation
 * 5) Validate generated media file independently (ffprobe + storage retrieval)
 * 6) Persist/verify asset record in project storage
 * 7) Unload & fail if leaked reservations > 0 OR active orphan workers > 0
 */
export async function runIntegratedProductionFlow({
  modelId,
  runtime = 'diffusers',
  resourceManager,
  getInventory,
  verifyChecksums,
  generateVideo,
  validateMediaFile,
  registerResult,
  unloadRuntime,
  getActiveWorkers = () => [],
} = {}) {
  if (!modelId || !resourceManager) throw new Error('modelId e resourceManager são obrigatórios.');
  const stages = [];
  const startedAt = Date.now();
  let generationOutput = null;
  let reservationId = null;

  const recordStage = async (name, fn) => {
    const t0 = Date.now();
    try {
      const details = await fn();
      stages.push({ stage: name, status: 'passed', durationMs: Date.now() - t0, ...(details || {}) });
      return details;
    } catch (error) {
      stages.push({ stage: name, status: 'failed', durationMs: Date.now() - t0, error: error.message });
      throw error;
    }
  };

  try {
    await recordStage('inventory-and-compatibility', async () => {
      const inventory = await getInventory();
      const entry = inventory?.items?.find(item => item.id === modelId);
      if (!entry) throw new Error(`Modelo ${modelId} não encontrado no inventário unificado.`);
      if (entry.installState !== 'installed') throw new Error(`Modelo ${modelId} não está instalado (estado: ${entry.installState}).`);
      if (entry.compatibility?.hostCompatible === false) {
        throw new Error(`Modelo ${modelId} incompatível com o host: ${(entry.compatibility.issues || []).join(' ')}`);
      }
      return { runtime: entry.runtime, integrity: entry.integrity, tasks: entry.compatibility?.tasks || [] };
    });

    await recordStage('checksum-verification', async () => {
      const check = await verifyChecksums(modelId);
      if (!check?.valid || check.integrity !== 'verified') {
        throw new Error(`Integridade SHA-256 inválida para ${modelId}: ${check?.integrity || 'desconhecida'}.`);
      }
      return { integrity: check.integrity, filesChecked: check.filesChecked ?? null };
    });

    await recordStage('resource-reservation', async () => {
      reservationId = `integrated:${runtime}:${modelId}:${Date.now()}`;
      const reserved = await resourceManager.reserve({
        id: reservationId,
        runtime,
        modelId,
        device: 'auto',
        estimatedBytes: null,
        estimationStatus: 'unavailable',
        metadata: { flow: 'integrated-production' },
      });
      return { reservationId: reserved.id, estimationStatus: reserved.estimationStatus };
    });

    await recordStage('video-generation', async () => {
      generationOutput = await generateVideo({ modelId, runtime });
      if (!generationOutput?.outputPath) throw new Error('Geração não retornou outputPath/resultStorageUri.');
      return { outputPath: generationOutput.outputPath, assetId: generationOutput.assetId || null };
    });

    let verification = null;
    await recordStage('media-validation', async () => {
      verification = await validateMediaFile(generationOutput.outputPath, generationOutput);
      if (!verification?.valid) throw new Error('Arquivo de vídeo gerado falhou na validação ffprobe.');
      return { durationSeconds: verification.durationSeconds ?? null, codec: verification.video?.codec_name ?? null, sizeBytes: verification.sizeBytes ?? null };
    });

    await recordStage('result-registration', async () => {
      const registered = await registerResult({ modelId, runtime, outputPath: generationOutput.outputPath, assetId: generationOutput.assetId || null, verification, raw: generationOutput.raw });
      if (!registered?.id) throw new Error('Registro do resultado não retornou ID persistido no projeto.');
      return { resultId: registered.id, persistedInProject: Boolean(registered.persistedInProject ?? true) };
    });
  } catch {
    // Failure is already recorded in stages; always run cleanup & leak check below.
  } finally {
    if (reservationId) resourceManager.release(reservationId);
    if (unloadRuntime) {
      await unloadRuntime({ modelId, runtime }).catch(() => {});
    }
  }

  let cleanupOk = true;
  let leakedReservations = 0;
  let activeWorkers = [];
  await recordStage('teardown-and-leak-check', async () => {
    const snap = await resourceManager.snapshot();
    leakedReservations = snap.reservations.length;
    activeWorkers = getActiveWorkers();
    if (leakedReservations > 0) {
      cleanupOk = false;
      throw new Error(`Vazamento detectado: ${leakedReservations} reserva(s) ativa(s) após encerramento.`);
    }
    if (activeWorkers.length > 0) {
      cleanupOk = false;
      throw new Error(`Processos órfãos detectados após encerramento: ${activeWorkers.length} worker(s) Python ainda ativo(s).`);
    }
    return {
      leakedReservations,
      activeWorkerCount: activeWorkers.length,
      hostRamMeasured: Boolean(snap.hardware?.ram?.measured),
    };
  }).catch(() => { cleanupOk = false; });

  const failed = stages.filter(stage => stage.status === 'failed').length;
  return {
    suite: 'integrated-production-flow',
    modelId,
    runtime,
    executedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    ok: failed === 0 && cleanupOk,
    passedStages: stages.filter(stage => stage.status === 'passed').length,
    failedStages: failed,
    leakedReservations,
    activeWorkers,
    stages,
  };
}

async function resolveSessionCookie(baseUrl) {
  if (process.env.MULTIAI_SESSION_COOKIE) return String(process.env.MULTIAI_SESSION_COOKIE);
  const password = process.env.MULTIAI_ADMIN_PASSWORD || '';
  if (!password) return '';
  const login = await fetch(`${baseUrl}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (!login.ok) throw new Error(`Falha no login automático da homologação integrada (HTTP ${login.status}).`);
  const rawSetCookie = login.headers.get('set-cookie') || '';
  return rawSetCookie.split(';')[0] || '';
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const modelId = String(process.env.MULTIAI_INTEGRATED_MODEL_ID || '').trim();
  const baseUrl = String(process.env.MULTIAI_SERVER_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
  const projectId = String(process.env.MULTIAI_INTEGRATED_PROJECT_ID || `homolog-${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '-');
  if (!modelId) {
    process.stderr.write('Configure MULTIAI_INTEGRATED_MODEL_ID (e opcionalmente MULTIAI_SERVER_URL, MULTIAI_INTEGRATED_PROJECT_ID, MULTIAI_SESSION_COOKIE) para executar a homologação integrada de produção.\n');
    process.exit(2);
  }
  const cookieHeader = await resolveSessionCookie(baseUrl).catch(err => {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  });
  const authHeaders = (extra = {}) => ({ ...(cookieHeader ? { cookie: cookieHeader } : {}), ...extra });
  const resourceManager = createResourceManager({ telemetry: () => collectHostMemoryTelemetry() });
  const report = await runIntegratedProductionFlow({
    modelId,
    runtime: process.env.MULTIAI_INTEGRATED_RUNTIME || 'diffusers',
    resourceManager,
    getInventory: async () => {
      const res = await fetch(`${baseUrl}/api/local-ai/inventory`, { headers: authHeaders() });
      if (!res.ok) throw new Error(`Falha ao consultar inventário (HTTP ${res.status}).`);
      return res.json();
    },
    verifyChecksums: async id => {
      const res = await fetch(`${baseUrl}/api/local/models/${encodeURIComponent(id)}/verify`, { method: 'POST', headers: authHeaders() });
      if (!res.ok) throw new Error(`Falha ao verificar SHA-256 (HTTP ${res.status}).`);
      return res.json();
    },
    generateVideo: async ({ modelId: id, runtime }) => {
      const res = await fetch(`${baseUrl}/api/local-ai/test-generation`, {
        method: 'POST',
        headers: authHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ modelId: id, runtime, projectId }),
      });
      if (!res.ok) throw new Error(`Falha na geração real (HTTP ${res.status}).`);
      const data = await res.json();
      const outputPath = data?.result?.resultUrl || data?.result?.resultStorageUri || data?.result?.outputPath || null;
      return { outputPath, assetId: data?.result?.assetId || null, raw: data };
    },
    validateMediaFile: target => verifyMediaWithFfprobe(target, { baseUrl, cookieHeader }),
    registerResult: async ({ assetId, outputPath }) => {
      const snapRes = await fetch(`${baseUrl}/api/project-data/snapshot?projectId=${encodeURIComponent(projectId)}`, { headers: authHeaders() });
      if (!snapRes.ok) throw new Error(`Falha ao consultar snapshot do projeto ${projectId} (HTTP ${snapRes.status}).`);
      const snap = await snapRes.json();
      const assets = Array.isArray(snap?.collections?.assets) ? snap.collections.assets : [];
      const found = assets.find(item => (assetId && item.id === assetId) || (outputPath && item.sourceUrl === outputPath));
      if (!found) {
        throw new Error(`Asset gerado não encontrado em /api/project-data/snapshot para o projeto ${projectId}.`);
      }
      return { id: found.id, persistedInProject: true, sourceUrl: found.sourceUrl };
    },
    unloadRuntime: async () => {
      await fetch(`${baseUrl}/api/local-ai/gguf/unload`, { method: 'POST', headers: authHeaders() }).catch(() => {});
      await fetch(`${baseUrl}/api/local-ai/transformers/unload`, { method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: '{}' }).catch(() => {});
    },
    getActiveWorkers: () => getActivePythonWorkers(),
  });
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (!report.ok) process.exitCode = 1;
}

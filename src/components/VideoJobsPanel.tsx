import { useEffect, useState } from 'react';
import { invokeDesktop, isDesktopNative } from '../lib/platformBridge';
import { db } from '../lib/db';
import { hydrateProjectSnapshot, syncProjectSnapshot } from '../lib/project-sync';
import type { Character, GeneratedVideo, LightingStyle, Scene, VideoDuration, VideoQuality, VideoResolution, VideoStyle, VideoVariants } from '../lib/types';
import { isProviderEnabled, subscribeProviderPreferences } from '../lib/provider-preferences';

type OnlineProviderId = 'kling' | 'veo' | 'runway' | 'openai' | 'byteplus' | 'minimax' | 'replicate' | 'fal';
type SelectedProviderId = 'automatic' | 'local' | OnlineProviderId;
const ONLINE_VIDEO_PROVIDERS: OnlineProviderId[] = ['kling', 'veo', 'runway', 'openai', 'byteplus', 'minimax', 'replicate', 'fal'];

const providerDisplayName = (id?: string) => ({
  automatic: 'Orquestrador multi-IA',
  kling: 'Kling',
  veo: 'Google Veo',
  runway: 'Runway',
  openai: 'OpenAI Sora',
  byteplus: 'Seedance (BytePlus)',
  minimax: 'Hailuo (MiniMax)',
  replicate: 'Replicate',
  fal: 'fal.ai',
  local: 'IA offline',
}[String(id || '')] || String(id || 'Provedor'));

const defaultModelForProvider = (provider: SelectedProviderId, transition = false, currentMode = 'text-to-video') => {
  if (provider === 'veo') return 'veo-3.1-generate-001';
  if (provider === 'runway') return currentMode === 'image-to-video' ? 'Gen-4 Turbo' : 'Gen-4.5';
  if (provider === 'openai') return 'sora-2';
  if (provider === 'byteplus') return 'seedance-1-5-pro';
  if (provider === 'minimax') return 'MiniMax-Hailuo-2.3';
  if (provider === 'kling') return currentMode === 'video-to-video' ? 'kling-o1' : transition ? 'kling-4.0' : 'kling-4.0';
  return '';
};

type Job = {
  id: string;
  projectId: string;
  videoId: string;
  providerId: OnlineProviderId;
  status: string;
  prompt: string;
  model?: string;
  mode?: string;
  durationSeconds?: number;
  resolution?: string;
  aspectRatio?: string;
  extensionJob?: boolean;
  continuationJob?: boolean;
  parentJobId?: string;
  extensionSeconds?: number;
  continuationSeconds?: number;
  sourceDurationSeconds?: number;
  resultUrl?: string | null;
  resultStorageUri?: string | null;
  error?: string;
  cancellationNote?: string;
  pollError?: string;
  cancelSupported?: boolean;
  createdAt?: string;
  updatedAt?: string;
};

type OrchestrationJob = {
  id: string;
  projectId: string;
  status: string;
  videoId: string;
  videoJobId?: string;
  sceneId?: string;
  variant: number;
  variantsCount: number;
  providerId?: string;
  model?: string;
  fallbackFrom?: string;
  fallbackHistory?: Array<{ from: string; to: string; stage: string; reason: string }>;
  error?: string;
  providerProgress?: number;
  reservedCost?: number | null;
  finalCost?: number | null;
  resultUrl?: string | null;
  remoteResultUrl?: string | null;
  resultAssetId?: string | null;
  resultStorageUri?: string | null;
  localRuntime?: string;
  durationSeconds?: number;
  resolution?: string;
  prompt?: string;
};

const labels: Record<string, string> = {
  submitting: 'Enviando',
  queued: 'Na fila',
  running: 'Gerando',
  succeeded: 'Concluído',
  failed: 'Falhou',
  cancelled: 'Cancelado',
  cancel_requested: 'Cancelamento solicitado',
  cancelled_local: 'Acompanhamento encerrado',
  submission_unknown: 'Verificação necessária',
};
const orchestrationLabels: Record<string, string> = {
  queued: 'Na fila',
  submitting: 'Submetendo ao provedor',
  submitted: 'Aceito pelo provedor',
  running: 'Gerando',
  cancel_requested: 'Cancelamento solicitado',
  succeeded: 'Concluído',
  failed: 'Falhou',
  cancelled: 'Cancelado',
  interrupted: 'Interrompido',
};
const readOfflineRuntime = (id: string): 'diffusers' | 'native' => {
  try {
    const saved = JSON.parse(localStorage.getItem('multiai-native-offline-runtime-v2') || '{}');
    if (saved[id] === 'native' || saved[id] === 'diffusers') return saved[id];
  } catch {}
  return ['cog2', 'cog5', 'cog15', 'svd'].includes(id) ? 'diffusers' : 'native';
};

export default function VideoJobsPanel({
  projectId,
  videos,
  projectReferenceImage,
  characters = [],
  scenes = [],
  externalMediaAction,
  onNotice,
  onRefresh,
}: {
  projectId: string;
  videos: GeneratedVideo[];
  projectReferenceImage?: string;
  characters?: Character[];
  scenes?: Scene[];
  externalMediaAction?: { nonce: number; kind: 'image' | 'video'; url: string; label: string } | null;
  onNotice: (message: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [modelCapabilities, setModelCapabilities] = useState<any[]>([]);
  const [costEstimate, setCostEstimate] = useState<any>(null);
  const [providerAccountStatus, setProviderAccountStatus] = useState<any[]>([]);
  const [providerAccountBusy, setProviderAccountBusy] = useState(false);
  const [providerAccountError, setProviderAccountError] = useState('');
  const [extensionPrompts, setExtensionPrompts] = useState<Record<string, string>>({});
  const [continuationDurations, setContinuationDurations] = useState<Record<string, string>>({});
  const [extensionBusy, setExtensionBusy] = useState<string | null>(null);
  const [preferenceVersion, setPreferenceVersion] = useState(0);
  const [orchestrationJobs, setOrchestrationJobs] = useState<OrchestrationJob[]>([]);
  const [projectBudget, setProjectBudget] = useState<{ budgetLimit: number | null; projectSpend: number; remaining: number | null; maxProjectConcurrent?: number; activeCount?: number } | null>(null);
  const [videoId, setVideoId] = useState(videos[0]?.id || '');
  const [providerId, setProviderId] = useState<SelectedProviderId>(isDesktopNative() ? 'kling' : 'automatic');
  const [fallbackProviderId, setFallbackProviderId] = useState<string>('');
  const [offlineModelId, setOfflineModelId] = useState('wan21');
  const [localRuntime, setLocalRuntime] = useState<'diffusers' | 'native'>(() => readOfflineRuntime('wan21'));
  const [diffusersOffload, setDiffusersOffload] = useState<'none' | 'model' | 'sequential'>('model');
  const [diffusersDtype, setDiffusersDtype] = useState<'float16' | 'bfloat16' | 'float32'>('float16');
  const [diffusersQuant, setDiffusersQuant] = useState<'none' | 'int8' | 'int4'>('none');
  const [diffusersLoras, setDiffusersLoras] = useState<Array<{ name: string; weight: number }>>([]);
  const [diffusersAvailableLoras, setDiffusersAvailableLoras] = useState<Array<{ name: string; sizeBytes: number; sha256: string }>>([]);
  const [diffusersDevice, setDiffusersDevice] = useState<'auto' | 'cpu' | 'cuda' | 'mps'>('auto');
  const [diffusersDiagnostics, setDiffusersDiagnostics] = useState<any>(null);
  const [diffusersBusy, setDiffusersBusy] = useState(false);

  useEffect(() => subscribeProviderPreferences(() => {
    setPreferenceVersion(v => v + 1);
    setLocalRuntime(readOfflineRuntime(offlineModelId));
  }), [offlineModelId]);

  useEffect(() => {
    let alive = true;
    void fetch('/api/video-orchestrator/capabilities', { credentials: 'same-origin' })
      .then(r => r.json())
      .then(data => { if (alive) setModelCapabilities(Array.isArray(data.models) ? data.models : []); })
      .catch(() => { if (alive) setModelCapabilities([]); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (localRuntime !== 'diffusers' || providerId !== 'local') return;
    let cancelled = false;
    const load = async () => {
      try {
        const [configResponse, lorasResponse] = await Promise.all([
          fetch('/api/local-ai/diffusers/config?projectId=' + encodeURIComponent(projectId) + '&modelId=' + encodeURIComponent(offlineModelId), { credentials: 'same-origin' }),
          fetch('/api/local-ai/loras?modelId=' + encodeURIComponent(offlineModelId), { credentials: 'same-origin' }),
        ]);
        const [saved, listed] = await Promise.all([configResponse.json(), lorasResponse.json()]);
        if (cancelled) return;
        if (configResponse.ok && saved.config) {
          const config = saved.config;
          if (['none', 'model', 'sequential'].includes(config.offload)) setDiffusersOffload(config.offload);
          if (['float16', 'bfloat16', 'float32'].includes(config.dtype)) setDiffusersDtype(config.dtype);
          if (['none', 'int4', 'int8'].includes(config.quantization)) setDiffusersQuant(config.quantization);
          if (['auto', 'cpu', 'cuda', 'mps'].includes(config.device)) setDiffusersDevice(config.device);
          if (Array.isArray(config.loras)) setDiffusersLoras(config.loras.slice(0, 8));
        }
        if (lorasResponse.ok) setDiffusersAvailableLoras(listed.files || []);
      } catch (error) {
        if (!cancelled) onNotice(error instanceof Error ? error.message : 'Não foi possível carregar configuração Diffusers do projeto.');
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [projectId, offlineModelId, localRuntime, providerId]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<Record<string, 'diffusers' | 'native'>>).detail;
      setLocalRuntime(detail?.[offlineModelId] || readOfflineRuntime(offlineModelId));
    };
    window.addEventListener('multiai-offline-runtime-changed', handler);
    return () => window.removeEventListener('multiai-offline-runtime-changed', handler);
  }, [offlineModelId]);

  const [variantsCount, setVariantsCount] = useState('1');
  const [budgetLimit, setBudgetLimit] = useState('');
  const [maxProjectConcurrent, setMaxProjectConcurrent] = useState('');
  const [mode, setMode] = useState<'text-to-video' | 'image-to-video' | 'video-to-video'>('text-to-video');
  const [transitionMode, setTransitionMode] = useState(false);
  const [useLastFrame, setUseLastFrame] = useState(false);
  const [startFrame, setStartFrame] = useState('');
  const [endFrame, setEndFrame] = useState('');
  const [referenceVideoUrl, setReferenceVideoUrl] = useState('');
  const [prompt, setPrompt] = useState('');
  const [draftTitle, setDraftTitle] = useState('');
  const [selectedSceneId, setSelectedSceneId] = useState('');
  const [selectedCharacterIds, setSelectedCharacterIds] = useState<string[]>([]);
  const [lightingStyle, setLightingStyle] = useState<LightingStyle>('');
  const [structuredPrompt, setStructuredPrompt] = useState('');
  const [quality, setQuality] = useState<VideoQuality>('high');
  const [visualStyle, setVisualStyle] = useState('');
  const [cameraMovement, setCameraMovement] = useState('');
  const [image, setImage] = useState('');
  const [referenceImages, setReferenceImages] = useState<Array<{ dataUrl: string; role: string; id: string; label?: string }>>([]);
  const [model, setModel] = useState('kling-4.0');
  const [modelInputText, setModelInputText] = useState('');
  const [duration, setDuration] = useState('5');
  const [resolution, setResolution] = useState('720p');
  const [aspectRatio, setAspectRatio] = useState('16:9');
  const [audio, setAudio] = useState<'with-audio' | 'no-audio'>('no-audio');
  const [outputGcsUri, setOutputGcsUri] = useState('');
  const [busy, setBusy] = useState(false);

  const selectedScene = scenes.find(s => s.id === selectedSceneId);
  const previousSceneWithLastFrame = (() => {
    if (!selectedScene) return scenes.find(s => Boolean(s.lastFrameImage));
    if (selectedScene.continuitySourceSceneId) {
      return scenes.find(s => s.id === selectedScene.continuitySourceSceneId && Boolean(s.lastFrameImage)) || scenes.find(s => Boolean(s.lastFrameImage));
    }
    const idx = scenes.findIndex(s => s.id === selectedScene.id);
    if (idx > 0) {
      for (let i = idx - 1; i >= 0; i--) {
        if (scenes[i].lastFrameImage) return scenes[i];
      }
    }
    return undefined;
  })();

  useEffect(() => {
    if (selectedScene?.continuitySourceSceneId) {
      setUseLastFrame(true);
    }
  }, [selectedScene?.id, selectedScene?.continuitySourceSceneId]);

  const selectedCapability = modelCapabilities.find(item => item.providerId === providerId && item.model === model);

  useEffect(() => {
    if (providerId === 'automatic') {
      const maximum = resolution === '480p' || resolution === '1080p' ? 45 : 30;
      if (Number(duration) > maximum) setDuration(String(maximum));
    }
  }, [providerId, resolution]);

  useEffect(() => {
    if (providerId === 'local') {
      setCostEstimate(null);
      return;
    }
    const payload = {
      providerId,
      model,
      durationSeconds: Number(duration),
      resolution,
      mode: transitionMode ? 'start-end-transition' : mode,
      transitionMode,
      audioMode: audio,
      variantsCount: Number(variantsCount),
      allowedProviders: ONLINE_VIDEO_PROVIDERS.filter(id => isProviderEnabled(id)),
    };
    let alive = true;
    const timer = window.setTimeout(() => {
      void fetch('/api/video-orchestrator/estimate', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
        .then(r => r.json())
        .then(data => { if (alive) setCostEstimate(providerId === 'automatic' ? data : data.estimate || null); })
        .catch(() => { if (alive) setCostEstimate(null); });
    }, 250);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [providerId, model, duration, resolution, mode, transitionMode, audio, variantsCount, preferenceVersion]);

  useEffect(() => {
    if (!selectedCapability) return;
    if (selectedCapability.audio?.supported === false) setAudio('no-audio');
    else if (selectedCapability.audio?.supported === true && selectedCapability.audio.optional === false) setAudio('with-audio');
    const resolutions = selectedCapability.resolutions || [];
    if (resolutions.length && !resolutions.includes(resolution)) setResolution(resolutions[0]);
    const supportedDurations = mode === 'image-to-video' && selectedCapability.imageToVideoDurations
      ? selectedCapability.imageToVideoDurations
      : selectedCapability.durations;
    if (Array.isArray(supportedDurations) && supportedDurations.length && !supportedDurations.includes(Number(duration))) {
      setDuration(String(supportedDurations[0]));
    } else if (!Array.isArray(supportedDurations) && selectedCapability.maxDuration && Number(duration) > selectedCapability.maxDuration) {
      setDuration(String(selectedCapability.maxDuration));
    }
  }, [selectedCapability?.providerId, selectedCapability?.model, mode]);

  useEffect(() => { if (providerId === 'local' && localRuntime !== 'native' && resolution === '240p') setResolution('480p'); }, [providerId, localRuntime, resolution]);

  const extendVeoJob = async (job: Job) => {
    const extensionPrompt = (extensionPrompts[job.id] || '').trim();
    if (!extensionPrompt) { onNotice('Descreva como a cena deve continuar.'); return; }
    setExtensionBusy(job.id);
    try {
      const response = await fetch('/api/video-jobs/' + ((job as any).videoJobId || job.id) + '/extend', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: extensionPrompt }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Falha ao solicitar extensão Veo.');
      setExtensionPrompts(current => ({ ...current, [job.id]: '' }));
      onNotice('Extensão Veo enviada. O trecho adicional será salvo como um novo recurso, sem substituir o vídeo original.');
      await refresh();
    } catch (error) {
      onNotice(error instanceof Error ? error.message : 'Falha ao estender vídeo.');
    } finally {
      setExtensionBusy(null);
    }
  };

  const continueKlingJob = async (job: Job) => {
    const continuationPrompt = (extensionPrompts[job.id] || '').trim();
    if (!continuationPrompt) { onNotice('Descreva como a ação deve continuar no próximo trecho.'); return; }
    setExtensionBusy(job.id);
    try {
      const response = await fetch('/api/video-jobs/' + ((job as any).videoJobId || job.id) + '/continue', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: continuationPrompt,
          durationSeconds: Number(continuationDurations[job.id] || 5),
          resolution: job.resolution || '720p',
          keepOriginalAudio: true,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Falha ao solicitar continuação Kling.');
      setExtensionPrompts(current => ({ ...current, [job.id]: '' }));
      onNotice('Novo trecho Kling O1 enviado. Ele será salvo separadamente; use a timeline para unir os segmentos.');
      await refresh();
    } catch (error) {
      onNotice(error instanceof Error ? error.message : 'Falha ao continuar vídeo Kling.');
    } finally {
      setExtensionBusy(null);
    }
  };

  const refreshProviderAccountStatus = async () => {
    setProviderAccountBusy(true);
    setProviderAccountError('');
    try {
      const response = await fetch('/api/provider-accounts/status', { credentials: 'same-origin' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Falha ao consultar saldos.');
      setProviderAccountStatus(data.providers || []);
    } catch (error) {
      setProviderAccountError(error instanceof Error ? error.message : 'Falha ao consultar saldos dos provedores.');
    } finally {
      setProviderAccountBusy(false);
    }
  };

  useEffect(() => { if (!isDesktopNative()) void refreshProviderAccountStatus(); }, [preferenceVersion]);

  const desktop = isDesktopNative();
  const transitionPromptExample = 'A pessoa começa parada na posição da primeira imagem, caminha naturalmente em direção à direita, gira o corpo e termina exatamente na pose e posição da segunda imagem. Preservando rosto, roupas, proporções corporais e cenário. Movimento contínuo, natural e cinematográfico, sem cortes.';

  const refresh = async () => {
    let next: Job[] = [];
    if (desktop) {
      try {
        const listed = await invokeDesktop<Job[]>('tauri_video_jobs_list', { projectId });
        for (const job of listed) {
          if (['queued', 'running', 'cancel_requested', 'submission_unknown'].includes(job.status)) {
            try { await invokeDesktop<Job>('tauri_video_job_poll', { jobId: job.id }); } catch (error) { onNotice(error instanceof Error ? error.message : 'Falha ao consultar job desktop.'); }
          }
        }
        next = await invokeDesktop<Job[]>('tauri_video_jobs_list', { projectId });
      } catch (error) {
        onNotice(error instanceof Error ? error.message : 'Não foi possível listar jobs desktop.');
        return;
      }
    } else {
      let orchestrationList: OrchestrationJob[] = [];
      let syncedAnyAsset = false;
      const orchestrationResponse = await fetch('/api/video-orchestrator/jobs?projectId=' + encodeURIComponent(projectId), { credentials: 'same-origin' });
      if (orchestrationResponse.ok) {
        const orchestrationData = await orchestrationResponse.json();
        orchestrationList = orchestrationData.jobs || [];
        setOrchestrationJobs(orchestrationList);
        if (orchestrationData.projectBudget) setProjectBudget(orchestrationData.projectBudget);

        for (const oJob of orchestrationList) {
          const finalUrl = oJob.resultUrl || oJob.resultStorageUri || oJob.remoteResultUrl || '';
          const video = await db.videos.get(oJob.videoId);
          if (oJob.status === 'succeeded' && finalUrl) {
            if (video && (video.status !== 'ready' || video.url !== finalUrl)) {
              await db.videos.update(oJob.videoId, {
                status: 'ready',
                url: finalUrl,
                provider: providerDisplayName(oJob.providerId || 'local'),
              });
              syncedAnyAsset = true;
            }
            const existingAsset = await db.generatedAssets.where('runId').equals(oJob.id).first();
            const isStoredLocally = finalUrl.startsWith('/api/storage/');
            const assetPayload = {
              videoId: oJob.videoId,
              sceneId: oJob.sceneId || video?.sceneId,
              sourceUrl: finalUrl,
              remoteResultUrl: oJob.remoteResultUrl || undefined,
              filename: (video?.title || 'video-gerado').replace(/[^a-z0-9-_]+/gi, '-') + '.mp4',
              mimeType: 'video/mp4',
              providerId: (oJob.providerId as any) || 'local',
              model: oJob.model,
              durationSeconds: oJob.durationSeconds,
              status: isStoredLocally ? ('available' as const) : ('remote-only' as const),
              updatedAt: new Date().toISOString(),
            };
            if (existingAsset) {
              if (existingAsset.sourceUrl !== finalUrl || existingAsset.status !== assetPayload.status) {
                await db.generatedAssets.update(existingAsset.id, assetPayload);
              }
            } else {
              await db.generatedAssets.add({
                id: oJob.resultAssetId || crypto.randomUUID(),
                projectId: oJob.projectId,
                runId: oJob.id,
                ...assetPayload,
                createdAt: new Date().toISOString(),
              });
            }
          } else if (['failed', 'cancelled', 'interrupted'].includes(oJob.status)) {
            if (video && ['queued', 'generating'].includes(video.status)) {
              await db.videos.update(oJob.videoId, { status: 'failed' });
              syncedAnyAsset = true;
            }
          }
        }
        if (syncedAnyAsset) {
          await hydrateProjectSnapshot(projectId).catch(() => {});
          await onRefresh();
        }
      }
      const response = await fetch('/api/video-jobs?projectId=' + encodeURIComponent(projectId), { credentials: 'same-origin' });
      if (!response.ok) {
        if (response.status === 401) onNotice('Autentique o backend Node na configuração de credenciais para gerenciar jobs.');
        return;
      }
      const data = await response.json();
      const centralTaskIds = new Set(orchestrationList.map(item => item.videoJobId).filter(Boolean));
      next = (data.jobs || []).filter((item: Job) => item.extensionJob || item.continuationJob || !centralTaskIds.has(item.id));
    }

    setJobs(next);
    for (const job of next) {
      if (job.status === 'succeeded' || job.status === 'failed' || job.status === 'cancelled') {
        const video = await db.videos.get(job.videoId);
        const targetVideoStatus = job.status === 'succeeded' ? 'ready' : 'failed';
        if (video && !job.extensionJob && !job.continuationJob && video.status !== targetVideoStatus) {
          await db.videos.update(job.videoId, { status: targetVideoStatus, url: job.resultUrl || job.resultStorageUri || undefined });
          await onRefresh();
        }
        if (video && job.status === 'succeeded' && (job.resultUrl || job.resultStorageUri)) {
          const existing = await db.generatedAssets.where('runId').equals(job.id).first();
          const finalUrl = job.resultUrl || job.resultStorageUri!;
          const assetMetadata = {
            videoId: job.videoId,
            sceneId: video.sceneId,
            parentRunId: job.parentJobId,
            assetKind: job.continuationJob ? ('video-continuation' as const) : job.extensionJob ? ('video-extension' as const) : ('video' as const),
            durationSeconds: job.durationSeconds,
            sourceUrl: finalUrl,
            filename: (video.title || 'video-gerado').replace(/[^a-z0-9-_]+/gi, '-') + (job.extensionJob ? '-extensao-veo' : job.continuationJob ? '-continuacao-kling' : '') + '.mp4',
            mimeType: 'video/mp4',
            providerId: job.providerId,
            model: job.model,
            status: finalUrl.startsWith('/api/storage/') ? ('available' as const) : ('remote-only' as const),
            updatedAt: new Date().toISOString(),
          };
          if (existing) await db.generatedAssets.update(existing.id, assetMetadata);
          else await db.generatedAssets.add({ id: crypto.randomUUID(), projectId: job.projectId, runId: job.id, ...assetMetadata, createdAt: new Date().toISOString() });
        }
      }
    }
  };

  useEffect(() => { if (!videoId && videos[0]) setVideoId(videos[0].id); }, [videos, videoId]);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15000);
    return () => window.clearInterval(timer);
  }, [projectId]);

  const readImageFile = (file: File) => new Promise<string>((resolve, reject) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 4 * 1024 * 1024) {
      reject(new Error('Cada quadro deve ser PNG, JPEG ou WebP e ter no máximo 4 MiB.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Falha ao ler a imagem.'));
    reader.readAsDataURL(file);
  });

  const uploadImages = (files: FileList | null) => {
    if (!files) return;
    const selected = Array.from(files);
    if (selected.length > 10 || selected.some(f => !['image/png', 'image/jpeg', 'image/webp'].includes(f.type) || f.size > 8 * 1024 * 1024) || selected.reduce((n, f) => n + f.size, 0) > 8 * 1024 * 1024) {
      onNotice('Use até 10 imagens PNG, JPEG ou WebP, 8 MiB cada e 8 MiB no total.');
      return;
    }
    Promise.all(selected.map(file => new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Falha ao ler uma imagem.'));
      reader.readAsDataURL(file);
    }))).then(values => {
      setReferenceImages(values.map((dataUrl, index) => ({
        dataUrl,
        role: index === 0 ? 'first_frame' : 'refer_image',
        id: 'image_' + (index + 1),
        label: selected[index]?.name || 'Upload',
      })));
      setImage(values[0] || '');
    }).catch(e => onNotice(e.message));
  };

  const useQuickReference = (dataUrl: string, label: string, target?: 'start' | 'end') => {
    if (!dataUrl) return;
    if (target === 'start') { setStartFrame(dataUrl); onNotice('Quadro inicial definido: ' + label + '.'); return; }
    if (target === 'end') { setEndFrame(dataUrl); onNotice('Quadro final definido: ' + label + '.'); return; }
    if (providerId === 'runway' || providerId === 'openai') {
      setReferenceImages([{ dataUrl, role: 'first_frame', id: 'quick_1', label }]);
      setImage(dataUrl);
      onNotice('Imagem de origem definida: ' + label + '.');
      return;
    }
    setReferenceImages(current => {
      if (current.some(item => item.dataUrl === dataUrl)) return current;
      if (current.length >= 10) { onNotice('Limite de 10 imagens atingido.'); return current; }
      const next = [...current, { dataUrl, role: current.length === 0 ? 'first_frame' : 'refer_image', id: 'quick_' + (current.length + 1), label }];
      setImage(next[0]?.dataUrl || '');
      return next;
    });
    onNotice('Referência adicionada: ' + label + '.');
  };

  const removeReferenceAt = (index: number) => {
    setReferenceImages(current => {
      const next = current.filter((_, i) => i !== index).map((item, i) => ({ ...item, role: i === 0 ? 'first_frame' : 'refer_image' }));
      setImage(next[0]?.dataUrl || '');
      return next;
    });
  };

  useEffect(() => {
    if (!externalMediaAction) return;
    let cancelled = false;
    const focusPanel = () => window.setTimeout(() => document.getElementById('video-generation-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    if (externalMediaAction.kind === 'video') {
      setTransitionMode(false);
      setMode('video-to-video');
      if (['veo', 'runway', 'openai', 'minimax', 'local'].includes(providerId)) {
        setProviderId('kling');
        setModel('kling-o1');
      } else if (providerId === 'kling') {
        setModel('kling-o1');
      } else if (providerId === 'byteplus') {
        setModel('seedance-1-5-pro');
      }
      setReferenceVideoUrl(externalMediaAction.url);
      onNotice('Vídeo da biblioteca definido como referência: ' + externalMediaAction.label + '.');
      focusPanel();
      return () => { cancelled = true; };
    }
    setTransitionMode(false);
    setMode('image-to-video');
    if (providerId === 'runway') setModel('Gen-4 Turbo');
    const applyDataUrl = (dataUrl: string) => {
      if (cancelled || !dataUrl) return;
      useQuickReference(dataUrl, externalMediaAction.label);
      focusPanel();
    };
    if (externalMediaAction.url.startsWith('data:')) {
      applyDataUrl(externalMediaAction.url);
      return () => { cancelled = true; };
    }
    void fetch(externalMediaAction.url, { credentials: 'same-origin' })
      .then(async response => {
        if (!response.ok) throw new Error('Não foi possível carregar a imagem da biblioteca.');
        const blob = await response.blob();
        return new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Falha ao ler a imagem da biblioteca.'));
          reader.readAsDataURL(blob);
        });
      })
      .then(applyDataUrl)
      .catch(error => {
        if (!cancelled) onNotice(error instanceof Error ? error.message : 'Falha ao carregar imagem da biblioteca.');
      });
    return () => { cancelled = true; };
  }, [externalMediaAction?.nonce]);

  const saveDraft = async () => {
    const title = draftTitle.trim() || prompt.trim().slice(0, 48) || 'Novo vídeo do projeto';
    if (structuredPrompt.trim()) {
      try {
        const parsed = JSON.parse(structuredPrompt);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('O prompt JSON deve ser um objeto.');
      } catch (error) {
        onNotice('JSON inválido: ' + (error instanceof Error ? error.message : String(error)));
        return;
      }
    }
    const allowedRes: VideoResolution[] = ['240p', '480p', '720p', '1080p', '1440p', '4K'];
    const normalizedRes = (allowedRes.find(r => r.toLowerCase() === resolution.toLowerCase()) || '720p') as VideoResolution;
    const normalizedDuration = ([5, 10, 15, 30].includes(Number(duration)) ? Number(duration) : 5) as VideoDuration;
    const normalizedVariants = ([1, 2, 3].includes(Number(variantsCount)) ? Number(variantsCount) : 1) as VideoVariants;
    const mappedStyle: VideoStyle | undefined = visualStyle === 'Documentary' || visualStyle === 'Documentário' ? 'documentário' : visualStyle === 'Surrealist' || visualStyle === 'Surrealista' ? 'surrealista' : 'cinematográfico';
    const sourceImg = transitionMode ? startFrame : (image || referenceImages[0]?.dataUrl || undefined);
    const draft: GeneratedVideo = {
      id: crypto.randomUUID(),
      projectId,
      sceneId: selectedSceneId || undefined,
      title,
      provider: providerDisplayName(providerId),
      status: 'draft',
      resolution: normalizedRes,
      quality,
      durationSeconds: normalizedDuration,
      variantsCount: normalizedVariants,
      audioMode: audio,
      sourceImage: sourceImg || undefined,
      characterIds: selectedCharacterIds,
      style: mappedStyle,
      lightingStyle,
      structuredPrompt: structuredPrompt.trim() || undefined,
      createdAt: new Date().toISOString(),
    };
    await db.videos.add(draft);
    setVideoId(draft.id);
    setDraftTitle('');
    await onRefresh();
    onNotice('Rascunho de vídeo salvo: ' + title + '.');
  };

  const uploadTransitionFrame = async (file: File | null, setter: (value: string) => void) => {
    if (!file) return;
    try { const value = await readImageFile(file); setter(value); }
    catch (error) { onNotice(error instanceof Error ? error.message : 'Falha ao carregar quadro.'); }
  };

  const uploadDiffusersLora = async (file: File | null) => {
    if (!file) return;
    if (!/\.(safetensors|bin)$/i.test(file.name) || file.size > 128 * 1024 * 1024) {
      onNotice('Use um arquivo LoRA .safetensors/.bin de até 128 MiB.');
      return;
    }
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Falha ao ler o arquivo LoRA.'));
        reader.readAsDataURL(file);
      });
      const response = await fetch('/api/local-ai/loras', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ modelId: offlineModelId, filename: file.name, data }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Upload da LoRA falhou.');
      setDiffusersLoras(current => current.some(item => item.name === file.name) ? current : [...current, { name: file.name, weight: 1 }]);
      setDiffusersAvailableLoras(current => [...current.filter(item => item.name !== file.name), { name: file.name, sizeBytes: result.result.sizeBytes, sha256: result.result.sha256 }]);
      onNotice('LoRA instalada: ' + file.name + ' · SHA-256 ' + result.result.sha256);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : 'Falha ao instalar LoRA.');
    }
  };

  const submit = async () => {
    if (providerId === 'local' && !isProviderEnabled('offline:' + offlineModelId)) { onNotice('Ative o modelo offline selecionado nas Configurações de IA.'); return; }
    if (providerId !== 'automatic' && providerId !== 'local' && !isProviderEnabled(providerId)) { onNotice('Este provedor está desativado nas Configurações de IA. Ative-o para gerar vídeos.'); return; }
    if (providerId === 'automatic' && !ONLINE_VIDEO_PROVIDERS.some(id => isProviderEnabled(id))) { onNotice('Ative pelo menos um provedor de vídeo online para usar a seleção automática.'); return; }
    if (providerId === 'local' && transitionMode) { onNotice('A transição entre quadro inicial e final ainda não está implementada nos runtimes offline.'); return; }
    if (providerId === 'local' && desktop) { onNotice('A execução offline pelo runtime Python está disponível pelo backend Node Web; o runtime local Tauri ainda não foi integrado.'); return; }
    if (!prompt.trim()) { onNotice('Informe o prompt da cena antes de gerar.'); return; }

    let activeVideoId = videoId;
    let selected = videos.find(v => v.id === activeVideoId);
    if (!selected) {
      const allowedRes: VideoResolution[] = ['240p', '480p', '720p', '1080p', '1440p', '4K'];
      const autoDraft: GeneratedVideo = {
        id: crypto.randomUUID(),
        projectId,
        sceneId: selectedSceneId || undefined,
        title: draftTitle.trim() || prompt.trim().slice(0, 48) || 'Vídeo gerado',
        provider: providerDisplayName(providerId),
        status: 'draft',
        resolution: (allowedRes.find(r => r.toLowerCase() === resolution.toLowerCase()) || '720p') as VideoResolution,
        quality,
        durationSeconds: ([5, 10, 15, 30].includes(Number(duration)) ? Number(duration) : 5) as VideoDuration,
        variantsCount: ([1, 2, 3].includes(Number(variantsCount)) ? Number(variantsCount) : 1) as VideoVariants,
        audioMode: audio,
        sourceImage: transitionMode ? startFrame : (image || referenceImages[0]?.dataUrl || undefined),
        characterIds: selectedCharacterIds,
        lightingStyle,
        structuredPrompt: structuredPrompt.trim() || undefined,
        createdAt: new Date().toISOString(),
      };
      await db.videos.add(autoDraft);
      activeVideoId = autoDraft.id;
      selected = autoDraft;
      setVideoId(autoDraft.id);
    }

    const sourceImage = image || selected?.sourceImage || '';
    const refs = referenceImages.length ? referenceImages : (sourceImage ? [{ dataUrl: sourceImage, role: 'first_frame', id: 'image_1' }] : []);
    if (transitionMode && (!startFrame || !endFrame)) { onNotice('A transição exige as duas imagens: quadro inicial e quadro final.'); return; }
    if (transitionMode && (providerId === 'runway' || providerId === 'openai')) {
      onNotice('A transição Start Frame → End Frame está disponível para Kling (4.0 / 4.5 / O1), Google Veo, Seedance (BytePlus), Hailuo (MiniMax 2.3/02), Replicate e fal.ai.');
      return;
    }
    if (mode === 'image-to-video' && !transitionMode && !refs.length && !useLastFrame && !['replicate', 'fal'].includes(providerId)) {
      onNotice('Imagem-para-vídeo exige uma imagem de origem (ou o último frame da cena anterior).');
      return;
    }
    if (mode === 'video-to-video' && !referenceVideoUrl.trim() && !['replicate', 'fal'].includes(providerId)) {
      onNotice('Vídeo-para-vídeo exige uma URL HTTPS do vídeo de referência.');
      return;
    }
    if ((providerId === 'runway' || providerId === 'openai') && mode === 'image-to-video' && refs.length > 1) {
      onNotice(providerDisplayName(providerId) + ' aceita somente uma imagem inicial neste fluxo.');
      return;
    }
    if (providerId === 'kling' && [...(transitionMode ? [startFrame, endFrame] : []), ...refs.map(r => r.dataUrl)].some(d => d && d.startsWith('data:image/webp'))) {
      onNotice('A Kling aceita somente imagens PNG ou JPEG.');
      return;
    }
    if (!transitionMode && (providerId === 'veo' || (providerId === 'automatic' && isProviderEnabled('veo') && outputGcsUri.trim())) && !outputGcsUri.trim()) {
      if (providerId === 'veo') {
        onNotice('Informe o destino gs://bucket/prefixo configurado para a saída Veo.');
        return;
      }
    }
    if (providerId === 'veo' && !outputGcsUri.trim()) {
      onNotice('Informe o destino gs://bucket/prefixo configurado para a saída Veo.');
      return;
    }

    setBusy(true);
    let extraVariantIds: string[] = [];
    let acceptedByBackend = false;
    try {
      await syncProjectSnapshot(projectId).catch(() => {});
      const effectiveSceneId = selected?.sceneId || selectedSceneId || undefined;
      const scene = effectiveSceneId ? await db.scenes.get(effectiveSceneId) : undefined;
      const charIds = [...new Set([...(scene?.characterIds || []), ...selectedCharacterIds, ...(selected?.characterIds || [])])];
      const [productionSettings, cast, sceneAssets] = await Promise.all([
        db.productionSettings.get(projectId),
        charIds.length ? db.characters.bulkGet(charIds) : Promise.resolve([]),
        scene?.assetIds?.length ? db.projectAssets.bulkGet(scene.assetIds) : Promise.resolve([]),
      ]);
      const bible = productionSettings?.visualBible;
      const continuityParts = [
        scene?.synopsis ? 'Scene narrative, action and screenplay notes: ' + scene.synopsis : '',
        scene?.cameraPrompt ? 'Camera direction: ' + scene.cameraPrompt : '',
        scene?.locationDescription ? 'Scene location: ' + scene.locationDescription : '',
        scene?.wardrobeNotes ? 'Scene wardrobe: ' + scene.wardrobeNotes : '',
        scene?.lightingNotes ? 'Scene lighting and palette: ' + scene.lightingNotes : '',
        ...(sceneAssets || []).filter(Boolean).map(asset => 'Scene asset — ' + asset!.category + ' / ' + asset!.name + ': ' + asset!.description),
        bible?.cinematicStyle ? 'Project cinematic style: ' + bible.cinematicStyle : '',
        bible?.colorPalette ? 'Project color palette: ' + bible.colorPalette : '',
        ...(cast || []).filter(Boolean).map(ch => 'Character continuity — ' + ch!.name + ': ' + [ch!.appearance || ch!.visualIdentity, ch!.bodyDescription, ch!.wardrobe].filter(Boolean).join('; ')),
      ].filter(Boolean);
      const stylePart = visualStyle ? 'Visual style: ' + visualStyle + '. Apply this style consistently to the entire video, including characters, environments, materials, lighting and animation.' : '';
      const lightingPart = lightingStyle ? 'Lighting and atmosphere: ' + lightingStyle + '.' : '';
      const cameraMovementPart = cameraMovement ? 'Camera movement: ' + cameraMovement + '. Execute this camera movement deliberately and consistently, preserving subject framing, spatial continuity and smooth motion unless the prompt requests an intentional abrupt move.' : '';
      const providerPrompt = [prompt.trim(), stylePart, lightingPart, cameraMovementPart, ...continuityParts].filter(Boolean).join('\n\n').slice(0, providerId === 'runway' ? 1000 : 2500);
      const requestedVariants = desktop ? 1 : Number(variantsCount);
      const variantVideoIds = requestedVariants > 1 ? Array.from({ length: requestedVariants }, () => crypto.randomUUID()) : [activeVideoId];

      if (requestedVariants > 1) {
        extraVariantIds = variantVideoIds;
        await db.videos.bulkAdd(variantVideoIds.map((id, index) => ({
          ...selected!,
          id,
          title: (selected?.title || 'Cena') + ' — Variante ' + (index + 1),
          status: 'queued' as const,
          provider: providerDisplayName(providerId),
          url: undefined,
          createdAt: new Date().toISOString(),
        })));
      }

      const transitionImages = transitionMode
        ? [{ dataUrl: startFrame, role: 'first_frame', id: 'start_frame' }, { dataUrl: endFrame, role: 'last_frame', id: 'end_frame' }]
        : refs;

      const body: any = {
        providerId: providerId === 'automatic' ? '' : providerId,
        strategy: providerId === 'automatic' ? 'automatic' : 'manual',
        offlineModelId: providerId === 'local' ? offlineModelId : undefined,
        localRuntime: providerId === 'local' ? localRuntime : undefined,
        allowedProviders: ONLINE_VIDEO_PROVIDERS.filter(id => isProviderEnabled(id)),
        fallbackProviderId: fallbackProviderId || undefined,
        models: providerId === 'automatic' ? undefined : { [providerId]: model },
        projectId,
        videoId: variantVideoIds[0],
        variantVideoIds,
        sceneId: effectiveSceneId,
        characterIds: charIds,
        useLastFrame,
        mode: transitionMode ? 'image-to-video' : mode,
        transitionMode,
        prompt: providerPrompt,
        model,
        durationSeconds: Number(duration),
        resolution,
        aspectRatio,
        audioMode: audio,
        sourceImage: transitionMode ? startFrame : sourceImage,
        referenceImages: transitionImages,
        referenceVideoUrl: referenceVideoUrl.trim() || undefined,
        variantsCount: requestedVariants,
        budgetLimit: desktop ? null : (budgetLimit.trim() ? Number(budgetLimit) : null),
        maxProjectConcurrent: desktop ? undefined : (maxProjectConcurrent.trim() ? Number(maxProjectConcurrent) : undefined),
        diffusersOptions: providerId === 'local' && localRuntime === 'diffusers'
          ? { offload: diffusersOffload, dtype: diffusersDtype, quantization: diffusersQuant, device: diffusersDevice, loras: diffusersLoras }
          : undefined,
      };

      if (providerId === 'local' && localRuntime === 'diffusers' && diffusersQuant !== 'none' && diffusersOffload !== 'none') {
        throw new Error('Para CogVideoX quantizado com bitsandbytes, selecione CPU offloading = Sem offload; offload com módulos quantizados não é habilitado neste adaptador.');
      }
      if (providerId === 'local' && localRuntime === 'diffusers' && offlineModelId === 'svd' && diffusersQuant !== 'none') {
        throw new Error('INT4/INT8 não está homologado para Stable Video Diffusion; use FP16/BF16.');
      }
      if (providerId === 'local' && localRuntime === 'diffusers') {
        const query = new URLSearchParams({ modelId: offlineModelId, dtype: diffusersDtype, quantization: diffusersQuant, width: '1280', height: '720', frames: String(Math.max(1, Number(duration) * 8)) });
        const checkResponse = await fetch('/api/local-ai/diffusers/manager?' + query, { credentials: 'same-origin' });
        const check = await checkResponse.json();
        if (!checkResponse.ok || !check.installed) throw new Error(check.error || 'Python 3.10–3.12 não foi detectado. Instale um interpretador compatível; as dependências Diffusers serão provisionadas automaticamente no primeiro job.');
        if (!check.ready) onNotice('O ambiente Diffusers será provisionado automaticamente antes da primeira inferência local.');
        if (check.model && !check.model.versionCompatible) throw new Error('Versão Diffusers incompatível com a classe registrada para ' + offlineModelId + '.');
        if (diffusersDtype === 'bfloat16' && check.features?.cuda && !check.features?.bf16) throw new Error('A GPU detectada não oferece BF16.');
        if (diffusersQuant !== 'none' && (!check.features?.cuda || !check.features?.bitsandbytes)) throw new Error('A quantização selecionada exige CUDA e bitsandbytes detectados no runtime.');
        const gpu = check.memory?.cuda?.devices?.[0];
        const estimated = check.memoryEstimate?.estimatedPeakBytes;
        if (check.ready && diffusersDevice === 'cuda' && !gpu) throw new Error('CUDA foi selecionado, mas nenhuma GPU CUDA foi detectada pelo PyTorch.');
        if (check.ready && diffusersDevice === 'mps' && !check.features?.mps) throw new Error('Apple MPS foi selecionado, mas o PyTorch não detectou suporte MPS neste dispositivo.');
        if (diffusersDevice === 'cpu' && diffusersOffload !== 'none') throw new Error('CPU explícita não usa enable_model_cpu_offload/sequential; selecione offload=Sem offload.');
        if (diffusersOffload === 'none' && gpu && estimated && gpu.freeBytes < estimated) {
          if (diffusersQuant === 'none' && diffusersDevice !== 'cpu') {
            body.diffusersOptions.offload = 'model';
            setDiffusersOffload('model');
            onNotice('VRAM estimada insuficiente sem offload; aplicando fallback para enable_model_cpu_offload().');
          } else {
            throw new Error('VRAM livre insuficiente segundo a estimativa heurística (' + Math.round(gpu.freeBytes / 1024 ** 3 * 10) / 10 + ' GB livres; pico estimado ' + Math.round(estimated / 1024 ** 3 * 10) / 10 + ' GB). Reduza resolução/duração ou altere a combinação de quantização/offload.');
          }
        }
      }

      if (providerId === 'replicate' || providerId === 'fal') {
        if (!model.trim()) throw new Error('Informe o identificador do modelo no agregador.');
        if (modelInputText.trim()) {
          let parsed: unknown;
          try { parsed = JSON.parse(modelInputText); } catch { throw new Error('Parâmetros JSON do modelo possuem sintaxe inválida.'); }
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Parâmetros JSON devem ser um objeto.');
          body.modelInput = parsed;
        }
      }
      if (outputGcsUri.trim() && (providerId === 'veo' || providerId === 'automatic')) body.outputGcsUri = outputGcsUri.trim();

      if (desktop) {
        await invokeDesktop<Job>('tauri_video_job_submit', { input: body });
      } else {
        const response = await fetch('/api/video-orchestrator/jobs', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Falha ao criar job.');
        acceptedByBackend = true;
      }

      for (const variantId of variantVideoIds) {
        await db.videos.update(variantId, { status: 'queued', provider: providerDisplayName(providerId) });
      }
      onNotice(
        providerId === 'replicate'
          ? 'Prediction enviada ao Replicate; o backend acompanhará o status e salvará o resultado na biblioteca.'
          : providerId === 'fal'
            ? 'Requisição enviada à fila fal.ai; o backend acompanhará status, resultado e cancelamento.'
            : 'Cena adicionada à fila global. Provedor, fallback e ingestão de mídia são gerenciados pelo backend.'
      );
      setPrompt('');
      await refresh();
      await onRefresh();
    } catch (error) {
      if (extraVariantIds.length && !acceptedByBackend) await db.videos.bulkDelete(extraVariantIds).catch(() => {});
      onNotice(error instanceof Error ? error.message : 'Falha ao enviar geração.');
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (id: string) => {
    try {
      let job: Job;
      if (desktop) job = await invokeDesktop<Job>('tauri_video_job_cancel', { jobId: id });
      else {
        const response = await fetch('/api/video-jobs/' + id + '/cancel', { method: 'POST', credentials: 'same-origin' });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Falha ao cancelar.');
        job = data.job;
      }
      onNotice(job.cancellationNote || 'Solicitação de cancelamento enviada.');
      await refresh();
      await onRefresh();
    } catch (error) {
      onNotice(error instanceof Error ? error.message : 'Falha ao cancelar job.');
    }
  };

  const active = [
    ...jobs.filter(j => ['submitting', 'queued', 'running', 'cancel_requested', 'submission_unknown'].includes(j.status)),
    ...orchestrationJobs.filter(j => ['submitting', 'queued', 'submitted', 'running', 'cancel_requested'].includes(j.status)),
  ];

  const durationOptions: number[] = selectedCapability
    ? (mode === 'image-to-video' && Array.isArray(selectedCapability.imageToVideoDurations)
        ? selectedCapability.imageToVideoDurations
        : Array.isArray(selectedCapability.durations)
          ? selectedCapability.durations
          : Array.from({ length: Math.floor((selectedCapability.maxDuration - selectedCapability.minDuration) / selectedCapability.durationStep) + 1 }, (_, i) => selectedCapability.minDuration + i * selectedCapability.durationStep))
    : (providerId === 'local'
        ? [2, 3, 4, 5, 6, 8, 10, 12]
        : providerId === 'openai'
          ? [4, 8, 12]
          : providerId === 'byteplus'
            ? [5, 10]
            : providerId === 'minimax'
              ? [6, 10]
              : providerId === 'replicate' || providerId === 'fal'
                ? Array.from({ length: 30 }, (_, i) => i + 1)
                : providerId === 'automatic'
                  ? Array.from({ length: resolution === '480p' || resolution === '1080p' ? 43 : 28 }, (_, i) => i + 3)
                  : providerId === 'runway'
                    ? Array.from({ length: 9 }, (_, i) => i + 2)
                    : providerId === 'kling'
                      ? Array.from({ length: model === 'kling-4.5-preview' ? 43 : model === 'kling-4.0' ? 28 : model === 'kling-4.0-flash' ? 18 : model === 'kling-o1' ? 8 : 13 }, (_, i) => i + 3)
                      : [4, 6, 8]);

  const resolutionOptions: string[] = providerId === 'local' && localRuntime === 'native'
    ? ['240p', '480p', '720p', '1080p']
    : selectedCapability?.resolutions?.length
      ? selectedCapability.resolutions
      : (providerId === 'local' ? ['480p', '720p', '1080p'] : providerId === 'runway' ? ['720p'] : providerId === 'minimax' ? ['512p', '768p', '1080p'] : ['480p', '720p', '1080p', '4k']);

  const modelChoicesForProvider = (): string[] => {
    if (transitionMode) {
      if (providerId === 'veo') return ['veo-3.1-generate-001', 'veo-3.1-fast-generate-001'];
      if (providerId === 'byteplus') return ['seedance-1-5-pro', 'seedance-1-0-pro', 'seedance-1-0-lite'];
      if (providerId === 'minimax') return ['MiniMax-Hailuo-2.3', 'MiniMax-Hailuo-02'];
      return desktop ? ['kling-4.0'] : ['kling-4.0', 'kling-4.5-preview', 'kling-o1'];
    }
    if (mode === 'video-to-video') {
      if (providerId === 'byteplus') return ['seedance-1-5-pro'];
      return ['kling-o1'];
    }
    if (providerId === 'kling') {
      return desktop
        ? ['kling-4.0', 'kling-4.0-flash', 'kling-3.0', 'kling-2.6', 'kling-2.5-turbo']
        : ['kling-4.5-preview', 'kling-4.0', 'kling-4.0-flash', 'kling-3.0', 'kling-2.6', 'kling-2.5-turbo', 'kling-o1'];
    }
    if (providerId === 'runway') return mode === 'image-to-video' ? ['Gen-4 Turbo', 'Gen-4.5'] : ['Gen-4.5'];
    if (providerId === 'openai') return ['sora-2', 'sora-2-pro'];
    if (providerId === 'byteplus') return ['seedance-1-5-pro', 'seedance-1-0-pro', 'seedance-1-0-lite'];
    if (providerId === 'minimax') return ['MiniMax-Hailuo-2.3', 'MiniMax-Hailuo-2.3-Fast', 'MiniMax-Hailuo-02'];
    return ['veo-3.1-generate-001', 'veo-3.1-fast-generate-001'];
  };

  const existingHttpsVideos = videos.filter(v => typeof v.url === 'string' && /^https:\/\//i.test(v.url));

  return <section id="video-generation-panel" className="section-block video-generation-section">
    <div className="section-heading">
      <div>
        <h2>Configuração e geração de vídeo</h2>
        <p>Um único lugar para configurar o vídeo, reutilizar a imagem do projeto ou de personagens, ativar continuidade de cena, salvar rascunho ou iniciar a geração.</p>
      </div>
      <button className="text-button" onClick={() => void refresh()}>Atualizar</button>
    </div>

    <div className="planner-panel">
      <div className="planner-fields">
        <label>
          Tipo de geração
          <select
            value={transitionMode ? 'start-end-transition' : mode}
            onChange={e => {
              const value = e.target.value;
              if (value === 'start-end-transition') {
                setMode('image-to-video');
                setTransitionMode(true);
                if (['runway', 'openai', 'local'].includes(providerId)) {
                  setProviderId('kling');
                  setModel('kling-4.0');
                }
              } else if (value === 'video-to-video') {
                setTransitionMode(false);
                setMode('video-to-video');
                if (['veo', 'runway', 'openai', 'minimax', 'local'].includes(providerId)) {
                  setProviderId('kling');
                  setModel('kling-o1');
                } else if (providerId === 'kling') {
                  setModel('kling-o1');
                } else if (providerId === 'byteplus') {
                  setModel('seedance-1-5-pro');
                }
              } else {
                setTransitionMode(false);
                setMode(value as 'text-to-video' | 'image-to-video');
                if (providerId === 'runway' && value === 'text-to-video') setModel('Gen-4.5');
              }
            }}
          >
            <option value="text-to-video">Texto para vídeo</option>
            <option value="image-to-video">Animar imagem · Imagem para vídeo (um quadro inicial)</option>
            <option value="start-end-transition">Transição entre duas imagens (início → final)</option>
            <option value="video-to-video">Vídeo para vídeo (referência de vídeo)</option>
          </select>
        </label>

        <label>
          Vídeo do projeto
          <select value={videoId} onChange={e => setVideoId(e.target.value)}>
            <option value="">Novo vídeo (criar automaticamente)</option>
            {videos.map(v => <option key={v.id} value={v.id}>{v.title}</option>)}
          </select>
        </label>

        {!videoId && (
          <label>
            Título do novo vídeo (opcional)
            <input value={draftTitle} onChange={e => setDraftTitle(e.target.value)} placeholder="Ex.: Cena 01 — Abertura" />
          </label>
        )}

        {scenes.length > 0 && (
          <label>
            Cena vinculada (opcional)
            <select value={selectedSceneId} onChange={e => setSelectedSceneId(e.target.value)}>
              <option value="">Vídeo independente</option>
              {scenes.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select>
          </label>
        )}

        <label>
          Provedor
          <select
            value={providerId}
            onChange={e => {
              const value = e.target.value as SelectedProviderId;
              setProviderId(value);
              setModelInputText('');
              setModel(defaultModelForProvider(value, transitionMode, mode));
              setDuration(value === 'veo' ? '8' : value === 'minimax' ? '6' : value === 'openai' ? '4' : '5');
              if (value === 'runway') {
                setResolution('720p');
                setAspectRatio('16:9');
                setAudio('no-audio');
              } else if (value === 'minimax') {
                setResolution('768p');
              }
            }}
          >
            <option value="automatic" disabled={desktop}>Automático (comparar modelo, custo e disponibilidade)</option>
            {!desktop && <option value="local" disabled={transitionMode || mode === 'video-to-video'}>IA offline (runtime local)</option>}
            {isProviderEnabled('kling') && <option value="kling">Kling (manual)</option>}
            {isProviderEnabled('veo') && <option value="veo" disabled={mode === 'video-to-video'}>Google Veo (manual)</option>}
            {isProviderEnabled('runway') && <option value="runway" disabled={transitionMode || mode === 'video-to-video'}>Runway Gen-4 (manual)</option>}
            {isProviderEnabled('openai') && !desktop && <option value="openai" disabled={transitionMode || mode === 'video-to-video'}>OpenAI Sora (manual)</option>}
            {isProviderEnabled('byteplus') && !desktop && <option value="byteplus">Seedance · BytePlus (manual)</option>}
            {isProviderEnabled('minimax') && !desktop && <option value="minimax" disabled={mode === 'video-to-video'}>Hailuo · MiniMax (manual)</option>}
            {isProviderEnabled('replicate') && !desktop && <option value="replicate">Replicate (manual)</option>}
            {isProviderEnabled('fal') && !desktop && <option value="fal">fal.ai (manual)</option>}
          </select>
        </label>

        {providerId === 'local' ? (
          <label>
            Modelo offline
            <select value={offlineModelId} onChange={e => { setOfflineModelId(e.target.value); setLocalRuntime(readOfflineRuntime(e.target.value)); }}>
              {[
                ['wan21', 'Wan 2.1 1.3B'], ['wan21-14b', 'Wan 2.1 14B'], ['wan22', 'Wan 2.2 5B'], ['wan22-14b', 'Wan 2.2 14B'],
                ['ltx096', 'LTX-Video 0.9.6'], ['ltx098', 'LTX-Video 0.9.8'], ['ltx2', 'LTX-2 / 2.5'],
                ['hunyuan13', 'HunyuanVideo 13B'], ['hunyuan15', 'HunyuanVideo 1.5'], ['mochi', 'Mochi 1'],
                ['cog2', 'CogVideoX 2B'], ['cog5', 'CogVideoX 5B'], ['cog15', 'CogVideoX 1.5 5B'],
                ['skyv1', 'SkyReels V1'], ['skyv2', 'SkyReels V2'], ['skyv3', 'SkyReels V3'], ['skya', 'SkyReels A1/A2'],
                ['pyramid', 'Pyramid-Flow SD3'], ['pyramid-mini', 'Pyramid-Flow miniFLUX'], ['svd', 'Stable Video Diffusion'], ['opensora', 'Open-Sora'],
              ].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
            <small>Runtime configurado: {localRuntime}. Python e dependências serão detectados e provisionados automaticamente quando necessário.</small>
          </label>
        ) : providerId === 'replicate' || providerId === 'fal' ? (
          <label>
            {providerId === 'replicate' ? 'Modelo Replicate (owner/name ou owner/name:version)' : 'Endpoint de modelo fal.ai (owner/app[/endpoint])'}
            <input value={model} onChange={e => setModel(e.target.value)} placeholder={providerId === 'replicate' ? 'minimax/video-01' : 'fal-ai/kling-video/v2.1/standard/image-to-video'} />
          </label>
        ) : providerId === 'automatic' ? (
          <label>
            Modelo
            <select disabled value="automatic">
              <option value="automatic">Escolha automática por compatibilidade, saúde e custo</option>
            </select>
          </label>
        ) : (
          <label>
            Modelo
            <select value={model} onChange={e => setModel(e.target.value)}>
              {modelChoicesForProvider().map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
        )}

        {providerId !== 'local' && !desktop && (
          <label>
            Fallback preferencial (opcional)
            <select value={fallbackProviderId} onChange={e => setFallbackProviderId(e.target.value)}>
              <option value="">Automático entre provedores saudáveis</option>
              {ONLINE_VIDEO_PROVIDERS.filter(id => !['replicate', 'fal'].includes(id) && id !== providerId && isProviderEnabled(id)).map(id => (
                <option key={id} value={id}>{providerDisplayName(id)}</option>
              ))}
            </select>
          </label>
        )}

        {providerId === 'local' && localRuntime === 'diffusers' && (
          <div className="settings-card" style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 10 }}>
            <strong style={{ gridColumn: '1 / -1' }}>Diffusers Runtime Manager · configuração por projeto</strong>
            <label>Dispositivo<select value={diffusersDevice} onChange={e => setDiffusersDevice(e.target.value as 'auto' | 'cpu' | 'cuda' | 'mps')}><option value="auto">Automático</option><option value="cuda">CUDA / GPU</option><option value="mps">Apple MPS</option><option value="cpu">CPU</option></select></label>
            <label>CPU offloading<select value={diffusersOffload} onChange={e => setDiffusersOffload(e.target.value as 'none' | 'model' | 'sequential')}><option value="none">Sem offload</option><option value="model">enable_model_cpu_offload</option><option value="sequential">enable_sequential_cpu_offload</option></select></label>
            <label>Precisão<select value={diffusersDtype} onChange={e => setDiffusersDtype(e.target.value as 'float16' | 'bfloat16' | 'float32')}><option value="float16">FP16</option><option value="bfloat16">BF16 (GPU compatível)</option><option value="float32">FP32</option></select></label>
            <label>Quantização<select value={diffusersQuant} onChange={e => setDiffusersQuant(e.target.value as 'none' | 'int8' | 'int4')}><option value="none">Desativada</option><option value="int8" disabled={offlineModelId === 'svd'}>bitsandbytes INT8</option><option value="int4" disabled={offlineModelId === 'svd'}>bitsandbytes INT4</option><option value="fp8" disabled>FP8 (sem backend homologado)</option></select></label>
            <label>Importar LoRA<input type="file" accept=".safetensors,.bin" onChange={e => void uploadDiffusersLora(e.target.files?.[0] || null)} /></label>
            <label>LoRAs instaladas (múltipla seleção)<select multiple value={diffusersLoras.map(item => item.name)} onChange={e => { const names = Array.from(e.target.selectedOptions).map(option => option.value); setDiffusersLoras(current => names.map(name => current.find(item => item.name === name) || { name, weight: 1 })); }}>{diffusersAvailableLoras.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}</select></label>
            {diffusersLoras.map(item => <label key={item.name}>{item.name} · peso (0–2)<input type="number" min="0" max="2" step="0.05" value={item.weight} onChange={e => setDiffusersLoras(current => current.map(entry => entry.name === item.name ? { ...entry, weight: Number(e.target.value) } : entry))} /></label>)}
            <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="secondary-button" disabled={diffusersBusy} onClick={async () => { setDiffusersBusy(true); try { const q = new URLSearchParams({ modelId: offlineModelId, dtype: diffusersDtype, quantization: diffusersQuant, width: '1280', height: '720', frames: String(Math.max(1, Number(duration) * 8)) }); const [diag, loras] = await Promise.all([fetch('/api/local-ai/diffusers/manager?' + q, { credentials: 'same-origin' }), fetch('/api/local-ai/loras?modelId=' + encodeURIComponent(offlineModelId), { credentials: 'same-origin' })]); const d = await diag.json(), l = await loras.json(); if (!diag.ok) throw new Error(d.error || 'Diagnóstico indisponível'); setDiffusersDiagnostics(d); setDiffusersAvailableLoras(l.files || []); } catch (error) { onNotice(error instanceof Error ? error.message : 'Falha no diagnóstico Diffusers.'); } finally { setDiffusersBusy(false); } }}>Diagnosticar runtime e memória</button>
              <button type="button" className="secondary-button" disabled={diffusersBusy} onClick={async () => { setDiffusersBusy(true); try { const response = await fetch('/api/local-ai/diffusers/config', { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId, modelId: offlineModelId, options: { device: diffusersDevice, offload: diffusersOffload, dtype: diffusersDtype, quantization: diffusersQuant, loras: diffusersLoras } }) }); const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Falha ao salvar'); onNotice('Configuração Diffusers salva neste projeto.'); } catch (error) { onNotice(error instanceof Error ? error.message : 'Falha ao salvar configuração.'); } finally { setDiffusersBusy(false); } }}>Salvar configuração do projeto</button>
            </div>
            {diffusersDiagnostics && <small style={{ gridColumn: '1 / -1' }}>Runtime: {diffusersDiagnostics.installed ? 'instalado' : 'não instalado'} · CUDA: {String(diffusersDiagnostics.features?.cuda ?? false)} · bitsandbytes: {String(diffusersDiagnostics.features?.bitsandbytes ?? false)} · RAM livre: {diffusersDiagnostics.memory?.ram?.availableBytes ? Math.round(diffusersDiagnostics.memory.ram.availableBytes / 1024 ** 3 * 10) / 10 + ' GB' : 'indisponível'} · VRAM livre: {diffusersDiagnostics.memory?.cuda?.devices?.map((d: any) => Math.round(d.freeBytes / 1024 ** 3 * 10) / 10 + ' GB').join(', ') || 'GPU não detectada'} · Pico estimado: {diffusersDiagnostics.memoryEstimate?.estimatedPeakBytes ? Math.round(diffusersDiagnostics.memoryEstimate.estimatedPeakBytes / 1024 ** 3 * 10) / 10 + ' GB' : 'indisponível'} (heurística).</small>}
            <small style={{ gridColumn: '1 / -1' }}>O gerenciador valida classe/versão, modo T2V/I2V, placement, LoRAs e componentes quantizáveis. FP8 permanece desabilitado até existir backend homologado.</small>
          </div>
        )}

        <label>
          {providerId === 'replicate' || providerId === 'fal' ? 'Duração de referência para orçamento (segundos)' : 'Duração'}
          <select value={duration} onChange={e => setDuration(e.target.value)}>
            {durationOptions.map(n => <option key={n} value={n}>{n} segundos</option>)}
          </select>
          {selectedCapability?.maxDuration && <small>Limite documentado deste modelo: {selectedCapability.maxDuration} segundos.</small>}
          {(providerId === 'replicate' || providerId === 'fal') && !selectedCapability?.maxDuration && <small>Limite não verificado: o schema do modelo no agregador determina a duração real.</small>}
        </label>

        <label>
          Resolução
          <select value={resolution} onChange={e => setResolution(e.target.value)}>
            {resolutionOptions.map(value => <option key={value} value={value}>{value.toUpperCase()}</option>)}
          </select>
          {providerId === 'local' && localRuntime === 'native' && resolution === '240p' && <small>Saída local 426×240 (ou 240 px no lado menor em 9:16/1:1), codificada após a inferência. Provedores remotos continuam limitados às resoluções nativas documentadas.</small>}
        </label>

        <label>
          Variantes
          <select value={variantsCount} disabled={desktop} onChange={e => setVariantsCount(e.target.value)}>
            <option value="1">1 variante</option>
            <option value="2">2 variantes</option>
            <option value="3">3 variantes</option>
          </select>
        </label>

        <label>
          Limite de gastos do projeto (USD, opcional)
          <input type="number" min="0" step="0.01" disabled={desktop} value={budgetLimit} onChange={e => setBudgetLimit(e.target.value)} placeholder="Ex.: 25.00" />
        </label>

        {!desktop && (
          <label>
            Concorrência máxima do projeto (opcional)
            <select value={maxProjectConcurrent} onChange={e => setMaxProjectConcurrent(e.target.value)}>
              <option value="">Padrão do servidor</option>
              {[1, 2, 3, 4].map(n => <option key={n} value={String(n)}>{n} simultâneo(s)</option>)}
            </select>
          </label>
        )}

        <label>
          Proporção
          <select value={aspectRatio} onChange={e => setAspectRatio(e.target.value)}>
            <option>16:9</option>
            <option>9:16</option>
            <option disabled={providerId === 'runway' && mode === 'text-to-video'}>1:1</option>
          </select>
        </label>

        <label>
          Áudio
          <select
            disabled={providerId === 'runway' || selectedCapability?.audio?.supported === false || selectedCapability?.audio?.optional === false}
            value={audio}
            onChange={e => setAudio(e.target.value as 'with-audio' | 'no-audio')}
          >
            <option value="no-audio">Sem áudio</option>
            <option value="with-audio">Com áudio</option>
          </select>
          {selectedCapability?.audio?.optional === false && <small>Este modelo gera áudio nativamente; a API não oferece saída muda neste modo.</small>}
          {selectedCapability?.audio?.supported === false && <small>Este endpoint não gera áudio. Adicione a trilha na timeline.</small>}
        </label>

        <label>
          Estilo visual
          <select value={visualStyle} onChange={e => setVisualStyle(e.target.value)}>
            <option value="">Sem preferência de estilo</option>
            <option value="Cartoon">Cartoon</option>
            <option value="Anime">Anime</option>
            <option value="Pixar-inspired 3D animation">Pixar</option>
            <option value="Stop motion">Stop motion</option>
            <option value="Photorealistic">Fotorrealista</option>
            <option value="Live-action">Live-action</option>
            <option value="Stylized">Estilizado</option>
            <option value="Gothic">Gótico</option>
            <option value="Retro">Retro</option>
            <option value="Claymation">Claymation</option>
            <option value="Rotoscope animation">Rotoscopia</option>
            <option value="LEGO brick animation">Lego</option>
            <option value="Vector illustration animation">Vetorial</option>
            <option value="Traditional hand-drawn frame-by-frame animation">Animação tradicional frame a frame</option>
          </select>
        </label>

        <label>
          Movimento de câmera
          <select value={cameraMovement} onChange={e => setCameraMovement(e.target.value)}>
            <option value="">Sem preferência de movimento</option>
            <option value="Panorâmica (Pan)">Panorâmica</option>
            <option value="Whip pan">Whip pan</option>
            <option value="Tilt">Tilt</option>
            <option value="Roll">Roll</option>
            <option value="Dolly zoom / Vertigo">Dolly zoom / Vertigo</option>
            <option value="Dolly in / Push in">Dolly in / Push in</option>
            <option value="Dolly out / Pull out">Dolly out / Pull out</option>
            <option value="Zoom in">Zoom in</option>
            <option value="Zoom out">Zoom out</option>
            <option value="Truck (lateral travelling)">Truck (Travelling lateral)</option>
            <option value="Arc">Arc</option>
            <option value="Pedestal / Crane">Pedestal / Crane</option>
            <option value="Handheld / Gimbal">Câmera na mão / Gimbal</option>
            <option value="Aerial / Drone">Aéreo / Drone</option>
          </select>
        </label>
      </div>

      {!desktop && projectBudget && (projectBudget.budgetLimit !== null || projectBudget.projectSpend > 0) && (
        <div className="settings-card" style={{ padding: 10, display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
          <strong>Orçamento e fila do projeto</strong>
          <small>Gasto/reservado: {projectBudget.projectSpend.toFixed(2)} USD</small>
          {projectBudget.budgetLimit !== null && <small>Limite: {projectBudget.budgetLimit.toFixed(2)} USD · Restante: {(projectBudget.remaining ?? 0).toFixed(2)} USD</small>}
          {projectBudget.maxProjectConcurrent !== undefined && <small>Concorrência: {projectBudget.activeCount ?? 0}/{projectBudget.maxProjectConcurrent} ativa(s)</small>}
        </div>
      )}

      {!desktop && (
        <div className="settings-card" style={{ gridColumn: '1 / -1', padding: 12, display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <strong>Saldos e créditos das contas</strong>
            <button type="button" className="secondary-button" onClick={() => void refreshProviderAccountStatus()} disabled={providerAccountBusy}>
              {providerAccountBusy ? 'Consultando…' : 'Atualizar saldos'}
            </button>
          </div>
          {providerAccountError && <small role="alert">{providerAccountError}</small>}
          {providerAccountStatus.length ? providerAccountStatus.map((item: any) => (
            <div key={item.providerId} style={{ display: 'grid', gap: 3 }}>
              <strong>{providerDisplayName(item.providerId)}</strong>
              {item.status === 'available' ? (
                <span>{typeof item.balance === 'number' ? item.balance.toLocaleString('pt-BR') : '—'} {item.unit}{item.packageCount !== undefined ? ' · ' + item.packageCount + ' pacote(s) ativos' : ''}</span>
              ) : (
                <small>{item.note || item.error || 'Saldo indisponível.'}</small>
              )}
              {item.packages?.map((pack: any) => (
                <small key={pack.name}>{pack.name}: {pack.remaining ?? '—'} / {pack.total ?? '—'}{pack.expiresAt ? ' · expira ' + new Date(pack.expiresAt).toLocaleDateString('pt-BR') : ''}</small>
              ))}
              {item.status === 'available' && item.note && <small>{item.note}</small>}
              {item.error && <small role="alert">{item.error}</small>}
            </div>
          )) : <small>{providerAccountBusy ? 'Consultando contas configuradas…' : 'Nenhum provedor online com consulta de saldo disponível no momento.'}</small>}
          <small>Os dados são consultados no servidor; credenciais não são enviadas ao navegador.</small>
        </div>
      )}

      {providerId === 'automatic' ? (
        <div className="settings-card" style={{ gridColumn: '1 / -1', padding: 12, display: 'grid', gap: 6 }}>
          <strong>Estimativas dos provedores habilitados</strong>
          {(costEstimate?.estimates || []).length ? costEstimate.estimates.map((item: any) => (
            <div key={item.providerId + item.model}>
              <strong>{providerDisplayName(item.providerId)} · {item.model}</strong>{' '}
              <small>{item.valid ? (item.pricingAvailable ? item.estimatedTotal + ' ' + item.currency + ' · ' + item.formula : 'Preço não cadastrado para este modelo') : (item.errors || []).join(' ')}</small>
            </div>
          )) : <small>Aguardando consulta. A seleção automática compara compatibilidade, saúde e tarifas cadastradas por modelo.</small>}
        </div>
      ) : providerId !== 'local' && costEstimate && (
        <div className="settings-card" style={{ gridColumn: '1 / -1', padding: 12, display: 'grid', gap: 6 }}>
          <strong>Estimativa antes de enviar</strong>
          {costEstimate.valid && costEstimate.pricingAvailable ? (
            <>
              <span>{costEstimate.estimatedTotal} {costEstimate.currency} · {costEstimate.formula}</span>
              <small>{costEstimate.pricingSource || 'Tarifa de referência publicada; confirme o contrato e a conta do provedor.'}</small>
            </>
          ) : (
            <small>{(costEstimate.errors || []).join(' ') || 'Preço de referência indisponível para este modelo. Configure em MULTIAI_VIDEO_PRICING_JSON caso queira controle estrito de orçamento.'}</small>
          )}
          {(costEstimate.warnings || []).map((warning: string) => <small key={warning}>{warning}</small>)}
        </div>
      )}

      <label>
        Prompt
        <textarea
          rows={3}
          value={prompt}
          onChange={e => setPrompt(e.target.value)}
          placeholder={transitionMode ? 'Descreva o movimento entre as duas poses: deslocamento, caminhada, giro, gesto e como a pessoa deve terminar na imagem final…' : 'Descreva a cena e os movimentos desejados…'}
        />
      </label>

      {mode === 'video-to-video' && (
        <div style={{ display: 'grid', gap: 8 }}>
          <label>
            URL do vídeo de referência (HTTPS)
            <input
              value={referenceVideoUrl}
              onChange={e => setReferenceVideoUrl(e.target.value)}
              placeholder="https://.../video-referencia.mp4"
            />
          </label>
          {existingHttpsVideos.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <small>Reutilizar vídeo do projeto:</small>
              {existingHttpsVideos.map(v => (
                <button key={v.id} type="button" className="secondary-button" onClick={() => setReferenceVideoUrl(v.url!)}>
                  {v.title}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {(providerId === 'replicate' || providerId === 'fal') && (
        <label>
          Parâmetros JSON específicos do modelo (opcional)
          <textarea
            rows={4}
            value={modelInputText}
            onChange={e => setModelInputText(e.target.value)}
            placeholder={providerId === 'replicate' ? 'Ex.: {"prompt":"...","duration":5,"aspect_ratio":"16:9"}' : 'Ex.: {"prompt":"...","image_url":"https://..."}'}
          />
          <small>Os campos variam por modelo. Caso fique vazio, o adaptador preenche prompt, imagens (first_frame/last_frame/referências) e vídeo automaticamente conforme o provedor.</small>
        </label>
      )}

      {transitionMode && (
        <div className="planner-actions">
          <button type="button" className="secondary-button" onClick={() => setPrompt(transitionPromptExample)}>Usar prompt de exemplo</button>
        </div>
      )}

      {transitionMode ? (
        <div className="planner-fields">
          <label>
            Imagem inicial — Start Frame (PNG/JPEG/WebP)
            <input type="file" accept="image/png,image/jpeg,image/webp" onChange={e => void uploadTransitionFrame(e.target.files?.[0] || null, setStartFrame)} />
            {(projectReferenceImage || characters.some(c => c.referenceImage) || previousSceneWithLastFrame?.lastFrameImage) && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                {previousSceneWithLastFrame?.lastFrameImage && (
                  <button type="button" className="secondary-button" onClick={() => useQuickReference(previousSceneWithLastFrame.lastFrameImage!, 'último frame de ' + previousSceneWithLastFrame.title, 'start')}>
                    Usar último frame de {previousSceneWithLastFrame.title}
                  </button>
                )}
                {projectReferenceImage && <button type="button" className="secondary-button" onClick={() => useQuickReference(projectReferenceImage, 'imagem do projeto', 'start')}>Usar imagem do projeto</button>}
                {characters.filter(c => c.referenceImage).map(c => <button key={'s-' + c.id} type="button" className="secondary-button" onClick={() => useQuickReference(c.referenceImage!, 'personagem ' + c.name, 'start')}>Usar imagem de {c.name}</button>)}
              </div>
            )}
            {startFrame && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
                <img src={startFrame} alt="Prévia do quadro inicial" style={{ maxWidth: 180, maxHeight: 110, objectFit: 'contain', borderRadius: 8 }} />
                <button type="button" className="text-button" onClick={() => setStartFrame('')}>Remover</button>
              </div>
            )}
            <small>Define a pose, posição e composição no início do vídeo.</small>
          </label>

          <label>
            Imagem final — End Frame (PNG/JPEG/WebP)
            <input type="file" accept="image/png,image/jpeg,image/webp" onChange={e => void uploadTransitionFrame(e.target.files?.[0] || null, setEndFrame)} />
            {(projectReferenceImage || characters.some(c => c.referenceImage)) && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                {projectReferenceImage && <button type="button" className="secondary-button" onClick={() => useQuickReference(projectReferenceImage, 'imagem do projeto', 'end')}>Usar imagem do projeto</button>}
                {characters.filter(c => c.referenceImage).map(c => <button key={'e-' + c.id} type="button" className="secondary-button" onClick={() => useQuickReference(c.referenceImage!, 'personagem ' + c.name, 'end')}>Usar imagem de {c.name}</button>)}
              </div>
            )}
            {endFrame && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
                <img src={endFrame} alt="Prévia do quadro final" style={{ maxWidth: 180, maxHeight: 110, objectFit: 'contain', borderRadius: 8 }} />
                <button type="button" className="text-button" onClick={() => setEndFrame('')}>Remover</button>
              </div>
            )}
            <small>Define a pose, posição e composição que a animação deve alcançar.</small>
          </label>
          <p className="planner-note">Envia first_frame e last_frame com papéis distintos (disponível para Kling 4.0/4.5/O1, Google Veo 3.1, Seedance BytePlus, Hailuo MiniMax 2.3/02, Replicate e fal.ai).</p>
        </div>
      ) : mode === 'image-to-video' && (
        <div style={{ display: 'grid', gap: 8 }}>
          <label>
            Imagem inicial para animar / referências (PNG/JPEG/WebP)
            <input type="file" accept="image/png,image/jpeg,image/webp" multiple onChange={e => uploadImages(e.target.files)} />
          </label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {previousSceneWithLastFrame?.lastFrameImage && (
              <button type="button" className="secondary-button" onClick={() => useQuickReference(previousSceneWithLastFrame.lastFrameImage!, 'último frame de ' + previousSceneWithLastFrame.title)}>
                Usar último frame de {previousSceneWithLastFrame.title}
              </button>
            )}
            {projectReferenceImage && <button type="button" className="secondary-button" onClick={() => useQuickReference(projectReferenceImage, 'imagem do projeto')}>Usar imagem do projeto</button>}
            {characters.filter(c => c.referenceImage).map(c => <button key={c.id} type="button" className="secondary-button" onClick={() => useQuickReference(c.referenceImage!, 'personagem ' + c.name)}>Usar imagem de {c.name}</button>)}
            {!projectReferenceImage && !characters.some(c => c.referenceImage) && !previousSceneWithLastFrame?.lastFrameImage && (
              <small>Dica: adicione uma imagem em “Visão do projeto” ou na aba “Personagens” para reutilizá-la aqui com 1 clique.</small>
            )}
          </div>
          {referenceImages.length > 0 && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 4 }}>
              {referenceImages.map((ref, idx) => (
                <div key={ref.id + '-' + idx} style={{ display: 'grid', gap: 4, justifyItems: 'start', padding: 6, border: '1px solid rgba(255,255,255,0.12)', borderRadius: 8 }}>
                  <img src={ref.dataUrl} alt={ref.label || ('Referência ' + (idx + 1))} style={{ width: 96, height: 72, objectFit: 'cover', borderRadius: 6 }} />
                  <small>{idx === 0 ? 'Quadro inicial' : 'Referência'}{ref.label ? ' · ' + ref.label : ''}</small>
                  <button type="button" className="text-button" onClick={() => removeReferenceAt(idx)}>Remover</button>
                </div>
              ))}
            </div>
          )}
          <small>Kling 4.0/4.0 Flash/O1: até 10 imagens. Seedance BytePlus: múltiplas referências. Veo 3.1: até 3 referências. Runway/OpenAI Sora: 1 quadro inicial.</small>
        </div>
      )}

      {!desktop && !transitionMode && (
        <div className="settings-card" style={{ padding: 10, display: 'grid', gap: 8 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input type="checkbox" checked={useLastFrame} onChange={e => setUseLastFrame(e.target.checked)} />
            <span>Usar último frame da cena anterior como quadro inicial / continuidade</span>
          </label>
          {useLastFrame && previousSceneWithLastFrame?.lastFrameImage && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <img src={previousSceneWithLastFrame.lastFrameImage} alt="Último frame anterior" style={{ width: 112, height: 64, objectFit: 'cover', borderRadius: 6 }} />
              <small>Continuidade pronta a partir de: {previousSceneWithLastFrame.title}</small>
            </div>
          )}
          {useLastFrame && !previousSceneWithLastFrame?.lastFrameImage && (
            <small>Se a cena vinculada tiver um quadro final capturado no servidor, ele será injetado automaticamente no envio.</small>
          )}
        </div>
      )}

      {characters.length > 0 && (
        <div className="character-picker">
          <strong>Personagens consistentes neste vídeo (opcional)</strong>
          {characters.map(c => (
            <label key={c.id}>
              <input
                type="checkbox"
                checked={selectedCharacterIds.includes(c.id)}
                onChange={e => setSelectedCharacterIds(old => e.target.checked ? [...old, c.id] : old.filter(id => id !== c.id))}
              />
              {c.name}
            </label>
          ))}
        </div>
      )}

      <details className="settings-card" style={{ padding: 12 }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Opções avançadas de rascunho (iluminação, qualidade e prompt JSON)</summary>
        <div className="planner-fields" style={{ marginTop: 10 }}>
          <label>
            Iluminação e atmosfera
            <select value={lightingStyle} onChange={e => setLightingStyle(e.target.value as LightingStyle)}>
              <option value="">Não especificada</option>
              <option value="contraste">Alto contraste</option>
              <option value="hora do dia">Luz natural conforme a hora do dia</option>
              <option value="neon">Iluminação neon</option>
              <option value="soft light">Soft light / luz difusa</option>
              <option value="neon cyberpunk">Neon cyberpunk</option>
              <option value="luz dourada baixa do amanhecer">Luz dourada baixa do amanhecer</option>
            </select>
          </label>
          <label>
            Qualidade (rascunho)
            <select value={quality} onChange={e => setQuality(e.target.value as VideoQuality)}>
              <option value="low">Baixa</option>
              <option value="standard">Padrão</option>
              <option value="high">Alta</option>
              <option value="ultra">Ultra</option>
            </select>
          </label>
        </div>
        <label style={{ marginTop: 10 }}>
          Prompt estruturado (JSON opcional)
          <textarea rows={5} value={structuredPrompt} onChange={e => setStructuredPrompt(e.target.value)} placeholder='{"scene":"...","camera":"..."}' />
        </label>
      </details>

      {(providerId === 'veo' || (providerId === 'automatic' && isProviderEnabled('veo'))) && (
        <label>
          Destino de saída no Google Cloud Storage (para Google Veo)
          <input value={outputGcsUri} onChange={e => setOutputGcsUri(e.target.value)} placeholder="gs://meu-bucket/videos/" />
        </label>
      )}

      {desktop && (
        <p className="planner-note">Modo desktop nativo: este formulário habilita Kling e Runway. OpenAI Sora, Seedance, Hailuo, Veo, Replicate e fal.ai estão disponíveis pelo backend Node na Web.</p>
      )}

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void saveDraft()}>Salvar rascunho</button>
        <button
          className="primary-button"
          disabled={busy || !prompt.trim() || (desktop && providerId === 'veo') || (transitionMode && desktop)}
          onClick={() => void submit()}
        >
          {busy ? 'Enviando…' : 'Iniciar geração real'}
        </button>
      </div>
    </div>

    <div className="section-heading">
      <div>
        <h3>Jobs deste projeto</h3>
        <p>{active.length} jobs em andamento · {orchestrationJobs.filter(j => j.status === 'queued' || j.status === 'submitting').length} na fila · {orchestrationJobs.length} itens orquestrados</p>
      </div>
    </div>

    {orchestrationJobs.length > 0 && (
      <div className="conversation-list">
        {orchestrationJobs.map(job => (
          <article className="conversation-row" key={job.id}>
            <div>
              <strong>{job.sceneId ? 'Cena ' + job.sceneId : 'Vídeo'} · Variante {job.variant}/{job.variantsCount}</strong>
              <small>
                {orchestrationLabels[job.status] || job.status} · {providerDisplayName(job.providerId || 'automatic')}
                {job.model ? ' · ' + job.model : ''}
                {job.fallbackFrom ? ' · fallback após ' + providerDisplayName(job.fallbackFrom) : ''}
              </small>
              {job.providerProgress !== undefined && <small>Progresso informado pelo provedor: {job.providerProgress}%</small>}
              {job.finalCost !== null && job.finalCost !== undefined
                ? <small>Custo final: {job.finalCost.toFixed(4)} USD</small>
                : job.reservedCost !== null && job.reservedCost !== undefined && <small>Reserva estimada: {job.reservedCost.toFixed(4)} USD</small>}
              {Array.isArray(job.fallbackHistory) && job.fallbackHistory.length > 0 && (
                <small>Histórico de fallback: {job.fallbackHistory.map(h => `${h.from} → ${h.to} (${h.stage})`).join(', ')}</small>
              )}
              {job.error && <small>{job.error}</small>}
              {job.resultUrl && (
                <a href={job.resultUrl} download={job.resultUrl.startsWith('/api/storage/') ? `video-${job.videoId}.mp4` : undefined} target="_blank" rel="noreferrer">
                  {job.resultUrl.startsWith('/api/storage/') ? 'Abrir / Baixar vídeo salvo na biblioteca' : 'Abrir vídeo gerado'}
                </a>
              )}
              {job.providerId === 'veo' && job.status === 'succeeded' && job.durationSeconds !== undefined && job.durationSeconds <= 30 && job.resultStorageUri?.startsWith('gs://') && (
                <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
                  <textarea rows={2} value={extensionPrompts[job.id] || ''} onChange={event => setExtensionPrompts(current => ({ ...current, [job.id]: event.target.value }))} placeholder="Descreva a continuação da cena…" />
                  <button className="secondary-button" disabled={extensionBusy === job.id || !(extensionPrompts[job.id] || '').trim()} onClick={() => void extendVeoJob(job as unknown as Job)}>
                    {extensionBusy === job.id ? 'Enviando extensão…' : 'Estender vídeo +7 segundos (Veo 3.1)'}
                  </button>
                </div>
              )}
              {job.providerId === 'kling' && job.status === 'succeeded' && job.durationSeconds !== undefined && job.durationSeconds >= 3 && job.durationSeconds <= 10 && ['720p', '1080p'].includes(job.resolution || '720p') && (job.remoteResultUrl?.startsWith('https://') || job.resultUrl?.startsWith('https://')) && (
                <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
                  <textarea rows={2} value={extensionPrompts[job.id] || ''} onChange={event => setExtensionPrompts(current => ({ ...current, [job.id]: event.target.value }))} placeholder="Descreva o próximo trecho da ação…" />
                  <label>
                    Duração do novo trecho
                    <select value={continuationDurations[job.id] || '5'} onChange={event => setContinuationDurations(current => ({ ...current, [job.id]: event.target.value }))}>
                      {[3, 4, 5, 6, 7, 8, 9, 10].map(seconds => <option key={seconds} value={seconds}>{seconds} segundos</option>)}
                    </select>
                  </label>
                  <button className="secondary-button" disabled={extensionBusy === job.id || !(extensionPrompts[job.id] || '').trim()} onClick={() => void continueKlingJob(job as unknown as Job)}>
                    {extensionBusy === job.id ? 'Enviando continuação…' : 'Gerar próximo trecho (Kling O1)'}
                  </button>
                </div>
              )}
            </div>
            {['queued', 'submitting', 'submitted', 'running', 'cancel_requested'].includes(job.status) && (
              <button
                className="secondary-button"
                onClick={async () => {
                  try {
                    const r = await fetch('/api/video-orchestrator/jobs/' + job.id + '/cancel', { method: 'POST', credentials: 'same-origin' });
                    const d = await r.json();
                    if (!r.ok) throw new Error(d.error || 'Falha ao cancelar');
                    onNotice('Cancelamento solicitado.');
                    await refresh();
                  } catch (e) {
                    onNotice(e instanceof Error ? e.message : 'Falha ao cancelar.');
                  }
                }}
              >
                Cancelar
              </button>
            )}
            {['failed', 'interrupted'].includes(job.status) && (
              <button
                className="secondary-button"
                onClick={async () => {
                  try {
                    const r = await fetch('/api/video-orchestrator/jobs/' + job.id + '/retry', { method: 'POST', credentials: 'same-origin' });
                    const d = await r.json();
                    if (!r.ok) throw new Error(d.error || 'Falha ao reexecutar');
                    onNotice('Cena reenfileirada.');
                    await refresh();
                  } catch (e) {
                    onNotice(e instanceof Error ? e.message : 'Falha ao reexecutar.');
                  }
                }}
              >
                Reexecutar
              </button>
            )}
          </article>
        ))}
      </div>
    )}

    {jobs.length ? (
      <div className="conversation-list">
        {jobs.map(job => (
          <article className="conversation-row" key={job.id}>
            <div>
              <strong>{providerDisplayName(job.providerId)} · {videos.find(v => v.id === job.videoId)?.title || job.videoId}</strong>
              <small>{labels[job.status] || job.status} · {new Date(job.updatedAt || job.createdAt || Date.now()).toLocaleString()}</small>
              {job.resultUrl && <a href={job.resultUrl} target="_blank" rel="noreferrer">Abrir vídeo gerado</a>}
              {job.resultStorageUri && <small>Resultado GCS: {job.resultStorageUri}</small>}
              {job.extensionJob && <small>Extensão de {job.sourceDurationSeconds || ((job.durationSeconds || 7) - 7)}s · +{job.extensionSeconds || 7}s · total {job.durationSeconds}s · original preservado</small>}
              {job.providerId === 'veo' && job.status === 'succeeded' && !job.extensionJob && job.durationSeconds !== undefined && job.durationSeconds <= 30 && job.resultStorageUri?.startsWith('gs://') && (
                <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
                  <textarea rows={2} value={extensionPrompts[job.id] || ''} onChange={event => setExtensionPrompts(current => ({ ...current, [job.id]: event.target.value }))} placeholder="Descreva a continuação da cena…" />
                  <button className="secondary-button" disabled={extensionBusy === job.id || !(extensionPrompts[job.id] || '').trim()} onClick={() => void extendVeoJob(job)}>
                    {extensionBusy === job.id ? 'Enviando extensão…' : 'Estender vídeo +7 segundos (Veo 3.1)'}
                  </button>
                </div>
              )}
              {job.continuationJob && <small>Trecho de continuação gerado por Kling O1 · referência original: {job.sourceDurationSeconds}s · novo trecho: {job.continuationSeconds || job.durationSeconds}s · arquivo separado; não foi concatenado automaticamente</small>}
              {!desktop && job.providerId === 'kling' && job.status === 'succeeded' && !job.continuationJob && job.durationSeconds !== undefined && job.durationSeconds >= 3 && job.durationSeconds <= 10 && ['720p', '1080p'].includes(job.resolution || '720p') && job.resultUrl?.startsWith('https://') && (
                <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
                  <textarea rows={2} value={extensionPrompts[job.id] || ''} onChange={event => setExtensionPrompts(current => ({ ...current, [job.id]: event.target.value }))} placeholder="Descreva o próximo trecho da ação…" />
                  <label>
                    Duração do novo trecho
                    <select value={continuationDurations[job.id] || '5'} onChange={event => setContinuationDurations(current => ({ ...current, [job.id]: event.target.value }))}>
                      {[3, 4, 5, 6, 7, 8, 9, 10].map(seconds => <option key={seconds} value={seconds}>{seconds} segundos</option>)}
                    </select>
                  </label>
                  <button className="secondary-button" disabled={extensionBusy === job.id || !(extensionPrompts[job.id] || '').trim()} onClick={() => void continueKlingJob(job)}>
                    {extensionBusy === job.id ? 'Enviando continuação…' : 'Gerar próximo trecho (Kling O1)'}
                  </button>
                </div>
              )}
              {job.error && <small>{job.error}</small>}
              {job.pollError && <small>Falha temporária de consulta: {job.pollError}</small>}
              {job.cancellationNote && <small>{job.cancellationNote}</small>}
            </div>
            {active.some(j => j.id === job.id) && <button className="secondary-button" onClick={() => void cancel(job.id)}>Cancelar</button>}
          </article>
        ))}
      </div>
    ) : !orchestrationJobs.length ? (
      <p className="planner-note">Nenhum job enviado neste projeto.</p>
    ) : null}
  </section>;
}

import { useEffect, useRef, useState } from 'react';
import { db, makeId, now } from '../lib/db';
import { recordProjectEvent, syncProjectSnapshot } from '../lib/project-sync';
import type { Character, GeneratedVideo, Project } from '../lib/types';

type Props = { project: Project; characters: Character[]; videos: GeneratedVideo[]; onNotice: (message: string) => void; onRefresh: () => Promise<void> };
type Mapping = { videoNodeId: string; videoInput: string; imageNodeId: string; imageInput: string; promptNodeId: string; promptInput: string; negativeNodeId: string; negativeInput: string; trackingNodeId: string; trackingTrackIdInput: string };
type OutputVideo = { filename: string; subfolder: string; type: string; extension: string };
type ReplacementMode = 'full-character' | 'face-only';
type FaceSwapEngine = 'reactor' | 'facefusion';
const field: React.CSSProperties = { display: 'grid', gap: 5, fontSize: 12 };
const input: React.CSSProperties = { width: '100%', padding: 9, borderRadius: 8, border: '1px solid var(--border,#444)', background: 'var(--panel,#171717)', color: 'inherit' };
const initialMapping: Mapping = { videoNodeId: '', videoInput: 'video', imageNodeId: '', imageInput: 'image', promptNodeId: '', promptInput: 'text', negativeNodeId: '', negativeInput: 'text', trackingNodeId: '', trackingTrackIdInput: 'target_track_id' };
const cleanBase = (value: string) => value.trim().replace(/\/+$/, '');

function resolveTrackingMapping(workflow: any, mapping: Mapping): Mapping {
  if (mapping.trackingNodeId && mapping.trackingTrackIdInput) return mapping;
  const detected = Object.entries(workflow || {}).find(([, node]: [string, any]) => node?.class_type === 'MultiAIPersonTrackMasks');
  if (!detected) return mapping;
  return {
    ...mapping,
    trackingNodeId: mapping.trackingNodeId || detected[0],
    trackingTrackIdInput: mapping.trackingTrackIdInput || 'target_track_id'
  };
}

async function uploadComfy(base: string, file: File) {
  const form = new FormData(); form.append('image', file, file.name); form.append('type', 'input'); form.append('overwrite', 'true');
  const response = await fetch(base + '/upload/image', { method: 'POST', body: form });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.name) throw new Error(result.error?.message || result.error || 'ComfyUI não aceitou o arquivo. Verifique se o nó de vídeo suporta upload pela rota /upload/image.');
  return { name: result.name, subfolder: result.subfolder || '', type: result.type || 'input' };
}

function findOutputVideo(outputs: any): OutputVideo | null {
  const seen = new Set<any>();
  const visit = (value: any): OutputVideo | null => {
    if (!value || typeof value !== 'object' || seen.has(value)) return null;
    seen.add(value);
    if (typeof value.filename === 'string' && /\.(mp4|webm|mov|mkv)$/i.test(value.filename)) {
      return { filename: value.filename, subfolder: typeof value.subfolder === 'string' ? value.subfolder : '', type: typeof value.type === 'string' ? value.type : 'output', extension: value.filename.split('.').pop()?.toLowerCase() || 'mp4' };
    }
    if (Array.isArray(value)) { for (const child of value) { const found = visit(child); if (found) return found; } return null; }
    for (const [key, child] of Object.entries(value)) {
      if (['images', 'gifs', 'videos', 'output', 'outputs'].includes(key) || (child && typeof child === 'object')) { const found = visit(child); if (found) return found; }
    }
    return null;
  };
  return visit(outputs);
}

async function inspectVideoMetadata(blob: Blob) {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.preload = 'metadata'; video.muted = true; video.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Tempo limite ao ler os metadados do vídeo.')), 20000);
      const finish = (error?: Error) => { window.clearTimeout(timeout); video.onloadedmetadata = null; video.onerror = null; error ? reject(error) : resolve(); };
      video.onloadedmetadata = () => finish();
      video.onerror = () => finish(new Error('O arquivo não é um vídeo decodificável pelo navegador.'));
    });
    if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration) || video.duration <= 0) throw new Error('Metadados inválidos no vídeo.');
    return { width: video.videoWidth, height: video.videoHeight, duration: video.duration };
  } finally { video.pause(); video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); }
}

async function createFaceFramePreviews(source: File | string, count = 6) {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source);
  const video = document.createElement('video'); video.preload = 'auto'; video.muted = true; video.playsInline = true; video.crossOrigin = 'use-credentials'; video.src = url;
  try {
    await new Promise<void>((resolve, reject) => { const timer = window.setTimeout(() => reject(new Error('Tempo limite ao abrir o vídeo para selecionar o rosto.')), 20000); video.onloadedmetadata = () => { window.clearTimeout(timer); resolve(); }; video.onerror = () => { window.clearTimeout(timer); reject(new Error('Não foi possível gerar prévias deste vídeo no navegador.')); }; });
    const canvas = document.createElement('canvas'); const scale = Math.min(480 / video.videoWidth, 1); canvas.width = Math.max(1, Math.round(video.videoWidth * scale)); canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const previews: { time: number; dataUrl: string; width: number; height: number }[] = [];
    for (let index = 0; index < count; index++) {
      const time = Math.min(Math.max(0, video.duration * (index + 1) / (count + 1)), Math.max(0, video.duration - 0.05));
      await new Promise<void>((resolve, reject) => { const timer = window.setTimeout(() => reject(new Error('Tempo limite ao extrair um quadro do vídeo.')), 10000); video.onseeked = () => { window.clearTimeout(timer); resolve(); }; video.currentTime = time; });
      const context = canvas.getContext('2d'); if (!context) throw new Error('Canvas indisponível para pré-visualização.'); context.drawImage(video, 0, 0, canvas.width, canvas.height); previews.push({ time, dataUrl: canvas.toDataURL('image/jpeg', 0.78), width: canvas.width, height: canvas.height });
    }
    return previews;
  } finally { video.pause(); video.removeAttribute('src'); video.load(); if (typeof source !== 'string') URL.revokeObjectURL(url); }
}

async function assertFaceSwapNode(base: string, workflow: any, engine: FaceSwapEngine) {
  const names = Object.values(workflow || {}).map((node: any) => String(node?.class_type || '').toLowerCase());
  const match = engine === 'reactor'
    ? names.some(name => name.includes('reactor') && (name.includes('faceswap') || name.includes('face_swap')))
    : names.some(name => name.includes('facefusion'));
  if (!match) throw new Error(engine === 'reactor'
    ? 'O workflow não contém um nó ReActor Face Swap. Instale o custom node ReActor, reinicie o ComfyUI e importe um workflow com esse nó.'
    : 'O workflow não contém um nó FaceFusion. O FaceFusion standalone não é executado diretamente por esta integração; instale um custom node compatível com FaceFusion ou selecione ReActor.');
  const response = await fetch(base + '/object_info');
  if (!response.ok) throw new Error('Não foi possível verificar os nós instalados no ComfyUI.');
  const info = await response.json();
  const installed = Object.keys(info || {}).some(className => engine === 'reactor' ? className.toLowerCase().includes('reactor') && (className.toLowerCase().includes('faceswap') || className.toLowerCase().includes('face_swap')) : className.toLowerCase().includes('facefusion'));
  if (!installed) throw new Error('O nó ' + (engine === 'reactor' ? 'ReActor' : 'FaceFusion') + ' está no JSON, mas não aparece em /object_info. Instale o nó customizado e reinicie o ComfyUI.');
}

async function validateWorkflow(base: string, workflow: any, mapping: Mapping) {
  if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow) || !Object.keys(workflow).length) throw new Error('Workflow API vazio ou inválido.');
  const response = await fetch(base + '/object_info');
  if (!response.ok) throw new Error('ComfyUI não respondeu a /object_info (HTTP ' + response.status + ').');
  const info = await response.json();
  const checks: [string, string, boolean][] = [[mapping.videoNodeId, mapping.videoInput, true], [mapping.imageNodeId, mapping.imageInput, true], [mapping.promptNodeId, mapping.promptInput, false], [mapping.negativeNodeId, mapping.negativeInput, false], [mapping.trackingNodeId, mapping.trackingTrackIdInput, false]];
  for (const [id, name, required] of checks) {
    if (!id) { if (required) throw new Error('Mapeie os nós obrigatórios de vídeo e imagem de referência.'); continue; }
    const node = workflow[id];
    if (!node?.inputs || typeof node.class_type !== 'string') throw new Error('Nó ' + id + ' não existe no workflow API.');
    if (!(name in node.inputs)) throw new Error('O nó ' + id + ' não possui o input ' + name + '.');
    const definition = info[node.class_type];
    if (!definition) throw new Error('A classe ' + node.class_type + ' não está instalada no ComfyUI.');
    const declared = [...Object.keys(definition.input?.required || {}), ...Object.keys(definition.input?.optional || {})];
    if (declared.length && !declared.includes(name)) throw new Error('O input ' + name + ' não é declarado por ' + node.class_type + '.');
  }
  return Object.keys(workflow).length;
}

export default function CharacterReplacementPanel({ project, characters, videos, onNotice, onRefresh }: Props) {
  const [settings, setSettings] = useState<any>(null);
  const [mapping, setMapping] = useState<Mapping>(initialMapping);
  const [replacementMode, setReplacementMode] = useState<ReplacementMode>('full-character');
  const [faceSwapEngine, setFaceSwapEngine] = useState<FaceSwapEngine>('reactor');
  const [faceFusionStatus, setFaceFusionStatus] = useState<any>(null);
  const [faceFusionProvider, setFaceFusionProvider] = useState('auto');
  const [faceFusionSelector, setFaceFusionSelector] = useState('reference');
  const [faceFusionPreviews, setFaceFusionPreviews] = useState<{ time: number; dataUrl: string }[]>([]);
  const [faceFusionFrameNumber, setFaceFusionFrameNumber] = useState(0);
  const [faceFusionFps, setFaceFusionFps] = useState('30');
  const [faceFusionFacePosition, setFaceFusionFacePosition] = useState('0');
  const [faceFusionFaceOrder, setFaceFusionFaceOrder] = useState('left-right');
  const [faceFusionMultiIdentity, setFaceFusionMultiIdentity] = useState(false);
  const [faceFusionCastMappings, setFaceFusionCastMappings] = useState<{ id: string; name: string; file: File | null; facePosition: string }[]>([]);
  const [faceFusionSourceObjectId, setFaceFusionSourceObjectId] = useState('');
  const [faceFusionFaces, setFaceFusionFaces] = useState<any[]>([]);
  const [faceFusionAnalyzing, setFaceFusionAnalyzing] = useState(false);
  const [faceFusionJobId, setFaceFusionJobId] = useState('');
  const [sourceVideoId, setSourceVideoId] = useState('');
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [referenceFile, setReferenceFile] = useState<File | null>(null);
  const [referenceCharacterId, setReferenceCharacterId] = useState('');
  const [prompt, setPrompt] = useState('Replace the selected person in the source video with the character from the reference image. Preserve the original action, body motion, pose, facial expression, camera movement, framing, scene, lighting, shadows, occlusions and temporal consistency. Keep the replacement identity, face, hairstyle, body proportions and clothing consistent across every frame. Do not alter the background or other people.');
  const [negativePrompt, setNegativePrompt] = useState('identity drift, face flicker, changing clothes, extra limbs, deformed hands, duplicate person, background changes, ghosting, temporal artifacts, blur');
  const [target, setTarget] = useState<'all' | 'first' | 'manual'>('first');
  const [manualTrackId, setManualTrackId] = useState('1');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [resultUrl, setResultUrl] = useState('');
  const [resultVideo, setResultVideo] = useState<GeneratedVideo | null>(null);
  const lock = useRef(false);

  const selectedVideo = videos.find(video => video.id === sourceVideoId);
  const selectedCharacter = characters.find(character => character.id === referenceCharacterId);

  useEffect(() => {
    if (replacementMode !== 'face-only' || faceSwapEngine !== 'facefusion') return;
    let alive = true;
    void fetch('/api/facefusion/status', { credentials: 'same-origin' }).then(async response => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Falha ao consultar FaceFusion.');
      if (alive) setFaceFusionStatus(data);
    }).catch(error => { if (alive) setFaceFusionStatus({ installed: false, ready: false, diagnostic: error.message }); });
    return () => { alive = false; };
  }, [replacementMode, faceSwapEngine]);

  useEffect(() => {
    if (replacementMode !== 'face-only' || faceSwapEngine !== 'facefusion' || (!sourceFile && !selectedVideo?.url)) { setFaceFusionPreviews([]); setFaceFusionFrameNumber(0); setFaceFusionFaces([]); setFaceFusionSourceObjectId(''); return; }
    let alive = true;
    void createFaceFramePreviews(sourceFile || selectedVideo!.url!).then(previews => { if (alive) { setFaceFusionPreviews(previews); setFaceFusionFrameNumber(Math.round(previews[0].time * Math.max(1, Number(faceFusionFps) || 30))); setFaceFusionFaces([]); setFaceFusionSourceObjectId(''); } }).catch(error => { if (alive) onNotice('Prévia para seleção manual: ' + (error instanceof Error ? error.message : String(error))); });
    return () => { alive = false; };
  }, [replacementMode, faceSwapEngine, sourceFile, selectedVideo?.url]);

  const ensureFaceFusionSourceUpload = async () => {
    if (faceFusionSourceObjectId) return faceFusionSourceObjectId;
    const file = sourceFile || (selectedVideo?.url ? await (async () => {
      const response = await fetch(selectedVideo.url!, { credentials: 'same-origin' });
      if (!response.ok) throw new Error('Não foi possível carregar o vídeo selecionado.');
      return new File([await response.blob()], selectedVideo.title.replace(/[^a-z0-9._-]/gi, '_') + '.mp4', { type: 'video/mp4' });
    })() : null);
    if (!file) throw new Error('Selecione primeiro um vídeo para analisar.');
    const objectId = makeId();
    const filename = 'facefusion-analysis-' + file.name.replace(/[^a-z0-9._-]/gi, '_');
    const response = await fetch('/api/storage/objects/' + objectId + '?projectId=' + encodeURIComponent(project.id) + '&filename=' + encodeURIComponent(filename), { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': file.type || 'video/mp4' }, body: file });
    if (!response.ok) throw new Error('Não foi possível enviar o vídeo para análise facial (HTTP ' + response.status + ').');
    setFaceFusionSourceObjectId(objectId);
    return objectId;
  };

  const analyzeSelectedFaceFrame = async () => {
    if (faceFusionAnalyzing) return;
    setFaceFusionAnalyzing(true);
    try {
      const sourceObjectId = await ensureFaceFusionSourceUpload();
      const response = await fetch('/api/facefusion/analyze-frame', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: project.id, sourceObjectId, frameNumber: faceFusionFrameNumber, faceSelectorOrder: faceFusionFaceOrder }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.analysis) throw new Error(data.error || 'Falha ao detectar rostos.');
      setFaceFusionFaces(data.analysis.faces || []);
      if (!data.analysis.faces?.length) onNotice('Nenhum rosto detectado neste quadro. Escolha outro quadro ou ajuste a ordenação.');
    } catch (error) { onNotice('Análise facial: ' + (error instanceof Error ? error.message : String(error))); }
    finally { setFaceFusionAnalyzing(false); }
  };

  const cancelFaceFusion = async () => {
    if (!faceFusionJobId) return;
    try {
      await fetch('/api/facefusion/jobs/' + encodeURIComponent(faceFusionJobId), { method: 'DELETE', credentials: 'same-origin' });
      setProgress('Solicitação de cancelamento enviada ao FaceFusion…');
    } catch (error) { onNotice('Não foi possível cancelar o FaceFusion: ' + (error instanceof Error ? error.message : String(error))); }
  };

  useEffect(() => {
    let alive = true;
    void db.comfySettings.get('default').then(value => {
      if (!alive || !value) return;
      setSettings(value);
      const stored = value.characterReplacementMapping;
      if (stored) setMapping({ ...initialMapping, ...stored });
    });
    return () => { alive = false; };
  }, [project.id]);

  const saveWorkflow = async () => {
    const current = await db.comfySettings.get('default');
    if (!current) { onNotice('Configure primeiro a URL do ComfyUI no painel Sistema → ComfyUI.'); return; }
    const next = { ...current, characterReplacementWorkflowJson: String(settings?.characterReplacementWorkflowJson || ''), characterReplacementMapping: mapping };
    await db.comfySettings.put(next as any); setSettings(next);
    onNotice('Workflow e mapeamento de substituição salvos nas configurações locais do ComfyUI.');
  };

  const validateSetup = async () => {
    try {
      const current = await db.comfySettings.get('default');
      const base = cleanBase(String(current?.baseUrl || settings?.baseUrl || ''));
      const raw = String(current?.characterReplacementWorkflowJson || settings?.characterReplacementWorkflowJson || '');
      if (!base) throw new Error('Configure a URL do ComfyUI.');
      const workflow = JSON.parse(raw);
      const effectiveMapping = replacementMode === 'full-character' ? resolveTrackingMapping(workflow, mapping) : { ...mapping, trackingNodeId: '', trackingTrackIdInput: '' };
      const count = await validateWorkflow(base, workflow, effectiveMapping);
      if (replacementMode === 'face-only') await assertFaceSwapNode(base, workflow, faceSwapEngine);
      if (effectiveMapping.trackingNodeId && !mapping.trackingNodeId) setMapping(effectiveMapping);
      onNotice('Workflow validado: ' + count + ' nós. ' + (replacementMode === 'face-only' ? 'Nó ' + (faceSwapEngine === 'reactor' ? 'ReActor' : 'FaceFusion') + ' detectado.' : (effectiveMapping.trackingNodeId ? 'Nó MultiAI Person Tracking detectado automaticamente.' : '')) + ' A validação estrutural não garante a qualidade temporal do modelo.');
    } catch (error) { onNotice('Validação do workflow falhou: ' + (error instanceof Error ? error.message : String(error))); }
  };

  const run = async () => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setResultUrl(''); setResultVideo(null);
    let runId = '';
    try {
      const current: any = await db.comfySettings.get('default');
      const base = cleanBase(String(current?.baseUrl || settings?.baseUrl || ''));
      const workflowJson = String(current?.characterReplacementWorkflowJson || settings?.characterReplacementWorkflowJson || '');
      const standaloneFaceFusion = replacementMode === 'face-only' && faceSwapEngine === 'facefusion';
      if (!standaloneFaceFusion && (!base || !workflowJson.trim())) throw new Error('Configure o ComfyUI e importe um workflow API de substituição de personagens.');
      const source = sourceFile || (selectedVideo?.url ? await (async () => { const response = await fetch(selectedVideo.url!, { credentials: 'same-origin' }); if (!response.ok) throw new Error('Não foi possível carregar o vídeo selecionado.'); return new File([await response.blob()], selectedVideo.title.replace(/[^a-z0-9._-]/gi, '_') + '.mp4', { type: 'video/mp4' }); })() : null);
      if (!source) throw new Error('Envie um vídeo ou selecione um vídeo pronto do projeto.');
      const multiCast = standaloneFaceFusion && faceFusionMultiIdentity;
      const reference = referenceFile || (selectedCharacter?.referenceImage ? await (async () => { const response = await fetch(selectedCharacter.referenceImage!); if (!response.ok) throw new Error('Não foi possível carregar a referência do personagem.'); return new File([await response.blob()], 'character-reference.png', { type: 'image/png' }); })() : null);
      if (!reference && !multiCast) throw new Error('Envie uma foto de referência ou selecione um personagem cadastrado que tenha imagem.');
      if (multiCast && (faceFusionCastMappings.length < 2 || faceFusionCastMappings.length > 8)) throw new Error('Cadastre de 2 a 8 identidades para a substituição múltipla.');
      if (multiCast && faceFusionCastMappings.some(item => !item.file || !item.name.trim() || !/^\\d+$/.test(item.facePosition))) throw new Error('Cada identidade precisa de nome, foto de referência e índice de rosto válido.');
      if (multiCast && (!faceFusionFaces.length || faceFusionCastMappings.some(item => Number(item.facePosition) >= faceFusionFaces.length))) throw new Error('Detecte os rostos no quadro selecionado e associe cada identidade a um rosto realmente detectado.');
      if (multiCast && new Set(faceFusionCastMappings.map(item => Number(item.facePosition))).size !== faceFusionCastMappings.length) throw new Error('Cada identidade precisa apontar para um rosto de destino diferente.');
      if (source.size > 250 * 1024 * 1024) throw new Error('Vídeo limitado a 250 MiB.');
      if (reference && reference.size > 30 * 1024 * 1024) throw new Error('Imagem de referência limitada a 30 MiB.');
      if (multiCast && faceFusionCastMappings.some(item => (item.file?.size || 0) > 30 * 1024 * 1024 || !item.file?.type.startsWith('image/'))) throw new Error('Cada referência precisa ser uma imagem de até 30 MiB.');
      if (!source.type.startsWith('video/')) throw new Error('O arquivo de origem precisa ser um vídeo.');
      if (reference && !reference.type.startsWith('image/')) throw new Error('A referência precisa ser uma imagem.');
      setProgress('Analisando resolução e duração do vídeo de origem…');
      const sourceMetadata = await inspectVideoMetadata(source);
      if (standaloneFaceFusion) {
        const uploadProjectFile = async (file: File, prefix: string) => {
          const id = makeId();
          const filename = prefix + '-' + file.name.replace(/[^a-z0-9._-]/gi, '_');
          const url = '/api/storage/objects/' + id + '?projectId=' + encodeURIComponent(project.id) + '&filename=' + encodeURIComponent(filename);
          const response = await fetch(url, { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file });
          if (!response.ok) throw new Error('Falha ao enviar ' + filename + ' para o armazenamento Node (HTTP ' + response.status + ').');
          return id;
        };
        if (multiCast) {
          setProgress('Preparando substituição de múltiplas identidades…');
          let currentSourceObjectId = faceFusionSourceObjectId || await uploadProjectFile(source, 'facefusion-source');
          const originalSourceObjectId = currentSourceObjectId;
          const referenceObjectIds: string[] = [];
          let completedJob: any = null;
          let lastJobId = '';
          try {
            for (let index = 0; index < faceFusionCastMappings.length; index++) {
              const mappingItem = faceFusionCastMappings[index];
              if (!mappingItem.file) throw new Error('A foto de referência da identidade ' + mappingItem.name + ' não foi selecionada.');
              setProgress('Identidade ' + (index + 1) + '/' + faceFusionCastMappings.length + ' · enviando referência de ' + mappingItem.name + '…');
              const referenceObjectId = await uploadProjectFile(mappingItem.file, 'facefusion-cast-' + (index + 1));
              referenceObjectIds.push(referenceObjectId);
              const submitted = await fetch('/api/facefusion/jobs', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: project.id, sourceObjectId: currentSourceObjectId, referenceObjectId, executionProvider: faceFusionProvider, faceSelectorMode: 'reference', faceSelectorOrder: faceFusionFaceOrder, referenceFrameNumber: faceFusionFrameNumber, referenceFacePosition: Number(mappingItem.facePosition), cleanupInputObjects: false }) });
              const submittedData = await submitted.json().catch(() => ({}));
              if (!submitted.ok || !submittedData.job?.id) throw new Error(submittedData.error || 'Backend não aceitou a etapa ' + mappingItem.name + '.');
              lastJobId = String(submittedData.job.id);
              setFaceFusionJobId(lastJobId);
              await recordProjectEvent({ id: makeId(), projectId: project.id, type: 'video.face_swap.identity_queued', title: 'Troca facial de identidade enviada', description: mappingItem.name + ' · etapa ' + (index + 1) + '/' + faceFusionCastMappings.length, entityId: lastJobId, entityType: 'faceFusionJob', createdAt: now(), metadata: { engine: 'FaceFusion', identityName: mappingItem.name, facePosition: Number(mappingItem.facePosition), referenceFrameNumber: faceFusionFrameNumber, faceSelectorOrder: faceFusionFaceOrder } });
              await syncProjectSnapshot(project.id);
              completedJob = null;
              for (let attempt = 0; attempt < 3600; attempt++) {
                await new Promise(resolve => window.setTimeout(resolve, 2000));
                const response = await fetch('/api/facefusion/jobs/' + encodeURIComponent(lastJobId), { credentials: 'same-origin' });
                const data = await response.json().catch(() => ({}));
                if (!response.ok || !data.job) throw new Error(data.error || 'Falha ao consultar a etapa FaceFusion de ' + mappingItem.name + '.');
                completedJob = data.job;
                setProgress('FaceFusion · ' + mappingItem.name + ' · ' + String(completedJob.stage || 'Processando') + ' · ' + Number(completedJob.progress || 0) + '%');
                if (completedJob.status === 'failed') throw new Error(completedJob.error || 'FaceFusion falhou na identidade ' + mappingItem.name + '.');
                if (completedJob.status === 'cancelled') throw new Error('Processamento FaceFusion cancelado.');
                if (completedJob.status === 'succeeded') break;
              }
              if (completedJob?.status !== 'succeeded' || !completedJob.asset?.id || !completedJob.asset?.sourceUrl) throw new Error('FaceFusion não concluiu a etapa da identidade ' + mappingItem.name + '.');
              currentSourceObjectId = completedJob.asset.id;
              await fetch('/api/storage/objects/' + encodeURIComponent(referenceObjectId) + '?projectId=' + encodeURIComponent(project.id), { method: 'DELETE', credentials: 'same-origin' }).catch(() => null);
            }
            setFaceFusionJobId('');
            setProgress('Validando o vídeo com todas as identidades substituídas…');
            const asset = completedJob.asset;
            const outputResponse = await fetch(asset.sourceUrl, { credentials: 'same-origin' });
            if (!outputResponse.ok) throw new Error('Não foi possível carregar o resultado final FaceFusion.');
            const blob = await outputResponse.blob();
            if (!blob.size || blob.size > 250 * 1024 * 1024) throw new Error('O resultado FaceFusion está vazio ou excede 250 MiB.');
            const resultMetadata = await inspectVideoMetadata(blob);
            if (resultMetadata.width !== sourceMetadata.width || resultMetadata.height !== sourceMetadata.height) throw new Error('Controle de qualidade: a resolução de saída difere da origem.');
            const durationTolerance = Math.max(1, sourceMetadata.duration * 0.02);
            if (Math.abs(resultMetadata.duration - sourceMetadata.duration) > durationTolerance) throw new Error('Controle de qualidade: a duração de saída difere da origem.');
            const names = faceFusionCastMappings.map(item => item.name.trim()).join(', ');
            const record: GeneratedVideo = { id: asset.id, projectId: project.id, sceneId: selectedVideo?.sceneId, title: 'Elenco substituído — ' + (selectedVideo?.title || source.name), provider: 'FaceFusion · Multi-identidade', status: 'ready', durationSeconds: selectedVideo?.durationSeconds, url: asset.sourceUrl, createdAt: now() };
            await db.videos.add(record);
            await db.generatedAssets.add({ id: asset.id, projectId: project.id, runId: lastJobId, filename: asset.filename, mimeType: asset.mimeType, size: asset.size, providerId: 'local', status: 'available', sourceUrl: asset.sourceUrl, createdAt: now() });
            await recordProjectEvent({ id: makeId(), projectId: project.id, type: 'video.face_swap.multi_identity.completed', title: 'Vídeo com múltiplas identidades salvo', description: record.title + ' · ' + names + ' · ' + blob.size + ' bytes', entityId: asset.id, entityType: 'video', createdAt: now(), metadata: { engine: 'facefusion-standalone', executionProvider: completedJob.executionProvider, identities: faceFusionCastMappings.map(item => ({ name: item.name.trim(), facePosition: Number(item.facePosition) })), referenceFrameNumber: faceFusionFrameNumber, faceSelectorOrder: faceFusionFaceOrder } });
            await syncProjectSnapshot(project.id); setResultUrl(asset.sourceUrl); setResultVideo(record); await onRefresh();
            onNotice('Substituição de ' + faceFusionCastMappings.length + ' identidades concluída em etapas sequenciais. O vídeo original foi preservado.');
          } finally {
            await Promise.all([originalSourceObjectId, ...referenceObjectIds].map(id => fetch('/api/storage/objects/' + encodeURIComponent(id) + '?projectId=' + encodeURIComponent(project.id), { method: 'DELETE', credentials: 'same-origin' }).catch(() => null)));
            setFaceFusionSourceObjectId('');
            setFaceFusionJobId('');
          }
          return;
        }
        if (!reference) throw new Error('A foto de referência não foi informada.');
        setProgress('Enviando vídeo e foto de referência ao backend seguro…');
        const sourceObjectId = faceFusionSourceObjectId || await uploadProjectFile(source, 'facefusion-source');
        const referenceObjectId = await uploadProjectFile(reference, 'facefusion-reference');
        const submitted = await fetch('/api/facefusion/jobs', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: project.id, sourceObjectId, referenceObjectId, executionProvider: faceFusionProvider, faceSelectorMode: faceFusionSelector, faceSelectorOrder: faceFusionFaceOrder, referenceFrameNumber: faceFusionFrameNumber, referenceFacePosition: Number(faceFusionFacePosition), cleanupInputObjects: true }) });
        const submittedData = await submitted.json().catch(() => ({}));
        if (!submitted.ok || !submittedData.job?.id) {
          await Promise.all([sourceObjectId, referenceObjectId].map(id => fetch('/api/storage/objects/' + encodeURIComponent(id) + '?projectId=' + encodeURIComponent(project.id), { method: 'DELETE', credentials: 'same-origin' }).catch(() => null)));
          throw new Error(submittedData.error || 'Backend não aceitou o job FaceFusion.');
        }
        const jobId = String(submittedData.job.id);
        setFaceFusionJobId(jobId);
        await recordProjectEvent({ id: makeId(), projectId: project.id, type: 'video.face_swap.queued', title: 'Troca facial enviada ao FaceFusion standalone', description: 'Job ' + jobId, entityId: jobId, entityType: 'faceFusionJob', createdAt: now(), metadata: { engine: 'FaceFusion', executionProvider: faceFusionProvider, faceSelectorMode: faceFusionSelector, referenceFrameNumber: faceFusionFrameNumber, referenceFacePosition: Number(faceFusionFacePosition), faceSelectorOrder: faceFusionFaceOrder } });
        await syncProjectSnapshot(project.id);
        let completedJob: any = null;
        for (let attempt = 0; attempt < 3600; attempt++) {
          await new Promise(resolve => window.setTimeout(resolve, 2000));
          const response = await fetch('/api/facefusion/jobs/' + encodeURIComponent(jobId), { credentials: 'same-origin' });
          const data = await response.json().catch(() => ({}));
          if (!response.ok || !data.job) throw new Error(data.error || 'Falha ao consultar job FaceFusion.');
          completedJob = data.job;
          setProgress('FaceFusion · ' + String(completedJob.stage || 'Processando') + ' · ' + Number(completedJob.progress || 0) + '%');
          if (completedJob.status === 'failed') throw new Error(completedJob.error || 'FaceFusion falhou.');
          if (completedJob.status === 'cancelled') throw new Error('Processamento FaceFusion cancelado.');
          if (completedJob.status === 'succeeded') break;
        }
        setFaceFusionJobId('');
        if (completedJob?.status !== 'succeeded' || !completedJob.asset?.id || !completedJob.asset?.sourceUrl) throw new Error('FaceFusion não concluiu o vídeo dentro do tempo limite.');
        setProgress('Validando vídeo de saída e registrando na biblioteca do projeto…');
        const outputResponse = await fetch(completedJob.asset.sourceUrl, { credentials: 'same-origin' });
        if (!outputResponse.ok) throw new Error('Não foi possível baixar o resultado FaceFusion do armazenamento Node.');
        const blob = await outputResponse.blob();
        if (!blob.size || blob.size > 250 * 1024 * 1024) throw new Error('O resultado FaceFusion está vazio ou excede 250 MiB.');
        const resultMetadata = await inspectVideoMetadata(blob);
        if (resultMetadata.width !== sourceMetadata.width || resultMetadata.height !== sourceMetadata.height) throw new Error('Controle de qualidade: a resolução de saída difere da origem.');
        const durationTolerance = Math.max(1, sourceMetadata.duration * 0.02);
        if (Math.abs(resultMetadata.duration - sourceMetadata.duration) > durationTolerance) throw new Error('Controle de qualidade: a duração de saída difere da origem.');
        const asset = completedJob.asset;
        const record: GeneratedVideo = { id: asset.id, projectId: project.id, sceneId: selectedVideo?.sceneId, title: 'Troca facial — ' + (selectedVideo?.title || source.name), provider: 'FaceFusion · Standalone', status: 'ready', durationSeconds: selectedVideo?.durationSeconds, url: asset.sourceUrl, createdAt: now() };
        await db.videos.add(record);
        await db.generatedAssets.add({ id: asset.id, projectId: project.id, runId: jobId, filename: asset.filename, mimeType: asset.mimeType, size: asset.size, providerId: 'local', status: 'available', sourceUrl: asset.sourceUrl, createdAt: now() });
        await recordProjectEvent({ id: makeId(), projectId: project.id, type: 'video.face_swap.completed', title: 'Vídeo com troca facial FaceFusion salvo', description: record.title + ' · ' + blob.size + ' bytes', entityId: asset.id, entityType: 'video', createdAt: now(), metadata: { replacementMode, faceSwapEngine: 'facefusion-standalone', executionProvider: completedJob.executionProvider, faceSelectorMode: faceFusionSelector } });
        await syncProjectSnapshot(project.id); setResultUrl(asset.sourceUrl); setResultVideo(record); await onRefresh();
        onNotice('Troca facial concluída pelo FaceFusion standalone. O vídeo original foi preservado e o novo resultado foi salvo no projeto.');
        return;
      }
      const workflow = JSON.parse(workflowJson);
      const effectiveMapping = replacementMode === 'full-character' ? resolveTrackingMapping(workflow, mapping) : { ...mapping, trackingNodeId: '', trackingTrackIdInput: '' };
      setProgress('Validando workflow e nós instalados no ComfyUI…');
      await validateWorkflow(base, workflow, effectiveMapping);
      if (replacementMode === 'face-only') await assertFaceSwapNode(base, workflow, faceSwapEngine);
      if (effectiveMapping.trackingNodeId && !mapping.trackingNodeId) setMapping(effectiveMapping);
      const patch = (nodeId: string, inputName: string, value: unknown, required: boolean) => {
        if (!nodeId) { if (required) throw new Error('Mapeie o nó de entrada ' + inputName + '.'); return; }
        const node = workflow[nodeId];
        if (!node?.inputs || !(inputName in node.inputs)) throw new Error('Mapeamento inválido: nó ' + nodeId + ' sem input ' + inputName + '.');
        node.inputs[inputName] = value;
      };
      const uploadedInputValue = (nodeId: string, inputName: string, upload: { name: string; subfolder: string; type: string }) => {
        const currentValue = workflow[nodeId]?.inputs?.[inputName];
        return typeof currentValue === 'string' ? (upload.subfolder ? upload.subfolder + '/' : '') + upload.name : upload;
      };
      if (!reference) throw new Error('Selecione uma imagem de referência para o workflow ComfyUI.');
      setProgress('Enviando vídeo e fotografia de referência ao ComfyUI…');
      const uploadedVideo = await uploadComfy(base, source);
      const uploadedImage = await uploadComfy(base, reference);
      patch(mapping.videoNodeId, mapping.videoInput, uploadedInputValue(mapping.videoNodeId, mapping.videoInput, uploadedVideo), true);
      patch(mapping.imageNodeId, mapping.imageInput, uploadedInputValue(mapping.imageNodeId, mapping.imageInput, uploadedImage), true);
      if (replacementMode === 'full-character' && effectiveMapping.trackingNodeId) {
        const selectedTrackId = target === 'all' ? -1 : target === 'first' ? 1 : Number.parseInt(manualTrackId, 10);
        if (target === 'manual' && (!Number.isInteger(selectedTrackId) || selectedTrackId < 1)) throw new Error('Informe um ID de rastreamento válido (1 ou maior).');
        patch(effectiveMapping.trackingNodeId, effectiveMapping.trackingTrackIdInput, selectedTrackId, false);
      }
      const targetInstruction = replacementMode === 'face-only'
        ? 'FACE-ONLY SWAP: replace only the visible face identity using the selected face-swap node. Preserve original head shape, hair, body, clothing, pose, expressions, camera, scene and all other people. Do not replace the body or alter the background.'
        : target === 'all'
        ? 'Use distinct identities from the reference image and map each one to its matching subject in the source video. Preserve one-to-one identity correspondence; never clone a single identity onto every subject. The workflow must support multi-subject reference mapping.'
        : target === 'first'
          ? 'Replace only the primary detected character with the supplied reference identity; preserve every other person.'
          : 'Replace only the person identified in the user instructions with the supplied reference identity; preserve every other person.';
      patch(mapping.promptNodeId, mapping.promptInput, targetInstruction + '\\n' + prompt.trim(), false);
      patch(mapping.negativeNodeId, mapping.negativeInput, negativePrompt.trim(), false);
      const queuedResponse = await fetch(base + '/prompt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: workflow, client_id: 'multiai-character-replacement-' + makeId() }) });
      const queued = await queuedResponse.json().catch(() => ({}));
      if (!queuedResponse.ok || !queued.prompt_id) throw new Error(queued.error?.message || 'ComfyUI não aceitou o workflow.');
      const promptId = String(queued.prompt_id);
      runId = makeId(); const created = now();
      await db.comfyRuns.add({ id: runId, projectId: project.id, promptId, workflowName: replacementMode === 'face-only' ? 'Troca facial · ' + faceSwapEngine : 'Substituição de personagens', status: 'queued', createdAt: created, updatedAt: created, outputs: [], workflowSnapshot: JSON.stringify(workflow), promptText: prompt });
      await recordProjectEvent({ id: makeId(), projectId: project.id, type: 'video.character_replacement.queued', title: replacementMode === 'face-only' ? 'Troca facial enviada ao ComfyUI' : 'Substituição de personagens enviada ao ComfyUI', description: 'Job ' + promptId, entityId: promptId, entityType: 'comfyRun', createdAt: created });
      await syncProjectSnapshot(project.id);
      let history: any = null, output: OutputVideo | null = null;
      for (let attempt = 0; attempt < 360; attempt++) {
        setProgress('ComfyUI processando a substituição temporal · ' + (attempt * 2) + ' s');
        await new Promise(resolve => window.setTimeout(resolve, 2000));
        const response = await fetch(base + '/history/' + encodeURIComponent(promptId));
        if (!response.ok) throw new Error('Falha ao consultar histórico do ComfyUI (HTTP ' + response.status + ').');
        const data = await response.json(); history = data[promptId] || data;
        const status = String(history?.status?.status_str || '').toLowerCase();
        if (status !== 'error') await db.comfyRuns.update(runId, { status: 'running', updatedAt: now() });
        if (status === 'error' || history?.status?.messages?.some((message: any) => JSON.stringify(message).includes('execution_error'))) throw new Error('Workflow falhou: ' + JSON.stringify(history.status.messages || []).slice(0, 1600));
        output = findOutputVideo(history?.outputs);
        if (output) break;
        if (status === 'success' || status === 'completed') break;
      }
      if (!output) throw new Error('O workflow terminou sem publicar um arquivo de vídeo. Verifique o nó de saída e os codecs; imagens isoladas não são resultado final.');
      setProgress('Baixando e validando o vídeo substituído…');
      const view = new URL(base + '/view'); view.searchParams.set('filename', output.filename); view.searchParams.set('subfolder', output.subfolder); view.searchParams.set('type', output.type);
      const rendered = await fetch(view.toString());
      if (!rendered.ok) throw new Error('Não foi possível baixar o vídeo de saída do ComfyUI.');
      const blob = await rendered.blob();
      if (!blob.size || blob.size > 250 * 1024 * 1024) throw new Error('O resultado está vazio ou excede 250 MiB.');
      const resultMetadata = await inspectVideoMetadata(blob);
      if (resultMetadata.width !== sourceMetadata.width || resultMetadata.height !== sourceMetadata.height) throw new Error('Controle de qualidade: o vídeo de saída (' + resultMetadata.width + ' × ' + resultMetadata.height + ') difere da resolução de origem (' + sourceMetadata.width + ' × ' + sourceMetadata.height + '). Ajuste o workflow.');
      const durationTolerance = Math.max(1, sourceMetadata.duration * 0.02);
      if (Math.abs(resultMetadata.duration - sourceMetadata.duration) > durationTolerance) throw new Error('Controle de qualidade: a duração de saída (' + resultMetadata.duration.toFixed(2) + ' s) difere da origem (' + sourceMetadata.duration.toFixed(2) + ' s). Ajuste FPS, frame count e trim do workflow.');
      const mimeType = blob.type.startsWith('video/') ? blob.type : ({ mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska' } as Record<string, string>)[output.extension] || 'application/octet-stream';
      const id = makeId();
      const extension = output.extension;
      const filename = (replacementMode === 'face-only' ? 'face-swap-' : 'character-replacement-') + (selectedVideo?.title || source.name).replace(/\.[^.]+$/, '').replace(/[^a-z0-9._-]/gi, '_') + '.' + extension;
      const sourceUrl = '/api/storage/objects/' + id + '?projectId=' + encodeURIComponent(project.id) + '&filename=' + encodeURIComponent(filename);
      const stored = await fetch(sourceUrl, { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': mimeType }, body: blob });
      if (!stored.ok) throw new Error('Falha ao salvar o resultado no armazenamento Node (HTTP ' + stored.status + ').');
      const record: GeneratedVideo = { id, projectId: project.id, sceneId: selectedVideo?.sceneId, title: (replacementMode === 'face-only' ? 'Troca facial — ' : 'Personagens substituídos — ') + (selectedVideo?.title || source.name), provider: replacementMode === 'face-only' ? 'ComfyUI · ' + (faceSwapEngine === 'reactor' ? 'ReActor Face Swap' : 'FaceFusion Node') : 'ComfyUI · Character Replacement', status: 'ready', durationSeconds: selectedVideo?.durationSeconds, url: sourceUrl, createdAt: now() };
      await db.videos.add(record);
      await db.generatedAssets.add({ id, projectId: project.id, runId: String(queued.prompt_id), filename, mimeType, size: blob.size, providerId: 'local', status: 'available', sourceUrl, createdAt: now() });
      await db.comfyRuns.update(runId, { status: 'completed', outputs: [sourceUrl], updatedAt: now() });
      await recordProjectEvent({ id: makeId(), projectId: project.id, type: replacementMode === 'face-only' ? 'video.face_swap.completed' : 'video.character_replacement.completed', title: replacementMode === 'face-only' ? 'Vídeo com troca facial salvo' : 'Vídeo com personagens substituídos salvo', description: record.title + ' · ' + blob.size + ' bytes', entityId: id, entityType: 'video', createdAt: now(), metadata: { replacementMode, faceSwapEngine: replacementMode === 'face-only' ? faceSwapEngine : null, target, referenceCharacterId: selectedCharacter?.id || null, referenceCharacterName: selectedCharacter?.name || null } });
      await syncProjectSnapshot(project.id); setResultUrl(sourceUrl); setResultVideo(record); await onRefresh();
      onNotice((replacementMode === 'face-only' ? 'Troca facial' : 'Substituição de personagens') + ' concluída pelo workflow ComfyUI. O vídeo original foi preservado e o novo resultado foi salvo no projeto.');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (runId) await db.comfyRuns.update(runId, { status: 'failed', error: message, updatedAt: now() }).catch(() => {});
      onNotice('Substituição de personagens falhou: ' + message);
    } finally { setFaceFusionJobId(''); lock.current = false; setBusy(false); setProgress(''); }
  };

  return <section className="planner-panel" style={{ display: 'grid', gap: 12 }}>
    <div><h2 style={{ margin: 0 }}>Substituir personagens do vídeo</h2><p>Escolha entre substituição integral do personagem (corpo e identidade) ou somente troca facial. A troca facial pode usar ReActor no ComfyUI ou FaceFusion standalone no backend Node.js. O vídeo original nunca é sobrescrito.</p></div>
    <label style={field}>Tipo de substituição<select style={input} value={replacementMode} onChange={event => { const mode = event.target.value as ReplacementMode; setReplacementMode(mode); setPrompt(mode === 'face-only' ? 'Replace only the face identity from the reference image. Preserve the original head shape, hair, body, clothing, pose, expression, lighting, camera movement, background and every other person. Keep the face stable across all frames.' : 'Replace the selected person in the source video with the character from the reference image. Preserve the original action, body motion, pose, facial expression, camera movement, framing, scene, lighting, shadows, occlusions and temporal consistency. Keep the replacement identity, face, hairstyle, body proportions and clothing consistent across every frame. Do not alter the background or other people.'); }}><option value="full-character">Personagem completo · Wan2.2 Animate / workflow de vídeo</option><option value="face-only">Somente rosto · Face Swap</option></select></label>
    {replacementMode === 'face-only' && <div style={{ border: '1px solid var(--border,#444)', borderRadius: 8, padding: 10, display: 'grid', gap: 8 }}>
      {faceSwapEngine === 'facefusion' && <div style={{ display: 'grid', gap: 8, padding: 9, borderRadius: 8, background: 'var(--surface,#202020)' }}>
        <strong>FaceFusion standalone · diagnóstico do backend</strong>
        <div>{faceFusionStatus?.installed ? (faceFusionStatus.ready ? 'Instalado e pronto' : 'Instalado, mas sem runtime ONNX válido') : 'Não detectado neste computador'}</div>
        {faceFusionStatus?.version && <small>{faceFusionStatus.version}</small>}
        <small>GPU: {faceFusionStatus?.gpu?.available ? (faceFusionStatus.gpu.devices?.length ? faceFusionStatus.gpu.devices.map((device: any) => device.name).join(', ') : 'Acelerador disponível via ONNX Runtime.') : 'Nenhum acelerador ONNX detectado; execução em CPU disponível se configurada.'}</small>
        <small>Provedores: {(faceFusionStatus?.executionProviders || ['auto']).join(', ')}</small>
        {faceFusionStatus?.diagnostic && <small>{faceFusionStatus.diagnostic}</small>}
        <label style={field}>Aceleração<select style={input} value={faceFusionProvider} onChange={event => setFaceFusionProvider(event.target.value)}>{['auto', ...(faceFusionStatus?.executionProviders || [])].filter((value,index,array)=>array.indexOf(value)===index).map(value=><option key={value} value={value}>{value.toUpperCase()}</option>)}</select></label>
        <label style={field}>Seleção do rosto no vídeo<select style={input} value={faceFusionSelector} onChange={event => setFaceFusionSelector(event.target.value)}><option value="reference">Correspondência com rosto de referência (recomendado)</option><option value="one">Um rosto selecionado</option><option value="many">Todos os rostos detectados</option></select></label>
        <div style={{ display: 'grid', gap: 8, padding: 9, border: '1px solid var(--border,#444)', borderRadius: 8 }}>
          <strong>Selecionar manualmente o rosto de destino</strong>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input type="checkbox" checked={faceFusionMultiIdentity} onChange={event => setFaceFusionMultiIdentity(event.target.checked)} /> Substituir várias identidades diferentes no mesmo vídeo</label>
          {faceFusionMultiIdentity && <div style={{ display: 'grid', gap: 8, padding: 8, border: '1px solid var(--border,#444)', borderRadius: 8 }}><strong>Mapeamento do elenco (2 a 8 pessoas)</strong><small>Cada linha associa uma foto a um índice facial detectado no quadro selecionado. As substituições serão executadas sequencialmente; escolha índices diferentes e verifique o resultado de cada pessoa.</small>{faceFusionCastMappings.map((item,index)=><div key={item.id} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))', gap: 6, alignItems: 'end' }}><label style={field}>Identidade<input style={input} value={item.name} onChange={event => setFaceFusionCastMappings(old => old.map(row => row.id === item.id ? { ...row, name: event.target.value } : row))} placeholder={'Pessoa ' + (index + 1)} /></label><label style={field}>Rosto de destino<select style={input} value={item.facePosition} onChange={event => setFaceFusionCastMappings(old => old.map(row => row.id === item.id ? { ...row, facePosition: event.target.value } : row))}>{Array.from({ length: faceFusionFaces.length || 5 }, (_,i) => i).map(position => <option key={position} value={String(position)}>Rosto #{position + 1} (índice {position})</option>)}</select></label><label style={field}>Foto de referência<input type="file" accept="image/*" onChange={event => setFaceFusionCastMappings(old => old.map(row => row.id === item.id ? { ...row, file: event.target.files?.[0] || null } : row))} /></label><button type="button" className="secondary-button" onClick={() => setFaceFusionCastMappings(old => old.filter(row => row.id !== item.id))}>Remover</button><small>{item.file?.name || 'Nenhuma foto selecionada'}</small></div>)}<button type="button" className="secondary-button" disabled={faceFusionCastMappings.length >= 8} onClick={() => setFaceFusionCastMappings(old => [...old, { id: makeId(), name: 'Pessoa ' + (old.length + 1), file: null, facePosition: String(old.length) }])}>Adicionar identidade</button><small>Os índices correspondem à ordem facial do FaceFusion, não a um rastreamento persistente por pessoa ao longo de todo o vídeo.</small></div>}
          <small>Escolha um quadro em que a pessoa esteja visível. O FaceFusion usa esse quadro para criar a referência e acompanhar o rosto correspondente ao longo do vídeo.</small>
          {faceFusionPreviews.length > 0 ? <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(120px,1fr))', gap: 8 }}>{faceFusionPreviews.map((preview,index) => { const frame = Math.round(preview.time * Math.max(1, Number(faceFusionFps) || 30)); const active = faceFusionFrameNumber === frame; return <button key={index} type="button" className="secondary-button" onClick={() => { setFaceFusionFrameNumber(frame); setFaceFusionFaces([]); setFaceFusionSelector('reference'); }} style={{ padding: 4, border: active ? '2px solid var(--accent,#7c9cff)' : '1px solid var(--border,#444)' }}><img src={preview.dataUrl} alt={'Quadro de referência ' + (index + 1)} style={{ width: '100%', display: 'block', borderRadius: 4 }} /><small>{preview.time.toFixed(2)} s{active ? ' · selecionado' : ''}</small></button>; })}</div> : <small>Selecione ou envie um vídeo para gerar quadros de pré-visualização.</small>}
          <button type="button" className="secondary-button" disabled={!faceFusionPreviews.length || faceFusionAnalyzing} onClick={() => void analyzeSelectedFaceFrame()}>{faceFusionAnalyzing ? 'Detectando rostos…' : 'Detectar rostos no quadro selecionado'}</button>
          {faceFusionFaces.length > 0 && <div style={{ display: 'grid', gap: 6 }}><strong>Rostos detectados — toque na caixa desejada</strong><div style={{ position: 'relative', width: '100%', maxWidth: 480, justifySelf: 'center' }}>{(() => { const preview = faceFusionPreviews.reduce((best,item) => Math.abs(Math.round(item.time * Math.max(1,Number(faceFusionFps)||30))-faceFusionFrameNumber) < Math.abs(Math.round(best.time * Math.max(1,Number(faceFusionFps)||30))-faceFusionFrameNumber) ? item : best, faceFusionPreviews[0]); return <img src={preview.dataUrl} alt="Quadro com rostos detectados" style={{ display: 'block', width: '100%', height: 'auto' }} />; })()}{faceFusionFaces.map(face => <button key={face.position} type="button" aria-label={'Selecionar rosto ' + (face.position + 1)} title={'Rosto ' + (face.position + 1) + (face.score == null ? '' : ' · confiança ' + Number(face.score).toFixed(2))} onClick={() => { setFaceFusionFacePosition(String(face.position)); setFaceFusionSelector('reference'); }} style={{ position: 'absolute', left: (face.x * 100) + '%', top: (face.y * 100) + '%', width: (face.width * 100) + '%', height: (face.height * 100) + '%', padding: 0, border: Number(faceFusionFacePosition) === face.position ? '3px solid #22c55e' : '2px solid #f59e0b', background: 'transparent', color: '#fff', cursor: 'pointer', boxSizing: 'border-box' }}><span style={{ position: 'absolute', left: 0, top: 0, background: '#111c', padding: '1px 4px', fontSize: 11 }}>#{face.position + 1}</span></button>)}</div><small>Índice selecionado: {faceFusionFacePosition} (base zero). A ordem segue o FaceFusion.</small></div>}
          <label style={field}>FPS real do vídeo<input style={input} type="number" min="1" max="240" step="0.001" value={faceFusionFps} onChange={event => setFaceFusionFps(event.target.value)} /></label>
          <label style={field}>Número do quadro de referência<input style={input} type="number" min="0" step="1" value={faceFusionFrameNumber} onChange={event => setFaceFusionFrameNumber(Math.max(0, Number.parseInt(event.target.value || '0', 10)))} /></label>
          <label style={field}>Posição do rosto no quadro (índice começando em 0)<input style={input} type="number" min="0" max="100" step="1" value={faceFusionFacePosition} onChange={event => setFaceFusionFacePosition(event.target.value)} /></label>
          <label style={field}>Ordenar rostos por<select style={input} value={faceFusionFaceOrder} onChange={event => setFaceFusionFaceOrder(event.target.value)}>{[['left-right','Esquerda para direita'],['right-left','Direita para esquerda'],['top-bottom','Cima para baixo'],['bottom-top','Baixo para cima'],['large-small','Maior para menor'],['small-large','Menor para maior'],['best-worst','Maior confiança primeiro'],['worst-best','Menor confiança primeiro']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          <small>O índice do rosto é contado após a ordenação escolhida. A prévia mostra o quadro, mas a identificação/ordenação dos rostos é feita pelo detector do FaceFusion durante a execução.</small>
        </div>
        <button type="button" className="secondary-button" onClick={() => { setFaceFusionStatus(null); void fetch('/api/facefusion/status',{credentials:'same-origin'}).then(response=>response.json()).then(setFaceFusionStatus).catch(error=>setFaceFusionStatus({installed:false,ready:false,diagnostic:String(error)})); }}>Atualizar diagnóstico</button>
        {!faceFusionStatus?.installed && <small>Configure MULTIAI_FACEFUSION_PATH e MULTIAI_FACEFUSION_PYTHON no ambiente do backend. <a href="https://docs.facefusion.io/installation" target="_blank" rel="noreferrer">Documentação oficial de instalação</a>.</small>}
      </div>}
<label style={field}>Motor de troca facial<select style={input} value={faceSwapEngine} onChange={event => setFaceSwapEngine(event.target.value as FaceSwapEngine)}><option value="reactor">ReActor · nó customizado do ComfyUI</option><option value="facefusion">FaceFusion standalone · backend Node.js</option></select></label><p style={{ margin: 0 }}>ReActor exige um nó customizado no ComfyUI. FaceFusion standalone é detectado e executado pelo backend Node.js; não precisa de nó ComfyUI.</p></div>}
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 10 }}>
      <label style={field}>Vídeo existente do projeto<select style={input} value={sourceVideoId} onChange={event => { setSourceVideoId(event.target.value); setSourceFile(null); setFaceFusionSourceObjectId(''); setFaceFusionFaces([]); }}><option value="">Enviar vídeo abaixo…</option>{videos.filter(video => video.status === 'ready' && video.url).map(video => <option key={video.id} value={video.id}>{video.title}</option>)}</select></label>
      <label style={field}>Enviar vídeo de origem<input type="file" accept="video/*" onChange={event => { setSourceFile(event.target.files?.[0] || null); setSourceVideoId(''); setFaceFusionSourceObjectId(''); setFaceFusionFaces([]); }} /></label>
      <label style={field}>Personagem cadastrado (opcional)<select style={input} value={referenceCharacterId} onChange={event => { setReferenceCharacterId(event.target.value); setReferenceFile(null); }}><option value="">Usar foto enviada abaixo…</option>{characters.filter(character => character.referenceImage).map(character => <option key={character.id} value={character.id}>{character.name}</option>)}</select></label>
      <label style={field}>Foto de referência (pode conter um elenco; rostos devem estar visíveis)<input type="file" accept="image/*" onChange={event => { setReferenceFile(event.target.files?.[0] || null); setReferenceCharacterId(''); }} /></label>
    </div>
    {replacementMode === 'full-character' && <label style={field}>Quais personagens substituir?<select style={input} value={target} onChange={event => setTarget(event.target.value as any)}><option value="first">Primeiro personagem detectado (ID de rastreamento 1)</option><option value="all">Todos os personagens (máscara conjunta)</option><option value="manual">Pessoa por ID de rastreamento</option></select></label>}
    {replacementMode === 'full-character' && target === 'all' && <p>Este modo gera uma máscara conjunta. Para substituir cada pessoa por uma identidade fotográfica diferente, configure uma ramificação do workflow para cada ID de rastreamento.</p>}
    {replacementMode === 'full-character' && target === 'manual' && <label style={field}>ID de rastreamento da pessoa a substituir<input style={input} type="number" min="1" step="1" value={manualTrackId} onChange={event => setManualTrackId(event.target.value)} /></label>}
    {replacementMode === 'full-character' && <p style={{ fontSize: 12, opacity: 0.82 }}>Os IDs são locais ao clipe e vêm do manifesto <code>track_manifest_json</code> do nó MultiAI Person Tracking. A associação agora combina movimento previsto, sobreposição das caixas e aparência RGB para resistir a pequenas falhas de detecção. Para identidades diferentes, execute uma ramificação por ID com sua própria foto de referência. “Todos os personagens” produz apenas uma máscara conjunta. Revise o manifesto e as máscaras: o rastreamento ainda pode trocar IDs em oclusões e cortes de cena.</p>}
    <label style={field}>Instruções de substituição<textarea style={{ ...input, minHeight: 100 }} value={prompt} onChange={event => setPrompt(event.target.value)} /></label>
    <label style={field}>Prompt negativo (opcional)<textarea style={{ ...input, minHeight: 65 }} value={negativePrompt} onChange={event => setNegativePrompt(event.target.value)} /></label>
    <details><summary>Workflow ComfyUI e mapeamento dos nós</summary><p>Importe um workflow exportado em formato API. O grafo precisa aceitar vídeo e imagem de referência e produzir um arquivo de vídeo. {replacementMode === 'face-only' ? 'Para troca facial, conecte os frames do vídeo à entrada de destino do nó ReActor/FaceFusion e a foto enviada à entrada da face-fonte. O grafo precisa recompor os frames em vídeo.' : 'Para usar o nó MultiAI Person Tracking, conecte nele o IMAGE batch do carregador de vídeo e informe seu ID/input rastreador abaixo. O grafo também precisa executar substituição de identidade e composição temporal; o rastreador sozinho não faz face swap.'}</p>
      <label style={field}>Workflow API JSON<textarea style={{ ...input, minHeight: 190, fontFamily: 'monospace' }} value={settings?.characterReplacementWorkflowJson || ''} onChange={event => setSettings((old: any) => ({ ...old, characterReplacementWorkflowJson: event.target.value }))} placeholder="Cole o workflow API JSON do ComfyUI" /></label>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 8 }}>
        {([['videoNodeId', 'Nó de vídeo'], ['videoInput', 'Input de vídeo'], ['imageNodeId', 'Nó da imagem'], ['imageInput', 'Input da imagem'], ['promptNodeId', 'Nó do prompt'], ['promptInput', 'Input do prompt'], ['negativeNodeId', 'Nó do prompt negativo'], ['negativeInput', 'Input negativo'], ['trackingNodeId', 'Nó MultiAI Person Tracking'], ['trackingTrackIdInput', 'Input do ID de rastreamento']] as [keyof Mapping, string][]).map(([key, label]) => <label key={key} style={field}>{label}<input style={input} value={mapping[key]} onChange={event => setMapping(old => ({ ...old, [key]: event.target.value }))} /></label>)}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}><button className="secondary-button" onClick={() => void saveWorkflow()}>Salvar workflow</button><button className="secondary-button" onClick={() => void validateSetup()}>Testar conexão e validar workflow</button></div>
    </details>
    <button className="primary-button" disabled={busy || (!sourceFile && !sourceVideoId) || (replacementMode === 'face-only' && faceSwapEngine === 'facefusion' && faceFusionMultiIdentity ? faceFusionCastMappings.length < 2 || faceFusionCastMappings.some(item => !item.file || !item.name.trim()) : !referenceFile && !referenceCharacterId) || !prompt.trim()} onClick={() => void run()}>{busy ? 'Processando…' : replacementMode === 'face-only' ? 'Executar troca facial' : 'Substituir personagens'}</button>
    {progress && <div><p aria-live="polite">{progress}</p>{faceFusionJobId && <button type="button" className="secondary-button" onClick={() => void cancelFaceFusion()}>Cancelar processamento FaceFusion</button>}</div>}
    {resultUrl && <div style={{ display: 'grid', gap: 8 }}><strong>Prévia do resultado</strong><video controls playsInline src={resultUrl} style={{ width: '100%', maxHeight: 440, background: '#000', borderRadius: 8 }} /><small>O original foi preservado. O resultado está disponível no histórico e na biblioteca de mídia do projeto.</small>{resultVideo && <a href={resultUrl} download={resultVideo.title + '.mp4'} className="text-button">Baixar resultado</a>}</div>}
  </section>;
}

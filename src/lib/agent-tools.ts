import { db, makeId, now } from './db';
import { searchProjectHistory, syncProjectSnapshot, recordProjectEvent } from './project-sync';
import { importScriptAssets } from './script-asset-import';
import { assertToolExecutionAllowed } from './agent-execution-control.mjs';
import { isProviderEnabled } from './provider-preferences';
import type { Project, Scene, Character } from './types';

export type AgentToolId =
 | 'project.inspect'
 | 'project.search'
 | 'script.analyze'
 | 'script.import_assets'
 | 'storyboard.create_scenes'
 | 'library.create_assets'
 | 'video.submit'
 | 'workflow.submit'
 | 'timeline.inspect'
 | 'timeline.edit'
 | 'timeline.restore_version'
 | 'character.list'
 | 'character.create'
 | 'media.list'
 | 'video.job_status'
 | 'video.cancel'
 | 'workflow.list'
 | 'character.update'
 | 'scene.update'
 | 'vector_index.stats'
 | 'vector_index.reindex'
 | 'video.extract_short'
 | 'consistency.check';

export type AgentToolInput = {
 objective?: string;
 query?: string;
 script?: string;
 documentId?: string;
 genre?: string;
 format?: string;
 targetDuration?: string;
 scenes?: Array<{ title: string; synopsis: string; characterNames?: string[]; location?: string; productionNotes?: string; dialogue?: Array<{ character: string; line: string }> }>;
 assets?: Array<{ name: string; category: string; description?: string }>;
 prompt?: string;
 workflowId?: string;
 strategy?: 'manual' | 'automatic';
 providerId?: 'kling' | 'runway';
 durationSeconds?: 5 | 10 | 15 | 30;
 resolution?: '240p' | '480p' | '540p' | '720p' | '1080p' | '1440p' | '4K';
 quality?: 'low' | 'standard' | 'high' | 'ultra';
 sceneId?: string;
 negativePrompt?: string;
 width?: number;
 height?: number;
 frames?: number;
 seed?: number;
 sequenceId?: string;
 sequenceTitle?: string;
 clips?: Array<{ id?: string; sceneId: string; videoId?: string; duration: number; transition?: 'cut' | 'fade' | 'dissolve' | 'wipe'; transitionSeconds?: number; brightness?: number; contrast?: number; saturation?: number; audioGain?: number }>;
 audioTracks?: Array<{ id: string; assetId: string; name: string; kind: 'music' | 'sfx' | 'narration'; startAt: number; trimStart?: number; duration: number; gain: number; fadeIn: number; fadeOut: number; muted?: boolean }>;
 visualEdits?: Array<{ id?: string; kind: 'overlay' | 'mask' | 'pixel-mask' | 'text'; clipId?: string; videoId: string; assetId?: string; maskAssetId?: string; text?: string; fontSize?: number; color?: string; startAt: number; duration: number; x: number; y: number; width: number; height: number; strength: number }>;
 versionId?: string;
 changeReason?: string;
 characterId?: string;
 name?: string;
 description?: string;
 appearance?: string;
 bodyDescription?: string;
 wardrobe?: string;
 personality?: string;
 continuityNotes?: string;
 title?: string;
 synopsis?: string;
 locationDescription?: string;
 wardrobeNotes?: string;
 lightingNotes?: string;
 cameraPreset?: string;
 characterIds?: string[];
 kind?: 'all' | 'video' | 'audio' | 'image';
 jobId?: string;
 objectId?: string;
 startSeconds?: number;
 endSeconds?: number;
 framing?: 'blur' | 'crop';
};

export const agentStudioTools = [
 { id: 'project.inspect', name: 'Consultar projeto', description: 'Lê cenas, personagens, roteiros, ativos, mídia, vídeos, jobs do orquestrador, workflows nativos, configurações de produção e timeline.', approval: false },
 { id: 'project.search', name: 'Pesquisar histórico', description: 'Pesquisa lexical/vetorial no histórico central do projeto.', approval: false },
 { id: 'timeline.inspect', name: 'Consultar timeline e versões', description: 'Lê sequências, clipes, efeitos audiovisuais e histórico de versões.', approval: false },
 { id: 'character.list', name: 'Listar personagens', description: 'Lista personagens, aparência, figurino e versões visuais do projeto.', approval: false },
 { id: 'media.list', name: 'Listar mídia do projeto', description: 'Lista ativos de vídeo, áudio e imagem gerados ou importados no projeto.', approval: false },
 { id: 'video.job_status', name: 'Consultar status de vídeo', description: 'Consulta o status e progresso dos jobs no orquestrador de vídeo do projeto.', approval: false },
 { id: 'workflow.list', name: 'Listar workflows nativos', description: 'Lista os workflows nativos salvos no projeto.', approval: false },
 { id: 'vector_index.stats', name: 'Consultar índice vetorial', description: 'Verifica cobertura de registros e status do modelo de embeddings do projeto.', approval: false },
 { id: 'consistency.check', name: 'Verificar consistência do projeto', description: 'Valida arquivos físicos no disco, links de mídia, referências cruzadas e índice vetorial.', approval: false },
 { id: 'script.analyze', name: 'Analisar roteiro', description: 'Executa o serviço real Script Studio e salva a análise no projeto. Requer aprovação.', approval: true },
 { id: 'script.import_assets', name: 'Importar ativos do roteiro', description: 'Cria registros reais de personagens, cenários, objetos e cenas. Requer aprovação.', approval: true },
 { id: 'character.create', name: 'Criar personagem', description: 'Cria um personagem com metadados de identidade visual no projeto. Requer aprovação.', approval: true },
 { id: 'character.update', name: 'Atualizar identidade visual do personagem', description: 'Atualiza aparência, corpo, figurino e notas de continuidade versionando a identidade visual. Requer aprovação.', approval: true },
 { id: 'scene.update', name: 'Atualizar cena no storyboard', description: 'Atualiza sinopse, câmera, iluminação, figurino e elenco de uma cena existente. Requer aprovação.', approval: true },
 { id: 'storyboard.create_scenes', name: 'Criar cenas', description: 'Cria cenas reais no storyboard do projeto. Requer aprovação.', approval: true },
 { id: 'library.create_assets', name: 'Adicionar ativos', description: 'Cria ativos reais na biblioteca do projeto. Requer aprovação.', approval: true },
 { id: 'video.submit', name: 'Enviar geração de vídeo', description: 'Envia um job real ao orquestrador de vídeo existente (Kling/Runway), registra o vídeo no projeto e exige aprovação humana.', approval: true },
 { id: 'video.cancel', name: 'Cancelar job de vídeo', description: 'Solicita cancelamento de um job ativo no orquestrador de vídeo deste projeto. Requer aprovação.', approval: true },
 { id: 'video.extract_short', name: 'Extrair Short vertical 9:16', description: 'Extrai um Short vertical 9:16 via FFmpeg a partir de um vídeo armazenado no projeto. Requer aprovação.', approval: true },
 { id: 'workflow.submit', name: 'Executar workflow nativo', description: 'Envia um workflow MultiAI salvo para a fila central de geração, vinculado a uma cena do projeto. Requer aprovação.', approval: true },
 { id: 'timeline.edit', name: 'Editar timeline e tratamento audiovisual', description: 'Propõe/aplica montagem, duração, ordem, transições, brilho, contraste, saturação, trilhas de música/efeitos/narração, mixagem e objetos por sobreposição/máscara. Cria versão antes da alteração; requer aprovação.', approval: true },
 { id: 'timeline.restore_version', name: 'Restaurar versão da timeline', description: 'Restaura uma versão anterior sem apagar o histórico; cria uma nova versão de restauração. Requer aprovação.', approval: true },
 { id: 'vector_index.reindex', name: 'Reindexar embeddings do projeto', description: 'Reconstrói o índice vetorial/semântico do projeto com o adaptador de embeddings configurado. Requer aprovação.', approval: true }
] as const;

const clean = (v: unknown) => typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
async function projectExists(id: string): Promise<Project> {
 const p = await db.projects.get(id);
 if (!p) throw new Error('Projeto não encontrado.');
 return p;
}

export async function executeAgentTool(args: { toolId: AgentToolId; input: AgentToolInput; projectId: string; providerId: string; model: string; personaId?: string; allowedToolIds: AgentToolId[]; approvalGranted?: boolean }): Promise<{ summary: string; data?: unknown; createdIds?: string[] }> {
 const { toolId, input, projectId, providerId, model, personaId, allowedToolIds, approvalGranted } = args;
 const definition = agentStudioTools.find(tool => tool.id === toolId);
 if (!definition) throw new Error('Ferramenta não registrada: ' + toolId);
 assertToolExecutionAllowed({ toolId, allowedToolIds, requiresApproval: definition.approval, approvalGranted: Boolean(approvalGranted) });
 const project = await projectExists(projectId);

 if (toolId === 'project.inspect') {
  const remoteJobs = await fetch('/api/video-orchestrator/jobs?projectId=' + encodeURIComponent(projectId), { credentials: 'same-origin' }).then(async response => {
   const data = await response.json().catch(() => ({}));
   if (!response.ok) throw new Error(data.error || 'Falha ao consultar histórico do orquestrador.');
   return Array.isArray(data.jobs) ? data.jobs : [];
  }).catch(() => []);
  const [scenes, characters, scripts, assets, media, videos, workflows, production, sequences, events] = await Promise.all([
   db.scenes.where('projectId').equals(projectId).toArray(),
   db.characters.where('projectId').equals(projectId).toArray(),
   db.scriptDocuments.where('projectId').equals(projectId).toArray(),
   db.projectAssets.where('projectId').equals(projectId).toArray(),
   db.generatedAssets.where('projectId').equals(projectId).toArray(),
   db.videos.where('projectId').equals(projectId).toArray(),
   db.nativeWorkflows.where('projectId').equals(projectId).toArray(),
   db.productionSettings.get(projectId),
   db.productionSequences.where('projectId').equals(projectId).toArray(),
   db.projectEvents.where('projectId').equals(projectId).reverse().limit(30).toArray()
  ]);
  const data = {
   project: { id: project.id, title: project.title, description: project.description, genre: project.genre },
   counts: { scenes: scenes.length, characters: characters.length, scripts: scripts.length, assets: assets.length, media: media.length, videos: videos.length, jobs: remoteJobs.length, workflows: workflows.length, sequences: sequences.length },
   scenes: scenes.map((s: Scene) => ({ id: s.id, title: s.title, status: s.status, synopsis: s.synopsis, characterIds: s.characterIds })),
   characters: characters.map((c: Character) => ({ id: c.id, name: c.name, appearance: c.appearance, wardrobe: c.wardrobe, personality: c.personality })),
   scripts: scripts.map((s: any) => ({ id: s.id, title: s.title, task: s.task, createdAt: s.createdAt })),
   assets: assets.map((a: any) => ({ id: a.id, name: a.name, category: a.category, description: a.description })),
   media: media.map((a: any) => ({ id: a.id, filename: a.filename, mimeType: a.mimeType, status: a.status })),
   videos: videos.map((v: any) => ({ id: v.id, title: v.title, status: v.status, provider: v.provider, sceneId: v.sceneId })),
   jobs: remoteJobs.map((j: any) => ({ id: j.id, status: j.status, providerId: j.providerId, runtime: j.plan?.selected?.runtime, model: j.plan?.selected?.model, createdAt: j.createdAt, resultUrl: j.resultUrl, error: j.error })),
   workflows: workflows.map((w: any) => ({ id: w.id, name: w.name, updatedAt: w.updatedAt })),
   production: production ? { mode: production.mode, visualBible: production.visualBible, visualContinuity: production.visualContinuity } : null,
   sequences: sequences.map((s: any) => ({ id: s.id, title: s.title, updatedAt: s.updatedAt })),
   recentEvents: events.map((e: any) => ({ type: e.type, title: e.title, createdAt: e.createdAt }))
  };
  return { summary: 'Snapshot consultado do banco do projeto e do histórico central de geração.', data };
 }

 if (toolId === 'project.search') {
  const query = clean(input.query);
  if (!query) throw new Error('Informe uma consulta.');
  const result = await searchProjectHistory(projectId, query, 15);
  return { summary: result.total + ' registros encontrados (' + result.strategy + ').', data: result.results };
 }

 if (toolId === 'character.list') {
  const list = await db.characters.where('projectId').equals(projectId).toArray();
  const characters = list.map((c: Character) => ({
   id: c.id,
   name: c.name,
   description: c.description || '',
   appearance: c.appearance || c.visualIdentity || '',
   bodyDescription: c.bodyDescription || '',
   wardrobe: c.wardrobe || '',
   personality: c.personality || '',
   continuityNotes: c.continuityNotes || '',
   visualVersion: c.visualVersion || 1
  }));
  return { summary: characters.length + ' personagem(ns) carregado(s) do projeto.', data: { count: characters.length, characters } };
 }

 if (toolId === 'character.create') {
  const name = clean(input.name);
  if (!name) throw new Error('Informe input.name para criar o personagem.');
  const existing = (await db.characters.where('projectId').equals(projectId).toArray()).find((c: Character) => clean(c.name).toLowerCase() === name.toLowerCase());
  if (existing) {
   return { summary: 'Personagem já existe e foi reutilizado: ' + existing.name + '.', data: { created: false, existing: true, character: { id: existing.id, name: existing.name } } };
  }
  const timestamp = now();
  const record: Character = {
   id: makeId(),
   projectId,
   name,
   description: clean(input.description),
   visualIdentity: clean(input.appearance || input.description),
   appearance: clean(input.appearance),
   wardrobe: clean(input.wardrobe),
   personality: clean(input.personality),
   continuityNotes: clean(input.continuityNotes),
   visualVersion: 1,
   updatedAt: timestamp
  };
  await db.characters.add(record);
  await recordProjectEvent({ id: makeId(), projectId, type: 'agent.character.created', title: 'Personagem criado por agente: ' + record.name, description: record.appearance || record.description, entityId: record.id, entityType: 'character', createdAt: timestamp });
  await syncProjectSnapshot(projectId);
  return { summary: 'Personagem criado: ' + record.name + '.', data: { created: true, character: { id: record.id, name: record.name, visualVersion: 1 } }, createdIds: [record.id] };
 }

 if (toolId === 'character.update') {
  const characterId = clean(input.characterId);
  if (!characterId) throw new Error('Informe input.characterId do personagem a atualizar.');
  const existing = await db.characters.get(characterId);
  if (!existing || existing.projectId !== projectId) throw new Error('Personagem não encontrado neste projeto.');
  const timestamp = now();
  const nextVersion = Number(existing.visualVersion || 1) + 1;
  const updated: Character = {
   ...existing,
   ...(input.appearance !== undefined ? { appearance: clean(input.appearance), visualIdentity: clean(input.appearance) } : {}),
   ...(input.bodyDescription !== undefined ? { bodyDescription: clean(input.bodyDescription) } : {}),
   ...(input.wardrobe !== undefined ? { wardrobe: clean(input.wardrobe) } : {}),
   ...(input.personality !== undefined ? { personality: clean(input.personality) } : {}),
   ...(input.continuityNotes !== undefined ? { continuityNotes: clean(input.continuityNotes) } : {}),
   visualVersion: nextVersion,
   updatedAt: timestamp
  };
  await db.transaction('rw', [db.characters, db.characterVersions], async () => {
   await db.characters.put(updated);
   await db.characterVersions.add({
    id: makeId(),
    projectId,
    characterId: existing.id,
    version: nextVersion,
    changeType: 'visual-identity',
    title: 'Identidade visual atualizada por agente',
    before: { appearance: existing.appearance, bodyDescription: existing.bodyDescription, wardrobe: existing.wardrobe, continuityNotes: existing.continuityNotes },
    after: { appearance: updated.appearance, bodyDescription: updated.bodyDescription, wardrobe: updated.wardrobe, continuityNotes: updated.continuityNotes },
    evidenceMessageIds: [],
    evidence: [],
    createdAt: timestamp
   });
  });
  await recordProjectEvent({ id: makeId(), projectId, type: 'agent.character.updated', title: 'Personagem atualizado por agente: ' + updated.name, description: 'Versão visual v' + nextVersion, entityId: updated.id, entityType: 'character', createdAt: timestamp });
  await syncProjectSnapshot(projectId);
  return { summary: 'Identidade visual de ' + updated.name + ' atualizada para v' + nextVersion + '.', data: { updated: true, character: { id: updated.id, name: updated.name, visualVersion: nextVersion } } };
 }

 if (toolId === 'scene.update') {
  const sceneId = clean(input.sceneId);
  if (!sceneId) throw new Error('Informe input.sceneId da cena a atualizar.');
  const existing = await db.scenes.get(sceneId);
  if (!existing || existing.projectId !== projectId) throw new Error('Cena não encontrada neste projeto.');
  if (Array.isArray(input.characterIds)) {
   const known = new Set((await db.characters.where('projectId').equals(projectId).toArray()).map(c => c.id));
   if (input.characterIds.some(cid => !known.has(cid))) throw new Error('A cena referencia um personagem fora deste projeto.');
  }
  const timestamp = now();
  const updated: Scene = {
   ...existing,
   ...(input.title !== undefined ? { title: clean(input.title) } : {}),
   ...(input.synopsis !== undefined ? { synopsis: clean(input.synopsis) } : {}),
   ...(input.locationDescription !== undefined ? { locationDescription: clean(input.locationDescription) } : {}),
   ...(input.wardrobeNotes !== undefined ? { wardrobeNotes: clean(input.wardrobeNotes) } : {}),
   ...(input.lightingNotes !== undefined ? { lightingNotes: clean(input.lightingNotes) } : {}),
   ...(input.cameraPreset !== undefined ? { cameraPreset: clean(input.cameraPreset) } : {}),
   ...(Array.isArray(input.characterIds) ? { characterIds: input.characterIds } : {})
  };
  await db.scenes.put(updated);
  await recordProjectEvent({ id: makeId(), projectId, type: 'agent.scene.updated', title: 'Cena atualizada por agente: ' + updated.title, description: updated.synopsis.slice(0, 240), entityId: updated.id, entityType: 'scene', createdAt: timestamp });
  await syncProjectSnapshot(projectId);
  return { summary: 'Cena atualizada: ' + updated.title + '.', data: { updated: true, scene: { id: updated.id, title: updated.title } } };
 }

 if (toolId === 'media.list') {
  const kind = clean(input.kind) || 'all';
  const [rawAssets, videos] = await Promise.all([
   db.generatedAssets.where('projectId').equals(projectId).toArray(),
   db.videos.where('projectId').equals(projectId).toArray()
  ]);
  const assets = rawAssets
   .filter((item: any) => {
    const mime = String(item.mimeType || '').toLowerCase();
    if (kind === 'video') return mime.startsWith('video/');
    if (kind === 'audio') return mime.startsWith('audio/');
    if (kind === 'image') return mime.startsWith('image/');
    return true;
   })
   .slice(0, 100)
   .map((item: any) => ({
    id: item.id,
    filename: item.filename || item.id,
    mimeType: item.mimeType || '',
    size: item.size || 0,
    providerId: item.providerId || null,
    sourceUrl: item.sourceUrl || '',
    assetKind: item.assetKind || null,
    durationSeconds: item.durationSeconds || null
   }));
  return { summary: assets.length + ' mídia(s) encontrada(s) (' + kind + ').', data: { count: assets.length, assets, videosCount: videos.length } };
 }

 if (toolId === 'video.job_status') {
  const response = await fetch('/api/video-orchestrator/jobs?projectId=' + encodeURIComponent(projectId), { credentials: 'same-origin' });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'Falha ao consultar jobs de vídeo.');
  const jobs = Array.isArray(payload.jobs) ? payload.jobs : [];
  if (clean(input.jobId)) {
   const targetId = clean(input.jobId);
   const job = jobs.find((item: any) => item.id === targetId || item.videoId === targetId);
   if (!job) throw new Error('Job de vídeo não encontrado neste projeto.');
   return { summary: 'Status do job ' + job.id + ': ' + job.status + '.', data: { job } };
  }
  return { summary: jobs.length + ' job(s) de vídeo encontrados.', data: { count: jobs.length, jobs: jobs.slice(0, 50) } };
 }

 if (toolId === 'video.cancel') {
  const targetId = clean(input.jobId);
  if (!targetId) throw new Error('Informe input.jobId do job a cancelar.');
  const listRes = await fetch('/api/video-orchestrator/jobs?projectId=' + encodeURIComponent(projectId), { credentials: 'same-origin' });
  const listData = await listRes.json().catch(() => ({}));
  if (!listRes.ok) throw new Error(listData.error || 'Falha ao consultar jobs do projeto.');
  const job = (Array.isArray(listData.jobs) ? listData.jobs : []).find((item: any) => item.id === targetId || item.videoId === targetId);
  if (!job) throw new Error('Job de vídeo não encontrado neste projeto.');
  const cancelRes = await fetch('/api/video-orchestrator/jobs/' + encodeURIComponent(job.id) + '/cancel', { method: 'POST', credentials: 'same-origin' });
  const cancelData = await cancelRes.json().catch(() => ({}));
  if (!cancelRes.ok) throw new Error(cancelData.error || 'Não foi possível cancelar o job.');
  const updatedJob = cancelData.job || {};
  await recordProjectEvent({ id: makeId(), projectId, type: 'agent.video.cancelled', title: 'Cancelamento solicitado por agente', description: 'Job ' + job.id + ' → ' + (updatedJob.status || 'cancelled'), entityId: job.id, entityType: 'videoJob', createdAt: now() });
  await syncProjectSnapshot(projectId);
  return { summary: 'Cancelamento processado para o job ' + job.id + ' (' + (updatedJob.status || 'cancelado') + ').', data: { jobId: job.id, status: updatedJob.status, cancelled: updatedJob.status === 'cancelled' } };
 }

 if (toolId === 'workflow.list') {
  const localWorkflows = await db.nativeWorkflows.where('projectId').equals(projectId).toArray();
  const remoteRes = await fetch('/api/workflows/native?projectId=' + encodeURIComponent(projectId), { credentials: 'same-origin' }).catch(() => null);
  const remoteData = remoteRes && remoteRes.ok ? await remoteRes.json().catch(() => ({})) : {};
  const remoteList = Array.isArray(remoteData.workflows) ? remoteData.workflows : [];
  const mergedMap = new Map<string, any>();
  for (const w of localWorkflows) mergedMap.set(w.id, { id: w.id, name: w.name, format: w.format, revision: w.revision, updatedAt: w.updatedAt });
  for (const w of remoteList) mergedMap.set(w.id, { id: w.id, name: w.name, format: w.format, revision: w.revision, updatedAt: w.updatedAt });
  const workflows = [...mergedMap.values()];
  return { summary: workflows.length + ' workflow(s) nativo(s) encontrado(s).', data: { count: workflows.length, workflows } };
 }

 if (toolId === 'vector_index.stats') {
  const response = await fetch('/api/project-data/vector-index?projectId=' + encodeURIComponent(projectId), { credentials: 'same-origin' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Falha ao consultar estatísticas do índice vetorial.');
  return { summary: 'Estatísticas do índice vetorial consultadas (' + (data.indexedEntries ?? data.records ?? 0) + ' entradas).', data };
 }

 if (toolId === 'vector_index.reindex') {
  await syncProjectSnapshot(projectId);
  const response = await fetch('/api/project-data/vector-index/reindex', {
   method: 'POST',
   credentials: 'same-origin',
   headers: { 'content-type': 'application/json' },
   body: JSON.stringify({ projectId })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Falha ao reconstruir índice vetorial.');
  await recordProjectEvent({ id: makeId(), projectId, type: 'agent.vector_index.reindexed', title: 'Índice vetorial reconstruído por agente', description: JSON.stringify(data.stats || data).slice(0, 240), entityId: projectId, entityType: 'project', createdAt: now() });
  return { summary: 'Índice vetorial reconstruído para o projeto.', data };
 }

 if (toolId === 'video.extract_short') {
  const objectId = clean(input.objectId);
  if (!objectId) throw new Error('Informe input.objectId do vídeo armazenado no projeto.');
  const response = await fetch('/api/video-post-production/extract-short', {
   method: 'POST',
   credentials: 'same-origin',
   headers: { 'content-type': 'application/json' },
   body: JSON.stringify({
    projectId,
    objectId,
    startSeconds: input.startSeconds,
    endSeconds: input.endSeconds,
    framing: input.framing || 'blur',
    resolution: input.resolution || '1080p',
    title: clean(input.title)
   })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.result) throw new Error(data.error || 'Falha ao extrair Short 9:16 via FFmpeg.');
  const res = data.result;
  const timestamp = now();
  await db.generatedAssets.put({
   id: res.storageObjectId || res.id,
   projectId,
   runId: 'agent-short-' + res.id,
   sourceUrl: res.storageUrl,
   filename: res.filename,
   mimeType: 'video/mp4',
   size: res.sizeBytes,
   assetKind: 'video',
   durationSeconds: res.durationSeconds,
   providerId: 'local',
   status: 'available',
   createdAt: timestamp,
   updatedAt: timestamp
  });
  await recordProjectEvent({ id: makeId(), projectId, type: 'agent.video.short_extracted', title: 'Short 9:16 extraído por agente', description: res.filename + ' (' + res.width + '×' + res.height + ')', entityId: res.storageObjectId || res.id, entityType: 'generatedAsset', createdAt: timestamp });
  await syncProjectSnapshot(projectId);
  return { summary: 'Short 9:16 extraído e salvo na biblioteca: ' + res.filename + '.', data: { short: res }, createdIds: [res.storageObjectId || res.id] };
 }

 if (toolId === 'consistency.check') {
  const response = await fetch('/api/project-data/consistency?projectId=' + encodeURIComponent(projectId), { credentials: 'same-origin' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Falha ao verificar consistência do projeto.');
  return { summary: data.ok ? 'Consistência íntegra: nenhum erro encontrado.' : 'Consistência verificada: ' + (data.errorCount || 0) + ' erro(s) e ' + (data.warningCount || 0) + ' aviso(s).', data };
 }

 if (toolId === 'script.analyze') {
  const script = clean(input.script);
  if (!script) throw new Error('Informe o roteiro integral em input.script.');
  if (script.length > 60000) throw new Error('Roteiro excede 60.000 caracteres.');
  if (!['openai', 'gemini', 'claude', 'openai-compatible'].includes(providerId)) throw new Error('Provedor incompatível com Script Studio.');
  const response = await fetch('/api/script-studio', {
   method: 'POST',
   credentials: 'same-origin',
   headers: { 'content-type': 'application/json' },
   body: JSON.stringify({ task: 'analyze', projectId, providerId, model, script, genre: clean(input.genre) || project.genre || 'Drama', format: clean(input.format) || 'Longa-metragem', targetDuration: clean(input.targetDuration) || 'Não definido', audience: 'Público geral', tone: 'Cinematográfico', language: 'Português brasileiro' })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'Falha no serviço Script Studio.');
  const result = payload.result;
  if (!result || typeof result !== 'object') throw new Error('Resposta estruturada da análise ausente.');
  const timestamp = now();
  const doc = { id: makeId(), projectId, task: 'analyze' as const, title: clean(result.title) || 'Análise de roteiro — ' + project.title, sourceText: script, result, providerId, model, createdAt: timestamp, updatedAt: timestamp };
  await db.scriptDocuments.add(doc);
  await recordProjectEvent({ id: makeId(), projectId, type: 'agent.script.analyzed', title: 'Roteiro analisado por agente', description: doc.title, entityId: doc.id, entityType: 'scriptDocument', createdAt: timestamp });
  await syncProjectSnapshot(projectId);
  return { summary: 'Análise real executada e salva no Estúdio de Roteiros: ' + doc.title + '.', data: { documentId: doc.id, title: doc.title, result }, createdIds: [doc.id] };
 }

 if (toolId === 'script.import_assets') {
  const docs = await db.scriptDocuments.where('projectId').equals(projectId).toArray();
  const doc = (input.documentId ? docs.find((d: any) => d.id === input.documentId) : docs.filter((d: any) => d.task === 'analyze').sort((a: any, b: any) => b.createdAt.localeCompare(a.createdAt))[0]) as any;
  if (!doc || doc.task !== 'analyze') throw new Error('Nenhuma análise salva foi encontrada. Execute script.analyze primeiro.');
  const counts = await importScriptAssets({ projectId, documentId: doc.id, result: doc.result, includeCharacters: true, includeLocations: true, includeProps: true, includeOtherAssets: true, includeScenes: true });
  await syncProjectSnapshot(projectId);
  await recordProjectEvent({ id: makeId(), projectId, type: 'agent.script.assets.imported', title: 'Ativos e cenas importados por agente', description: JSON.stringify(counts), entityId: doc.id, entityType: 'scriptDocument', createdAt: now() });
  return { summary: counts.characters + ' personagens, ' + counts.assets + ' ativos e ' + counts.scenes + ' cenas criados; registros existentes reutilizados quando aplicável.', data: counts };
 }

 if (toolId === 'storyboard.create_scenes') {
  const proposed = Array.isArray(input.scenes) ? input.scenes : [];
  if (!proposed.length || proposed.length > 30) throw new Error('Informe de 1 a 30 cenas em input.scenes.');
  const characters = await db.characters.where('projectId').equals(projectId).toArray();
  const byName = new Map(characters.map((c: Character) => [c.name.toLowerCase(), c.id]));
  const created: Scene[] = proposed.map((item, index) => ({
   id: makeId(),
   projectId,
   title: clean(item.title) || 'Cena ' + (index + 1),
   synopsis: clean(item.synopsis),
   status: 'draft',
   characterIds: (item.characterNames || []).map(n => byName.get(clean(n).toLowerCase())).filter((id): id is string => Boolean(id)),
   createdAt: now(),
   sceneNumber: index + 1,
   locationDescription: clean(item.location),
   productionNotes: clean(item.productionNotes),
   dialogue: (item.dialogue || []).map(d => ({ character: clean(d.character), line: clean(d.line) }))
  }));
  await db.scenes.bulkAdd(created);
  for (const scene of created) await recordProjectEvent({ id: makeId(), projectId, type: 'agent.storyboard.scene.created', title: 'Cena criada por agente: ' + scene.title, description: scene.synopsis.slice(0, 240), entityId: scene.id, entityType: 'scene', createdAt: scene.createdAt });
  await syncProjectSnapshot(projectId);
  return { summary: created.length + ' cenas criadas no storyboard.', data: created.map(s => ({ id: s.id, title: s.title, sceneNumber: s.sceneNumber })), createdIds: created.map(s => s.id) };
 }

 if (toolId === 'library.create_assets') {
  const proposed = Array.isArray(input.assets) ? input.assets : [];
  if (!proposed.length || proposed.length > 100) throw new Error('Informe de 1 a 100 ativos em input.assets.');
  const allowed = new Set(['location', 'prop', 'wardrobe', 'vehicle', 'creature', 'visualEffect', 'soundEffect', 'music', 'specialRequirement']);
  const existing = await db.projectAssets.where('projectId').equals(projectId).toArray();
  const seen = new Set(existing.map((a: any) => a.category + '|' + a.name.toLowerCase()));
  const created: any[] = [];
  for (const item of proposed) {
   const name = clean(item.name);
   const category = item.category as 'location' | 'prop' | 'wardrobe' | 'vehicle' | 'creature' | 'visualEffect' | 'soundEffect' | 'music' | 'specialRequirement';
   if (!name || !allowed.has(category) || seen.has(category + '|' + name.toLowerCase())) continue;
   const record = { id: makeId(), projectId, category, name, description: clean(item.description), sourceKey: 'agent:' + category + ':' + name.toLowerCase(), metadata: { source: 'agent-studio' }, createdAt: now(), updatedAt: now() };
   await db.projectAssets.add(record);
   created.push(record);
   seen.add(category + '|' + name.toLowerCase());
  }
  for (const asset of created) await recordProjectEvent({ id: makeId(), projectId, type: 'agent.library.asset.created', title: 'Ativo criado por agente: ' + asset.name, description: asset.description.slice(0, 240), entityId: asset.id, entityType: 'projectAsset', createdAt: asset.createdAt });
  await syncProjectSnapshot(projectId);
  return { summary: created.length + ' ativos adicionados à biblioteca.', data: created.map(a => ({ id: a.id, name: a.name, category: a.category })), createdIds: created.map(a => a.id) };
 }

 if (toolId === 'timeline.inspect') {
  const [sequences, versions] = await Promise.all([db.productionSequences.where('projectId').equals(projectId).toArray(), db.timelineVersions.where('projectId').equals(projectId).toArray()]);
  return {
   summary: sequences.length + ' sequências e ' + versions.length + ' versões de timeline encontradas.',
   data: {
    sequences: sequences.map(s => ({ id: s.id, title: s.title, clips: s.clips, audioTracks: s.audioTracks || [], visualEdits: s.visualEdits || [], updatedAt: s.updatedAt })),
    versions: versions.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100).map(v => ({ id: v.id, sequenceId: v.sequenceId, version: v.version, title: v.title, reason: v.reason, source: v.source, createdAt: v.createdAt }))
   }
  };
 }

 if (toolId === 'timeline.edit') {
  const sequenceId = clean(input.sequenceId);
  if (!sequenceId) throw new Error('Informe input.sequenceId da sequência a editar.');
  const current = await db.productionSequences.get(sequenceId);
  if (!current || current.projectId !== projectId) throw new Error('Sequência não pertence ao projeto ativo.');
  if (!Array.isArray(input.clips) || !input.clips.length || input.clips.length > 200) throw new Error('Informe de 1 a 200 clipes completos em input.clips.');
  const audioTracks = input.audioTracks ?? current.audioTracks ?? [];
  if (!Array.isArray(audioTracks) || audioTracks.length > 100) throw new Error('audioTracks deve conter no máximo 100 trilhas.');
  const audioAssets = await db.generatedAssets.where('projectId').equals(projectId).toArray();
  const audioAssetIds = new Set(audioAssets.map(a => a.id));
  for (const track of audioTracks) {
   if (!audioAssetIds.has(track.assetId)) throw new Error('Arquivo de áudio não pertence ao projeto: ' + track.name);
   if (!['music', 'sfx', 'narration'].includes(track.kind)) throw new Error('Tipo de trilha inválido.');
  }
  const visualEdits = input.visualEdits ?? current.visualEdits ?? [];
  if (!Array.isArray(visualEdits) || visualEdits.length > 200) throw new Error('visualEdits deve conter no máximo 200 operações.');
  const scenes = await db.scenes.where('projectId').equals(projectId).toArray();
  const sceneIds = new Set(scenes.map(s => s.id));
  const videos = await db.videos.where('projectId').equals(projectId).toArray();
  const videoIds = new Set(videos.map(v => v.id));
  for (const edit of visualEdits) {
   if (!videoIds.has(edit.videoId)) throw new Error('Vídeo inválido em uma edição visual.');
   if (edit.assetId && !audioAssetIds.has(edit.assetId)) throw new Error('Ativo de imagem não pertence ao projeto.');
   if (edit.maskAssetId && !audioAssetIds.has(edit.maskAssetId)) throw new Error('Máscara PNG não pertence ao projeto.');
  }
  const clips = input.clips.map((c, index) => {
   if (!sceneIds.has(c.sceneId)) throw new Error('Cena inválida no clipe ' + (index + 1) + '.');
   if (c.videoId && !videoIds.has(c.videoId)) throw new Error('Vídeo inválido no clipe ' + (index + 1) + '.');
   const transition = ['cut', 'fade', 'dissolve', 'wipe'].includes(String(c.transition)) ? c.transition : 'cut';
   return {
    id: clean(c.id) || makeId(),
    sceneId: c.sceneId,
    videoId: c.videoId,
    duration: Math.max(.5, Math.min(3600, Number(c.duration) || 8)),
    transition,
    transitionSeconds: Math.max(0, Math.min(10, Number(c.transitionSeconds) || 0)),
    brightness: Math.max(-100, Math.min(100, Number(c.brightness) || 0)),
    contrast: Math.max(0, Math.min(300, Number(c.contrast ?? 100))),
    saturation: Math.max(0, Math.min(300, Number(c.saturation ?? 100))),
    audioGain: Math.max(0, Math.min(300, Number(c.audioGain ?? 100)))
   };
  });
  const previous = await db.timelineVersions.where('sequenceId').equals(sequenceId).toArray();
  const timestamp = now();
  const version = {
   id: makeId(),
   projectId,
   sequenceId,
   version: previous.reduce((n, v) => Math.max(n, v.version), 0) + 1,
   title: current.title,
   clips: current.clips,
   audioTracks: current.audioTracks || [],
   visualEdits: current.visualEdits || [],
   reason: 'Antes da edição pelo agente: ' + (clean(input.changeReason) || 'ajuste audiovisual'),
   source: 'agent' as const,
   agentPersonaId: personaId,
   createdAt: timestamp
  };
  await db.transaction('rw', [db.productionSequences, db.timelineVersions], async () => {
   await db.timelineVersions.add(version);
   await db.productionSequences.put({ ...current, title: clean(input.sequenceTitle) || current.title, clips, audioTracks, visualEdits, updatedAt: timestamp });
  });
  await recordProjectEvent({ id: makeId(), projectId, type: 'agent.timeline.edited', title: 'Timeline editada por agente', description: version.reason, entityId: sequenceId, entityType: 'productionSequence', createdAt: timestamp });
  await syncProjectSnapshot(projectId);
  return { summary: 'Timeline atualizada com ' + clips.length + ' clipes. Versão anterior preservada como v' + version.version + '.', data: { sequenceId, version: version.version, clips, audioTracks, visualEdits }, createdIds: [version.id] };
 }

 if (toolId === 'timeline.restore_version') {
  const versionId = clean(input.versionId);
  if (!versionId) throw new Error('Informe input.versionId da versão a restaurar.');
  const target = await db.timelineVersions.get(versionId);
  if (!target || target.projectId !== projectId) throw new Error('Versão não encontrada neste projeto.');
  const current = await db.productionSequences.get(target.sequenceId);
  if (!current || current.projectId !== projectId) throw new Error('Sequência original não encontrada.');
  const all = await db.timelineVersions.where('sequenceId').equals(current.id).toArray();
  const timestamp = now();
  const checkpoint = { id: makeId(), projectId, sequenceId: current.id, version: all.reduce((n, v) => Math.max(n, v.version), 0) + 1, title: current.title, clips: current.clips, audioTracks: current.audioTracks || [], visualEdits: current.visualEdits || [], reason: 'Estado imediatamente anterior à restauração da v' + target.version, source: 'restore' as const, restoresVersionId: target.id, createdAt: timestamp };
  await db.transaction('rw', [db.productionSequences, db.timelineVersions], async () => {
   await db.timelineVersions.add(checkpoint);
   await db.productionSequences.put({ ...current, title: target.title, clips: target.clips, audioTracks: target.audioTracks || [], visualEdits: target.visualEdits || [], updatedAt: timestamp });
  });
  await recordProjectEvent({ id: makeId(), projectId, type: 'agent.timeline.restored', title: 'Versão de timeline restaurada', description: 'v' + target.version + ' restaurada; checkpoint v' + checkpoint.version + ' preservado.', entityId: current.id, entityType: 'productionSequence', createdAt: timestamp });
  await syncProjectSnapshot(projectId);
  return { summary: 'Versão v' + target.version + ' restaurada. O estado anterior foi preservado como v' + checkpoint.version + '.', data: { sequenceId: current.id, restoredVersion: target.version, checkpointVersion: checkpoint.version } };
 }

 if (toolId === 'workflow.submit') {
  const prompt = clean(input.prompt);
  if (!prompt) throw new Error('Informe input.prompt para executar o workflow nativo.');
  const sceneId = clean(input.sceneId);
  if (!sceneId) throw new Error('Informe input.sceneId para vincular o job a uma cena do projeto.');
  const workflowId = clean(input.workflowId);
  if (!workflowId) throw new Error('Informe input.workflowId com o workflow MultiAI salvo.');
  const scene = await db.scenes.get(sceneId);
  if (!scene || scene.projectId !== projectId) throw new Error('A cena selecionada não pertence ao projeto ativo.');
  const lookup = await fetch('/api/workflows/native/' + encodeURIComponent(workflowId), { credentials: 'same-origin' });
  const lookupData = await lookup.json().catch(() => ({}));
  if (!lookup.ok || !lookupData.workflow || lookupData.workflow.projectId !== projectId) throw new Error(lookupData.error || 'O workflow selecionado não pertence ao projeto.');
  const contextResponse = await fetch('/api/project-data/context/build', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId, sceneId, characterIds: scene.characterIds || [] }) });
  const contextData = await contextResponse.json().catch(() => ({}));
  if (!contextResponse.ok) throw new Error(contextData.error || 'Falha ao montar contexto do projeto para o agente.');
  const production = await db.productionSettings.get(projectId);
  const promptParts = [prompt];
  if (production?.visualContinuity?.visualMemoryEnabled && contextData.context?.promptAppendix) promptParts.push('CONTEXTO NARRATIVO E CONTINUIDADE DO PROJETO:\n' + contextData.context.promptAppendix);
  if (scene.synopsis) promptParts.push('CENA: ' + scene.title + '\n' + scene.synopsis);
  const finalPrompt = promptParts.join('\n\n');
  const response = await fetch('/api/workflows/native/' + encodeURIComponent(workflowId) + '/execute', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ context: { projectId, sceneId, prompt: finalPrompt, overridePrompt: true } }) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.job) throw new Error(result.error || 'Falha ao enviar workflow nativo ao orquestrador.');
  await db.scenes.update(sceneId, { status: 'generating' });
  await recordProjectEvent({ id: makeId(), projectId, type: 'agent.workflow.submitted', title: 'Workflow nativo enviado por agente', description: scene.title + ' · ' + lookupData.workflow.name, entityId: result.job.id, entityType: 'videoJob', createdAt: now(), metadata: { workflowId, sourceModule: 'agent' } });
  await syncProjectSnapshot(projectId);
  return { summary: 'Workflow nativo enviado à fila central de geração. Job: ' + result.job.id + '.', data: { jobId: result.job.id, workflowId, sceneId, status: result.job.status }, createdIds: [result.job.id] };
 }

 if (toolId === 'video.submit') {
  const prompt = clean(input.prompt);
  if (!prompt) throw new Error('Informe input.prompt para gerar vídeo.');
  const strategy = input.strategy === 'automatic' ? 'automatic' : 'manual';
  const requested = input.providerId === 'runway' ? 'runway' : 'kling';
  const candidates = (strategy === 'automatic' ? (['kling', 'runway'] as const) : ([requested] as const)).filter(id => isProviderEnabled(id));
  if (!candidates.length) throw new Error('Nenhum provedor de vídeo permitido está habilitado nas configurações.');
  const modelMap = { kling: 'kling-4.0', runway: 'Gen-4.5' };
  const videoId = makeId();
  const timestamp = now();
  const video = {
   id: videoId,
   projectId,
   title: 'Vídeo gerado por agente — ' + project.title,
   provider: strategy === 'automatic' ? 'Roteamento automático' : requested,
   status: 'queued' as const,
   durationSeconds: input.durationSeconds || 5,
   resolution: (input.resolution === '540p' ? '480p' : input.resolution) || '720p',
   quality: input.quality || 'standard',
   createdAt: timestamp
  };
  await db.videos.add(video);
  const payload: any = { projectId, videoId, strategy, allowedProviders: candidates, models: modelMap, prompt: prompt.slice(0, 2500), mode: 'text-to-video', durationSeconds: video.durationSeconds, variantsCount: 1, resolution: video.resolution, quality: video.quality };
  if (strategy === 'manual') {
   payload.providerId = requested;
   payload.model = modelMap[requested];
  }
  try {
   const planResponse = await fetch('/api/video-orchestrator/plan', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
   const planData = await planResponse.json().catch(() => ({}));
   if (!planResponse.ok) throw new Error(planData.error || 'O orquestrador não conseguiu planejar a geração.');
   const response = await fetch('/api/video-orchestrator/jobs', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
   const data = await response.json().catch(() => ({}));
   if (!response.ok) throw new Error(data.error || 'Falha ao enviar job ao orquestrador.');
   const chosen = planData.plan?.selected;
   const effectiveProvider = chosen?.providerId || requested;
   const effectiveModel = chosen?.model || modelMap[effectiveProvider as keyof typeof modelMap] || 'modelo selecionado';
   await db.videos.update(videoId, { provider: effectiveProvider, status: 'generating', structuredPrompt: prompt });
   await recordProjectEvent({ id: makeId(), projectId, type: 'agent.video.submitted', title: 'Geração de vídeo enviada por agente', description: effectiveProvider + ' / ' + effectiveModel, entityId: videoId, entityType: 'video', createdAt: now() });
   await syncProjectSnapshot(projectId);
   return { summary: 'Job de vídeo enviado ao orquestrador. Provedor: ' + effectiveProvider + '; modelo: ' + effectiveModel + '. Acompanhe em Vídeos gerados.', data: { videoId, providerId: effectiveProvider, model: effectiveModel, job: data } };
  } catch (error) {
   await db.videos.update(videoId, { status: 'failed' });
   throw error;
  }
 }

 throw new Error('Ferramenta não registrada: ' + toolId);
}
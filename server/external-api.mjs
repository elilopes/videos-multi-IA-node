import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { buildExternalProviderCatalog, sanitizeProviderAccountStatuses, sanitizeCredentialMetadata } from './external-api-providers.mjs';
import { pickModelsForProvider } from './video-capabilities.mjs';
const validProjectId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);

function json(res, status, value, headers = {}) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(JSON.stringify(value));
}

function apiError(res, status, code, message, requestId) {
  return json(res, status, { error: { code, message, ...(requestId ? { requestId } : {}) } });
}

function normalizedJob(job) {
  return {
    id: job.id,
    projectId: job.projectId,
    videoId: job.videoId,
    sceneId: job.sceneId || null,
    status: job.status,
    progress: Number.isFinite(job.providerProgress) ? job.providerProgress : (job.status === 'succeeded' ? 100 : null),
    providerId: job.providerId || null,
    model: job.model || null,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt || null,
    resultUrl: job.resultUrl || null,
    error: job.error || job.providerError || null,
    cancellable: ['queued', 'submitting', 'submitted', 'running', 'cancel_requested'].includes(job.status),
  };
}

/**
 * External /api/v1 facade. All access-control callbacks are mandatory:
 * the facade intentionally fails closed until the token/ACL layer is supplied.
 * It adapts existing domain services; it does not replace or proxy the React UI.
 */
export function createExternalApiFacade({
  authenticateClient,
  authorizeProject,
  projectData,
  buildContext,
  videoOrchestrator,
  listVideoModelCapabilities,
  estimateVideoGeneration,
  listConfiguredProviders = () => [],
  getProviderAccountStatuses = async () => ({ providers: [] }),
  listProviderCredentialMetadata = async () => [],
  saveProviderCredential = async () => { throw Object.assign(new Error('Gerenciamento de credenciais indisponível.'), { status: 501 }); },
  deleteProviderCredential = async () => { throw Object.assign(new Error('Gerenciamento de credenciais indisponível.'), { status: 501 }); },
  testProviderCredential = async () => ({ status: 'not_supported', message: 'Teste de conexão não disponível para este provedor.' }),
  objectStorage,
  videoPostProduction,
}) {
  if (typeof authenticateClient !== 'function' || typeof authorizeProject !== 'function') {
    throw new TypeError('External API requires authenticateClient and authorizeProject callbacks.');
  }
  for (const [name, value] of Object.entries({ projectData, buildContext, videoOrchestrator, listVideoModelCapabilities, estimateVideoGeneration })) {
    if (!value) throw new TypeError('External API dependency missing: ' + name);
  }

  const requireScope = (principal, scope) => {
    const scopes = Array.isArray(principal?.scopes) ? principal.scopes : [];
    if (!scopes.includes(scope) && !scopes.includes('admin:*')) {
      const error = new Error('O cliente não possui a permissão necessária.');
      error.status = 403;
      error.code = 'insufficient_scope';
      throw error;
    }
  };

  const requireProject = async (principal, projectId, action) => {
    if (!validProjectId(projectId)) {
      const error = new Error('projectId inválido.');
      error.status = 400;
      error.code = 'invalid_project_id';
      throw error;
    }
    const allowed = await authorizeProject(principal, projectId, action);
    if (allowed !== true) {
      const error = new Error('O cliente não tem acesso a este projeto.');
      error.status = 404;
      error.code = 'project_not_found';
      throw error;
    }
    if (action === 'write') {
      const metadata = projectData.snapshot(projectId).collections?.projects?.[0];
      if (metadata?.archived === true) {
        const error = new Error('Projeto arquivado; restaure-o antes de realizar alterações.');
        error.status = 409;
        error.code = 'project_archived';
        throw error;
      }
    }
  };

  return async function handleExternalApi(req, res, url, io = {}) {
    if (!url.pathname.startsWith('/api/v1/')) return false;
    const requestId = String(req.headers['x-request-id'] || '').slice(0, 128) || undefined;
    const readJson = io.readJson || req.readJson;
    if (typeof readJson !== 'function') return apiError(res, 500, 'facade_misconfigured', 'Leitor de JSON não configurado.', requestId);

    if (url.pathname === '/api/v1/health' && req.method === 'GET') {
      return json(res, 200, { status: 'ok', apiVersion: 'v1' });
    }

    try {
      const principal = await authenticateClient(req);
      if (!principal || typeof principal.clientId !== 'string') {
        return apiError(res, 401, 'unauthorized', 'Credenciais de cliente ausentes ou inválidas.', requestId);
      }

      if (url.pathname === '/api/v1/projects' && req.method === 'POST') {
        requireScope(principal, 'projects:write');
        if (typeof projectData.createProject !== 'function' || typeof io.grantProjectAccess !== 'function') {
          return apiError(res, 501, 'project_creation_unavailable', 'Criação de projetos indisponível neste servidor.', requestId);
        }
        const input = await readJson(req, 64 * 1024);
        if (!input || typeof input !== 'object' || Array.isArray(input)) return apiError(res, 400, 'invalid_project', 'O corpo deve ser um objeto JSON.', requestId);
        const name = typeof input.name === 'string' ? input.name.trim() : '';
        const description = typeof input.description === 'string' ? input.description.trim() : '';
        if (Object.keys(input).some(key => !['name', 'description'].includes(key)) || !name || name.length > 160 || description.length > 4000) {
          return apiError(res, 400, 'invalid_project', 'Informe um nome de até 160 caracteres e uma descrição de até 4000 caracteres.', requestId);
        }
        const created = await projectData.createProject({ name, description, ownerClientId: principal.clientId });
        try {
          await io.grantProjectAccess(principal, created.projectId, ['read', 'write']);
        } catch (error) {
          await projectData.removeProject?.(created.projectId).catch(() => {});
          throw error;
        }
        return json(res, 201, created);
      }

      if (url.pathname === '/api/v1/projects' && req.method === 'GET') {
        requireScope(principal, 'projects:read');
        if (typeof projectData.projectIds !== 'function') {
          return apiError(res, 501, 'project_listing_unavailable', 'Listagem de projetos indisponível neste armazenamento.', requestId);
        }
        const projects = [];
        for (const projectId of projectData.projectIds()) {
          if (await authorizeProject(principal, projectId, 'read') !== true) continue;
          const snapshot = projectData.snapshot(projectId);
          const metadata = snapshot.collections?.projects?.[0] || {};
          projects.push({
            projectId,
            name: typeof metadata.name === 'string' ? metadata.name : null,
            description: typeof metadata.description === 'string' ? metadata.description : '',
            archived: metadata.archived === true,
            updatedAt: snapshot.updatedAt || metadata.updatedAt || null,
            collections: Object.fromEntries(Object.entries(snapshot.collections || {}).map(([name, records]) => [name, Array.isArray(records) ? records.length : 0])),
          });
        }
        return json(res, 200, { projects });
      }

      const projectMatch = url.pathname.match(/^\/api\/v1\/projects\/([a-zA-Z0-9_-]{1,128})$/);
      if (projectMatch) {
        const projectId = projectMatch[1];
        if (req.method === 'GET') {
          requireScope(principal, 'projects:read');
          await requireProject(principal, projectId, 'read');
          const snapshot = projectData.snapshot(projectId);
          return json(res, 200, { project: snapshot.collections?.projects?.[0] || { id: projectId, projectId, updatedAt: snapshot.updatedAt || null } });
        }
        if (req.method === 'PATCH') {
          requireScope(principal, 'projects:write');
          await requireProject(principal, projectId, 'read');
          if (await authorizeProject(principal, projectId, 'write') !== true) return apiError(res, 404, 'project_not_found', 'O cliente não tem acesso a este projeto.', requestId);
          const input = await readJson(req, 64 * 1024);
          if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length === 0) return apiError(res, 400, 'invalid_project', 'Informe ao menos um campo em um objeto JSON.', requestId);
          const snapshot = projectData.snapshot(projectId);
          const current = snapshot.collections?.projects?.[0] || { id: projectId, projectId };
          const name = input.name === undefined ? current.name : (typeof input.name === 'string' ? input.name.trim() : '');
          const description = input.description === undefined ? (current.description || '') : (typeof input.description === 'string' ? input.description.trim() : null);
          if ((current.archived === true && input.archived !== false) || Object.keys(input).some(key => !['name', 'description', 'archived'].includes(key)) || !name || name.length > 160 || description === null || description.length > 4000 ||
              (input.archived !== undefined && typeof input.archived !== 'boolean')) {
            return apiError(res, 400, 'invalid_project', 'Campos do projeto inválidos.', requestId);
          }
          const project = { ...current, id: projectId, projectId, name, description, ...(input.archived === undefined ? {} : { archived: input.archived }), updatedAt: new Date().toISOString() };
          const saved = await projectData.sync({ projectId, collections: { projects: [project] } });
          if (!saved.accepted) return apiError(res, 409, 'project_not_saved', 'O projeto não foi atualizado.', requestId);
          return json(res, 200, { project });
        }
        return apiError(res, 405, 'method_not_allowed', 'Método não permitido para este projeto.', requestId);
      }

      let match = url.pathname.match(/^\/api\/v1\/projects\/([a-zA-Z0-9_-]{1,128})\/(snapshot|timeline|context|scenes|characters)(?:\/([a-zA-Z0-9_-]{1,128}))?$/);
      if (match) {
        const [, projectId, resource, recordId] = match;
        const isWrite = ['POST', 'PUT', 'DELETE'].includes(req.method) && ['scenes', 'characters'].includes(resource);
        const scope = resource === 'context' ? 'context:read' : (isWrite ? 'projects:write' : 'projects:read');
        requireScope(principal, scope);
        await requireProject(principal, projectId, isWrite ? 'write' : 'read');

        if ((resource === 'scenes' || resource === 'characters') && req.method === 'GET' && recordId) {
          const records = projectData.snapshot(projectId).collections?.[resource] || [];
          const record = records.find(item => item.id === recordId);
          if (!record) return apiError(res, 404, 'record_not_found', 'Registro não encontrado.', requestId);
          return json(res, 200, { projectId, [resource === 'scenes' ? 'scene' : 'character']: record });
        }
        if ((resource === 'scenes' || resource === 'characters') && req.method === 'GET') {
          const snapshot = projectData.snapshot(projectId);
          const records = Array.isArray(snapshot.collections?.[resource]) ? snapshot.collections[resource] : [];
          const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : 100;
          const offset = url.searchParams.has('offset') ? Number(url.searchParams.get('offset')) : 0;
          if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !Number.isInteger(offset) || offset < 0 || offset > 1000000) {
            return apiError(res, 400, 'invalid_pagination', 'limit deve ser 1-200 e offset um inteiro não negativo.', requestId);
          }
          return json(res, 200, { projectId, [resource]: records.slice(offset, offset + limit), page: { limit, offset, total: records.length, hasMore: offset + limit < records.length } });
        }
        if ((resource === 'scenes' || resource === 'characters') && req.method === 'POST' && recordId) return apiError(res, 405, 'method_not_allowed', 'Use POST na coleção sem identificador.', requestId);
        if ((resource === 'scenes' || resource === 'characters') && ['POST', 'PUT'].includes(req.method)) {
          const input = await readJson(req, 12 * 1024 * 1024);
          if (!input || typeof input !== 'object' || Array.isArray(input)) return apiError(res, 400, 'invalid_record', 'O corpo deve ser um objeto JSON.', requestId);
          const id = req.method === 'PUT' ? recordId : (typeof input.id === 'string' ? input.id : randomUUID());
          if (!id || !/^[a-zA-Z0-9_-]{1,128}$/.test(id) || (recordId && input.id && input.id !== recordId)) {
            return apiError(res, 400, 'invalid_record_id', 'Identificador do registro inválido ou divergente.', requestId);
          }
          const name = typeof input.name === 'string' ? input.name.trim() : '';
          const title = typeof input.title === 'string' ? input.title.trim() : '';
          if (resource === 'characters' && (!name || name.length > 160)) return apiError(res, 400, 'invalid_character', 'Personagem precisa de um nome com até 160 caracteres.', requestId);
          if (resource === 'scenes' && ((!title && !name) || (input.title !== undefined && !title) || (input.name !== undefined && !name) || title.length > 500 || name.length > 500)) return apiError(res, 400, 'invalid_scene', 'Cena precisa de título ou nome com até 500 caracteres.', requestId);
          if (resource === 'scenes' && input.characterIds !== undefined) {
            if (!Array.isArray(input.characterIds) || input.characterIds.length > 100 || input.characterIds.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id))) {
              return apiError(res, 400, 'invalid_character_ids', 'characterIds deve conter até 100 identificadores válidos.', requestId);
            }
            const knownCharacters = new Set((projectData.snapshot(projectId).collections?.characters || []).map(item => item.id));
            if (input.characterIds.some(id => !knownCharacters.has(id))) return apiError(res, 400, 'unknown_character_reference', 'A cena referencia personagens que não existem neste projeto.', requestId);
          }
          const current = projectData.snapshot(projectId).collections?.[resource] || [];
          const exists = current.some(item => item.id === id);
          if (req.method === 'POST' && exists) return apiError(res, 409, 'record_conflict', 'Já existe um registro com este identificador.', requestId);
          if (req.method === 'PUT' && !exists) return apiError(res, 404, 'record_not_found', 'Registro não encontrado.', requestId);
          const now = new Date().toISOString();
          const previousRecord = current.find(item => item.id === id);
          const createdAt = req.method === 'PUT' ? (previousRecord?.createdAt || now) : now;
          const record = { ...input, id, projectId, createdAt, updatedAt: now };
          const result = await projectData.sync({ projectId, collections: { [resource]: [record] } });
          if (!result.accepted) return apiError(res, 409, 'record_not_saved', 'O registro não foi persistido.', requestId);
          return json(res, req.method === 'POST' ? 201 : 200, { projectId, [resource === 'scenes' ? 'scene' : 'character']: record });
        }
        if ((resource === 'scenes' || resource === 'characters') && req.method === 'DELETE' && recordId) {
          const current = projectData.snapshot(projectId).collections?.[resource] || [];
          if (!current.some(item => item.id === recordId)) return apiError(res, 404, 'record_not_found', 'Registro não encontrado.', requestId);
          if (resource === 'characters') {
            const scenes = projectData.snapshot(projectId).collections?.scenes || [];
            if (scenes.some(scene => Array.isArray(scene.characterIds) && scene.characterIds.includes(recordId))) {
              return apiError(res, 409, 'character_in_use', 'O personagem está referenciado por uma ou mais cenas.', requestId);
            }
          }
          await projectData.sync({ projectId, deletions: [{ collection: resource, id: recordId }] });
          return json(res, 200, { projectId, deleted: true, id: recordId });
        }
        if (resource === 'snapshot' && req.method === 'GET') {
          return json(res, 200, projectData.snapshot(projectId));
        }
        if (resource === 'timeline' && req.method === 'GET') {
          const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : 50;
          if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
            return apiError(res, 400, 'invalid_limit', 'limit deve ser um inteiro entre 1 e 200.', requestId);
          }
          const before = url.searchParams.get('before') || undefined;
          if (before && !Number.isFinite(Date.parse(before))) {
            return apiError(res, 400, 'invalid_cursor', 'before deve ser uma data ISO 8601 válida.', requestId);
          }
          return json(res, 200, projectData.timeline(projectId, { limit, before }));
        }
        if (resource === 'context' && req.method === 'POST') {
          const input = await readJson(req, 64 * 1024);
          if (!input || typeof input !== 'object' || Array.isArray(input)) return apiError(res, 400, 'invalid_context', 'O corpo deve ser um objeto JSON.', requestId);
          if (input.characterIds !== undefined && (!Array.isArray(input.characterIds) || input.characterIds.length > 20)) {
            return apiError(res, 400, 'invalid_character_ids', 'characterIds deve ser uma lista com até 20 identificadores.', requestId);
          }
          const characterIds = Array.isArray(input.characterIds) ? input.characterIds : [];
          if (characterIds.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id))) {
            return apiError(res, 400, 'invalid_character_ids', 'characterIds contém identificadores inválidos.', requestId);
          }
          const sceneId = input.sceneId === undefined ? '' : input.sceneId;
          const environmentId = input.environmentId === undefined ? '' : input.environmentId;
          if ((sceneId !== '' && (typeof sceneId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(sceneId))) ||
              (environmentId !== '' && (typeof environmentId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(environmentId))) ||
              (input.includeContinuity !== undefined && typeof input.includeContinuity !== 'boolean') ||
              (input.includeReferenceImages !== undefined && typeof input.includeReferenceImages !== 'boolean')) {
            return apiError(res, 400, 'invalid_context', 'sceneId, environmentId e flags de contexto são inválidos.', requestId);
          }
          const context = buildContext({
            projectId,
            sceneId,
            characterIds,
            environmentId,
            includeContinuity: input.includeContinuity === true,
            includeReferenceImages: input.includeReferenceImages === true,
          });
          return json(res, 200, { context });
        }
        return apiError(res, 405, 'method_not_allowed', 'Método não permitido para este recurso.', requestId);
      }

      match = url.pathname.match(/^\/api\/v1\/projects\/([a-zA-Z0-9_-]{1,128})\/search$/);
      if (match && req.method === 'GET') {
        requireScope(principal, 'projects:read');
        const projectId = match[1];
        await requireProject(principal, projectId, 'read');
        if (typeof projectData.retrieve !== 'function') return apiError(res, 501, 'project_search_unavailable', 'Busca de projeto indisponível neste armazenamento.', requestId);
        const query = String(url.searchParams.get('q') || '').trim();
        const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : 12;
        if (!query || query.length > 500 || !Number.isInteger(limit) || limit < 1 || limit > 30) {
          return apiError(res, 400, 'invalid_search', 'q é obrigatório (até 500 caracteres) e limit deve ser de 1 a 30.', requestId);
        }
        return json(res, 200, projectData.retrieve(projectId, query, { limit }));
      }

      if (url.pathname === '/api/v1/providers' && req.method === 'GET') {
        requireScope(principal, 'providers:read');
        const models = listVideoModelCapabilities();
        const providers = buildExternalProviderCatalog({ models, configuredProviders: listConfiguredProviders() });
        return json(res, 200, { providers, models });
      }

      match = url.pathname.match(/^\/api\/v1\/providers\/([a-z0-9-]+)\/models$/);
      if (match && req.method === 'GET') {
        requireScope(principal, 'providers:read');
        const providerId = match[1];
        const models = listVideoModelCapabilities().filter(item => item.providerId === providerId);
        return json(res, 200, { providerId, models });
      }

      if (url.pathname === '/api/v1/providers/accounts' && req.method === 'GET') {
        requireScope(principal, 'providers:read');
        try {
          return json(res, 200, sanitizeProviderAccountStatuses(await getProviderAccountStatuses()));
        } catch {
          return apiError(res, 502, 'provider_account_status_unavailable', 'Não foi possível consultar o estado das contas de provedores.', requestId);
        }
      }

      if (url.pathname === '/api/v1/providers/credentials' && req.method === 'GET') {
        requireScope(principal, 'credentials:read');
        const records = await listProviderCredentialMetadata();
        return json(res, 200, { credentials: sanitizeCredentialMetadata(records) });
      }

      match = url.pathname.match(/^\/api\/v1\/providers\/([a-z0-9-]+)\/credentials\/test$/);
      if (match && req.method === 'POST') {
        requireScope(principal, 'credentials:write');
        const input = await readJson(req, 1024 * 1024);
        if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => key !== 'credential')) {
          return apiError(res, 400, 'invalid_credential_test', 'Informe um objeto JSON opcional chamado credential.', requestId);
        }
        const result = await testProviderCredential({ providerId: match[1], credential: input.credential });
        const status = ['authenticated', 'invalid_credentials', 'error', 'not_supported'].includes(result?.status) ? result.status : 'error';
        return json(res, status === 'not_supported' ? 501 : 200, {
          providerId: match[1],
          status,
          ...(typeof result?.message === 'string' ? { message: result.message.slice(0, 300) } : {}),
          ...(typeof result?.checkedAt === 'string' ? { checkedAt: result.checkedAt } : {}),
        });
      }

      match = url.pathname.match(/^\/api\/v1\/providers\/([a-z0-9-]+)\/credentials$/);
      if (match && req.method === 'PUT') {
        requireScope(principal, 'credentials:write');
        const input = await readJson(req, 1024 * 1024);
        const result = await saveProviderCredential({ providerId: match[1], credential: input });
        return json(res, 200, { providerId: match[1], configured: result?.configured === true });
      }
      if (match && req.method === 'DELETE') {
        requireScope(principal, 'credentials:write');
        await deleteProviderCredential({ providerId: match[1] });
        return json(res, 200, { providerId: match[1], configured: false });
      }

      if (url.pathname === '/api/v1/generation/estimates' && req.method === 'POST') {
        requireScope(principal, 'generation:estimate');
        const input = await readJson(req, 64 * 1024);
        const common = {
          durationSeconds: input.durationSeconds,
          resolution: input.resolution,
          mode: input.mode,
          transitionMode: input.transitionMode,
          audioMode: input.audioMode,
          variantsCount: input.variantsCount,
        };
        if (input.providerId === 'automatic') {
          const allowed = Array.isArray(input.allowedProviders) ? input.allowedProviders : [];
          const onlineIds = ['kling', 'veo', 'runway', 'openai', 'byteplus', 'minimax', 'replicate', 'fal'];
          const defaults = { kling: Number(common.durationSeconds) > 30 ? 'kling-4.5-preview' : 'kling-4.0', veo: 'veo-3.1-fast-generate-001', runway: 'Gen-4.5', openai: 'sora-2', byteplus: 'seedance-1-0-pro', minimax: 'MiniMax-Hailuo-2.3' };
          const estimates = allowed.filter(id => onlineIds.includes(id)).map(providerId => {
            const picked = pickModelsForProvider(providerId, common)[0];
            return estimateVideoGeneration({ ...common, providerId, model: input.models?.[providerId] || picked || defaults[providerId] || input.model || '' });
          });
          return json(res, 200, { estimates });
        }
        return json(res, 200, { estimate: estimateVideoGeneration({ ...common, providerId: String(input.providerId || ''), model: String(input.model || '') }) });
      }

      if (url.pathname === '/api/v1/generation/jobs' && req.method === 'POST') {
        requireScope(principal, 'generation:create');
        const input = await readJson(req, 12 * 1024 * 1024);
        await requireProject(principal, String(input.projectId || ''), 'write');
        const result = await videoOrchestrator.enqueue(input, { clientId: principal.clientId, idempotencyKey: String(req.headers['idempotency-key'] || '').trim() || undefined });
        return json(res, 202, {
          jobs: result.jobs.map(normalizedJob),
          queuePosition: result.queuePosition,
          idempotentReplay: result.idempotentReplay === true,
          selectedPlan: {
            selected: result.plan?.selected ? { providerId: result.plan.selected.providerId, model: result.plan.selected.model } : null,
            fallback: result.plan?.fallback ? { providerId: result.plan.fallback.providerId, model: result.plan.fallback.model } : null,
            estimatedCost: result.plan?.estimatedCost ?? null,
          },
        });
      }

      if (url.pathname === '/api/v1/generation/jobs' && req.method === 'GET') {
        requireScope(principal, 'generation:read');
        const projectId = String(url.searchParams.get('projectId') || '');
        await requireProject(principal, projectId, 'read');
        const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : 50;
        const offset = url.searchParams.has('offset') ? Number(url.searchParams.get('offset')) : 0;
        if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !Number.isInteger(offset) || offset < 0 || offset > 1000000) {
          return apiError(res, 400, 'invalid_pagination', 'limit deve ser 1-200 e offset um inteiro não negativo.', requestId);
        }
        const allJobs = videoOrchestrator.list().filter(job => job.projectId === projectId);
        const jobs = allJobs.slice(offset, offset + limit);
        return json(res, 200, { jobs: jobs.map(normalizedJob), page: { limit, offset, total: allJobs.length, hasMore: offset + limit < allJobs.length } });
      }

      match = url.pathname.match(/^\/api\/v1\/generation\/jobs\/([a-f0-9-]{36})(?:\/(retry))?$/i);
      if (match && match[2] === 'retry' && req.method === 'POST') {
        requireScope(principal, 'generation:create');
        const original = videoOrchestrator.list().find(item => item.id === match[1]);
        if (!original) return apiError(res, 404, 'job_not_found', 'Job não encontrado.', requestId);
        await requireProject(principal, original.projectId, 'write');
        if (typeof videoOrchestrator.retry !== 'function') return apiError(res, 501, 'job_retry_unavailable', 'Reexecução não disponível neste orquestrador.', requestId);
        const result = await videoOrchestrator.retry(match[1]);
        return json(res, 202, { jobs: (result.jobs || []).map(normalizedJob), queuePosition: result.queuePosition, selectedPlan: result.plan || null });
      }
      if (match && !match[2] && req.method === 'GET') {
        requireScope(principal, 'generation:read');
        const job = videoOrchestrator.list().find(item => item.id === match[1]);
        if (!job) return apiError(res, 404, 'job_not_found', 'Job não encontrado.', requestId);
        await requireProject(principal, job.projectId, 'read');
        return json(res, 200, { job: normalizedJob(job) });
      }
      if (match && !match[2] && req.method === 'DELETE') {
        requireScope(principal, 'generation:cancel');
        const job = videoOrchestrator.list().find(item => item.id === match[1]);
        if (!job) return apiError(res, 404, 'job_not_found', 'Job não encontrado.', requestId);
        await requireProject(principal, job.projectId, 'write');
        if (typeof videoOrchestrator.cancel !== 'function') return apiError(res, 501, 'job_cancellation_unavailable', 'Cancelamento não disponível neste orquestrador.', requestId);
        const cancelled = await videoOrchestrator.cancel(match[1]);
        return json(res, 200, { job: normalizedJob(cancelled) });
      }


      const mediaMatch=url.pathname.match(/^\/api\/v1\/projects\/([a-zA-Z0-9_-]{1,128})\/media(?:\/([a-zA-Z0-9_-]{1,128})(?:\/(content))?)?$/);
      if(mediaMatch){
        const [,projectId,assetId,contentRoute]=mediaMatch;
        if(!objectStorage)return apiError(res,501,'media_storage_unavailable','Armazenamento de mídia indisponível.',requestId);
        const assets=()=>{const rows=projectData.snapshot(projectId).collections?.assets;return Array.isArray(rows)?rows:[];};
        if(!assetId&&req.method==='GET'){
          requireScope(principal,'media:read');await requireProject(principal,projectId,'read');
          const limit=url.searchParams.has('limit')?Number(url.searchParams.get('limit')):50,offset=url.searchParams.has('offset')?Number(url.searchParams.get('offset')):0;
          if(!Number.isInteger(limit)||limit<1||limit>200||!Number.isInteger(offset)||offset<0||offset>1000000)return apiError(res,400,'invalid_pagination','limit deve ser 1-200 e offset não negativo.',requestId);
          const all=assets().filter(a=>a&&(!a.projectId||a.projectId===projectId)).map(a=>({...a,projectId,kind:a.kind||'media'})),page=all.slice(offset,offset+limit);
          const media=await Promise.all(page.map(async a=>{let available=false;try{await objectStorage.get(projectId,a.id);available=true;}catch{}return {...a,kind:a.kind||'media',available};}));
          return json(res,200,{projectId,media,page:{limit,offset,total:all.length,hasMore:offset+limit<all.length}});
        }
        if(assetId&&!contentRoute&&req.method==='GET'){
          requireScope(principal,'media:read');await requireProject(principal,projectId,'read');
          const asset=assets().find(a=>a?.id===assetId);if(!asset)return apiError(res,404,'media_not_found','Ativo não encontrado.',requestId);
          let available=false;try{await objectStorage.get(projectId,assetId);available=true;}catch{}
          return json(res,200,{media:{...asset,projectId,kind:asset.kind||'media',available}});
        }
        if(assetId&&contentRoute==='content'&&req.method==='PUT'){
          requireScope(principal,'media:write');await requireProject(principal,projectId,'write');
          if(assets().some(a=>a?.id===assetId))return apiError(res,409,'media_conflict','Já existe um ativo com este identificador.',requestId);
          const length=Number(req.headers['content-length']);if(Number.isFinite(length)&&length>objectStorage.maxBytes)return apiError(res,413,'payload_too_large','O arquivo excede o limite de upload.',requestId);
          const declared=String(req.headers['content-type']||'application/octet-stream').split(';')[0].trim(),mimeType=/^[a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+*-]+$/.test(declared)?declared:'application/octet-stream';
          const stored=await objectStorage.put(req,{projectId,objectId:assetId,filename:String(req.headers['x-file-name']||'arquivo').slice(0,180),mimeType});
          const asset={id:stored.id,projectId,kind:'media',filename:stored.filename,mimeType:stored.mimeType,size:stored.size,sha256:stored.sha256,status:'available',sourceUrl:'/api/v1/projects/'+projectId+'/media/'+stored.id+'/content',createdAt:stored.createdAt,updatedAt:stored.createdAt};
          try{const saved=await projectData.sync({projectId,collections:{assets:[asset]}});if(!saved?.accepted)throw Object.assign(new Error('O ativo não foi registrado no projeto.'),{status:409});}
          catch(error){await objectStorage.remove(projectId,stored.id).catch(()=>{});throw error;}
          return json(res,201,{media:asset});
        }
        if(assetId&&contentRoute==='content'&&req.method==='GET'){
          requireScope(principal,'media:read');await requireProject(principal,projectId,'read');
          const asset=assets().find(a=>a?.id===assetId);if(!asset)return apiError(res,404,'media_not_found','Ativo não encontrado.',requestId);
          const stored=await objectStorage.get(projectId,assetId),filename=String(asset.filename||'arquivo').replace(/[^a-zA-Z0-9._-]/g,'_').slice(0,180)||'arquivo';
          res.writeHead(200,{'content-type':String(asset.mimeType||'application/octet-stream'),'content-length':stored.metadata.size,'content-disposition':'attachment; filename="'+filename+'"','cache-control':'private, no-store','x-content-type-options':'nosniff'});
          createReadStream(stored.path).on('error',()=>{if(!res.headersSent)apiError(res,404,'media_not_found','Arquivo não encontrado.',requestId);else res.destroy?.();}).pipe(res);return true;
        }
        if(assetId&&!contentRoute&&req.method==='DELETE'){
          requireScope(principal,'media:write');await requireProject(principal,projectId,'write');
          const current=assets(),asset=current.find(a=>a?.id===assetId);if(!asset)return apiError(res,404,'media_not_found','Ativo não encontrado.',requestId);
          if(asset.kind==='export')return apiError(res,409,'media_in_use','Exportações devem ser removidas por operação específica.',requestId);
          const keys=new Set(['assetId','objectId','maskAssetId','sourceObjectId','mediaId']);
          const contains=(v,k='')=>{if(v===assetId&&keys.has(k))return true;if(Array.isArray(v))return v.some(x=>contains(x,k));if(!v||typeof v!=='object')return false;return Object.entries(v).some(([key,value])=>key!=='assets'&&contains(value,key));};
          const collections=projectData.snapshot(projectId).collections||{};
          if(Object.entries(collections).some(([name,rows])=>name!=='assets'&&Array.isArray(rows)&&rows.some(record=>contains(record))))return apiError(res,409,'media_in_use','O ativo está referenciado por outro recurso do projeto.',requestId);
          const saved=await projectData.sync({projectId,deletions:[{collection:'assets',id:assetId}]});if(!saved?.accepted)return apiError(res,409,'media_not_deleted','O registro do ativo não foi removido.',requestId);
          try{await objectStorage.remove(projectId,assetId);}catch(error){await projectData.sync({projectId,collections:{assets:[asset]}}).catch(()=>{});throw error;}
          return json(res,200,{projectId,deleted:true,assetId});
        }
        return apiError(res,405,'method_not_allowed','Método não permitido para este recurso de mídia.',requestId);
      }
      const renderMatch=url.pathname.match(/^\/api\/v1\/projects\/([a-zA-Z0-9_-]{1,128})\/post-production\/renders$/);
      if(renderMatch&&req.method==='POST'){
        requireScope(principal,'postproduction:run');const projectId=renderMatch[1];await requireProject(principal,projectId,'write');
        if(!videoPostProduction||!objectStorage)return apiError(res,501,'postproduction_unavailable','Serviço de pós-produção indisponível.',requestId);
        const input=await readJson(req,1024*1024);if(!input||typeof input!=='object'||Array.isArray(input))return apiError(res,400,'invalid_render','O corpo deve ser um objeto JSON.',requestId);
        const result=await videoPostProduction.render({...input,projectId}),now=new Date().toISOString(),downloadUrl='/api/v1/projects/'+projectId+'/post-production/exports/'+result.id+'/content';
        const asset={id:result.storageObjectId,projectId,kind:'export',exportId:result.id,filename:result.filename,mimeType:'video/mp4',size:result.sizeBytes,sha256:null,status:'available',format:result.format,codec:result.codec,width:result.width,height:result.height,durationSeconds:result.durationSeconds,audioPresent:result.audioPresent,visualEditsRendered:result.visualEditsRendered,createdAt:now,updatedAt:now,sourceUrl:downloadUrl};
        try{const saved=await projectData.sync({projectId,collections:{assets:[asset]}});if(!saved?.accepted)throw Object.assign(new Error('A exportação foi renderizada, mas não pôde ser registrada no projeto.'),{status:409});}
        catch(error){await objectStorage.remove(projectId,result.storageObjectId).catch(()=>{});throw error;}
        return json(res,201,{export:{...asset,downloadUrl},render:{format:result.format,codec:result.codec,width:result.width,height:result.height,durationSeconds:result.durationSeconds,sizeBytes:result.sizeBytes,audioPresent:result.audioPresent,visualEditsRendered:result.visualEditsRendered,pixelMasksRendered:result.pixelMasksRendered,stabilizedClips:result.stabilizedClips,enhancedClips:result.enhancedClips}});
      }
      const exportMatch=url.pathname.match(/^\/api\/v1\/projects\/([a-zA-Z0-9_-]{1,128})\/post-production\/exports\/([a-f0-9-]{36})(?:\/(content))?$/i);
      if(exportMatch){
        const [,projectId,exportId,contentRoute]=exportMatch;requireScope(principal,'media:read');await requireProject(principal,projectId,'read');
        const asset=(projectData.snapshot(projectId).collections?.assets||[]).find(a=>a?.id===exportId&&a?.kind==='export'&&a?.exportId===exportId);
        if(!asset)return apiError(res,404,'export_not_found','Exportação não encontrada neste projeto.',requestId);
        if(!contentRoute&&req.method==='GET')return json(res,200,{export:{...asset,downloadUrl:'/api/v1/projects/'+projectId+'/post-production/exports/'+exportId+'/content'}});
        if(contentRoute==='content'&&req.method==='GET'){
          const stored=await objectStorage.get(projectId,asset.id);
          res.writeHead(200,{'content-type':'video/mp4','content-length':stored.metadata.size,'content-disposition':'attachment; filename="'+String(asset.filename||'export.mp4').replace(/[^a-zA-Z0-9._-]/g,'_')+'"','cache-control':'private, no-store','x-content-type-options':'nosniff'});
          createReadStream(stored.path).on('error',()=>{if(!res.headersSent)apiError(res,404,'export_not_found','Exportação não encontrada.',requestId);else res.destroy?.();}).pipe(res);return true;
        }
        return apiError(res,405,'method_not_allowed','Método não permitido para esta exportação.',requestId);
      }

      return apiError(res, 404, 'not_found', 'Endpoint externo não encontrado.', requestId);
    } catch (error) {
      const status = Number.isInteger(error.status) ? error.status : 500;
      const code = String(error.code || (status === 403 ? 'forbidden' : status === 400 ? 'bad_request' : status === 404 ? 'not_found' : 'internal_error'));
      if (status >= 500) process.stderr.write('[external-api] ' + code + ': ' + String(error.message || error).slice(0, 300) + '\n');
      return apiError(res, status, code, status >= 500 ? 'Falha interna ao processar a solicitação.' : String(error.message || 'Solicitação inválida.'), requestId);
    }
  };
}

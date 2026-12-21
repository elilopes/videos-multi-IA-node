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
    cancellable: false,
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

      if (url.pathname === '/api/v1/projects' && req.method === 'GET') {
        requireScope(principal, 'projects:read');
        if (typeof projectData.projectIds !== 'function') {
          return apiError(res, 501, 'project_listing_unavailable', 'Listagem de projetos indisponível neste armazenamento.', requestId);
        }
        const projects = [];
        for (const projectId of projectData.projectIds()) {
          if (await authorizeProject(principal, projectId, 'read') !== true) continue;
          const snapshot = projectData.snapshot(projectId);
          projects.push({
            projectId,
            updatedAt: snapshot.updatedAt || null,
            collections: Object.fromEntries(Object.entries(snapshot.collections || {}).map(([name, records]) => [name, Array.isArray(records) ? records.length : 0])),
          });
        }
        return json(res, 200, { projects });
      }

      let match = url.pathname.match(/^\/api\/v1\/projects\/([a-zA-Z0-9_-]{1,128})\/(snapshot|timeline|context|scenes|characters)$/);
      if (match) {
        const [, projectId, resource] = match;
        const scope = resource === 'context' ? 'context:read' : 'projects:read';
        requireScope(principal, scope);
        await requireProject(principal, projectId, 'read');

        if ((resource === 'scenes' || resource === 'characters') && req.method === 'GET') {
          const snapshot = projectData.snapshot(projectId);
          const records = snapshot.collections?.[resource];
          return json(res, 200, { projectId, [resource]: Array.isArray(records) ? records : [] });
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
          const characterIds = Array.isArray(input.characterIds) ? input.characterIds.slice(0, 20) : [];
          if (characterIds.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id))) {
            return apiError(res, 400, 'invalid_character_ids', 'characterIds contém identificadores inválidos.', requestId);
          }
          const context = buildContext({
            projectId,
            sceneId: String(input.sceneId || ''),
            characterIds,
            environmentId: String(input.environmentId || ''),
          });
          return json(res, 200, { context });
        }
        return apiError(res, 405, 'method_not_allowed', 'Método não permitido para este recurso.', requestId);
      }

      if (url.pathname === '/api/v1/providers' && req.method === 'GET') {
        requireScope(principal, 'providers:read');
        return json(res, 200, { models: listVideoModelCapabilities() });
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
          const defaults = { kling: Number(common.durationSeconds) > 30 ? 'kling-4.5-preview' : 'kling-4.0', veo: 'veo-3.1-fast-generate-001', runway: 'Gen-4.5' };
          const estimates = allowed.filter(id => ['kling', 'veo', 'runway', 'replicate', 'fal'].includes(id)).map(providerId =>
            estimateVideoGeneration({ ...common, providerId, model: input.models?.[providerId] || defaults[providerId] || input.model || '' }));
          return json(res, 200, { estimates });
        }
        return json(res, 200, { estimate: estimateVideoGeneration({ ...common, providerId: String(input.providerId || ''), model: String(input.model || '') }) });
      }

      if (url.pathname === '/api/v1/generation/jobs' && req.method === 'POST') {
        requireScope(principal, 'generation:create');
        const input = await readJson(req, 12 * 1024 * 1024);
        await requireProject(principal, String(input.projectId || ''), 'write');
        const result = await videoOrchestrator.enqueue(input);
        return json(res, 202, {
          jobs: result.jobs.map(normalizedJob),
          queuePosition: result.queuePosition,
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
        const jobs = videoOrchestrator.list().filter(job => job.projectId === projectId);
        return json(res, 200, { jobs: jobs.map(normalizedJob) });
      }

      match = url.pathname.match(/^\/api\/v1\/generation\/jobs\/([a-f0-9-]{36})$/i);
      if (match && req.method === 'GET') {
        requireScope(principal, 'generation:read');
        const job = videoOrchestrator.list().find(item => item.id === match[1]);
        if (!job) return apiError(res, 404, 'job_not_found', 'Job não encontrado.', requestId);
        await requireProject(principal, job.projectId, 'read');
        return json(res, 200, { job: normalizedJob(job) });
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

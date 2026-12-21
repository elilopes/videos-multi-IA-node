const DEFAULT_BASE_URL = 'http://127.0.0.1:8787/api/v1';

export class MultiAIAPIError extends Error {
  constructor(message, { status = 0, code = 'api_error', details = null, requestId = null } = {}) {
    super(message);
    this.name = 'MultiAIAPIError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

function encode(value) {
  return encodeURIComponent(String(value));
}

function queryString(values = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const result = params.toString();
  return result ? `?${result}` : '';
}

export class MultiAIClient {
  constructor({ baseUrl = DEFAULT_BASE_URL, token, fetch: fetchImpl = globalThis.fetch, timeoutMs = 30_000 } = {}) {
    if (typeof baseUrl !== 'string' || !/^https?:\/\//i.test(baseUrl)) throw new TypeError('baseUrl deve ser uma URL HTTP(S).');
    if (typeof token !== 'string' || !token.trim()) throw new TypeError('token Bearer obrigatório.');
    if (typeof fetchImpl !== 'function') throw new TypeError('Fetch API indisponível; informe fetch explicitamente.');
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1) throw new TypeError('timeoutMs deve ser positivo.');
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.token = token;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async request(path, { method = 'GET', body, headers = {}, raw = false, idempotencyKey, timeoutMs = this.timeoutMs } = {}) {
    const requestHeaders = new Headers(headers);
    requestHeaders.set('Authorization', `Bearer ${this.token}`);
    if (body !== undefined && !(body instanceof ArrayBuffer) && !ArrayBuffer.isView(body) && !(typeof Blob !== 'undefined' && body instanceof Blob)) {
      requestHeaders.set('Content-Type', 'application/json');
      body = JSON.stringify(body);
    }
    if (idempotencyKey) requestHeaders.set('Idempotency-Key', idempotencyKey);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Request timed out')), timeoutMs);
    try {
      const response = await this.fetch(`${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`, {
        method, headers: requestHeaders, body, signal: controller.signal
      });
      if (!response.ok) {
        let payload = null;
        try { payload = await response.clone().json(); } catch {}
        const error = payload?.error || payload || {};
        throw new MultiAIAPIError(error.message || response.statusText || 'Falha na API MultiAI.', {
          status: response.status, code: error.code || 'http_error', details: error.details ?? null,
          requestId: response.headers.get('x-request-id')
        });
      }
      if (raw) return new Uint8Array(await response.arrayBuffer());
      if (response.status === 204) return null;
      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('application/json')) return response.json();
      return response.text();
    } catch (error) {
      if (error instanceof MultiAIAPIError) throw error;
      if (error?.name === 'AbortError' || controller.signal.aborted) {
        throw new MultiAIAPIError('Tempo limite da requisição excedido.', { code: 'timeout' });
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  health() { return this.request('/health'); }
  listProjects() { return this.request('/projects'); }
  createProject(input) { return this.request('/projects', { method: 'POST', body: input }); }
  getProject(projectId) { return this.request(`/projects/${encode(projectId)}`); }
  updateProject(projectId, input) { return this.request(`/projects/${encode(projectId)}`, { method: 'PATCH', body: input }); }
  snapshot(projectId) { return this.request(`/projects/${encode(projectId)}/snapshot`); }
  timeline(projectId, options = {}) { return this.request(`/projects/${encode(projectId)}/timeline${queryString(options)}`); }
  searchProject(projectId, options = {}) { return this.request(`/projects/${encode(projectId)}/search${queryString(options)}`); }
  buildContext(projectId, input) { return this.request(`/projects/${encode(projectId)}/context`, { method: 'POST', body: input }); }

  listScenes(projectId, options = {}) { return this.request(`/projects/${encode(projectId)}/scenes${queryString(options)}`); }
  createScene(projectId, input) { return this.request(`/projects/${encode(projectId)}/scenes`, { method: 'POST', body: input }); }
  getScene(projectId, sceneId) { return this.request(`/projects/${encode(projectId)}/scenes/${encode(sceneId)}`); }
  updateScene(projectId, sceneId, input) { return this.request(`/projects/${encode(projectId)}/scenes/${encode(sceneId)}`, { method: 'PATCH', body: input }); }
  deleteScene(projectId, sceneId) { return this.request(`/projects/${encode(projectId)}/scenes/${encode(sceneId)}`, { method: 'DELETE' }); }

  listCharacters(projectId, options = {}) { return this.request(`/projects/${encode(projectId)}/characters${queryString(options)}`); }
  createCharacter(projectId, input) { return this.request(`/projects/${encode(projectId)}/characters`, { method: 'POST', body: input }); }
  getCharacter(projectId, characterId) { return this.request(`/projects/${encode(projectId)}/characters/${encode(characterId)}`); }
  updateCharacter(projectId, characterId, input) { return this.request(`/projects/${encode(projectId)}/characters/${encode(characterId)}`, { method: 'PATCH', body: input }); }
  deleteCharacter(projectId, characterId) { return this.request(`/projects/${encode(projectId)}/characters/${encode(characterId)}`, { method: 'DELETE' }); }

  listProviders() { return this.request('/providers'); }
  listProviderModels(providerId) { return this.request(`/providers/${encode(providerId)}/models`); }
  providerAccounts() { return this.request('/providers/accounts'); }
  listCredentials() { return this.request('/providers/credentials'); }
  saveCredential(providerId, input) { return this.request(`/providers/${encode(providerId)}/credentials`, { method: 'PUT', body: input }); }
  deleteCredential(providerId) { return this.request(`/providers/${encode(providerId)}/credentials`, { method: 'DELETE' }); }
  testCredential(providerId) { return this.request(`/providers/${encode(providerId)}/credentials/test`, { method: 'POST' }); }

  estimateGeneration(input) { return this.request('/generation/estimates', { method: 'POST', body: input }); }
  listGenerationJobs(projectId, options = {}) { return this.request(`/generation/jobs${queryString({ projectId, ...options })}`); }
  createGenerationJob(input, { idempotencyKey } = {}) { return this.request('/generation/jobs', { method: 'POST', body: input, idempotencyKey }); }
  getGenerationJob(jobId) { return this.request(`/generation/jobs/${encode(jobId)}`); }
  cancelGenerationJob(jobId) { return this.request(`/generation/jobs/${encode(jobId)}`, { method: 'DELETE' }); }
  retryGenerationJob(jobId) { return this.request(`/generation/jobs/${encode(jobId)}/retry`, { method: 'POST', body: {} }); }

  listMedia(projectId, options = {}) { return this.request(`/projects/${encode(projectId)}/media${queryString(options)}`); }
  getMedia(projectId, assetId) { return this.request(`/projects/${encode(projectId)}/media/${encode(assetId)}`); }
  deleteMedia(projectId, assetId) { return this.request(`/projects/${encode(projectId)}/media/${encode(assetId)}`, { method: 'DELETE' }); }
  async uploadMedia(projectId, assetId, bytes, { filename, mimeType = 'application/octet-stream' } = {}) {
    if (!(bytes instanceof Uint8Array) && !(bytes instanceof ArrayBuffer) && !ArrayBuffer.isView(bytes)) throw new TypeError('bytes deve ser Uint8Array, ArrayBuffer ou TypedArray.');
    return this.request(`/projects/${encode(projectId)}/media/${encode(assetId)}/content`, {
      method: 'PUT', body: bytes, headers: { 'Content-Type': mimeType, ...(filename ? { 'X-File-Name': filename } : {}) }
    });
  }
  downloadMedia(projectId, assetId) { return this.request(`/projects/${encode(projectId)}/media/${encode(assetId)}/content`, { raw: true }); }
  renderProject(projectId, input, { timeoutMs = 10 * 60_000 } = {}) {
    return this.request(`/projects/${encode(projectId)}/post-production/renders`, { method: 'POST', body: input, timeoutMs });
  }
  getExport(projectId, exportId) { return this.request(`/projects/${encode(projectId)}/post-production/exports/${encode(exportId)}`); }
  downloadExport(projectId, exportId) { return this.request(`/projects/${encode(projectId)}/post-production/exports/${encode(exportId)}/content`, { raw: true }); }
}

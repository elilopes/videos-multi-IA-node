export type ApiError = { error: { code: string; message: string; requestId?: string } };
export type GenerationJob = {
  id: string; projectId: string; videoId?: string; sceneId?: string | null;
  status: string; progress: number | null; providerId: string | null; model: string | null;
  createdAt: string; updatedAt: string; finishedAt: string | null; resultUrl: string | null;
  error: string | null; cancellable: boolean;
};
export type Page = { limit: number; offset: number; total: number; hasMore: boolean };
export type ProjectSummary = { projectId: string; name?: string | null; description?: string; archived?: boolean; updatedAt?: string | null; collections?: Record<string, number> };
export type CreateJobInput = {
  projectId: string; videoId: string; sceneId?: string; prompt?: string;
  variantsCount?: number; [key: string]: unknown;
};
export class MultiAIApiError extends Error {
  constructor(message: string, public readonly status: number, public readonly code: string, public readonly requestId?: string) {
    super(message); this.name = 'MultiAIApiError';
  }
}
export class MultiAIClient {
  private readonly baseUrl: string;
  constructor(options: { baseUrl: string; token: string; fetch?: typeof fetch }) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.token = options.token;
    this.fetchImpl = options.fetch ?? fetch;
    if (!this.baseUrl) throw new TypeError('baseUrl é obrigatório');
    if (!this.token) throw new TypeError('token é obrigatório');
  }
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set('authorization', 'Bearer ' + this.token);
    headers.set('accept', 'application/json');
    if (init.body !== undefined) headers.set('content-type', 'application/json');
    const response = await this.fetchImpl(this.baseUrl + path, { ...init, headers });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = (data as ApiError)?.error;
      throw new MultiAIApiError(error?.message || 'Falha na API MultiAI', response.status, error?.code || 'http_error', error?.requestId);
    }
    return data as T;
  }
  health() { return this.request<{ status: string; apiVersion: string }>('/health'); }
  listProjects() { return this.request<{ projects: ProjectSummary[] }>('/projects'); }
  getProject(projectId: string) { return this.request<{ project: unknown }>('/projects/' + encodeURIComponent(projectId)); }
  listGenerationJobs(projectId: string, page: { limit?: number; offset?: number } = {}) {
    const query = new URLSearchParams({ projectId, limit: String(page.limit ?? 50), offset: String(page.offset ?? 0) });
    return this.request<{ jobs: GenerationJob[]; page: Page }>('/generation/jobs?' + query);
  }
  getGenerationJob(jobId: string) {
    return this.request<{ job: GenerationJob }>('/generation/jobs/' + encodeURIComponent(jobId));
  }
  createGenerationJob(input: CreateJobInput, idempotencyKey?: string) {
    const headers: Record<string, string> = idempotencyKey ? { 'idempotency-key': idempotencyKey } : {};
    return this.request<{ jobs: GenerationJob[]; queuePosition: number; selectedPlan: unknown }>('/generation/jobs', {
      method: 'POST', headers, body: JSON.stringify(input)
    });
  }
  retryGenerationJob(jobId: string) {
    return this.request<{ jobs: GenerationJob[]; queuePosition: number; selectedPlan: unknown }>('/generation/jobs/' + encodeURIComponent(jobId) + '/retry', { method: 'POST' });
  }
  cancelGenerationJob(jobId: string) {
    return this.request<{ job: GenerationJob }>('/generation/jobs/' + encodeURIComponent(jobId), { method: 'DELETE' });
  }
}

export interface MultiAIClientOptions {
  /** Base URL of the API, including /api/v1. */
  baseUrl?: string;
  /** Application token issued by the workspace administrator. */
  token: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}
export interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: HeadersInit;
  raw?: boolean;
  idempotencyKey?: string;
  timeoutMs?: number;
}
export interface Page { limit: number; offset: number; total: number; hasMore: boolean; }
export interface ProjectSummary { projectId: string; name?: string | null; description?: string; archived?: boolean; updatedAt?: string | null; }
export interface GenerationJob { id: string; projectId: string; status: string; [key: string]: unknown; }
export interface MediaAsset { id: string; projectId: string; filename: string; mimeType: string; size: number; status: string; [key: string]: unknown; }
export class MultiAIAPIError extends Error {
  status: number; code: string; details: unknown; requestId: string | null;
}
export class MultiAIClient {
  constructor(options: MultiAIClientOptions);
  request<T = unknown>(path: string, options?: RequestOptions): Promise<T>;
  health(): Promise<{ status: string; apiVersion: string }>;
  listProjects(): Promise<{ projects: ProjectSummary[] }>;
  createProject(input: { name: string; description?: string }): Promise<{ projectId: string; project: unknown }>;
  getProject(projectId: string): Promise<unknown>;
  updateProject(projectId: string, input: Record<string, unknown>): Promise<unknown>;
  snapshot(projectId: string): Promise<unknown>;
  timeline(projectId: string, options?: Record<string, string | number>): Promise<unknown>;
  searchProject(projectId: string, options?: Record<string, string | number>): Promise<unknown>;
  buildContext(projectId: string, input: Record<string, unknown>): Promise<unknown>;
  listScenes(projectId: string, options?: Record<string, string | number>): Promise<{ scenes: unknown[]; page?: Page }>;
  createScene(projectId: string, input: Record<string, unknown>): Promise<unknown>;
  getScene(projectId: string, sceneId: string): Promise<unknown>;
  updateScene(projectId: string, sceneId: string, input: Record<string, unknown>): Promise<unknown>;
  deleteScene(projectId: string, sceneId: string): Promise<unknown>;
  listCharacters(projectId: string, options?: Record<string, string | number>): Promise<{ characters: unknown[]; page?: Page }>;
  createCharacter(projectId: string, input: Record<string, unknown>): Promise<unknown>;
  getCharacter(projectId: string, characterId: string): Promise<unknown>;
  updateCharacter(projectId: string, characterId: string, input: Record<string, unknown>): Promise<unknown>;
  deleteCharacter(projectId: string, characterId: string): Promise<unknown>;
  listProviders(): Promise<unknown>;
  listProviderModels(providerId: string): Promise<unknown>;
  providerAccounts(): Promise<unknown>;
  listCredentials(): Promise<unknown>;
  saveCredential(providerId: string, input: Record<string, unknown>): Promise<unknown>;
  deleteCredential(providerId: string): Promise<unknown>;
  testCredential(providerId: string): Promise<unknown>;
  estimateGeneration(input: Record<string, unknown>): Promise<unknown>;
  listGenerationJobs(projectId: string, options?: Record<string, string | number>): Promise<{ jobs: GenerationJob[]; page?: Page }>;
  createGenerationJob(input: Record<string, unknown>, options?: { idempotencyKey?: string }): Promise<unknown>;
  getGenerationJob(jobId: string): Promise<{ job: GenerationJob }>;
  cancelGenerationJob(jobId: string): Promise<unknown>;
  retryGenerationJob(jobId: string): Promise<unknown>;
  listMedia(projectId: string, options?: Record<string, string | number>): Promise<{ media: MediaAsset[]; page?: Page }>;
  getMedia(projectId: string, assetId: string): Promise<{ media: MediaAsset }>;
  deleteMedia(projectId: string, assetId: string): Promise<unknown>;
  uploadMedia(projectId: string, assetId: string, bytes: Uint8Array | ArrayBuffer | ArrayBufferView, options?: { filename?: string; mimeType?: string }): Promise<unknown>;
  downloadMedia(projectId: string, assetId: string): Promise<Uint8Array>;
  renderProject(projectId: string, input: Record<string, unknown>, options?: { timeoutMs?: number }): Promise<unknown>;
  getExport(projectId: string, exportId: string): Promise<unknown>;
  downloadExport(projectId: string, exportId: string): Promise<Uint8Array>;
}

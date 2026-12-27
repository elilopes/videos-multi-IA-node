export type ProviderAuthMode = 'bearer' | 'x-api-key' | 'xi-api-key';
export type ProviderHttpMethod = 'GET' | 'POST' | 'DELETE';
export interface SecureProviderRequest { providerId: string; baseUrl?: string; endpoint: string; method?: ProviderHttpMethod; authMode?: ProviderAuthMode; body?: Record<string, unknown>; }
export interface SecureProviderResponse { status: number; ok: boolean; content_type: string; retry_after: string; body: string; }
/** Web transport boundary. Credentials are resolved only by the Node server vault. */
export async function secureProviderRequest(request: SecureProviderRequest): Promise<SecureProviderResponse> {
  const response = await fetch('/api/providers/request', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ providerId: request.providerId, endpoint: request.endpoint, method: request.method ?? 'POST', body: request.body }) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Falha no transporte autenticado do backend.');
  return data as SecureProviderResponse;
}

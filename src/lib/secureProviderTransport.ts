import { invoke, isTauri } from '@tauri-apps/api/core';

export type ProviderAuthMode = 'bearer' | 'x-api-key' | 'xi-api-key';
export type ProviderHttpMethod = 'GET' | 'POST' | 'DELETE';

export interface SecureProviderRequest {
  providerId: string;
  baseUrl?: string;
  endpoint: string;
  method?: ProviderHttpMethod;
  authMode?: ProviderAuthMode;
  body?: Record<string, unknown>;
}

export interface SecureProviderResponse {
  status: number;
  ok: boolean;
  content_type: string;
  retry_after: string;
  body: string;
}

/**
 * Desktop resolves the credential inside the Tauri process. Web sends only
 * the provider operation to the same-origin Node backend; the API key stays
 * in the server-side encrypted vault and is never sent by this module.
 */
export async function secureProviderRequest(
  request: SecureProviderRequest,
): Promise<SecureProviderResponse> {
  if (isTauri()) {
    return invoke<SecureProviderResponse>('secure_provider_request', {
      providerId: request.providerId,
      baseUrl: request.baseUrl ?? '',
      endpoint: request.endpoint,
      method: request.method ?? 'POST',
      authMode: request.authMode ?? 'bearer',
      body: request.body ?? null,
    });
  }

  const response = await fetch('/api/providers/request', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      providerId: request.providerId,
      endpoint: request.endpoint,
      method: request.method ?? 'POST',
      body: request.body,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Falha no transporte autenticado do backend.');
  }
  return data as SecureProviderResponse;
}

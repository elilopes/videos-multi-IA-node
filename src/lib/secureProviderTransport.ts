import { invoke, isTauri } from '@tauri-apps/api/core';

export type ProviderAuthMode = 'bearer' | 'x-api-key' | 'xi-api-key';
export type ProviderHttpMethod = 'GET' | 'POST' | 'DELETE';

export interface SecureProviderRequest {
  providerId: string;
  baseUrl: string;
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
 * Sends provider traffic through the native Tauri process. The API key is
 * resolved from the OS credential vault and is never passed to the webview.
 * A web deployment must use its own authenticated server-side proxy; it must
 * not fall back to browser fetch with a secret.
 */
export async function secureProviderRequest(
  request: SecureProviderRequest,
): Promise<SecureProviderResponse> {
  if (!isTauri()) {
    throw new Error(
      'Chamadas autenticadas exigem o desktop Tauri. Na versão web, configure um backend seguro; a chave nunca será enviada pelo navegador.',
    );
  }
  const response = await invoke<SecureProviderResponse>('secure_provider_request', {
    providerId: request.providerId,
    baseUrl: request.baseUrl,
    endpoint: request.endpoint,
    method: request.method ?? 'POST',
    authMode: request.authMode ?? 'bearer',
    body: request.body ?? null,
  });
  return response;
}

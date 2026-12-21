import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExternalProviderCatalog, sanitizeProviderAccountStatuses, sanitizeCredentialMetadata } from './external-api-providers.mjs';

test('builds provider catalog only from real model capabilities and configured provider ids', () => {
  const result = buildExternalProviderCatalog({
    models: [
      { providerId: 'kling', model: 'kling-4.0', label: 'Kling 4.0', adapterReady: true },
      { providerId: 'veo', model: 'veo-3.1', label: 'Veo 3.1', adapterReady: false },
    ],
    configuredProviders: ['kling', 'replicate'],
  });
  assert.deepEqual(result.map(item => item.providerId), ['kling', 'replicate', 'veo']);
  assert.equal(result[0].configured, true);
  assert.equal(result[0].adapterReady, true);
  assert.equal(result[1].modelCount, 0);
  assert.equal(result[1].configured, true);
  assert.equal(result[2].adapterReady, false);
});

test('sanitizes account status and never returns provider error details', () => {
  const result = sanitizeProviderAccountStatuses({
    checkedAt: '2026-12-21T00:00:00.000Z',
    providers: [
      { providerId: 'runway', status: 'available', balance: 12, unit: 'credits', raw: { token: 'secret' } },
      { providerId: 'kling', status: 'error', error: 'secret response body' },
    ],
  });
  assert.equal(result.providers[0].balance, 12);
  assert.equal(result.providers[1].message, 'Não foi possível consultar o estado da conta deste provedor.');
  assert.equal(JSON.stringify(result).includes('secret'), false);
  assert.equal(JSON.stringify(result).includes('raw'), false);
});

test('credential metadata is allow-listed and omits secret-shaped properties', () => {
  const result = sanitizeCredentialMetadata([{
    providerId: 'veo', configured: true, credentialType: 'service-account', region: 'us-central1',
    privateKey: 'must-not-leak', apiKey: 'must-not-leak', baseUrl: 'http://localhost:1234',
  }]);
  assert.deepEqual(result, [{ providerId: 'veo', configured: true, credentialType: 'service-account', region: 'us-central1' }]);
});

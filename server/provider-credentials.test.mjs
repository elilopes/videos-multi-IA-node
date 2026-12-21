import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProviderCredential, providerCredentialMetadata } from './provider-credentials.mjs';

const providerOrigins = {
  kling: 'https://api-singapore.klingai.com',
  veo: 'https://aiplatform.googleapis.com',
  runway: 'https://api.dev.runwayml.com',
  'openai-compatible': 'https://api.openai.com',
};

test('normalizes Kling API key and AK/SK credentials without accepting extra properties', () => {
  assert.deepEqual(normalizeProviderCredential('kling', { apiKey: ' key ', model: 'kling-4.0' }, { providerOrigins }), {
    kind: 'api-key', apiKey: 'key', model: 'kling-4.0',
  });
  assert.deepEqual(normalizeProviderCredential('kling', { kind: 'kling-ak-sk', accessKey: 'ak', secretKey: 'sk' }, { providerOrigins }), {
    kind: 'kling-ak-sk', accessKey: 'ak', secretKey: 'sk', model: '',
  });
  assert.throws(() => normalizeProviderCredential('kling', { apiKey: 'key', secret: 'leak' }, { providerOrigins }), /campos não permitidos/);
});

test('validates provider-specific base URLs and local-only HTTP for OpenAI-compatible', () => {
  assert.equal(normalizeProviderCredential('openai-compatible', {
    baseUrl: 'http://127.0.0.1:11434/v1', model: 'llama3',
  }, { providerOrigins }).apiKey, '__NO_AUTH__');
  assert.throws(() => normalizeProviderCredential('openai-compatible', {
    baseUrl: 'http://example.com', apiKey: 'x',
  }, { providerOrigins }), /HTTPS/);
  assert.throws(() => normalizeProviderCredential('runway', {
    apiKey: 'x', baseUrl: 'https://evil.example',
  }, { providerOrigins }), /domínio oficial/);
});

test('validates Google service account and metadata never exposes secret values', () => {
  const account = { type: 'service_account', project_id: 'my-project-123', client_email: 'service@my-project-123.iam.gserviceaccount.com', private_key: 'private' };
  const credential = normalizeProviderCredential('veo', { serviceAccount: account, location: 'us-central1' }, {
    providerOrigins, validateServiceAccount: value => ({ type: value.type, project_id: value.project_id, client_email: value.client_email, private_key: value.private_key }),
  });
  assert.deepEqual(providerCredentialMetadata('veo', credential), {
    providerId: 'veo', configured: true, credentialType: 'google-service-account', region: 'us-central1',
  });
  assert.equal(JSON.stringify(providerCredentialMetadata('veo', credential)).includes('private'), false);
});

test('rejects unknown providers and malformed payloads', () => {
  assert.throws(() => normalizeProviderCredential('not-real', { apiKey: 'x' }, { providerOrigins }), error => error.status === 404);
  assert.throws(() => normalizeProviderCredential('runway', [], { providerOrigins }), /objeto JSON/);
});

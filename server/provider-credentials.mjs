const fail = message => Object.assign(new Error(message), { status: 400, code: 'invalid_credential' });
const text = (value, max, label, { optional = false } = {}) => {
  if (optional && (value === undefined || value === null || value === '')) return '';
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw fail(label + ' inválido.');
  return value.trim();
};
const modelValue = value => {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || value.trim().length > 256) throw fail('Modelo excede 256 caracteres.');
  return value.trim();
};

export function normalizeProviderCredential(providerId, input, { providerOrigins = {}, validateServiceAccount } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('O corpo da credencial deve ser um objeto JSON.');
  const allowed = {
    kling: ['kind', 'accessKey', 'secretKey', 'apiKey', 'model'],
    'openai-compatible': ['baseUrl', 'apiKey', 'model'],
    veo: ['serviceAccount', 'location', 'model'],
  };
  const fields = allowed[providerId] || ['apiKey', 'baseUrl', 'model'];
  if (!providerOrigins[providerId]) throw Object.assign(new Error('Provedor não permitido.'), { status: 404, code: 'provider_not_found' });
  if (Object.keys(input).some(key => !fields.includes(key))) throw fail('A credencial contém campos não permitidos.');
  if (providerId === 'kling') {
    if (input.kind === 'kling-ak-sk') {
      return {
        kind: 'kling-ak-sk',
        accessKey: text(input.accessKey, 4096, 'Access Key'),
        secretKey: text(input.secretKey, 8192, 'Secret Key'),
        model: modelValue(input.model),
      };
    }
    if (input.kind !== undefined && input.kind !== 'api-key') throw fail('Tipo de credencial Kling inválido.');
    return { kind: 'api-key', apiKey: text(input.apiKey, 16384, 'API Key'), model: modelValue(input.model) };
  }
  if (providerId === 'veo') {
    if (typeof validateServiceAccount !== 'function') throw new TypeError('Validador de Service Account não configurado.');
    const serviceAccount = validateServiceAccount(input.serviceAccount);
    const location = input.location === undefined ? 'us-central1' : text(input.location, 32, 'Região');
    if (!/^[a-z0-9-]{2,32}$/.test(location)) throw fail('Região Google Cloud inválida.');
    return { serviceAccount, location, model: modelValue(input.model) };
  }
  if (providerId === 'openai-compatible') {
    let base;
    try { base = new URL(text(input.baseUrl, 2048, 'Base URL')); } catch { throw fail('Base URL inválida.'); }
    const localHost = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(base.hostname);
    const basePath = base.pathname.endsWith('/') ? base.pathname.slice(0, -1) : base.pathname;
    if ((base.protocol !== 'https:' && !(base.protocol === 'http:' && localHost)) || !base.hostname ||
      base.username || base.password || base.search || base.hash || basePath.includes('\\\\') ||
      basePath.split('/').some(part => part === '..' || part === '.')) throw fail('Base URL deve usar HTTPS ou HTTP somente para serviços locais em localhost, sem credenciais ou parâmetros.');
    const apiKey = input.apiKey === undefined || input.apiKey === '' ? '__NO_AUTH__' : text(input.apiKey, 16384, 'API Key');
    return { kind: 'openai-compatible', baseUrl: base.origin + basePath, apiKey, model: modelValue(input.model) };
  }
  const apiKey = text(input.apiKey, 16384, 'API Key');
  const baseUrl = input.baseUrl === undefined || input.baseUrl === '' ? '' : text(input.baseUrl, 2048, 'Base URL');
  if (baseUrl) {
    let base;
    try { base = new URL(baseUrl); } catch { throw fail('Base URL inválida.'); }
    const expected = new URL(providerOrigins[providerId]);
    if (base.protocol !== 'https:' || base.origin !== expected.origin || base.username || base.password ||
      base.search || base.hash || base.pathname.split('/').some(part => part === '.' || part === '..')) {
      throw fail('Use HTTPS e o domínio oficial deste provedor; somente o caminho-base pode ser personalizado.');
    }
  }
  return { kind: 'api-key', apiKey, baseUrl, model: modelValue(input.model) };
}

export function providerCredentialMetadata(providerId, credential) {
  return {
    providerId,
    configured: true,
    credentialType: credential.kind || (credential.serviceAccount ? 'google-service-account' : 'api-key'),
    ...(typeof credential.model === 'string' && credential.model ? { model: credential.model } : {}),
    ...(typeof credential.location === 'string' && credential.location ? { region: credential.location } : {}),
  };
}

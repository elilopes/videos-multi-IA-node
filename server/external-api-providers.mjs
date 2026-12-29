const PROVIDER_NAMES = {
  kling: 'Kling',
  veo: 'Google Vertex AI / Veo',
  runway: 'Runway',
  openai: 'OpenAI / Sora',
  byteplus: 'ByteDance / BytePlus Seedance',
  minimax: 'MiniMax / Hailuo',
  replicate: 'Replicate',
  fal: 'fal.ai',
  local: 'Runtime local',
};

export function buildExternalProviderCatalog({ models = [], configuredProviders = [] } = {}) {
  const configured = new Set(configuredProviders);
  const groups = new Map();
  for (const model of models) {
    if (!model || typeof model.providerId !== 'string' || !model.providerId) continue;
    const current = groups.get(model.providerId) || [];
    current.push({
      model: model.model,
      label: model.label || model.model,
      adapterReady: model.adapterReady === true,
    });
    groups.set(model.providerId, current);
  }
  for (const providerId of configured) if (!groups.has(providerId)) groups.set(providerId, []);
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([providerId, providerModels]) => ({
    providerId,
    name: PROVIDER_NAMES[providerId] || providerId,
    category: providerId === 'local' ? 'offline' : 'video',
    configured: configured.has(providerId),
    adapterReady: providerModels.some(model => model.adapterReady),
    modelCount: providerModels.length,
    models: providerModels,
  }));
}

export function sanitizeProviderAccountStatuses(result) {
  const providers = Array.isArray(result?.providers) ? result.providers : [];
  return {
    checkedAt: typeof result?.checkedAt === 'string' ? result.checkedAt : null,
    providers: providers.filter(item => item && typeof item.providerId === 'string').map(item => ({
      providerId: item.providerId,
      status: ['available', 'error', 'not_supported'].includes(item.status) ? item.status : 'error',
      ...(Number.isFinite(item.balance) ? { balance: item.balance } : {}),
      ...(typeof item.unit === 'string' ? { unit: item.unit.slice(0, 40) } : {}),
      ...(Number.isFinite(item.packageCount) ? { packageCount: item.packageCount } : {}),
      ...(typeof item.checkedAt === 'string' ? { checkedAt: item.checkedAt } : {}),
      ...(typeof item.note === 'string' ? { note: item.note.slice(0, 300) } : {}),
      ...(item.status === 'error' ? { message: 'Não foi possível consultar o estado da conta deste provedor.' } : {}),
    })),
  };
}

export function sanitizeCredentialMetadata(records = []) {
  return records.filter(item => item && typeof item.providerId === 'string').map(item => ({
    providerId: item.providerId,
    configured: item.configured === true,
    ...(typeof item.credentialType === 'string' ? { credentialType: item.credentialType } : {}),
    ...(typeof item.model === 'string' && item.model ? { model: item.model } : {}),
    ...(typeof item.region === 'string' && item.region ? { region: item.region } : {}),
  }));
}

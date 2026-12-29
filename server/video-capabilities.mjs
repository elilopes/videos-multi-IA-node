const modelCatalog = [
  {
    providerId: 'kling', model: 'kling-4.5-preview', label: 'Kling 4.5 Preview',
    minDuration: 3, maxDuration: 45, durationStep: 1, durations: 'range',
    resolutions: ['480p', '1080p'], modes: ['text-to-video', 'image-to-video', 'start-end-transition'],
    audio: { supported: true, optional: false, native: true, priceIncluded: true },
    extension: { supported: false }, adapterReady: true,
    pricing: { billing: 'per-second', currency: 'Kling Units', rates: { '480p': 0.42, '1080p': 1.57 } },
    pricingSource: 'Kling API pricing; rates are published Units/s and may change.'
  },
  {
    providerId: 'kling', model: 'kling-4.0', label: 'Kling 4.0',
    minDuration: 3, maxDuration: 30, durationStep: 1, durations: 'range',
    resolutions: ['720p', '1080p', '4k'], modes: ['text-to-video', 'image-to-video', 'start-end-transition'],
    audio: { supported: true, optional: true, native: true, priceIncluded: true },
    extension: { supported: false, providerDocumented: true, maxDuration: 120 }, adapterReady: true,
    pricing: { billing: 'per-second', currency: 'Kling Units', rates: { '720p': 1, '1080p': 1.5, '4k': 3.5 } },
    pricingSource: 'Kling API pricing; output-only rates, no input video.'
  },
  {
    providerId: 'kling', model: 'kling-4.0-flash', label: 'Kling 4.0 Flash',
    minDuration: 3, maxDuration: 20, durationStep: 1, durations: 'range',
    resolutions: ['720p'], modes: ['text-to-video', 'image-to-video'],
    audio: { supported: true, optional: true, native: true, priceIncluded: true },
    extension: { supported: false }, adapterReady: true,
    pricing: { billing: 'per-second', currency: 'Kling Units', rates: { '720p': 0.6 } },
    pricingSource: 'Kling API pricing; output-only rate.'
  },
  {
    providerId: 'kling', model: 'kling-o1', label: 'Kling O1 Omni Video',
    minDuration: 3, maxDuration: 10, durationStep: 1, durations: 'range',
    resolutions: ['720p', '1080p'], modes: ['text-to-video', 'image-to-video', 'start-end-transition', 'video-to-video'],
    audio: { supported: true, optional: true, native: true, priceIncluded: true },
    extension: { supported: true }, adapterReady: true,
    pricing: { billing: 'per-second', currency: 'Kling Units', rates: { '720p': 1.12, '1080p': 1.68 } },
    pricingSource: 'Kling O1 Omni API pricing; supports reference video continuity.'
  },
  {
    providerId: 'kling', model: 'kling-3.0', label: 'Kling 3.0',
    minDuration: 3, maxDuration: 15, durationStep: 1, durations: 'range',
    resolutions: ['720p', '1080p', '4k'], modes: ['text-to-video', 'image-to-video'],
    audio: { supported: true, optional: true, native: true, priceIncluded: false },
    extension: { supported: false }, adapterReady: true,
    pricing: { billing: 'per-second-audio-tier', currency: 'Kling Units', rates: { '720p': 0.6, '1080p': 0.8, '4k': 3 }, audioRates: { '720p': 0.9, '1080p': 1.2, '4k': 3 } },
    pricingSource: 'Kling API pricing; native-audio rate tier.'
  },
  {
    providerId: 'kling', model: 'kling-2.6', label: 'Kling 2.6',
    minDuration: 5, maxDuration: 10, durationStep: 5, durations: [5, 10],
    resolutions: ['720p', '1080p'], modes: ['text-to-video', 'image-to-video'],
    audio: { supported: true, optional: true, native: true, priceIncluded: false },
    extension: { supported: false }, adapterReady: true,
    pricing: { billing: 'per-second-audio-tier', currency: 'Kling Units', rates: { '720p': 0.5, '1080p': 0.7 }, audioRates: { '720p': 0.8, '1080p': 1.0 } },
    pricingSource: 'Kling 2.6 published API rate estimate.'
  },
  {
    providerId: 'kling', model: 'kling-2.5-turbo', label: 'Kling 2.5 Turbo Pro',
    minDuration: 5, maxDuration: 10, durationStep: 5, durations: [5, 10],
    resolutions: ['720p', '1080p'], modes: ['text-to-video', 'image-to-video'],
    audio: { supported: false, optional: false, native: false },
    extension: { supported: false }, adapterReady: true,
    pricing: { billing: 'per-second', currency: 'Kling Units', rates: { '720p': 0.42, '1080p': 0.7 } },
    pricingSource: 'Kling 2.5 Turbo published API rate estimate.'
  },
  {
    providerId: 'veo', model: 'veo-3.1-generate-001', label: 'Veo 3.1',
    minDuration: 4, maxDuration: 8, durationStep: 2, durations: [4, 6, 8], imageToVideoDurations: [8],
    resolutions: ['720p', '1080p', '4k'], modes: ['text-to-video', 'image-to-video', 'start-end-transition'],
    audio: { supported: true, optional: true, native: true, priceIncluded: false },
    extension: { supported: false, providerDocumented: true }, adapterReady: true,
    pricing: { billing: 'per-generation', currency: 'USD', rates: { '720p': { audio: 0.4, silent: 0.2 }, '1080p': { audio: 0.4, silent: 0.2 }, '4k': { audio: 0.6, silent: 0.4 } } },
    pricingSource: 'Google Cloud Vertex AI published Veo 3.1 price per output.'
  },
  {
    providerId: 'veo', model: 'veo-3.1-fast-generate-001', label: 'Veo 3.1 Fast',
    minDuration: 4, maxDuration: 8, durationStep: 2, durations: [4, 6, 8], imageToVideoDurations: [8],
    resolutions: ['720p', '1080p'], modes: ['text-to-video', 'image-to-video', 'start-end-transition'],
    audio: { supported: true, optional: true, native: true, priceIncluded: false },
    extension: { supported: false, providerDocumented: true }, adapterReady: true,
    pricing: { billing: 'per-generation', currency: 'USD', rates: { '720p': { audio: 0.1, silent: 0.08 }, '1080p': { audio: 0.12, silent: 0.1 } } },
    pricingSource: 'Google Cloud Vertex AI published Veo 3.1 Fast price per output.'
  },
  {
    providerId: 'veo', model: 'veo-3.1-lite-generate-001', label: 'Veo 3.1 Lite',
    minDuration: 4, maxDuration: 8, durationStep: 2, durations: [4, 6, 8], imageToVideoDurations: [8],
    resolutions: ['720p', '1080p'], modes: ['text-to-video', 'image-to-video'],
    audio: { supported: true, optional: true, native: true, priceIncluded: false },
    extension: { supported: true }, adapterReady: false,
    pricing: { billing: 'per-generation', currency: 'USD', rates: { '720p': { audio: 0.05, silent: 0.03 }, '1080p': { audio: 0.08, silent: 0.05 } } },
    pricingSource: 'Google Cloud Vertex AI published Veo 3.1 Lite price per output.'
  },
  {
    providerId: 'runway', model: 'Gen-4.5', label: 'Runway Gen-4.5',
    minDuration: 2, maxDuration: 10, durationStep: 1, durations: 'range',
    resolutions: ['720p'], modes: ['text-to-video', 'image-to-video'],
    audio: { supported: false, optional: false, native: false },
    extension: { supported: false }, adapterReady: true,
    pricing: { billing: 'per-second', currency: 'Runway credits', rates: { '720p': 12 } },
    pricingSource: 'Runway Dev published Gen-4.5 rate; verify the billing account/endpoint.'
  },
  {
    providerId: 'runway', model: 'Gen-4 Turbo', label: 'Runway Gen-4 Turbo',
    minDuration: 5, maxDuration: 10, durationStep: 5, durations: [5, 10],
    resolutions: ['720p'], modes: ['image-to-video'],
    audio: { supported: false, optional: false, native: false },
    extension: { supported: false }, adapterReady: true,
    pricing: { billing: 'per-second', currency: 'Runway credits', rates: { '720p': 5 } },
    pricingSource: 'Runway Dev published Gen-4 Turbo rate (5 credits/s).'
  },
  {
    providerId: 'openai', model: 'sora-2', label: 'OpenAI Sora 2',
    minDuration: 4, maxDuration: 12, durationStep: 4, durations: [4, 8, 12],
    resolutions: ['720p'], modes: ['text-to-video', 'image-to-video'],
    audio: { supported: true, optional: false, native: true, priceIncluded: true },
    extension: { supported: false }, adapterReady: true,
    pricing: { billing: 'per-second', currency: 'USD', rates: { '720p': 0.1 } },
    pricingSource: 'OpenAI Sora 2 published API pricing ($0.10/s at 720p).'
  },
  {
    providerId: 'openai', model: 'sora-2-pro', label: 'OpenAI Sora 2 Pro',
    minDuration: 4, maxDuration: 12, durationStep: 4, durations: [4, 8, 12],
    resolutions: ['720p', '1080p'], modes: ['text-to-video', 'image-to-video'],
    audio: { supported: true, optional: false, native: true, priceIncluded: true },
    extension: { supported: false }, adapterReady: true,
    pricing: { billing: 'per-second', currency: 'USD', rates: { '720p': 0.3, '1080p': 0.5 } },
    pricingSource: 'OpenAI Sora 2 Pro published API pricing ($0.30/s 720p, $0.50/s 1080p).'
  },
  {
    providerId: 'byteplus', model: 'seedance-1-0-lite', label: 'BytePlus Seedance 1.0 Lite',
    minDuration: 5, maxDuration: 10, durationStep: 5, durations: [5, 10],
    resolutions: ['480p', '720p'], modes: ['text-to-video', 'image-to-video', 'start-end-transition'],
    audio: { supported: false, optional: false, native: false },
    extension: { supported: false }, adapterReady: true,
    pricing: { billing: 'per-second', currency: 'USD', rates: { '480p': 0.036, '720p': 0.072 } },
    pricingSource: 'BytePlus ModelArk Seedance 1.0 Lite published API reference pricing.'
  },
  {
    providerId: 'byteplus', model: 'seedance-1-0-pro', label: 'BytePlus Seedance 1.0 Pro',
    minDuration: 5, maxDuration: 10, durationStep: 5, durations: [5, 10],
    resolutions: ['480p', '720p', '1080p'], modes: ['text-to-video', 'image-to-video', 'start-end-transition'],
    audio: { supported: false, optional: false, native: false },
    extension: { supported: false }, adapterReady: true,
    pricing: { billing: 'per-second', currency: 'USD', rates: { '480p': 0.05, '720p': 0.1, '1080p': 0.18 } },
    pricingSource: 'BytePlus ModelArk Seedance 1.0 Pro published API reference pricing.'
  },
  {
    providerId: 'byteplus', model: 'seedance-1-5-pro', label: 'BytePlus Seedance 1.5 Pro',
    minDuration: 4, maxDuration: 12, durationStep: 1, durations: 'range',
    resolutions: ['480p', '720p', '1080p'], modes: ['text-to-video', 'image-to-video', 'start-end-transition', 'video-to-video'],
    audio: { supported: true, optional: true, native: true, priceIncluded: false },
    extension: { supported: false }, adapterReady: true,
    pricing: { billing: 'per-second-audio-tier', currency: 'USD', rates: { '480p': 0.04, '720p': 0.08, '1080p': 0.15 }, audioRates: { '480p': 0.06, '720p': 0.12, '1080p': 0.22 } },
    pricingSource: 'BytePlus ModelArk Seedance 1.5 Pro reference pricing.'
  },
  {
    providerId: 'minimax', model: 'MiniMax-Hailuo-2.3', label: 'MiniMax Hailuo 2.3',
    minDuration: 6, maxDuration: 10, durationStep: 4, durations: [6, 10],
    resolutions: ['720p', '768p', '1080p'], modes: ['text-to-video', 'image-to-video', 'start-end-transition'],
    audio: { supported: false, optional: false, native: false },
    extension: { supported: false }, adapterReady: true,
    pricing: { billing: 'per-generation', currency: 'USD', rates: { '720p': 0.28, '768p': 0.28, '1080p': 0.49 } },
    pricingSource: 'MiniMax Hailuo 2.3 published API reference pricing (720p maps to 768P).'
  },
  {
    providerId: 'minimax', model: 'MiniMax-Hailuo-2.3-Fast', label: 'MiniMax Hailuo 2.3 Fast',
    minDuration: 6, maxDuration: 10, durationStep: 4, durations: [6, 10],
    resolutions: ['720p', '768p', '1080p'], modes: ['text-to-video', 'image-to-video'],
    audio: { supported: false, optional: false, native: false },
    extension: { supported: false }, adapterReady: true,
    pricing: { billing: 'per-generation', currency: 'USD', rates: { '720p': 0.19, '768p': 0.19, '1080p': 0.33 } },
    pricingSource: 'MiniMax Hailuo 2.3 Fast published API reference pricing.'
  },
  {
    providerId: 'minimax', model: 'MiniMax-Hailuo-02', label: 'MiniMax Hailuo 02',
    minDuration: 6, maxDuration: 10, durationStep: 4, durations: [6, 10],
    resolutions: ['512p', '720p', '768p', '1080p'], modes: ['text-to-video', 'image-to-video', 'start-end-transition'],
    audio: { supported: false, optional: false, native: false },
    extension: { supported: false }, adapterReady: true,
    pricing: { billing: 'per-generation', currency: 'USD', rates: { '512p': 0.1, '720p': 0.28, '768p': 0.28, '1080p': 0.49 } },
    pricingSource: 'MiniMax Hailuo 02 published API reference pricing.'
  }
];

const cloneCap = item => ({
  ...item,
  pricing: item.pricing
    ? {
        ...item.pricing,
        rates: { ...item.pricing.rates },
        ...(item.pricing.audioRates ? { audioRates: { ...item.pricing.audioRates } } : {})
      }
    : null
});

const find = (providerId, model) => modelCatalog.find(item => item.providerId === providerId && item.model === model) || null;

export function listVideoModelCapabilities() {
  return modelCatalog.map(cloneCap);
}

export function getVideoModelCapability(providerId, model) {
  const item = find(providerId, model);
  if (item) return cloneCap(item);
  return {
    providerId,
    model,
    label: model || 'Modelo configurado pelo usuário',
    minDuration: null,
    maxDuration: null,
    durations: null,
    resolutions: [],
    modes: ['text-to-video', 'image-to-video', 'start-end-transition', 'video-to-video'],
    audio: { supported: null, optional: null, native: null },
    extension: { supported: null },
    adapterReady: ['replicate', 'fal'].includes(providerId),
    capabilityVerified: false,
    pricing: null,
    pricingSource: null
  };
}

export function validateVideoGenerationRequest(input, { requireAdapter = false } = {}) {
  const providerId = String(input.providerId || '');
  const model = String(input.model || '');
  const cap = getVideoModelCapability(providerId, model);
  const errors = [];
  const warnings = [];
  if (requireAdapter && !cap.adapterReady) {
    errors.push('O adaptador ainda não está habilitado para este modelo.');
  }
  const duration = Number(input.durationSeconds);
  const resolution = String(input.resolution || '720p').toLowerCase();
  const mode = input.transitionMode ? 'start-end-transition' : String(input.mode || 'text-to-video');
  const audio = input.audioMode === 'with-audio';
  if (!Number.isFinite(duration) || duration <= 0) errors.push('Informe uma duração válida.');
  if (cap.minDuration !== null) {
    const durationOk = Array.isArray(cap.durations)
      ? cap.durations.includes(duration)
      : duration >= cap.minDuration && duration <= cap.maxDuration && Number.isInteger((duration - cap.minDuration) / cap.durationStep);
    if (!durationOk) {
      errors.push(
        'Duração incompatível com ' + cap.label + '. Limites: ' +
        (Array.isArray(cap.durations) ? cap.durations.join(', ') : cap.minDuration + '–' + cap.maxDuration) +
        ' segundos.'
      );
    }
    if (!cap.resolutions.includes(resolution)) {
      errors.push('Resolução ' + resolution + ' não é suportada por ' + cap.label + '. Opções: ' + cap.resolutions.join(', ') + '.');
    }
    if (!cap.modes.includes(mode)) {
      errors.push('Modo ' + mode + ' não é suportado por ' + cap.label + '.');
    }
    if (mode === 'image-to-video' && Array.isArray(cap.imageToVideoDurations) && !cap.imageToVideoDurations.includes(duration)) {
      errors.push('Image-to-video neste modelo aceita somente ' + cap.imageToVideoDurations.join(', ') + ' segundos.');
    }
    if (audio && !cap.audio.supported) errors.push('O modelo selecionado não gera áudio nativamente neste adaptador.');
    if (!audio && cap.audio.supported && !cap.audio.optional) {
      errors.push('Este modelo gera áudio nativamente e não oferece opção de saída muda neste endpoint.');
    }
    if (!audio && cap.audio.supported === false) {
      warnings.push('Este modelo não oferece geração nativa de áudio; adicione a trilha na pós-produção.');
    }
  } else {
    warnings.push('Limites de duração, resolução e áudio não foram verificados para este modelo dinâmico. O endpoint do agregador fará a validação final.');
  }
  return { valid: errors.length === 0, errors, warnings, capability: cap };
}

export function estimateVideoGeneration(input) {
  const validation = validateVideoGenerationRequest(input, { requireAdapter: true });
  if (!validation.valid) {
    return { valid: false, errors: validation.errors, warnings: validation.warnings, capability: validation.capability };
  }
  const cap = validation.capability;
  const variants = Math.max(1, Math.min(3, Math.floor(Number(input.variantsCount) || 1)));
  const duration = Number(input.durationSeconds);
  const resolution = String(input.resolution || '720p').toLowerCase();
  const audio = input.audioMode === 'with-audio';
  let unitPrice = null;
  let currency = null;
  let billing = null;
  let total = null;
  let formula = null;
  const price = cap.pricing;
  if (price) {
    currency = price.currency;
    billing = price.billing;
    if (price.billing === 'per-second' || price.billing === 'per-second-audio-tier') {
      unitPrice = price.billing === 'per-second-audio-tier' && audio
        ? (price.audioRates?.[resolution] ?? price.rates?.[resolution])
        : price.rates?.[resolution];
      if (Number.isFinite(unitPrice)) {
        total = Math.round(unitPrice * duration * variants * 10000) / 10000;
        formula = unitPrice + ' ' + currency + '/s × ' + duration + 's × ' + variants;
      }
    } else if (price.billing === 'per-generation') {
      const tier = price.rates?.[resolution];
      const amount = typeof tier === 'number' ? tier : tier?.[audio ? 'audio' : 'silent'];
      if (Number.isFinite(amount)) {
        unitPrice = amount;
        total = Math.round(amount * variants * 10000) / 10000;
        formula = amount + ' ' + currency + '/generation × ' + variants;
      }
    }
  }
  return {
    valid: true,
    providerId: cap.providerId,
    model: cap.model,
    durationSeconds: duration,
    resolution,
    audioMode: audio ? 'with-audio' : 'no-audio',
    variantsCount: variants,
    capabilityVerified: cap.minDuration !== null,
    maximumDurationSeconds: cap.maxDuration,
    pricingAvailable: total !== null,
    unitPrice,
    currency,
    billing,
    estimatedTotal: total,
    formula,
    pricingSource: cap.pricingSource,
    warnings: validation.warnings
  };
}

export function getVideoCatalogPricing(providerId, model) {
  const item = find(providerId, model);
  if (!item?.pricing) return null;
  return {
    ...item.pricing,
    rates: { ...item.pricing.rates },
    ...(item.pricing.audioRates ? { audioRates: { ...item.pricing.audioRates } } : {}),
    pricingSource: item.pricingSource || null,
  };
}

export function pickModelsForProvider(providerId, input = {}) {
  return modelCatalog
    .filter(item => item.providerId === providerId && item.adapterReady)
    .filter(item => validateVideoGenerationRequest({ ...input, providerId, model: item.model }, { requireAdapter: true }).valid)
    .map(item => item.model);
}


const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ALLOWED_IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);
const VALID_IMAGE_DATA_URL_RE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;

const text = value => typeof value === 'string' ? value.trim() : '';

export function validateImageDataUrl(value, { maxBytes = MAX_IMAGE_BYTES } = {}) {
  if (typeof value !== 'string' || !value.trim()) {
    return { valid: false, reason: 'empty', error: 'Imagem de referência ausente.' };
  }
  const trimmed = value.trim();
  const match = trimmed.match(VALID_IMAGE_DATA_URL_RE);
  if (!match) {
    return { valid: false, reason: 'format', error: 'Imagem de referência inválida; use data URL PNG, JPEG ou WebP em base64.' };
  }
  const mimeType = match[1].toLowerCase();
  if (!ALLOWED_IMAGE_MIME.has(mimeType)) {
    return { valid: false, reason: 'mime', error: 'Formato de imagem não suportado; use PNG, JPEG ou WebP.' };
  }
  const base64 = match[2];
  if (base64.length % 4 === 1) {
    return { valid: false, reason: 'base64', error: 'Codificação base64 da imagem está truncada ou inválida.' };
  }
  const byteLength = Buffer.byteLength(base64, 'base64');
  if (byteLength <= 0) {
    return { valid: false, reason: 'empty-bytes', error: 'Imagem de referência está vazia.' };
  }
  if (byteLength > maxBytes) {
    return { valid: false, reason: 'too-large', error: `Imagem excede o limite de ${Math.round(maxBytes / (1024 * 1024))} MiB.` };
  }
  return { valid: true, mimeType, base64, bytes: byteLength, dataUrl: trimmed };
}

export function supportsReferenceVideo(providerId, model = '') {
  const id = text(providerId).toLowerCase();
  const m = text(model);
  if (id === 'byteplus') return true;
  if (id === 'kling' && m === 'kling-o1') return true;
  if (id === 'replicate' || id === 'fal') return true;
  return false;
}

export function supportsStartEndFrames(providerId, model = '') {
  const id = text(providerId).toLowerCase();
  const m = text(model);
  if (id === 'veo' || id === 'byteplus') return true;
  if (id === 'kling') return ['kling-4.0', 'kling-4.5-preview', 'kling-o1'].includes(m);
  if (id === 'minimax') return m !== 'MiniMax-Hailuo-2.3-Fast';
  return false;
}

export function validateReferenceVideoUrl(value, { providerId = '', model = '' } = {}) {
  const raw = text(value);
  if (!raw) return { provided: false, valid: true, supported: false };
  const id = text(providerId).toLowerCase();
  if (/^gs:\/\//i.test(raw)) {
    if (id !== 'veo') {
      return {
        provided: true,
        valid: false,
        supported: false,
        error: 'URLs gs:// para vídeo de referência só são aceitas no provedor Veo.',
      };
    }
    if (!/^gs:\/\/[a-z0-9._-]{3,222}\/.+/i.test(raw)) {
      return { provided: true, valid: false, supported: false, error: 'URL gs:// de vídeo de referência inválida.' };
    }
    return {
      provided: true,
      valid: true,
      supported: false,
      warning: 'O adaptador atual do Veo não envia vídeo de referência gs:// no payload; o vídeo será ignorado.',
      url: raw,
    };
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { provided: true, valid: false, supported: false, error: 'URL de vídeo de referência inválida.' };
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    return {
      provided: true,
      valid: false,
      supported: false,
      error: 'Referência de vídeo exige URL HTTPS válida sem credenciais embutidas.',
    };
  }
  if (id) {
    const supported = supportsReferenceVideo(id, model);
    if (!supported) {
      return {
        provided: true,
        valid: true,
        supported: false,
        url: raw,
        warning: `O provedor/modelo ${id}${model ? ' (' + model + ')' : ''} não consome referenceVideoUrl neste adaptador.`,
      };
    }
  }
  return { provided: true, valid: true, supported: true, url: raw };
}

export function assessCharacterIdentityReadiness(character = {}) {
  const appearance = text(character.appearance) || text(character.visualIdentity);
  const body = text(character.bodyDescription);
  const wardrobe = text(character.wardrobe);
  const refCheck = character.referenceImage ? validateImageDataUrl(character.referenceImage) : { valid: false, reason: 'missing' };
  const variantChecks = Array.isArray(character.referenceImages)
    ? character.referenceImages.map(item => validateImageDataUrl(item))
    : [];
  const validVariantCount = variantChecks.filter(check => check.valid).length;

  const missingFields = [];
  if (!appearance) missingFields.push('appearance');
  if (!body) missingFields.push('bodyDescription');
  if (!wardrobe) missingFields.push('wardrobe');
  if (!refCheck.valid && validVariantCount === 0) missingFields.push('referenceImage');

  const score = Math.round(((4 - missingFields.length) / 4) * 100);
  const status = missingFields.length === 0 ? 'complete' : score >= 50 ? 'partial' : 'incomplete';

  return {
    characterId: text(character.id) || null,
    name: text(character.name) || 'Personagem sem nome',
    status,
    score,
    hasValidReferenceImage: refCheck.valid || validVariantCount > 0,
    validVariantCount,
    invalidReferenceCount: (character.referenceImage && !refCheck.valid ? 1 : 0) + variantChecks.filter(check => !check.valid).length,
    missingFields,
    guaranteeNote: 'Metadados e imagens aumentam a consistência, mas provedores externos não garantem preservação facial idêntica em todos os frames.',
  };
}

export function validateTransitionFrames({ referenceImages = [], sourceImage = '', providerId = '', model = '', requireDistinct = false } = {}) {
  const list = Array.isArray(referenceImages) ? referenceImages : [];
  const warnings = [];
  const errors = [];
  const firstCandidates = [];
  const lastCandidates = [];

  if (sourceImage && !list.some(item => item?.role === 'first_frame')) {
    firstCandidates.push({ id: 'source_frame', role: 'first_frame', dataUrl: sourceImage });
  }
  for (const item of list) {
    if (!item) continue;
    const role = item.role || 'refer_image';
    if (role === 'first_frame') firstCandidates.push(item);
    else if (role === 'last_frame') lastCandidates.push(item);
  }

  const first = firstCandidates[0] || null;
  const last = lastCandidates[0] || null;

  if (providerId && !supportsStartEndFrames(providerId, model)) {
    errors.push(`Transição com quadro inicial e final não é suportada por ${providerId}${model ? ' (' + model + ')' : ''} neste adaptador.`);
  }
  if (!first) errors.push('Quadro inicial (first_frame) ausente para transição.');
  if (!last) errors.push('Quadro final (last_frame) ausente para transição.');
  if (firstCandidates.length > 1) warnings.push('Mais de um quadro inicial (first_frame) informado; o primeiro válido será usado.');
  if (lastCandidates.length > 1) warnings.push('Mais de um quadro final (last_frame) informado; o primeiro válido será usado.');

  if (first && last && first.dataUrl && last.dataUrl && first.dataUrl === last.dataUrl) {
    const message = 'Os quadros inicial (first_frame) e final (last_frame) são idênticos; a transição pode resultar em movimento mínimo.';
    if (requireDistinct) errors.push(message);
    else warnings.push(message);
  }

  if (first?.dataUrl) {
    const check = validateImageDataUrl(first.dataUrl);
    if (!check.valid) errors.push('Quadro inicial inválido: ' + check.error);
  }
  if (last?.dataUrl) {
    const check = validateImageDataUrl(last.dataUrl);
    if (!check.valid) errors.push('Quadro final inválido: ' + check.error);
  }

  return {
    valid: errors.length === 0,
    hasFirstFrame: Boolean(first),
    hasLastFrame: Boolean(last),
    errors,
    warnings,
  };
}

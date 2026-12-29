const text = value => typeof value === 'string' ? value.trim() : '';
const validImage = value => typeof value === 'string' && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value) && value.length <= 11 * 1024 * 1024;
const unique = items => {
  const seen = new Map();
  for (const x of items) {
    if (x && validImage(x.dataUrl) && !seen.has(x.dataUrl)) seen.set(x.dataUrl, x);
  }
  return [...seen.values()];
};
const bytes = item => {
  const value = typeof item === 'string' ? item : item?.dataUrl || '';
  const comma = value.indexOf(',');
  return comma < 0 ? 0 : Math.floor((value.length - comma - 1) * 3 / 4);
};
const fitImages = (items, maxCount, budget = 8 * 1024 * 1024) => {
  const selected = [], seen = new Set();
  let total = 0;
  for (const item of items) {
    const value = typeof item === 'string' ? item : item?.dataUrl || '';
    const size = bytes(item);
    if (selected.length >= maxCount || !value || seen.has(value) || !size || total + size > budget) continue;
    selected.push(item);
    seen.add(value);
    total += size;
  }
  return selected;
};
const appendPrompt = (prompt, appendix, limit) => {
  const base = text(prompt), extra = text(appendix);
  if (!extra) return base;
  const suffix = '\n\nCONTINUIDADE NARRATIVA APROVADA:\n' + extra;
  if (base.length >= limit) return base.slice(0, limit);
  return base + suffix.slice(0, Math.max(0, limit - base.length));
};

export function prepareProviderContinuity(input, context) {
  const providerId = text(input?.providerId);
  const model = text(input?.model || input?.models?.[providerId]);
  const mode = ['image-to-video', 'video-to-video'].includes(input?.mode) ? input.mode : 'text-to-video';
  if (!context || !text(context.promptAppendix)) {
    return { ...input, continuityReport: { applied: false, reason: 'no-context' } };
  }
  const limits = { runway: 1000, kling: 2500, veo: 2500, openai: 2500, byteplus: 2500, minimax: 2000, replicate: 2500, fal: 2500 };
  const output = { ...input, prompt: appendPrompt(input.prompt, context.promptAppendix, limits[providerId] || 2500) };
  const sceneContinuity = (mode === 'image-to-video' && validImage(input.sourceImage))
    ? []
    : (context.referenceImages?.sceneContinuity || []).map(x => ({ ...x, role: 'first_frame' }));
  const candidates = unique([
    ...sceneContinuity,
    ...(context.referenceImages?.characters || []).map(x => ({ ...x, role: 'refer_image' })),
    ...(context.referenceImages?.environment || []).map(x => ({ ...x, role: 'refer_image' })),
  ]);
  const existing = Array.isArray(input.referenceImages) ? input.referenceImages : [];
  const sourceFrame = mode === 'image-to-video' && validImage(input.sourceImage) && !existing.some(x => x?.role === 'first_frame')
    ? [{ id: 'source_frame', role: 'first_frame', dataUrl: input.sourceImage }]
    : [];
  const warnings = [];
  let selected = [];

  if (providerId === 'kling') {
    const modern = ['kling-4.0', 'kling-4.0-flash', 'kling-o1'].includes(model);
    if (model === 'kling-4.5-preview') {
      const first = fitImages([...sourceFrame, ...existing, ...candidates].filter(x => x.role === 'first_frame'), 1);
      const last = fitImages([...existing, ...candidates].filter(x => x.role === 'last_frame'), 1);
      selected = [...first, ...last];
      output.referenceImages = selected;
      if (candidates.length > 0 && selected.length < Math.min(2, candidates.length)) {
        warnings.push('Kling 4.5 Preview aceita somente quadro inicial e, opcionalmente, quadro final; outras referências foram omitidas.');
      }
    } else if (modern) {
      selected = fitImages([...sourceFrame, ...existing, ...candidates], 10);
      output.referenceImages = selected;
      if (candidates.length > selected.filter(x => candidates.includes(x)).length) {
        warnings.push('Algumas referências foram omitidas pelo limite do modelo Kling.');
      }
    } else if (mode === 'image-to-video' && input.sourceImage) {
      output.referenceImages = [];
      selected = [{ id: 'source_image', role: 'first_frame', dataUrl: input.sourceImage }];
      if (candidates.length) warnings.push('O primeiro frame informado foi priorizado; referências adicionais não são aceitas por esta versão Kling.');
    } else if (mode === 'image-to-video' && !existing.length && candidates.length) {
      selected = [{ ...candidates[0], role: 'first_frame' }];
      output.referenceImages = selected;
    } else {
      if (mode === 'text-to-video') output.referenceImages = [];
      else output.referenceImages = existing.slice(0, 1);
      if (candidates.length) warnings.push('Este modelo Kling recebe contexto textual, mas não referências adicionais de identidade/ambiente neste adaptador.');
    }
  } else if (providerId === 'veo') {
    if (input.transitionMode === true || existing.some(x => x?.role === 'last_frame')) {
      const first = fitImages([...sourceFrame, ...existing, ...candidates].filter(x => x.role === 'first_frame'), 1);
      const last = fitImages([...existing, ...candidates].filter(x => x.role === 'last_frame'), 1);
      selected = [...first, ...last];
      output.referenceImages = selected;
    } else {
      selected = fitImages([...sourceFrame, ...existing, ...candidates], 3);
      output.referenceImages = selected;
      if (candidates.length > Math.max(0, 3 - existing.length - sourceFrame.length)) {
        warnings.push('Veo aceita no máximo três imagens de referência neste adaptador.');
      }
    }
  } else if (providerId === 'byteplus') {
    if (input.transitionMode === true || existing.some(x => x?.role === 'last_frame')) {
      const first = fitImages([...sourceFrame, ...existing, ...candidates].filter(x => x.role === 'first_frame'), 1);
      const last = fitImages([...existing, ...candidates].filter(x => x.role === 'last_frame'), 1);
      selected = [...first, ...last];
      output.referenceImages = selected;
    } else {
      selected = fitImages([...sourceFrame, ...existing, ...candidates], 4);
      output.referenceImages = selected;
    }
  } else if (providerId === 'minimax') {
    const first = fitImages([...sourceFrame, ...existing, ...candidates].filter(x => x.role === 'first_frame' || mode === 'image-to-video'), 1);
    const last = (input.transitionMode === true || existing.some(x => x?.role === 'last_frame'))
      ? fitImages([...existing, ...candidates].filter(x => x.role === 'last_frame'), 1)
      : [];
    selected = [...first, ...last];
    output.referenceImages = selected;
    if (candidates.length > selected.length) {
      warnings.push('MiniMax Hailuo aceita apenas quadro inicial e opcionalmente quadro final neste adaptador.');
    }
  } else if (providerId === 'runway' || providerId === 'openai') {
    if (mode === 'image-to-video' && input.sourceImage) {
      output.referenceImages = [];
      selected = [{ id: 'source_image', role: 'first_frame', dataUrl: input.sourceImage }];
      if (candidates.length) warnings.push('A imagem inicial já informada foi priorizada; referências adicionais de personagem/ambiente não são aceitas neste endpoint.');
    } else if (mode === 'image-to-video' && !existing.length && candidates.length) {
      output.sourceImage = candidates[0].dataUrl;
      output.referenceImages = [];
      selected = [candidates[0]];
    } else if (mode === 'image-to-video' && existing.length) {
      output.referenceImages = existing.slice(0, 1);
      selected = existing.slice(0, 1);
      if (candidates.length) warnings.push('Uma referência existente foi priorizada; referências adicionais não são aceitas neste endpoint.');
    } else {
      output.referenceImages = [];
      if (candidates.length) warnings.push((providerId === 'runway' ? 'Runway' : 'OpenAI Sora') + ' text-to-video não recebe imagem de referência neste adaptador; contexto textual aplicado.');
    }
  } else if (providerId === 'replicate' || providerId === 'fal') {
    const mapping = input.continuityMapping && typeof input.continuityMapping === 'object' ? input.continuityMapping : {};
    const modelInput = { ...(input.modelInput || {}) };
    const imageFields = Array.isArray(mapping.imageFields)
      ? mapping.imageFields
      : Object.keys(modelInput).filter(key => /(^image$|image_url|image_input|input_image|start_image|first_frame|reference_image|reference_images|^images$)/i.test(key));
    const promptField = text(mapping.promptField) || 'prompt';
    if (/^[a-zA-Z0-9_]{1,64}$/.test(promptField)) modelInput[promptField] = output.prompt;
    const mappedImages = [...sourceFrame, ...candidates];
    let usedBytes = 0;
    for (let i = 0; i < Math.min(imageFields.length, mappedImages.length); i++) {
      const field = text(imageFields[i]);
      if (!/^[a-zA-Z0-9_]{1,64}$/.test(field)) continue;
      const item = mappedImages[i], size = bytes(item);
      if (!size || usedBytes + size > 8 * 1024 * 1024) continue;
      const current = modelInput[field];
      if (Array.isArray(current)) { modelInput[field] = [...current, item.dataUrl]; selected.push(item); usedBytes += size; }
      else if (current === undefined || current === null || current === '') { modelInput[field] = item.dataUrl; selected.push(item); usedBytes += size; }
      else { warnings.push('Campo de imagem ' + field + ' já contém uma entrada; foi preservado.'); }
    }
    output.modelInput = modelInput;
    if (candidates.length && !imageFields.length) warnings.push('Replicate/fal.ai: o schema do modelo não expõe campos de imagem conhecidos; contexto textual aplicado. Configure continuityMapping para nomes de campo não convencionais.');
    else if (candidates.length > selected.length) warnings.push('O modelo expõe menos campos de imagem do que as referências disponíveis; algumas referências foram omitidas.');
  }

  let referenceSupport = { kind: 'none', maxImages: 0, notes: 'Este adaptador não declara condicionamento visual para este provedor/modelo.' };
  if (providerId === 'kling') {
    if (model === 'kling-4.5-preview') referenceSupport = { kind: 'start-end-frames', maxImages: 2, notes: 'Aceita quadro inicial e opcionalmente quadro final; não equivale a identidade persistente.' };
    else if (['kling-4.0', 'kling-4.0-flash', 'kling-o1'].includes(model)) referenceSupport = { kind: 'multi-image', maxImages: 10, notes: 'Aceita imagens de referência; o provedor não garante identidade frame a frame.' };
    else if (mode === 'image-to-video') referenceSupport = { kind: 'first-frame', maxImages: 1, notes: 'O primeiro quadro condiciona a geração; referências adicionais não são garantidas.' };
    else referenceSupport = { kind: 'text-only', maxImages: 0, notes: 'Este modelo não recebe referências visuais adicionais neste fluxo.' };
  } else if (providerId === 'veo') {
    referenceSupport = input.transitionMode ? { kind: 'start-end-frames', maxImages: 2, notes: 'Quadro inicial e quadro final via Vertex AI Veo.' } : { kind: 'asset-reference-images', maxImages: 3, notes: 'Até três imagens de referência; não há garantia de preservação exata de identidade.' };
  } else if (providerId === 'byteplus') {
    referenceSupport = { kind: 'multi-image', maxImages: 4, notes: 'Seedance aceita quadro inicial, quadro final e referências de estilo/personagem.' };
  } else if (providerId === 'minimax') {
    referenceSupport = { kind: 'start-end-frames', maxImages: 2, notes: 'Hailuo aceita quadro inicial e quadro final (2.3 / 02).' };
  } else if (providerId === 'runway' || providerId === 'openai') {
    referenceSupport = mode === 'image-to-video'
      ? { kind: 'source-image', maxImages: 1, notes: 'A imagem inicial é condicionamento visual; referências adicionais não são aceitas neste endpoint.' }
      : { kind: 'text-only', maxImages: 0, notes: (providerId === 'runway' ? 'Runway' : 'OpenAI Sora') + ' text-to-video não recebe imagens de referência neste endpoint.' };
  } else if (providerId === 'replicate' || providerId === 'fal') {
    referenceSupport = { kind: selected.length ? 'model-schema-mapped' : 'model-schema-dependent', maxImages: selected.length, notes: 'Somente campos de imagem efetivamente mapeados no schema modelInput recebem referências.' };
  }

  output.continuityReport = {
    applied: true,
    providerId,
    model,
    characterCount: context.characters?.length || 0,
    environmentId: context.environment?.id || null,
    referenceImagesApplied: selected.length,
    referenceImagesAvailable: candidates.length,
    referenceVideoApplied: Boolean(input.referenceVideoUrl),
    warnings,
    referenceSupport,
    identityGuarantee: false,
    identityConsistency: 'not-guaranteed-by-provider',
    scope: 'provider-adapter',
  };
  return output;
}

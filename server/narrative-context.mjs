import { assessCharacterIdentityReadiness, validateImageDataUrl } from './reference-validation.mjs';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const text = value => typeof value === 'string' ? value.trim() : '';
const words = value => new Set(String(value || '').toLowerCase().match(/[a-z0-9]{3,}/g) || []);
const score = (query, candidate) => {
  const a = words(query), b = words(candidate);
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const word of a) if (b.has(word)) n++;
  return n / a.size;
};

export function validateEnvironment(input, projectId) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('Ambiente inválido.');
  const id = text(input.id) || '';
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw fail('Identificador de ambiente inválido.');
  const name = text(input.name);
  if (!name || name.length > 160) throw fail('Informe um nome de ambiente com até 160 caracteres.');
  const referenceImage = input.referenceImage ?? null;
  if (referenceImage !== null && !validateImageDataUrl(referenceImage).valid) {
    throw fail('Imagem de referência inválida; use PNG, JPEG ou WebP até 8 MiB.');
  }
  const fields = ['architecturalDescription', 'geographicDescription', 'lighting', 'weather', 'currentState', 'visualStyle', 'notes'];
  const record = {
    ...input,
    id,
    projectId,
    name,
    referenceImage,
    permanentObjects: Array.isArray(input.permanentObjects)
      ? input.permanentObjects.slice(0, 100).map((item, index) => ({
          id: text(item?.id) || 'object_' + (index + 1),
          name: text(item?.name).slice(0, 120),
          description: text(item?.description).slice(0, 1000),
          position: text(item?.position).slice(0, 500),
          status: item?.status === 'removed' ? 'removed' : 'present',
        })).filter(item => item.name)
      : [],
    approvedStateUpdates: Array.isArray(input.approvedStateUpdates)
      ? input.approvedStateUpdates.slice(-100).map(item => ({
          id: text(item?.id),
          summary: text(item?.summary).slice(0, 1000),
          state: text(item?.state).slice(0, 2000),
          approved: item?.approved === true,
          createdAt: text(item?.createdAt),
        })).filter(item => item.id && item.approved)
      : [],
    updatedAt: new Date().toISOString(),
  };
  for (const key of fields) record[key] = text(input[key]).slice(0, 4000);
  return record;
}

export function buildNarrativeContext(snapshot, { sceneId = '', characterIds = [], environmentId = '', includeContinuity = true, includeReferenceImages = true } = {}) {
  const collections = snapshot?.collections || {};
  const projects = Array.isArray(collections.projects) ? collections.projects : [];
  const project = projects.find(item => item?.id === snapshot?.projectId) || projects[0] || null;
  const scenes = Array.isArray(collections.scenes) ? collections.scenes : [];
  const characters = Array.isArray(collections.characters) ? collections.characters : [];
  const environments = Array.isArray(collections.environments) ? collections.environments : [];
  const characterVersions = Array.isArray(collections.characterVersions) ? collections.characterVersions : [];

  const scene = scenes.find(item => item.id === sceneId) || null;
  const continuitySourceScene = scene?.continuitySourceSceneId
    ? scenes.find(item => item.id === scene.continuitySourceSceneId) || null
    : null;
  const rawContinuityFrame = continuitySourceScene?.lastFrameImage
    || (!scene?.continuitySourceSceneId ? scene?.lastFrameImage : null)
    || null;

  const rejectedImages = [];
  const checkImage = (dataUrl, meta) => {
    if (!dataUrl) return null;
    const validation = validateImageDataUrl(dataUrl);
    if (!validation.valid) {
      rejectedImages.push({ ...meta, reason: validation.reason, error: validation.error });
      return null;
    }
    return validation.dataUrl;
  };

  const continuityFrame = includeReferenceImages
    ? checkImage(rawContinuityFrame, { source: 'scene-continuity', sceneId: continuitySourceScene?.id || scene?.id || null })
    : null;

  const requestedIds = new Set([...(Array.isArray(characterIds) ? characterIds : []), ...(scene?.characterIds || [])]);
  const selectedCharacters = characters.filter(item => requestedIds.has(item.id));
  const identityReadiness = selectedCharacters.map(c => assessCharacterIdentityReadiness(c));

  const characterContexts = selectedCharacters.map(c => {
    const validPrimary = includeReferenceImages
      ? checkImage(c.referenceImage, { source: 'character', characterId: c.id, name: c.name })
      : null;
    const validVariants = includeReferenceImages && Array.isArray(c.referenceImages)
      ? c.referenceImages.slice(-12).map((item, idx) => checkImage(item, { source: 'character-variant', characterId: c.id, name: c.name, index: idx })).filter(Boolean)
      : [];
    return {
      id: c.id,
      name: c.name,
      identity: text(c.visualIdentity) || text(c.description),
      appearance: text(c.appearance),
      body: text(c.bodyDescription),
      wardrobe: text(c.wardrobe),
      personality: text(c.personality),
      behavior: text(c.behavior),
      approvedNarrativeEvolution: includeContinuity ? text(c.evolution) : '',
      approvedContinuityNotes: includeContinuity ? text(c.continuityNotes) : '',
      temporaryVisualChanges: includeContinuity ? text(c.temporaryVisualChanges) : '',
      versionHistory: includeContinuity
        ? characterVersions
            .filter(v => v.characterId === c.id)
            .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
            .slice(-5)
            .map(v => ({ version: v.version, changeType: v.changeType, title: text(v.title), createdAt: v.createdAt || '' }))
        : [],
      referenceImage: validPrimary,
      referenceImages: validVariants,
    };
  });

  const sceneText = [scene?.title, scene?.synopsis, scene?.locationDescription, scene?.productionNotes].filter(Boolean).join(' ');
  let environment = environmentId ? environments.find(item => item.id === environmentId) : null;
  let environmentMatch = 'explicit';
  if (!environment && scene) {
    const ranked = environments
      .map(item => ({ item, score: score(sceneText, [item.name, item.architecturalDescription, item.geographicDescription, item.notes].join(' ')) }))
      .sort((a, b) => b.score - a.score);
    if (ranked[0]?.score >= 0.25) {
      environment = ranked[0].item;
      environmentMatch = 'automatic';
    }
  }
  const environmentContext = environment
    ? {
        id: environment.id,
        name: environment.name,
        referenceImage: includeReferenceImages
          ? checkImage(environment.referenceImage, { source: 'environment', environmentId: environment.id, name: environment.name })
          : null,
        architecturalDescription: text(environment.architecturalDescription),
        geographicDescription: text(environment.geographicDescription),
        permanentObjects: includeContinuity ? (environment.permanentObjects || []).filter(item => item.status !== 'removed') : [],
        lighting: text(environment.lighting),
        weather: text(environment.weather),
        currentState: includeContinuity ? text(environment.currentState) : '',
        approvedStateUpdates: includeContinuity ? (environment.approvedStateUpdates || []).filter(item => item.approved === true).slice(-20) : [],
        visualStyle: text(environment.visualStyle),
        notes: text(environment.notes),
        match: environmentMatch,
      }
    : null;

  const projectReferenceImage = includeReferenceImages
    ? checkImage(project?.referenceImage, { source: 'project', projectId: snapshot?.projectId || null })
    : null;
  const projectReferenceAnalysis = includeContinuity ? text(project?.referenceImageAnalysis) : '';

  const identityParts = [];
  const parts = [];
  for (const c of characterContexts) {
    const compactIdentity = [
      c.name,
      c.appearance ? 'rosto/aparência: ' + c.appearance : (c.identity ? 'identidade: ' + c.identity : ''),
      c.body ? 'corpo: ' + c.body : '',
      c.wardrobe ? 'figurino: ' + c.wardrobe : '',
      c.temporaryVisualChanges ? 'alteração temporária: ' + c.temporaryVisualChanges : '',
    ].filter(Boolean).join('; ');
    if (compactIdentity) identityParts.push('PRESERVAR PERSONAGEM — ' + compactIdentity);

    parts.push([
      'PERSONAGEM — ' + c.name,
      c.identity && 'Identidade: ' + c.identity,
      c.appearance && 'Aparência: ' + c.appearance,
      c.body && 'Corpo e proporções: ' + c.body,
      c.wardrobe && 'Roupas/figurino: ' + c.wardrobe,
      c.personality && 'Personalidade: ' + c.personality,
      c.behavior && 'Comportamento: ' + c.behavior,
      c.approvedNarrativeEvolution && 'Evolução narrativa aprovada: ' + c.approvedNarrativeEvolution,
      c.approvedContinuityNotes && 'Continuidade aprovada: ' + c.approvedContinuityNotes,
      c.temporaryVisualChanges && 'Alterações visuais temporárias aprovadas: ' + c.temporaryVisualChanges,
      c.versionHistory.length && 'Histórico de alterações aprovadas: ' + c.versionHistory.map(v => 'v' + v.version + ' ' + v.title).join('; '),
    ].filter(Boolean).join('\n'));
  }

  if (projectReferenceAnalysis) {
    parts.push('ESTILO VISUAL DO PROJETO (REFERÊNCIA CONFIRMADA):\n' + projectReferenceAnalysis.slice(0, 1800));
  }

  if (environmentContext) {
    const e = environmentContext;
    parts.push([
      'AMBIENTE PERSISTENTE — ' + e.name,
      e.architecturalDescription && 'Arquitetura: ' + e.architecturalDescription,
      e.geographicDescription && 'Geografia: ' + e.geographicDescription,
      e.permanentObjects.length && 'Objetos permanentes e posições: ' + e.permanentObjects.map(o => o.name + ' (' + o.position + '): ' + o.description).join('; '),
      e.lighting && 'Iluminação: ' + e.lighting,
      e.weather && 'Clima: ' + e.weather,
      e.currentState && 'Estado atual: ' + e.currentState,
      e.approvedStateUpdates.length && 'Acontecimentos aprovados que alteraram o ambiente: ' + e.approvedStateUpdates.map(x => x.state || x.summary).join('; '),
      e.visualStyle && 'Estilo visual: ' + e.visualStyle,
      e.notes && 'Notas: ' + e.notes,
    ].filter(Boolean).join('\n'));
  }

  if (scene) {
    parts.push('CENA: ' + [
      scene.title,
      scene.synopsis,
      scene.locationDescription,
      scene.wardrobeNotes,
      scene.lightingNotes,
      continuitySourceScene
        ? 'Continuidade visual iniciada pelo último quadro da cena anterior: ' + continuitySourceScene.title
        : continuityFrame
          ? 'Último quadro da cena disponível como referência de continuidade.'
          : '',
    ].filter(Boolean).join('\n'));
  }

  return {
    projectId: snapshot?.projectId || '',
    sceneId: scene?.id || null,
    characters: characterContexts,
    environment: environmentContext,
    identityPromptAppendix: identityParts.join('\n'),
    promptAppendix: parts.join('\n\n'),
    identityReadiness,
    referenceValidation: {
      rejectedImages,
      rejectedCount: rejectedImages.length,
    },
    referenceImages: {
      characters: characterContexts.flatMap(c => [
        ...(c.referenceImage ? [{ characterId: c.id, role: 'character', dataUrl: c.referenceImage }] : []),
        ...c.referenceImages.map(dataUrl => ({ characterId: c.id, role: 'character-variant', dataUrl })),
      ]),
      environment: environmentContext?.referenceImage
        ? [{ environmentId: environmentContext.id, role: 'environment', dataUrl: environmentContext.referenceImage }]
        : [],
      project: projectReferenceImage
        ? [{ projectId: snapshot?.projectId || null, role: 'project-reference', dataUrl: projectReferenceImage }]
        : [],
      sceneContinuity: includeReferenceImages && continuityFrame
        ? [{ sceneId: continuitySourceScene?.id || scene?.id, sourceSceneId: continuitySourceScene?.id || null, role: 'scene-continuity', dataUrl: continuityFrame }]
        : [],
    },
    capabilities: {
      characterContext: 'centralized',
      environmentContext: environmentContext ? 'available' : 'not-matched',
      projectStyleReference: projectReferenceImage ? 'available' : 'none',
      projectStyleAnalysis: projectReferenceAnalysis ? 'confirmed' : 'none',
      temporalContinuity: continuityFrame ? 'previous-scene-frame-available' : 'native-adapter-dependent',
      temporalImageConditioningAvailable: Boolean(continuityFrame),
      temporalImageConditioningVerified: false,
      lastFrameExtraction: 'server-ffmpeg-on-job-completion',
      providerScope: 'Native workflows and cloud providers require explicit adapter mappings.',
    },
  };
}

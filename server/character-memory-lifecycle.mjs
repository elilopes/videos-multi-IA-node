import { randomUUID } from 'node:crypto';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const idPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const IDENTITY_FIELDS = ['appearance', 'bodyDescription', 'wardrobe', 'personality', 'behavior'];
const clone = value => JSON.parse(JSON.stringify(value ?? null));
const text = value => typeof value === 'string' ? value.trim() : '';
const appendUnique = (current, additions) => {
  const values = Array.isArray(current) ? current.map(text).filter(Boolean) : text(current) ? [text(current)] : [];
  for (const item of additions || []) if (text(item) && !values.includes(text(item))) values.push(text(item));
  return values.join('\n');
};

export function createCharacterMemoryLifecycleService({ projectData, now = () => new Date().toISOString(), createId = randomUUID } = {}) {
  if (!projectData?.snapshot || !projectData?.sync) throw new Error('Project data service is required.');
  const queues = new Map();
  const serialize = (projectId, operation) => {
    const previous = queues.get(projectId) || Promise.resolve();
    const next = previous.catch(() => {}).then(operation);
    queues.set(projectId, next);
    return next.finally(() => { if (queues.get(projectId) === next) queues.delete(projectId); });
  };
  const load = projectId => {
    if (!idPattern.test(String(projectId || ''))) throw fail('projectId inválido.');
    const snapshot = projectData.snapshot(projectId);
    return {
      snapshot,
      characters: snapshot.collections.characters || [],
      messages: snapshot.collections.messages || [],
      suggestions: snapshot.collections.narrativeSuggestions || [],
      versions: snapshot.collections.characterVersions || []
    };
  };
  const findSuggestion = (state, suggestionId) => {
    const suggestion = state.suggestions.find(item => item.id === suggestionId);
    if (!suggestion) throw fail('Sugestão de memória não encontrada neste projeto.', 404);
    return suggestion;
  };
  const findCharacter = (state, characterId) => {
    const character = state.characters.find(item => item.id === characterId);
    if (!character) throw fail('Personagem não encontrado neste projeto.', 404);
    return character;
  };
  const nextVersion = versions => Math.max(0, ...versions.map(item => Number(item.version) || 0)) + 1;

  async function approve({ projectId, suggestionId, reviewerId = 'user' } = {}) {
    return serialize(projectId, async () => {
      const state = load(projectId), suggestion = findSuggestion(state, suggestionId);
      if (suggestion.status !== 'pending') throw fail('Somente sugestões pendentes podem ser aprovadas.', 409);
      const character = findCharacter(state, suggestion.characterId);
      const evidenceIdsFromSuggestion = new Set((suggestion.evidence || []).filter(item => item && typeof item.messageId === 'string' && text(item.excerpt)).map(item => item.messageId));
      const evidenceIds = [...new Set((suggestion.evidenceMessageIds || []).filter(id => evidenceIdsFromSuggestion.has(id)))];
      if (!evidenceIds.length) throw fail('A sugestão não possui evidências verificáveis no histórico do projeto.', 409);
      const before = { evolution: character.evolution ?? '', temporaryVisualChanges: character.temporaryVisualChanges ?? '' };
      const after = {};
      for (const key of IDENTITY_FIELDS) {
        before[key] = text(character[key]);
        after[key] = before[key];
        if ((suggestion.permanentIdentityChanges || []).length && text(suggestion.proposedIdentity?.[key])) after[key] = text(suggestion.proposedIdentity[key]).slice(0, 2000);
      }
      const narrativeEvents = (suggestion.narrativeEvents || []).map(text).filter(Boolean).slice(0, 12);
      const temporaryChanges = (suggestion.temporaryVisualChanges || []).map(text).filter(Boolean).slice(0, 12);
      const updatedCharacter = {
        ...character,
        ...after,
        evolution: appendUnique(character.evolution, narrativeEvents),
        temporaryVisualChanges: appendUnique(character.temporaryVisualChanges, temporaryChanges),
        updatedAt: now()
      };
      const version = {
        id: createId(), projectId, characterId: character.id, version: nextVersion(state.versions),
        changeType: 'approved-memory', title: text(suggestion.summary) || 'Atualização de memória aprovada',
        before, after: { ...after, evolution: updatedCharacter.evolution, temporaryVisualChanges: updatedCharacter.temporaryVisualChanges },
        narrativeEvents, temporaryVisualChanges, permanentIdentityChanges: (suggestion.permanentIdentityChanges || []).slice(0, 12),
        evidenceMessageIds: evidenceIds,
        evidence: (suggestion.evidence || []).filter(item => evidenceIds.includes(item.messageId)).slice(0, 12),
        suggestionId, reviewerId: text(reviewerId).slice(0, 128), createdAt: now()
      };
      const updatedSuggestion = { ...suggestion, status: 'approved', reviewedBy: version.reviewerId, reviewedAt: version.createdAt, approvedVersionId: version.id, updatedAt: version.createdAt };
      await projectData.sync({ projectId, collections: { characters: [updatedCharacter], narrativeSuggestions: [updatedSuggestion], characterVersions: [version] } });
      return { suggestion: updatedSuggestion, character: updatedCharacter, version };
    });
  }

  async function reject({ projectId, suggestionId, reviewerId = 'user', reason = '' } = {}) {
    return serialize(projectId, async () => {
      const state = load(projectId), suggestion = findSuggestion(state, suggestionId);
      if (suggestion.status !== 'pending') throw fail('Somente sugestões pendentes podem ser rejeitadas.', 409);
      const updated = { ...suggestion, status: 'rejected', rejectionReason: text(reason).slice(0, 1000), reviewedBy: text(reviewerId).slice(0, 128), reviewedAt: now(), updatedAt: now() };
      await projectData.sync({ projectId, collections: { narrativeSuggestions: [updated] } });
      return { suggestion: updated };
    });
  }

  async function revert({ projectId, versionId, reviewerId = 'user' } = {}) {
    return serialize(projectId, async () => {
      const state = load(projectId);
      const target = state.versions.find(item => item.id === versionId);
      if (!target) throw fail('Versão de memória não encontrada neste projeto.', 404);
      if (target.revertedBy) throw fail('Esta versão já foi revertida.', 409);
      const character = findCharacter(state, target.characterId);
      const before = {};
      const restored = { ...character };
      for (const key of [...IDENTITY_FIELDS, 'evolution', 'temporaryVisualChanges']) {
        before[key] = key === 'temporaryVisualChanges' && Array.isArray(character[key]) ? character[key].slice() : character[key] ?? '';
        if (Object.prototype.hasOwnProperty.call(target.before || {}, key)) restored[key] = clone(target.before[key]);
      }
      restored.updatedAt = now();
      const version = {
        id: createId(), projectId, characterId: character.id, version: nextVersion(state.versions),
        changeType: 'revert', title: 'Reversão da versão ' + target.version,
        before, after: Object.fromEntries([...IDENTITY_FIELDS, 'evolution', 'temporaryVisualChanges'].map(key => [key, clone(restored[key] ?? '')])),
        revertOf: target.id, reviewerId: text(reviewerId).slice(0, 128), createdAt: now()
      };
      const revertedTarget = { ...target, revertedBy: version.id, revertedAt: version.createdAt, updatedAt: version.createdAt };
      await projectData.sync({ projectId, collections: { characters: [restored], characterVersions: [version, revertedTarget] } });
      return { character: restored, version, revertedVersion: revertedTarget };
    });
  }

  return { approve, reject, revert };
}

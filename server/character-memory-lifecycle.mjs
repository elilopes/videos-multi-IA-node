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
    return { characters: snapshot.collections.characters || [], suggestions: snapshot.collections.narrativeSuggestions || [], versions: snapshot.collections.characterVersions || [] };
  };
  const findSuggestion = (state, suggestionId) => {
    const suggestion = state.suggestions.find(item => item.id === suggestionId);
    if (!suggestion) throw fail('Sugestão de memória não encontrada neste projeto.', 404);
    if (suggestion.status !== 'pending') throw fail('Somente sugestões pendentes podem ser revisadas.', 409);
    return suggestion;
  };
  const findCharacter = (state, characterId) => {
    const character = state.characters.find(item => item.id === characterId);
    if (!character) throw fail('Personagem não encontrado neste projeto.', 404);
    return character;
  };
  const nextVersion = versions => Math.max(0, ...versions.map(item => Number(item.version) || 0)) + 1;

  async function approve({ projectId, suggestionId, scope = 'narrative', reviewerId = 'user' } = {}) {
    if (!['narrative', 'visual'].includes(scope)) throw fail('Escopo de aprovação inválido.');
    return serialize(projectId, async () => {
      const state = load(projectId), suggestion = findSuggestion(state, suggestionId), character = findCharacter(state, suggestion.characterId);
      if (scope === 'narrative' && suggestion.narrativeStatus === 'approved') throw fail('A evolução narrativa desta sugestão já foi aprovada.', 409);
      if (scope === 'visual' && suggestion.visualStatus === 'approved') throw fail('A identidade visual desta sugestão já foi aprovada.', 409);
      const evidenceIdsFromSuggestion = new Set((suggestion.evidence || []).filter(item => item && typeof item.messageId === 'string' && text(item.excerpt)).map(item => item.messageId));
      const evidenceIds = [...new Set((suggestion.evidenceMessageIds || []).filter(id => evidenceIdsFromSuggestion.has(id)))];
      if (!evidenceIds.length) throw fail('A sugestão não possui evidências verificáveis no histórico da detecção.', 409);
      const timestamp = now(), before = {}, after = {};
      let updatedCharacter = { ...character, updatedAt: timestamp };
      let changeType, title;
      if (scope === 'narrative') {
        const events = (suggestion.narrativeEvents || []).map(text).filter(Boolean).slice(0, 12);
        const temporary = (suggestion.temporaryVisualChanges || []).map(text).filter(Boolean).slice(0, 12);
        if (!events.length && !temporary.length) throw fail('A sugestão não contém alterações narrativas para aprovar.', 409);
        before.evolution = character.evolution ?? '';
        before.continuityNotes = character.continuityNotes ?? '';
        before.temporaryVisualChanges = character.temporaryVisualChanges ?? '';
        updatedCharacter.evolution = appendUnique(character.evolution, events);
        updatedCharacter.continuityNotes = appendUnique(character.continuityNotes, suggestion.summary ? ['Síntese narrativa: ' + text(suggestion.summary)] : []);
        updatedCharacter.temporaryVisualChanges = appendUnique(character.temporaryVisualChanges, temporary);
        after.evolution = updatedCharacter.evolution;
        after.continuityNotes = updatedCharacter.continuityNotes;
        after.temporaryVisualChanges = updatedCharacter.temporaryVisualChanges;
        changeType = 'narrative';
        title = 'Evolução narrativa aprovada: ' + character.name;
      } else {
        if (!(suggestion.permanentIdentityChanges || []).length) throw fail('Não há mudança permanente de identidade para aprovar.', 409);
        const proposed = suggestion.proposedIdentity || {};
        const fields = IDENTITY_FIELDS.filter(key => text(proposed[key]));
        if (!fields.length) throw fail('A sugestão não contém campos concretos de identidade visual.', 409);
        for (const key of fields) {
          before[key] = character[key] ?? '';
          after[key] = text(proposed[key]).slice(0, 2000);
          updatedCharacter[key] = after[key];
        }
        updatedCharacter.visualVersion = (Number(character.visualVersion) || 1) + 1;
        after.visualVersion = updatedCharacter.visualVersion;
        before.visualVersion = Number(character.visualVersion) || 1;
        changeType = 'visual-identity';
        title = 'Identidade visual aprovada: ' + character.name;
      }
      const version = {
        id: createId(), projectId, characterId: character.id, version: nextVersion(state.versions), changeType, title,
        before, after, evidenceMessageIds: evidenceIds,
        evidence: (suggestion.evidence || []).filter(item => evidenceIds.includes(item.messageId)).slice(0, 12),
        sourceSuggestionId: suggestion.id, reviewerId: text(reviewerId).slice(0, 128), createdAt: timestamp
      };
      const currentNarrative = suggestion.narrativeStatus || ((suggestion.narrativeEvents?.length || suggestion.temporaryVisualChanges?.length) ? 'pending' : 'not-applicable');
      const currentVisual = suggestion.visualStatus || (suggestion.permanentIdentityChanges?.length ? 'pending' : 'not-applicable');
      const narrativeStatus = scope === 'narrative' ? 'approved' : currentNarrative;
      const visualStatus = scope === 'visual' ? 'approved' : currentVisual;
      const status = narrativeStatus === 'pending' || visualStatus === 'pending' ? 'pending' : (narrativeStatus === 'rejected' && visualStatus === 'rejected' ? 'rejected' : 'approved');
      const updatedSuggestion = { ...suggestion, narrativeStatus, visualStatus, status, reviewedBy: version.reviewerId, reviewedAt: timestamp, updatedAt: timestamp, approvedVersionIds: [...(suggestion.approvedVersionIds || []), version.id] };
      await projectData.sync({ projectId, collections: { characters: [updatedCharacter], narrativeSuggestions: [updatedSuggestion], characterVersions: [version] } });
      return { suggestion: updatedSuggestion, character: updatedCharacter, version };
    });
  }

  async function reject({ projectId, suggestionId, reviewerId = 'user', reason = '' } = {}) {
    return serialize(projectId, async () => {
      const state = load(projectId), suggestion = findSuggestion(state, suggestionId), timestamp = now();
      const narrativeStatus = suggestion.narrativeStatus === 'pending' || (!suggestion.narrativeStatus && (suggestion.narrativeEvents?.length || suggestion.temporaryVisualChanges?.length)) ? 'rejected' : suggestion.narrativeStatus || 'not-applicable';
      const visualStatus = suggestion.visualStatus === 'pending' || (!suggestion.visualStatus && suggestion.permanentIdentityChanges?.length) ? 'rejected' : suggestion.visualStatus || 'not-applicable';
      const overallStatus = narrativeStatus === 'pending' || visualStatus === 'pending' ? 'pending' : (narrativeStatus === 'approved' || visualStatus === 'approved' ? 'approved' : 'rejected');
      const updated = { ...suggestion, status: overallStatus, narrativeStatus, visualStatus, rejectionReason: text(reason).slice(0, 1000), reviewedBy: text(reviewerId).slice(0, 128), reviewedAt: timestamp, updatedAt: timestamp };
      await projectData.sync({ projectId, collections: { narrativeSuggestions: [updated] } });
      return { suggestion: updated };
    });
  }

  async function revert({ projectId, versionId, reviewerId = 'user' } = {}) {
    return serialize(projectId, async () => {
      const state = load(projectId), target = state.versions.find(item => item.id === versionId);
      if (!target) throw fail('Versão de memória não encontrada neste projeto.', 404);
      if (target.revertedBy) throw fail('Esta versão já foi revertida.', 409);
      const character = findCharacter(state, target.characterId), restored = { ...character }, before = {};
      for (const [key, value] of Object.entries(target.after || {})) {
        before[key] = clone(restored[key] ?? '');
        if (Object.prototype.hasOwnProperty.call(target.before || {}, key)) restored[key] = clone(target.before[key]);
      }
      const timestamp = now();
      restored.updatedAt = timestamp;
      const version = {
        id: createId(), projectId, characterId: character.id, version: nextVersion(state.versions),
        changeType: 'revert', title: 'Reversão da versão ' + target.version, before,
        after: Object.fromEntries(Object.keys(target.after || {}).map(key => [key, clone(restored[key] ?? '')])),
        revertsVersionId: target.id, reviewerId: text(reviewerId).slice(0, 128), createdAt: timestamp
      };
      const revertedTarget = { ...target, revertedBy: version.id, revertedAt: timestamp, updatedAt: timestamp };
      await projectData.sync({ projectId, collections: { characters: [restored], characterVersions: [version, revertedTarget] } });
      return { character: restored, version, revertedVersion: revertedTarget };
    });
  }

  async function cleanup({ projectId, purgeRejectedSuggestions = true, purgeRevertedVersions = false, deleteMemoryIds = [] } = {}) {
    return serialize(projectId, async () => {
      if (!idPattern.test(String(projectId || ''))) throw fail('projectId inválido.');
      const snapshot = projectData.snapshot(projectId);
      const suggestions = snapshot.collections.narrativeSuggestions || [];
      const versions = snapshot.collections.characterVersions || [];
      const memories = snapshot.collections.memories || [];
      const deletions = [];

      if (purgeRejectedSuggestions) {
        for (const item of suggestions) {
          if (item?.id && item.status === 'rejected') {
            deletions.push({ collection: 'narrativeSuggestions', id: item.id });
          }
        }
      }
      if (purgeRevertedVersions) {
        for (const version of versions) {
          if (version?.id && (version.revertedBy || version.changeType === 'revert')) {
            deletions.push({ collection: 'characterVersions', id: version.id });
          }
        }
      }
      const requestedMemories = new Set(
        (Array.isArray(deleteMemoryIds) ? deleteMemoryIds : [])
          .filter(id => typeof id === 'string' && idPattern.test(id))
          .slice(0, 500)
      );
      if (requestedMemories.size) {
        for (const memory of memories) {
          if (memory?.id && requestedMemories.has(memory.id)) {
            deletions.push({ collection: 'memories', id: memory.id });
          }
        }
      }

      if (!deletions.length) {
        return { projectId, removed: 0, deletions: [], indexing: null };
      }
      const synced = await projectData.sync({ projectId, deletions });
      return {
        projectId,
        removed: deletions.length,
        deletions,
        indexing: synced.indexing || null,
      };
    });
  }

  return { approve, reject, revert, cleanup };
}

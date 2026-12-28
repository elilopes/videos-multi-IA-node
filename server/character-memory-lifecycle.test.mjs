import test from 'node:test';
import assert from 'node:assert/strict';
import { createCharacterMemoryLifecycleService } from './character-memory-lifecycle.mjs';

function fixture() {
  const state = { projectId: 'p1', collections: {
    characters: [{ id: 'c1', name: 'Lia', appearance: 'Cabelo curto', bodyDescription: 'Atlética', wardrobe: 'Casaco azul', personality: 'Corajosa', behavior: 'Observadora', evolution: 'Confia em Rui', temporaryVisualChanges: '' }],
    messages: [{ id: 'm1', role: 'user', content: 'Lia decidiu mudar-se para Recife.' }],
    narrativeSuggestions: [{ id: 'a'.repeat(24), characterId: 'c1', status: 'pending', summary: 'Lia mudou-se', narrativeEvents: ['Mudou-se para Recife'], temporaryVisualChanges: ['Está molhada pela chuva'], permanentIdentityChanges: ['Atualizar figurino permanente'], proposedIdentity: { wardrobe: 'Casaco verde' }, evidenceMessageIds: ['m1'], evidence: [{ messageId: 'm1', excerpt: 'Lia decidiu mudar-se para Recife.' }] }]
  } };
  const projectData = {
    snapshot: id => id === 'p1' ? structuredClone(state) : { projectId: id, collections: {} },
    sync: async input => {
      for (const [name, records] of Object.entries(input.collections || {})) {
        const target = state.collections[name] ||= [];
        for (const record of records) {
          const index = target.findIndex(item => item.id === record.id);
          if (index >= 0) target[index] = structuredClone(record);
          else target.push(structuredClone(record));
        }
      }
    }
  };
  return { state, service: createCharacterMemoryLifecycleService({ projectData, now: () => '2026-12-28T12:00:00.000Z', createId: (() => { let n = 0; return () => 'version-' + (++n); })() }) };
}

test('approval persists evidence-backed character changes and version snapshot', async () => {
  const { state, service } = fixture();
  const result = await service.approve({ projectId: 'p1', suggestionId: 'a'.repeat(24), reviewerId: 'reviewer' });
  assert.equal(result.suggestion.status, 'approved');
  assert.equal(result.character.wardrobe, 'Casaco verde');
  assert.match(result.character.evolution, /Mudou-se para Recife/);
  assert.match(result.character.temporaryVisualChanges, /molhada pela chuva/);
  assert.equal(result.version.before.wardrobe, 'Casaco azul');
  assert.equal(result.version.before.evolution, 'Confia em Rui');
  assert.deepEqual(result.version.evidenceMessageIds, ['m1']);
  assert.equal(state.collections.characterVersions.length, 1);
  await assert.rejects(service.approve({ projectId: 'p1', suggestionId: 'a'.repeat(24) }), /Somente sugestões pendentes/);
});

test('approval rejects suggestions without detector-verified evidence excerpts', async () => {
  const { state, service } = fixture();
  state.collections.messages = [];
  state.collections.narrativeSuggestions[0].evidence = [];
  await assert.rejects(service.approve({ projectId: 'p1', suggestionId: 'a'.repeat(24) }), /evidências verificáveis/);
  assert.equal(state.collections.characters[0].wardrobe, 'Casaco azul');
});

test('rejection changes only suggestion status and records reason', async () => {
  const { state, service } = fixture();
  const result = await service.reject({ projectId: 'p1', suggestionId: 'a'.repeat(24), reason: 'Não confirmado' });
  assert.equal(result.suggestion.status, 'rejected');
  assert.equal(result.suggestion.rejectionReason, 'Não confirmado');
  assert.equal(state.collections.characters[0].wardrobe, 'Casaco azul');
});

test('revert restores prior identity and narrative state and cannot be repeated', async () => {
  const { state, service } = fixture();
  const approved = await service.approve({ projectId: 'p1', suggestionId: 'a'.repeat(24) });
  const reverted = await service.revert({ projectId: 'p1', versionId: approved.version.id });
  assert.equal(reverted.character.wardrobe, 'Casaco azul');
  assert.equal(reverted.character.evolution, 'Confia em Rui');
  assert.equal(reverted.character.temporaryVisualChanges, '');
  assert.equal(reverted.revertedVersion.revertedBy, reverted.version.id);
  await assert.rejects(service.revert({ projectId: 'p1', versionId: approved.version.id }), /já foi revertida/);
});

test('memory operations are isolated by project', async () => {
  const { service } = fixture();
  await assert.rejects(service.approve({ projectId: 'other-project', suggestionId: 'a'.repeat(24) }), /não encontrada/);
});

test('approval accepts detector-verified evidence while message sync is still pending', async () => {
  const { state, service } = fixture();
  state.collections.messages = [];
  const result = await service.approve({ projectId: 'p1', suggestionId: 'a'.repeat(24) });
  assert.equal(result.suggestion.status, 'approved');
  assert.deepEqual(result.version.evidenceMessageIds, ['m1']);
});

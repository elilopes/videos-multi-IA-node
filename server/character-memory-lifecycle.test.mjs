import test from 'node:test';
import assert from 'node:assert/strict';
import { createCharacterMemoryLifecycleService } from './character-memory-lifecycle.mjs';

function fixture() {
  const state = { projectId: 'p1', collections: {
    characters: [{ id: 'c1', name: 'Lia', appearance: 'Cabelo curto', bodyDescription: 'Atlética', wardrobe: 'Casaco azul', personality: 'Corajosa', behavior: 'Observadora', evolution: 'Confia em Rui', continuityNotes: '', temporaryVisualChanges: '', visualVersion: 1 }],
    messages: [],
    narrativeSuggestions: [{ id: 'a'.repeat(24), characterId: 'c1', status: 'pending', summary: 'Lia mudou-se', narrativeEvents: ['Mudou-se para Recife'], temporaryVisualChanges: ['Está molhada pela chuva'], permanentIdentityChanges: ['Atualizar figurino permanente'], proposedIdentity: { wardrobe: 'Casaco verde' }, evidenceMessageIds: ['m1'], evidence: [{ messageId: 'm1', role: 'user', excerpt: 'Lia decidiu mudar-se para Recife.' }] }]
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

test('narrative and permanent visual approvals are separate, evidenced and versioned', async () => {
  const { state, service } = fixture();
  const narrative = await service.approve({ projectId: 'p1', suggestionId: 'a'.repeat(24), scope: 'narrative', reviewerId: 'reviewer' });
  assert.equal(narrative.suggestion.status, 'pending');
  assert.equal(narrative.suggestion.narrativeStatus, 'approved');
  assert.equal(narrative.character.wardrobe, 'Casaco azul');
  assert.match(narrative.character.evolution, /Mudou-se para Recife/);
  assert.match(narrative.character.temporaryVisualChanges, /molhada pela chuva/);
  assert.equal(narrative.version.before.evolution, 'Confia em Rui');
  assert.deepEqual(narrative.version.evidenceMessageIds, ['m1']);
  await assert.rejects(service.approve({ projectId: 'p1', suggestionId: 'a'.repeat(24), scope: 'narrative' }), /já foi aprovada/);
  const visual = await service.approve({ projectId: 'p1', suggestionId: 'a'.repeat(24), scope: 'visual' });
  assert.equal(visual.suggestion.status, 'approved');
  assert.equal(visual.suggestion.visualStatus, 'approved');
  assert.equal(visual.character.wardrobe, 'Casaco verde');
  assert.equal(visual.version.before.wardrobe, 'Casaco azul');
  assert.equal(state.collections.characterVersions.length, 2);
});

test('approval rejects suggestions without detector-verified evidence excerpts', async () => {
  const { state, service } = fixture();
  state.collections.narrativeSuggestions[0].evidence = [];
  await assert.rejects(service.approve({ projectId: 'p1', suggestionId: 'a'.repeat(24), scope: 'narrative' }), /evidências verificáveis/);
  assert.equal(state.collections.characters[0].wardrobe, 'Casaco azul');
});

test('approval accepts detector-verified evidence while message sync is still pending', async () => {
  const { state, service } = fixture();
  const result = await service.approve({ projectId: 'p1', suggestionId: 'a'.repeat(24), scope: 'narrative' });
  assert.equal(result.suggestion.status, 'pending');
  assert.deepEqual(result.version.evidenceMessageIds, ['m1']);
});

test('rejection changes only pending review scopes and records reason', async () => {
  const { state, service } = fixture();
  const result = await service.reject({ projectId: 'p1', suggestionId: 'a'.repeat(24), reason: 'Não confirmado' });
  assert.equal(result.suggestion.status, 'rejected');
  assert.equal(result.suggestion.narrativeStatus, 'rejected');
  assert.equal(result.suggestion.visualStatus, 'rejected');
  assert.equal(result.suggestion.rejectionReason, 'Não confirmado');
  assert.equal(state.collections.characters[0].wardrobe, 'Casaco azul');
});

test('revert restores only the state changed by the selected version and cannot be repeated', async () => {
  const { state, service } = fixture();
  const narrative = await service.approve({ projectId: 'p1', suggestionId: 'a'.repeat(24), scope: 'narrative' });
  const visual = await service.approve({ projectId: 'p1', suggestionId: 'a'.repeat(24), scope: 'visual' });
  const reverted = await service.revert({ projectId: 'p1', versionId: narrative.version.id });
  assert.equal(reverted.character.wardrobe, 'Casaco verde');
  assert.equal(reverted.character.evolution, 'Confia em Rui');
  assert.equal(reverted.character.temporaryVisualChanges, '');
  const visualReverted = await service.revert({ projectId: 'p1', versionId: visual.version.id });
  assert.equal(visualReverted.character.wardrobe, 'Casaco azul');
  await assert.rejects(service.revert({ projectId: 'p1', versionId: visual.version.id }), /já foi revertida/);
});

test('memory operations are isolated by project', async () => {
  const { service } = fixture();
  await assert.rejects(service.approve({ projectId: 'other-project', suggestionId: 'a'.repeat(24), scope: 'narrative' }), /não encontrada/);
});

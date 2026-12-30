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

test('full memory lifecycle (create, update, approve, reject, revert, cleanup, rebuild) synchronizes vectors', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const { createProjectDataService } = await import('./project-data.mjs');
  const { createVectorIndexService } = await import('./vector-index.mjs');

  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-mem-lifecycle-'));
  const embed = async inputs => inputs.map(text => {
    const s = String(text).toLowerCase();
    if (/recife|porto/.test(s)) return [1, 0, 0];
    if (/submarino|oceano/.test(s)) return [0, 1, 0];
    return [0, 0, 1];
  });
  let vectorIndex = null;
  try {
    vectorIndex = await createVectorIndexService({ indexPath: path.join(dir, 'vectors.json'), embeddingModel: 'test-embed', embed });
    const projectData = await createProjectDataService({
      dataPath: path.join(dir, 'projects.json'),
      onChange: async ({ projectId, snapshot, changes, deleted }) =>
        deleted ? vectorIndex.removeProject(projectId) : vectorIndex.applyChanges(projectId, snapshot, changes),
    });

    await projectData.sync({
      projectId: 'p1',
      collections: {
        characters: [{ id: 'c1', name: 'Lia', appearance: 'Cabelo curto', wardrobe: 'Casaco azul', personality: 'Corajosa', behavior: 'Observadora', evolution: 'Confia em Rui', continuityNotes: '', temporaryVisualChanges: '', visualVersion: 1, updatedAt: '2026-12-28T10:00:00.000Z' }],
        memories: [{ id: 'm1', title: 'Regra inicial', content: 'A história começa no submarino do oceano.', updatedAt: '2026-12-28T10:00:00.000Z' }],
        narrativeSuggestions: [
          { id: 'b'.repeat(24), characterId: 'c1', status: 'pending', summary: 'Lia mudou para Recife', narrativeEvents: ['Lia viajou para Recife'], temporaryVisualChanges: ['Areia no casaco'], permanentIdentityChanges: ['Usar chapéu de palha'], proposedIdentity: { wardrobe: 'Vestido leve de Recife' }, evidenceMessageIds: ['msg-1'], evidence: [{ messageId: 'msg-1', role: 'user', excerpt: 'Lia foi morar em Recife perto do porto.' }], createdAt: '2026-12-28T10:05:00.000Z' },
          { id: 'c'.repeat(24), characterId: 'c1', status: 'pending', summary: 'Sugestão descartada', narrativeEvents: ['Lia desistiu'], evidenceMessageIds: ['msg-2'], evidence: [{ messageId: 'msg-2', role: 'user', excerpt: 'Ideia descartada.' }], createdAt: '2026-12-28T10:06:00.000Z' },
        ],
      },
    });

    // Update structured memory -> old text replaced
    await projectData.sync({
      projectId: 'p1',
      collections: { memories: [{ id: 'm1', title: 'Regra atualizada', content: 'Base operacional no oceano profundo.', updatedAt: '2026-12-28T10:10:00.000Z' }] },
    });
    const memHit = await vectorIndex.search('p1', 'submarino oceano profundo', [], 10);
    assert.ok(memHit.results.some(item => item.collection === 'memories' && item.record.title === 'Regra atualizada'));

    // Suggestions remain excluded until approved
    const preApprove = await vectorIndex.search('p1', 'Recife porto', [], 10);
    assert.equal(preApprove.results.length, 0);

    const lifecycle = createCharacterMemoryLifecycleService({
      projectData,
      now: (() => { let tick = 0; return () => `2026-12-28T12:00:0${++tick}.000Z`; })(),
      createId: (() => { let n = 0; return () => 'ver-' + (++n); })(),
    });

    const approved = await lifecycle.approve({ projectId: 'p1', suggestionId: 'b'.repeat(24), scope: 'narrative' });
    await lifecycle.reject({ projectId: 'p1', suggestionId: 'c'.repeat(24), reason: 'Fora de continuidade' });
    const postApprove = await vectorIndex.search('p1', 'Recife', [], 10);
    assert.ok(postApprove.results.some(item => item.collection === 'characters'));
    assert.ok(postApprove.results.some(item => item.collection === 'characterVersions'));

    // Revert should restore character AND purge reverted version vector immediately
    await lifecycle.revert({ projectId: 'p1', versionId: approved.version.id });
    const postRevert = await vectorIndex.search('p1', 'Recife porto', [], 10);
    assert.equal(postRevert.results.length, 0);

    // Cleanup rejected suggestions, reverted versions, and selected memory ID
    const cleaned = await lifecycle.cleanup({ projectId: 'p1', purgeRejectedSuggestions: true, purgeRevertedVersions: true, deleteMemoryIds: ['m1'] });
    assert.equal(cleaned.removed, 4); // b? No: rejected c, reverted ver-1, revert ver-2, and m1
    assert.equal(projectData.snapshot('p1').collections.memories.length, 0);
    assert.equal(projectData.snapshot('p1').collections.narrativeSuggestions.length, 1);

    // Clean rebuild leaves only active character vector (plus audit projectEvents) and zero cleaned memories/versions/suggestions
    const rebuilt = await vectorIndex.rebuildProject('p1', projectData.snapshot('p1'));
    assert.equal(rebuilt.rebuilt, true);
    const rebuiltStats = vectorIndex.stats('p1');
    assert.equal(rebuiltStats.collections.characters, 1);
    assert.equal(rebuiltStats.collections.memories, undefined);
    assert.equal(rebuiltStats.collections.characterVersions, undefined);
    assert.equal(rebuiltStats.collections.narrativeSuggestions, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createVectorIndexService } from './vector-index.mjs';

async function fixture(embed, options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'multiai-vector-'));
  const indexPath = path.join(root, 'index.json');
  const service = await createVectorIndexService({ indexPath, embeddingModel: 'local-embed-v1', embed, ...options });
  return { root, indexPath, service, close: () => rm(root, { recursive: true, force: true }) };
}
const vectorFor = text => {
  const value = String(text).toLowerCase();
  if (/astronaut|orbital|space|planet/.test(value)) return [1, 0, 0];
  if (/kitchen|recipe|cooking|food/.test(value)) return [0, 1, 0];
  return [0, 0, 1];
};
const deterministicEmbed = async inputs => inputs.map(vectorFor);
const snapshot = records => ({ collections: { scripts: records } });

test('indexes long records as overlapping chunks and deduplicates search results', async () => {
  const f = await fixture(deterministicEmbed, { chunkChars: 700, overlapChars: 80 });
  try {
    const content = 'An orbital explorer studies a distant planet. '.repeat(80);
    const result = await f.service.indexProject('project-1', snapshot([{ id: 'script-1', title: 'Space mission', sourceText: content }]));
    assert.ok(result.indexed > 1);
    assert.equal(result.indexedRecords, 1);
    assert.equal(f.service.stats('project-1').documents, 1);
    assert.ok(f.service.stats('project-1').chunks > 1);
    const search = await f.service.search('project-1', 'astronaut', [], 10);
    assert.equal(search.strategy, 'hybrid-semantic-rerank');
    assert.equal(search.results.length, 1);
    assert.equal(search.results[0].record.id, 'script-1');
    assert.ok(search.results[0].matchedChunks > 0);
    assert.ok(search.results[0].matchedContent.length > 0);
  } finally { await f.close(); }
});

test('incremental indexing skips unchanged chunks, updates changed content, and removes deleted records', async () => {
  let embedCalls = 0;
  const embed = async inputs => { embedCalls++; return deterministicEmbed(inputs); };
  const f = await fixture(embed, { chunkChars: 700, overlapChars: 80 });
  try {
    const original = { id: 'char-1', name: 'Maya', description: 'Orbital explorer on a planet.' };
    const first = await f.service.indexProject('project-1', { collections: { characters: [original] } });
    assert.ok(first.indexed > 0);
    const second = await f.service.indexProject('project-1', { collections: { characters: [original] } });
    assert.equal(second.indexed, 0);
    assert.ok(second.unchanged > 0);
    assert.equal(embedCalls, 1);
    const updated = { ...original, description: 'A chef works in a kitchen preparing food.' };
    const third = await f.service.indexProject('project-1', { collections: { characters: [updated] } });
    assert.ok(third.indexed > 0);
    const oldSearch = await f.service.search('project-1', 'astronaut', [], 10);
    assert.equal(oldSearch.results.length, 0);
    const newSearch = await f.service.search('project-1', 'kitchen', [], 10);
    assert.equal(newSearch.results[0]?.record.id, 'char-1');
    const removed = await f.service.indexProject('project-1', { collections: { characters: [] } });
    assert.ok(removed.removed > 0);
    assert.equal(f.service.stats('project-1').documents, 0);
  } finally { await f.close(); }
});

test('failed reindex removes stale vectors and safely falls back to lexical retrieval', async () => {
  let fail = false;
  const embed = async inputs => { if (fail) throw new Error('model unavailable'); return deterministicEmbed(inputs); };
  const f = await fixture(embed);
  try {
    await f.service.indexProject('project-1', snapshot([{ id: 'script-1', title: 'Orbital explorer', content: 'Space planet' }]));
    fail = true;
    const update = await f.service.indexProject('project-1', snapshot([{ id: 'script-1', title: 'Kitchen recipe', content: 'Cooking food' }]));
    assert.ok(update.failed > 0);
    const search = await f.service.search('project-1', 'astronaut', [], 10);
    assert.equal(search.results.length, 0);
    assert.equal(search.vectorAvailable, false);
    assert.equal(search.strategy, 'lexical-rerank-fallback');
  } finally { await f.close(); }
});

test('query embeddings are cached and concurrent identical searches share one embedding call', async () => {
  let calls = 0;
  const embed = async inputs => { calls++; await new Promise(resolve => setTimeout(resolve, 20)); return deterministicEmbed(inputs); };
  const f = await fixture(embed);
  try {
    await f.service.indexProject('project-1', snapshot([{ id: 'script-1', title: 'Orbital explorer', content: 'Space planet' }]));
    calls = 0;
    const [a, b] = await Promise.all([
      f.service.search('project-1', 'astronaut', [], 10),
      f.service.search('project-1', 'astronaut', [], 10)
    ]);
    assert.equal(calls, 1);
    assert.equal(a.queryEmbeddingCached, false);
    assert.equal(b.queryEmbeddingCached, false);
    await f.service.search('project-1', 'astronaut', [], 10);
    assert.equal(calls, 1);
  } finally { await f.close(); }
});

test('same-project concurrent indexing is serialized and embeds each chunk only once', async () => {
  let calls = 0;
  const embed = async inputs => { calls++; await new Promise(resolve => setTimeout(resolve, 20)); return deterministicEmbed(inputs); };
  const f = await fixture(embed);
  try {
    const data = snapshot([{ id: 'script-1', title: 'Orbital explorer', content: 'Space planet' }]);
    const results = await Promise.all([
      f.service.indexProject('project-1', data),
      f.service.indexProject('project-1', data)
    ]);
    assert.equal(calls, 1);
    assert.equal(results[0].indexed + results[1].indexed, 1);
    assert.equal(f.service.stats('project-1').documents, 1);
  } finally { await f.close(); }
});

test('invalid vector batches are rejected without partially indexing records', async () => {
  const f = await fixture(async inputs => inputs.map((_, index) => index ? [1, 2] : [1, 2, 3]));
  try {
    const result = await f.service.indexProject('project-1', snapshot([{ id: 'a', title: 'First' }, { id: 'b', title: 'Second' }]));
    assert.equal(result.failed, 2);
    assert.equal(f.service.stats('project-1').documents, 0);
  } finally { await f.close(); }
});

test('index survives restart and migrates version-2 single-vector documents', async () => {
  const f = await fixture(deterministicEmbed);
  try {
    await f.service.indexProject('project-1', snapshot([{ id: 'script-1', title: 'Orbital explorer', content: 'Space planet' }]));
    const restarted = await createVectorIndexService({ indexPath: f.indexPath, embeddingModel: 'local-embed-v1', embed: deterministicEmbed });
    assert.equal(restarted.stats('project-1').documents, 1);
    const result = await restarted.search('project-1', 'astronaut', [], 10);
    assert.equal(result.results[0]?.record.id, 'script-1');
    const oldState = {
      version: 2, queryCache: {},
      documents: {
        'characters:char-1': {
          id: 'characters:char-1', projectId: 'project-2', collection: 'characters', recordId: 'char-1',
          content: 'Orbital explorer', hash: 'old-hash', record: { id: 'char-1', name: 'Astronaut' },
          vector: [1, 0, 0], model: 'local-embed-v1', indexedAt: '2026-01-01T00:00:00.000Z'
        }
      }
    };
    await writeFile(f.indexPath, JSON.stringify(oldState));
    const migrated = await createVectorIndexService({ indexPath: f.indexPath, embeddingModel: 'local-embed-v1', embed: deterministicEmbed });
    assert.equal(migrated.stats('project-2').documents, 1);
    assert.equal(migrated.stats('project-2').chunks, 1);
    assert.equal(migrated.stats('project-2').recovery.migrated, true);
  } finally { await f.close(); }
});

test('corrupt index is preserved and service recovers empty', async () => {
  const f = await fixture(deterministicEmbed);
  try {
    await writeFile(f.indexPath, '{not-json');
    const recovered = await createVectorIndexService({ indexPath: f.indexPath, embeddingModel: 'local-embed-v1', embed: deterministicEmbed });
    assert.equal(recovered.stats().recovery.corrupt, true);
    assert.equal(recovered.stats().documents, 0);
    const names = await readdir(f.root);
    assert.ok(names.some(name => name.startsWith('index.json.corrupt-')));
  } finally { await f.close(); }
});

test('query cache respects its configured size limit', async () => {
  const f = await fixture(deterministicEmbed, { maxQueryCache: 2 });
  try {
    await f.service.indexProject('project-1', snapshot([{ id: 'script-1', title: 'Orbital explorer', content: 'Space planet' }]));
    await f.service.search('project-1', 'astronaut', [], 10);
    await f.service.search('project-1', 'kitchen', [], 10);
    await f.service.search('project-1', 'unknown topic', [], 10);
    assert.equal(f.service.stats().queryCacheEntries, 2);
  } finally { await f.close(); }
});

test('removeRecords deletes all chunks for a record without affecting other projects', async () => {
  const f = await fixture(deterministicEmbed, { chunkChars: 700, overlapChars: 80 });
  try {
    await f.service.indexProject('project-1', snapshot([{ id: 'a', title: 'Astronaut', content: 'Orbital explorer '.repeat(40) }, { id: 'b', title: 'Kitchen', content: 'Food recipe '.repeat(40) }]));
    await f.service.indexProject('project-2', snapshot([{ id: 'a', title: 'Different project record', content: 'Orbital explorer' }]));
    const result = await f.service.removeRecords('project-1', 'scripts', ['a']);
    assert.ok(result.removed > 1);
    assert.equal(f.service.stats('project-1').documents, 1);
    assert.equal(f.service.stats('project-2').documents, 1);
    const isolated = await f.service.search('project-2', 'astronaut', [], 10);
    assert.equal(isolated.results[0]?.record.title, 'Different project record');
  } finally { await f.close(); }
});

test('changing the embedding model invalidates and rebuilds all project vectors', async () => {
  const f = await fixture(deterministicEmbed);
  try {
    const data = snapshot([{ id: 'script-1', title: 'Orbital explorer', content: 'Space planet' }]);
    await f.service.indexProject('project-1', data);
    const nextModel = await createVectorIndexService({ indexPath: f.indexPath, embeddingModel: 'local-embed-v2', embed: deterministicEmbed });
    const result = await nextModel.indexProject('project-1', data);
    assert.ok(result.indexed > 0);
    assert.deepEqual(nextModel.stats('project-1').models, ['local-embed-v2']);
  } finally { await f.close(); }
});

test('empty queries do not request embeddings or return arbitrary vector matches', async () => {
  let calls = 0;
  const f = await fixture(async inputs => { calls++; return deterministicEmbed(inputs); });
  try {
    await f.service.indexProject('project-1', snapshot([{ id: 'script-1', title: 'Orbital explorer', content: 'Space planet' }]));
    calls = 0;
    const result = await f.service.search('project-1', '   ', [], 10);
    assert.equal(calls, 0);
    assert.equal(result.vectorAvailable, false);
    assert.equal(result.results.length, 0);
  } finally { await f.close(); }
});

test('indexes conversations, character memories, scripts, project documents and characters', async () => {
  const f = await fixture(deterministicEmbed);
  try {
    const data = { collections: {
      messages: [{ id: 'message-1', content: 'Astronaut reports a signal from orbit.' }],
      memories: [{ id: 'memory-1', category: 'character', content: 'Astronaut remembers the first launch.' }],
      scripts: [{ id: 'script-1', title: 'Astronaut journey', sourceText: 'An astronaut travels to a distant planet.' }],
      projectAssets: [{ id: 'asset-1', name: 'Astronaut concept', description: 'Space suit reference.' }],
      characters: [{ id: 'character-1', name: 'Astronaut', personality: 'Curious explorer.' }]
    } };
    const result = await f.service.indexProject('project-1', data);
    assert.equal(result.indexedRecords, 5);
    const search = await f.service.search('project-1', 'astronaut', [], 10);
    assert.equal(search.results.length, 5);
    assert.deepEqual(new Set(search.results.map(item => item.collection)), new Set(['messages', 'memories', 'scripts', 'projectAssets', 'characters']));
  } finally { await f.close(); }
});

test('indexes approved character version history but excludes pending narrative suggestions', async () => {
  const f = await fixture(deterministicEmbed);
  try {
    await f.service.indexProject('project-1', { collections: {
      narrativeSuggestions: [{ id: 'pending-1', status: 'pending', summary: 'Lia talvez abandone a cidade.' }],
      characterVersions: [{ id: 'version-2', characterId: 'lia', version: 2, changeType: 'narrative', title: 'Mudança aprovada de Lia', after: { evolution: 'Lia mudou para Recife e iniciou uma nova vida.' }, evidence: [{ excerpt: 'Vou me mudar para Recife.' }] }]
    } });
    const result = await f.service.search('project-1', 'Lia mudou para Recife', [], 10);
    assert.equal(result.results.some(item => item.collection === 'characterVersions'), true);
    assert.equal(result.results.some(item => item.collection === 'narrativeSuggestions'), false);
  } finally { await f.close(); }
});

test('removeProject deletes all vectors and records for one project only', async () => {
  const f = await fixture(deterministicEmbed);
  try {
    await f.service.indexProject('project-1', snapshot([{ id: 'a', title: 'Astronaut', content: 'Orbital explorer' }]));
    await f.service.indexProject('project-2', snapshot([{ id: 'b', title: 'Kitchen', content: 'Food recipe' }]));
    const removed = await f.service.removeProject('project-1');
    assert.equal(removed.removed, 1);
    assert.equal(f.service.stats('project-1').documents, 0);
    assert.equal(f.service.stats('project-2').documents, 1);
  } finally { await f.close(); }
});

test('indexes storyboard, project documents, files and generation/edit history records', async () => {
  const f = await fixture(deterministicEmbed);
  try {
    const result = await f.service.indexProject('project-rich', { collections: {
      storyboards: [{ id: 'board-1', title: 'Orbital storyboard', storyboardText: 'An astronaut enters an orbital station.' }],
      documents: [{ id: 'doc-1', title: 'Production notes', extractedText: 'The orbital space launch sequence takes place near the moon.' }],
      files: [{ id: 'file-1', filename: 'scene-notes.txt', plainText: 'A spacecraft approaches the planet.' }],
      generationHistory: [{ id: 'gen-1', generationPrompt: 'A rocket crosses the atmosphere in orbital space.' }],
      editHistory: [{ id: 'edit-1', editSummary: 'The camera movement was changed to a slow orbital pan through space.' }],
      projectEvents: [{ id: 'event-1', title: 'Generation completed', description: 'A space scene was generated.' }]
    } });
    assert.equal(result.indexedRecords, 6);
    const search = await f.service.search('project-rich', 'astronaut orbital station', [], 12);
    assert.ok(search.results.some(item => item.collection === 'storyboards'));
    assert.ok(search.results.some(item => item.collection === 'documents'));
    assert.ok(search.results.some(item => item.collection === 'files'));
    assert.ok(search.results.some(item => item.collection === 'generationHistory'));
    assert.ok(search.results.some(item => item.collection === 'editHistory'));
    assert.ok(search.results.some(item => item.collection === 'projectEvents'));
  } finally { await f.close(); }
});

test('embedding query cache is isolated by model identity', async () => {
  let calls = 0;
  const embed = async inputs => { calls++; return deterministicEmbed(inputs); };
  const f = await fixture(embed);
  try {
    await f.service.indexProject('project-1', snapshot([{ id: 's1', title: 'Orbital explorer', content: 'Space planet' }]));
    await f.service.search('project-1', 'astronaut', [], 5);
    assert.equal(calls, 2);
    const next = await createVectorIndexService({ indexPath: f.indexPath, embeddingModel: 'local-embed-v2', embed });
    await next.indexProject('project-1', snapshot([{ id: 's1', title: 'Orbital explorer', content: 'Space planet' }]));
    const result = await next.search('project-1', 'astronaut', [], 5);
    assert.equal(result.queryEmbeddingCached, false);
    assert.deepEqual(next.stats('project-1').models, ['local-embed-v2']);
  } finally { await f.close(); }
});

test('incremental updates and deletions cover all 25 collections plus projectEvents via projectData', async () => {
  const { createProjectDataService } = await import('./project-data.mjs');
  const root = await mkdtemp(path.join(os.tmpdir(), 'multiai-vector-all-'));
  let embedInputs = [];
  let indexRef = null;
  const embed = async inputs => {
    embedInputs.push(...inputs);
    return deterministicEmbed(inputs);
  };
  try {
    indexRef = await createVectorIndexService({
      indexPath: path.join(root, 'vectors.json'),
      embeddingModel: 'local-embed-v1',
      embed,
      chunkChars: 600,
      overlapChars: 60,
    });
    const projectData = await createProjectDataService({
      dataPath: path.join(root, 'projects.json'),
      onChange: async ({ projectId, snapshot, changes, deleted }) =>
        deleted ? indexRef.removeProject(projectId) : indexRef.applyChanges(projectId, snapshot, changes),
    });

    const allCollections = {
      projects: [{ id: 'proj-1', name: 'Orbital Atlas', description: 'Space station film', referenceImageAnalysis: 'Orbital neon suit.' }],
      conversations: [{ id: 'conv-1', title: 'Orbital brainstrom', summary: 'Discussing astronaut scene.' }],
      messages: [{ id: 'msg-1', content: 'Astronaut walks across the orbital bay.' }],
      scenes: [{ id: 'scene-1', title: 'Docking Bay', synopsis: 'Orbital shuttle arrival.' }],
      storyboards: [{ id: 'sb-1', title: 'Docking Board', storyboardText: 'Astronaut silhouette in orbit.' }],
      characters: [{ id: 'char-1', name: 'Commander Lia', appearance: 'White orbital suit.' }],
      videos: [{ id: 'vid-1', prompt: 'Orbital sunrise over planet', status: 'succeeded', providerId: 'kling' }],
      assets: [{ id: 'asset-1', filename: 'orbit-clip.mp4', mimeType: 'video/mp4', description: 'Space clip.' }],
      files: [{ id: 'file-1', filename: 'notes.txt', plainText: 'Planet orbital telemetry notes.' }],
      documents: [{ id: 'doc-1', title: 'Bible', extractedText: 'Orbital station architecture.' }],
      jobs: [{ id: 'job-1', prompt: 'Astronaut helmet close-up', status: 'queued', providerId: 'veo' }],
      memories: [{ id: 'mem-1', title: 'Rule 1', content: 'Never remove orbital helmet outside airlock.' }],
      scripts: [{ id: 'scr-1', title: 'Act 1', sourceText: 'FADE IN: ORBITAL STATION.' }],
      projectAssets: [{ id: 'pa-1', name: 'Rover', category: 'vehicle', description: 'Space rover.' }],
      personas: [{ id: 'per-1', name: 'Director', role: 'Cinematography', systemPrompt: 'Keep orbital lighting realistic.' }],
      crews: [{ id: 'crew-1', name: 'VFX Crew', goal: 'Render space debris cleanly.' }],
      comparisons: [{ id: 'cmp-1', prompt: 'Space duel', winnerModel: 'veo-3.1', notes: 'Best orbital bloom.' }],
      agentRuns: [{ id: 'run-1', agentId: 'default', finalAnswer: 'Created orbital storyboard scenes.' }],
      productionSequences: [{ id: 'seq-1', title: 'Main Cut', clips: [{ sceneId: 'scene-1', notes: 'Orbital opener' }] }],
      generationHistory: [{ id: 'gen-1', generationPrompt: 'Astronaut floats past planet.' }],
      editHistory: [{ id: 'edit-1', editSummary: 'Trimmed orbital docking clip.' }],
      timelineVersions: [{ id: 'tv-1', reason: 'Checkpoint before orbital audio mix', clips: [{ sceneId: 'scene-1' }] }],
      environments: [{ id: 'env-1', name: 'Hangar 7', architecturalDescription: 'Pressurized orbital dome', lighting: 'Cold cyan LEDs' }],
      narrativeSuggestions: [{ id: 'ns-1', status: 'pending', summary: 'Excluded unapproved rumor about Mars.' }],
      characterVersions: [{ id: 'cv-1', characterId: 'char-1', version: 1, changeType: 'narrative', title: 'Lia orbital promotion', after: { evolution: 'Promoted to orbital captain.' } }],
    };

    await projectData.sync({ projectId: 'p-all', collections: allCollections });
    await projectData.appendEvent({
      projectId: 'p-all',
      event: { id: 'ev-1', type: 'scene.created', title: 'Orbital event', description: 'Docking bay logged.', entityId: 'scene-1', entityType: 'scenes' },
    });

    const initialStats = indexRef.stats('p-all');
    assert.equal(initialStats.documents, 25); // 24 active collections + projectEvents; narrativeSuggestions excluded
    assert.equal(initialStats.collections.narrativeSuggestions, undefined);
    assert.equal(initialStats.collections.environments, 1);
    assert.equal(initialStats.collections.projectEvents, 1);

    const envSearch = await indexRef.search('p-all', 'Pressurized orbital dome cyan', [], 10);
    assert.ok(envSearch.results.some(item => item.collection === 'environments' && item.record.id === 'env-1'));

    // Updating 1 record should embed ONLY that 1 record (not all 25)
    embedInputs = [];
    const multiChunkUpdate = {
      id: 'scr-1',
      title: 'Act 1 Kitchen',
      sourceText: 'A chef prepares pasta in a warm kitchen. '.repeat(35),
    };
    await projectData.sync({ projectId: 'p-all', collections: { scripts: [multiChunkUpdate] } });
    assert.ok(embedInputs.length >= 2);
    assert.ok(embedInputs.every(text => /kitchen/i.test(text)));

    // Shrinking that record removes obsolete excess chunks
    const beforeShrinkChunks = indexRef.stats('p-all').chunks;
    await projectData.sync({ projectId: 'p-all', collections: { scripts: [{ id: 'scr-1', title: 'Act 1 Short', sourceText: 'Short kitchen note.' }] } });
    const afterShrinkChunks = indexRef.stats('p-all').chunks;
    assert.ok(afterShrinkChunks < beforeShrinkChunks);

    // Deleting EVERY record from all collections + projectEvents purges every vector cleanly
    const deletions = [
      ...Object.entries(allCollections).map(([collection, items]) => ({ collection, id: items[0].id })),
      { collection: 'projectEvents', id: 'ev-1' },
    ];
    await projectData.sync({ projectId: 'p-all', deletions });
    assert.equal(indexRef.stats('p-all').documents, 0);
    assert.equal(indexRef.stats('p-all').chunks, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('rebuildProject clears orphaned or reverted vectors and reconstructs a clean project index', async () => {
  const f = await fixture(deterministicEmbed);
  try {
    await f.service.indexProject('project-1', {
      collections: {
        memories: [{ id: 'm1', title: 'Keep', content: 'Astronaut orbital memory.' }],
        characterVersions: [
          { id: 'v1', characterId: 'c1', version: 1, changeType: 'narrative', title: 'Active memory', after: { evolution: 'Astronaut stays in orbit.' } },
          { id: 'v2', characterId: 'c1', version: 2, changeType: 'narrative', title: 'Reverted memory', revertedBy: 'v3', after: { evolution: 'Chef works in kitchen.' } },
        ],
      },
    });
    // v2 should already be skipped, and rebuild guarantees stale/orphan chunks are wiped before re-index
    const rebuilt = await f.service.rebuildProject('project-1', {
      collections: {
        memories: [{ id: 'm1', title: 'Keep', content: 'Astronaut orbital memory.' }],
      },
    });
    assert.equal(rebuilt.rebuilt, true);
    assert.equal(rebuilt.clearedRecords, 2);
    assert.equal(f.service.stats('project-1').documents, 1);
    const searchKitchen = await f.service.search('project-1', 'kitchen', [], 10);
    assert.equal(searchKitchen.results.length, 0);
  } finally {
    await f.close();
  }
});

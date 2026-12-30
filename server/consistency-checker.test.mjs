import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createConsistencyChecker } from './consistency-checker.mjs';

test('consistency checker detects missing binaries, size mismatches, orphaned objects, broken media refs and dangling scene/timeline links', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-consistency-'));
  try {
    const okFile = path.join(dir, 'ok.mp4');
    const badSizeFile = path.join(dir, 'mismatch.mp4');
    const orphanFile = path.join(dir, 'orphan.mp4');
    await writeFile(okFile, Buffer.alloc(128, 'a'));
    await writeFile(badSizeFile, Buffer.alloc(64, 'b'));
    await writeFile(orphanFile, Buffer.alloc(32, 'c'));

    const files = new Map([
      ['obj-ok', okFile],
      ['obj-mismatch', badSizeFile],
      ['obj-orphan', orphanFile],
    ]);
    const metaList = [
      { id: 'obj-ok', projectId: 'p1', filename: 'ok.mp4', size: 128 },
      { id: 'obj-mismatch', projectId: 'p1', filename: 'mismatch.mp4', size: 512 },
      { id: 'obj-missing', projectId: 'p1', filename: 'missing.mp4', size: 100 },
      { id: 'obj-orphan', projectId: 'p1', filename: 'orphan.mp4', size: 32 },
    ];

    const objectStorage = {
      list: async () => ({ objects: metaList, page: { hasMore: false, total: metaList.length } }),
      get: async (_projectId, id) => {
        const file = files.get(id);
        if (!file) throw Object.assign(new Error('not found'), { status: 404 });
        return { path: file, metadata: metaList.find(m => m.id === id) };
      },
    };

    const projectData = {
      projectIds: () => ['p1'],
      snapshot: () => ({
        collections: {
          characters: [{ id: 'c1', name: 'Ana' }],
          scenes: [{ id: 's1', title: 'Cena 1', characterIds: ['c1', 'c-ghost'] }],
          videos: [{ id: 'v1' }],
          generatedAssets: [
            { id: 'a1', filename: 'ok.mp4', sourceUrl: '/api/storage/objects/obj-ok?projectId=p1' },
            { id: 'a2', filename: 'mismatch.mp4', sourceUrl: '/api/storage/objects/obj-mismatch?projectId=p1' },
            { id: 'a3', filename: 'gone.mp4', sourceUrl: '/api/storage/objects/obj-gone?projectId=p1' },
          ],
          productionSequences: [
            { id: 'seq1', title: 'Principal', clips: [{ sceneId: 's-missing', videoId: 'v-missing', assetId: 'a-missing' }] },
          ],
        },
      }),
    };

    const vectorIndex = { stats: () => ({ records: 5, model: 'test-embed' }) };
    const checker = createConsistencyChecker({ objectStorage, projectData, vectorIndex });
    const report = await checker.check('p1');

    assert.equal(report.ok, false);
    assert.equal(report.storage.totalObjects, 4);
    assert.equal(report.storage.missingBinaries, 1);
    assert.equal(report.storage.sizeMismatches, 1);
    assert.equal(report.storage.orphanedObjects, 2);
    assert.equal(report.media.brokenStorageRefs, 1);
    assert.equal(report.references.danglingReferences, 4);
    assert.equal(report.vectorIndex.available, true);
    assert.equal(report.vectorIndex.indexedEntries, 5);
    assert.ok(report.issues.some(i => i.code === 'MISSING_BINARY'));
    assert.ok(report.issues.some(i => i.code === 'SIZE_MISMATCH'));
    assert.ok(report.issues.some(i => i.code === 'ORPHANED_OBJECT'));
    assert.ok(report.issues.some(i => i.code === 'BROKEN_STORAGE_REF'));
    assert.ok(report.issues.some(i => i.code === 'DANGLING_CHARACTER_REF'));
    assert.ok(report.issues.some(i => i.code === 'DANGLING_SCENE_REF'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('consistency checker returns ok=true for a clean consistent project', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-consistency-ok-'));
  try {
    const file = path.join(dir, 'clean.mp4');
    await writeFile(file, Buffer.alloc(64, 'x'));
    const objectStorage = {
      list: async () => ({ objects: [{ id: 'obj-1', projectId: 'p1', filename: 'clean.mp4', size: 64 }], page: { hasMore: false } }),
      get: async () => ({ path: file, metadata: { id: 'obj-1', projectId: 'p1', size: 64 } }),
    };
    const projectData = {
      projectIds: () => ['p1'],
      snapshot: () => ({
        collections: {
          characters: [{ id: 'c1' }],
          scenes: [{ id: 's1', characterIds: ['c1'] }],
          videos: [{ id: 'v1' }],
          generatedAssets: [{ id: 'a1', filename: 'clean.mp4', sourceUrl: '/api/storage/objects/obj-1?projectId=p1' }],
          productionSequences: [{ id: 'seq1', clips: [{ sceneId: 's1', videoId: 'v1', assetId: 'a1' }] }],
        },
      }),
    };
    const checker = createConsistencyChecker({ objectStorage, projectData });
    const report = await checker.check('p1');
    assert.equal(report.ok, true);
    assert.equal(report.errorCount, 0);
    assert.equal(report.warningCount, 0);
    assert.equal(report.issueCount, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

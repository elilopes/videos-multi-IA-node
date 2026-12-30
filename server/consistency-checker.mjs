import { promises as fs } from 'node:fs';

const SAFE_PROJECT_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const STORAGE_URL_RE = /\/api\/storage\/objects\/([a-zA-Z0-9_-]{1,128})(?:\?|$)/;

const collectionOf = (snapshot, name) => Array.isArray(snapshot?.collections?.[name]) ? snapshot.collections[name] : [];

function extractStorageObjectId(url) {
  if (typeof url !== 'string') return null;
  const match = url.match(STORAGE_URL_RE);
  return match ? match[1] : null;
}

export function createConsistencyChecker({ objectStorage, projectData, vectorIndex = null } = {}) {
  if (!objectStorage || !projectData) {
    throw new TypeError('Consistency checker requires objectStorage and projectData.');
  }

  const listAllStoredObjects = async projectId => {
    const all = [];
    let offset = 0;
    const limit = 200;
    while (offset < 10000) {
      const page = await objectStorage.list(projectId, { limit, offset });
      const batch = Array.isArray(page?.objects) ? page.objects : [];
      all.push(...batch);
      if (!page?.page?.hasMore || !batch.length) break;
      offset += batch.length;
    }
    return all;
  };

  const check = async projectId => {
    const id = String(projectId || '').trim();
    if (!SAFE_PROJECT_RE.test(id)) {
      throw Object.assign(new Error('projectId inválido.'), { status: 400 });
    }
    if (!projectData.projectIds().includes(id)) {
      throw Object.assign(new Error('Projeto não encontrado.'), { status: 404 });
    }

    const snapshot = projectData.snapshot(id);
    const issues = [];

    // 1. Physical object storage vs metadata integrity
    const storedObjects = await listAllStoredObjects(id);
    const storedIds = new Set();
    let missingBinaries = 0;
    let sizeMismatches = 0;
    let totalStoredBytes = 0;

    for (const meta of storedObjects) {
      if (!meta?.id) continue;
      storedIds.add(meta.id);
      totalStoredBytes += Number(meta.size || 0);
      try {
        const entry = await objectStorage.get(id, meta.id);
        const stat = await fs.stat(entry.path);
        if (meta.size && stat.size !== Number(meta.size)) {
          sizeMismatches += 1;
          issues.push({
            severity: 'error',
            category: 'storage',
            code: 'SIZE_MISMATCH',
            objectId: meta.id,
            message: `Tamanho físico (${stat.size} bytes) diverge dos metadados (${meta.size} bytes) para ${meta.filename || meta.id}.`,
          });
        }
      } catch {
        missingBinaries += 1;
        issues.push({
          severity: 'error',
          category: 'storage',
          code: 'MISSING_BINARY',
          objectId: meta.id,
          message: `Metadado existe sem arquivo físico no disco: ${meta.filename || meta.id}.`,
        });
      }
    }

    // 2. Media records referencing central object storage
    const mediaRecords = collectionOf(snapshot, 'generatedAssets').concat(collectionOf(snapshot, 'assets'));
    const referencedObjectIds = new Set();
    let brokenMediaLinks = 0;
    const seenAssetIds = new Set();

    for (const record of mediaRecords) {
      if (!record?.id || seenAssetIds.has(record.id)) continue;
      seenAssetIds.add(record.id);
      const objectId = extractStorageObjectId(record.sourceUrl);
      if (!objectId) continue;
      referencedObjectIds.add(objectId);
      if (!storedIds.has(objectId)) {
        brokenMediaLinks += 1;
        issues.push({
          severity: 'error',
          category: 'media',
          code: 'BROKEN_STORAGE_REF',
          recordId: record.id,
          objectId,
          message: `Ativo de mídia "${record.filename || record.id}" aponta para objeto ausente (${objectId}).`,
        });
      }
    }

    const orphanedStoredIds = [...storedIds].filter(objectId => !referencedObjectIds.has(objectId));
    for (const orphanId of orphanedStoredIds.slice(0, 50)) {
      const meta = storedObjects.find(item => item.id === orphanId);
      issues.push({
        severity: 'warning',
        category: 'storage',
        code: 'ORPHANED_OBJECT',
        objectId: orphanId,
        message: `Arquivo armazenado sem registro correspondente na biblioteca do projeto: ${meta?.filename || orphanId}.`,
      });
    }

    // 3. Cross-references across characters, scenes, videos, and timelines
    const characterIds = new Set(collectionOf(snapshot, 'characters').map(item => item?.id).filter(Boolean));
    const sceneIds = new Set(collectionOf(snapshot, 'scenes').map(item => item?.id).filter(Boolean));
    const videoIds = new Set(collectionOf(snapshot, 'videos').map(item => item?.id).filter(Boolean));
    let danglingReferences = 0;

    for (const scene of collectionOf(snapshot, 'scenes')) {
      for (const charId of Array.isArray(scene?.characterIds) ? scene.characterIds : []) {
        if (!characterIds.has(charId)) {
          danglingReferences += 1;
          issues.push({
            severity: 'warning',
            category: 'references',
            code: 'DANGLING_CHARACTER_REF',
            recordId: scene.id,
            message: `Cena "${scene.title || scene.id}" referencia personagem inexistente (${charId}).`,
          });
        }
      }
    }

    for (const seq of collectionOf(snapshot, 'productionSequences')) {
      for (const clip of Array.isArray(seq?.clips) ? seq.clips : []) {
        if (clip?.sceneId && clip.sceneId !== 'external-media' && !sceneIds.has(clip.sceneId)) {
          danglingReferences += 1;
          issues.push({
            severity: 'warning',
            category: 'references',
            code: 'DANGLING_SCENE_REF',
            recordId: seq.id,
            message: `Sequência "${seq.title || seq.id}" referencia cena inexistente (${clip.sceneId}).`,
          });
        }
        if (clip?.videoId && !videoIds.has(clip.videoId)) {
          danglingReferences += 1;
          issues.push({
            severity: 'warning',
            category: 'references',
            code: 'DANGLING_VIDEO_REF',
            recordId: seq.id,
            message: `Sequência "${seq.title || seq.id}" referencia vídeo inexistente (${clip.videoId}).`,
          });
        }
        if (clip?.assetId && !seenAssetIds.has(clip.assetId) && !storedIds.has(clip.assetId)) {
          danglingReferences += 1;
          issues.push({
            severity: 'warning',
            category: 'references',
            code: 'DANGLING_ASSET_REF',
            recordId: seq.id,
            message: `Sequência "${seq.title || seq.id}" referencia ativo inexistente (${clip.assetId}).`,
          });
        }
      }
    }

    // 4. Vector index stats
    const totalIndexableRecords = Object.values(snapshot?.collections || {}).reduce(
      (sum, list) => sum + (Array.isArray(list) ? list.length : 0),
      0
    );
    const vectorStats = vectorIndex?.stats ? vectorIndex.stats(id) : null;
    const indexedRecords = Number(vectorStats?.records ?? vectorStats?.recordCount ?? vectorStats?.documents ?? 0);

    const errorCount = issues.filter(item => item.severity === 'error').length;
    const warningCount = issues.filter(item => item.severity === 'warning').length;

    return {
      ok: errorCount === 0,
      projectId: id,
      checkedAt: new Date().toISOString(),
      storage: {
        totalObjects: storedObjects.length,
        totalBytes: totalStoredBytes,
        missingBinaries,
        sizeMismatches,
        orphanedObjects: orphanedStoredIds.length,
      },
      media: {
        totalRecords: seenAssetIds.size,
        referencedObjects: referencedObjectIds.size,
        brokenStorageRefs: brokenMediaLinks,
      },
      references: {
        characters: characterIds.size,
        scenes: sceneIds.size,
        videos: videoIds.size,
        danglingReferences,
      },
      vectorIndex: {
        available: Boolean(vectorIndex),
        totalProjectRecords: totalIndexableRecords,
        indexedEntries: indexedRecords,
        model: vectorStats?.model || null,
        stats: vectorStats,
      },
      issueCount: issues.length,
      errorCount,
      warningCount,
      issues: issues.slice(0, 100),
    };
  };

  return { check };
}

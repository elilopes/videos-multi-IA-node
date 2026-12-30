import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const MAX_CONTENT_CHARS = 48000;
const DEFAULT_CHUNK_CHARS = 2200;
const DEFAULT_OVERLAP_CHARS = 240;
const MAX_CHUNKS_PER_RECORD = 32;
const hash = value => createHash('sha256').update(value).digest('hex');
const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));
const tokens = value => String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[\p{L}\p{N}_]{2,}/gu) || [];
const recordKeyFor = (projectId, collection, recordId) => JSON.stringify([projectId, collection, recordId]);
const phrase = (query, value) => {
  const needle = String(query || '').trim().toLocaleLowerCase();
  return needle.length > 3 && String(value || '').toLocaleLowerCase().includes(needle);
};
const cosine = (left, right) => {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length || !left.length) return 0;
  let dot = 0, leftNorm = 0, rightNorm = 0;
  for (let i = 0; i < left.length; i++) {
    dot += left[i] * right[i];
    leftNorm += left[i] * left[i];
    rightNorm += right[i] * right[i];
  }
  return leftNorm && rightNorm ? dot / Math.sqrt(leftNorm * rightNorm) : 0;
};
const scalarText = value => {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(scalarText).filter(Boolean).join(' ');
  if (value && typeof value === 'object') {
    return Object.entries(value).map(([key, item]) => {
      if (/^(blob|data|dataurl|image|imagebase64|referenceimage|referenceimages|lastframeimage|sourceurl|url|embedding|vector|apikey|token|secret|credential|filebase64|contentbase64|binary|bytes)$/i.test(key)) return '';
      return scalarText(item);
    }).filter(Boolean).join(' ');
  }
  return '';
};
const CONTENT_FIELDS = [
  'title','name','content','text','description','visualIdentity','referenceImageAnalysis','referenceImagePrompt','logline','theme','style','aspectRatio','targetDuration','synopsis','summary','promptText',
  'prompt','negativePrompt','filename','mimeType','personality','appearance','wardrobe','evolution','continuityNotes','behavior',
  'bodyDescription','sourceText','contextSummary','request','videoPrompt','objective','task','status','error','providerError',
  'genre','category','role','capabilities','sceneNames','productionNotes','dialogue','events','type','entityType','entityId',
  'structuredPrompt','cameraPrompt','cameraPreset','cameraStyle','lightingStyle','locationDescription','wardrobeNotes','lightingNotes','shotType','cameraAngle',
  'cameraMovement','environment','worldDescription','architecturalDescription','geographicDescription','lighting','weather','currentState','visualStyle','permanentObjects','approvedStateUpdates','atmosphere','timeOfDay','era',
  'tags','keywords','language','speaker','transcript','transcription',
  'notes','contentSummary','keyPoints','lastFrameNotes','fileText','documentText','documentContent','extractedText','extractedContent','plainText','textContent','markdown','ocrText','storyboardText','storyboard','scenes','shots','shotList','frames','segments','sceneDescription','generationPrompt','generationMetadata','editSummary','changeSummary','editOperations','operations','changes','transcriptText',
  'reason','source','sceneId','sequenceId','clips','videoTracks','audioTracks','visualEdits','subtitles','tracks',
  'provider','providerId','model','resolution','quality','localRuntime','strategy','durationSeconds',
  'systemPrompt','instructions','tone','backstory','members','agents','goal','workflow','agentId','finalAnswer','calls','steps','rounds',
  'models','winner','winnerModel','criteria','scores','memoryType','scope','priority','importance','characterId','facts','details',
  'changeType','version','narrativeEvents','temporaryVisualChanges','permanentIdentityChanges','proposedIdentity','evidence','evidenceMessageIds','revertsVersionId','revertedBy','sourceSuggestionId','after','result','outputs','metadata'
];
function shouldIndexRecord(collection, record) {
  if (!record || typeof record.id !== 'string' || !record.id) return false;
  if (collection === 'narrativeSuggestions') return false;
  if (record.deleted === true || record.archived === true) return false;
  if (collection === 'characterVersions' && (Boolean(record.revertedBy) || record.changeType === 'revert')) return false;
  return true;
}
function contentOf(record) {
  const parts = [];
  for (const field of CONTENT_FIELDS) {
    const value = scalarText(record?.[field]);
    if (value) parts.push(field + ': ' + value);
  }
  return parts.join('\n').slice(0, MAX_CONTENT_CHARS);
}
function chunkContent(content, chunkChars = DEFAULT_CHUNK_CHARS, overlapChars = DEFAULT_OVERLAP_CHARS) {
  const text = String(content || '').trim();
  if (!text) return [];
  const chunks = [];
  let start = 0;
  while (start < text.length && chunks.length < MAX_CHUNKS_PER_RECORD) {
    let end = Math.min(text.length, start + chunkChars);
    if (end < text.length) {
      const floor = start + Math.floor(chunkChars * 0.55);
      const newline = text.lastIndexOf('\n', end);
      const space = text.lastIndexOf(' ', end);
      const boundary = Math.max(newline, space);
      if (boundary > floor) end = boundary;
    }
    const chunk = text.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end >= text.length) break;
    const next = Math.max(start + 1, end - overlapChars);
    start = next;
  }
  return chunks;
}
function validateVector(vector, dimensions) {
  return Array.isArray(vector) && vector.length > 0 && vector.length <= 65536 &&
    (!dimensions || vector.length === dimensions) && vector.every(value => Number.isFinite(value));
}
function migrateStoredIndex(stored, embeddingModel) {
  if (stored.version === 3 && stored.documents && stored.records) {
    return { state: { version: 3, documents: stored.documents, records: stored.records, queryCache: stored.queryCache && typeof stored.queryCache === 'object' ? stored.queryCache : {} }, migrated: false };
  }
  if (![1, 2].includes(stored.version) || !stored.documents || typeof stored.documents !== 'object') throw new Error('schema');
  const state = { version: 3, documents: {}, records: {}, queryCache: stored.queryCache && typeof stored.queryCache === 'object' ? stored.queryCache : {} };
  for (const [oldKey, oldDoc] of Object.entries(stored.documents)) {
    if (!oldDoc || typeof oldDoc.projectId !== 'string' || !Array.isArray(oldDoc.vector)) continue;
    const recordId = String(oldDoc.recordId || oldDoc.record?.id || oldKey.split(':').slice(1).join(':'));
    const recordKey = recordKeyFor(oldDoc.projectId, String(oldDoc.collection || 'unknown'), recordId);
    const chunkKey = recordKey + '#chunk:0';
    state.records[recordKey] = oldDoc.record || { id: recordId, title: oldDoc.content || '' };
    state.documents[chunkKey] = {
      projectId: oldDoc.projectId, collection: oldDoc.collection || 'unknown', recordId, recordKey,
      chunkIndex: 0, chunkCount: 1, content: String(oldDoc.content || ''), hash: oldDoc.hash || hash(String(oldDoc.content || '')),
      vector: oldDoc.vector, model: oldDoc.model || embeddingModel, indexedAt: oldDoc.indexedAt || new Date().toISOString()
    };
  }
  return { state, migrated: true };
}

export async function createVectorIndexService({
  indexPath,
  embed,
  embeddingModel = 'text-embedding-3-small',
  maxQueryCache = 500,
  batchSize = 64,
  chunkChars = DEFAULT_CHUNK_CHARS,
  overlapChars = DEFAULT_OVERLAP_CHARS
}) {
  if (typeof indexPath !== 'string' || !indexPath) throw new Error('Caminho do índice vetorial obrigatório.');
  if (typeof embed !== 'function') throw new Error('Função de embeddings obrigatória.');
  const modelKey = String(embeddingModel || 'unknown');
  const batchLimit = Math.max(1, Math.min(128, Number(batchSize) || 64));
  const chunkSize = Math.max(500, Math.min(6000, Number(chunkChars) || DEFAULT_CHUNK_CHARS));
  const overlap = Math.max(0, Math.min(Math.floor(chunkSize / 2), Number(overlapChars) || DEFAULT_OVERLAP_CHARS));
  let state = { version: 3, documents: {}, records: {}, queryCache: {} };
  let recovery = { recovered: false, corrupt: false, migrated: false, reason: null };
  try {
    const stored = JSON.parse(await fs.readFile(indexPath, 'utf8'));
    const migrated = migrateStoredIndex(stored, modelKey);
    state = migrated.state;
    if (migrated.migrated) recovery = { recovered: true, corrupt: false, migrated: true, reason: 'Índice migrado para armazenamento vetorial segmentado.' };
  } catch (error) {
    if (error.code !== 'ENOENT') {
      recovery = { recovered: true, corrupt: true, migrated: false, reason: 'Índice inválido; arquivo original preservado para diagnóstico.' };
      try { await fs.rename(indexPath, indexPath + '.corrupt-' + Date.now()); } catch {}
    }
  }

  let writeQueue = Promise.resolve();
  let mutationVersion = 0, persistedVersion = 0;
  const markDirty = () => { mutationVersion++; };
  const persist = () => {
    const write = writeQueue.then(async () => {
      const targetVersion = mutationVersion;
      const snapshot = JSON.stringify(state);
      await fs.mkdir(path.dirname(indexPath), { recursive: true, mode: 0o700 });
      const temp = indexPath + '.' + process.pid + '.' + randomUUID() + '.tmp';
      try {
        await fs.writeFile(temp, snapshot, { mode: 0o600, flag: 'wx' });
        await fs.rename(temp, indexPath);
        await fs.chmod(indexPath, 0o600).catch(() => {});
        persistedVersion = Math.max(persistedVersion, targetVersion);
      } catch (error) {
        await fs.unlink(temp).catch(() => {});
        throw error;
      }
    });
    writeQueue = write.catch(() => {});
    return write;
  };
  const projectLocks = new Map();
  const withProjectLock = async (projectId, operation) => {
    const previous = projectLocks.get(projectId) || Promise.resolve();
    const current = previous.catch(() => {}).then(operation);
    projectLocks.set(projectId, current);
    try { return await current; }
    finally { if (projectLocks.get(projectId) === current) projectLocks.delete(projectId); }
  };
  const queryInFlight = new Map();

  const getQueryVector = async query => {
    const normalized = String(query || '').trim().toLocaleLowerCase();
    if (!normalized) return { vector: null, cached: false };
    const key = hash(modelKey + '\n' + normalized);
    const cached = state.queryCache[key];
    if (cached?.model === modelKey && validateVector(cached.vector)) {
      cached.usedAt = Date.now();
      return { vector: cached.vector, cached: true };
    }
    if (queryInFlight.has(key)) return queryInFlight.get(key);
    const pending = (async () => {
      const result = await embed([String(query)]);
      const vector = result?.[0];
      if (!validateVector(vector)) throw new Error('Embedding de consulta inválido.');
      state.queryCache[key] = { model: modelKey, vector, usedAt: Date.now() };
      markDirty();
      const keys = Object.keys(state.queryCache);
      const max = Math.max(1, Math.min(5000, Number(maxQueryCache) || 500));
      if (keys.length > max) {
        keys.sort((a, b) => (state.queryCache[a].usedAt || 0) - (state.queryCache[b].usedAt || 0));
        for (const old of keys.slice(0, keys.length - max)) delete state.queryCache[old];
      }
      await persist().catch(() => {});
      return { vector, cached: false };
    })();
    queryInFlight.set(key, pending);
    try { return await pending; }
    finally { if (queryInFlight.get(key) === pending) queryInFlight.delete(key); }
  };

  const embedPending = async pending => {
    let indexed = 0, failed = 0, dimension = null;
    for (const document of Object.values(state.documents)) {
      if (document.model === modelKey && Array.isArray(document.vector)) { dimension = document.vector.length; break; }
    }
    for (let offset = 0; offset < pending.length; offset += batchLimit) {
      const batch = pending.slice(offset, offset + batchLimit);
      try {
        const vectors = await embed(batch.map(item => item.content));
        if (!Array.isArray(vectors) || vectors.length !== batch.length) throw new Error('Lote de embeddings incompleto.');
        const expected = dimension || vectors[0]?.length || null;
        if (vectors.some(vector => !validateVector(vector, expected))) throw new Error('Dimensões ou valores de embeddings inválidos.');
        batch.forEach((item, index) => {
          state.documents[item.id] = {
            projectId: item.projectId, collection: item.collection, recordId: item.recordId, recordKey: item.recordKey,
            chunkIndex: item.chunkIndex, chunkCount: item.chunkCount, content: item.content,
            hash: item.hash, vector: vectors[index], model: modelKey, indexedAt: new Date().toISOString()
          };
          indexed++;
        });
        dimension = expected;
      } catch {
        failed += batch.length;
      }
    }
    return { indexed, failed };
  };

  const indexProjectUnlocked = async (projectId, snapshot) => {
    const entries = [];
    const activeRecords = new Set();
    let recordMetadataChanged = false;
    for (const [collection, records] of Object.entries(snapshot?.collections || {})) {
      if (collection === 'narrativeSuggestions') continue;
      for (const record of records || []) {
        if (!shouldIndexRecord(collection, record)) continue;
        const content = contentOf(record);
        if (!content.trim()) continue;
        const recordKey = recordKeyFor(projectId, collection, record.id);
        activeRecords.add(recordKey);
        if (JSON.stringify(state.records[recordKey]) !== JSON.stringify(record)) recordMetadataChanged = true;
        state.records[recordKey] = record;
        const chunks = chunkContent(content, chunkSize, overlap);
        chunks.forEach((chunk, chunkIndex) => {
          const id = recordKey + '#chunk:' + chunkIndex;
          entries.push({
            id, recordKey, projectId, collection, recordId: record.id,
            chunkIndex, chunkCount: chunks.length, content: chunk, hash: hash(chunk), record
          });
        });
      }
    }
    const present = new Set(entries.map(entry => entry.id));
    let removed = 0, dirty = recordMetadataChanged;
    for (const [id, document] of Object.entries(state.documents)) {
      if (document.projectId === projectId && !present.has(id)) {
        delete state.documents[id];
        removed++;
        dirty = true;
      }
    }
    const projectRecordPrefix = JSON.stringify([projectId]).slice(0, -1) + ',';
    for (const recordKey of Object.keys(state.records)) {
      if (recordKey.startsWith(projectRecordPrefix) && !activeRecords.has(recordKey)) { delete state.records[recordKey]; dirty = true; }
    }

    const pending = [];
    let unchanged = 0;
    for (const item of entries) {
      const old = state.documents[item.id];
      if (old?.hash === item.hash && old.projectId === projectId && old.model === modelKey && Array.isArray(old.vector)) {
        unchanged++;
      } else {
        if (old) { delete state.documents[item.id]; removed++; dirty = true; }
        pending.push(item);
      }
    }
    const { indexed, failed } = await embedPending(pending);
    if (dirty || indexed) markDirty();
    if (mutationVersion > persistedVersion) await persist();
    recovery = { ...recovery, corrupt: false, reason: recovery.migrated ? recovery.reason : null };
    const indexedRecords = new Set(pending.filter(item => state.documents[item.id]?.model === modelKey).map(item => item.recordKey)).size;
    return { mode: 'full', indexed, indexedRecords, unchanged, failed, pending: failed, removed, recovered: recovery.recovered, chunks: entries.length };
  };

  const indexProject = async (projectId, snapshot) => withProjectLock(projectId, () => indexProjectUnlocked(projectId, snapshot));

  const applyChanges = async (projectId, snapshot, changes = []) => withProjectLock(projectId, async () => {
    const modelMismatch = Object.values(state.documents).some(doc => doc.projectId === projectId && doc.model !== modelKey);
    if (!Array.isArray(changes) || !changes.length || modelMismatch) {
      return indexProjectUnlocked(projectId, snapshot);
    }
    const touched = new Map();
    for (const change of changes) {
      if (!change || typeof change.collection !== 'string' || typeof change.id !== 'string' || !change.id) continue;
      touched.set(recordKeyFor(projectId, change.collection, change.id), {
        collection: change.collection,
        id: change.id,
        deleted: Boolean(change.deleted),
      });
    }
    if (!touched.size) {
      return { mode: 'incremental', indexed: 0, indexedRecords: 0, unchanged: 0, failed: 0, pending: 0, removed: 0, recovered: recovery.recovered, chunks: 0 };
    }

    const pending = [];
    let removed = 0, unchanged = 0, dirty = false, touchedChunks = 0;
    for (const [recordKey, item] of touched) {
      const records = Array.isArray(snapshot?.collections?.[item.collection]) ? snapshot.collections[item.collection] : [];
      const record = item.deleted ? null : records.find(entry => entry && entry.id === item.id);
      const content = !item.deleted && shouldIndexRecord(item.collection, record) ? contentOf(record) : '';
      if (item.deleted || !record || !content.trim()) {
        for (const [docId, doc] of Object.entries(state.documents)) {
          if (doc.projectId === projectId && doc.recordKey === recordKey) {
            delete state.documents[docId];
            removed++;
            dirty = true;
          }
        }
        if (Object.prototype.hasOwnProperty.call(state.records, recordKey)) {
          delete state.records[recordKey];
          dirty = true;
        }
        continue;
      }

      if (JSON.stringify(state.records[recordKey]) !== JSON.stringify(record)) dirty = true;
      state.records[recordKey] = record;
      const chunks = chunkContent(content, chunkSize, overlap);
      touchedChunks += chunks.length;
      const nextChunkIds = new Set();
      chunks.forEach((chunk, chunkIndex) => {
        const id = recordKey + '#chunk:' + chunkIndex;
        nextChunkIds.add(id);
        const chunkHash = hash(chunk);
        const old = state.documents[id];
        if (old?.hash === chunkHash && old.projectId === projectId && old.model === modelKey && Array.isArray(old.vector)) {
          unchanged++;
        } else {
          if (old) { delete state.documents[id]; removed++; dirty = true; }
          pending.push({
            id, recordKey, projectId, collection: item.collection, recordId: record.id,
            chunkIndex, chunkCount: chunks.length, content: chunk, hash: chunkHash, record
          });
        }
      });
      for (const [docId, doc] of Object.entries(state.documents)) {
        if (doc.projectId === projectId && doc.recordKey === recordKey && !nextChunkIds.has(docId)) {
          delete state.documents[docId];
          removed++;
          dirty = true;
        }
      }
    }

    const { indexed, failed } = await embedPending(pending);
    if (dirty || indexed) markDirty();
    if (mutationVersion > persistedVersion) await persist();
    recovery = { ...recovery, corrupt: false, reason: recovery.migrated ? recovery.reason : null };
    const indexedRecords = new Set(pending.filter(item => state.documents[item.id]?.model === modelKey).map(item => item.recordKey)).size;
    return { mode: 'incremental', indexed, indexedRecords, unchanged, failed, pending: failed, removed, recovered: recovery.recovered, chunks: touchedChunks };
  });

  const removeRecordsUnlocked = (projectId, collection, ids) => {
    let removed = 0, recordsRemoved = 0;
    for (const recordId of ids || []) {
      const recordKey = recordKeyFor(projectId, collection, recordId);
      for (const [key, document] of Object.entries(state.documents)) {
        if (document.projectId === projectId && document.recordKey === recordKey) { delete state.documents[key]; removed++; }
      }
      if (Object.prototype.hasOwnProperty.call(state.records, recordKey)) { delete state.records[recordKey]; recordsRemoved++; }
    }
    return { removed, recordsRemoved };
  };

  const removeRecords = async (projectId, collection, ids) => withProjectLock(projectId, async () => {
    const result = removeRecordsUnlocked(projectId, collection, ids);
    if (result.removed || result.recordsRemoved) markDirty();
    if (mutationVersion > persistedVersion) await persist();
    return result;
  });

  const removeProjectUnlocked = projectId => {
    let removed = 0, recordsRemoved = 0;
    for (const [key, document] of Object.entries(state.documents)) {
      if (document.projectId === projectId) { delete state.documents[key]; removed++; }
    }
    for (const key of Object.keys(state.records)) {
      if (key.startsWith(JSON.stringify([projectId]).slice(0, -1) + ',')) { delete state.records[key]; recordsRemoved++; }
    }
    return { removed, recordsRemoved };
  };

  const removeProject = async projectId => withProjectLock(projectId, async () => {
    const result = removeProjectUnlocked(projectId);
    if (result.removed || result.recordsRemoved) { markDirty(); await persist(); }
    return result;
  });

  const cleanupProject = async (projectId, snapshot) => withProjectLock(projectId, async () => {
    const validRecordKeys = new Set();
    for (const [collection, records] of Object.entries(snapshot?.collections || {})) {
      for (const record of records || []) {
        if (!shouldIndexRecord(collection, record)) continue;
        if (!contentOf(record).trim()) continue;
        validRecordKeys.add(recordKeyFor(projectId, collection, record.id));
      }
    }
    let removed = 0, recordsRemoved = 0;
    for (const [docId, doc] of Object.entries(state.documents)) {
      if (doc.projectId === projectId && (!validRecordKeys.has(doc.recordKey) || doc.model !== modelKey)) {
        delete state.documents[docId];
        removed++;
      }
    }
    const projectRecordPrefix = JSON.stringify([projectId]).slice(0, -1) + ',';
    for (const recordKey of Object.keys(state.records)) {
      if (recordKey.startsWith(projectRecordPrefix) && !validRecordKeys.has(recordKey)) {
        delete state.records[recordKey];
        recordsRemoved++;
      }
    }
    if (removed || recordsRemoved) { markDirty(); await persist(); }
    return { removed, recordsRemoved };
  });

  const rebuildProject = async (projectId, snapshot, { clearQueryCache = false } = {}) => withProjectLock(projectId, async () => {
    const cleared = removeProjectUnlocked(projectId);
    let clearedQueryCache = 0;
    if (clearQueryCache) {
      clearedQueryCache = Object.keys(state.queryCache).length;
      state.queryCache = {};
    }
    if (cleared.removed || cleared.recordsRemoved || clearedQueryCache) markDirty();
    const result = await indexProjectUnlocked(projectId, snapshot);
    if (mutationVersion > persistedVersion) await persist();
    return {
      ...result,
      mode: 'rebuild',
      rebuilt: true,
      clearedChunks: cleared.removed,
      clearedRecords: cleared.recordsRemoved,
      clearedQueryCache,
    };
  });

  const search = async (projectId, query, lexical = [], limit = 14) => {
    let queryVector = null, cacheHit = false, dimensionMismatch = false;
    try {
      const cached = await getQueryVector(query);
      queryVector = cached.vector;
      cacheHit = cached.cached;
    } catch {}
    const projectDocuments = Object.values(state.documents).filter(document => document.projectId === projectId && document.model === modelKey);
    const expectedDimension = projectDocuments.find(document => Array.isArray(document.vector))?.vector.length || null;
    if (queryVector && expectedDimension && queryVector.length !== expectedDimension) {
      queryVector = null;
      dimensionMismatch = true;
    }
    const vectorAvailable = Boolean(queryVector && projectDocuments.length);
    const vectorGroups = new Map();
    if (vectorAvailable) {
      for (const document of projectDocuments) {
        const semantic = cosine(queryVector, document.vector);
        if (semantic <= 0.08) continue;
        const current = vectorGroups.get(document.recordKey);
        if (!current) vectorGroups.set(document.recordKey, { document, semantic, matchedChunks: 1 });
        else {
          current.matchedChunks++;
          if (semantic > current.semantic) { current.document = document; current.semantic = semantic; }
        }
      }
    }
    const vectorHits = [...vectorGroups.values()].sort((a, b) => b.semantic - a.semantic)
      .slice(0, Math.max(40, Math.min(200, Number(limit) * 5 || 70)));
    const candidates = new Map();
    const add = (recordKey, hit, rank, source, semantic = 0) => {
      const item = candidates.get(recordKey) || {
        collection: hit.collection, record: hit.record, rrf: 0, sources: [],
        semantic: 0, lexical: 0, matchedContent: '', matchedChunks: 0
      };
      if (!item.sources.includes(source)) {
        item.rrf += 1 / (60 + rank);
        item.sources.push(source);
      }
      item.semantic = Math.max(item.semantic, semantic);
      if (source === 'lexical') item.lexical = hit.relevance || 0;
      if (source === 'vector') {
        item.matchedChunks++;
        if (semantic >= item.semantic) item.matchedContent = hit.matchedContent || '';
      }
      candidates.set(recordKey, item);
    };
    (lexical || []).forEach((hit, index) => {
      const recordKey = recordKeyFor(projectId, hit.collection, hit.record.id);
      add(recordKey, hit, index + 1, 'lexical');
    });
    vectorHits.forEach((hit, index) => {
      const document = hit.document;
      const recordKey = document.recordKey;
      const record = state.records[recordKey] || { id: document.recordId, title: document.content };
      add(recordKey, { collection: document.collection, record, matchedContent: document.content }, index + 1, 'vector', hit.semantic);
      const candidate = candidates.get(recordKey);
      if (candidate) candidate.matchedChunks = hit.matchedChunks;
    });
    const queryTerms = new Set(tokens(query));
    const ranked = [...candidates.values()].map(item => {
      const body = contentOf(item.record), documentTerms = tokens(body);
      const overlap = queryTerms.size ? [...queryTerms].filter(token => documentTerms.includes(token)).length / queryTerms.size : 0;
      const exact = phrase(query, [item.record.title, item.record.name, item.record.content, item.record.synopsis].filter(Boolean).join(' ')) ? 1 : 0;
      const semantic = clamp(item.semantic), lexicalScore = clamp(item.lexical / (item.lexical + 4)), fusion = clamp(item.rrf * 61);
      const collectionBoost = ({ memories: 0.035, characters: 0.03, scenes: 0.025, conversations: 0.01, messages: 0.005, scripts: 0.02 })[item.collection] || 0;
      const relevance = clamp(0.55 * semantic + 0.22 * lexicalScore + 0.13 * overlap + 0.07 * fusion + 0.03 * exact + collectionBoost);
      return { ...item, relevance, rerank: { semantic, lexical: lexicalScore, termOverlap: overlap, exactPhrase: Boolean(exact) } };
    }).sort((a, b) => b.relevance - a.relevance).slice(0, Math.max(1, Math.min(30, Number(limit) || 14)));
    return {
      results: ranked, total: candidates.size,
      strategy: vectorAvailable ? 'hybrid-semantic-rerank' : 'lexical-rerank-fallback',
      vectorAvailable, queryEmbeddingCached: cacheHit, embeddingModel: modelKey, dimensionMismatch
    };
  };

  return {
    indexProject, applyChanges, cleanupProject, rebuildProject, removeRecords, removeProject, search,
    stats: projectId => {
      const documents = Object.values(state.documents).filter(document => !projectId || document.projectId === projectId);
      const records = new Set(documents.map(document => document.recordKey));
      const collections = {};
      for (const doc of documents) {
        collections[doc.collection] ||= new Set();
        collections[doc.collection].add(doc.recordId);
      }
      return {
        documents: records.size, chunks: documents.length,
        collections: Object.fromEntries(Object.entries(collections).map(([name, ids]) => [name, ids.size])),
        models: [...new Set(documents.map(document => document.model))],
        dimensions: [...new Set(documents.map(document => document.vector?.length).filter(Boolean))],
        queryCacheEntries: Object.keys(state.queryCache).length, recovery
      };
    }
  };
}

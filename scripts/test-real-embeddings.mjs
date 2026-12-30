import assert from 'node:assert/strict';

const base = String(process.env.MULTIAI_TEST_BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const projectId = String(process.env.MULTIAI_TEST_PROJECT_ID || '');
const engine = String(process.env.MULTIAI_TEST_EMBEDDING_ENGINE || '').toLowerCase();
const model = String(process.env.MULTIAI_TEST_EMBEDDING_MODEL || '');
const configuredModel = engine === 'transformers' ? String(process.env.MULTIAI_TRANSFORMERS_EMBEDDING_MODEL || '') : String(process.env.MULTIAI_GGUF_EMBEDDING_MODEL || '');
if (configuredModel && configuredModel !== model) {
  console.error('O modelo de teste precisa ser o mesmo checkpoint ativo na configuração do servidor para validar a reindexação ponta a ponta.');
  process.exit(2);
}
if (!['gguf', 'transformers'].includes(engine) || !model || !/^[a-zA-Z0-9_-]{1,128}$/.test(projectId)) {
  console.error('Defina MULTIAI_TEST_PROJECT_ID, MULTIAI_TEST_EMBEDDING_ENGINE=gguf|transformers e MULTIAI_TEST_EMBEDDING_MODEL para executar validação real.');
  process.exit(2);
}
const query = process.env.MULTIAI_EMBEDDING_TEST_QUERY || 'a bicycle parked beside a quiet river';
const positive = process.env.MULTIAI_EMBEDDING_TEST_POSITIVE || 'a bike is standing next to a calm riverside';
const negative = process.env.MULTIAI_EMBEDDING_TEST_NEGATIVE || 'a software engineer is debugging a relational database';
const response = await fetch(base + '/api/local-ai/embeddings', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ engine: engine === 'transformers' ? 'transformers' : 'gguf', model, input: [query, positive, negative] }),
  signal: AbortSignal.timeout(10 * 60 * 1000)
});
const payload = await response.json().catch(() => ({}));
assert.equal(response.ok, true, 'Embedding endpoint falhou: ' + (payload.error || response.status));
const vectors = engine === 'transformers'
  ? (payload.data || []).map(item => item.embedding)
  : (payload.data || []);
assert.equal(vectors.length, 3, 'O checkpoint não retornou os três vetores esperados.');
const dimensions = vectors[0]?.length;
assert.ok(Number.isInteger(dimensions) && dimensions > 0, 'Dimensão do embedding inválida.');
assert.ok(vectors.every(vector => Array.isArray(vector) && vector.length === dimensions && vector.every(Number.isFinite)), 'Vetores inconsistentes ou não finitos.');
const cosine = (a, b) => { let dot=0, aa=0, bb=0; for(let i=0;i<a.length;i++){dot+=a[i]*b[i];aa+=a[i]*a[i];bb+=b[i]*b[i];} return aa&&bb?dot/Math.sqrt(aa*bb):0; };
const positiveScore = cosine(vectors[0], vectors[1]), negativeScore = cosine(vectors[0], vectors[2]);
assert.ok(positiveScore > negativeScore, 'O checkpoint não aproximou a paráfrase semântica mais que o texto não relacionado (' + positiveScore + ' <= ' + negativeScore + ').');

const reindexResponse = await fetch(base + '/api/project-data/vector-index/reindex', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId }),
  signal: AbortSignal.timeout(10 * 60 * 1000)
});
const reindex = await reindexResponse.json().catch(() => ({}));
assert.equal(reindexResponse.ok, true, 'Reindexação real falhou: ' + (reindex.error || reindexResponse.status));
assert.ok((reindex.stats?.chunks || 0) > 0, 'O projeto de validação não possui registros indexáveis.');

const searchResponse = await fetch(base + '/api/project-data/search?projectId=' + encodeURIComponent(projectId) + '&q=' + encodeURIComponent(query) + '&limit=8', { signal: AbortSignal.timeout(10 * 60 * 1000) });
const search = await searchResponse.json().catch(() => ({}));
assert.equal(searchResponse.ok, true, 'Busca semântica real falhou: ' + (search.error || searchResponse.status));
assert.equal(search.vectorAvailable, true, 'A busca não utilizou vetores do checkpoint ativo.');
assert.equal(search.strategy, 'hybrid-semantic-rerank', 'A homologação real não aceita fallback lexical como inferência semântica.');
assert.ok(search.total > 0, 'A consulta semântica real não retornou candidatos.');
console.log(JSON.stringify({ engine, model, dimensions, positiveSimilarity: positiveScore, negativeSimilarity: negativeScore, indexedChunks: reindex.stats.chunks, searchStrategy: search.strategy, vectorAvailable: search.vectorAvailable, resultCount: search.results?.length || 0 }, null, 2));

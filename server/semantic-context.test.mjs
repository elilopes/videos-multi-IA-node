import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSemanticProjectContext } from './semantic-context.mjs';

test('semantic context uses hybrid retrieval and stays inside its token budget', async () => {
  const projectData = { retrieve: () => ({ results: [{ collection: 'messages', record: { id: 'm1', content: 'A astronauta encontra uma estação orbital abandonada.' }, relevance: 3 }] }) };
  const vectorIndex = { search: async (_projectId, query, lexical, limit) => ({ results: [{ collection: 'messages', record: lexical[0].record, matchedContent: 'A astronauta encontra uma estação orbital abandonada.', relevance: 0.9 }], strategy: 'hybrid-semantic-rerank', vectorAvailable: true, queryEmbeddingCached: true, embeddingModel: 'fixture-v1' }) };
  const result = await buildSemanticProjectContext({ projectData, vectorIndex, projectId: 'p1', query: 'estação espacial', maxTokens: 128, limit: 5 });
  assert.match(result.text, /CONTEXTO RECUPERADO DO PROJETO/);
  assert.match(result.text, /estação orbital/);
  assert.equal(result.strategy, 'hybrid-semantic-rerank');
  assert.equal(result.vectorAvailable, true);
  assert.ok(result.tokenCount <= result.tokenBudget);
});

test('semantic context skips empty queries and does not fabricate context', async () => {
  const result = await buildSemanticProjectContext({ projectData: {}, vectorIndex: {}, projectId: 'p1', query: '   ' });
  assert.equal(result.text, '');
  assert.equal(result.results.length, 0);
  assert.equal(result.strategy, 'empty-query');
});

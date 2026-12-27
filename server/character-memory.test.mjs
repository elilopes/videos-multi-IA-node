import test from 'node:test';
import assert from 'node:assert/strict';
import { createCharacterMemoryService } from './character-memory.mjs';

test('character memory uses hybrid semantic evidence from project conversations and documents', async () => {
  let searchInput = null, providerInput = null;
  const projectData = {
    snapshot: () => ({ collections: { characters: [{ id: 'character-1', name: 'Maya', appearance: 'Astronaut', personality: 'Curious' }] } }),
    retrieve: () => ({ results: [] })
  };
  const vectorIndex = {
    search: async (projectId, query, lexical, limit) => {
      searchInput = { projectId, query, lexical, limit };
      return {
        strategy: 'hybrid-semantic-rerank',
        results: [{ collection: 'messages', record: { id: 'message-1', title: 'Mission log', content: 'Maya discovered a signal.' }, matchedContent: 'The signal changed Maya\'s mission objective.', matchedChunks: 2 }]
      };
    }
  };
  const callProvider = async (_provider, _path, _method, body) => {
    providerInput = body;
    return { ok: true, body: { choices: [{ message: { content: JSON.stringify({ summary: 'Evidence found', events: [], permanentChanges: [], temporaryChanges: [], unresolvedQuestions: [], confidence: 0.9, evidenceIds: ['message-1'] }) } }] } };
  };
  const suggest = createCharacterMemoryService({ callProvider, projectData, vectorIndex });
  const result = await suggest({ projectId: 'project-1', characterId: 'character-1' });
  assert.deepEqual(searchInput, { projectId: 'project-1', query: 'Maya', lexical: [], limit: 18 });
  const payload = JSON.parse(providerInput.messages[1].content);
  assert.equal(payload.evidence[0].recordId, 'message-1');
  assert.match(payload.evidence[0].content, /signal changed Maya/);
  assert.equal(result.characterId, 'character-1');
});

test('character memory retains lexical retrieval when vector search is not injected', async () => {
  let providerInput = null;
  const projectData = {
    snapshot: () => ({ collections: { characters: [{ id: 'character-2', name: 'Noah' }] } }),
    retrieve: () => ({ results: [{ collection: 'scripts', record: { id: 'script-1', title: 'Noah story', content: 'Noah returned home.' } }] })
  };
  const callProvider = async (_provider, _path, _method, body) => {
    providerInput = body;
    return { ok: true, body: { choices: [{ message: { content: JSON.stringify({ summary: 'ok', events: [], permanentChanges: [], temporaryChanges: [], unresolvedQuestions: [], confidence: 0.5, evidenceIds: ['script-1'] }) } }] } };
  };
  const suggest = createCharacterMemoryService({ callProvider, projectData });
  await suggest({ projectId: 'project-1', characterId: 'character-2' });
  const payload = JSON.parse(providerInput.messages[1].content);
  assert.equal(payload.evidence[0].recordId, 'script-1');
});

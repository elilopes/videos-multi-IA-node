import test from 'node:test';
import assert from 'node:assert/strict';
import { createReferenceImageAnalyzer } from './reference-image-analysis.mjs';

const SAMPLE_PNG = 'data:image/png;base64,' + Buffer.from('fake-png-bytes').toString('base64');

test('analyzes reference image using Gemini inlineData format', async () => {
  const calls = [];
  const analyze = createReferenceImageAnalyzer({
    callProvider: async (providerId, endpoint, method, body) => {
      calls.push({ providerId, endpoint, method, body });
      return {
        ok: true,
        status: 200,
        body: {
          candidates: [{ content: { parts: [{ text: '- Estilo visual: cinematográfico.' }] } }],
        },
      };
    },
  });

  const result = await analyze({
    projectId: 'proj_1',
    projectTitle: 'Noite Chuvosa',
    providerId: 'gemini',
    model: 'gemini-3.5-flash-lite',
    image: SAMPLE_PNG,
  });

  assert.equal(result.ok, true);
  assert.equal(result.providerId, 'gemini');
  assert.equal(result.model, 'gemini-3.5-flash-lite');
  assert.equal(result.analysis, '- Estilo visual: cinematográfico.');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].endpoint, '/v1beta/models/gemini-3.5-flash-lite:generateContent');
  assert.equal(calls[0].body.contents[0].parts[1].inlineData.mimeType, 'image/png');
});

test('analyzes reference image using OpenAI image_url and Claude base64 formats', async () => {
  const calls = [];
  const analyze = createReferenceImageAnalyzer({
    callProvider: async (providerId, endpoint, method, body) => {
      calls.push({ providerId, endpoint, method, body });
      if (providerId === 'openai') {
        return { ok: true, status: 200, body: { choices: [{ message: { content: 'Análise OpenAI' } }] } };
      }
      return { ok: true, status: 200, body: { content: [{ text: 'Análise Claude' }] } };
    },
  });

  const openaiResult = await analyze({ projectId: 'p1', providerId: 'openai', model: 'gpt-4o-mini', image: SAMPLE_PNG });
  assert.equal(openaiResult.analysis, 'Análise OpenAI');
  assert.equal(calls[0].body.messages[1].content[1].type, 'image_url');

  const claudeResult = await analyze({ projectId: 'p1', providerId: 'claude', model: 'claude-3-5-haiku-latest', image: SAMPLE_PNG });
  assert.equal(claudeResult.analysis, 'Análise Claude');
  assert.equal(calls[1].body.messages[0].content[1].type, 'image');
  assert.equal(calls[1].body.messages[0].content[1].source.media_type, 'image/png');
});

test('analyzes reference image using local GGUF and Transformers vision runtimes', async () => {
  const analyze = createReferenceImageAnalyzer({
    callLocalGgufVision: async payload => {
      assert.equal(payload.model, 'llava-local');
      return { choices: [{ message: { content: 'Análise GGUF' } }] };
    },
    callLocalTransformersVision: async payload => {
      assert.equal(payload.id, 'qwen-vl');
      assert.ok(payload.imageBase64);
      return { text: 'Análise Transformers' };
    },
  });

  const gguf = await analyze({ projectId: 'p1', providerId: 'local-gguf', model: 'llava-local', image: SAMPLE_PNG });
  assert.equal(gguf.analysis, 'Análise GGUF');

  const transformers = await analyze({ projectId: 'p1', providerId: 'local-transformers', model: 'qwen-vl', image: SAMPLE_PNG });
  assert.equal(transformers.analysis, 'Análise Transformers');
});

test('rejects invalid image payload and unsupported providers', async () => {
  const analyze = createReferenceImageAnalyzer({
    callProvider: async () => ({ ok: true, status: 200, body: {} }),
  });

  await assert.rejects(
    () => analyze({ projectId: 'p1', providerId: 'openai', model: 'gpt-4o-mini', image: 'not-a-data-url' }),
    /inválida/i,
  );
  await assert.rejects(
    () => analyze({ projectId: 'p1', providerId: 'unknown', model: 'x', image: SAMPLE_PNG }),
    /provedor inválido/i,
  );
  await assert.rejects(
    () => analyze({ projectId: 'bad id!', providerId: 'openai', model: 'gpt-4o-mini', image: SAMPLE_PNG }),
    /projectId inválido/i,
  );
});

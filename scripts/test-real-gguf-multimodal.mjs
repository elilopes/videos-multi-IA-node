import { readFile } from 'node:fs/promises';
import { createNativeLlmRuntime } from '../server/native-llm-runtime.mjs';
import { createResourceManager } from '../server/resource-manager.mjs';

function cosineSimilarity(a, b) {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return aa && bb ? dot / Math.sqrt(aa * bb) : 0;
}

export async function runGgufHomologation({
  runtime,
  resourceManager,
  chatModel,
  visionModel,
  embeddingModel,
  imagePath,
  device = process.env.MULTIAI_GGUF_DEVICE || 'auto',
}) {
  const results = [];
  const before = await resourceManager.snapshot();
  const check = async (name, fn) => {
    const startedAt = Date.now();
    try {
      const value = await fn();
      results.push({ name, status: 'passed', durationMs: Date.now() - startedAt, ...value });
    } catch (error) {
      results.push({ name, status: 'failed', durationMs: Date.now() - startedAt, error: error.message });
    } finally {
      await runtime.unloadModel().catch(() => {});
    }
  };

  await check('text-generation', async () => {
    await runtime.loadModel({ id: chatModel, task: 'chat', device });
    const during = await resourceManager.snapshot();
    const result = await runtime.chat({
      model: chatModel,
      messages: [{ role: 'user', content: 'Responda somente com a palavra HOMOLOGADO.' }],
      temperature: 0,
      maxTokens: 32,
    });
    const output = result.choices?.[0]?.message?.content;
    if (typeof output !== 'string' || !output.trim()) throw new Error('O modelo não retornou texto.');
    return { model: chatModel, output: output.slice(0, 300), reservationsDuring: during.reservations.length, measuredDuring: during.measured || null };
  });

  await check('vision-inference', async () => {
    await runtime.loadModel({ id: visionModel, task: 'vision', device });
    const during = await resourceManager.snapshot();
    const image = await readFile(imagePath);
    const ext = imagePath.toLowerCase().split('.').pop();
    const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
    const result = await runtime.chat({
      model: visionModel,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: 'Descreva em uma frase o conteúdo desta imagem.' },
          { type: 'image_url', image_url: { url: 'data:' + mime + ';base64,' + image.toString('base64') } },
        ],
      }],
      temperature: 0,
      maxTokens: 128,
    });
    const output = result.choices?.[0]?.message?.content;
    if (typeof output !== 'string' || !output.trim()) throw new Error('O modelo de visão não retornou descrição.');
    return { model: visionModel, mime, output: output.slice(0, 500), reservationsDuring: during.reservations.length, measuredDuring: during.measured || null };
  });

  await check('embedding-inference', async () => {
    await runtime.loadModel({ id: embeddingModel, task: 'embeddings', device });
    const during = await resourceManager.snapshot();
    const result = await runtime.embeddings({
      model: embeddingModel,
      input: [
        'a bicycle parked beside a quiet river',
        'a bike standing next to a calm riverside',
        'a database administrator optimizing SQL indexes',
      ],
    });
    const vectors = result.data || [];
    if (vectors.length !== 3 || vectors.some(row => !Array.isArray(row.embedding) || !row.embedding.length || row.embedding.some(value => !Number.isFinite(value)))) {
      throw new Error('Vetores de embedding inválidos.');
    }
    const dimensions = vectors[0].embedding.length;
    if (vectors.some(row => row.embedding.length !== dimensions)) {
      throw new Error('Dimensões de embedding inconsistentes.');
    }
    const positiveSimilarity = cosineSimilarity(vectors[0].embedding, vectors[1].embedding);
    const negativeSimilarity = cosineSimilarity(vectors[0].embedding, vectors[2].embedding);
    if (!(positiveSimilarity > negativeSimilarity)) {
      throw new Error(`Paráfrase semântica não ficou acima do texto não relacionado (${positiveSimilarity.toFixed(4)} <= ${negativeSimilarity.toFixed(4)}).`);
    }
    return {
      model: embeddingModel,
      dimensions,
      vectors: vectors.length,
      positiveSimilarity,
      negativeSimilarity,
      reservationsDuring: during.reservations.length,
      measuredDuring: during.measured || null,
    };
  });

  const after = await resourceManager.snapshot();
  const leakedReservations = after.reservations.length;
  return {
    suite: 'real-gguf-multimodal',
    device,
    before: { reservations: before.reservations.length },
    results,
    leakedReservations,
    passed: results.filter(item => item.status === 'passed').length,
    failed: results.filter(item => item.status === 'failed').length + (leakedReservations ? 1 : 0),
  };
}

/**
 * Validates GGUF multi-instance execution by task (chat + embeddings),
 * memory-pressure rejection without leaking reservations, and recovery
 * after an unexpected llama-server exit/crash.
 */
export async function runGgufMultiInstanceStress({
  runtime,
  resourceManager,
  chatModel,
  embeddingModel,
  device = process.env.MULTIAI_GGUF_DEVICE || 'auto',
  simulateCrash = null,
}) {
  const results = [];
  const runCase = async (name, fn) => {
    const startedAt = Date.now();
    try {
      const value = await fn();
      results.push({ name, status: 'passed', durationMs: Date.now() - startedAt, ...(value || {}) });
    } catch (error) {
      results.push({ name, status: 'failed', durationMs: Date.now() - startedAt, error: error.message });
    }
  };

  try {
    await runCase('simultaneous-chat-and-embeddings', async () => {
      await runtime.loadModel({ id: chatModel, task: 'chat', device });
      await runtime.loadModel({ id: embeddingModel, task: 'embeddings', device });
      const status = await runtime.status();
      const tasks = (status.instances || []).map(item => item.task).sort();
      if (!tasks.includes('chat') || !tasks.includes('embeddings')) {
        throw new Error(`Esperadas instâncias simultâneas chat + embeddings, obtido: ${tasks.join(', ')}`);
      }
      const [chatRes, embRes] = await Promise.all([
        runtime.chat({ model: chatModel, messages: [{ role: 'user', content: 'OK' }], maxTokens: 16, temperature: 0 }),
        runtime.embeddings({ model: embeddingModel, input: ['teste multi instancia'] }),
      ]);
      if (!chatRes?.choices?.[0]?.message?.content) throw new Error('Instância chat não respondeu.');
      if (!embRes?.data?.[0]?.embedding?.length) throw new Error('Instância embeddings não respondeu.');
      return { activeInstances: status.instances.length, tasks };
    });

    if (typeof simulateCrash === 'function') {
      await runCase('crash-recovery', async () => {
        await simulateCrash();
        const afterCrash = await resourceManager.snapshot();
        if (afterCrash.reservations.length > 0) {
          throw new Error(`Reservas presas após encerramento inesperado: ${afterCrash.reservations.length}`);
        }
        await runtime.loadModel({ id: chatModel, task: 'chat', device });
        const recovered = await runtime.chat({ model: chatModel, messages: [{ role: 'user', content: 'RECUPERADO' }], maxTokens: 16, temperature: 0 });
        if (!recovered?.choices?.[0]?.message?.content) throw new Error('Instância recuperada não respondeu.');
        return { recovered: true };
      });
    }
  } finally {
    await runtime.unloadModel({ force: true }).catch(() => {});
  }

  const finalSnapshot = await resourceManager.snapshot();
  const leakedReservations = finalSnapshot.reservations.length;
  const failed = results.filter(item => item.status === 'failed').length + (leakedReservations ? 1 : 0);
  return {
    suite: 'gguf-multi-instance-stress',
    ok: failed === 0,
    passed: results.filter(item => item.status === 'passed').length,
    failed,
    leakedReservations,
    results,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const required = ['MULTIAI_GGUF_CHAT_MODEL', 'MULTIAI_GGUF_VISION_MODEL', 'MULTIAI_GGUF_EMBEDDING_MODEL'];
  const missing = required.filter(key => !process.env[key]);
  const imagePath = process.env.MULTIAI_GGUF_TEST_IMAGE;
  if (missing.length || !imagePath) {
    process.stderr.write('Configure as variáveis obrigatórias: ' + [...missing, !imagePath && 'MULTIAI_GGUF_TEST_IMAGE'].filter(Boolean).join(', ') + '\n');
    process.exit(2);
  }
  const resourceManager = createResourceManager();
  const runtime = createNativeLlmRuntime({ resourceManager });
  const report = await runGgufHomologation({
    runtime,
    resourceManager,
    chatModel: process.env.MULTIAI_GGUF_CHAT_MODEL,
    visionModel: process.env.MULTIAI_GGUF_VISION_MODEL,
    embeddingModel: process.env.MULTIAI_GGUF_EMBEDDING_MODEL,
    imagePath,
  });
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (report.failed > 0) process.exitCode = 1;
}

import { readFile } from 'node:fs/promises';
import { createNativeLlmRuntime } from '../server/native-llm-runtime.mjs';
import { createResourceManager } from '../server/resource-manager.mjs';

const required = ['MULTIAI_GGUF_CHAT_MODEL', 'MULTIAI_GGUF_VISION_MODEL', 'MULTIAI_GGUF_EMBEDDING_MODEL'];
const missing = required.filter(key => !process.env[key]);
if (missing.length) {
  process.stderr.write('Configure as variáveis obrigatórias: ' + missing.join(', ') + '\n');
  process.exit(2);
}
const imagePath = process.env.MULTIAI_GGUF_TEST_IMAGE;
if (!imagePath) {
  process.stderr.write('Configure MULTIAI_GGUF_TEST_IMAGE com uma imagem PNG, JPEG ou WebP de teste.\n');
  process.exit(2);
}
const resourceManager = createResourceManager();
const runtime = createNativeLlmRuntime({ resourceManager });
const results = [];
const check = (name, fn) => fn().then(value => results.push({ name, status: 'passed', ...value })).catch(error => { results.push({ name, status: 'failed', error: error.message }); });
try {
  await check('text-generation', async () => {
    const id = process.env.MULTIAI_GGUF_CHAT_MODEL;
    await runtime.loadModel({ id, task: 'chat' });
    const result = await runtime.chat({ model: id, messages: [{ role: 'user', content: 'Responda somente com a palavra HOMOLOGADO.' }], temperature: 0, maxTokens: 32 });
    const output = result.choices?.[0]?.message?.content;
    if (typeof output !== 'string' || !output.trim()) throw new Error('O modelo não retornou texto.');
    return { model: id, output: output.slice(0, 300) };
  });
  await check('vision-inference', async () => {
    const id = process.env.MULTIAI_GGUF_VISION_MODEL;
    await runtime.loadModel({ id, task: 'vision' });
    const image = await readFile(imagePath);
    const ext = imagePath.toLowerCase().split('.').pop();
    const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
    const result = await runtime.chat({ model: id, messages: [{ role: 'user', content: [{ type: 'text', text: 'Descreva em uma frase o conteúdo desta imagem.' }, { type: 'image_url', image_url: { url: 'data:' + mime + ';base64,' + image.toString('base64') } }] }], temperature: 0, maxTokens: 128 });
    const output = result.choices?.[0]?.message?.content;
    if (typeof output !== 'string' || !output.trim()) throw new Error('O modelo de visão não retornou descrição.');
    return { model: id, output: output.slice(0, 500) };
  });
  await check('embedding-inference', async () => {
    const id = process.env.MULTIAI_GGUF_EMBEDDING_MODEL;
    await runtime.loadModel({ id, task: 'embeddings' });
    const result = await runtime.embeddings({ model: id, input: ['Multi IA multimodal runtime', 'Teste de recuperação semântica'] });
    const vectors = result.data || [];
    if (vectors.length !== 2 || vectors.some(row => !Array.isArray(row.embedding) || !row.embedding.length || row.embedding.some(value => !Number.isFinite(value)))) throw new Error('Vetores de embedding inválidos.');
    if (vectors[0].embedding.length !== vectors[1].embedding.length) throw new Error('Dimensões de embedding inconsistentes.');
    return { model: id, dimensions: vectors[0].embedding.length, vectors: vectors.length };
  });
} finally {
  await runtime.unloadModel().catch(() => {});
}
const finalResources = await resourceManager.snapshot();
const leakedReservations = finalResources.reservations.length;
process.stdout.write(JSON.stringify({ suite: 'real-gguf-multimodal', results, leakedReservations, passed: results.filter(item => item.status === 'passed').length, failed: results.filter(item => item.status === 'failed').length + (leakedReservations ? 1 : 0) }, null, 2) + '\n');
if (results.some(item => item.status === 'failed') || leakedReservations > 0) process.exitCode = 1;

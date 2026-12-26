import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createNativeLlmRuntime } from './native-llm-runtime.mjs';

async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-gguf-'));
  const source = path.join(dir, 'tiny-Q4_K_M.gguf');
  const header = Buffer.alloc(24);
  header.write('GGUF', 0, 'ascii'); header.writeUInt32LE(3, 4);
  header.writeBigUInt64LE(12n, 8); header.writeBigUInt64LE(4n, 16);
  await writeFile(source, header);
  return { dir, source, root: path.join(dir, 'models') };
}
test('imports, registers, identifies and validates GGUF files with SHA-256', async () => {
  const f = await fixture();
  try {
    const runtime = createNativeLlmRuntime({ modelsRoot: f.root });
    const item = await runtime.importModel({ sourcePath: f.source, id: 'tiny-test', name: 'Tiny test' });
    assert.equal(item.format, 'GGUF'); assert.equal(item.formatVersion, 3);
    assert.equal(item.tensorCount, 12); assert.equal(item.quantization, 'Q4_K_M');
    assert.equal((await runtime.validateModel('tiny-test')).valid, true);
    assert.equal((await runtime.listModels())[0].installed, true);
  } finally { await rm(f.dir, { recursive: true, force: true }); }
});
test('rejects non-GGUF and unsafe model IDs', async () => {
  const f = await fixture();
  try {
    const bad = path.join(f.dir, 'bad.gguf'); const invalidHeader = Buffer.alloc(32); invalidHeader.write('NOPE', 0, 'ascii'); await writeFile(bad, invalidHeader);
    const runtime = createNativeLlmRuntime({ modelsRoot: f.root });
    await assert.rejects(() => runtime.importModel({ sourcePath: bad, id: 'bad' }), /assinatura GGUF/);
    await assert.rejects(() => runtime.importModel({ sourcePath: f.source, id: '../escape' }), /ID do modelo inválido/);
  } finally { await rm(f.dir, { recursive: true, force: true }); }
});
test('requires a loaded local model before chat inference', async () => {
  const f = await fixture();
  try {
    const runtime = createNativeLlmRuntime({ modelsRoot: f.root });
    await assert.rejects(() => runtime.chat({ messages: [{ role: 'user', content: 'hello' }] }), /Nenhum modelo GGUF está carregado/);
  } finally { await rm(f.dir, { recursive: true, force: true }); }
});

test('registers a matching GGUF multimodal projector and records its integrity', async () => {
  const f = await fixture();
  try {
    const runtime = createNativeLlmRuntime({ modelsRoot: f.root });
    await runtime.importModel({ sourcePath: f.source, id: 'vision-test', name: 'Vision test' });
    const result = await runtime.importProjector({ modelId: 'vision-test', sourcePath: f.source });
    assert.equal(result.modelId, 'vision-test');
    assert.equal(result.projector.formatVersion, 3);
    const listed = await runtime.listModels();
    assert.equal(listed[0].projector.sha256, result.projector.sha256);
  } finally { await rm(f.dir, { recursive: true, force: true }); }
});

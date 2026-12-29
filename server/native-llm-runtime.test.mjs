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

import { EventEmitter } from 'node:events';

function fakeProcess() {
  const child = new EventEmitter();
  child.stderr = new EventEmitter(); child.exitCode = null; child.signalCode = null;
  child.kill = signal => { child.signalCode = signal; child.exitCode = 0; queueMicrotask(() => child.emit('exit', 0, signal)); return true; };
  return child;
}
test('keeps chat, vision and embeddings runtimes resident concurrently and reuses matching instances', async () => {
  const f = await fixture(), spawned = [];
  try {
    const runtime = createNativeLlmRuntime({
      modelsRoot: f.root, maxInstances: 3, readinessTimeoutMs: 1000,
      spawnImpl: (_exe, args) => { const child = fakeProcess(); spawned.push(child); if (args[0] === '--version') queueMicrotask(() => child.emit('exit', 0, null)); return child; },
      fetchImpl: async url => url.endsWith('/health')
        ? { ok: true, status: 200 }
        : { ok: true, status: 200, json: async () => url.endsWith('/v1/embeddings')
          ? { data: [{ index: 0, embedding: [0.2, 0.3] }] }
          : { choices: [{ message: { content: 'ok' } }] } }
    });
    await runtime.importModel({ sourcePath: f.source, id: 'pool-test', name: 'Pool test' });
    await runtime.importProjector({ modelId: 'pool-test', sourcePath: f.source });
    const chat = await runtime.loadModel({ id: 'pool-test', task: 'chat' });
    const chatAgain = await runtime.loadModel({ id: 'pool-test', task: 'chat' });
    const vision = await runtime.loadModel({ id: 'pool-test', task: 'vision' });
    const embeddings = await runtime.loadModel({ id: 'pool-test', task: 'embeddings' });
    assert.equal(chat.alreadyLoaded, false);
    assert.equal(chatAgain.alreadyLoaded, true);
    assert.equal(vision.loaded, true); assert.equal(embeddings.loaded, true);
    assert.equal(spawned.length, 3, 'same task must not spawn a second server');
    const status = await runtime.status();
    assert.equal(status.instances.length, 3);
    assert.deepEqual(new Set(status.instances.map(item => item.task)), new Set(['chat', 'vision', 'embeddings']));
    await runtime.chat({ model: 'pool-test', messages: [{ role: 'user', content: 'hello' }] });
    await runtime.chat({ model: 'pool-test', messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,aGVsbG8=' } }] }] });
    await runtime.embeddings({ model: 'pool-test', input: ['hello'] });
    assert.equal((await runtime.status()).instances.length, 3);
    await runtime.unloadModel();
    assert.equal((await runtime.status()).instances.length, 0);
  } finally { await rm(f.dir, { recursive: true, force: true }); }
});
test('enforces the resident runtime limit without evicting active models', async () => {
  const f = await fixture();
  try {
    const runtime = createNativeLlmRuntime({
      modelsRoot: f.root, maxInstances: 1, readinessTimeoutMs: 1000,
      spawnImpl: (_exe, args) => { const child = fakeProcess(); if (args[0] === '--version') queueMicrotask(() => child.emit('exit', 0, null)); return child; }, fetchImpl: async () => ({ ok: true, status: 200 })
    });
    await runtime.importModel({ sourcePath: f.source, id: 'limit-test' });
    await runtime.loadModel({ id: 'limit-test', task: 'chat' });
    await assert.rejects(() => runtime.loadModel({ id: 'limit-test', task: 'embeddings' }), error => error.status === 429);
    assert.equal((await runtime.status()).instances.length, 1);
  } finally { await rm(f.dir, { recursive: true, force: true }); }
});

test('enforces estimated GGUF resident-byte budgets before starting a model server',async()=>{
 const f=await fixture();let spawnCount=0;
 try{
  const runtime=createNativeLlmRuntime({
   modelsRoot:f.root,maxInstances:3,maxResidentBytes:23,readinessTimeoutMs:1000,
   spawnImpl:()=>{spawnCount++;return fakeProcess();},
   fetchImpl:async()=>({ok:true,status:200})
  });
  await runtime.importModel({sourcePath:f.source,id:'budget-test'});
  await assert.rejects(()=>runtime.loadModel({id:'budget-test',task:'chat'}),error=>error.code==='MODEL_MEMORY_BUDGET_EXCEEDED'&&error.status===429);
  assert.equal(spawnCount,0,'server must not start when the model exceeds the configured budget');
  const status=await runtime.status();
  assert.equal(status.estimatedResidentBytes,0);
  assert.equal(status.maxResidentBytes,23);
 }finally{await rm(f.dir,{recursive:true,force:true});}
});

test('prevents concurrent loads from exceeding maxInstances and releases reservations on spawn failure', async () => {
  const { createResourceManager } = await import('./resource-manager.mjs');
  const f = await fixture();
  const resourceManager = createResourceManager({ budgets: { ramBytes: 10000, vramBytes: 10000 } });
  try {
    const runtime = createNativeLlmRuntime({
      modelsRoot: f.root,
      maxInstances: 1,
      readinessTimeoutMs: 500,
      resourceManager,
      spawnImpl: () => { throw new Error('spawn failed'); },
      fetchImpl: async () => ({ ok: true, status: 200 })
    });
    await runtime.importModel({ sourcePath: f.source, id: 'race-a' });
    await runtime.importModel({ sourcePath: f.source, id: 'race-b' });
    const outcomes = await Promise.allSettled([
      runtime.loadModel({ id: 'race-a', task: 'chat' }),
      runtime.loadModel({ id: 'race-b', task: 'chat' })
    ]);
    assert.equal(outcomes.filter(o => o.status === 'rejected').length, 2);
    assert.ok(outcomes.some(o => o.status === 'rejected' && o.reason.status === 429), 'second concurrent load must be rejected before exceeding maxInstances');
    assert.ok(outcomes.some(o => o.status === 'rejected' && /spawn failed/.test(o.reason.message)));
    const snapshot = await resourceManager.snapshot();
    assert.equal(snapshot.reservations.length, 0, 'failed spawn must not leak shared resource reservation');
  } finally { await rm(f.dir, { recursive: true, force: true }); }
});

test('includes multimodal projector size in shared resource reservation for vision tasks', async () => {
  const { createResourceManager } = await import('./resource-manager.mjs');
  const f = await fixture();
  const resourceManager = createResourceManager({ budgets: { vramBytes: 10000 } });
  try {
    const runtime = createNativeLlmRuntime({
      modelsRoot: f.root,
      readinessTimeoutMs: 1000,
      resourceManager,
      spawnImpl: (_exe, args) => { const child = fakeProcess(); if (args[0] === '--version') queueMicrotask(() => child.emit('exit', 0, null)); return child; },
      fetchImpl: async () => ({ ok: true, status: 200 })
    });
    await runtime.importModel({ sourcePath: f.source, id: 'vision-mem' });
    await runtime.importProjector({ modelId: 'vision-mem', sourcePath: f.source });
    const loaded = await runtime.loadModel({ id: 'vision-mem', task: 'vision', device: 'mps' });
    assert.equal(loaded.estimatedModelBytes, 48);
    assert.equal(loaded.device, 'mps');
    const reservation = resourceManager.get('llama.cpp:vision-mem:vision');
    assert.equal(reservation.estimatedBytes, 48);
    assert.equal(reservation.estimationStatus, 'file-size');
    assert.equal(reservation.device, 'mps');
    await runtime.unloadModel();
    assert.equal((await resourceManager.snapshot()).reservations.length, 0);
  } finally { await rm(f.dir, { recursive: true, force: true }); }
});


import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTransformersRuntime } from './transformers-runtime.mjs';

test('registers, inventories and validates local Transformers checkpoints', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'multiai-transformers-'));
  const modelPath = path.join(root, 'checkpoint');
  try {
    await mkdir(modelPath);
    await writeFile(path.join(modelPath, 'config.json'), JSON.stringify({ model_type: 'llama', architectures: ['LlamaForCausalLM'], torch_dtype: 'bfloat16' }));
    await writeFile(path.join(modelPath, 'model.safetensors'), Buffer.from('weights-fixture'));
    const runtime = createTransformersRuntime({ pythonRuntimeManager: {}, modelsRoot: path.join(root, 'library') });
    const model = await runtime.registerLocal({ id: 'tiny-transformer', modelPath, name: 'Tiny Transformer' });
    assert.equal(model.modelType, 'llama');
    assert.equal(model.weightFormat, 'safetensors');
    assert.equal(model.sizeBytes, Buffer.byteLength('weights-fixture'));
    assert.equal((await runtime.validateModel('tiny-transformer')).valid, true);
    assert.match(model.weightFiles[0].sha256, /^[a-f0-9]{64}$/);
    assert.equal((await runtime.listModels())[0].installed, true);
    await writeFile(path.join(modelPath, 'model.safetensors'), Buffer.from('tampered-weights'));
    const integrity = await runtime.validateModel('tiny-transformer');
    assert.equal(integrity.valid, false);
    assert.equal(integrity.integrity, 'failed');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('rejects unsafe IDs and model folders without valid weights', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'multiai-transformers-invalid-'));
  try {
    const modelPath = path.join(root, 'empty'); await mkdir(modelPath);
    await writeFile(path.join(modelPath, 'config.json'), JSON.stringify({ model_type: 'bert' }));
    const runtime = createTransformersRuntime({ pythonRuntimeManager: {}, modelsRoot: path.join(root, 'library') });
    await assert.rejects(() => runtime.registerLocal({ id: '../escape', modelPath }), /ID de modelo Transformers inválido/);
    await assert.rejects(() => runtime.registerLocal({ id: 'no-weights', modelPath }), /Nenhum peso/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('never reserves an artificial 1-byte estimate when registry sizeBytes is unavailable', async () => {
  const { readFile, writeFile: write } = await import('node:fs/promises');
  const { createResourceManager } = await import('./resource-manager.mjs');
  const root = await mkdtemp(path.join(os.tmpdir(), 'multiai-transformers-est-'));
  const modelPath = path.join(root, 'checkpoint');
  const libPath = path.join(root, 'library');
  try {
    await mkdir(modelPath);
    await writeFile(path.join(modelPath, 'config.json'), JSON.stringify({ model_type: 'llama' }));
    await writeFile(path.join(modelPath, 'model.safetensors'), Buffer.from('weights-data'));
    const resourceManager = createResourceManager({ budgets: { ramBytes: 10000 } });
    const pythonRuntimeManager = {
      provisionProfile: async () => ({ pythonPath: '/nonexistent/python' }),
      runProfile: async () => { throw new Error('worker unavailable'); },
      getProfile: async () => null
    };
    const runtime = createTransformersRuntime({ pythonRuntimeManager, resourceManager, modelsRoot: libPath });
    await runtime.registerLocal({ id: 'unknown-size', modelPath });
    const registryFile = path.join(libPath, 'registry.json');
    const registry = JSON.parse(await readFile(registryFile, 'utf8'));
    registry.models[0].sizeBytes = null;
    await write(registryFile, JSON.stringify(registry, null, 2));
    const originalReserve = resourceManager.reserve;
    let captured = null;
    resourceManager.reserve = async args => { captured = args; return originalReserve(args); };
    await assert.rejects(() => runtime.load({ id: 'unknown-size', task: 'text-generation', device: 'cpu' }));
    assert.equal(captured.estimatedBytes, null);
    assert.equal(captured.estimationStatus, 'unavailable');
    assert.equal((await resourceManager.snapshot()).reservations.length, 0, 'failed load must release reservation');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('transformers worker tracks estimatedWeightBytes, validates MPS, and clears caches on unload', async () => {
  const { readFile } = await import('node:fs/promises');
  const worker = await readFile(new URL('./python/transformers_llm_worker.py', import.meta.url), 'utf8');
  assert.ok(worker.includes('torch.mps.empty_cache()'));
  assert.ok(worker.includes('gc.collect()'));
  assert.ok(worker.includes('Apple MPS foi solicitado, mas não está disponível'));
  assert.ok(!worker.includes('CACHE[key] = {"model": model, "tokenizer": tokenizer, "task": task, "lastUsed"'));
  assert.ok(worker.includes('current_allocated_memory'));
  assert.ok(worker.includes('measurementScope'));
  assert.ok(worker.includes('torch-xpu-process'));
  assert.ok(worker.includes('psutil-rss-directml-process'));
  assert.ok(worker.includes('recommendedDevice'));
  assert.ok(worker.includes('supportedDevices'));
});

test('transformers worker resolves generic/integrated GPUs (rocm, xpu, mps, directml) and falls back cleanly on auto', async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFileAsync = promisify(execFile);
  const workerPath = fileURLToPath(new URL('./python/transformers_llm_worker.py', import.meta.url));
  const py = [
    'import ast, json, types, sys',
    `src = open(${JSON.stringify(workerPath)}, encoding='utf-8').read()`,
    // Parse only defs/assignments before the stdin loop so importing doesn't block on stdin
    'mod = ast.parse(src)',
    'mod.body = [n for n in mod.body if not isinstance(n, ast.For)]',
    'ns = {}',
    'exec(compile(mod, "worker", "exec"), ns)',
    'def make_torch(cuda=False, hip=None, xpu=False, mps=False):',
    '  t = types.SimpleNamespace()',
    '  t.version = types.SimpleNamespace(cuda="12.1" if (cuda and not hip) else None, hip=hip)',
    '  t.cuda = types.SimpleNamespace(is_available=lambda: cuda)',
    '  t.xpu = types.SimpleNamespace(is_available=lambda: xpu)',
    '  t.backends = types.SimpleNamespace(mps=types.SimpleNamespace(is_available=lambda: mps))',
    '  return t',
    'assert ns["_resolve_device"](make_torch(cuda=True, hip="6.1"), "auto") == ("rocm", "cuda")',
    'assert ns["_resolve_device"](make_torch(cuda=True, hip="6.1"), "rocm") == ("rocm", "cuda")',
    'assert ns["_resolve_device"](make_torch(xpu=True), "auto") == ("xpu", "xpu")',
    'assert ns["_resolve_device"](make_torch(mps=True), "auto") == ("mps", "mps")',
    'assert ns["_resolve_device"](make_torch(), "auto") == ("cpu", "cpu")',
    'fake_dml = types.SimpleNamespace(device_count=lambda: 1, device=lambda i: f"privateuseone:{i}")',
    'sys.modules["torch_directml"] = fake_dml',
    'try:',
    '  assert ns["_resolve_device"](make_torch(), "auto") == ("directml", "privateuseone:0")',
    '  assert ns["_resolve_device"](make_torch(), "directml") == ("directml", "privateuseone:0")',
    'finally:',
    '  sys.modules.pop("torch_directml", None)',
    'for bad_dev in ("cuda", "rocm", "xpu", "mps", "directml"):',
    '  try:',
    '    ns["_resolve_device"](make_torch(), bad_dev)',
    '    raise AssertionError(f"Expected error for unavailable {bad_dev}")',
    '  except RuntimeError:',
    '    pass',
    'print(json.dumps({"ok": True}))',
  ].join('\n');
  const { stdout } = await execFileAsync(process.platform === 'win32' ? 'python' : 'python3', ['-c', py]);
  assert.equal(JSON.parse(stdout.trim()).ok, true);
});



import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { invokePersistentPythonWorker } from './python-worker-client.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_MODELS_ROOT = path.resolve(process.env.MULTIAI_TRANSFORMERS_MODELS_PATH || path.join(ROOT, 'data', 'models', 'transformers'));
const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PROFILE_ID = process.env.MULTIAI_TRANSFORMERS_PYTHON_PROFILE || 'transformers-llm';
const parseList = (value, fallback) => String(value || fallback).split(',').map(item => item.trim()).filter(Boolean);
async function inspectWeights(directory) {
  const files = []; let totalBytes = 0;
  const walk = async (base, depth = 0) => {
    if (depth > 8 || files.length > 20000) return;
    for (const entry of await fs.readdir(base, { withFileTypes: true })) {
      const full = path.join(base, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) await walk(full, depth + 1);
      else if (entry.isFile() && /\.(safetensors|bin|pt|pth)$/i.test(entry.name)) {
        const stat = await fs.stat(full);
        const hash = createHash('sha256');
        const handle = await fs.open(full, 'r');
        try {
          for await (const chunk of handle.createReadStream()) hash.update(chunk);
        } finally {
          await handle.close();
        }
        totalBytes += stat.size;
        files.push({ path: path.relative(directory, full).split(path.sep).join('/'), sizeBytes: stat.size, sha256: hash.digest('hex') });
      }
    }
  };
  await walk(directory); return { files, totalBytes };
}

export function createTransformersRuntime({ pythonRuntimeManager, resourceManager = null, modelsRoot = DEFAULT_MODELS_ROOT, workerPath = path.join(ROOT, 'server', 'python', 'transformers_llm_worker.py') } = {}) {
  if (!pythonRuntimeManager) throw new Error('O gerenciador central de perfis Python é obrigatório para Transformers.');
  const root = path.resolve(modelsRoot), registryPath = path.join(root, 'registry.json');
  let profilePromise = null;
  const idOf = value => {
    const id = String(value || '').trim().toLowerCase();
    if (!SAFE_ID.test(id)) throw Object.assign(new Error('ID de modelo Transformers inválido.'), { status: 400 });
    return id;
  };
  const insideRoot = target => target === root || target.startsWith(root + path.sep);
  async function readRegistry() {
    await fs.mkdir(root, { recursive: true, mode: 0o700 });
    try { const data = JSON.parse(await fs.readFile(registryPath, 'utf8')); return Array.isArray(data.models) ? data : { schemaVersion: 1, models: [] }; }
    catch (error) { if (error.code === 'ENOENT') return { schemaVersion: 1, models: [] }; throw new Error('Registro Transformers inválido; arquivo preservado.'); }
  }
  async function writeRegistry(data) {
    const temp = registryPath + '.' + process.pid + '.tmp';
    await fs.writeFile(temp, JSON.stringify(data, null, 2), { mode: 0o600 });
    await fs.rename(temp, registryPath);
  }
  async function ensureProfile() {
    if (!profilePromise) profilePromise = (async () => {
      const torchPackages = parseList(process.env.MULTIAI_TRANSFORMERS_TORCH_PACKAGES, 'torch,torchvision');
      const packages = parseList(process.env.MULTIAI_TRANSFORMERS_PACKAGES, 'transformers>=4.46,accelerate>=0.34,safetensors,huggingface_hub,sentence-transformers,Pillow');
      const profile = await pythonRuntimeManager.provisionProfile({
        profileId: PROFILE_ID,
        pythonVersion: process.env.MULTIAI_TRANSFORMERS_PYTHON_VERSION || '3.12',
        torchPackages,
        packages,
        torchIndexUrl: process.env.MULTIAI_TORCH_INDEX_URL || ''
      });
      const result = await pythonRuntimeManager.runProfile(PROFILE_ID, [workerPath], { timeout: 30000, input: JSON.stringify({ operation: 'inspect', payload: {} }) + '\n' }).catch(async () => null);
      return { ...profile, workerPath, probe: result?.stdout || null };
    })().catch(error => { profilePromise = null; throw error; });
    return profilePromise;
  }
  async function invoke(operation, payload = {}, options = {}) {
    const profile = await ensureProfile();
    return invokePersistentPythonWorker({
      executable: profile.pythonPath,
      workerPath,
      env: {
        HF_HOME: path.join(root, '..', '..', 'cache', 'huggingface'),
        HF_HUB_CACHE: path.join(root, '..', '..', 'cache', 'huggingface', 'hub'),
        TRANSFORMERS_CACHE: path.join(root, '..', '..', 'cache', 'huggingface', 'transformers'),
        MULTIAI_TRANSFORMERS_MAX_RESIDENT: process.env.MULTIAI_TRANSFORMERS_MAX_RESIDENT || '2',
        HF_TOKEN: process.env.HF_TOKEN || process.env.HUGGING_FACE_HUB_TOKEN || ''
      },
      payload: { operation, payload },
      timeout: options.timeout || 3600000,
      signal: options.signal
    });
  }
  async function recordModel({ id, name, modelPath, repoId = null, revision = null, source = 'local' }) {
    const key = idOf(id), resolved = path.resolve(modelPath);
    const stat = await fs.lstat(resolved);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw Object.assign(new Error('Modelos Transformers precisam estar em uma pasta com config.json e pesos.'), { status: 415 });
    const configPath = path.join(resolved, 'config.json');
    let config;
    try { config = JSON.parse(await fs.readFile(configPath, 'utf8')); }
    catch { throw Object.assign(new Error('config.json ausente ou inválido no diretório do modelo.'), { status: 415 }); }
    const weightInventory = await inspectWeights(resolved);
    const hasWeights = weightInventory.files.length > 0;
    if (!hasWeights) throw Object.assign(new Error('Nenhum peso .safetensors/.bin/.pt foi encontrado na pasta do modelo.'), { status: 415 });
    const data = await readRegistry(), previous = data.models.find(item => item.id === key);
    const record = {
      id: key, name: String(name || repoId || config._name_or_path || key).slice(0, 160),
      source, repoId, revision, modelPath: resolved, modelType: config.model_type || null,
      architectures: Array.isArray(config.architectures) ? config.architectures : [],
      quantization: config.quantization_config || null,
      dtype: config.torch_dtype || config.dtype || null,
      weightFormat: weightInventory.files.some(file => file.path.toLowerCase().endsWith('.safetensors')) ? 'safetensors' : 'pytorch',
      sizeBytes: weightInventory.totalBytes, weightFiles: weightInventory.files,
      revisionNumber: Number(previous?.revisionNumber || 0) + 1,
      registeredAt: previous?.registeredAt || new Date().toISOString(), updatedAt: new Date().toISOString(), status: 'registered'
    };
    const index = data.models.findIndex(item => item.id === key);
    if (index >= 0) data.models[index] = record; else data.models.push(record);
    await writeRegistry(data);
    return record;
  }
  async function registerLocal({ id, name, modelPath }) {
    const resolved = path.resolve(String(modelPath || ''));
    return recordModel({ id, name, modelPath: resolved, source: 'local' });
  }
  async function downloadModel({ id, name, repoId, revision = 'main' }) {
    const key = idOf(id || String(repoId || '').split('/').at(-1));
    if (typeof repoId !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoId)) throw Object.assign(new Error('Informe um repositório Hugging Face no formato organização/modelo.'), { status: 400 });
    const destination = path.join(root, key);
    const result = await invoke('download', { repoId, revision, destination }, { timeout: 0 });
    if (!insideRoot(path.resolve(result.path))) throw Object.assign(new Error('O download retornou um caminho fora da biblioteca de modelos.'), { status: 500 });
    return recordModel({ id: key, name: name || repoId, modelPath: destination, repoId, revision, source: 'huggingface' });
  }
  async function listModels() {
    const data = await readRegistry(), result = [];
    for (const item of data.models) {
      let exists = false;
      try { await fs.access(path.join(item.modelPath, 'config.json')); exists = true; } catch {}
      result.push({ ...item, installed: exists });
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
  }
  async function validateModel(id) {
    const key = idOf(id), item = (await readRegistry()).models.find(model => model.id === key);
    if (!item) throw Object.assign(new Error('Modelo Transformers não registrado.'), { status: 404 });
    const config = JSON.parse(await fs.readFile(path.join(item.modelPath, 'config.json'), 'utf8'));
    let expected = Array.isArray(item.weightFiles) ? item.weightFiles : [];
    if (expected.length && expected.some(file => !/^[a-f0-9]{64}$/i.test(String(file.sha256 || '')))) {
      const inventory = await inspectWeights(item.modelPath);
      item.weightFiles = inventory.files;
      item.sizeBytes = inventory.totalBytes;
      const registry = await readRegistry();
      const index = registry.models.findIndex(model => model.id === key);
      if (index >= 0) { registry.models[index] = item; await writeRegistry(registry); }
      expected = inventory.files;
    }
    const checks = [];
    for (const file of expected) {
      const resolved = path.resolve(item.modelPath, ...String(file.path || '').split('/'));
      if (!resolved.startsWith(path.resolve(item.modelPath) + path.sep)) {
        checks.push({ path: file.path, valid: false, reason: 'unsafe-path' });
        continue;
      }
      try {
        const stat = await fs.lstat(resolved);
        if (!stat.isFile() || stat.isSymbolicLink()) {
          checks.push({ path: file.path, valid: false, reason: 'not-regular-file' });
          continue;
        }
        const hash = createHash('sha256');
        const handle = await fs.open(resolved, 'r');
        try { for await (const chunk of handle.createReadStream()) hash.update(chunk); }
        finally { await handle.close(); }
        const digest = hash.digest('hex');
        checks.push({ path: file.path, valid: stat.size === file.sizeBytes && digest === file.sha256, sizeBytes: stat.size, sha256: digest, expectedSha256: file.sha256 });
      } catch (error) {
        checks.push({ path: file.path, valid: false, reason: error.code || error.message });
      }
    }
    const valid = checks.length > 0 && checks.every(file => file.valid);
    return { id: key, valid, integrity: valid ? 'verified' : 'failed', modelType: config.model_type || null, architectures: config.architectures || [], weightFiles: checks, checkedAt: new Date().toISOString() };
  }
  async function load({ id, task = 'text-generation', device = 'auto', dtype = 'auto' }) {
    const key = idOf(id), item = (await readRegistry()).models.find(model => model.id === key);
    if (!item) throw Object.assign(new Error('Modelo Transformers não registrado.'), { status: 404 });
    const valid = await validateModel(key);
    if (!valid.valid) throw Object.assign(new Error('Modelo Transformers sem pesos válidos.'), { status: 409 });
    const reservationId = 'transformers:' + key + ':' + task;
    if (resourceManager) await resourceManager.reserve({ id: reservationId, runtime: 'transformers', modelId: key, device: device === 'cpu' ? 'cpu' : 'gpu', estimatedBytes: Math.max(1, Number(item.sizeBytes || 0)), metadata: { task, dtype } });
    try {
      const result = await invoke('load', { modelPath: item.modelPath, task, device, dtype });
      const resident = (result.residentModels || result.resident || []).find?.(model => model.modelPath === item.modelPath || model.id === key);
      if (resident && Number.isFinite(Number(resident.allocatedBytes))) resourceManager?.reconcile(reservationId, { allocatedBytes: Number(resident.allocatedBytes), reservedBytes: resident.reservedBytes });
      return result;
    } catch (error) { resourceManager?.release(reservationId); throw error; }
  }
  async function unload({ id, task } = {}) {
    const profile = await pythonRuntimeManager.getProfile(PROFILE_ID);
    if (!profile) return { unloaded: 0, resident: 0 };
    let modelPath = null;
    if (id) modelPath = (await readRegistry()).models.find(item => item.id === idOf(id))?.modelPath || null;
    const result = await invoke('unload', { modelPath, task });
    if (resourceManager) {
      if (id && task) resourceManager.release('transformers:' + idOf(id) + ':' + task);
      else if (id) { for (const key of ['text-generation','vision','embeddings','feature-extraction']) resourceManager.release('transformers:' + idOf(id) + ':' + key); }
      else resourceManager.releaseRuntime('transformers');
    }
    return result;
  }
  async function generate({ id, prompt, maxTokens = 512, temperature = 0.7, device = 'auto', dtype = 'auto' }) {
    const key = idOf(id), item = (await readRegistry()).models.find(model => model.id === key);
    if (!item) throw Object.assign(new Error('Modelo Transformers não registrado.'), { status: 404 });
    return invoke('generate', { modelPath: item.modelPath, prompt, maxTokens, temperature, device, dtype }, { timeout: 600000 });
  }
  async function embeddings({ id, input, device = 'auto', dtype = 'auto' }) {
    const key = idOf(id), item = (await readRegistry()).models.find(model => model.id === key);
    if (!item) throw Object.assign(new Error('Modelo Transformers não registrado.'), { status: 404 });
    return invoke('embeddings', { modelPath: item.modelPath, input, device, dtype }, { timeout: 600000 });
  }
  async function vision({ id, imageBase64, prompt, maxTokens = 256, device = 'auto', dtype = 'auto' }) {
    const key = idOf(id), item = (await readRegistry()).models.find(model => model.id === key);
    if (!item) throw Object.assign(new Error('Modelo Transformers não registrado.'), { status: 404 });
    return invoke('vision', { modelPath: item.modelPath, imageBase64, prompt, maxTokens, device, dtype }, { timeout: 600000 });
  }
  async function status() {
    const models = await listModels();
    try {
      const profile = await pythonRuntimeManager.getProfile(PROFILE_ID);
      if (!profile) return { engine: 'Hugging Face Transformers', profileId: PROFILE_ID, ready: false, provisioned: false, models };
      const runtime = await invoke('inspect', {}, { timeout: 60000 });
      return { engine: 'Hugging Face Transformers', profileId: PROFILE_ID, ready: true, provisioned: true, models, resourceManager: resourceManager ? await resourceManager.snapshot() : null, ...runtime };
    } catch (error) {
      return { engine: 'Hugging Face Transformers', profileId: PROFILE_ID, ready: false, provisioned: true, error: error.message, models };
    }
  }
  return { listModels, registerLocal, downloadModel, validateModel, load, unload, generate, embeddings, vision, status };
}

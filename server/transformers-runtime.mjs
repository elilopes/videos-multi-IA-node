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
  const loadPromises = new Map();
  const loadedKeys = new Set();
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
    const resolvedRevision = result.revision || revision;
    return recordModel({ id: key, name: name || repoId, modelPath: destination, repoId, revision: resolvedRevision, source: 'huggingface' });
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
    const key = idOf(id);
    const loadKey = key + ':' + task;
    if (loadPromises.has(loadKey)) return loadPromises.get(loadKey);
    const pending = (async () => {
      const item = (await readRegistry()).models.find(model => model.id === key);
      if (!item) throw Object.assign(new Error('Modelo Transformers não registrado.'), { status: 404 });
      const valid = await validateModel(key);
      if (!valid.valid) throw Object.assign(new Error('Modelo Transformers sem pesos válidos.'), { status: 409 });
      const reservationId = 'transformers:' + loadKey;
      const knownBytes = Number(item.sizeBytes);
      const hasEstimate = Number.isSafeInteger(knownBytes) && knownBytes > 0;
      const targetDevice = String(device || 'auto').toLowerCase();
      if (resourceManager) {
        await resourceManager.reserve({
          id: reservationId,
          runtime: 'transformers',
          modelId: key,
          device: targetDevice,
          estimatedBytes: hasEstimate ? knownBytes : null,
          estimationStatus: hasEstimate ? 'file-size' : 'unavailable',
          metadata: { task, dtype }
        });
      }
      try {
        const result = await invoke('load', { modelPath: item.modelPath, task, device: targetDevice, dtype });
        loadedKeys.add(loadKey);
        const residentList = Array.isArray(result.residentModels) ? result.residentModels : (Array.isArray(result.resident) ? result.resident : []);
        const resident = residentList.find(model => model.modelPath === item.modelPath || model.id === key || String(model.key || '').endsWith('::' + task));
        if (resourceManager) {
          const allocated = resident && resident.allocatedBytes !== null && resident.allocatedBytes !== undefined && Number.isFinite(Number(resident.allocatedBytes))
            ? Number(resident.allocatedBytes)
            : null;
          const reserved = resident && resident.reservedBytes !== null && resident.reservedBytes !== undefined && Number.isFinite(Number(resident.reservedBytes))
            ? Number(resident.reservedBytes)
            : null;
          const rss = resident && resident.processRssBytes !== null && resident.processRssBytes !== undefined && Number.isFinite(Number(resident.processRssBytes))
            ? Number(resident.processRssBytes)
            : (result.memory && Number.isFinite(Number(result.memory.processRssBytes)) ? Number(result.memory.processRssBytes) : null);
          resourceManager.reconcile(reservationId, {
            allocatedBytes: allocated,
            reservedBytes: reserved,
            processRssBytes: rss,
            device: result.device || targetDevice,
            source: resident?.measurementSource || (rss !== null ? 'psutil-rss-process' : 'unavailable')
          });
        }
        return result;
      } catch (error) {
        loadedKeys.delete(loadKey);
        resourceManager?.release(reservationId);
        throw error;
      }
    })();
    loadPromises.set(loadKey, pending);
    try { return await pending; }
    finally { if (loadPromises.get(loadKey) === pending) loadPromises.delete(loadKey); }
  }
  async function unload({ id, task } = {}) {
    const profile = await pythonRuntimeManager.getProfile(PROFILE_ID);
    if (!profile) return { unloaded: 0, resident: 0 };
    const safeId = id ? idOf(id) : null;
    let modelPath = null;
    if (safeId) modelPath = (await readRegistry()).models.find(item => item.id === safeId)?.modelPath || null;
    const result = await invoke('unload', { modelPath, task });
    if (safeId && task) {
      loadedKeys.delete(safeId + ':' + task);
      resourceManager?.release('transformers:' + safeId + ':' + task);
    } else if (safeId) {
      for (const key of ['text-generation', 'vision', 'embeddings', 'feature-extraction']) {
        loadedKeys.delete(safeId + ':' + key);
        resourceManager?.release('transformers:' + safeId + ':' + key);
      }
    } else {
      loadedKeys.clear();
      resourceManager?.releaseRuntime('transformers');
    }
    return result;
  }
  async function ensureLoaded(id, task, device, dtype) {
    const key = idOf(id);
    if (!loadedKeys.has(key + ':' + task) || !resourceManager?.has?.('transformers:' + key + ':' + task)) {
      await load({ id: key, task, device, dtype });
    }
    const item = (await readRegistry()).models.find(model => model.id === key);
    if (!item) throw Object.assign(new Error('Modelo Transformers não registrado.'), { status: 404 });
    return item;
  }
  function reconcileFromResult(id, task, device, result) {
    if (!resourceManager || !result?.memory) return;
    const rss = Number.isSafeInteger(Number(result.memory.processRssBytes)) ? Number(result.memory.processRssBytes) : null;
    const devs = Array.isArray(result.memory.acceleratorDevices) ? result.memory.acceleratorDevices : [];
    const targetDev = String(result.backend || result.device || device || 'cpu').toLowerCase();
    const matched = devs.find(d =>
      ((targetDev.startsWith('cuda') || targetDev.startsWith('rocm')) && (d.backend === 'cuda' || d.backend === 'rocm')) ||
      (targetDev.startsWith('mps') && d.backend === 'mps') ||
      (targetDev.startsWith('xpu') && d.backend === 'xpu') ||
      ((targetDev.startsWith('directml') || targetDev.startsWith('privateuseone')) && d.backend === 'directml')
    );
    const allocatedBytes = matched && Number.isSafeInteger(Number(matched.allocatedBytes)) ? Number(matched.allocatedBytes) : null;
    const reservedBytes = matched && Number.isSafeInteger(Number(matched.reservedBytes)) ? Number(matched.reservedBytes) : null;
    const isDirectml = targetDev.startsWith('directml') || targetDev.startsWith('privateuseone');
    const source = allocatedBytes !== null || reservedBytes !== null
      ? `torch-${matched.backend}-process`
      : isDirectml
        ? (rss !== null ? 'psutil-rss-directml-process' : 'directml-unavailable-vram')
        : rss !== null ? 'psutil-rss-process' : 'unavailable';
    resourceManager.reconcile('transformers:' + id + ':' + task, {
      allocatedBytes,
      reservedBytes,
      processRssBytes: rss,
      device: targetDev,
      source,
    });
  }
  async function removeModel({ id } = {}) {
    const key = idOf(id);
    if ([...loadedKeys].some(entry => entry.startsWith(key + ':'))) {
      throw Object.assign(new Error('Descarregue o modelo Transformers antes de removê-lo.'), { status: 409, code: 'MODEL_IN_USE' });
    }
    const data = await readRegistry();
    const index = data.models.findIndex(item => item.id === key);
    if (index < 0) throw Object.assign(new Error('Modelo Transformers não registrado.'), { status: 404 });
    const [removed] = data.models.splice(index, 1);
    let deletedFiles = false;
    if (removed?.modelPath) {
      const target = path.resolve(removed.modelPath);
      if (target !== root && target.startsWith(root + path.sep)) {
        await fs.rm(target, { recursive: true, force: true });
        deletedFiles = true;
      }
    }
    await writeRegistry(data);
    return { removed: true, id: key, deletedFiles };
  }
  async function generate({ id, prompt, maxTokens = 512, temperature = 0.7, device = 'auto', dtype = 'auto' }) {
    const item = await ensureLoaded(id, 'text-generation', device, dtype);
    const result = await invoke('generate', { modelPath: item.modelPath, prompt, maxTokens, temperature, device, dtype }, { timeout: 600000 });
    reconcileFromResult(idOf(id), 'text-generation', device, result);
    return result;
  }
  async function embeddings({ id, input, device = 'auto', dtype = 'auto' }) {
    const item = await ensureLoaded(id, 'embeddings', device, dtype);
    const result = await invoke('embeddings', { modelPath: item.modelPath, input, device, dtype }, { timeout: 600000 });
    reconcileFromResult(idOf(id), 'embeddings', device, result);
    return result;
  }
  async function vision({ id, imageBase64, prompt, maxTokens = 256, device = 'auto', dtype = 'auto' }) {
    const item = await ensureLoaded(id, 'vision', device, dtype);
    const result = await invoke('vision', { modelPath: item.modelPath, imageBase64, prompt, maxTokens, device, dtype }, { timeout: 600000 });
    reconcileFromResult(idOf(id), 'vision', device, result);
    return result;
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
  return { listModels, registerLocal, downloadModel, validateModel, load, unload, removeModel, generate, embeddings, vision, status };
}

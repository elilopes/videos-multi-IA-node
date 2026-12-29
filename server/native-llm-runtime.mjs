import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn as nodeSpawn } from 'node:child_process';
import net from 'node:net';
import { readProcessRss } from './memory-telemetry.mjs';

const DEFAULT_ROOT = path.resolve(process.env.MULTIAI_GGUF_PATH || path.join(process.env.MULTIAI_MODELS_PATH || path.resolve('data/models'), 'gguf'));
const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const QUANT_RE = /(?:^|[-_.])(Q[234568]_(?:[KX]_[SML]|[0-9]+(?:_[0-9]+)?)|IQ[123456]_[A-Z0-9_]+|TQ[12]_0)(?:[-_.]|$)/i;

function modelId(value) {
  const id = String(value || '').trim().toLowerCase();
  if (!SAFE_ID.test(id)) throw Object.assign(new Error('ID do modelo inválido.'), { status: 400 });
  return id;
}
function parseHeader(buffer) {
  if (buffer.length < 24 || buffer.toString('ascii', 0, 4) !== 'GGUF') throw Object.assign(new Error('Arquivo inválido: assinatura GGUF ausente ou cabeçalho truncado.'), { status: 415 });
  const formatVersion = buffer.readUInt32LE(4);
  if (![1, 2, 3].includes(formatVersion)) throw Object.assign(new Error('Versão do formato GGUF não suportada: ' + formatVersion), { status: 415 });
  const tensorCount = Number(buffer.readBigUInt64LE(8));
  const metadataCount = Number(buffer.readBigUInt64LE(16));
  if (!Number.isSafeInteger(tensorCount) || tensorCount < 1 || tensorCount > 10_000_000 || !Number.isSafeInteger(metadataCount) || metadataCount > 1_000_000) throw Object.assign(new Error('Cabeçalho GGUF contém contagens inválidas.'), { status: 415 });
  return { format: 'GGUF', formatVersion, tensorCount, metadataCount };
}
async function sha256(file) {
  const hash = createHash('sha256');
  const handle = await fs.open(file, 'r');
  try { for await (const chunk of handle.createReadStream()) hash.update(chunk); return hash.digest('hex'); }
  finally { await handle.close(); }
}
async function readHeader(file) {
  const handle = await fs.open(file, 'r');
  try { const buffer = Buffer.alloc(24); const { bytesRead } = await handle.read(buffer, 0, 24, 0); return parseHeader(buffer.subarray(0, bytesRead)); }
  finally { await handle.close(); }
}
function safeName(value) {
  return path.basename(String(value || 'model')).replace(/\.gguf$/i, '').normalize('NFKD').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 64) || 'model';
}
async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(error => error ? reject(error) : resolve(port)); });
  });
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export function createNativeLlmRuntime({
  modelsRoot = DEFAULT_ROOT,
  executable = process.env.MULTIAI_LLAMA_SERVER_PATH || (process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'),
  spawnImpl = nodeSpawn,
  fetchImpl = fetch,
  readinessTimeoutMs = 30000,
  maxInstances = Number(process.env.MULTIAI_LLAMA_MAX_INSTANCES || 3),
  maxResidentBytes = Number(process.env.MULTIAI_LLAMA_MAX_RESIDENT_BYTES || 0),
  resourceManager = null,
  now = () => new Date().toISOString()
} = {}) {
  const root = path.resolve(modelsRoot);
  const registryPath = path.join(root, 'registry.json');
  const instances = new Map();
  const loadPromises = new Map();
  const startingInstances = new Set();
  const instanceKey = (id, task) => id + ':' + task;
  const findInstance = (id, tasks) => [...instances.values()].find(item => (!id || item.id === id) && tasks.includes(item.task));

  async function registry() {
    await fs.mkdir(root, { recursive: true, mode: 0o700 });
    try { const value = JSON.parse(await fs.readFile(registryPath, 'utf8')); return Array.isArray(value.models) ? value : { schemaVersion: 1, models: [] }; }
    catch (error) { if (error.code === 'ENOENT') return { schemaVersion: 1, models: [] }; throw new Error('Registro GGUF inválido; arquivo preservado.'); }
  }
  async function saveRegistry(value) {
    const temp = registryPath + '.tmp';
    await fs.writeFile(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
    await fs.rename(temp, registryPath);
  }
  const modelPath = id => path.resolve(root, modelId(id) + '.gguf');

  async function importModel({ sourcePath, id, name, modelVersion = 'imported', quantization } = {}) {
    if (!sourcePath || !String(sourcePath).toLowerCase().endsWith('.gguf')) throw Object.assign(new Error('Selecione um arquivo .gguf local.'), { status: 400 });
    const source = path.resolve(String(sourcePath));
    const stat = await fs.lstat(source);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 24) throw Object.assign(new Error('O arquivo GGUF não é regular ou está incompleto.'), { status: 415 });
    const header = await readHeader(source);
    const fileHash = await sha256(source);
    const key = modelId(id || safeName(name || path.basename(source)));
    const destination = modelPath(key);
    await fs.mkdir(root, { recursive: true, mode: 0o700 });
    const temp = destination + '.' + randomUUID() + '.partial';
    await fs.copyFile(source, temp);
    const copiedHash = await sha256(temp);
    if (copiedHash !== fileHash) { await fs.unlink(temp).catch(() => {}); throw new Error('A cópia do GGUF falhou na verificação SHA-256.'); }
    await fs.rename(temp, destination);
    const inferred = String(quantization || path.basename(source).match(QUANT_RE)?.[1] || '').toUpperCase() || null;
    const data = await registry();
    const previous = data.models.find(item => item.id === key);
    const record = {
      id: key, name: String(name || path.basename(source, path.extname(source))).slice(0, 160),
      modelVersion: String(modelVersion || 'imported').slice(0, 80), file: path.basename(destination),
      sizeBytes: stat.size, sha256: fileHash, quantization: inferred, format: header.format,
      formatVersion: header.formatVersion, tensorCount: header.tensorCount, metadataCount: header.metadataCount,
      revision: Number(previous?.revision || 0) + 1, registeredAt: previous?.registeredAt || now(), updatedAt: now(), status: 'registered'
    };
    const index = data.models.findIndex(item => item.id === key);
    if (index >= 0) data.models[index] = record; else data.models.push(record);
    await saveRegistry(data);
    return record;
  }
  async function importProjector({ modelId: id, sourcePath } = {}) {
    const key = modelId(id);
    if (!sourcePath || !String(sourcePath).toLowerCase().endsWith('.gguf')) throw Object.assign(new Error('Selecione um projetor multimodal GGUF.'), { status: 400 });
    const source = path.resolve(String(sourcePath)), stat = await fs.lstat(source);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 24) throw Object.assign(new Error('Projetor multimodal inválido.'), { status: 415 });
    const header = await readHeader(source), digest = await sha256(source), destination = path.join(root, key + '.mmproj.gguf');
    await fs.mkdir(root, { recursive: true, mode: 0o700 });
    const temp = destination + '.' + randomUUID() + '.partial'; await fs.copyFile(source, temp);
    if (await sha256(temp) !== digest) { await fs.unlink(temp).catch(() => {}); throw new Error('SHA-256 do projetor não confere.'); }
    await fs.rename(temp, destination);
    const data = await registry(), item = data.models.find(entry => entry.id === key);
    if (!item) { await fs.unlink(destination).catch(() => {}); throw Object.assign(new Error('Registre o modelo LLM antes do projetor.'), { status: 404 }); }
    item.projector = { file: path.basename(destination), sizeBytes: stat.size, sha256: digest, formatVersion: header.formatVersion, tensorCount: header.tensorCount, updatedAt: now() };
    item.updatedAt = now(); await saveRegistry(data); return { modelId: key, projector: item.projector };
  }
  async function listModels() {
    const data = await registry();
    const result = [];
    for (const item of data.models) {
      try { const stat = await fs.stat(modelPath(item.id)); result.push({ ...item, installed: true, actualSizeBytes: stat.size, projectorInstalled: Boolean(item.projector && await fs.access(path.join(root, item.projector.file)).then(() => true).catch(() => false)), loaded: [...instances.values()].some(runtime => runtime.id === item.id), loadedTask: [...instances.values()].filter(runtime => runtime.id === item.id).map(runtime => runtime.task) }); }
      catch { result.push({ ...item, installed: false, loaded: [...instances.values()].some(runtime => runtime.id === item.id), loadedTask: [...instances.values()].filter(runtime => runtime.id === item.id).map(runtime => runtime.task) }); }
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
  }
  async function validateModel(id) {
    const key = modelId(id), data = await registry(), item = data.models.find(entry => entry.id === key);
    if (!item) throw Object.assign(new Error('Modelo GGUF não registrado.'), { status: 404 });
    const file = modelPath(key), stat = await fs.stat(file), header = await readHeader(file), digest = await sha256(file);
    const valid = stat.size === item.sizeBytes && digest === item.sha256 && header.formatVersion === item.formatVersion && header.tensorCount === item.tensorCount;
    return { id: key, valid, sizeBytes: stat.size, sha256: digest, expectedSha256: item.sha256, header, quantization: item.quantization, checkedAt: now() };
  }
  async function getRecord(id) {
    const key = modelId(id), data = await registry(), item = data.models.find(entry => entry.id === key);
    if (!item) throw Object.assign(new Error('Modelo GGUF não registrado.'), { status: 404 });
    const validation = await validateModel(key);
    if (!validation.valid) throw Object.assign(new Error('Integridade do modelo GGUF inválida. Reimporte o arquivo antes de executar.'), { status: 409 });
    return { ...item, path: modelPath(key) };
  }
  async function stopInstance(key, { force = false } = {}) {
    const current = instances.get(key); if (!current) return { unloaded: false };
    if (current.inFlight && !force) throw Object.assign(new Error('A instância está atendendo solicitações; aguarde a conclusão antes de descarregar.'), { status: 409 });
    instances.delete(key);
    try { current.child.kill('SIGTERM'); } catch {}
    await Promise.race([current.exited, delay(5000)]);
    if (current.child.exitCode === null && current.child.signalCode === null) {
      try { current.child.kill('SIGKILL'); } catch {}
      await Promise.race([current.exited, delay(1500)]);
    }
    resourceManager?.release(current.reservationId);
    return { unloaded: true, unloadedModelId: current.id, task: current.task, pid: current.child.pid || null, forced: Boolean(force) };
  }
  async function unloadModel({ id, task, force = false } = {}) {
    const targets = [...instances.entries()].filter(([, item]) => (!id || item.id === id) && (!task || item.task === task)), results = [];
    for (const [key] of targets) results.push(await stopInstance(key, { force }));
    return { loaded: instances.size > 0, unloaded: results.filter(item => item.unloaded).length, instances: [...instances.values()].map(item => ({ id: item.id, task: item.task, pid: item.child.pid || null })) };
  }
  async function removeModel({ id } = {}) {
    const key = modelId(id);
    const active = [...instances.values()].filter(item => item.id === key);
    if (active.length) throw Object.assign(new Error('Descarregue todas as instâncias ativas do modelo antes de removê-lo.'), { status: 409, code: 'MODEL_IN_USE' });
    const data = await registry();
    const index = data.models.findIndex(item => item.id === key);
    if (index < 0) throw Object.assign(new Error('Modelo GGUF não registrado.'), { status: 404 });
    const [removed] = data.models.splice(index, 1);
    const filesRemoved = [];
    const target = modelPath(key);
    try { await fs.unlink(target); filesRemoved.push(path.basename(target)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (removed?.projector?.file) {
      const proj = path.resolve(root, path.basename(removed.projector.file));
      if (proj.startsWith(root + path.sep)) {
        try { await fs.unlink(proj); filesRemoved.push(path.basename(proj)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
    }
    await saveRegistry(data);
    return { removed: true, id: key, filesRemoved };
  }
  async function refreshInstanceTelemetry(instance) {
    const rss = await readProcessRss(instance.child?.pid);
    instance.processRssBytes = rss.bytes;
    instance.measurementSource = rss.source;
    if (resourceManager) {
      resourceManager.reconcile(instance.reservationId, {
        allocatedBytes: null,
        reservedBytes: null,
        processRssBytes: rss.bytes,
        device: instance.device,
        source: rss.source
      });
    }
    return rss;
  }
  async function loadModel({ id, contextSize = 4096, gpuLayers = 'auto', device = 'auto', task = 'chat' } = {}) {
    task = ['chat', 'vision', 'embeddings'].includes(task) ? task : 'chat';
    const safeId = modelId(id);
    const key = instanceKey(safeId, task), existing = instances.get(key);
    if (existing) { existing.lastUsedAt = now(); return { loaded: true, model: existing.id, task, baseUrl: existing.baseUrl, alreadyLoaded: true }; }
    if (loadPromises.has(key)) return loadPromises.get(key);
    const limit = Math.max(1, Math.min(8, Number(maxInstances) || 3));
    // Reserve the slot synchronously before any await so concurrent loads cannot exceed maxInstances.
    if (instances.size + startingInstances.size >= limit) {
      throw Object.assign(new Error('Limite de runtimes residentes atingido (' + limit + '). Descarregue uma instância ou aumente MULTIAI_LLAMA_MAX_INSTANCES após verificar a memória disponível.'), { status: 429 });
    }
    startingInstances.add(key);
    const pending = (async () => {
      let reservationId = null;
      let child = null;
      let registered = false;
      try {
        const item = await getRecord(safeId);
        if (task === 'vision' && !item.projector) throw Object.assign(new Error('Importe um projetor multimodal GGUF antes de carregar visão.'), { status: 409 });
        if (task === 'vision' && await sha256(path.join(root, item.projector.file)) !== item.projector.sha256) throw Object.assign(new Error('Integridade SHA-256 do projetor multimodal inválida.'), { status: 409 });
        const modelStat = await fs.stat(item.path);
        const projectorBytes = task === 'vision' ? (await fs.stat(path.join(root, item.projector.file)).then(s => s.size).catch(() => Number(item.projector?.sizeBytes || 0))) : 0;
        const rawEstimate = modelStat.size + projectorBytes;
        const hasEstimate = Number.isSafeInteger(rawEstimate) && rawEstimate > 0;
        const estimatedModelBytes = hasEstimate ? rawEstimate : null;
        const residentBytes = [...instances.values()].reduce((total, instance) => total + Number(instance.estimatedModelBytes || 0), 0);
        if (Number(maxResidentBytes) > 0 && hasEstimate && residentBytes + rawEstimate > Number(maxResidentBytes)) {
          throw Object.assign(new Error('Orçamento estimado de modelos GGUF residentes excedido. Descarregue uma instância ou ajuste MULTIAI_LLAMA_MAX_RESIDENT_BYTES.'), { status: 429, code: 'MODEL_MEMORY_BUDGET_EXCEEDED' });
        }
        const normalizedDevice = String(device || 'auto').toLowerCase();
        const targetDevice = normalizedDevice === 'cpu' || Number(gpuLayers) === 0
          ? 'cpu'
          : normalizedDevice === 'mps' ? 'mps' : 'gpu';
        reservationId = 'llama.cpp:' + key;
        if (resourceManager) {
          await resourceManager.reserve({
            id: reservationId,
            runtime: 'llama.cpp',
            modelId: item.id,
            device: targetDevice,
            estimatedBytes: estimatedModelBytes,
            estimationStatus: hasEstimate ? 'file-size' : 'unavailable',
            metadata: { task, projectorIncluded: task === 'vision', gpuLayers }
          });
        }
        const port = await freePort();
        const args = ['--model', item.path, '--host', '127.0.0.1', '--port', String(port), '--ctx-size', String(Math.max(512, Math.min(131072, Number(contextSize) || 4096)))];
        args.push('--n-gpu-layers', targetDevice === 'cpu' ? '0' : (gpuLayers === 'auto' ? 'auto' : String(Math.max(0, Math.min(999, Number(gpuLayers) || 0)))));
        if (task === 'vision') args.push('--mmproj', path.join(root, item.projector.file));
        if (task === 'embeddings') args.push('--embedding', '--pooling', 'mean');
        child = spawnImpl(executable, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
        let stderr = '', spawnError = '';
        child.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-4000); });
        child.once('error', error => { spawnError = error.message || String(error); });
        const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
        const baseUrl = 'http://127.0.0.1:' + port, started = Date.now();
        let ready = false;
        while (Date.now() - started < readinessTimeoutMs) {
          if (spawnError || child.exitCode !== null || child.signalCode) break;
          try { const response = await fetchImpl(baseUrl + '/health', { signal: AbortSignal.timeout(1200) }); if (response.ok) { ready = true; break; } } catch {}
          await delay(100);
        }
        if (!ready) {
          throw Object.assign(new Error(spawnError || stderr || 'llama-server não iniciou. Configure MULTIAI_LLAMA_SERVER_PATH com um executável llama-server compatível.'), { status: 503 });
        }
        const rss = await readProcessRss(child.pid);
        const processRssBytes = rss.bytes;
        if (resourceManager) {
          resourceManager.reconcile(reservationId, {
            allocatedBytes: null,
            reservedBytes: null,
            processRssBytes,
            device: targetDevice,
            source: rss.source
          });
        }
        const instance = { id: item.id, task, device: targetDevice, child, exited, baseUrl, estimatedModelBytes, processRssBytes, measurementSource: rss.source, reservationId, startedAt: now(), lastUsedAt: now(), inFlight: 0 };
        instances.set(key, instance);
        registered = true;
        child.once('exit', () => {
          if (instances.get(key)?.child === child) instances.delete(key);
          resourceManager?.release(reservationId);
        });
        return { loaded: true, model: item.id, task, device: targetDevice, baseUrl, pid: child.pid || null, quantization: item.quantization, estimatedModelBytes, processRssBytes, measurementSource: rss.source, alreadyLoaded: false };
      } catch (error) {
        if (!registered) {
          if (child && child.exitCode === null && !child.signalCode) {
            try { child.kill('SIGTERM'); } catch {}
          }
          if (reservationId) resourceManager?.release(reservationId);
        }
        throw error;
      }
    })();
    loadPromises.set(key, pending);
    try { return await pending; }
    finally {
      startingInstances.delete(key);
      if (loadPromises.get(key) === pending) loadPromises.delete(key);
    }
  }
  async function chat({ messages, temperature = 0.7, maxTokens = 512, model, tools, toolChoice, signal } = {}) {
    if (!Array.isArray(messages) || !messages.length || messages.length > 128) throw Object.assign(new Error('Informe uma lista válida de mensagens.'), { status: 400 });
    if (tools !== undefined && (!Array.isArray(tools) || tools.length > 64 || tools.some(tool => !tool || tool.type !== 'function' || typeof tool.function?.name !== 'string' || !tool.function.parameters || typeof tool.function.parameters !== 'object'))) throw Object.assign(new Error('Definições de ferramentas locais inválidas.'), { status: 400 });
    if (toolChoice !== undefined && !['auto','none','required'].includes(toolChoice) && !(toolChoice && typeof toolChoice === 'object' && typeof toolChoice.function?.name === 'string')) throw Object.assign(new Error('Seleção de ferramenta local inválida.'), { status: 400 });
    let imageCount = 0;
    const normalized = messages.map(item => {
      const role = ['system', 'user', 'assistant', 'tool'].includes(item?.role) ? item.role : null;
      if (!role) throw Object.assign(new Error('Papel de mensagem inválido.'), { status: 400 });
      if (role === 'tool' && (typeof item.tool_call_id !== 'string' || !item.tool_call_id || item.tool_call_id.length > 256)) throw Object.assign(new Error('Mensagem de resultado de ferramenta sem tool_call_id válido.'), { status: 400 });
      if (role === 'assistant' && item.tool_calls !== undefined && (!Array.isArray(item.tool_calls) || item.tool_calls.length > 8)) throw Object.assign(new Error('Chamadas de ferramenta locais inválidas.'), { status: 400 });
      let content = item.content;
      if (content == null && role === 'assistant' && Array.isArray(item.tool_calls)) content = '';
      if (typeof content === 'string') { if (content.length > 200000) throw Object.assign(new Error('Mensagem excede o limite.'), { status: 413 }); }
      else if (Array.isArray(content)) {
        if (content.length > 12) throw Object.assign(new Error('Partes multimodais demais na mensagem.'), { status: 400 });
        content = content.map(part => {
          if (part?.type === 'text' && typeof part.text === 'string' && part.text.length <= 200000) return { type: 'text', text: part.text };
          if (part?.type === 'image_url' && typeof part.image_url?.url === 'string') {
            const url = part.image_url.url;
            if (!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(url) || url.length > 14 * 1024 * 1024) throw Object.assign(new Error('Imagem inválida ou acima de 10 MB.'), { status: 400 });
            imageCount++; return { type: 'image_url', image_url: { url, detail: part.image_url.detail === 'low' ? 'low' : 'high' } };
          }
          throw Object.assign(new Error('Parte multimodal não suportada.'), { status: 400 });
        });
      } else throw Object.assign(new Error('Conteúdo de mensagem inválido.'), { status: 400 });
      const message = { role, content };
      if (role === 'tool') message.tool_call_id = item.tool_call_id;
      if (role === 'assistant' && Array.isArray(item.tool_calls)) message.tool_calls = item.tool_calls;
      if (role === 'assistant' && typeof item.name === 'string') message.name = item.name.slice(0, 128);
      return message;
    });
    const loaded = findInstance(model, imageCount ? ['vision'] : ['chat', 'vision']);
    if (!loaded) throw Object.assign(new Error(imageCount ? 'Nenhum runtime GGUF de visão está carregado para este modelo.' : 'Nenhum modelo GGUF está carregado para a tarefa solicitada.'), { status: 409 });
    loaded.inFlight++; loaded.lastUsedAt = now();
    try {
    const response = await fetchImpl(loaded.baseUrl + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ model: loaded.id, messages: normalized, ...(tools ? { tools, tool_choice: toolChoice || 'auto' } : {}), temperature: Math.max(0, Math.min(2, Number(temperature) || 0)), max_tokens: Math.max(1, Math.min(8192, Number(maxTokens) || 512)) }), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10 * 60 * 1000)]) : AbortSignal.timeout(10 * 60 * 1000) });
    if (!response.ok) throw Object.assign(new Error('Inferência local falhou (HTTP ' + response.status + ').'), { status: 502 });
    await refreshInstanceTelemetry(loaded).catch(() => {});
    return await response.json();
    } finally { loaded.inFlight = Math.max(0, loaded.inFlight - 1); }
  }
  async function embeddings({ input, model } = {}) {
    const loaded = findInstance(model, ['embeddings']);
    if (!loaded) throw Object.assign(new Error('Carregue um modelo GGUF compatível em modo embeddings.'), { status: 409 });
    const values = Array.isArray(input) ? input : [input];
    if (!values.length || values.length > 128 || values.some(value => typeof value !== 'string' || !value.trim() || value.length > 24000)) throw Object.assign(new Error('Entrada de embeddings inválida (máximo de 128 textos).'), { status: 400 });
    loaded.inFlight++; loaded.lastUsedAt = now();
    try {
    const response = await fetchImpl(loaded.baseUrl + '/v1/embeddings', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ model: loaded.id, input: values }), signal: AbortSignal.timeout(180000) });
    if (!response.ok) throw Object.assign(new Error('Geração local de embeddings falhou (HTTP ' + response.status + ').'), { status: 502 });
    const data = await response.json(), rows = (data.data || []).sort((a, b) => (a.index || 0) - (b.index || 0));
    if (rows.length !== values.length || rows.some(row => !Array.isArray(row.embedding) || !row.embedding.length || row.embedding.some(value => !Number.isFinite(value)))) throw Object.assign(new Error('O modelo não retornou vetores de embedding válidos.'), { status: 502 });
    await refreshInstanceTelemetry(loaded).catch(() => {});
    return data;
    } finally { loaded.inFlight = Math.max(0, loaded.inFlight - 1); }
  }
  async function status() {
    let binary = false;
    try {
      const child = spawnImpl(executable, ['--version'], { stdio: 'ignore', windowsHide: true });
      binary = await new Promise(resolve => {
        const timer = setTimeout(() => { child.kill(); resolve(false); }, 3000);
        child.once('error', () => { clearTimeout(timer); resolve(false); });
        child.once('exit', code => { clearTimeout(timer); resolve(code === 0); });
      });
    } catch {}
    for (const item of instances.values()) {
      await refreshInstanceTelemetry(item).catch(() => {});
    }
    const resident = [...instances.values()].map(item => ({ id: item.id, task: item.task, device: item.device, pid: item.child.pid || null, baseUrl: item.baseUrl, estimatedModelBytes: item.estimatedModelBytes, processRssBytes: item.processRssBytes ?? null, measurementSource: item.measurementSource || 'unavailable', startedAt: item.startedAt, lastUsedAt: item.lastUsedAt, inFlight: item.inFlight }));
    return { engine: 'llama.cpp', resourceManager: resourceManager ? await resourceManager.snapshot() : null, executable, executableAvailable: binary, modelsRoot: root, maxInstances: Math.max(1, Math.min(8, Number(maxInstances) || 3)), maxResidentBytes: Math.max(0, Number(maxResidentBytes) || 0), estimatedResidentBytes: resident.reduce((total, item) => total + Number(item.estimatedModelBytes || 0), 0), instances: resident, loaded: resident[0] || null, ready: resident.length > 0, capabilities: { chat: true, vision: true, embeddings: true, audio: false } };
  }
  process.once('exit', () => { for (const item of instances.values()) if (item.child.exitCode === null) { try { item.child.kill('SIGTERM'); } catch {} } });
  return { importModel, importProjector, listModels, validateModel, loadModel, unloadModel, removeModel, chat, embeddings, status };
}

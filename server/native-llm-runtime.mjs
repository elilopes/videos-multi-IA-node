import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn as nodeSpawn } from 'node:child_process';
import net from 'node:net';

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
  now = () => new Date().toISOString()
} = {}) {
  const root = path.resolve(modelsRoot);
  const registryPath = path.join(root, 'registry.json');
  let loaded = null;
  let loadPromise = null;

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
      try { const stat = await fs.stat(modelPath(item.id)); result.push({ ...item, installed: true, actualSizeBytes: stat.size, projectorInstalled: Boolean(item.projector && await fs.access(path.join(root, item.projector.file)).then(() => true).catch(() => false)), loaded: loaded?.id === item.id, loadedTask: loaded?.id === item.id ? loaded.task : null }); }
      catch { result.push({ ...item, installed: false, loaded: loaded?.id === item.id }); }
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
  async function unloadModel() {
    if (!loaded) return { loaded: false };
    const current = loaded; loaded = null; current.child.kill('SIGTERM');
    await Promise.race([current.exited, delay(5000)]);
    if (current.child.exitCode === null && current.child.signalCode === null) current.child.kill('SIGKILL');
    return { loaded: false, unloadedModelId: current.id };
  }
  async function loadModel({ id, contextSize = 4096, gpuLayers = 'auto', task = 'chat' } = {}) {
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      const item = await getRecord(id);
      task = ['chat', 'vision', 'embeddings'].includes(task) ? task : 'chat';
      if (task === 'vision' && !item.projector) throw Object.assign(new Error('Importe um projetor multimodal GGUF antes de carregar visão.'), { status: 409 });
      if (task === 'vision' && await sha256(path.join(root, item.projector.file)) !== item.projector.sha256) throw Object.assign(new Error('Integridade SHA-256 do projetor multimodal inválida.'), { status: 409 });
      if (loaded?.id === item.id && loaded.task === task) return { loaded: true, model: item.id, task, baseUrl: loaded.baseUrl, alreadyLoaded: true };
      await unloadModel();
      const port = await freePort();
      const args = ['--model', item.path, '--host', '127.0.0.1', '--port', String(port), '--ctx-size', String(Math.max(512, Math.min(131072, Number(contextSize) || 4096)))];
      args.push('--n-gpu-layers', gpuLayers === 'auto' ? 'auto' : String(Math.max(0, Math.min(999, Number(gpuLayers) || 0))));
      if (task === 'vision') args.push('--mmproj', path.join(root, item.projector.file));
      if (task === 'embeddings') args.push('--embedding', '--pooling', 'mean');
      const child = spawnImpl(executable, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
      let stderr = '', spawnError = '';
      child.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-4000); });
      child.once('error', error => { spawnError = error.message || String(error); });
      const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
      const baseUrl = 'http://127.0.0.1:' + port, started = Date.now();
      let ready = false;
      while (Date.now() - started < readinessTimeoutMs) {
        if (spawnError || child.exitCode !== null || child.signalCode) break;
        try { const response = await fetchImpl(baseUrl + '/health', { signal: AbortSignal.timeout(1200) }); if (response.ok) { ready = true; break; } } catch {}
        await delay(250);
      }
      if (!ready) { child.kill('SIGTERM'); throw Object.assign(new Error(spawnError || stderr || 'llama-server não iniciou. Configure MULTIAI_LLAMA_SERVER_PATH com um executável llama-server compatível.'), { status: 503 }); }
      loaded = { id: item.id, task, child, exited, baseUrl, startedAt: now() };
      child.once('exit', () => { if (loaded?.child === child) loaded = null; });
      return { loaded: true, model: item.id, task, baseUrl, quantization: item.quantization, alreadyLoaded: false };
    })();
    try { return await loadPromise; } finally { loadPromise = null; }
  }
  async function chat({ messages, temperature = 0.7, maxTokens = 512, model } = {}) {
    if (!loaded) throw Object.assign(new Error('Nenhum modelo GGUF está carregado.'), { status: 409 });
    if (loaded.task === 'embeddings') throw Object.assign(new Error('O modelo está carregado no modo embeddings.'), { status: 409 });
    if (model && model !== loaded.id) throw Object.assign(new Error('O modelo solicitado não é o modelo atualmente carregado.'), { status: 409 });
    if (!Array.isArray(messages) || !messages.length || messages.length > 128) throw Object.assign(new Error('Informe uma lista válida de mensagens.'), { status: 400 });
    let imageCount = 0;
    const normalized = messages.map(item => {
      const role = ['system', 'user', 'assistant'].includes(item?.role) ? item.role : null;
      if (!role) throw Object.assign(new Error('Papel de mensagem inválido.'), { status: 400 });
      let content = item.content;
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
      return { role, content };
    });
    if (imageCount && loaded.task !== 'vision') throw Object.assign(new Error('Carregue o modelo com projetor multimodal no modo visão.'), { status: 409 });
    const response = await fetchImpl(loaded.baseUrl + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ model: loaded.id, messages: normalized, temperature: Math.max(0, Math.min(2, Number(temperature) || 0)), max_tokens: Math.max(1, Math.min(8192, Number(maxTokens) || 512)) }), signal: AbortSignal.timeout(10 * 60 * 1000) });
    if (!response.ok) throw Object.assign(new Error('Inferência local falhou (HTTP ' + response.status + ').'), { status: 502 });
    return response.json();
  }
  async function embeddings({ input, model } = {}) {
    if (!loaded || loaded.task !== 'embeddings') throw Object.assign(new Error('Carregue um modelo GGUF compatível em modo embeddings.'), { status: 409 });
    if (model && model !== loaded.id) throw Object.assign(new Error('O modelo solicitado não está carregado.'), { status: 409 });
    const values = Array.isArray(input) ? input : [input];
    if (!values.length || values.length > 128 || values.some(value => typeof value !== 'string' || !value.trim() || value.length > 24000)) throw Object.assign(new Error('Entrada de embeddings inválida (máximo de 128 textos).'), { status: 400 });
    const response = await fetchImpl(loaded.baseUrl + '/v1/embeddings', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ model: loaded.id, input: values }), signal: AbortSignal.timeout(180000) });
    if (!response.ok) throw Object.assign(new Error('Geração local de embeddings falhou (HTTP ' + response.status + ').'), { status: 502 });
    const data = await response.json(), rows = (data.data || []).sort((a, b) => (a.index || 0) - (b.index || 0));
    if (rows.length !== values.length || rows.some(row => !Array.isArray(row.embedding) || !row.embedding.length || row.embedding.some(value => !Number.isFinite(value)))) throw Object.assign(new Error('O modelo não retornou vetores de embedding válidos.'), { status: 502 });
    return data;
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
    return { engine: 'llama.cpp', executable, executableAvailable: binary, modelsRoot: root, models: await listModels(), loaded: loaded ? { id: loaded.id, task: loaded.task, baseUrl: loaded.baseUrl, startedAt: loaded.startedAt } : null, ready: Boolean(loaded), capabilities: { chat: true, vision: true, embeddings: true, audio: false } };
  }
  process.once('exit', () => { if (loaded && loaded.child.exitCode === null) loaded.child.kill('SIGTERM'); });
  return { importModel, importProjector, listModels, validateModel, loadModel, unloadModel, chat, embeddings, status };
}

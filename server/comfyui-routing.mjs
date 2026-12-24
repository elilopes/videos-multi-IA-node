import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = path.resolve(process.env.MULTIAI_COMFYUI_ROUTING_CONFIG || path.join(ROOT, 'data', 'comfyui-routing.json'));
const ROUTE_STATE_PATH = path.join(path.dirname(CONFIG_PATH), 'comfyui-routing-state.json');
const INTERNAL_URL = process.env.MULTIAI_COMFYUI_INTERNAL_URL || 'http://127.0.0.1:8189';
const DEFAULT_CONFIG = Object.freeze({
  primaryRuntime: 'internal',
  internalEnabled: true,
  externalFallbackEnabled: false,
  externalPrimary: false,
  internalAutoStartEnabled: false,
  externalUrl: process.env.MULTIAI_COMFYUI_EXTERNAL_URL || 'http://127.0.0.1:8188',
  pythonExecutable: process.env.MULTIAI_COMFYUI_PYTHON || '',
});

function validateBaseUrl(value, { allowRemote = false } = {}) {
  const url = new URL(String(value || '').trim());
  const loopback = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname.toLowerCase());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
      url.pathname.split('/').some(part => part === '.' || part === '..') ||
      (url.protocol === 'http:' && !loopback) ||
      (url.protocol === 'https:' && !loopback && !allowRemote)) {
    throw Object.assign(new Error('URL do ComfyUI inválida. Use HTTP em localhost; servidores remotos exigem HTTPS e MULTIAI_COMFYUI_ALLOW_REMOTE=true.'), { status: 400 });
  }
  return url.origin + url.pathname.replace(/\/+$/, '');
}

async function readConfig() {
  try {
    const saved = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
    return { ...DEFAULT_CONFIG, ...saved, primaryRuntime: 'internal' };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { ...DEFAULT_CONFIG };
  }
}

async function writeConfig(config) {
  await fs.mkdir(path.dirname(CONFIG_PATH), { recursive: true, mode: 0o700 });
  const temp = CONFIG_PATH + '.tmp';
  await fs.writeFile(temp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  await fs.rename(temp, CONFIG_PATH);
  return config;
}

async function isReady(baseUrl) {
  try {
    const response = await fetch(validateBaseUrl(baseUrl, { allowRemote: process.env.MULTIAI_COMFYUI_ALLOW_REMOTE === 'true' }) + '/system_stats', { signal: AbortSignal.timeout(1800) });
    if (!response.ok) return false;
    const payload = await response.json();
    return Boolean(payload && typeof payload === 'object' && payload.system && Array.isArray(payload.devices));
  } catch { return false; }
}

const promptRoutes = new Map();
const outputRoutes = new Map();
let routeStateLoadPromise = null;
let routeStateWritePromise = Promise.resolve();
let routeStateWriteCounter = 0;
let lastSubmittedEndpoint = '';

async function loadRouteState() {
  if (routeStateLoadPromise) return routeStateLoadPromise;
  routeStateLoadPromise = (async () => {
    try {
      const saved = JSON.parse(await fs.readFile(ROUTE_STATE_PATH, 'utf8'));
      const now = Date.now();
      for (const [id, item] of Object.entries(saved.promptRoutes || {})) {
        if (item?.endpoint && Number(item.expiresAt) > now) promptRoutes.set(id, item);
      }
      for (const [key, item] of Object.entries(saved.outputRoutes || {})) {
        if (item?.endpoint && Number(item.expiresAt) > now) outputRoutes.set(key, item);
      }
      lastSubmittedEndpoint = typeof saved.lastSubmittedEndpoint === 'string' ? saved.lastSubmittedEndpoint : '';
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  })();
  return routeStateLoadPromise;
}

async function saveRouteState() {
  const now = Date.now();
  const expiresAt = now + 24 * 60 * 60 * 1000;
  for (const [id, item] of promptRoutes) if (item.expiresAt <= now) promptRoutes.delete(id);
  for (const [key, item] of outputRoutes) if (item.expiresAt <= now) outputRoutes.delete(key);
  while (promptRoutes.size > 500) promptRoutes.delete(promptRoutes.keys().next().value);
  while (outputRoutes.size > 2000) outputRoutes.delete(outputRoutes.keys().next().value);
  const toObject = map => Object.fromEntries([...map].map(([key, item]) => [key, { ...item, expiresAt: Math.min(item.expiresAt || expiresAt, expiresAt) }]));
  const snapshot = JSON.stringify({
    promptRoutes: toObject(promptRoutes),
    outputRoutes: toObject(outputRoutes),
    lastSubmittedEndpoint
  }, null, 2) + '\n';
  const operation = routeStateWritePromise.then(async () => {
    await fs.mkdir(path.dirname(ROUTE_STATE_PATH), { recursive: true, mode: 0o700 });
    const temp = ROUTE_STATE_PATH + '.' + process.pid + '.' + (++routeStateWriteCounter) + '.tmp';
    try {
      await fs.writeFile(temp, snapshot, { mode: 0o600 });
      await fs.rename(temp, ROUTE_STATE_PATH);
    } finally { await fs.unlink(temp).catch(() => {}); }
  });
  routeStateWritePromise = operation.catch(() => {});
  await operation;
}

function outputRouteKey(filename, subfolder = '') {
  return String(subfolder || '').replace(/\\/g, '/') + '/' + String(filename || '').replace(/\\/g, '/');
}

export function createComfyUIRouting({ getInternalStatus } = {}) {
  async function getSettings() {
    const config = await readConfig();
    const internalStatus = typeof getInternalStatus === 'function' ? await getInternalStatus().catch(() => null) : null;
    const internalReady = Boolean(internalStatus?.installed && (internalStatus?.apiResponding || internalStatus?.phase === 'running'));
    const externalDetected = Boolean(config.externalUrl) && await isReady(config.externalUrl);
    const externalReady = config.externalFallbackEnabled && externalDetected;
    return {
      ...config,
      internalUrl: INTERNAL_URL,
      internalReady,
      externalDetected,
      externalReady: externalDetected && (config.externalFallbackEnabled || config.externalPrimary),
      externalPrimaryReady: config.externalPrimary && externalDetected,
      internalAutoStartEnabled: Boolean(config.internalAutoStartEnabled),
      externalPrimary: Boolean(config.externalPrimary),
      activeRuntime: config.externalPrimary && externalDetected ? 'external-primary' : (internalReady ? 'internal' : (externalReady ? 'external-fallback' : 'unavailable')),
      fallbackAvailable: externalReady
    };
  }

  async function updateSettings(input = {}) {
    const current = await readConfig();
    const next = {
      ...current,
      internalEnabled: input.internalEnabled === undefined ? current.internalEnabled : Boolean(input.internalEnabled),
      externalFallbackEnabled: input.externalFallbackEnabled === undefined ? current.externalFallbackEnabled : Boolean(input.externalFallbackEnabled),
      externalPrimary: input.externalPrimary === undefined ? Boolean(current.externalPrimary) : Boolean(input.externalPrimary),
      internalAutoStartEnabled: input.internalAutoStartEnabled === undefined ? Boolean(current.internalAutoStartEnabled) : Boolean(input.internalAutoStartEnabled),
      pythonExecutable: input.pythonExecutable === undefined ? String(current.pythonExecutable || '') : String(input.pythonExecutable || '').trim(),
    };
    if (next.pythonExecutable.length > 1024 || /[\r\n\0]/.test(next.pythonExecutable)) throw Object.assign(new Error('Caminho do interpretador Python inválido.'), { status: 400 });
    if (input.externalUrl !== undefined) next.externalUrl = input.externalUrl ? validateBaseUrl(input.externalUrl, { allowRemote: process.env.MULTIAI_COMFYUI_ALLOW_REMOTE === 'true' }) : '';
    if (!next.internalEnabled) throw Object.assign(new Error('O runtime interno é o mecanismo principal e não pode ser desativado nesta versão.'), { status: 400 });
    if ((next.externalFallbackEnabled || next.externalPrimary) && !next.externalUrl) throw Object.assign(new Error('Informe o endereço do ComfyUI externo antes de ativar seu uso.'), { status: 400 });
    await writeConfig(next);
    return getSettings();
  }

  async function rememberPrompt(promptId, endpoint) {
    if (!promptId || typeof promptId !== 'string') return;
    await loadRouteState();
    const base = validateBaseUrl(endpoint, { allowRemote: process.env.MULTIAI_COMFYUI_ALLOW_REMOTE === 'true' });
    promptRoutes.set(promptId, { endpoint: base, expiresAt: Date.now() + 24 * 60 * 60 * 1000 });
    lastSubmittedEndpoint = base;
    await saveRouteState();
  }

  async function rememberHistory(promptId, endpoint, responseBody) {
    await loadRouteState();
    const base = validateBaseUrl(endpoint, { allowRemote: process.env.MULTIAI_COMFYUI_ALLOW_REMOTE === 'true' });
    let parsed;
    try { parsed = JSON.parse(String(responseBody || '')); } catch { return; }
    const root = parsed?.[promptId] || parsed;
    const visit = value => {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) { for (const item of value) visit(item); return; }
      if (typeof value.filename === 'string' && value.filename) {
        outputRoutes.set(outputRouteKey(value.filename, value.subfolder), { endpoint: base, expiresAt: Date.now() + 24 * 60 * 60 * 1000 });
      }
      for (const child of Object.values(value)) visit(child);
    };
    visit(root);
    const current = promptRoutes.get(promptId);
    if (current) promptRoutes.set(promptId, { ...current, expiresAt: Date.now() + 24 * 60 * 60 * 1000 });
    await saveRouteState();
  }

  async function resolveEndpoint(explicitUrl = '', requestPath = '') {
    if (explicitUrl) return validateBaseUrl(explicitUrl, { allowRemote: process.env.MULTIAI_COMFYUI_ALLOW_REMOTE === 'true' });
    await loadRouteState();
    let parsedPath;
    try { parsedPath = new URL(requestPath || '/', 'http://multiai.local'); } catch { parsedPath = new URL('/', 'http://multiai.local'); }
    const historyMatch = parsedPath.pathname.match(/^\/(?:api\/)?history\/([^/]+)$/);
    if (historyMatch) {
      let promptId = historyMatch[1];
      try { promptId = decodeURIComponent(promptId); } catch {}
      const pinned = promptRoutes.get(promptId);
      if (pinned?.expiresAt > Date.now()) return pinned.endpoint;
    }
    if (parsedPath.pathname === '/view' || parsedPath.pathname === '/api/view') {
      const filename = parsedPath.searchParams.get('filename') || '';
      const subfolder = parsedPath.searchParams.get('subfolder') || '';
      const pinned = outputRoutes.get(outputRouteKey(filename, subfolder));
      if (pinned?.expiresAt > Date.now()) return pinned.endpoint;
    }
    if (['/queue', '/interrupt', '/free', '/api/queue', '/api/interrupt', '/api/free'].includes(parsedPath.pathname) && lastSubmittedEndpoint) return lastSubmittedEndpoint;
    const settings = await getSettings();
    if (settings.externalPrimary && settings.externalDetected) return validateBaseUrl(settings.externalUrl, { allowRemote: process.env.MULTIAI_COMFYUI_ALLOW_REMOTE === 'true' });
    if (settings.internalReady) return settings.internalUrl;
    if (settings.externalFallbackEnabled && settings.externalDetected) return validateBaseUrl(settings.externalUrl, { allowRemote: process.env.MULTIAI_COMFYUI_ALLOW_REMOTE === 'true' });
    throw Object.assign(new Error('Runtime ComfyUI interno indisponível. O fallback externo está desativado ou não respondeu; a geração não foi reenviada.'), { status: 503, code: 'COMFYUI_RUNTIME_UNAVAILABLE' });
  }

  return { getSettings, updateSettings, resolveEndpoint, rememberPrompt, rememberHistory };
}

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = path.resolve(process.env.MULTIAI_COMFYUI_ROUTING_CONFIG || path.join(ROOT, 'data', 'comfyui-routing.json'));
const INTERNAL_URL = process.env.MULTIAI_COMFYUI_INTERNAL_URL || 'http://127.0.0.1:8188';
const DEFAULT_CONFIG = Object.freeze({
  primaryRuntime: 'internal',
  internalEnabled: true,
  externalFallbackEnabled: false,
  externalUrl: '',
  detectExternalAutomatically: true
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
    return response.ok;
  } catch { return false; }
}

export function createComfyUIRouting({ getInternalStatus } = {}) {
  async function getSettings() {
    const config = await readConfig();
    const internalStatus = typeof getInternalStatus === 'function' ? await getInternalStatus().catch(() => null) : null;
    const internalReady = Boolean(internalStatus?.apiResponding || internalStatus?.phase === 'running') || await isReady(INTERNAL_URL);
    const externalReady = config.externalFallbackEnabled && Boolean(config.externalUrl) && await isReady(config.externalUrl);
    return {
      ...config,
      internalUrl: INTERNAL_URL,
      internalReady,
      externalReady,
      activeRuntime: internalReady ? 'internal' : (externalReady ? 'external-fallback' : 'unavailable'),
      fallbackAvailable: externalReady
    };
  }

  async function updateSettings(input = {}) {
    const current = await readConfig();
    const next = {
      ...current,
      internalEnabled: input.internalEnabled === undefined ? current.internalEnabled : Boolean(input.internalEnabled),
      externalFallbackEnabled: input.externalFallbackEnabled === undefined ? current.externalFallbackEnabled : Boolean(input.externalFallbackEnabled),
      detectExternalAutomatically: input.detectExternalAutomatically === undefined ? current.detectExternalAutomatically : Boolean(input.detectExternalAutomatically)
    };
    if (input.externalUrl !== undefined) next.externalUrl = input.externalUrl ? validateBaseUrl(input.externalUrl, { allowRemote: process.env.MULTIAI_COMFYUI_ALLOW_REMOTE === 'true' }) : '';
    if (!next.internalEnabled) throw Object.assign(new Error('O runtime interno é o mecanismo principal e não pode ser desativado nesta versão.'), { status: 400 });
    if (next.externalFallbackEnabled && !next.externalUrl) throw Object.assign(new Error('Informe o endereço do ComfyUI externo antes de ativar o fallback.'), { status: 400 });
    await writeConfig(next);
    return getSettings();
  }

  async function resolveEndpoint(explicitUrl = '') {
    if (explicitUrl) return validateBaseUrl(explicitUrl, { allowRemote: process.env.MULTIAI_COMFYUI_ALLOW_REMOTE === 'true' });
    const settings = await getSettings();
    if (settings.internalReady) return settings.internalUrl;
    if (settings.externalFallbackEnabled && settings.externalReady) return validateBaseUrl(settings.externalUrl, { allowRemote: process.env.MULTIAI_COMFYUI_ALLOW_REMOTE === 'true' });
    throw Object.assign(new Error('Runtime ComfyUI interno indisponível. O fallback externo está desativado ou não respondeu; a geração não foi reenviada.'), { status: 503, code: 'COMFYUI_RUNTIME_UNAVAILABLE' });
  }

  return { getSettings, updateSettings, resolveEndpoint };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('ComfyUI routing keeps internal runtime primary and external fallback opt-in', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'multiai-comfy-routing-'));
  const previousPath = process.env.MULTIAI_COMFYUI_ROUTING_CONFIG;
  const previousUrl = process.env.MULTIAI_COMFYUI_INTERNAL_URL;
  process.env.MULTIAI_COMFYUI_ROUTING_CONFIG = path.join(temp, 'routing.json');
  process.env.MULTIAI_COMFYUI_INTERNAL_URL = 'http://127.0.0.1:8189';
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => ({ ok: String(url).startsWith('http://127.0.0.1:8190/'), json: async () => ({ system: {}, devices: [] }) });
  try {
    const { createComfyUIRouting } = await import('./comfyui-routing.mjs?test=' + Date.now());
    let internalInstalled = false;
    const routing = createComfyUIRouting({ getInternalStatus: async () => ({ installed: internalInstalled, apiResponding: internalInstalled, phase: internalInstalled ? 'running' : 'stopped' }) });
    const defaults = await routing.getSettings();
    assert.equal(defaults.primaryRuntime, 'internal');
    assert.equal(defaults.internalEnabled, true);
    assert.equal(defaults.externalFallbackEnabled, false);
    await assert.rejects(() => routing.resolveEndpoint(), /fallback externo está desativado/);
    const configured = await routing.updateSettings({ externalUrl: 'http://127.0.0.1:8190', externalFallbackEnabled: true });
    assert.equal(configured.activeRuntime, 'external-fallback');
    assert.equal(await routing.resolveEndpoint(), 'http://127.0.0.1:8190');
    const externalPrimary = await routing.updateSettings({ externalPrimary: true, internalAutoStartEnabled: true });
    assert.equal(externalPrimary.externalPrimary, true);
    assert.equal(externalPrimary.internalAutoStartEnabled, true);
    assert.equal(externalPrimary.activeRuntime, 'external-primary');
    assert.equal(await routing.resolveEndpoint(), 'http://127.0.0.1:8190');
    await routing.updateSettings({ externalPrimary: false, internalAutoStartEnabled: false });
    await routing.rememberPrompt('job-external-1', 'http://127.0.0.1:8190');
    await routing.rememberHistory('job-external-1', 'http://127.0.0.1:8190', JSON.stringify({
      'job-external-1': { outputs: { '7': { images: [{ filename: 'frame-0001.png', subfolder: 'ComfyUI' }] } } }
    }));
    internalInstalled = true;
    const internalPrimary = await routing.getSettings();
    assert.equal(internalPrimary.activeRuntime, 'internal');
    assert.equal(await routing.resolveEndpoint(), 'http://127.0.0.1:8189');
    assert.equal(await routing.resolveEndpoint('', '/history/job-external-1'), 'http://127.0.0.1:8190');
    assert.equal(await routing.resolveEndpoint('', '/view?filename=frame-0001.png&subfolder=ComfyUI'), 'http://127.0.0.1:8190');
    assert.equal(await routing.resolveEndpoint('', '/api/history/job-external-1'), 'http://127.0.0.1:8190');
    assert.equal(await routing.resolveEndpoint('', '/api/view?filename=frame-0001.png&subfolder=ComfyUI'), 'http://127.0.0.1:8190');
    const { createComfyUIRouting: createReloadedRouting } = await import('./comfyui-routing.mjs?reload=' + Date.now());
    const reloadedRouting = createReloadedRouting({ getInternalStatus: async () => ({ installed: true, apiResponding: true, phase: 'running' }) });
    assert.equal(await reloadedRouting.resolveEndpoint('', '/history/job-external-1'), 'http://127.0.0.1:8190');
    assert.equal(await reloadedRouting.resolveEndpoint('', '/view?filename=frame-0001.png&subfolder=ComfyUI'), 'http://127.0.0.1:8190');
    await routing.rememberPrompt('job-internal-2', 'http://127.0.0.1:8189');
    assert.equal(await routing.resolveEndpoint('', '/queue'), 'http://127.0.0.1:8189');
    assert.equal(await routing.resolveEndpoint('', '/interrupt'), 'http://127.0.0.1:8189');
    await assert.rejects(() => routing.updateSettings({ internalEnabled: false }), /não pode ser desativado/);
    await assert.rejects(() => routing.updateSettings({ externalUrl: 'http://example.com:8188', externalFallbackEnabled: true }), /URL do ComfyUI inválida/);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousPath === undefined) delete process.env.MULTIAI_COMFYUI_ROUTING_CONFIG; else process.env.MULTIAI_COMFYUI_ROUTING_CONFIG = previousPath;
    if (previousUrl === undefined) delete process.env.MULTIAI_COMFYUI_INTERNAL_URL; else process.env.MULTIAI_COMFYUI_INTERNAL_URL = previousUrl;
    await rm(temp, { recursive: true, force: true });
  }
});

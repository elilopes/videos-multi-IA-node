import test from 'node:test';
import assert from 'node:assert/strict';
import { COMFYUI_EDITOR_PREFIX, mapComfyUIEditorPath, mapComfyUIEditorWebSocketPath, rewriteComfyUIEditorHtml } from './comfyui-editor-proxy.mjs';

test('editor route maps the mounted root and static assets to ComfyUI paths', () => {
  assert.equal(mapComfyUIEditorPath(COMFYUI_EDITOR_PREFIX + '/'), '/');
  assert.equal(mapComfyUIEditorPath(COMFYUI_EDITOR_PREFIX + '/index.html'), '/');
  assert.equal(mapComfyUIEditorPath(COMFYUI_EDITOR_PREFIX + '/assets/app.js'), '/assets/app.js');
  assert.equal(mapComfyUIEditorPath(COMFYUI_EDITOR_PREFIX + '/api/prompt', '?clientId=x'), '/api/prompt?clientId=x');
  assert.equal(mapComfyUIEditorPath('/api/comfyui/proxy/prompt'), null);
});

test('editor route rejects traversal and malformed encoded paths', () => {
  assert.throws(() => mapComfyUIEditorPath(COMFYUI_EDITOR_PREFIX + '/%2e%2e/secrets'), /inválido/);
  assert.throws(() => mapComfyUIEditorPath(COMFYUI_EDITOR_PREFIX + '/%5csecret'), /inválido/);
  assert.throws(() => mapComfyUIEditorPath(COMFYUI_EDITOR_PREFIX + '/%00'), /inválido/);
  assert.throws(() => mapComfyUIEditorPath(COMFYUI_EDITOR_PREFIX + '/assets%3Foverride=1'), /inválido/);
  assert.throws(() => mapComfyUIEditorPath(COMFYUI_EDITOR_PREFIX + '/assets%23fragment'), /inválido/);
});

test('editor HTML rewrites root-relative frontend resources into the same-origin mount', () => {
  const html = '<link href="/assets/app.css"><script src="/extensions/custom.js"></script><link href="/favicon.ico">';
  assert.equal(rewriteComfyUIEditorHtml(html), '<link href="/api/comfyui/editor/assets/app.css"><script src="/api/comfyui/editor/extensions/custom.js"></script><link href="/api/comfyui/editor/favicon.ico">');
  assert.equal(rewriteComfyUIEditorHtml('body{background:url(/assets/bg.png)}const icon="/assets/icon.svg";'), 'body{background:url(/api/comfyui/editor/assets/bg.png)}const icon="/api/comfyui/editor/assets/icon.svg";');
  assert.equal(rewriteComfyUIEditorHtml('const dev="/src/bootstrap.ts";'), 'const dev="/api/comfyui/editor/src/bootstrap.ts";');
});

test('editor WebSocket path maps to the upstream ComfyUI socket', () => {
  assert.equal(mapComfyUIEditorWebSocketPath(COMFYUI_EDITOR_PREFIX + '/ws', '?clientId=abc'), '/ws?clientId=abc');
  assert.equal(mapComfyUIEditorWebSocketPath('/ws'), null);
});

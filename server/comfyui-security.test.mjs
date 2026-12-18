import test from 'node:test';
import assert from 'node:assert/strict';
import { isLocalComfyProxyRequest } from './comfyui-security.mjs';

const makeReq = (base, origin = 'http://localhost:3000') => ({
  headers: { 'x-comfyui-base-url': base, host: 'localhost:3000', origin }
});
const url = new URL('http://localhost:3000/api/comfyui/proxy/system_stats');
const sameOrigin = req => req.headers.host === 'localhost:3000' && req.headers.origin === 'http://localhost:3000';

test('permite proxy local sem sessão para loopback e mesma origem', () => {
  for (const base of ['http://127.0.0.1:8188', 'http://localhost:8188', 'http://[::1]:8188']) {
    assert.equal(isLocalComfyProxyRequest(makeReq(base), url, sameOrigin), true, base);
  }
});
test('não libera host remoto, origem cruzada ou URL com credenciais', () => {
  assert.equal(isLocalComfyProxyRequest(makeReq('https://comfy.example.com'), url, sameOrigin), false);
  assert.equal(isLocalComfyProxyRequest(makeReq('http://127.0.0.1:8188', 'https://evil.example'), url, sameOrigin), false);
  assert.equal(isLocalComfyProxyRequest(makeReq('http://user:pass@127.0.0.1:8188'), url, sameOrigin), false);
});
test('não libera rotas que não sejam o proxy ComfyUI', () => {
  const other = new URL('http://localhost:3000/api/comfyui/credential');
  assert.equal(isLocalComfyProxyRequest(makeReq('http://127.0.0.1:8188'), other, sameOrigin), false);
});

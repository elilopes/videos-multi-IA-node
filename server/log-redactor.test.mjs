import test from 'node:test';
import assert from 'node:assert/strict';
import { redactText, redactValue, installConsoleRedaction, REDACTED } from './log-redactor.mjs';

test('redactText masks provider API keys, bearer tokens, query secrets and private keys', () => {
  const sample = [
    'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc123',
    'openai=sk-proj-1234567890abcdefghijklmnop',
    'google=AIzaSyA1234567890abcdefghijkLMNO',
    'hf=hf_1234567890abcdefghijklmnop',
    'url=https://api.example.test/v1/video?api_key=supersecret999&format=mp4',
    'password=MySecretPassword!123',
    '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQE\n-----END PRIVATE KEY-----',
  ].join('\n');

  const clean = redactText(sample);
  assert.ok(!clean.includes('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'));
  assert.ok(!clean.includes('1234567890abcdefghijklmnop'));
  assert.ok(!clean.includes('AIzaSyA1234567890'));
  assert.ok(!clean.includes('supersecret999'));
  assert.ok(!clean.includes('MySecretPassword!123'));
  assert.ok(!clean.includes('MIIEvQIBADANBgkqhkiG9w0BAQE'));
  assert.ok(clean.includes(REDACTED));
  assert.ok(clean.includes('format=mp4'));
});

test('redactValue masks sensitive nested keys, errors and circular references safely', () => {
  const payload = {
    provider: 'openai',
    apiKey: 'sk-1234567890123456789012',
    headers: { Authorization: 'Bearer tok_abcdefghij123456', 'x-api-key': 'secret-header-value' },
    nested: { message: 'Failed calling https://x.test?token=tok999999&ok=1' },
    err: new Error('Rejected key AIzaSyB9876543210abcdefghijkLMNO'),
  };
  payload.self = payload;

  const redacted = redactValue(payload);
  assert.equal(redacted.provider, 'openai');
  assert.equal(redacted.apiKey, REDACTED);
  assert.equal(redacted.headers.Authorization, REDACTED);
  assert.equal(redacted.headers['x-api-key'], REDACTED);
  assert.ok(!redacted.nested.message.includes('tok999999'));
  assert.ok(redacted.nested.message.includes('ok=1'));
  assert.ok(!redacted.err.message.includes('AIzaSyB9876543210'));
  assert.equal(redacted.self, '[CIRCULAR]');
});

test('installConsoleRedaction scrubs arguments passed to console methods', () => {
  const captured = [];
  const fakeConsole = {
    log: (...args) => captured.push(['log', args]),
    info: (...args) => captured.push(['info', args]),
    warn: (...args) => captured.push(['warn', args]),
    error: (...args) => captured.push(['error', args]),
    debug: (...args) => captured.push(['debug', args]),
  };
  installConsoleRedaction(fakeConsole);
  fakeConsole.error('Upstream failed', { token: 'hf_ABCDEFGHIJKLMNOPQRSTUV' });
  assert.equal(captured.length, 1);
  assert.equal(captured[0][1][1].token, REDACTED);
});

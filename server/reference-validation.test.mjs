import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessCharacterIdentityReadiness,
  supportsReferenceVideo,
  supportsStartEndFrames,
  validateImageDataUrl,
  validateReferenceVideoUrl,
  validateTransitionFrames,
} from './reference-validation.mjs';

const PNG_A = 'data:image/png;base64,' + Buffer.from('frame-a').toString('base64');
const PNG_B = 'data:image/png;base64,' + Buffer.from('frame-b').toString('base64');

test('validates image data URLs and rejects invalid formats and oversized payloads', () => {
  assert.equal(validateImageDataUrl(PNG_A).valid, true);
  assert.equal(validateImageDataUrl('https://example.com/a.png').valid, false);
  assert.equal(validateImageDataUrl('data:image/svg+xml;base64,AAAA').valid, false);
  const big = 'data:image/png;base64,' + Buffer.alloc(100).toString('base64');
  assert.equal(validateImageDataUrl(big, { maxBytes: 50 }).valid, false);
});

test('validates reference video URLs and provider support accurately', () => {
  assert.equal(supportsReferenceVideo('byteplus', 'seedance-1-5-pro'), true);
  assert.equal(supportsReferenceVideo('kling', 'kling-o1'), true);
  assert.equal(supportsReferenceVideo('kling', 'kling-4.0'), false);
  assert.equal(supportsReferenceVideo('runway', 'Gen-4.5'), false);

  assert.equal(validateReferenceVideoUrl('https://cdn.example/clip.mp4', { providerId: 'kling', model: 'kling-o1' }).supported, true);
  const kling4 = validateReferenceVideoUrl('https://cdn.example/clip.mp4', { providerId: 'kling', model: 'kling-4.0' });
  assert.equal(kling4.valid, true);
  assert.equal(kling4.supported, false);
  assert.ok(kling4.warning);

  assert.equal(validateReferenceVideoUrl('http://insecure.example/clip.mp4', { providerId: 'byteplus' }).valid, false);
  assert.equal(validateReferenceVideoUrl('https://user:pass@cdn.example/clip.mp4', { providerId: 'byteplus' }).valid, false);
  assert.equal(validateReferenceVideoUrl('gs://bucket/video.mp4', { providerId: 'kling' }).valid, false);
});

test('assesses character identity readiness and missing visual fields', () => {
  const full = assessCharacterIdentityReadiness({
    id: 'c1',
    name: 'Lia',
    appearance: 'Rosto oval, olhos castanhos',
    bodyDescription: 'Estatura média',
    wardrobe: 'Jaqueta azul',
    referenceImage: PNG_A,
  });
  assert.equal(full.status, 'complete');
  assert.equal(full.score, 100);
  assert.deepEqual(full.missingFields, []);

  const partial = assessCharacterIdentityReadiness({
    id: 'c2',
    name: 'Rui',
    appearance: 'Barba curta',
    referenceImage: 'invalid-ref',
  });
  assert.equal(partial.status, 'incomplete');
  assert.equal(partial.invalidReferenceCount, 1);
  assert.ok(partial.missingFields.includes('bodyDescription'));
  assert.ok(partial.missingFields.includes('wardrobe'));
  assert.ok(partial.missingFields.includes('referenceImage'));
});

test('validates start/end transition frames and warns on identical frames', () => {
  assert.equal(supportsStartEndFrames('kling', 'kling-4.0'), true);
  assert.equal(supportsStartEndFrames('kling', 'kling-4.0-flash'), false);
  assert.equal(supportsStartEndFrames('minimax', 'MiniMax-Hailuo-2.3-Fast'), false);
  assert.equal(supportsStartEndFrames('minimax', 'MiniMax-Hailuo-2.3'), true);

  const ok = validateTransitionFrames({
    providerId: 'veo',
    model: 'veo-3.1',
    referenceImages: [{ role: 'first_frame', dataUrl: PNG_A }, { role: 'last_frame', dataUrl: PNG_B }],
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.warnings.length, 0);

  const same = validateTransitionFrames({
    providerId: 'veo',
    model: 'veo-3.1',
    referenceImages: [{ role: 'first_frame', dataUrl: PNG_A }, { role: 'last_frame', dataUrl: PNG_A }],
  });
  assert.equal(same.valid, true);
  assert.ok(same.warnings.some(w => /idênticos/i.test(w)));

  const missingEnd = validateTransitionFrames({
    providerId: 'minimax',
    model: 'MiniMax-Hailuo-2.3',
    referenceImages: [{ role: 'first_frame', dataUrl: PNG_A }],
  });
  assert.equal(missingEnd.valid, false);
});

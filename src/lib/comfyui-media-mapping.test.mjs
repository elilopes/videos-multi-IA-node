import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyComfyOutputAsset, getComfyMediaUploadAdapter, getComfyUploadedInputValue, parseComfyMediaMappings } from './comfyui-media-mapping.mjs';

test('parses explicit media mappings and rejects malformed or duplicate targets', () => {
  assert.deepEqual(parseComfyMediaMappings('12.image=ref.png\n18.video=clip.mp4'), [
    { nodeId: '12', inputName: 'image', fileName: 'ref.png' },
    { nodeId: '18', inputName: 'video', fileName: 'clip.mp4' },
  ]);
  assert.throws(() => parseComfyMediaMappings('12.image'), /Mapeamento inválido/);
  assert.throws(() => parseComfyMediaMappings('12.image=a.png\n12.image=b.png'), /mais de uma vez/);
});

test('selects image, VHS video and VHS audio upload adapters only for matching sockets', () => {
  assert.equal(getComfyMediaUploadAdapter('LoadImage', 'image', { name: 'ref.png', type: 'image/png' }).kind, 'image');
  assert.equal(getComfyMediaUploadAdapter('LoadImage', 'mask', { name: 'mask.png', type: 'image/png' }).role, 'mask');
  assert.equal(getComfyMediaUploadAdapter('LoadImage', 'image', { name: 'ref.avif', type: '' }).kind, 'image');
  assert.equal(getComfyMediaUploadAdapter('LoadImage', 'video', { name: 'clip.mp4', type: 'video/mp4' }), null);
  assert.equal(getComfyMediaUploadAdapter('VHS_LoadVideo', 'video', { name: 'clip.mp4', type: 'video/mp4' }).kind, 'video');
  assert.equal(getComfyMediaUploadAdapter('VHS_LoadVideoFFmpeg', 'video', { name: 'clip.mov', type: '' }).kind, 'video');
  assert.equal(getComfyMediaUploadAdapter('VHS_LoadAudioUpload', 'audio', { name: 'track.wav', type: 'audio/wav' }).kind, 'audio');
  assert.equal(getComfyMediaUploadAdapter('VHS_LoadVideoPath', 'video', { name: 'clip.mp4', type: 'video/mp4' }), null);
  assert.equal(getComfyMediaUploadAdapter('UnknownVideoNode', 'video', { name: 'clip.mp4', type: 'video/mp4' }), null);
});

test('classifies generated image, video and audio outputs for the project media library', () => {
  assert.equal(classifyComfyOutputAsset({ filename: 'frame.webp' }), 'image');
  assert.equal(classifyComfyOutputAsset({ filename: 'scene.mp4' }), 'video');
  assert.equal(classifyComfyOutputAsset({ filename: 'voice.wav' }), 'audio');
  assert.equal(classifyComfyOutputAsset({ filename: 'unknown.bin' }), null);
});

test('builds the API input value from ComfyUI upload response', () => {
  assert.equal(getComfyUploadedInputValue({ name: 'clip.mp4', subfolder: 'uploads' }), 'uploads/clip.mp4');
  assert.equal(getComfyUploadedInputValue({ name: 'clip.mp4', subfolder: '' }), 'clip.mp4');
  assert.throws(() => getComfyUploadedInputValue({}), /não retornou/);
});

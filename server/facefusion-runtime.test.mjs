import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFaceFusionArgs, validateFaceFusionJobInput } from './facefusion-runtime.mjs';

test('FaceFusion job validation accepts supported providers and reference selector', () => {
  assert.deepEqual(validateFaceFusionJobInput({
    projectId: 'project_1', sourceObjectId: 'source_1', referenceObjectId: 'face_1',
    executionProvider: 'cuda', faceSelectorMode: 'reference', faceSelectorOrder: 'left-right', referenceFrameNumber: 0, referenceFacePosition: 0, cleanupInputObjects: true
  }), {
    projectId: 'project_1', sourceObjectId: 'source_1', referenceObjectId: 'face_1',
    executionProvider: 'cuda', faceSelectorMode: 'reference', faceSelectorOrder: 'left-right', referenceFrameNumber: 0, referenceFacePosition: 0, cleanupInputObjects: true
  });
});

test('FaceFusion job validation rejects unsafe ids and unsupported providers', () => {
  assert.throws(() => validateFaceFusionJobInput({ projectId: '../bad', sourceObjectId: 's', referenceObjectId: 'r' }), /inválidos/);
  assert.throws(() => validateFaceFusionJobInput({ projectId: 'p', sourceObjectId: 's', referenceObjectId: 'r', executionProvider: 'opencl' }), /Provedor/);
  assert.throws(() => validateFaceFusionJobInput({ projectId: 'p', sourceObjectId: 's', referenceObjectId: 'r', referenceFrameNumber: -1 }), /quadro/);
  assert.throws(() => validateFaceFusionJobInput({ projectId: 'p', sourceObjectId: 's', referenceObjectId: 'r', faceSelectorOrder: 'invalid' }), /Ordem/);
});

test('FaceFusion CLI uses headless video face swap and preserves reference-based selection', () => {
  const args = buildFaceFusionArgs({
    scriptPath: '/opt/FaceFusion/facefusion.py', sourcePath: '/tmp/face.png',
    targetPath: '/tmp/input.mp4', outputPath: '/tmp/output.mp4',
    executionProvider: 'cuda', faceSelectorMode: 'reference', faceSelectorOrder: 'left-right', referenceFrameNumber: 120, referenceFacePosition: 1
  });
  assert.deepEqual(args.slice(0, 2), ['/opt/FaceFusion/facefusion.py', 'headless-run']);
  assert.equal(args[args.indexOf('--source-paths') + 1], '/tmp/face.png');
  assert.equal(args[args.indexOf('--target-path') + 1], '/tmp/input.mp4');
  assert.equal(args[args.indexOf('--output-path') + 1], '/tmp/output.mp4');
  assert.equal(args[args.indexOf('--processors') + 1], 'face_swapper');
  assert.equal(args[args.indexOf('--execution-providers') + 1], 'cuda');
  assert.equal(args[args.indexOf('--face-selector-mode') + 1], 'reference');
  assert.equal(args[args.indexOf('--face-analyser-order') + 1], 'left-right');
  assert.equal(args[args.indexOf('--reference-frame-number') + 1], '120');
  assert.equal(args[args.indexOf('--reference-face-position') + 1], '1');
});

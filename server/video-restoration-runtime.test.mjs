import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { createVideoRestorationRuntime } from './video-restoration-runtime.mjs';

test('restoration runtime exposes only SAM2, ProPainter and E2FGVI adapters', () => {
  const runtime = createVideoRestorationRuntime({ root: path.join(os.tmpdir(), 'multiai-restoration-runtime') });
  assert.deepEqual(runtime.catalog().sort(), ['e2fgvi', 'propainter', 'sam2']);
});

test('restoration runtime refuses inference when official source or component Python is absent', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'multiai-restoration-runtime-'));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), 'multiai-restoration-project-'));
  try {
    await mkdir(path.join(projectRoot, 'server', 'python'), { recursive: true });
    await writeFile(path.join(projectRoot, 'server', 'python', 'video_restoration_worker.py'), '# test');
    const runtime = createVideoRestorationRuntime({ root, projectRoot });
    await assert.rejects(
      () => runtime.invoke('sam2', { videoPath: '/tmp/video.mp4' }),
      error => error.code === 'RESTORATION_RUNTIME_NOT_READY' && error.status === 503
    );
    await assert.rejects(() => runtime.invoke('../sam2'), error => error.status === 400);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(projectRoot, { recursive: true, force: true });
  }
});

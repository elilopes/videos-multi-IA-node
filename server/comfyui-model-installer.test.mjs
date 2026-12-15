import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createComfyUIModelInstaller } from './comfyui-model-installer.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');

test('ComfyUI installer detects a real root and installs verified model components', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'multiai-comfy-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const comfy = path.join(temp, 'ComfyUI');
  const source = path.join(temp, 'models', 'wan21');
  await fs.mkdir(path.join(comfy, 'models'), { recursive: true });
  await fs.mkdir(path.join(source, 'transformer'), { recursive: true });
  await fs.writeFile(path.join(comfy, 'main.py'), '# ComfyUI test root');
  const bytes = Buffer.from('verified test weights');
  await fs.writeFile(path.join(source, 'transformer', 'diffusion_pytorch_model.safetensors'), bytes);
  const installer = createComfyUIModelInstaller({ candidates: [comfy] });
  const detected = await installer.detect();
  assert.equal(detected.available, true);
  const report = await installer.install({
    modelId: 'wan21',
    modelDir: source,
    manifest: { files: [{ path: 'transformer/diffusion_pytorch_model.safetensors', size: bytes.length, sha256: sha(bytes) }] }
  });
  assert.equal(report.integrity, 'sha256-verified');
  assert.equal(report.installed[0].category, 'diffusion_models');
  const installedPath = path.join(comfy, report.installed[0].target);
  assert.deepEqual(await fs.readFile(installedPath), bytes);
});

test('ComfyUI installer rejects traversal in manifest paths', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'multiai-comfy-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const comfy = path.join(temp, 'ComfyUI');
  const source = path.join(temp, 'models', 'wan21');
  await fs.mkdir(path.join(comfy, 'models'), { recursive: true });
  await fs.mkdir(source, { recursive: true });
  await fs.writeFile(path.join(comfy, 'main.py'), '# ComfyUI test root');
  const installer = createComfyUIModelInstaller({ candidates: [comfy] });
  await assert.rejects(() => installer.install({
    modelId: 'wan21',
    modelDir: source,
    manifest: { files: [{ path: '../escape.safetensors', size: 1, sha256: '0'.repeat(64) }] }
  }), /Caminho de origem inválido/);
});

test('ComfyUI installer does not guess an arbitrary directory', async () => {
  const installer = createComfyUIModelInstaller({ candidates: ['/path/that/does/not/exist'] });
  assert.equal((await installer.detect()).available, false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { getPythonInstallerUrl, getTorchInstallPlan } from './comfyui-runtime.mjs';

test('Python bootstrap uses signed official Windows installers without PATH mutation', () => {
  assert.equal(getPythonInstallerUrl('win32', 'x64'), 'https://www.python.org/ftp/python/3.13.17/python-3.13.17-amd64.exe');
  assert.equal(getPythonInstallerUrl('win32', 'arm64'), 'https://www.python.org/ftp/python/3.13.17/python-3.13.17-arm64.exe');
  assert.throws(() => getPythonInstallerUrl('linux', 'x64'), /somente no Windows/);
  assert.throws(() => getPythonInstallerUrl('win32', 'ia32'), /Arquitetura Windows não suportada/);
});

test('PyTorch bootstrap selects CUDA 13 only when NVIDIA hardware is detected', () => {
  const cpu = getTorchInstallPlan([]);
  assert.equal(cpu.accelerator, 'cpu');
  assert.equal(cpu.indexUrl, 'https://download.pytorch.org/whl/cpu');
  const cuda = getTorchInstallPlan(['NVIDIA GeForce RTX, 590.00']);
  assert.equal(cuda.accelerator, 'cuda');
  assert.equal(cuda.indexUrl, 'https://download.pytorch.org/whl/cu130');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { getPythonInstallerUrl, getTorchInstallPlan, isManagedVenvConfig } from './comfyui-runtime.mjs';

test('Python bootstrap uses signed official Windows installers without PATH mutation', () => {
  assert.equal(getPythonInstallerUrl('win32', 'x64'), 'https://www.python.org/ftp/python/3.13.17/python-3.13.17-amd64.exe');
  assert.throws(() => getPythonInstallerUrl('win32', 'arm64'), /exige Windows x64/);
  assert.throws(() => getPythonInstallerUrl('linux', 'x64'), /somente no Windows/);
  assert.throws(() => getPythonInstallerUrl('win32', 'ia32'), /Arquitetura Windows não suportada/);
});

test('PyTorch bootstrap selects CUDA 13 only when NVIDIA hardware is detected', () => {
  const cpu = getTorchInstallPlan([]);
  assert.equal(cpu.accelerator, 'cpu');
  assert.equal(cpu.indexUrl, 'https://download.pytorch.org/whl/cpu');
  const cuda = getTorchInstallPlan(['NVIDIA GeForce RTX, 590.00, 8.9']);
  assert.equal(cuda.accelerator, 'cuda');
  assert.equal(cuda.indexUrl, 'https://download.pytorch.org/whl/cu130');
  const olderNvidia = getTorchInstallPlan(['NVIDIA GTX, 590.00, 6.1']);
  assert.equal(olderNvidia.indexUrl, 'https://download.pytorch.org/whl/cu128');
  const legacyNvidia = getTorchInstallPlan(['NVIDIA legacy, 390.00, 5.0']);
  assert.equal(legacyNvidia.indexUrl, 'https://download.pytorch.org/whl/cu118');
});

test('legacy venvs are recognized only when bound to the managed Python directory', () => {
  const managedPythonDir = path.join(os.tmpdir(), 'multiai-python-managed');
  assert.equal(isManagedVenvConfig('home = ' + managedPythonDir + '\\nversion = 3.13.17', managedPythonDir), true);
  assert.equal(isManagedVenvConfig('home = ' + path.join(os.tmpdir(), 'system-python'), managedPythonDir), false);
  assert.equal(isManagedVenvConfig('version = 3.13.17', managedPythonDir), false);
});

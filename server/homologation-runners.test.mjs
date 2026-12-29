import test from 'node:test';
import assert from 'node:assert/strict';
import { createResourceManager } from './resource-manager.mjs';
import { runSimultaneousResidencyCheck } from '../scripts/test-real-simultaneous-residency.mjs';
import { runQuantizationMatrix, checkPrecisionSupport } from '../scripts/test-real-quantization-matrix.mjs';
import { runOffloadRecoverySuite } from '../scripts/test-real-offload-recovery.mjs';

test('simultaneous residency check proves distinct runtimes under shared budget and zero leaks', async () => {
  const rm = createResourceManager({ budgets: { ramBytes: 10000, vramBytes: 10000, mpsBytes: 0 } });
  const report = await runSimultaneousResidencyCheck({
    resourceManager: rm,
    loaders: [
      {
        runtime: 'gguf',
        id: 'chat',
        load: () => rm.reserve({ id: 'gguf:chat', runtime: 'gguf', modelId: 'chat', device: 'cpu', estimatedBytes: 3000 }),
        infer: async () => 'ok-gguf',
        unload: () => rm.release('gguf:chat'),
      },
      {
        runtime: 'transformers',
        id: 'embed',
        load: () => rm.reserve({ id: 'tf:embed', runtime: 'transformers', modelId: 'embed', device: 'gpu', estimatedBytes: 4000 }),
        infer: async () => 'ok-tf',
        unload: () => rm.release('tf:embed'),
      },
    ],
  });
  assert.equal(report.ok, true);
  assert.deepEqual(report.distinctRuntimes.sort(), ['gguf', 'transformers']);
  assert.equal(report.peakReservations, 2);
  assert.equal(report.leakedReservations, 0);
});

test('simultaneous residency check fails cleanly when single runtime leaks or budget is exceeded', async () => {
  const rm = createResourceManager({ budgets: { ramBytes: 5000, vramBytes: 5000, mpsBytes: 0 } });
  const report = await runSimultaneousResidencyCheck({
    resourceManager: rm,
    loaders: [
      {
        runtime: 'gguf',
        id: 'a',
        load: () => rm.reserve({ id: 'gguf:a', runtime: 'gguf', modelId: 'a', device: 'cpu', estimatedBytes: 4000 }),
        infer: async () => 'ok',
        unload: () => rm.release('gguf:a'),
      },
      {
        runtime: 'transformers',
        id: 'b',
        load: () => rm.reserve({ id: 'tf:b', runtime: 'transformers', modelId: 'b', device: 'cpu', estimatedBytes: 4000 }),
        infer: async () => 'ok',
        unload: () => rm.release('tf:b'),
      },
    ],
  });
  assert.equal(report.ok, false);
  assert.equal(report.leakedReservations, 0);
});

test('quantization matrix skips unsupported precisions transparently and validates supported ones', async () => {
  const rm = createResourceManager({ budgets: { ramBytes: 10000, vramBytes: 10000, mpsBytes: 0 } });
  assert.equal(checkPrecisionSupport({ mode: { id: 'fp16', label: 'FP16' }, device: 'cpu' }).supported, false);
  assert.equal(checkPrecisionSupport({ mode: { id: 'bf16', label: 'BF16' }, device: 'cuda', bf16Supported: false }).supported, false);
  assert.equal(checkPrecisionSupport({ mode: { id: 'int4', label: 'INT4' }, device: 'cuda', intQuantSupported: false }).supported, false);

  const report = await runQuantizationMatrix({
    resourceManager: rm,
    capabilities: { device: 'cuda', bf16Supported: true, intQuantSupported: false },
    runCase: async mode => {
      await rm.reserve({ id: `q:${mode.id}`, runtime: 'transformers', modelId: mode.id, device: 'gpu', estimatedBytes: 1000 });
      await rm.release(`q:${mode.id}`);
      return { output: 'QUANT_OK' };
    },
  });
  assert.equal(report.ok, true);
  assert.equal(report.passed, 3); // fp16, bf16, fp32
  assert.equal(report.skipped, 2); // int4, int8
  assert.equal(report.leakedReservations, 0);
});

test('offload and recovery suite validates offload modes, rollback, and restart resumption', async () => {
  const rm = createResourceManager({ budgets: { ramBytes: 10000, vramBytes: 10000, mpsBytes: 0 } });
  const seen = [];
  const report = await runOffloadRecoverySuite({
    resourceManager: rm,
    testOffloadMode: async mode => {
      seen.push(mode);
      await rm.reserve({ id: `offload:${mode}`, runtime: 'diffusers', modelId: 'cog5', device: 'gpu', estimatedBytes: 2000 });
      await rm.release(`offload:${mode}`);
      return { offload: mode };
    },
    testFailureRollback: async () => {
      await rm.reserve({ id: 'fail:1', runtime: 'diffusers', modelId: 'cog5', device: 'gpu', estimatedBytes: 2000 });
      await rm.release('fail:1');
      return { rollbackVerified: true };
    },
    testRestartRecovery: async () => ({ resumed: true }),
  });
  assert.equal(report.ok, true);
  assert.deepEqual(seen, ['model', 'sequential', 'none']);
  assert.equal(report.leakedReservations, 0);
});

test('windows policy enforces Windows 11/10 support, 8/8.1 experimental opt-in, and blocks Windows 7/x86', async () => {
  const { evaluateWindowsPolicy } = await import('../scripts/check-windows-runtime.mjs');
  const win11 = evaluateWindowsPolicy({ platform: 'win32', release: '10.0.22631', arch: 'x64', nodeVersion: '22.14.0', env: {} });
  assert.equal(win11.supportLevel, 'supported');
  assert.equal(win11.localAllowed, true);

  const win10 = evaluateWindowsPolicy({ platform: 'win32', release: '10.0.19045', arch: 'x64', nodeVersion: '22.14.0', env: {} });
  assert.equal(win10.supportLevel, 'supported-with-warning');
  assert.equal(win10.localAllowed, true);

  const win81Blocked = evaluateWindowsPolicy({ platform: 'win32', release: '6.3.9600', arch: 'x64', nodeVersion: '22.14.0', env: {} });
  assert.equal(win81Blocked.experimental, true);
  assert.equal(win81Blocked.localAllowed, false);

  const win81OptIn = evaluateWindowsPolicy({
    platform: 'win32',
    release: '6.3.9600',
    arch: 'x64',
    nodeVersion: '22.14.0',
    env: { MULTIAI_ALLOW_LEGACY_WINDOWS: '1', NODE_SKIP_PLATFORM_CHECK: '1' },
  });
  assert.equal(win81OptIn.experimental, true);
  assert.equal(win81OptIn.localAllowed, true);

  const win7 = evaluateWindowsPolicy({ platform: 'win32', release: '6.1.7601', arch: 'x64', nodeVersion: '22.14.0', env: {} });
  assert.equal(win7.supportLevel, 'unsupported');
  assert.equal(win7.localAllowed, false);

  const winX86 = evaluateWindowsPolicy({ platform: 'win32', release: '10.0.22631', arch: 'ia32', nodeVersion: '22.14.0', env: {} });
  assert.equal(winX86.localAllowed, false);
});


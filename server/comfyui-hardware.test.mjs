import test from 'node:test';
import assert from 'node:assert/strict';
import { probeTorchHardware } from './comfyui-hardware.mjs';

test('probeTorchHardware falls back to CPU when Python is unavailable', async () => {
  const result = await probeTorchHardware(null, process.cwd());
  assert.equal(result.available, false);
  assert.equal(result.accelerator, 'cpu');
  assert.equal(result.device, 'CPU');
  assert.match(result.reason, /Python/);
});

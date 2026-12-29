import test from 'node:test';
import assert from 'node:assert/strict';
import { createResourceManager } from './resource-manager.mjs';

test('shares RAM and VRAM budgets across runtime reservations', async () => {
  const manager = createResourceManager({ budgets: { ramBytes: 100, vramBytes: 200 } });
  await manager.reserve({ id: 'gguf:a', runtime: 'llama.cpp', modelId: 'a', device: 'gpu', estimatedBytes: 120 });
  await manager.reserve({ id: 'transformers:b', runtime: 'transformers', modelId: 'b', device: 'cpu', estimatedBytes: 80 });
  await assert.rejects(
    () => manager.reserve({ id: 'diffusers:c', runtime: 'diffusers', modelId: 'c', device: 'gpu', estimatedBytes: 81 }),
    error => error.code === 'SHARED_MEMORY_BUDGET_EXCEEDED' && error.device === 'gpu'
  );
  const snapshot = await manager.snapshot();
  assert.equal(snapshot.reserved.vramBytes, 120);
  assert.equal(snapshot.reserved.ramBytes, 80);
  assert.equal(snapshot.reservations.length, 2);
});

test('reservation is idempotent and release is safe', async () => {
  const manager = createResourceManager({ budgets: { ramBytes: 50 } });
  const input = { id: 'transformers:model', runtime: 'transformers', modelId: 'model', device: 'cpu', estimatedBytes: 30 };
  assert.equal((await manager.reserve(input)).reused, false);
  assert.equal((await manager.reserve(input)).reused, true);
  assert.equal(manager.release(input.id).released, true);
  assert.equal(manager.release(input.id).released, false);
  assert.equal((await manager.snapshot()).reserved.ramBytes, 0);
});

test('reconciles measured allocations without confusing estimates with measurements', async () => {
  const manager = createResourceManager();
  await manager.reserve({ id: 'gguf:model', runtime: 'llama.cpp', modelId: 'model', device: 'gpu', estimatedBytes: 90 });
  const result = manager.reconcile('gguf:model', { allocatedBytes: 70, reservedBytes: 96 });
  assert.equal(result.reservation.estimated, false);
  assert.equal(result.reservation.allocatedBytes, 70);
  assert.equal(result.reservation.deviceReservedBytes, 96);
});

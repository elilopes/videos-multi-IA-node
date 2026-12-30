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
  const result = manager.reconcile('gguf:model', { allocatedBytes: 70, reservedBytes: 96, source: 'torch-cuda-process' });
  assert.equal(result.reservation.estimated, false);
  assert.equal(result.reservation.measured, true);
  assert.equal(result.reservation.estimatedBytes, 90);
  assert.equal(result.reservation.allocatedBytes, 70);
  assert.equal(result.reservation.deviceReservedBytes, 96);
  assert.equal(result.reservation.measurementSource, 'torch-cuda-process');
  const snapshot = await manager.snapshot();
  assert.equal(snapshot.reserved.vramBytes, 90);
  assert.equal(snapshot.measured.allocatedBytes, 70);
  assert.equal(snapshot.measured.deviceReservedBytes, 96);
});

test('supports MPS unified memory budget fallback to RAM and separate MPS budget when configured', async () => {
  const unified = createResourceManager({ budgets: { ramBytes: 150, vramBytes: 100 } });
  await unified.reserve({ id: 'transformers:a', runtime: 'transformers', modelId: 'a', device: 'cpu', estimatedBytes: 90 });
  await assert.rejects(
    () => unified.reserve({ id: 'diffusers:b', runtime: 'diffusers', modelId: 'b', device: 'mps', estimatedBytes: 70 }),
    error => error.code === 'SHARED_MEMORY_BUDGET_EXCEEDED' && error.device === 'mps'
  );
  await unified.reserve({ id: 'diffusers:b', runtime: 'diffusers', modelId: 'b', device: 'mps', estimatedBytes: 60 });
  const snapshot = await unified.snapshot();
  assert.equal(snapshot.reserved.ramBytes, 90);
  assert.equal(snapshot.reserved.mpsBytes, 60);

  const dedicated = createResourceManager({ budgets: { ramBytes: 100, mpsBytes: 200 } });
  await dedicated.reserve({ id: 'diffusers:mps', runtime: 'diffusers', modelId: 'mps', device: 'mps', estimatedBytes: 180 });
  assert.equal((await dedicated.snapshot()).reserved.mpsBytes, 180);
});

test('tracks unavailable estimates explicitly without inventing 1-byte reservations', async () => {
  const manager = createResourceManager({ budgets: { ramBytes: 100, vramBytes: 100 } });
  const reserved = await manager.reserve({ id: 'transformers:unknown', runtime: 'transformers', modelId: 'unknown', device: 'cpu', estimatedBytes: null });
  assert.equal(reserved.unestimated, true);
  assert.equal(reserved.reservedBytes, null);
  assert.equal(reserved.estimatedBytes, null);
  assert.equal(reserved.estimationStatus, 'unavailable');
  const snapshot = await manager.snapshot();
  assert.equal(snapshot.reserved.ramBytes, 0);
  assert.equal(snapshot.reserved.unestimatedCount, 1);
  assert.deepEqual(snapshot.reserved.unestimatedIds, ['transformers:unknown']);
  await assert.rejects(
    () => manager.reserve({ id: 'transformers:strict', runtime: 'transformers', modelId: 'strict', device: 'cpu', estimatedBytes: null, requireEstimate: true }),
    error => error.code === 'MEMORY_ESTIMATE_UNAVAILABLE' && error.status === 422
  );
});

test('serializes concurrent reservations atomically against shared budgets', async () => {
  const manager = createResourceManager({ budgets: { vramBytes: 100 } });
  const results = await Promise.allSettled([
    manager.reserve({ id: 'diffusers:1', runtime: 'diffusers', modelId: 'm1', device: 'cuda', estimatedBytes: 60 }),
    manager.reserve({ id: 'llama:2', runtime: 'llama.cpp', modelId: 'm2', device: 'gpu', estimatedBytes: 60 }),
    manager.reserve({ id: 'transformers:3', runtime: 'transformers', modelId: 'm3', device: 'auto', estimatedBytes: 60 })
  ]);
  const fulfilled = results.filter(item => item.status === 'fulfilled');
  const rejected = results.filter(item => item.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 2);
  assert.ok(rejected.every(item => item.reason.code === 'SHARED_MEMORY_BUDGET_EXCEEDED'));
  assert.equal((await manager.snapshot()).reserved.vramBytes, 60);
});



test('uses live accelerator free memory and preserves a safety margin before admission', async () => {
  const manager = createResourceManager({
    safetyMarginRatio: 0.2,
    telemetry: async () => ({
      devices: [{ backend: 'cuda', index: 0, freeBytes: 1000, totalBytes: 2000 }]
    })
  });
  await assert.rejects(
    () => manager.reserve({ id: 'diffusers:large', runtime: 'diffusers', modelId: 'large', device: 'cuda:0', estimatedBytes: 850 }),
    error => error.code === 'LIVE_MEMORY_CAPACITY_EXCEEDED' && error.availableBytes === 1000
  );
  const accepted = await manager.reserve({
    id: 'diffusers:small', runtime: 'diffusers', modelId: 'small', device: 'cuda:0', estimatedBytes: 700
  });
  assert.equal(accepted.reused, false);
});

test('exposes global system memory and pressure telemetry alongside runtime reservations', async () => {
  const manager = createResourceManager({
    telemetry: async () => ({
      systemMemory: { totalBytes: 1000, freeBytes: 50, availableBytes: 50, source: 'test' }
    })
  });
  const snapshot = await manager.snapshot();
  assert.equal(snapshot.hardware.systemMemory.totalBytes, 1000);
  assert.equal(snapshot.hardware.systemMemory.freeBytes, 50);
  assert.equal(snapshot.hardware.pressure.level, 'critical');
});

test('pressure monitoring can be started and stopped without creating duplicate timers', () => {
  const manager = createResourceManager();
  assert.equal(manager.startMonitoring({ intervalMs: 500 }).started, true);
  assert.equal(manager.startMonitoring({ intervalMs: 500 }).started, false);
  assert.equal(manager.stopMonitoring(), true);
  assert.equal(manager.stopMonitoring(), false);
});


test('normalizes the shared host telemetry contract used by all local runtimes', async () => {
  const manager = createResourceManager({
    telemetry: async () => ({
      ram: { totalBytes: 2000, freeBytes: 100, usedBytes: 1900, measured: true },
      gpu: {
        devices: [{ index: 0, backend: 'cuda', totalBytes: 4000, freeBytes: 300, measured: true }]
      }
    })
  });
  const snapshot = await manager.snapshot();
  assert.equal(snapshot.hardware.systemMemory.freeBytes, 100);
  assert.equal(snapshot.hardware.devices[0].freeBytes, 300);
  assert.equal(snapshot.hardware.pressure.level, 'critical');
});

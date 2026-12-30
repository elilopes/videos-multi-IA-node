import os from 'node:os';

const finiteBytes = value => {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isSafeInteger(num) && num >= 0 ? num : null;
};

const VALID_ESTIMATION_STATUSES = new Set(['estimated', 'file-size', 'heuristic', 'measured', 'unavailable']);

const normalizeDevice = device => {
  const value = String(device || 'auto').trim().toLowerCase();
  if (value === 'cpu') return 'cpu';
  if (value === 'mps') return 'mps';
  const [backend, idx] = value.split(':');
  if (idx !== undefined && !/^\d+$/.test(idx)) return null;
  if (['cuda', 'gpu', 'xpu', 'rocm', 'directml', 'auto'].includes(backend)) return 'gpu';
  return null;
};

export function createResourceManager({
  budgets = {},
  telemetry = async () => ({}),
  now = () => new Date().toISOString(),
  safetyMarginRatio = 0.12,
  pressureThresholds = { warning: 0.18, critical: 0.08 },
  onPressure = async () => {}
} = {}) {
  const reservations = new Map();
  const normalizedBudgets = {
    ramBytes: finiteBytes(budgets.ramBytes ?? process.env.MULTIAI_LOCAL_RAM_BUDGET_BYTES) || 0,
    vramBytes: finiteBytes(budgets.vramBytes ?? process.env.MULTIAI_LOCAL_VRAM_BUDGET_BYTES) || 0,
    mpsBytes: finiteBytes(budgets.mpsBytes ?? process.env.MULTIAI_LOCAL_MPS_BUDGET_BYTES) || 0
  };
  let lockChain = Promise.resolve();
  let monitorTimer = null;
  let lastPressure = 'normal';
  const safeRatio = Number.isFinite(safetyMarginRatio) ? Math.max(0, Math.min(0.5, safetyMarginRatio)) : 0.12;
  const thresholds = {
    warning: Number.isFinite(pressureThresholds?.warning) ? Math.max(0, Math.min(1, pressureThresholds.warning)) : 0.18,
    critical: Number.isFinite(pressureThresholds?.critical) ? Math.max(0, Math.min(1, pressureThresholds.critical)) : 0.08
  };
  const systemMemory = () => {
    const totalBytes = finiteBytes(os.totalmem());
    const freeBytes = finiteBytes(os.freemem());
    return {
      totalBytes, freeBytes,
      usedBytes: totalBytes !== null && freeBytes !== null ? Math.max(0, totalBytes - freeBytes) : null,
      availableBytes: freeBytes,
      source: 'node-os',
      observedAt: now()
    };
  };
  const classifyPressure = sample => {
    const ratio = sample?.totalBytes > 0 && sample?.freeBytes !== null
      ? sample.freeBytes / sample.totalBytes : null;
    if (ratio === null) return { level: 'unknown', freeRatio: null };
    return { level: ratio <= thresholds.critical ? 'critical' : ratio <= thresholds.warning ? 'warning' : 'normal', freeRatio: ratio };
  };
  async function sampleMemory() {
    const external = await telemetry().catch(error => ({ telemetryError: String(error.message || error) }));
    const system = systemMemory();
    const hardware = external && typeof external === 'object' ? external : {};
    const memory = { ...system, ...(hardware.ram || {}), ...(hardware.systemMemory || {}) };
    const devices = hardware.devices || hardware.gpu?.devices || [];
    const systemPressure = classifyPressure({
      totalBytes: memory.totalBytes,
      freeBytes: memory.availableBytes ?? memory.freeBytes
    });
    const devicePressures = devices.map(device => ({
      backend: device.backend, index: device.index,
      ...classifyPressure({ totalBytes: device.totalBytes, freeBytes: device.freeBytes })
    }));
    const rank = { normal: 0, warning: 1, critical: 2, unknown: -1 };
    const pressure = devicePressures.reduce((worst, item) =>
      (rank[item.level] ?? -1) > (rank[worst.level] ?? -1) ? item : worst,
      systemPressure
    );
    return { ...hardware, systemMemory: memory, devices, pressure, systemPressure, devicePressures, observedAt: now() };
  }
  async function notifyPressure(sample) {
    if (sample.pressure.level === lastPressure) return;
    const previous = lastPressure;
    lastPressure = sample.pressure.level;
    await Promise.resolve().then(() => onPressure({ level: lastPressure, previous, sample })).catch(() => {});
  }
  const withLock = fn => {
    const run = lockChain.then(fn, fn);
    lockChain = run.catch(() => {});
    return run;
  };
  const keyOf = value => String(value || '').trim();

  function totals(device) {
    let total = 0;
    for (const item of reservations.values()) {
      if (item.device === device && typeof item.reservedBytes === 'number') {
        total += item.reservedBytes;
      }
    }
    return total;
  }

  function effectiveBudgetAndUsage(target) {
    if (target === 'cpu') {
      const mpsUsesRam = normalizedBudgets.mpsBytes === 0;
      return {
        budget: normalizedBudgets.ramBytes,
        used: totals('cpu') + (mpsUsesRam ? totals('mps') : 0),
        label: 'RAM'
      };
    }
    if (target === 'mps') {
      if (normalizedBudgets.mpsBytes > 0) {
        return { budget: normalizedBudgets.mpsBytes, used: totals('mps'), label: 'MPS' };
      }
      return {
        budget: normalizedBudgets.ramBytes,
        used: totals('cpu') + totals('mps'),
        label: 'RAM unificada (MPS)'
      };
    }
    return { budget: normalizedBudgets.vramBytes, used: totals('gpu'), label: 'VRAM' };
  }

  function measuredSummary() {
    const byDevice = {
      cpu: { allocatedBytes: null, deviceReservedBytes: null, processRssBytes: null },
      gpu: { allocatedBytes: null, deviceReservedBytes: null, processRssBytes: null },
      mps: { allocatedBytes: null, deviceReservedBytes: null, processRssBytes: null }
    };
    const add = (bucket, field, value) => {
      if (typeof value === 'number') bucket[field] = (bucket[field] ?? 0) + value;
    };
    let allocatedTotal = null;
    let reservedTotal = null;
    let rssTotal = null;
    for (const item of reservations.values()) {
      const bucket = byDevice[item.device];
      if (!bucket) continue;
      if (typeof item.allocatedBytes === 'number') {
        add(bucket, 'allocatedBytes', item.allocatedBytes);
        allocatedTotal = (allocatedTotal ?? 0) + item.allocatedBytes;
      }
      if (typeof item.deviceReservedBytes === 'number') {
        add(bucket, 'deviceReservedBytes', item.deviceReservedBytes);
        reservedTotal = (reservedTotal ?? 0) + item.deviceReservedBytes;
      }
      if (typeof item.processRssBytes === 'number') {
        add(bucket, 'processRssBytes', item.processRssBytes);
        rssTotal = (rssTotal ?? 0) + item.processRssBytes;
      }
    }
    return { allocatedBytes: allocatedTotal, deviceReservedBytes: reservedTotal, processRssBytes: rssTotal, byDevice };
  }

  function reconciliationSummary() {
    let estimatedTotal = 0;
    let measuredCount = 0;
    let estimatedOnlyCount = 0;
    const entries = [];
    for (const item of reservations.values()) {
      const hasEst = typeof item.estimatedBytes === 'number';
      if (hasEst) estimatedTotal += item.estimatedBytes;
      const measuredPrimary = typeof item.allocatedBytes === 'number'
        ? item.allocatedBytes
        : typeof item.deviceReservedBytes === 'number'
          ? item.deviceReservedBytes
          : typeof item.processRssBytes === 'number'
            ? item.processRssBytes
            : null;
      if (item.measured && measuredPrimary !== null) measuredCount++;
      else estimatedOnlyCount++;
      entries.push({
        id: item.id,
        runtime: item.runtime,
        modelId: item.modelId,
        device: item.device,
        estimatedBytes: hasEst ? item.estimatedBytes : null,
        estimationStatus: item.estimationStatus,
        measuredBytes: measuredPrimary,
        allocatedBytes: item.allocatedBytes,
        deviceReservedBytes: item.deviceReservedBytes,
        processRssBytes: item.processRssBytes,
        measurementSource: item.measurementSource,
        driftBytes: hasEst && measuredPrimary !== null ? measuredPrimary - item.estimatedBytes : null,
        measured: item.measured,
      });
    }
    return {
      estimatedTotalBytes: estimatedTotal,
      measuredCount,
      estimatedOnlyCount,
      entries,
    };
  }

  async function snapshot() {
    const hardware = await sampleMemory();
    await notifyPressure(hardware);
    const unestimatedIds = [];
    for (const item of reservations.values()) {
      if (item.unestimated) unestimatedIds.push(item.id);
    }
    return {
      budgets: { ...normalizedBudgets },
      reserved: {
        ramBytes: totals('cpu'),
        vramBytes: totals('gpu'),
        mpsBytes: totals('mps'),
        unestimatedCount: unestimatedIds.length,
        unestimatedIds
      },
      measured: measuredSummary(),
      reconciliation: reconciliationSummary(),
      reservations: [...reservations.values()].map(item => ({ ...item })),
      hardware,
      observedAt: now()
    };
  }

  async function reserve({
    id,
    runtime,
    modelId,
    device = 'auto',
    estimatedBytes,
    memoryBytes,
    estimationStatus,
    requireEstimate = false,
    metadata = {}
  } = {}) {
    return withLock(async () => {
      const key = keyOf(id);
      if (!key || !keyOf(runtime) || !keyOf(modelId)) {
        throw new TypeError('A reserva exige id, runtime e modelId.');
      }
      const target = normalizeDevice(device);
      if (!target) {
        throw new TypeError('Dispositivo de memória não suportado: ' + device);
      }
      const rawEstimate = memoryBytes !== undefined ? memoryBytes : estimatedBytes;
      const isExplicitlyUnavailable = rawEstimate === null || rawEstimate === undefined || estimationStatus === 'unavailable';
      let bytes = null;
      let resolvedStatus = VALID_ESTIMATION_STATUSES.has(estimationStatus) ? estimationStatus : 'estimated';
      if (isExplicitlyUnavailable) {
        if (requireEstimate) {
          throw Object.assign(
            new Error('Não foi possível estimar a memória necessária para ' + runtime + '/' + modelId + '.'),
            { status: 422, code: 'MEMORY_ESTIMATE_UNAVAILABLE', device: target }
          );
        }
        resolvedStatus = 'unavailable';
      } else {
        bytes = finiteBytes(rawEstimate);
        if (bytes === null || bytes <= 0) {
          throw new TypeError('A reserva exige uma estimativa positiva em bytes ou estimationStatus="unavailable" com estimatedBytes=null.');
        }
      }
      if (reservations.has(key)) return { ...reservations.get(key), reused: true };
      if (bytes !== null) {
        const { budget, used, label } = effectiveBudgetAndUsage(target);
        const live = await sampleMemory();
        const [, requestedIndex] = String(device || '').split(':');
        const matchingDevice = (live.devices || []).find(item =>
          normalizeDevice(item.backend || item.device) === target &&
          (requestedIndex === undefined || String(item.index) === requestedIndex)
        );
        const available = target === 'cpu' || (target === 'mps' && normalizedBudgets.mpsBytes === 0)
          ? (live.systemMemory?.availableBytes ?? live.systemMemory?.freeBytes)
          : matchingDevice?.freeBytes ?? live.acceleratorMemory?.[target]?.freeBytes ?? null;
        if (available !== null && available !== undefined) {
          const usable = Math.max(0, Math.floor(available * (1 - safeRatio)));
          if (bytes > usable) {
            throw Object.assign(new Error('Memória livre insuficiente no dispositivo para iniciar ' + runtime + '/' + modelId + '.'), {
              status: 429, code: 'LIVE_MEMORY_CAPACITY_EXCEEDED', device: target,
              availableBytes: available, safetyMarginBytes: available - usable, requestedBytes: bytes
            });
          }
        }
        await notifyPressure(live);
        if (budget > 0 && used + bytes > budget) {
          throw Object.assign(
            new Error('Orçamento compartilhado de ' + label + ' excedido para ' + runtime + '/' + modelId + '.'),
            {
              status: 429,
              code: 'SHARED_MEMORY_BUDGET_EXCEEDED',
              device: target,
              budgetBytes: budget,
              reservedBytes: used,
              requestedBytes: bytes
            }
          );
        }
      }
      const reservation = {
        id: key,
        runtime: keyOf(runtime),
        modelId: keyOf(modelId),
        device: target,
        reservedBytes: bytes,
        estimatedBytes: bytes,
        estimationStatus: resolvedStatus,
        unestimated: bytes === null,
        estimated: true,
        measured: false,
        allocatedBytes: null,
        deviceReservedBytes: null,
        processRssBytes: null,
        measurementSource: 'unavailable',
        metadata: { ...metadata },
        reservedAt: now()
      };
      reservations.set(key, reservation);
      return { ...reservation, reused: false };
    });
  }

  function release(id) {
    const key = keyOf(id);
    const previous = reservations.get(key);
    if (!previous) return { released: false, id: key };
    reservations.delete(key);
    return {
      released: true,
      id: key,
      runtime: previous.runtime,
      modelId: previous.modelId,
      releasedBytes: previous.reservedBytes
    };
  }

  function reconcile(id, { allocatedBytes, reservedBytes, processRssBytes, device, source, estimationStatus } = {}) {
    const key = keyOf(id);
    const previous = reservations.get(key);
    if (!previous) return { reconciled: false, id: key };
    const actual = finiteBytes(allocatedBytes);
    const deviceReserved = finiteBytes(reservedBytes);
    const rss = finiteBytes(processRssBytes);
    const hasMeasurement = actual !== null || deviceReserved !== null || rss !== null;
    const nextDevice = device !== undefined ? (normalizeDevice(device) || previous.device) : previous.device;
    const nextStatus = VALID_ESTIMATION_STATUSES.has(estimationStatus)
      ? estimationStatus
      : previous.estimationStatus;
    const updated = {
      ...previous,
      device: nextDevice,
      allocatedBytes: actual,
      deviceReservedBytes: deviceReserved,
      processRssBytes: rss,
      measured: hasMeasurement,
      estimated: !hasMeasurement,
      estimationStatus: nextStatus,
      measurementSource: typeof source === 'string' && source.trim() ? source.trim() : (hasMeasurement ? 'worker' : 'unavailable'),
      reconciledAt: now()
    };
    reservations.set(key, updated);
    return { reconciled: true, reservation: { ...updated } };
  }

  function releaseRuntime(runtime) {
    const targetRuntime = keyOf(runtime);
    const removed = [];
    for (const [key, item] of reservations) {
      if (item.runtime === targetRuntime) {
        reservations.delete(key);
        removed.push(key);
      }
    }
    return { released: removed.length, ids: removed };
  }

  const has = id => reservations.has(keyOf(id));
  const get = id => {
    const item = reservations.get(keyOf(id));
    return item ? { ...item } : null;
  };

  function startMonitoring({ intervalMs = 10000 } = {}) {
    const interval = Number.isFinite(intervalMs) ? Math.max(500, Math.min(60000, Math.floor(intervalMs))) : 10000;
    if (monitorTimer) return { started: false, intervalMs: interval };
    monitorTimer = setInterval(() => { sampleMemory().then(notifyPressure).catch(() => {}); }, interval);
    monitorTimer.unref?.();
    return { started: true, intervalMs: interval };
  }
  function stopMonitoring() {
    if (!monitorTimer) return false;
    clearInterval(monitorTimer);
    monitorTimer = null;
    return true;
  }
  return { reserve, release, reconcile, releaseRuntime, snapshot, has, get, sampleMemory, startMonitoring, stopMonitoring };
}

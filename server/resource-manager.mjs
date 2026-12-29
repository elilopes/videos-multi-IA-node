const finiteBytes = value => Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;

export function createResourceManager({
  budgets = {},
  telemetry = async () => ({}),
  now = () => new Date().toISOString()
} = {}) {
  const reservations = new Map();
  const normalizedBudgets = {
    ramBytes: finiteBytes(budgets.ramBytes ?? process.env.MULTIAI_LOCAL_RAM_BUDGET_BYTES) || 0,
    vramBytes: finiteBytes(budgets.vramBytes ?? process.env.MULTIAI_LOCAL_VRAM_BUDGET_BYTES) || 0
  };
  const keyOf = value => String(value || '').trim();
  function totals(device) {
    return [...reservations.values()].filter(item => item.device === device)
      .reduce((sum, item) => sum + item.reservedBytes, 0);
  }
  async function snapshot() {
    const hardware = await telemetry().catch(error => ({ telemetryError: String(error.message || error) }));
    return {
      budgets: { ...normalizedBudgets },
      reserved: { ramBytes: totals('cpu'), vramBytes: totals('gpu') },
      reservations: [...reservations.values()].map(item => ({ ...item })),
      hardware,
      observedAt: now()
    };
  }
  async function reserve({ id, runtime, modelId, device = 'auto', estimatedBytes = 0, memoryBytes, metadata = {} } = {}) {
    const key = keyOf(id);
    if (!key || !keyOf(runtime) || !keyOf(modelId)) throw new TypeError('A reserva exige id, runtime e modelId.');
    const bytes = finiteBytes(memoryBytes ?? estimatedBytes);
    if (bytes === null || bytes <= 0) throw new TypeError('A reserva exige uma estimativa positiva de memória em bytes.');
    const target = device === 'cpu' ? 'cpu' : device === 'cuda' || device === 'gpu' || device === 'auto' ? 'gpu' : null;
    if (!target) throw new TypeError('Dispositivo de memória não suportado: ' + device);
    if (reservations.has(key)) return { ...reservations.get(key), reused: true };
    const budget = target === 'cpu' ? normalizedBudgets.ramBytes : normalizedBudgets.vramBytes;
    const alreadyReserved = totals(target);
    if (budget > 0 && alreadyReserved + bytes > budget) {
      throw Object.assign(new Error('Orçamento compartilhado de ' + (target === 'cpu' ? 'RAM' : 'VRAM') + ' excedido para ' + runtime + '/' + modelId + '.'), {
        status: 429, code: 'SHARED_MEMORY_BUDGET_EXCEEDED', device: target,
        budgetBytes: budget, reservedBytes: alreadyReserved, requestedBytes: bytes
      });
    }
    const reservation = { id: key, runtime: keyOf(runtime), modelId: keyOf(modelId), device: target, reservedBytes: bytes, estimated: true, metadata, reservedAt: now() };
    reservations.set(key, reservation);
    return { ...reservation, reused: false };
  }
  function release(id) {
    const key = keyOf(id), previous = reservations.get(key);
    if (!previous) return { released: false, id: key };
    reservations.delete(key);
    return { released: true, id: key, runtime: previous.runtime, modelId: previous.modelId, releasedBytes: previous.reservedBytes };
  }
  function reconcile(id, { allocatedBytes, reservedBytes } = {}) {
    const key = keyOf(id), previous = reservations.get(key);
    if (!previous) return { reconciled: false };
    const actual = finiteBytes(allocatedBytes);
    const reserved = finiteBytes(reservedBytes);
    reservations.set(key, { ...previous, allocatedBytes: actual, deviceReservedBytes: reserved, estimated: actual === null, reconciledAt: now() });
    return { reconciled: true, reservation: { ...reservations.get(key) } };
  }
  function releaseRuntime(runtime) {
    const removed = [];
    for (const [key, item] of reservations) if (item.runtime === runtime) {
      reservations.delete(key); removed.push(key);
    }
    return { released: removed.length, ids: removed };
  }
  return { reserve, release, reconcile, releaseRuntime, snapshot };
}

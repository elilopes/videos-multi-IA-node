import { createResourceManager } from '../server/resource-manager.mjs';
import { createPythonRuntimeManager } from '../server/python-runtime-manager.mjs';

export async function runOffloadRecoverySuite({
  resourceManager,
  testOffloadMode,
  testFailureRollback,
  testRestartRecovery,
}) {
  if (!resourceManager) throw new Error('resourceManager é obrigatório.');
  const results = [];
  const run = async (name, fn) => {
    const startedAt = Date.now();
    try {
      const value = await fn();
      const snap = await resourceManager.snapshot();
      if (snap.reservations.length > 0) {
        throw new Error(`Vazamento de reserva após ${name}: ${snap.reservations.length} ativa(s).`);
      }
      results.push({ name, status: 'passed', durationMs: Date.now() - startedAt, ...(value || {}) });
    } catch (error) {
      results.push({ name, status: 'failed', durationMs: Date.now() - startedAt, error: error.message });
    }
  };

  for (const mode of ['model', 'sequential', 'none']) {
    await run(`offload-${mode}`, () => testOffloadMode(mode));
  }
  await run('failure-rollback', () => testFailureRollback());
  await run('restart-recovery', () => testRestartRecovery());

  const finalSnapshot = await resourceManager.snapshot();
  const leakedReservations = finalSnapshot.reservations.length;
  const failed = results.filter(item => item.status === 'failed').length + (leakedReservations ? 1 : 0);
  return {
    suite: 'real-offload-and-recovery',
    ok: failed === 0,
    passed: results.filter(item => item.status === 'passed').length,
    failed,
    leakedReservations,
    results,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const modelPath = String(process.env.MULTIAI_REAL_INFERENCE_MODEL_PATH || '').trim();
  const modelId = String(process.env.MULTIAI_REAL_INFERENCE_MODEL_ID || 'cog5').trim();
  const device = String(process.env.MULTIAI_REAL_INFERENCE_DEVICE || 'auto').trim();
  if (!modelPath) {
    process.stderr.write('Configure MULTIAI_REAL_INFERENCE_MODEL_PATH (e opcionalmente MULTIAI_REAL_INFERENCE_MODEL_ID / DEVICE) para homologar offloading e recuperação em hardware real.\n');
    process.exit(2);
  }
  const resourceManager = createResourceManager();
  const runtime = createPythonRuntimeManager({ resourceManager });
  const report = await runOffloadRecoverySuite({
    resourceManager,
    testOffloadMode: async offload => {
      try {
        const load = await runtime.invoke('load_model', { modelId, modelPath, device, offload });
        const during = await resourceManager.snapshot();
        return { offload, actualDevice: load.device || device, memoryDuring: during.measured || null, reservationsDuring: during.reservations.length };
      } finally {
        await runtime.unload().catch(() => {});
      }
    },
    testFailureRollback: async () => {
      let failedAsExpected = false;
      try {
        await runtime.invoke('load_model', { modelId, modelPath: modelPath + '.does-not-exist', device, offload: 'model' });
      } catch {
        failedAsExpected = true;
      }
      if (!failedAsExpected) throw new Error('Carregamento inválido deveria falhar para validar rollback.');
      const afterFail = await resourceManager.snapshot();
      if (afterFail.reservations.length > 0) throw new Error('Reserva vazou após falha de carregamento.');
      // Confirm runtime can still load a valid model cleanly after failure.
      await runtime.invoke('load_model', { modelId, modelPath, device, offload: 'model' });
      await runtime.unload();
      return { rollbackVerified: true };
    },
    testRestartRecovery: async () => {
      await runtime.invoke('load_model', { modelId, modelPath, device, offload: 'model' });
      await runtime.unload();
      const resumed = await runtime.invoke('inspect', { device });
      return { resumed: true, device: resumed?.device || device };
    },
  });
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (!report.ok) process.exitCode = 1;
}

import { performance } from 'node:perf_hooks';
import { createResourceManager } from '../server/resource-manager.mjs';
import { collectHostMemoryTelemetry } from '../server/memory-telemetry.mjs';
import { getActivePythonWorkers, closePersistentPythonWorkers } from '../server/python-worker-client.mjs';

/**
 * Concurrency, queue backpressure, cancellation, timeout, failure recovery,
 * and prolonged stability homologation suite.
 */
export async function runConcurrencyStressSuite({
  resourceManager,
  runTask,
  simulateSlowTask,
  simulateFailingTask,
  getActiveWorkers = () => [],
  cleanup = async () => {},
  concurrentCount = 4,
  queueMaxActive = 2,
  timeoutMs = 150,
  rounds = 3,
} = {}) {
  if (!resourceManager || typeof runTask !== 'function') {
    throw new Error('resourceManager e runTask são obrigatórios.');
  }

  const startedAt = performance.now();
  const stages = [];
  let maxObservedActive = 0;
  let activeNow = 0;

  const track = async (name, fn) => {
    const t0 = performance.now();
    try {
      const details = await fn();
      stages.push({ stage: name, status: 'passed', durationMs: Math.round(performance.now() - t0), ...(details || {}) });
      return details;
    } catch (error) {
      stages.push({ stage: name, status: 'failed', durationMs: Math.round(performance.now() - t0), error: error.message });
      return null;
    }
  };

  // 1) Concurrent tasks + queue backpressure gate
  await track('concurrent-queue-and-backpressure', async () => {
    let queuedRejections = 0;
    let completed = 0;
    let nextGate = 0;
    const queue = [];

    const scheduleWithQueue = (index) => new Promise((resolve, reject) => {
      const start = async () => {
        activeNow += 1;
        maxObservedActive = Math.max(maxObservedActive, activeNow);
        const reservationId = `stress:concurrent:${index}:${Date.now()}`;
        try {
          await resourceManager.reserve({
            id: reservationId,
            runtime: 'stress-worker',
            modelId: `job-${index}`,
            device: 'cpu',
            estimatedBytes: 1024,
            estimationStatus: 'heuristic',
          });
          await runTask({ index });
          completed += 1;
          resolve({ index, status: 'completed' });
        } catch (err) {
          if (/orçamento|budget|limit/i.test(err.message)) queuedRejections += 1;
          reject(err);
        } finally {
          resourceManager.release(reservationId);
          activeNow -= 1;
          if (queue.length > 0 && activeNow < queueMaxActive) {
            const next = queue.shift();
            next();
          }
        }
      };

      if (activeNow < queueMaxActive) {
        start();
      } else if (queue.length < Math.max(1, concurrentCount - queueMaxActive)) {
        nextGate += 1;
        queue.push(start);
      } else {
        queuedRejections += 1;
        reject(new Error('Fila sob pressão atingiu limite máximo.'));
      }
    });

    const settled = await Promise.allSettled(
      Array.from({ length: concurrentCount + 1 }, (_, i) => scheduleWithQueue(i))
    );
    if (completed === 0) {
      throw new Error('Nenhuma tarefa concorrente foi concluída.');
    }
    if (maxObservedActive > queueMaxActive) {
      throw new Error(`Limite de concorrência violado (${maxObservedActive} > ${queueMaxActive}).`);
    }
    return {
      dispatched: concurrentCount + 1,
      completed,
      queuedCount: nextGate,
      rejectedBackpressure: queuedRejections,
      maxObservedActive,
      settledCount: settled.length,
    };
  });

  // 2) Cancellation via AbortController
  await track('abort-cancellation-cleanup', async () => {
    const controller = new AbortController();
    const reservationId = `stress:cancel:${Date.now()}`;
    await resourceManager.reserve({
      id: reservationId,
      runtime: 'stress-worker',
      modelId: 'cancel-target',
      device: 'cpu',
      estimatedBytes: 1024,
      estimationStatus: 'heuristic',
    });
    let cancelledError = null;
    try {
      const slow = simulateSlowTask
        ? simulateSlowTask({ signal: controller.signal })
        : new Promise((_, reject) => {
            const timer = setTimeout(() => reject(new Error('Timeout inesperado antes do abort.')), 2000);
            controller.signal.addEventListener('abort', () => {
              clearTimeout(timer);
              reject(Object.assign(new Error('Execução cancelada pelo AbortController.'), { code: 'WORKFLOW_CANCELLED' }));
            }, { once: true });
          });
      setTimeout(() => controller.abort(), 20);
      await slow;
    } catch (error) {
      cancelledError = error;
    } finally {
      resourceManager.release(reservationId);
    }
    if (!cancelledError) {
      throw new Error('Tarefa cancelada não lançou interrupção esperada.');
    }
    return { cancelledCode: cancelledError.code || 'ABORTED', message: cancelledError.message };
  });

  // 3) Timeout enforcement
  await track('timeout-enforcement', async () => {
    const reservationId = `stress:timeout:${Date.now()}`;
    await resourceManager.reserve({
      id: reservationId,
      runtime: 'stress-worker',
      modelId: 'timeout-target',
      device: 'cpu',
      estimatedBytes: 1024,
      estimationStatus: 'heuristic',
    });
    let timedOut = false;
    try {
      await Promise.race([
        simulateSlowTask ? simulateSlowTask({ timeoutMs }) : new Promise(resolve => setTimeout(resolve, timeoutMs * 4)),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout de execução atingido.')), timeoutMs)),
      ]);
    } catch (error) {
      timedOut = /timeout|tempo/i.test(error.message);
    } finally {
      resourceManager.release(reservationId);
    }
    if (!timedOut) throw new Error('Timeout de tarefa não foi disparado dentro da janela esperada.');
    return { timeoutMs, enforced: true };
  });

  // 4) Failure recovery + prolonged rounds + orphan/leak check
  await track('failure-recovery-and-prolonged-stability', async () => {
    const reservationId = `stress:fail:${Date.now()}`;
    await resourceManager.reserve({
      id: reservationId,
      runtime: 'stress-worker',
      modelId: 'gpu-fail-target',
      device: 'gpu',
      estimatedBytes: 2048,
      estimationStatus: 'heuristic',
    });
    let failureCaptured = false;
    try {
      if (simulateFailingTask) {
        await simulateFailingTask();
      } else {
        throw new Error('Falha simulada de GPU/worker.');
      }
    } catch {
      failureCaptured = true;
    } finally {
      resourceManager.release(reservationId);
    }
    if (!failureCaptured) throw new Error('Falha simulada não ocorreu.');

    let recoveredRounds = 0;
    for (let round = 0; round < rounds; round++) {
      const id = `stress:recovery:${round}:${Date.now()}`;
      await resourceManager.reserve({
        id,
        runtime: 'stress-worker',
        modelId: `recovery-${round}`,
        device: 'cpu',
        estimatedBytes: 1024,
        estimationStatus: 'heuristic',
      });
      try {
        await runTask({ index: round, recovery: true });
        recoveredRounds += 1;
      } finally {
        resourceManager.release(id);
      }
    }
    if (recoveredRounds !== rounds) {
      throw new Error(`Apenas ${recoveredRounds}/${rounds} rodadas de recuperação concluíram.`);
    }
    return { failureCaptured, recoveredRounds };
  });

  await cleanup().catch(() => {});
  const snap = await resourceManager.snapshot();
  const activeWorkers = getActiveWorkers();
  const failedStages = stages.filter(stage => stage.status === 'failed').length;
  const leakFree = snap.reservations.length === 0 && activeWorkers.length === 0;

  return {
    suite: 'real-concurrency-stress',
    executedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - startedAt),
    passedStages: stages.filter(stage => stage.status === 'passed').length,
    failedStages,
    leakedReservations: snap.reservations.length,
    activeWorkers,
    ok: failedStages === 0 && leakFree,
    stages,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const baseUrl = String(process.env.MULTIAI_SERVER_URL || '').replace(/\/$/, '');
  const resourceManager = createResourceManager({ telemetry: () => collectHostMemoryTelemetry() });

  const report = await runConcurrencyStressSuite({
    resourceManager,
    runTask: async ({ index }) => {
      if (baseUrl) {
        const res = await fetch(`${baseUrl}/api/local-ai/resources`);
        if (!res.ok) throw new Error(`HTTP ${res.status} ao verificar servidor durante carga concorrente #${index}.`);
        return res.json();
      }
      await new Promise(resolve => setTimeout(resolve, 15));
      return { index, ok: true };
    },
    getActiveWorkers: () => getActivePythonWorkers(),
    cleanup: () => closePersistentPythonWorkers(),
    concurrentCount: Number(process.env.MULTIAI_STRESS_CONCURRENCY || 4),
    queueMaxActive: Number(process.env.MULTIAI_STRESS_QUEUE_MAX || 2),
    rounds: Number(process.env.MULTIAI_STRESS_ROUNDS || 3),
  });

  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (!report.ok) process.exitCode = 1;
}

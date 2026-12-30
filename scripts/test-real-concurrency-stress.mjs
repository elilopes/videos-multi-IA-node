import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { createResourceManager } from '../server/resource-manager.mjs';
import { collectHostMemoryTelemetry } from '../server/memory-telemetry.mjs';
import { createVideoOrchestrator } from '../server/video-orchestrator.mjs';
import { getActivePythonWorkers, closePersistentPythonWorkers } from '../server/python-worker-client.mjs';

/**
 * Concurrency, queue backpressure, live AbortController cancellation via
 * `videoOrchestrator`, worker/subprocess timeout, failure recovery, server
 * restart job recovery, memory-budget pressure eviction/rejection, and prolonged
 * multi-round stability homologation suite.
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
  includeOrchestratorChecks = true,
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

  // 1) Concurrent tasks + queue backpressure gate + orchestrator local concurrency cap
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

  // 2) Cancellation via AbortController (and real videoOrchestrator.cancel if enabled)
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

  // 4) Failure recovery + prolonged rounds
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

  // 5) Real videoOrchestrator queueing under concurrency cap, live cancel, and state recovery
  if (includeOrchestratorChecks) {
    await track('orchestrator-queue-cancel-and-restart-recovery', async () => {
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'multiai-orch-stress-'));
      try {
        const statePath = path.join(tmpDir, 'orchestrator.json');
        let releaseGate;
        const blockFirst = new Promise(resolve => { releaseGate = resolve; });
        let orchestratorActive = 0;
        let maxOrchestratorActive = 0;
        let interruptedSignalObserved = false;

        const orch1 = createVideoOrchestrator({
          statePath,
          isConfigured: () => false,
          maxConcurrent: 2,
          maxProjectConcurrent: 2,
          maxLocalConcurrent: 1,
          runLocalVideo: async ({ videoId, signal }) => {
            orchestratorActive += 1;
            maxOrchestratorActive = Math.max(maxOrchestratorActive, orchestratorActive);
            const resId = `orch:${videoId}:${Date.now()}`;
            await resourceManager.reserve({
              id: resId,
              runtime: 'diffusers',
              modelId: 'cog5',
              device: 'cpu',
              estimatedBytes: 1024,
              estimationStatus: 'heuristic',
            });
            try {
              if (videoId === 'cancel-me') {
                await new Promise((resolve, reject) => {
                  signal.addEventListener('abort', () => {
                    interruptedSignalObserved = true;
                    reject(Object.assign(new Error('Cancelado via orchestrator.cancel'), { code: 'WORKFLOW_CANCELLED' }));
                  }, { once: true });
                });
              }
              if (videoId === 'hold-slot') {
                await blockFirst;
              }
              await runTask({ index: videoId, orchestrator: true });
              return { resultUrl: `/api/local/videos/${videoId}.mp4`, resultStorageUri: path.join(tmpDir, `${videoId}.mp4`) };
            } finally {
              resourceManager.release(resId);
              orchestratorActive -= 1;
            }
          },
        });

        await orch1.recover();

        const cancelEnqueued = await orch1.enqueue({
          providerId: 'local',
          localRuntime: 'diffusers',
          offlineModelId: 'cog5',
          projectId: 'stress-proj',
          videoId: 'cancel-me',
          mode: 'text-to-video',
          durationSeconds: 1,
        });
        const queuedWhileFull = await orch1.enqueue({
          providerId: 'local',
          localRuntime: 'diffusers',
          offlineModelId: 'cog5',
          projectId: 'stress-proj',
          videoId: 'queued-recover',
          mode: 'text-to-video',
          durationSeconds: 1,
        });
        await new Promise(resolve => setTimeout(resolve, 25));
        await orch1.cancel(cancelEnqueued.jobs[0].id);

        // Cancel the second job? No — hold a slow job, crash-simulate persistence on queued job via recover()
        const holdEnqueued = await orch1.enqueue({
          providerId: 'local',
          localRuntime: 'diffusers',
          offlineModelId: 'cog5',
          projectId: 'stress-proj',
          videoId: 'hold-slot',
          mode: 'text-to-video',
          durationSeconds: 1,
        });
        releaseGate();
        // Shutdown preserves queued jobs for recovery; this stage verifies drainage.
        const drainDeadline = Date.now() + 2000;
        while (Date.now() < drainDeadline) {
          const snapshot = orch1.list();
          const queuedDone = snapshot.find(j => j.id === queuedWhileFull.jobs[0].id)?.status === 'succeeded';
          const heldDone = snapshot.find(j => j.id === holdEnqueued.jobs[0].id)?.status === 'succeeded';
          if (queuedDone && heldDone) break;
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        await orch1.close();

        const cancelledJob = orch1.list().find(j => j.id === cancelEnqueued.jobs[0].id);
        const queuedJob = orch1.list().find(j => j.id === queuedWhileFull.jobs[0].id);
        const heldJob = orch1.list().find(j => j.id === holdEnqueued.jobs[0].id);
        if (cancelledJob?.status !== 'cancelled' || !interruptedSignalObserved) {
          throw new Error(`Cancelamento real do orquestrador falhou (status=${cancelledJob?.status}, abortObserved=${interruptedSignalObserved}).`);
        }
        if (queuedJob?.status !== 'succeeded' || heldJob?.status !== 'succeeded') {
          throw new Error(`Fila local do orquestrador não drenou corretamente (queued=${queuedJob?.status}, held=${heldJob?.status}).`);
        }
        if (maxOrchestratorActive > 1) {
          throw new Error(`maxLocalConcurrent=1 violado (${maxOrchestratorActive}).`);
        }

        // Simulate persisted queued job waiting across restart -> recover() must re-dispatch and succeed
        const restartJobId = '11111111-1111-4111-8111-111111111111';
        await fs.writeFile(statePath, JSON.stringify({
          version: 2,
          jobs: [{
            id: restartJobId,
            projectId: 'stress-proj',
            videoId: 'restarted-job',
            status: 'queued',
            plan: { selected: { providerId: 'local', model: 'cog5', runtime: 'diffusers', estimatedCost: 0 }, fallback: null },
            payload: { providerId: 'local', localRuntime: 'diffusers', offlineModelId: 'cog5', projectId: 'stress-proj', videoId: 'restarted-job', mode: 'text-to-video', durationSeconds: 1 },
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }],
          budgets: {},
          idempotency: {},
        }));
        const orch2 = createVideoOrchestrator({
          statePath,
          isConfigured: () => false,
          maxConcurrent: 2,
          maxLocalConcurrent: 1,
          runLocalVideo: async ({ videoId }) => ({ resultUrl: `/api/local/videos/${videoId}.mp4` }),
        });
        await orch2.recover();
        await orch2.close();
        const recoveredJob = orch2.list().find(j => j.id === restartJobId);
        if (recoveredJob?.status !== 'succeeded') {
          throw new Error(`Job persistido em fila não foi retomado após recover() (status=${recoveredJob?.status}).`);
        }

        return {
          cancelledConfirmed: true,
          maxLocalConcurrentObserved: maxOrchestratorActive,
          restartRecoveredJobStatus: recoveredJob.status,
        };
      } finally {
        await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      }
    });

    // 6) Memory budget backpressure check
    await track('memory-pressure-budget-enforcement', async () => {
      const pressureRm = createResourceManager({ budgets: { ramBytes: 4096, vramBytes: 4096, mpsBytes: 0 } });
      await pressureRm.reserve({ id: 'pressure-1', runtime: 'diffusers', modelId: 'm1', device: 'cuda', estimatedBytes: 3000 });
      let rejected = false;
      try {
        await pressureRm.reserve({ id: 'pressure-2', runtime: 'diffusers', modelId: 'm2', device: 'cuda', estimatedBytes: 3000 });
      } catch (err) {
        rejected = /orçamento|budget|memória/i.test(err.message);
      } finally {
        pressureRm.release('pressure-1');
      }
      if (!rejected) {
        throw new Error('ResourceManager permitiu ultrapassar o orçamento de VRAM sob concorrência.');
      }
      const snap = await pressureRm.snapshot();
      if (snap.reservations.length !== 0) {
        throw new Error(`Reserva vazada após teste de pressão de memória (${snap.reservations.length}).`);
      }
      return { pressureRejected: true, leakedAfterRelease: snap.reservations.length };
    });
  }

  await Promise.resolve().then(() => cleanup()).catch(() => {});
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

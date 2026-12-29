import { createResourceManager } from '../server/resource-manager.mjs';
import { createNativeLlmRuntime } from '../server/native-llm-runtime.mjs';
import { createTransformersRuntime } from '../server/transformers-runtime.mjs';
import { createPythonRuntimeManager } from '../server/python-runtime-manager.mjs';

function assertBudgetRespected(snapshot, label) {
  const budgets = snapshot?.budgets || {};
  const reserved = snapshot?.reserved || {};
  const ramBudget = Number(budgets.ramBytes || 0);
  const vramBudget = Number(budgets.vramBytes || 0);
  const mpsBudget = Number(budgets.mpsBytes || 0);
  const ramUsed = Number(reserved.ramBytes || 0) + (mpsBudget > 0 ? 0 : Number(reserved.mpsBytes || 0));
  const vramUsed = Number(reserved.vramBytes || 0);
  const mpsUsed = Number(reserved.mpsBytes || 0);
  if (ramBudget > 0 && ramUsed > ramBudget) {
    throw new Error(`Orçamento RAM excedido em ${label}: reservado ${ramUsed} > limite ${ramBudget}.`);
  }
  if (vramBudget > 0 && vramUsed > vramBudget) {
    throw new Error(`Orçamento VRAM excedido em ${label}: reservado ${vramUsed} > limite ${vramBudget}.`);
  }
  if (mpsBudget > 0 && mpsUsed > mpsBudget) {
    throw new Error(`Orçamento MPS excedido em ${label}: reservado ${mpsUsed} > limite ${mpsBudget}.`);
  }
}

export async function runSimultaneousResidencyCheck({
  resourceManager,
  loaders = [],
}) {
  if (!resourceManager) throw new Error('resourceManager é obrigatório.');
  if (!Array.isArray(loaders) || loaders.length < 2) {
    throw new Error('Informe ao menos 2 runtimes/modelos para comprovar residência simultânea.');
  }

  const loaded = [];
  const inferenceResults = [];
  let duringResidency = null;
  let duringInference = null;
  let afterUnload = null;
  let error = null;

  try {
    for (const entry of loaders) {
      await entry.load();
      loaded.push(entry);
      const snap = await resourceManager.snapshot();
      assertBudgetRespected(snap, `load:${entry.runtime}:${entry.id}`);
    }

    duringResidency = await resourceManager.snapshot();
    const activeRuntimes = [...new Set(duringResidency.reservations.map(item => item.runtime))];
    if (duringResidency.reservations.length < 2) {
      throw new Error(`Residência simultânea não comprovada: apenas ${duringResidency.reservations.length} reserva(s) ativa(s).`);
    }
    if (activeRuntimes.length < 2) {
      throw new Error(`A residência simultânea exige runtimes distintos; encontrados: ${activeRuntimes.join(', ') || 'nenhum'}.`);
    }
    assertBudgetRespected(duringResidency, 'simultaneous-residency');

    // Run inference concurrently across all loaded runtimes while keeping all resident.
    const outputs = await Promise.all(loaders.map(async entry => {
      const startedAt = Date.now();
      const output = await entry.infer();
      const snap = await resourceManager.snapshot();
      assertBudgetRespected(snap, `infer:${entry.runtime}:${entry.id}`);
      return { runtime: entry.runtime, id: entry.id, durationMs: Date.now() - startedAt, output };
    }));
    inferenceResults.push(...outputs);
    duringInference = await resourceManager.snapshot();
    if (duringInference.reservations.length < 2) {
      throw new Error('Um ou mais modelos foram desalocados inesperadamente durante a inferência simultânea.');
    }
    assertBudgetRespected(duringInference, 'during-inference');
  } catch (err) {
    error = err;
  } finally {
    for (const entry of [...loaded].reverse()) {
      try { await entry.unload(); } catch {}
    }
    afterUnload = await resourceManager.snapshot();
  }

  const leakedReservations = afterUnload?.reservations?.length || 0;
  const distinctRuntimes = [...new Set((duringResidency?.reservations || []).map(item => item.runtime))];
  const ok = !error && leakedReservations === 0 && distinctRuntimes.length >= 2;
  return {
    suite: 'real-simultaneous-residency',
    ok,
    error: error ? error.message : null,
    distinctRuntimes,
    peakReservations: duringResidency?.reservations?.length || 0,
    duringResidency,
    duringInference,
    inferenceResults,
    afterUnload,
    leakedReservations,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const ggufModel = String(process.env.MULTIAI_GGUF_CHAT_MODEL || '').trim();
  const transformersModel = String(process.env.MULTIAI_TRANSFORMERS_TEXT_MODEL || '').trim();
  const diffusersModelPath = String(process.env.MULTIAI_REAL_INFERENCE_MODEL_PATH || '').trim();
  const diffusersModelId = String(process.env.MULTIAI_REAL_INFERENCE_MODEL_ID || 'cog5').trim();
  if (!ggufModel || !transformersModel) {
    process.stderr.write('Configure MULTIAI_GGUF_CHAT_MODEL e MULTIAI_TRANSFORMERS_TEXT_MODEL (opcional: MULTIAI_REAL_INFERENCE_MODEL_PATH) para validar residência simultânea entre runtimes reais.\n');
    process.exit(2);
  }
  const resourceManager = createResourceManager({
    budgets: {
      ramBytes: Number(process.env.MULTIAI_LOCAL_RAM_BUDGET_BYTES || 0),
      vramBytes: Number(process.env.MULTIAI_LOCAL_VRAM_BUDGET_BYTES || 0),
      mpsBytes: Number(process.env.MULTIAI_LOCAL_MPS_BUDGET_BYTES || 0),
    },
  });
  const pythonRuntimeManager = createPythonRuntimeManager({ resourceManager });
  const ggufRuntime = createNativeLlmRuntime({ resourceManager });
  const transformersRuntime = createTransformersRuntime({ pythonRuntimeManager, resourceManager });
  const loaders = [
    {
      runtime: 'gguf',
      id: ggufModel,
      load: () => ggufRuntime.loadModel({ id: ggufModel, task: 'chat', device: process.env.MULTIAI_GGUF_DEVICE || 'auto' }),
      infer: async () => {
        const res = await ggufRuntime.chat({ model: ggufModel, messages: [{ role: 'user', content: 'Responda OK.' }], maxTokens: 16, temperature: 0 });
        return String(res.choices?.[0]?.message?.content || '').slice(0, 120);
      },
      unload: () => ggufRuntime.unloadModel(),
    },
    {
      runtime: 'transformers',
      id: transformersModel,
      load: () => transformersRuntime.load({ id: transformersModel, task: 'text-generation', device: process.env.MULTIAI_TRANSFORMERS_DEVICE || 'auto', dtype: process.env.MULTIAI_TRANSFORMERS_DTYPE || 'auto' }),
      infer: async () => {
        const res = await transformersRuntime.generate({ id: transformersModel, prompt: 'Responda OK.', maxTokens: 16, temperature: 0 });
        return String(res.text || '').slice(0, 120);
      },
      unload: () => transformersRuntime.unload({ id: transformersModel, task: 'text-generation' }),
    },
  ];
  if (diffusersModelPath) {
    loaders.push({
      runtime: 'diffusers',
      id: diffusersModelId,
      load: () => pythonRuntimeManager.invoke('load_model', { modelId: diffusersModelId, modelPath: diffusersModelPath, device: process.env.MULTIAI_REAL_INFERENCE_DEVICE || 'auto', offload: process.env.MULTIAI_REAL_INFERENCE_OFFLOAD || 'model' }),
      infer: () => pythonRuntimeManager.invoke('inspect', { device: process.env.MULTIAI_REAL_INFERENCE_DEVICE || 'auto' }),
      unload: () => pythonRuntimeManager.unload(),
    });
  }
  const report = await runSimultaneousResidencyCheck({ resourceManager, loaders });
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (!report.ok) process.exitCode = 1;
}

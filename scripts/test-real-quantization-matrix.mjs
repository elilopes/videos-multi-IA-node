import { createResourceManager } from '../server/resource-manager.mjs';
import { createTransformersRuntime } from '../server/transformers-runtime.mjs';
import { createPythonRuntimeManager } from '../server/python-runtime-manager.mjs';

export const PRECISION_MODES = Object.freeze([
  { id: 'int4', quantization: 'int4', dtype: 'float16', label: 'INT4' },
  { id: 'int8', quantization: 'int8', dtype: 'float16', label: 'INT8' },
  { id: 'fp16', quantization: 'none', dtype: 'float16', label: 'FP16' },
  { id: 'bf16', quantization: 'none', dtype: 'bfloat16', label: 'BF16' },
  { id: 'fp32', quantization: 'none', dtype: 'float32', label: 'FP32' },
]);

export function checkPrecisionSupport({ mode, device = 'cpu', bf16Supported = false, intQuantSupported = false }) {
  const normalizedDevice = String(device || 'cpu').toLowerCase();
  if (mode.id === 'bf16' && normalizedDevice === 'cuda' && !bf16Supported) {
    return { supported: false, reason: 'GPU CUDA atual não declara suporte a BF16.' };
  }
  if (mode.id === 'fp16' && normalizedDevice === 'cpu') {
    return { supported: false, reason: 'FP16 nativo não é recomendado/suportado de forma confiável apenas em CPU.' };
  }
  if ((mode.id === 'int4' || mode.id === 'int8') && !intQuantSupported) {
    return { supported: false, reason: `Quantização ${mode.label} indisponível (verifique bitsandbytes/suporte da arquitetura).` };
  }
  return { supported: true, reason: null };
}

export async function runQuantizationMatrix({
  resourceManager,
  capabilities = {},
  modes = PRECISION_MODES,
  runCase,
}) {
  if (!resourceManager) throw new Error('resourceManager é obrigatório.');
  if (typeof runCase !== 'function') throw new Error('runCase é obrigatório.');
  const results = [];
  for (const mode of modes) {
    const support = checkPrecisionSupport({
      mode,
      device: capabilities.device || 'cpu',
      bf16Supported: Boolean(capabilities.bf16Supported),
      intQuantSupported: Boolean(capabilities.intQuantSupported),
    });
    if (!support.supported) {
      results.push({ id: mode.id, label: mode.label, quantization: mode.quantization, dtype: mode.dtype, status: 'skipped', reason: support.reason });
      continue;
    }
    const startedAt = Date.now();
    try {
      const outcome = await runCase(mode);
      const after = await resourceManager.snapshot();
      if (after.reservations.length > 0) {
        throw new Error(`Vazamento de reserva após teste ${mode.label}: ${after.reservations.length} ativa(s).`);
      }
      results.push({
        id: mode.id,
        label: mode.label,
        quantization: mode.quantization,
        dtype: mode.dtype,
        status: 'passed',
        durationMs: Date.now() - startedAt,
        ...outcome,
      });
    } catch (error) {
      results.push({
        id: mode.id,
        label: mode.label,
        quantization: mode.quantization,
        dtype: mode.dtype,
        status: 'failed',
        durationMs: Date.now() - startedAt,
        error: error.message,
      });
    }
  }
  const finalSnapshot = await resourceManager.snapshot();
  const leakedReservations = finalSnapshot.reservations.length;
  const failed = results.filter(item => item.status === 'failed').length + (leakedReservations ? 1 : 0);
  return {
    suite: 'real-quantization-matrix',
    ok: failed === 0,
    capabilities,
    passed: results.filter(item => item.status === 'passed').length,
    skipped: results.filter(item => item.status === 'skipped').length,
    failed,
    leakedReservations,
    results,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const modelId = String(process.env.MULTIAI_QUANT_MODEL_ID || process.env.MULTIAI_TRANSFORMERS_TEXT_MODEL || '').trim();
  const requestedDevice = String(process.env.MULTIAI_QUANT_DEVICE || 'auto').trim().toLowerCase();
  if (!modelId) {
    process.stderr.write('Configure MULTIAI_QUANT_MODEL_ID (ou MULTIAI_TRANSFORMERS_TEXT_MODEL) para homologar INT4, INT8, FP16, BF16 e FP32 em hardware real.\n');
    process.exit(2);
  }
  const resourceManager = createResourceManager();
  const pythonRuntimeManager = createPythonRuntimeManager({ resourceManager });
  const transformersRuntime = createTransformersRuntime({ pythonRuntimeManager, resourceManager });
  const status = await transformersRuntime.status();
  const detectedDevice = requestedDevice === 'auto'
    ? (status.cudaAvailable ? 'cuda' : status.mpsAvailable ? 'mps' : 'cpu')
    : requestedDevice;
  const capabilities = {
    device: detectedDevice,
    bf16Supported: Boolean(status.bf16Supported || (status.cudaDevices || []).some(d => d.bf16Supported)),
    intQuantSupported: Boolean(status.bitsandbytesAvailable || status.quantization?.int8 || status.quantization?.int4),
    torch: status.torch || null,
    transformers: status.transformers || null,
  };
  const report = await runQuantizationMatrix({
    resourceManager,
    capabilities,
    runCase: async mode => {
      try {
        await transformersRuntime.load({ id: modelId, task: 'text-generation', device: detectedDevice, dtype: mode.dtype, quantization: mode.quantization });
        const during = await resourceManager.snapshot();
        const generated = await transformersRuntime.generate({ id: modelId, prompt: 'Responda somente com a palavra QUANT_OK.', maxTokens: 16, temperature: 0 });
        const output = String(generated.text || '').trim();
        if (!output) throw new Error('Saída vazia na precisão ' + mode.label);
        return { device: detectedDevice, output: output.slice(0, 120), memoryDuring: during.measured || null, reservationsDuring: during.reservations.length };
      } finally {
        await transformersRuntime.unload({ id: modelId, task: 'text-generation' }).catch(() => {});
      }
    },
  });
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (!report.ok) process.exitCode = 1;
}

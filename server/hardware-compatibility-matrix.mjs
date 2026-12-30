/**
 * Authoritative runtime, hardware, precision, task and auxiliary-component
 * compatibility matrix for all local video, GGUF and Transformers runtimes.
 *
 * Every entry reflects what the actual Python/Node adapters in this repository
 * accept and validate — never generic assumptions.
 */

export const DIFFUSERS_SUPPORTED_QUANTIZATIONS = Object.freeze(['none', 'int8', 'int4']);
export const DIFFUSERS_DISABLED_QUANTIZATIONS = Object.freeze([
  { id: 'fp8', reason: 'Desabilitado: nenhum quantizador FP8 foi homologado nos adaptadores Diffusers.' },
]);

export const HARDWARE_PLATFORM_MATRIX = Object.freeze({
  linux: {
    status: 'primary',
    accelerators: ['cuda', 'rocm', 'xpu', 'cpu'],
    bitsandbytesSupported: true,
    notes: 'Suporta todos os adaptadores nativos Linux-only, CUDA, ROCm, XPU, CPU e bitsandbytes INT4/INT8.',
  },
  win32: {
    status: 'supported-win10-win11',
    experimentalVersions: ['Windows 8 (6.2)', 'Windows 8.1 (6.3)'],
    unsupportedVersions: ['Windows 7 (6.1) e anteriores', 'arquiteturas x86/ARM32'],
    accelerators: ['cuda', 'directml', 'cpu'],
    bitsandbytesSupported: false,
    notes: 'Windows 10/11 x64 suportados. Windows 8/8.1 é experimental com opt-in. Modelos nativeLinuxOnly exigem WSL2/Linux.',
  },
  darwin: {
    status: 'supported-apple-silicon',
    accelerators: ['mps', 'cpu'],
    bitsandbytesSupported: false,
    notes: 'Apple MPS suportado para Diffusers/GGUF/Transformers com fallback FP32 em CPU e gerador aleatório em CPU no MPS. Modelos CUDA-only não executam em macOS.',
  },
});

export const VIDEO_MODEL_COMPATIBILITY_MATRIX = Object.freeze({
  cog2: {
    family: 'cogvideox',
    runtime: ['diffusers'],
    native: false,
    tasks: ['text-to-video', 'image-to-video'],
    variants: ['default'],
    devices: ['cuda', 'mps', 'cpu'],
    dtypes: ['float16', 'bfloat16', 'float32'],
    quantizations: ['none', 'int8', 'int4'],
    offloadModes: ['none', 'model', 'sequential'],
    controlAdapter: 'cogvideox-fun-control',
    controlVideoTasks: ['text-to-video'],
    vaeClass: 'diffusers.AutoencoderKLCogVideoX',
    lora: true,
    requiresCuda: false,
    linuxOnly: false,
    minPython: '3.10',
    minDiffusers: '0.32.2',
    auxComponents: ['vae', 'lora', 'cogvideox-fun-control'],
    homologationStatus: 'contract-tested',
  },
  cog5: {
    family: 'cogvideox',
    runtime: ['diffusers'],
    native: false,
    tasks: ['text-to-video', 'image-to-video'],
    variants: ['t2v', 'i2v'],
    devices: ['cuda', 'mps', 'cpu'],
    dtypes: ['float16', 'bfloat16', 'float32'],
    quantizations: ['none', 'int8', 'int4'],
    offloadModes: ['none', 'model', 'sequential'],
    controlAdapter: 'cogvideox-fun-control',
    controlVideoTasks: ['text-to-video'],
    vaeClass: 'diffusers.AutoencoderKLCogVideoX',
    lora: true,
    requiresCuda: false,
    linuxOnly: false,
    minPython: '3.10',
    minDiffusers: '0.32.2',
    auxComponents: ['vae', 'lora', 'cogvideox-fun-control'],
    homologationStatus: 'contract-tested',
  },
  cog15: {
    family: 'cogvideox',
    runtime: ['diffusers'],
    native: false,
    tasks: ['text-to-video', 'image-to-video'],
    variants: ['t2v', 'i2v'],
    devices: ['cuda', 'mps', 'cpu'],
    dtypes: ['float16', 'bfloat16', 'float32'],
    quantizations: ['none', 'int8', 'int4'],
    offloadModes: ['none', 'model', 'sequential'],
    controlAdapter: 'cogvideox-fun-control',
    controlVideoTasks: ['text-to-video'],
    vaeClass: 'diffusers.AutoencoderKLCogVideoX',
    lora: true,
    requiresCuda: false,
    linuxOnly: false,
    minPython: '3.10',
    minDiffusers: '0.32.2',
    auxComponents: ['vae', 'lora', 'cogvideox-fun-control'],
    homologationStatus: 'contract-tested',
  },
  svd: {
    family: 'svd',
    runtime: ['diffusers'],
    native: false,
    tasks: ['image-to-video'],
    variants: ['default'],
    devices: ['cuda', 'mps', 'cpu'],
    dtypes: ['float16', 'bfloat16', 'float32'],
    quantizations: ['none'],
    offloadModes: ['none', 'model', 'sequential'],
    vaeClass: 'diffusers.AutoencoderKLTemporalDecoder',
    lora: true,
    requiresCuda: false,
    linuxOnly: false,
    minPython: '3.10',
    minDiffusers: '0.32.2',
    auxComponents: ['vae', 'lora'],
    homologationStatus: 'contract-tested',
  },
  wan21: {
    family: 'wan',
    runtime: ['native'],
    native: true,
    tasks: ['text-to-video'],
    variants: ['default'],
    devices: ['cuda'],
    dtypes: ['bfloat16', 'float16'],
    quantizations: ['none'],
    offloadModes: ['model'],
    requiresCuda: true,
    linuxOnly: false,
    minPython: '3.10',
    auxComponents: ['t5-encoder', 'vae'],
    homologationStatus: 'pending-real-gpu',
  },
  'wan21-14b': {
    family: 'wan',
    runtime: ['native'],
    native: true,
    tasks: ['text-to-video', 'image-to-video'],
    variants: ['t2v', 'i2v480'],
    devices: ['cuda'],
    dtypes: ['bfloat16', 'float16'],
    quantizations: ['none'],
    offloadModes: ['model'],
    requiresCuda: true,
    linuxOnly: false,
    minPython: '3.10',
    auxComponents: ['t5-encoder', 'clip-vision', 'vae'],
    homologationStatus: 'pending-real-gpu',
  },
  wan22: {
    family: 'wan',
    runtime: ['native'],
    native: true,
    tasks: ['text-to-video', 'image-to-video'],
    variants: ['default'],
    devices: ['cuda'],
    dtypes: ['bfloat16'],
    quantizations: ['none'],
    offloadModes: ['model'],
    requiresCuda: true,
    linuxOnly: false,
    minPython: '3.10',
    auxComponents: ['t5-encoder', 'vae'],
    homologationStatus: 'pending-real-gpu',
  },
  'wan22-14b': {
    family: 'wan',
    runtime: ['native'],
    native: true,
    tasks: ['text-to-video', 'image-to-video'],
    variants: ['t2v', 'i2v'],
    devices: ['cuda'],
    dtypes: ['bfloat16'],
    quantizations: ['none'],
    offloadModes: ['model'],
    requiresCuda: true,
    linuxOnly: false,
    minPython: '3.10',
    auxComponents: ['t5-encoder', 'vae'],
    homologationStatus: 'pending-real-gpu',
  },
  ltx096: {
    family: 'ltx',
    runtime: ['native'],
    native: true,
    tasks: ['text-to-video', 'image-to-video'],
    variants: ['default'],
    devices: ['cuda'],
    dtypes: ['bfloat16'],
    quantizations: ['none'],
    offloadModes: ['none'],
    requiresCuda: true,
    linuxOnly: false,
    minPython: '3.10',
    auxComponents: ['ltxv-2b-0.9.6-distilled-04-25.safetensors'],
    homologationStatus: 'pending-real-gpu',
  },
  ltx098: {
    family: 'ltx',
    runtime: ['native'],
    native: true,
    tasks: ['text-to-video', 'image-to-video'],
    variants: ['default'],
    devices: ['cuda'],
    dtypes: ['bfloat16'],
    quantizations: ['none'],
    offloadModes: ['none'],
    requiresCuda: true,
    linuxOnly: false,
    minPython: '3.10',
    auxComponents: ['ltxv-spatial-upscaler-0.9.8.safetensors'],
    homologationStatus: 'pending-real-gpu',
  },
  ltx2: {
    family: 'ltx',
    runtime: ['native'],
    native: true,
    tasks: ['text-to-video', 'image-to-video', 'audio-video'],
    variants: ['default'],
    devices: ['cuda'],
    dtypes: ['bfloat16'],
    quantizations: ['none'],
    offloadModes: ['model'],
    requiresCuda: true,
    linuxOnly: false,
    minPython: '3.11',
    auxComponents: ['gemma4-12b-with-proj', 'video-vae', 'audio-vae', 'spatial-upscaler'],
    note: 'O CLI oficial ltx_pipelines.distilled executa cast FP8 interno (--quantization fp8-cast) com offload CPU; não confundir com quantização FP8 Diffusers.',
    homologationStatus: 'pending-real-gpu',
  },
  ltx23: {
    family: 'ltx',
    runtime: ['native'],
    native: true,
    tasks: ['text-to-video', 'image-to-video', 'audio-video'],
    variants: ['distilled'],
    devices: ['cuda'],
    dtypes: ['bfloat16'],
    quantizations: ['none'],
    offloadModes: ['none'],
    requiresCuda: true,
    linuxOnly: true,
    minPython: '3.12',
    minCuda: '12.8',
    minTorch: '2.7.0',
    auxComponents: ['ltx-2.3-spatial-upscaler-x2-1.1.safetensors', 'gemma-3-12b'],
    homologationStatus: 'pending-real-gpu',
  },
  hunyuan13: {
    family: 'hunyuan',
    runtime: ['native'],
    native: true,
    tasks: ['text-to-video'],
    variants: ['default'],
    devices: ['cuda'],
    dtypes: ['bfloat16', 'float16'],
    quantizations: ['none'],
    offloadModes: ['model'],
    requiresCuda: true,
    linuxOnly: true,
    minPython: '3.10',
    auxComponents: ['text-encoder', 'vae'],
    homologationStatus: 'pending-real-gpu',
  },
  hunyuan15: {
    family: 'hunyuan',
    runtime: ['native'],
    native: true,
    tasks: ['text-to-video', 'image-to-video'],
    variants: ['default'],
    devices: ['cuda'],
    dtypes: ['bfloat16'],
    quantizations: ['none'],
    offloadModes: ['model'],
    requiresCuda: true,
    linuxOnly: true,
    minPython: '3.10',
    auxComponents: ['text-encoder', 'vae'],
    homologationStatus: 'pending-real-gpu',
  },
  mochi: {
    family: 'mochi',
    runtime: ['native'],
    native: true,
    tasks: ['text-to-video'],
    variants: ['default'],
    devices: ['cuda'],
    dtypes: ['bfloat16'],
    quantizations: ['none'],
    offloadModes: ['model'],
    requiresCuda: true,
    linuxOnly: false,
    minPython: '3.11',
    auxComponents: ['dit.safetensors', 'decoder.safetensors', 'ffmpeg'],
    homologationStatus: 'pending-real-gpu',
  },
  skyv1: {
    family: 'skyreels',
    runtime: ['native'],
    native: true,
    tasks: ['text-to-video', 'image-to-video'],
    variants: ['t2v', 'i2v'],
    devices: ['cuda'],
    dtypes: ['bfloat16', 'float16'],
    quantizations: ['none'],
    offloadModes: ['model'],
    requiresCuda: true,
    linuxOnly: false,
    minPython: '3.10',
    auxComponents: ['text-encoder', 'vae'],
    homologationStatus: 'pending-real-gpu',
  },
  skyv2: {
    family: 'skyreels',
    runtime: ['native'],
    native: true,
    tasks: ['text-to-video', 'image-to-video'],
    variants: ['t2v', 'i2v'],
    devices: ['cuda'],
    dtypes: ['bfloat16'],
    quantizations: ['none'],
    offloadModes: ['model'],
    requiresCuda: true,
    linuxOnly: false,
    minPython: '3.10',
    note: 'Variante Diffusion Forcing (df) existe no catálogo de download mas ainda não é executável pelo adaptador nativo.',
    homologationStatus: 'pending-real-gpu',
  },
  skyv3: {
    family: 'skyreels',
    runtime: ['native'],
    native: true,
    tasks: ['reference-to-video'],
    variants: ['r2v'],
    devices: ['cuda'],
    dtypes: ['bfloat16'],
    quantizations: ['none'],
    offloadModes: ['model'],
    requiresCuda: true,
    linuxOnly: false,
    minPython: '3.12',
    auxComponents: ['ref-image'],
    note: 'Variantes v2v e a2v existem no catálogo de download mas o adaptador nativo atualmente executa somente reference_to_video.',
    homologationStatus: 'pending-real-gpu',
  },
  skya1: {
    family: 'skyreels',
    runtime: ['native'],
    native: true,
    tasks: ['portrait-animation-video', 'portrait-animation-audio'],
    variants: ['video', 'audio'],
    devices: ['cuda'],
    dtypes: ['bfloat16', 'float16'],
    quantizations: ['none'],
    offloadModes: ['none'],
    requiresCuda: true,
    linuxOnly: true,
    minPython: '3.10',
    auxComponents: ['extra_models/FLAME', 'extra_models/mediapipe', 'extra_models/smirk/SMIRK_em1.pt', 'diffposetalk (somente modo audio)'],
    homologationStatus: 'pending-real-gpu',
  },
  skya: {
    family: 'skyreels',
    runtime: ['native'],
    native: true,
    tasks: ['multi-reference-composition'],
    variants: ['default'],
    devices: ['cuda'],
    dtypes: ['bfloat16'],
    quantizations: ['none'],
    offloadModes: ['none'],
    requiresCuda: true,
    linuxOnly: false,
    minPython: '3.10',
    auxComponents: ['image_encoder', 'vae', 'transformer', '3-reference-images'],
    homologationStatus: 'pending-real-gpu',
  },
  'minimax-h3': {
    family: 'minimax',
    runtime: ['native'],
    native: true,
    tasks: ['text-to-video-audio', 'first-last-frame-video-audio', 'reference-to-video-audio'],
    variants: ['t2va', 'fl2va', 'ref2va'],
    devices: ['cuda'],
    dtypes: ['bfloat16'],
    quantizations: ['none'],
    offloadModes: ['model'],
    requiresCuda: true,
    linuxOnly: false,
    minPython: '3.10',
    auxComponents: ['modular_model_index.json', 'transformer'],
    homologationStatus: 'pending-real-gpu',
  },
  pyramid: {
    family: 'pyramid-flow',
    runtime: ['native'],
    native: true,
    tasks: ['text-to-video', 'image-to-video'],
    variants: ['sd3', 'miniflux'],
    devices: ['cuda'],
    dtypes: ['bfloat16'],
    quantizations: ['none'],
    offloadModes: ['sequential'],
    requiresCuda: true,
    linuxOnly: false,
    minPython: '3.8.10',
    auxComponents: ['MULTIAI_PYTHON_PYRAMID'],
    homologationStatus: 'pending-real-gpu',
  },
  'pyramid-mini': {
    family: 'pyramid-flow',
    runtime: ['native'],
    native: true,
    tasks: ['text-to-video', 'image-to-video'],
    variants: ['default'],
    devices: ['cuda'],
    dtypes: ['bfloat16'],
    quantizations: ['none'],
    offloadModes: ['sequential'],
    requiresCuda: true,
    linuxOnly: false,
    minPython: '3.8.10',
    auxComponents: ['MULTIAI_PYTHON_PYRAMID'],
    homologationStatus: 'pending-real-gpu',
  },
  opensora: {
    family: 'opensora',
    runtime: ['native'],
    native: true,
    tasks: ['text-to-video'],
    variants: ['v2'],
    devices: ['cuda'],
    dtypes: ['bfloat16'],
    quantizations: ['none'],
    offloadModes: ['model'],
    requiresCuda: true,
    linuxOnly: true,
    minPython: '3.10',
    auxComponents: ['hunyuan_vae.safetensors', 'flux1-dev.safetensors', 'flux1-dev-ae.safetensors', 'google/t5-v1_1-xxl', 'openai/clip-vit-large-patch14'],
    homologationStatus: 'pending-real-gpu',
  },
  onlyflow: {
    family: 'onlyflow',
    runtime: ['native'],
    native: true,
    tasks: ['video-to-video-optical-flow'],
    variants: ['default'],
    devices: ['cuda'],
    dtypes: ['float16', 'float32'],
    quantizations: ['none'],
    offloadModes: ['model'],
    requiresCuda: true,
    linuxOnly: true,
    minPython: '3.12',
    auxComponents: ['stable-diffusion-v1-5', 'ip-adapter', 'animatediff-motion-adapter-v1-5-3', 'weights_fp16.ckpt', 'raft_large'],
    homologationStatus: 'pending-real-gpu',
  },
});

export function getModelCompatibility(modelId) {
  return VIDEO_MODEL_COMPATIBILITY_MATRIX[String(modelId || '').toLowerCase()] || null;
}

export function evaluateHostCompatibility({
  modelId,
  platform = process.platform,
  cudaAvailable = false,
  rocmAvailable = false,
  xpuAvailable = false,
  directmlAvailable = false,
  mpsAvailable = false,
  bitsandbytesAvailable = false,
  requestedQuantization = 'none',
  pythonVersion = null,
} = {}) {
  const spec = getModelCompatibility(modelId);
  if (!spec) {
    return { known: false, compatible: false, issues: ['Modelo desconhecido na matriz de compatibilidade.'], spec: null };
  }
  const issues = [];
  const anyGpuAvailable = Boolean(cudaAvailable || rocmAvailable || xpuAvailable || directmlAvailable || mpsAvailable);
  if (spec.linuxOnly && platform !== 'linux') {
    issues.push(`O adaptador ${modelId} requer Linux (WSL2/Linux em Windows).`);
  }
  if (spec.requiresCuda && !cudaAvailable) {
    issues.push(`O adaptador ${modelId} exige GPU NVIDIA com CUDA disponível.`);
  }
  if (spec.runtime.includes('diffusers') && !anyGpuAvailable) {
    issues.push(`Sem GPU CUDA/ROCm/XPU/DirectML/MPS detectada: ${modelId} executará apenas em CPU (FP32, sem offload e sem quantização bitsandbytes).`);
  }
  if (requestedQuantization === 'fp8' && spec.runtime.includes('diffusers')) {
    issues.push('FP8 está desabilitado nos adaptadores Diffusers.');
  } else if (requestedQuantization && requestedQuantization !== 'none' && !spec.quantizations.includes(requestedQuantization)) {
    issues.push(`Quantização ${requestedQuantization} não suportada pelo adaptador ${modelId}.`);
  } else if (['int4', 'int8'].includes(requestedQuantization) && (!cudaAvailable || !bitsandbytesAvailable)) {
    issues.push(`Quantização ${requestedQuantization} exige CUDA e bitsandbytes instalados.`);
  }
  if (spec.minPython && pythonVersion) {
    const actual = String(pythonVersion).split('.').slice(0, 2).map(Number);
    const req = String(spec.minPython).split('.').slice(0, 2).map(Number);
    if (spec.minPython === '3.8.10' && !String(pythonVersion).startsWith('3.8')) {
      issues.push(`O adaptador ${modelId} exige Python 3.8.10 (encontrado ${pythonVersion}).`);
    } else if (actual[0] < req[0] || (actual[0] === req[0] && actual[1] < req[1])) {
      issues.push(`O adaptador ${modelId} exige Python >= ${spec.minPython} (encontrado ${pythonVersion}).`);
    }
  }
  const blocking = issues.some(issue => !issue.startsWith('Sem GPU '));
  return {
    known: true,
    compatible: !blocking,
    warnings: issues.filter(issue => issue.startsWith('Sem GPU ')),
    issues: issues.filter(issue => !issue.startsWith('Sem GPU ')),
    spec,
  };
}

export function buildCompatibilityReport({ platform = process.platform, arch = process.arch, pythonState = null } = {}) {
  const cudaAvailable = Boolean(pythonState?.selected?.cuda?.available);
  const rocmAvailable = Boolean(pythonState?.selected?.rocm?.available);
  const xpuAvailable = Boolean(pythonState?.selected?.xpu?.available);
  const directmlAvailable = Boolean(pythonState?.selected?.directml?.available);
  const mpsAvailable = Boolean(pythonState?.selected?.mps?.available);
  const accelerators = Array.isArray(pythonState?.selected?.acceleratorDevices) ? pythonState.selected.acceleratorDevices : [];
  const gpuCount = accelerators.filter(item => ['cuda', 'rocm', 'xpu', 'directml'].includes(item.backend)).length;
  const bitsandbytesAvailable = Boolean(pythonState?.selected?.modules?.bitsandbytes);
  const pythonVersion = pythonState?.selected?.python || null;
  const models = Object.keys(VIDEO_MODEL_COMPATIBILITY_MATRIX).map(modelId => ({
    modelId,
    ...evaluateHostCompatibility({
      modelId,
      platform,
      cudaAvailable,
      rocmAvailable,
      xpuAvailable,
      directmlAvailable,
      mpsAvailable,
      bitsandbytesAvailable,
      pythonVersion,
    }),
  }));
  return {
    generatedAt: new Date().toISOString(),
    host: {
      platform,
      arch,
      platformPolicy: HARDWARE_PLATFORM_MATRIX[platform] || { status: 'unknown', accelerators: ['cpu'], bitsandbytesSupported: false },
      pythonVersion,
      torchVersion: pythonState?.selected?.torch || null,
      diffusersVersion: pythonState?.selected?.diffusers || null,
      cudaAvailable,
      rocmAvailable,
      xpuAvailable,
      directmlAvailable,
      mpsAvailable,
      gpuCount,
      multiGpu: gpuCount >= 2,
      bitsandbytesAvailable,
    },
    diffusersQuantizationPolicy: {
      supported: DIFFUSERS_SUPPORTED_QUANTIZATIONS,
      disabled: DIFFUSERS_DISABLED_QUANTIZATIONS,
    },
    summary: {
      totalModels: models.length,
      compatibleModels: models.filter(item => item.compatible).length,
      incompatibleModels: models.filter(item => !item.compatible).length,
      contractTested: models.filter(item => item.spec?.homologationStatus === 'contract-tested').length,
      pendingRealGpu: models.filter(item => item.spec?.homologationStatus === 'pending-real-gpu').length,
    },
    models,
  };
}

export function recommendMemoryExecutionPlan({
  modelId,
  freeVramBytes = null,
  freeRamBytes = null,
  weightsBytes = null,
  device = 'cpu',
  platform = process.platform,
  bitsandbytesAvailable = false,
} = {}) {
  const spec = getModelCompatibility(modelId);
  const dev = String(device || 'cpu').toLowerCase().split(':')[0];
  const offloadModes = spec?.offloadModes || ['none'];
  const quantizations = spec?.quantizations || ['none'];
  const dtypes = spec?.dtypes || ['float32'];
  const pickOffload = preferred => {
    for (const candidate of preferred) {
      if (offloadModes.includes(candidate)) return candidate;
    }
    return offloadModes[0] || 'none';
  };
  let dtype = dev === 'cpu' ? (dtypes.includes('float32') ? 'float32' : dtypes[0]) : (dtypes.includes('bfloat16') ? 'bfloat16' : dtypes[0]);
  if (dev === 'directml' || dev === 'mps') {
    dtype = dtypes.includes('float16') ? 'float16' : dtype;
  }
  const vram = Number.isFinite(Number(freeVramBytes)) && Number(freeVramBytes) > 0 ? Number(freeVramBytes) : null;
  const ram = Number.isFinite(Number(freeRamBytes)) && Number(freeRamBytes) > 0 ? Number(freeRamBytes) : null;
  const weights = Number.isFinite(Number(weightsBytes)) && Number(weightsBytes) > 0 ? Number(weightsBytes) : null;

  let offload = 'none';
  let quantization = 'none';
  let maxConcurrent = 1;
  const notes = [];

  if (dev === 'cpu') {
    offload = pickOffload(['none']);
    notes.push('CPU executa em FP32 sem offload GPU nem bitsandbytes.');
  } else if (vram !== null && weights !== null) {
    const headroomFactor = 1.45;
    if (vram >= weights * headroomFactor) {
      offload = pickOffload(['none', 'model']);
      maxConcurrent = Math.max(1, Math.min(4, Math.floor(vram / (weights * headroomFactor))));
      notes.push('VRAM livre comporta o modelo com folga.');
    } else if (vram >= weights * 0.75) {
      offload = pickOffload(['model', 'sequential', 'none']);
      if (dev === 'cuda' && platform === 'linux' && bitsandbytesAvailable && quantizations.includes('int8')) {
        quantization = 'int8';
      }
      notes.push('VRAM ajustada: offload de modelo recomendado para evitar OOM.');
    } else {
      offload = pickOffload(['sequential', 'model', 'none']);
      if (dev === 'cuda' && platform === 'linux' && bitsandbytesAvailable) {
        if (quantizations.includes('int4')) quantization = 'int4';
        else if (quantizations.includes('int8')) quantization = 'int8';
      }
      notes.push('VRAM reduzida em relação aos pesos: offload sequencial e/ou quantização recomendados.');
    }
  } else {
    offload = pickOffload(['model', 'sequential', 'none']);
    notes.push('Sem medição exata de VRAM/pesos: offload conservador selecionado.');
  }

  if (ram !== null && weights !== null && offload !== 'none' && ram < weights * 1.2) {
    notes.push('RAM do sistema próxima ao tamanho dos pesos; evite manter modelos adicionais em cache simultâneo.');
  }

  return {
    modelId: String(modelId || ''),
    knownModel: Boolean(spec),
    device: dev,
    dtype,
    offload,
    quantization,
    maxConcurrent,
    notes,
  };
}

const inferArtifactFamilyHint = value => {
  const raw = String(value || '').toLowerCase();
  if (!raw) return null;
  if (/cogvideo|cog2|cog5|cog15/.test(raw)) return 'cogvideox';
  if (/wan-?vace|wan2[12]|wan[-_]/.test(raw)) return 'wan';
  if (/hunyuan/.test(raw)) return 'hunyuan';
  if (/ltx/.test(raw)) return 'ltx';
  if (/animatediff|sd15|sd_1\.5|stable-diffusion-v1-5/.test(raw)) return 'animatediff';
  if (/svd|stable-video/.test(raw)) return 'svd';
  return null;
};

export function validateLoRAAndComponentCompatibility({
  modelId = '',
  vaePath = '',
  controlnetPath = '',
  controlAdapter = '',
  motionAdapterPath = '',
  loras = [],
} = {}) {
  const spec = getModelCompatibility(modelId);
  const modelFamily = spec?.family || inferArtifactFamilyHint(modelId);
  const issues = [];
  const warnings = [];

  if (motionAdapterPath) {
    const adapterHint = inferArtifactFamilyHint(motionAdapterPath);
    if (modelFamily && !['animatediff', 'onlyflow', 'sd15'].includes(modelFamily)) {
      issues.push(`MotionAdapter é compatível com pipelines AnimateDiff/SD1.5, não com ${modelId || modelFamily}.`);
    } else if (adapterHint && modelFamily && adapterHint !== modelFamily) {
      issues.push(`MotionAdapter (${adapterHint}) diverge da arquitetura (${modelFamily}).`);
    }
  }

  if (controlnetPath || controlAdapter) {
    if (controlAdapter && controlAdapter !== 'animatediff-controlnet' && spec?.controlAdapter && controlAdapter !== spec.controlAdapter) {
      issues.push(`Control adapter ${controlAdapter} não corresponde ao adaptador suportado por ${modelId} (${spec.controlAdapter}).`);
    }
    const cnHint = inferArtifactFamilyHint(controlnetPath);
    if (cnHint && modelFamily && cnHint !== modelFamily) {
      issues.push(`ControlNet (${cnHint}) incompatível com a arquitetura base (${modelFamily}).`);
    }
  }

  if (vaePath) {
    const vaeHint = inferArtifactFamilyHint(vaePath);
    if (vaeHint && modelFamily && vaeHint !== modelFamily) {
      issues.push(`VAE (${vaeHint}) não pertence à arquitetura ${modelFamily}.`);
    }
  }

  for (const item of Array.isArray(loras) ? loras : []) {
    const loraHint = inferArtifactFamilyHint(item?.path || item?.name || '');
    if (loraHint && modelFamily && loraHint !== modelFamily) {
      warnings.push(`LoRA "${item?.name || item?.path}" indica família ${loraHint}, diferente do checkpoint (${modelFamily}).`);
    }
  }

  return { compatible: issues.length === 0, modelFamily, issues, warnings };
}



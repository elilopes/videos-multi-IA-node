import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createPythonRuntimeManager } from '../server/python-runtime-manager.mjs';
import { createResourceManager } from '../server/resource-manager.mjs';

const root = process.cwd();
const manifestPath = path.resolve(process.env.MULTIAI_GPU_TEST_MATRIX_FILE || '');
if (!process.env.MULTIAI_GPU_TEST_MATRIX_FILE) {
  throw new Error('Defina MULTIAI_GPU_TEST_MATRIX_FILE apontando para o manifesto privado dos checkpoints e componentes reais.');
}
const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
const modelsRoot = path.resolve(manifest.modelsRoot || process.env.MULTIAI_MODELS_ROOT || path.join(root, 'data', 'models'));
const outputRoot = path.resolve(manifest.outputRoot || path.join(root, 'artifacts', 'cuda-validation'));
await fs.mkdir(outputRoot, { recursive: true });

const requiredCases = ['cog2', 'cog5', 'cog15', 'svd', 'wan', 'wan-vace', 'hunyuan', 'ltx', 'animatediff-controlnet'];
const supportedControl = {
  cog2: 'cogvideox-fun-control',
  cog5: 'cogvideox-fun-control',
  cog15: 'cogvideox-fun-control',
  'wan-vace': 'wan-vace',
  'animatediff-controlnet': 'animatediff-controlnet'
};
const cases = Array.isArray(manifest.cases) ? manifest.cases : [];
const byId = new Map(cases.map(item => [String(item.id || item.modelId), item]));
const missing = requiredCases.filter(id => !byId.has(id));
if (missing.length) throw new Error('Manifesto incompleto; faltam casos obrigatórios: ' + missing.join(', '));
if (byId.size !== cases.length) throw new Error('O manifesto contém IDs duplicados.');

function insideModelsRoot(value, label) {
  if (!value) throw new Error(label + ' é obrigatório.');
  const resolved = path.resolve(modelsRoot, value);
  if (path.relative(modelsRoot, resolved).startsWith('..') || path.isAbsolute(path.relative(modelsRoot, resolved))) {
    throw new Error(label + ' precisa estar dentro de modelsRoot: ' + value);
  }
  return resolved;
}
async function existing(value, label) {
  const resolved = insideModelsRoot(value, label);
  await fs.access(resolved);
  return resolved;
}
function validateCase(item) {
  const id = String(item.id || item.modelId);
  if (!item.modelId || !item.modelPath || !item.vaePath) throw new Error(id + ': modelId, modelPath e vaePath são obrigatórios.');
  if (!Array.isArray(item.loras) || item.loras.length === 0) throw new Error(id + ': informe ao menos uma LoRA real para validar aplicação na arquitetura.');
  if (item.loras.length > 8) throw new Error(id + ': máximo de oito LoRAs por caso.');
  const expected = supportedControl[id];
  if (expected && (!item.control || item.control.adapter !== expected)) {
    throw new Error(id + ': exige o adaptador de controle real ' + expected + '.');
  }
  if (!expected && item.control) throw new Error(id + ': não possui contrato de ControlNet/controle de vídeo registrado; não force um adaptador incompatível.');
  if (id.startsWith('cog') && item.control && !item.control.videoPath) throw new Error(id + ': CogVideoX Fun exige videoPath.');
  if (id === 'wan-vace' && !item.control?.videoPath) throw new Error('wan-vace: exige videoPath real.');
  if (id === 'animatediff-controlnet' && (!item.control?.imagePath || !item.control?.controlnetPath || !item.control?.motionAdapterPath)) {
    throw new Error('animatediff-controlnet: exige imagePath, controlnetPath e motionAdapterPath reais.');
  }
  if (id === 'svd' && !item.imagePath) throw new Error('svd: exige imagePath real.');
}
const resourceManager = createResourceManager();
const runtime = createPythonRuntimeManager({ projectRoot: root, modelsRoot, resourceManager });
let state = await runtime.detect();
if (!state.compatible) state = await runtime.provision();
if (!state.compatible) throw new Error('Ambiente Python/PyTorch/Diffusers incompatível.');
if (!state.selected?.cuda?.available) throw new Error('HOMOLOGAÇÃO BLOQUEADA: torch.cuda.is_available() não confirmou CUDA.');
const inspect = await runtime.invoke('inspect', { device: 'cuda' }, { timeout: 120000 });
if (!inspect?.device || inspect.device !== 'cuda') throw new Error('Worker Diffusers não confirmou execução no dispositivo CUDA.');
const torch = String(inspect.torch || '');
const diffusers = String(inspect.diffusers || '');
if (!torch || !diffusers) throw new Error('Worker não informou versões de PyTorch e Diffusers.');

const results = [];
for (const id of requiredCases) {
  const item = byId.get(id);
  const startedAt = new Date().toISOString();
  try {
    validateCase(item);
    const modelPath = await existing(item.modelPath, id + '.modelPath');
    const vaePath = await existing(item.vaePath, id + '.vaePath');
    const loras = [];
    for (let index = 0; index < item.loras.length; index++) {
      const lora = item.loras[index];
      loras.push({ path: await existing(lora.path, id + '.loras[' + index + '].path'), weight: Number(lora.weight ?? 1) });
    }
    const payload = {
      modelId: item.modelId, modelPath, vaePath, loras,
      prompt: item.prompt || 'A cinematic, detailed, coherent motion sequence.',
      device: 'cuda', dtype: item.dtype || 'float16', offload: item.offload || 'model',
      scheduler: item.scheduler || 'default', steps: Number(item.steps || 8),
      frames: Number(item.frames || 8), width: Number(item.width || 512),
      height: Number(item.height || 512), fps: Number(item.fps || 8),
      seed: Number(item.seed ?? 20261226), guidanceScale: Number(item.guidanceScale ?? 5),
      outputRoot
    };
    if (item.imagePath) payload.imagePath = await existing(item.imagePath, id + '.imagePath');
    if (item.control) {
      payload.controlAdapter = item.control.adapter;
      payload.controlnetScale = Number(item.control.scale ?? 1);
      if (item.control.videoPath) payload.controlVideoPath = await existing(item.control.videoPath, id + '.control.videoPath');
      if (item.control.imagePath) payload.imagePath = await existing(item.control.imagePath, id + '.control.imagePath');
      if (item.control.controlnetPath) payload.controlnetPath = await existing(item.control.controlnetPath, id + '.control.controlnetPath');
      if (item.control.motionAdapterPath) payload.motionAdapterPath = await existing(item.control.motionAdapterPath, id + '.control.motionAdapterPath');
      if (item.control.maskPath) payload.maskPath = await existing(item.control.maskPath, id + '.control.maskPath');
    }
    const generated = await runtime.invoke('generate_video', payload, { timeout: Number(item.timeoutMs || 6 * 60 * 60 * 1000) });
    const videoPath = path.resolve(generated.path);
    await fs.access(videoPath);
    const probe = spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,nb_read_frames', '-of', 'json', videoPath], { encoding: 'utf8', timeout: 30000 });
    if (probe.error) throw probe.error;
    if (probe.status !== 0) throw new Error('ffprobe: ' + String(probe.stderr || '').slice(-1500));
    const stream = JSON.parse(probe.stdout).streams?.[0];
    const frameCount = Number(stream?.nb_read_frames);
    if (!stream || !(Number(stream.width) > 0) || !(Number(stream.height) > 0) || !(frameCount > 0)) {
      throw new Error('Inferência não gerou um vídeo com stream e frames válidos.');
    }
    const memorySnapshot = await resourceManager.snapshot();
    results.push({
      id, status: 'passed', startedAt, finishedAt: new Date().toISOString(),
      modelId: item.modelId, pipelineClass: generated.pipelineClass, device: generated.device,
      torch, diffusers, width: Number(stream.width), height: Number(stream.height),
      frames: frameCount, output: videoPath, compatibility: generated.compatibility || [],
      controlAdapter: generated.controlAdapter || 'not-applicable: upstream pipeline has no registered control contract',
      loraCount: loras.length, vaePath, memorySnapshot
    });
  } catch (error) {
    results.push({ id, status: 'failed', startedAt, finishedAt: new Date().toISOString(), error: String(error?.stack || error) });
  }
}
await runtime.unload().catch(() => {});
const finalResources = await resourceManager.snapshot();
const report = {
  schemaVersion: 2, createdAt: new Date().toISOString(), device: 'cuda',
  gpu: state.selected?.cuda || null, torch, diffusers,
  requiredCases, results,
  leakedReservations: finalResources.reservations.length,
  finalResources,
  passed: results.filter(item => item.status === 'passed').length,
  failed: results.filter(item => item.status === 'failed').length + (finalResources.reservations.length ? 1 : 0)
};
const reportPath = path.join(outputRoot, 'cuda-diffusers-matrix-report.json');
await fs.writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
process.stdout.write(JSON.stringify({ reportPath, passed: report.passed, failed: report.failed, leakedReservations: report.leakedReservations, gpu: report.gpu }, null, 2) + '\n');
if (report.failed) process.exitCode = 1;

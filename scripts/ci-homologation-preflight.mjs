import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createPythonRuntimeManager } from '../server/python-runtime-manager.mjs';

function compareVersions(a, b) {
  const pa = String(a || '').split(/[.+_-]/).map(n => parseInt(n, 10));
  const pb = String(b || '').split(/[.+_-]/).map(n => parseInt(n, 10));
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = Number.isFinite(pa[i]) ? pa[i] : 0;
    const vb = Number.isFinite(pb[i]) ? pb[i] : 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }
  return 0;
}
import { createResourceManager } from '../server/resource-manager.mjs';
import { collectHostMemoryTelemetry } from '../server/memory-telemetry.mjs';
import { getActivePythonWorkers } from '../server/python-worker-client.mjs';
import { buildCertificationMatrix } from '../server/certification-matrix.mjs';

const VALID_SUITES = new Set([
  'diffusers',
  'gguf',
  'transformers',
  'residency',
  'quantization',
  'offload-recovery',
  'accelerators',
  'real-video',
  'integrated-production',
  'concurrency-stress',
  'multi-gpu',
  'benchmark',
]);

const VALID_DEVICES = new Set(['auto', 'cuda', 'rocm', 'xpu', 'directml', 'mps']);
const VALID_TARGETS = new Set(['cuda-mps', 'rocm', 'xpu', 'directml', 'multi-gpu', 'all']);

export function resolveCiTargets({
  suite = 'real-video',
  device = 'auto',
  target = 'cuda-mps',
} = {}) {
  const normSuite = String(suite || 'real-video').trim().toLowerCase() || 'real-video';
  const normDevice = String(device || 'auto').trim().toLowerCase() || 'auto';
  const normTarget = String(target || 'cuda-mps').trim().toLowerCase() || 'cuda-mps';

  if (!VALID_SUITES.has(normSuite)) {
    throw new Error(`Suíte de homologação desconhecida: ${suite}`);
  }
  if (!VALID_DEVICES.has(normDevice)) {
    throw new Error(`Dispositivo inválido para CI: ${device}`);
  }
  if (!VALID_TARGETS.has(normTarget)) {
    throw new Error(`Grupo de runners alvo inválido: ${target}`);
  }

  return {
    suite: normSuite,
    device: normDevice,
    target: normTarget,
    selectedGroups: normTarget === 'all' ? ['cuda-mps', 'rocm', 'xpu', 'directml', 'multi-gpu'] : [normTarget],
  };
}

/**
 * Runtime and dependency evolutionary compatibility audit (4.28):
 * Verifies Python, PyTorch, Diffusers, Transformers, Safetensors, and accelerator stacks,
 * flagging version mismatches or driver/framework gaps cleanly.
 */
export function auditRuntimeCompatibility({
  pythonState = null,
  platform = process.platform,
  arch = process.arch,
  minPython = '3.10.0',
  minDiffusers = '0.32.2',
} = {}) {
  const selected = pythonState?.selected || null;
  const pythonVersion = selected?.python || null;
  const torchVersion = selected?.torch || selected?.modules?.torch || null;
  const diffusersVersion = selected?.diffusers || selected?.modules?.diffusers || null;
  const transformersVersion = selected?.modules?.transformers || null;
  const safetensorsVersion = selected?.modules?.safetensors || null;

  const warnings = [];
  const incompatibilities = [];

  if (!selected?.available) {
    warnings.push('Nenhum interpretador Python compatível selecionado para inferência local neste host.');
  } else {
    if (pythonVersion && compareVersions(pythonVersion, minPython) < 0) {
      incompatibilities.push(`Python ${pythonVersion} inferior ao mínimo exigido (${minPython}).`);
    }
    if (!torchVersion) {
      warnings.push('PyTorch não instalado no ambiente Python selecionado.');
    }
    if (diffusersVersion && compareVersions(diffusersVersion, minDiffusers) < 0) {
      incompatibilities.push(`Diffusers ${diffusersVersion} inferior ao mínimo exigido (${minDiffusers}).`);
    }
    if (platform === 'win32' && selected?.modules?.bitsandbytes) {
      warnings.push('bitsandbytes detectado no Windows; quantização Diffusers INT4/INT8 permanece homologada apenas em Linux x64 + CUDA.');
    }
    if (platform === 'darwin' && selected?.mps?.available && process.env.PYTORCH_ENABLE_MPS_FALLBACK !== '1') {
      warnings.push('Apple MPS disponível sem PYTORCH_ENABLE_MPS_FALLBACK=1 no ambiente; defina fallback para operadores não suportados em MPS.');
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    platform,
    arch,
    compatible: Boolean(selected?.available) && incompatibilities.length === 0,
    versions: {
      python: pythonVersion,
      torch: torchVersion,
      diffusers: diffusersVersion,
      transformers: transformersVersion,
      safetensors: safetensorsVersion,
    },
    accelerators: {
      cuda: Boolean(selected?.cuda?.available),
      rocm: Boolean(selected?.rocm?.available),
      xpu: Boolean(selected?.xpu?.available),
      directml: Boolean(selected?.directml?.available),
      mps: Boolean(selected?.mps?.available),
    },
    incompatibilities,
    warnings,
  };
}

/**
 * Operational crash recovery & leftover state diagnostics (4.29):
 * Inspects persisted orchestrator jobs (identifying interrupted/uncertain states),
 * orphan Python worker PIDs, and stale .partial weight downloads.
 */
export async function auditOperationalRecovery({
  dataDir = path.join(process.cwd(), 'data'),
  modelsDir = path.join(process.cwd(), 'data', 'models'),
  activeWorkers = getActivePythonWorkers(),
} = {}) {
  const orchestratorPath = path.join(dataDir, 'video-orchestrator.json');
  let orchestratorSummary = { exists: false, unreadable: false, queuedJobs: 0, interruptedJobs: 0, failedJobs: 0, totalJobs: 0 };

  try {
    const raw = await fs.readFile(orchestratorPath, 'utf8');
    const parsed = JSON.parse(raw);
    const jobs = Array.isArray(parsed?.jobs) ? parsed.jobs : [];
    orchestratorSummary = {
      exists: true,
      unreadable: false,
      totalJobs: jobs.length,
      queuedJobs: jobs.filter(j => j?.status === 'queued').length,
      interruptedJobs: jobs.filter(j => ['interrupted', 'submitting'].includes(j?.status)).length,
      failedJobs: jobs.filter(j => j?.status === 'failed').length,
    };
  } catch (error) {
    if (error.code !== 'ENOENT') {
      orchestratorSummary = { ...orchestratorSummary, exists: true, unreadable: true, error: error.message };
    }
  }

  const partialFiles = [];
  async function scanPartials(dir, depth = 0) {
    if (depth > 3) return;
    let entries = [];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await scanPartials(full, depth + 1);
      } else if (entry.isFile() && (entry.name.endsWith('.partial') || entry.name.endsWith('.tmp'))) {
        partialFiles.push(path.relative(modelsDir, full));
      }
    }
  }
  await scanPartials(modelsDir);

  const orphanWorkers = Array.isArray(activeWorkers) ? activeWorkers : [];
  const clean = !orchestratorSummary.unreadable && orchestratorSummary.interruptedJobs === 0 && orphanWorkers.length === 0 && partialFiles.length === 0;

  return {
    checkedAt: new Date().toISOString(),
    clean,
    orchestrator: orchestratorSummary,
    orphanWorkersCount: orphanWorkers.length,
    orphanWorkers,
    partialFilesCount: partialFiles.length,
    partialFiles,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const readFlag = (name, fallback = '') => {
    const idx = args.indexOf(name);
    return idx >= 0 && args[idx + 1] ? String(args[idx + 1]) : fallback;
  };

  const projectRoot = process.cwd();
  const ciTargets = resolveCiTargets({
    suite: readFlag('--suite', process.env.MULTIAI_CI_SUITE || 'real-video'),
    device: readFlag('--device', process.env.MULTIAI_CI_DEVICE || 'auto'),
    target: readFlag('--target', process.env.MULTIAI_CI_TARGET || 'cuda-mps'),
  });

  const resourceManager = createResourceManager({ telemetry: () => collectHostMemoryTelemetry() });
  const pyManager = createPythonRuntimeManager({ projectRoot, resourceManager });
  const pythonState = await pyManager.detect().catch(() => null);

  const compatibilityAudit = auditRuntimeCompatibility({ pythonState });
  const recoveryAudit = await auditOperationalRecovery({
    dataDir: path.join(projectRoot, 'data'),
    modelsDir: path.resolve(process.env.MULTIAI_MODELS_ROOT || path.join(projectRoot, 'data', 'models')),
  });
  const certificationMatrix = await buildCertificationMatrix({
    projectRoot,
    hostCapabilities: {
      platform: process.platform,
      arch: process.arch,
      cudaAvailable: compatibilityAudit.accelerators.cuda,
      rocmAvailable: compatibilityAudit.accelerators.rocm,
      xpuAvailable: compatibilityAudit.accelerators.xpu,
      directmlAvailable: compatibilityAudit.accelerators.directml,
      mpsAvailable: compatibilityAudit.accelerators.mps,
      bitsandbytesAvailable: Boolean(pythonState?.selected?.modules?.bitsandbytes),
      pythonVersion: compatibilityAudit.versions.python,
    },
  });

  const out = {
    checkedAt: new Date().toISOString(),
    host: { platform: process.platform, arch: process.arch, release: os.release(), node: process.versions.node },
    ciTargets,
    compatibilityAudit,
    recoveryAudit,
    certificationSummary: certificationMatrix.summary,
    approvalChecklist: certificationMatrix.approvalChecklist,
  };

  const certOut = readFlag('--certification-out');
  if (certOut) {
    const resolvedOut = path.resolve(certOut);
    await fs.mkdir(path.dirname(resolvedOut), { recursive: true });
    await fs.writeFile(resolvedOut, JSON.stringify(certificationMatrix, null, 2), { mode: 0o600 });
  }

  const preflightOut = readFlag('--preflight-out');
  if (preflightOut) {
    const resolvedPre = path.resolve(preflightOut);
    await fs.mkdir(path.dirname(resolvedPre), { recursive: true });
    await fs.writeFile(resolvedPre, JSON.stringify(out, null, 2), { mode: 0o600 });
  }

  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
}

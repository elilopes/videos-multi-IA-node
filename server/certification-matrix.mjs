import path from 'node:path';
import fs from 'node:fs/promises';
import {
  VIDEO_MODEL_COMPATIBILITY_MATRIX,
  HARDWARE_PLATFORM_MATRIX,
  DIFFUSERS_SUPPORTED_QUANTIZATIONS,
  DIFFUSERS_DISABLED_QUANTIZATIONS,
  evaluateHostCompatibility,
} from './hardware-compatibility-matrix.mjs';

export const CERTIFICATION_STATES = Object.freeze({
  DECLARED: 'declared',
  CONTRACT_TESTED: 'contract-tested',
  HARDWARE_CERTIFIED: 'hardware-certified',
  PARTIALLY_HARDWARE_CERTIFIED: 'partially-hardware-certified',
  PENDING_REAL_GPU: 'pending-real-gpu',
  UNSUPPORTED: 'unsupported',
});

export const CERTIFICATION_STATE_LABELS = Object.freeze({
  declared: 'Declarado',
  'contract-tested': 'Testado em contrato',
  'hardware-certified': 'Homologado em hardware real',
  'partially-hardware-certified': 'Parcialmente homologado em hardware real',
  'pending-real-gpu': 'Pendente de GPU física',
  unsupported: 'Não suportado neste ambiente',
});

const DEFAULT_REPORT_DIRS = (root) => [
  path.join(root, 'data', 'local-ai', 'outputs', 'validation-reports'),
  path.join(root, 'artifacts'),
];

async function readJsonReports(dirs) {
  const reports = [];
  for (const dir of dirs) {
    let entries = [];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const fullPath = path.join(dir, entry.name);
      try {
        const parsed = JSON.parse(await fs.readFile(fullPath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          reports.push({ file: fullPath, data: parsed });
        }
      } catch {
        // Ignore malformed or unrelated non-certification JSON files
      }
    }
  }
  return reports;
}

function normalizeConcreteDevice(rawDevice) {
  if (typeof rawDevice !== 'string') return null;
  const cleaned = rawDevice.trim().toLowerCase();
  if (!cleaned || cleaned === 'auto' || cleaned === 'unknown') return null;
  return cleaned;
}

function validateEvidenceProvenance(record) {
  const reasons = [];
  if (!record.modelId) reasons.push('modelId ausente.');
  if (!record.task || record.task === '*') reasons.push('Tarefa específica ausente ou curinga "*" (não é permitido certificar tarefas genéricas).');
  if (!normalizeConcreteDevice(record.device)) reasons.push('Dispositivo físico efetivo ausente ou "auto".');
  if (!record.executedAt || !Number.isFinite(Date.parse(record.executedAt))) reasons.push('Timestamp executedAt ausente ou inválido.');
  if (record.verified !== true) reasons.push('Saída sem verificação independente aprovada.');
  return reasons;
}

function normalizeEvidence(reports) {
  const evidenceByKey = new Map();
  const acceleratorReports = [];
  const combinations = [];
  const rejectedEvidence = [];

  const pushCombination = (record) => {
    combinations.push({
      executionId: record.executionId || null,
      suiteExecutionId: record.suiteExecutionId || null,
      sourceFile: record.sourceFile,
      suite: record.suite,
      executedAt: record.executedAt || null,
      os: record.os || record.platform || null,
      arch: record.arch || null,
      driverVersion: record.driverVersion || null,
      cudaVersion: record.cudaVersion || null,
      rocmVersion: record.rocmVersion || null,
      torchVersion: record.torchVersion || null,
      runtime: record.runtime || null,
      modelId: record.modelId || null,
      modelVariant: record.modelVariant || null,
      task: record.task || null,
      dtype: record.dtype || null,
      quantization: record.quantization || 'none',
      device: normalizeConcreteDevice(record.device),
      checkpointHash: record.checkpointHash || null,
      outputSha256: record.outputSha256 || null,
      seed: record.seed ?? null,
      verified: Boolean(record.verified),
    });
  };

  const addTaskEvidence = (modelId, task, record) => {
    const cleanDevice = normalizeConcreteDevice(record.device);
    const normalized = { ...record, modelId, task, device: cleanDevice };
    const issues = validateEvidenceProvenance(normalized);
    if (issues.length > 0) {
      rejectedEvidence.push({
        sourceFile: record.sourceFile,
        suite: record.suite,
        modelId: modelId || null,
        task: task || null,
        executionId: record.executionId || null,
        reasons: issues,
      });
      return false;
    }
    const key = `${String(modelId).toLowerCase()}::${String(task).toLowerCase()}`;
    const existing = evidenceByKey.get(key) || [];
    existing.push(normalized);
    evidenceByKey.set(key, existing);
    pushCombination(normalized);
    return true;
  };

  for (const { file, data } of reports) {
    if (data.suite === 'real-video-models' && Array.isArray(data.results)) {
      for (const item of data.results) {
        if (item?.status === 'skipped') continue;
        const isVerified = item?.verified === true || item?.verification?.valid === true;
        if (item?.status !== 'passed' || !isVerified) {
          rejectedEvidence.push({
            sourceFile: file,
            suite: data.suite,
            modelId: item?.modelId || null,
            task: item?.task || null,
            reasons: ['Execução falhou ou não possui verificação de mídia aprovada.'],
          });
          continue;
        }
        addTaskEvidence(item.modelId, item.task, {
          executionId: item.executionId || data.executionId || null,
          suiteExecutionId: item.suiteExecutionId || data.executionId || null,
          sourceFile: file,
          suite: data.suite,
          executedAt: item.executedAt || data.executedAt || null,
          os: data.host?.platform || null,
          platform: data.host?.platform || null,
          arch: data.host?.arch || null,
          driverVersion: item.driverVersion || data.host?.driverVersion || null,
          cudaVersion: item.cudaVersion || data.host?.cudaVersion || null,
          rocmVersion: item.rocmVersion || data.host?.rocmVersion || null,
          torchVersion: item.torchVersion || data.host?.torchVersion || null,
          device: item.device || null,
          modelVariant: item.modelVariant || 'default',
          dtype: item.dtype || null,
          quantization: item.quantization || 'none',
          checkpointHash: item.checkpointHash || null,
          outputSha256: item.outputSha256 || null,
          seed: item.seed ?? null,
          runtime: item.runtime || null,
          durationMs: item.durationMs ?? null,
          verified: true,
        });
      }
      continue;
    }

    if (data.suite === 'real-accelerators') {
      const items = Array.isArray(data.results) ? data.results : [data];
      for (const item of items) {
        if (item?.status === 'skipped') continue;
        const isVerified = item?.verified === true || item?.result?.verification?.valid === true || item?.verification?.valid === true;
        const reportedDevice = normalizeConcreteDevice(item?.device || item?.actualDevice);
        if (item?.status !== 'passed' || !isVerified || !reportedDevice) {
          rejectedEvidence.push({
            sourceFile: file,
            suite: 'real-accelerators',
            modelId: item?.modelId || null,
            task: item?.task || null,
            reasons: [!reportedDevice ? 'Dispositivo físico efetivo não informado pelo worker.' : 'Execução sem verificação válida.'],
          });
          continue;
        }
        const accRecord = {
          executionId: item.executionId || data.executionId || null,
          suiteExecutionId: item.suiteExecutionId || data.executionId || null,
          sourceFile: file,
          suite: 'real-accelerators',
          backend: item.backend || null,
          device: reportedDevice,
          os: item.platform || data.host?.platform || null,
          arch: item.arch || data.host?.arch || null,
          hardware: item.hardware || null,
          driverVersion: item.driver?.version || item.driver?.driverVersion || (typeof item.driver === 'string' ? item.driver : null),
          cudaVersion: item.driver?.cudaVersion || null,
          rocmVersion: item.driver?.rocmVersion || null,
          torchVersion: item.torchVersion || data.host?.torchVersion || null,
          runtime: item.runtime || 'diffusers',
          modelId: item.modelId || null,
          modelVariant: item.modelVariant || 'default',
          task: item.task || null,
          dtype: item.dtype || null,
          quantization: item.quantization || 'none',
          checkpointHash: item.checkpointHash || null,
          outputSha256: item.result?.outputSha256 || item.outputSha256 || null,
          seed: item.seed ?? null,
          executedAt: item.executedAt || data.executedAt || null,
          verified: true,
        };
        acceleratorReports.push(accRecord);
        if (accRecord.modelId && accRecord.task) {
          addTaskEvidence(accRecord.modelId, accRecord.task, accRecord);
        } else {
          pushCombination(accRecord);
        }
      }
      continue;
    }

    if (data.suite === 'real-multi-gpu' && data.ok === true && Array.isArray(data.results)) {
      const passedStages = data.results.filter(r => r?.status === 'passed');
      for (const stage of passedStages) {
        const dev = normalizeConcreteDevice(stage.reportedDevice || stage.targetDevice || stage.selectedDevice);
        if (!dev) continue;
        pushCombination({
          executionId: data.executionId || null,
          sourceFile: file,
          suite: 'real-multi-gpu',
          executedAt: data.executedAt || null,
          os: data.host?.platform || null,
          torchVersion: data.host?.torchVersion || null,
          runtime: 'diffusers',
          modelId: stage.modelId || null,
          task: stage.stage,
          device: dev,
          verified: true,
        });
      }
      continue;
    }

    if (data.suite === 'benchmark-runtimes' && Array.isArray(data.results)) {
      // Benchmarks inform performance metrics in executedCombinations, NEVER certify model tasks
      for (const item of data.results) {
        const isVerified = item?.verification?.valid === true;
        if (item?.status !== 'passed' || !isVerified || !item.modelId) continue;
        pushCombination({
          executionId: data.executionId || null,
          sourceFile: file,
          suite: 'benchmark-runtimes',
          executedAt: data.executedAt || null,
          os: data.host?.platform || null,
          runtime: item.runtime || null,
          modelId: item.modelId,
          task: 'benchmark',
          dtype: item.dtype || null,
          quantization: item.quantization || 'none',
          device: item.device || 'auto',
          verified: true,
        });
      }
      continue;
    }

    if (data.suite === 'integrated-production-flow') {
      if (data.ok === true && data.modelId) {
        addTaskEvidence(data.modelId, data.task || null, {
          executionId: data.executionId || null,
          sourceFile: file,
          suite: data.suite,
          executedAt: data.executedAt || null,
          os: data.host?.platform || null,
          device: data.device || null,
          runtime: data.runtime || null,
          durationMs: data.durationMs ?? null,
          verified: data.verified === true,
        });
      }
      continue;
    }

    if (data.modelId && data.verified === true && data.status === 'passed') {
      addTaskEvidence(data.modelId, data.task || null, {
        executionId: data.executionId || null,
        sourceFile: file,
        suite: data.suite || 'adapter-validation',
        executedAt: data.executedAt || data.verifiedAt || null,
        os: data.platform || null,
        platform: data.platform || null,
        arch: data.arch || null,
        driverVersion: data.driverVersion || null,
        cudaVersion: data.cudaVersion || null,
        torchVersion: data.torchVersion || null,
        device: data.device || null,
        modelVariant: data.modelVariant || 'default',
        dtype: data.dtype || null,
        quantization: data.quantization || 'none',
        checkpointHash: data.checkpointHash || null,
        outputSha256: data.outputSha256 || null,
        seed: data.seed ?? null,
        runtime: data.runtime || null,
        durationMs: data.durationMs ?? null,
        verified: true,
      });
    }
  }

  for (const list of evidenceByKey.values()) {
    list.sort((a, b) => String(a.executedAt || '').localeCompare(String(b.executedAt || '')));
  }
  return { evidenceByKey, acceleratorReports, combinations, rejectedEvidence };
}

function classifyUncertifiedState({ modelId, spec, hostCapabilities = null }) {
  if (hostCapabilities) {
    const compat = evaluateHostCompatibility({
      modelId,
      platform: hostCapabilities.platform || process.platform,
      cudaAvailable: Boolean(hostCapabilities.cudaAvailable),
      rocmAvailable: Boolean(hostCapabilities.rocmAvailable),
      xpuAvailable: Boolean(hostCapabilities.xpuAvailable),
      directmlAvailable: Boolean(hostCapabilities.directmlAvailable),
      mpsAvailable: Boolean(hostCapabilities.mpsAvailable),
      bitsandbytesAvailable: Boolean(hostCapabilities.bitsandbytesAvailable),
      pythonVersion: hostCapabilities.pythonVersion || null,
    });
    if (!compat.compatible) {
      const issuesText = compat.issues.join(' ');
      const osBlocked = /exclusivo para Linux|macOS|Apple Silicon|Windows/i.test(issuesText) && !/neste host|disponível/i.test(issuesText);
      const darwinCudaBlocked = (hostCapabilities.platform || process.platform) === 'darwin' && spec.requiresCuda;
      if (spec.linuxOnly && (hostCapabilities.platform || process.platform) !== 'linux') {
        return { state: CERTIFICATION_STATES.UNSUPPORTED, reason: issuesText };
      }
      if (darwinCudaBlocked || osBlocked) {
        return { state: CERTIFICATION_STATES.UNSUPPORTED, reason: issuesText };
      }
      if (/CUDA|GPU|ROCm|XPU|DirectML|MPS|acelerador/i.test(issuesText)) {
        return { state: CERTIFICATION_STATES.PENDING_REAL_GPU, reason: issuesText };
      }
      return { state: CERTIFICATION_STATES.UNSUPPORTED, reason: issuesText };
    }
  }

  if (spec.homologationStatus === CERTIFICATION_STATES.CONTRACT_TESTED) {
    return { state: CERTIFICATION_STATES.CONTRACT_TESTED, reason: 'Coberto por testes automatizados de contrato; aguardando relatório de execução em hardware real.' };
  }
  if (spec.homologationStatus === CERTIFICATION_STATES.PENDING_REAL_GPU) {
    return { state: CERTIFICATION_STATES.PENDING_REAL_GPU, reason: 'Declarado na matriz; aguardando GPU física compatível e checkpoint local para homologação.' };
  }
  return { state: CERTIFICATION_STATES.DECLARED, reason: 'Adaptador declarado; aguardando testes de contrato e hardware.' };
}

/**
 * Consolidates compatibility declarations, automated contract coverage, and
 * real hardware validation reports on disk into strict granular certification tiers.
 *
 * Guarantees:
 * - Wildcard '*' evidence NEVER certifies individual tasks
 * - Benchmarks NEVER certify model tasks
 * - Reports without effective physical device, explicit task, executedAt, or verification are rejected
 * - Chronological history per (model, task) is preserved across runs
 */
export async function buildCertificationMatrix({
  projectRoot = process.cwd(),
  reportDirs = null,
  hostCapabilities = null,
} = {}) {
  const dirs = Array.isArray(reportDirs) && reportDirs.length ? reportDirs : DEFAULT_REPORT_DIRS(projectRoot);
  const rawReports = await readJsonReports(dirs);
  const { evidenceByKey, acceleratorReports, combinations, rejectedEvidence } = normalizeEvidence(rawReports);

  const entries = [];
  for (const [modelId, spec] of Object.entries(VIDEO_MODEL_COMPATIBILITY_MATRIX)) {
    const taskEvidence = {};
    let hardwareCertifiedTasks = 0;
    const baseState = classifyUncertifiedState({ modelId, spec, hostCapabilities });

    for (const task of spec.tasks) {
      const exact = evidenceByKey.get(`${modelId.toLowerCase()}::${task.toLowerCase()}`) || [];
      if (exact.length > 0) hardwareCertifiedTasks += 1;
      const taskTier = exact.length > 0 ? CERTIFICATION_STATES.HARDWARE_CERTIFIED : baseState.state;
      const latest = exact.length > 0 ? exact[exact.length - 1] : null;
      taskEvidence[task] = {
        tier: taskTier,
        label: CERTIFICATION_STATE_LABELS[taskTier],
        evidenceCount: exact.length,
        latestExecutionId: latest?.executionId || null,
        latestDevice: latest?.device || null,
        latestExecutedAt: latest?.executedAt || null,
        evidence: exact,
        history: exact,
      };
    }

    const overallTier = hardwareCertifiedTasks === spec.tasks.length && spec.tasks.length > 0
      ? CERTIFICATION_STATES.HARDWARE_CERTIFIED
      : hardwareCertifiedTasks > 0
        ? CERTIFICATION_STATES.PARTIALLY_HARDWARE_CERTIFIED
        : baseState.state;

    entries.push({
      modelId,
      family: spec.family,
      runtime: spec.runtime,
      native: Boolean(spec.native),
      tasks: spec.tasks,
      devices: spec.devices,
      dtypes: spec.dtypes,
      quantizations: spec.quantizations,
      linuxOnly: Boolean(spec.linuxOnly),
      requiresCuda: Boolean(spec.requiresCuda),
      certificationTier: overallTier,
      certificationLabel: CERTIFICATION_STATE_LABELS[overallTier] || overallTier,
      statusReason: overallTier === CERTIFICATION_STATES.HARDWARE_CERTIFIED ? 'Homologado por relatórios verificados para todas as tarefas declaradas.' : baseState.reason,
      declaredMatrixStatus: spec.homologationStatus,
      certifiedTasks: hardwareCertifiedTasks,
      totalTasks: spec.tasks.length,
      taskEvidence,
    });
  }

  const familySummary = {};
  for (const entry of entries) {
    if (!familySummary[entry.family]) {
      familySummary[entry.family] = {
        models: 0,
        hardwareCertified: 0,
        partiallyHardwareCertified: 0,
        contractTested: 0,
        pendingRealGpu: 0,
        declared: 0,
        unsupported: 0,
      };
    }
    const bucket = familySummary[entry.family];
    bucket.models += 1;
    if (entry.certificationTier === CERTIFICATION_STATES.HARDWARE_CERTIFIED) bucket.hardwareCertified += 1;
    else if (entry.certificationTier === CERTIFICATION_STATES.PARTIALLY_HARDWARE_CERTIFIED) bucket.partiallyHardwareCertified += 1;
    else if (entry.certificationTier === CERTIFICATION_STATES.CONTRACT_TESTED) bucket.contractTested += 1;
    else if (entry.certificationTier === CERTIFICATION_STATES.PENDING_REAL_GPU) bucket.pendingRealGpu += 1;
    else if (entry.certificationTier === CERTIFICATION_STATES.UNSUPPORTED) bucket.unsupported += 1;
    else bucket.declared += 1;
  }

  const byRuntime = {};
  for (const rt of ['diffusers', 'native']) {
    const subset = entries.filter(e => e.runtime.includes(rt));
    byRuntime[rt] = {
      models: subset.length,
      hardwareCertified: subset.filter(e => e.certificationTier === CERTIFICATION_STATES.HARDWARE_CERTIFIED).length,
      partiallyHardwareCertified: subset.filter(e => e.certificationTier === CERTIFICATION_STATES.PARTIALLY_HARDWARE_CERTIFIED).length,
      contractTested: subset.filter(e => e.certificationTier === CERTIFICATION_STATES.CONTRACT_TESTED).length,
      pendingRealGpu: subset.filter(e => e.certificationTier === CERTIFICATION_STATES.PENDING_REAL_GPU).length,
      unsupported: subset.filter(e => e.certificationTier === CERTIFICATION_STATES.UNSUPPORTED).length,
    };
  }

  const byOs = {};
  for (const osName of ['linux', 'win32', 'darwin']) {
    const certifiedOnOs = new Set(
      combinations.filter(c => c.verified && c.os === osName && c.modelId).map(c => c.modelId)
    );
    let supportedOnOs = 0;
    let unsupportedOnOs = 0;
    for (const [modelId, spec] of Object.entries(VIDEO_MODEL_COMPATIBILITY_MATRIX)) {
      if ((spec.linuxOnly && osName !== 'linux') || (spec.requiresCuda && osName === 'darwin')) {
        unsupportedOnOs += 1;
      } else {
        supportedOnOs += 1;
      }
      void modelId;
    }
    byOs[osName] = {
      platformStatus: HARDWARE_PLATFORM_MATRIX[osName]?.status || 'unknown',
      declaredCompatibleModels: supportedOnOs,
      unsupportedModels: unsupportedOnOs,
      hardwareCertifiedModels: certifiedOnOs.size,
    };
  }

  const acceleratorsByBackend = {};
  for (const backend of ['cuda', 'rocm', 'xpu', 'directml', 'mps', 'cpu']) {
    const matched = acceleratorReports.filter(item => item.backend === backend);
    acceleratorsByBackend[backend] = {
      status: matched.length > 0 ? CERTIFICATION_STATES.HARDWARE_CERTIFIED : (backend === 'cpu' ? CERTIFICATION_STATES.CONTRACT_TESTED : CERTIFICATION_STATES.PENDING_REAL_GPU),
      label: matched.length > 0 ? CERTIFICATION_STATE_LABELS[CERTIFICATION_STATES.HARDWARE_CERTIFIED] : (backend === 'cpu' ? CERTIFICATION_STATE_LABELS[CERTIFICATION_STATES.CONTRACT_TESTED] : CERTIFICATION_STATE_LABELS[CERTIFICATION_STATES.PENDING_REAL_GPU]),
      reports: matched,
    };
  }

  const summary = {
    totalModels: entries.length,
    hardwareCertified: entries.filter(e => e.certificationTier === CERTIFICATION_STATES.HARDWARE_CERTIFIED).length,
    partiallyHardwareCertified: entries.filter(e => e.certificationTier === CERTIFICATION_STATES.PARTIALLY_HARDWARE_CERTIFIED).length,
    contractTestedOnly: entries.filter(e => e.certificationTier === CERTIFICATION_STATES.CONTRACT_TESTED).length,
    pendingRealGpu: entries.filter(e => e.certificationTier === CERTIFICATION_STATES.PENDING_REAL_GPU).length,
    declaredAwaitingHardware: entries.filter(e => e.certificationTier === CERTIFICATION_STATES.DECLARED).length,
    unsupportedOnHost: entries.filter(e => e.certificationTier === CERTIFICATION_STATES.UNSUPPORTED).length,
    rejectedEvidenceCount: rejectedEvidence.length,
  };

  const limitations = [
    'Modelos nativos marcados com linuxOnly exigem Linux x64 (ou WSL2 no Windows) para execução real.',
    'Modelos marcados com requiresCuda não executam em Apple Silicon (macOS MPS).',
    'Quantização FP8 está desabilitada nos adaptadores Diffusers; apenas none, int8 e int4 são declarados conforme suporte de hardware.',
    'Quantização bitsandbytes INT4/INT8 em Diffusers requer Linux x64 com CUDA compatível.',
    'Apple MPS utiliza gerador aleatório em CPU e política PYTORCH_ENABLE_MPS_FALLBACK=1 com fallback FP32 quando necessário.',
  ];

  const allFamiliesCertified = Object.values(familySummary).every(f => f.hardwareCertified === f.models);
  const allAcceleratorsCertified = ['cuda', 'rocm', 'xpu', 'directml', 'mps', 'cpu']
    .every(b => acceleratorsByBackend[b].status === CERTIFICATION_STATES.HARDWARE_CERTIFIED);

  return {
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    states: CERTIFICATION_STATES,
    stateLabels: CERTIFICATION_STATE_LABELS,
    scannedReportDirs: dirs,
    scannedReportFiles: rawReports.length,
    hostEvaluated: hostCapabilities || null,
    platformPolicy: HARDWARE_PLATFORM_MATRIX,
    diffusersQuantizationPolicy: {
      supported: DIFFUSERS_SUPPORTED_QUANTIZATIONS,
      disabled: DIFFUSERS_DISABLED_QUANTIZATIONS,
    },
    summary,
    accelerators: acceleratorsByBackend,
    byOs,
    byRuntime,
    familySummary,
    limitations,
    approvalChecklist: {
      hasAnyHardwareCertification: summary.hardwareCertified > 0 || summary.partiallyHardwareCertified > 0,
      rejectedEvidenceCount: rejectedEvidence.length,
      allReportedEvidenceTraceable: rejectedEvidence.length === 0,
      all11VideoFamiliesCertified: allFamiliesCertified,
      allAcceleratorsCertified,
      stage4HardwareClosed: summary.hardwareCertified === entries.length && allAcceleratorsCertified && rejectedEvidence.length === 0,
    },
    rejectedEvidence,
    executedCombinations: combinations,
    models: entries,
  };
}

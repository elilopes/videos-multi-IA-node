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

function normalizeEvidence(reports) {
  const evidenceByKey = new Map();
  const acceleratorReports = [];
  const combinations = [];

  const pushCombination = (record) => {
    combinations.push({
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
      task: record.task || null,
      dtype: record.dtype || null,
      quantization: record.quantization || 'none',
      device: record.device || null,
      verified: Boolean(record.verified),
    });
  };

  const addEvidence = (modelId, task, record) => {
    const key = `${String(modelId || '').toLowerCase()}::${String(task || '*')}`;
    const existing = evidenceByKey.get(key) || [];
    existing.push(record);
    evidenceByKey.set(key, existing);
    pushCombination({ ...record, modelId, task });
  };

  for (const { file, data } of reports) {
    if (data.suite === 'real-video-models' && Array.isArray(data.results)) {
      for (const item of data.results) {
        const isVerified = item?.verified === true || item?.verification?.valid === true;
        if (item?.status !== 'passed' || !isVerified || !item.modelId || !item.task) continue;
        addEvidence(item.modelId, item.task, {
          sourceFile: file,
          suite: data.suite,
          executedAt: data.executedAt || null,
          os: data.host?.platform || null,
          platform: data.host?.platform || null,
          arch: data.host?.arch || null,
          driverVersion: item.driverVersion || data.host?.driverVersion || null,
          cudaVersion: item.cudaVersion || data.host?.cudaVersion || null,
          rocmVersion: item.rocmVersion || data.host?.rocmVersion || null,
          torchVersion: item.torchVersion || data.host?.torchVersion || null,
          device: item.device || (data.host?.cudaAvailable ? 'cuda' : data.host?.mpsAvailable ? 'mps' : data.host?.rocmAvailable ? 'rocm' : data.host?.xpuAvailable ? 'xpu' : data.host?.directmlAvailable ? 'directml' : 'cpu'),
          dtype: item.dtype || null,
          quantization: item.quantization || 'none',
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
        const isVerified = item?.verified === true || item?.verification?.valid === true;
        if (item?.status !== 'passed' || !isVerified) continue;
        const accRecord = {
          sourceFile: file,
          suite: 'real-accelerators',
          backend: item.backend || null,
          device: item.actualDevice || item.device || item.backend || null,
          os: item.platform || data.host?.platform || null,
          arch: item.arch || data.host?.arch || null,
          hardware: item.hardware || null,
          driverVersion: item.driver?.version || item.driver || null,
          cudaVersion: item.driver?.cudaVersion || null,
          rocmVersion: item.driver?.rocmVersion || null,
          torchVersion: item.torchVersion || data.host?.torchVersion || null,
          runtime: item.runtime || 'diffusers',
          modelId: item.modelId || null,
          task: item.task || 'text-to-video',
          dtype: item.dtype || null,
          quantization: item.quantization || 'none',
          executedAt: item.executedAt || data.executedAt || null,
          verified: true,
        };
        acceleratorReports.push(accRecord);
        if (accRecord.modelId && accRecord.task) {
          addEvidence(accRecord.modelId, accRecord.task, accRecord);
        } else {
          pushCombination(accRecord);
        }
      }
      continue;
    }

    if (data.suite === 'real-multi-gpu' && data.ok === true && Array.isArray(data.results)) {
      const passedStages = data.results.filter(r => r?.status === 'passed');
      for (const stage of passedStages) {
        pushCombination({
          sourceFile: file,
          suite: 'real-multi-gpu',
          executedAt: data.executedAt || null,
          os: data.host?.platform || null,
          torchVersion: data.host?.torchVersion || null,
          runtime: 'diffusers',
          modelId: stage.modelId || 'cog5',
          task: stage.stage,
          device: stage.reportedDevice || stage.targetDevice || stage.selectedDevice || 'multi-gpu',
          verified: true,
        });
      }
      continue;
    }

    if (data.suite === 'benchmark-runtimes' && Array.isArray(data.results)) {
      for (const item of data.results) {
        const isVerified = item?.verification?.valid === true;
        if (item?.status !== 'passed' || !isVerified || !item.modelId) continue;
        pushCombination({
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

    if (data.suite === 'integrated-production-flow' && data.ok === true && data.modelId) {
      addEvidence(data.modelId, '*', {
        sourceFile: file,
        suite: data.suite,
        executedAt: data.executedAt || null,
        os: data.host?.platform || null,
        runtime: data.runtime || null,
        durationMs: data.durationMs ?? null,
        verified: true,
      });
      continue;
    }

    if (data.modelId && data.verified === true && data.status === 'passed') {
      addEvidence(data.modelId, data.task || '*', {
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
        dtype: data.dtype || null,
        quantization: data.quantization || 'none',
        runtime: data.runtime || null,
        durationMs: data.durationMs ?? null,
        verified: true,
      });
    }
  }
  return { evidenceByKey, acceleratorReports, combinations };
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
 * real hardware validation reports on disk into transparent certification tiers:
 * - 'hardware-certified': verified by at least 1 real passed + verified report on disk
 * - 'partially-hardware-certified': some declared tasks certified on real hardware
 * - 'contract-tested': covered by deterministic unit/contract tests only
 * - 'pending-real-gpu': awaiting compatible physical GPU execution
 * - 'declared': declared in matrix without execution report
 * - 'unsupported': unsupported on evaluated host OS/platform
 */
export async function buildCertificationMatrix({
  projectRoot = process.cwd(),
  reportDirs = null,
  hostCapabilities = null,
} = {}) {
  const dirs = Array.isArray(reportDirs) && reportDirs.length ? reportDirs : DEFAULT_REPORT_DIRS(projectRoot);
  const rawReports = await readJsonReports(dirs);
  const { evidenceByKey, acceleratorReports, combinations } = normalizeEvidence(rawReports);

  const entries = [];
  for (const [modelId, spec] of Object.entries(VIDEO_MODEL_COMPATIBILITY_MATRIX)) {
    const taskEvidence = {};
    let hardwareCertifiedTasks = 0;
    const baseState = classifyUncertifiedState({ modelId, spec, hostCapabilities });

    for (const task of spec.tasks) {
      const exact = evidenceByKey.get(`${modelId.toLowerCase()}::${task}`) || [];
      const wildcard = evidenceByKey.get(`${modelId.toLowerCase()}::*`) || [];
      const combined = [...exact, ...wildcard];
      if (combined.length > 0) hardwareCertifiedTasks += 1;
      const taskTier = combined.length > 0 ? CERTIFICATION_STATES.HARDWARE_CERTIFIED : baseState.state;
      taskEvidence[task] = {
        tier: taskTier,
        label: CERTIFICATION_STATE_LABELS[taskTier],
        evidenceCount: combined.length,
        evidence: combined,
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
      statusReason: overallTier === CERTIFICATION_STATES.HARDWARE_CERTIFIED ? 'Homologado por relatório verificado em disco.' : baseState.reason,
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

  const acceleratorsByBackend = {};
  for (const backend of ['cuda', 'rocm', 'xpu', 'directml', 'mps', 'cpu']) {
    const matched = acceleratorReports.filter(item => item.backend === backend);
    acceleratorsByBackend[backend] = {
      status: matched.length > 0 ? CERTIFICATION_STATES.HARDWARE_CERTIFIED : (backend === 'cpu' ? CERTIFICATION_STATES.CONTRACT_TESTED : CERTIFICATION_STATES.PENDING_REAL_GPU),
      label: matched.length > 0 ? CERTIFICATION_STATE_LABELS[CERTIFICATION_STATES.HARDWARE_CERTIFIED] : (backend === 'cpu' ? CERTIFICATION_STATE_LABELS[CERTIFICATION_STATES.CONTRACT_TESTED] : CERTIFICATION_STATE_LABELS[CERTIFICATION_STATES.PENDING_REAL_GPU]),
      reports: matched,
    };
  }

  return {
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
    summary: {
      totalModels: entries.length,
      hardwareCertified: entries.filter(e => e.certificationTier === CERTIFICATION_STATES.HARDWARE_CERTIFIED).length,
      partiallyHardwareCertified: entries.filter(e => e.certificationTier === CERTIFICATION_STATES.PARTIALLY_HARDWARE_CERTIFIED).length,
      contractTestedOnly: entries.filter(e => e.certificationTier === CERTIFICATION_STATES.CONTRACT_TESTED).length,
      pendingRealGpu: entries.filter(e => e.certificationTier === CERTIFICATION_STATES.PENDING_REAL_GPU).length,
      declaredAwaitingHardware: entries.filter(e => e.certificationTier === CERTIFICATION_STATES.DECLARED).length,
      unsupportedOnHost: entries.filter(e => e.certificationTier === CERTIFICATION_STATES.UNSUPPORTED).length,
    },
    accelerators: acceleratorsByBackend,
    familySummary,
    executedCombinations: combinations,
    models: entries,
  };
}

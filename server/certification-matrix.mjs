import path from 'node:path';
import fs from 'node:fs/promises';
import {
  VIDEO_MODEL_COMPATIBILITY_MATRIX,
  HARDWARE_PLATFORM_MATRIX,
  DIFFUSERS_SUPPORTED_QUANTIZATIONS,
  DIFFUSERS_DISABLED_QUANTIZATIONS,
} from './hardware-compatibility-matrix.mjs';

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
  const addEvidence = (modelId, task, record) => {
    const key = `${String(modelId || '').toLowerCase()}::${String(task || '*')}`;
    const existing = evidenceByKey.get(key) || [];
    existing.push(record);
    evidenceByKey.set(key, existing);
  };

  for (const { file, data } of reports) {
    if (data.suite === 'real-video-models' && Array.isArray(data.results)) {
      for (const item of data.results) {
        if (item?.status !== 'passed' || !item.modelId || !item.task) continue;
        addEvidence(item.modelId, item.task, {
          sourceFile: file,
          suite: data.suite,
          executedAt: data.executedAt || null,
          platform: data.host?.platform || null,
          cudaAvailable: Boolean(data.host?.cudaAvailable),
          rocmAvailable: Boolean(data.host?.rocmAvailable),
          xpuAvailable: Boolean(data.host?.xpuAvailable),
          directmlAvailable: Boolean(data.host?.directmlAvailable),
          mpsAvailable: Boolean(data.host?.mpsAvailable),
          runtime: item.runtime || null,
          durationMs: item.durationMs ?? null,
          verified: Boolean(item.verification?.valid ?? true),
        });
      }
      continue;
    }
    if (data.suite === 'integrated-production-flow' && data.ok === true && data.modelId) {
      addEvidence(data.modelId, '*', {
        sourceFile: file,
        suite: data.suite,
        executedAt: data.executedAt || null,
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
        platform: data.platform || null,
        device: data.device || null,
        dtype: data.dtype || null,
        runtime: data.runtime || null,
        durationMs: data.durationMs ?? null,
        verified: true,
      });
    }
  }
  return evidenceByKey;
}

/**
 * Consolidates compatibility declarations, automated contract coverage, and
 * real hardware validation reports on disk into transparent certification tiers:
 * - 'hardware-certified': verified by at least 1 real passed execution report on disk
 * - 'contract-tested': covered by deterministic unit/contract tests only
 * - 'declared': adapter declared in matrix, awaiting real GPU + checkpoint certification
 */
export async function buildCertificationMatrix({
  projectRoot = process.cwd(),
  reportDirs = null,
} = {}) {
  const dirs = Array.isArray(reportDirs) && reportDirs.length ? reportDirs : DEFAULT_REPORT_DIRS(projectRoot);
  const rawReports = await readJsonReports(dirs);
  const evidenceMap = normalizeEvidence(rawReports);

  const entries = [];
  for (const [modelId, spec] of Object.entries(VIDEO_MODEL_COMPATIBILITY_MATRIX)) {
    const taskEvidence = {};
    let hardwareCertifiedTasks = 0;
    for (const task of spec.tasks) {
      const exact = evidenceMap.get(`${modelId.toLowerCase()}::${task}`) || [];
      const wildcard = evidenceMap.get(`${modelId.toLowerCase()}::*`) || [];
      const combined = [...exact, ...wildcard];
      if (combined.length > 0) hardwareCertifiedTasks += 1;
      taskEvidence[task] = {
        tier: combined.length > 0 ? 'hardware-certified' : (spec.homologationStatus === 'contract-tested' ? 'contract-tested' : 'declared'),
        evidenceCount: combined.length,
        evidence: combined,
      };
    }

    const overallTier = hardwareCertifiedTasks === spec.tasks.length && spec.tasks.length > 0
      ? 'hardware-certified'
      : hardwareCertifiedTasks > 0
        ? 'partially-hardware-certified'
        : spec.homologationStatus === 'contract-tested'
          ? 'contract-tested'
          : 'declared';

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
      declaredMatrixStatus: spec.homologationStatus,
      certifiedTasks: hardwareCertifiedTasks,
      totalTasks: spec.tasks.length,
      taskEvidence,
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    scannedReportDirs: dirs,
    scannedReportFiles: rawReports.length,
    platformPolicy: HARDWARE_PLATFORM_MATRIX,
    diffusersQuantizationPolicy: {
      supported: DIFFUSERS_SUPPORTED_QUANTIZATIONS,
      disabled: DIFFUSERS_DISABLED_QUANTIZATIONS,
    },
    summary: {
      totalModels: entries.length,
      hardwareCertified: entries.filter(e => e.certificationTier === 'hardware-certified').length,
      partiallyHardwareCertified: entries.filter(e => e.certificationTier === 'partially-hardware-certified').length,
      contractTestedOnly: entries.filter(e => e.certificationTier === 'contract-tested').length,
      declaredAwaitingHardware: entries.filter(e => e.certificationTier === 'declared').length,
    },
    models: entries,
  };
}

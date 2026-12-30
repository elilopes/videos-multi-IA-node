import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  DIFFUSERS_SUPPORTED_QUANTIZATIONS,
  DIFFUSERS_DISABLED_QUANTIZATIONS,
  getModelCompatibility,
  evaluateHostCompatibility,
  buildCompatibilityReport,
} from './hardware-compatibility-matrix.mjs';

const WEIGHT_EXTENSIONS = new Set(['.safetensors', '.bin', '.pt', '.pth', '.ckpt', '.gguf']);
const LORA_MANIFEST_NAME = 'multiai-loras.json';
const MODEL_MANIFEST_NAME = 'multiai-model.json';

async function readJsonSafe(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch {
    return null;
  }
}

async function sha256File(filePath) {
  const hash = createHash('sha256');
  const handle = await fs.open(filePath, 'r');
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let position = 0;
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (!bytesRead) break;
      hash.update(buffer.subarray(0, bytesRead));
      position += bytesRead;
    }
    return hash.digest('hex');
  } finally {
    await handle.close();
  }
}

async function walkDir(dir, limit = 250) {
  const found = [];
  const stack = [dir];
  while (stack.length && found.length < limit) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        found.push(full);
        if (found.length >= limit) break;
      }
    }
  }
  return found;
}

function summarizeIntegrity(files) {
  if (!files.length) return 'missing';
  if (files.some(item => item.integrity === 'tampered')) return 'tampered';
  if (files.some(item => item.integrity === 'incomplete')) return 'incomplete';
  if (files.some(item => item.integrity === 'missing')) return 'missing';
  if (files.every(item => item.integrity === 'verified')) return 'verified';
  if (files.some(item => item.integrity === 'declared')) return 'declared';
  return 'untracked';
}

async function verifyExpectedFile(filePath, expectedSha256, expectedSize = null) {
  try {
    const stat = await fs.lstat(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      return { ok: false, reason: 'not-regular-file', sizeBytes: null, actualSha256: null };
    }
    if (expectedSize !== null && expectedSize !== undefined && Number(expectedSize) > 0 && stat.size !== Number(expectedSize)) {
      return { ok: false, reason: 'size-mismatch', sizeBytes: stat.size, expectedSize: Number(expectedSize), actualSha256: null };
    }
    if (expectedSha256) {
      const actualSha256 = await sha256File(filePath);
      if (actualSha256 !== String(expectedSha256).toLowerCase()) {
        return { ok: false, reason: 'sha256-mismatch', sizeBytes: stat.size, expectedSha256: String(expectedSha256).toLowerCase(), actualSha256 };
      }
      return { ok: true, sizeBytes: stat.size, actualSha256 };
    }
    return { ok: true, sizeBytes: stat.size, actualSha256: null };
  } catch {
    return { ok: false, reason: 'missing', sizeBytes: null, actualSha256: null };
  }
}

export function createModelInventoryService({
  modelsRoot = null,
  localModelManager = null,
  nativeLlmRuntime = null,
  transformersRuntime = null,
  pythonRuntimeManager = null,
  resourceManager = null,
} = {}) {
  const resolvedModelsRoot = modelsRoot ? path.resolve(modelsRoot) : null;

  async function collectDiffusersAndVideoModelsAndLoras({ verifyChecksums = false } = {}) {
    const entries = [];
    const errors = [];
    const listed = [];
    if (localModelManager?.list) {
      try {
        const models = await localModelManager.list();
        if (Array.isArray(models)) listed.push(...models);
      } catch (error) {
        errors.push({ runtime: 'diffusers', scope: 'catalog', error: error.message });
      }
    }

    let pythonRuntimeState = null;
    if (pythonRuntimeManager?.detect) {
      try {
        pythonRuntimeState = await pythonRuntimeManager.detect();
      } catch (error) {
        errors.push({ runtime: 'diffusers', scope: 'python-runtime', error: error.message });
      }
    }

    const cudaAvailable = Boolean(pythonRuntimeState?.selected?.cuda?.available);
    const rocmAvailable = Boolean(pythonRuntimeState?.selected?.rocm?.available);
    const xpuAvailable = Boolean(pythonRuntimeState?.selected?.xpu?.available);
    const mpsAvailable = Boolean(pythonRuntimeState?.selected?.mps?.available);
    const directmlAvailable = Boolean(pythonRuntimeState?.selected?.directml?.available);
    const bitsandbytesAvailable = Boolean(pythonRuntimeState?.selected?.modules?.bitsandbytes);
    const pythonVersion = pythonRuntimeState?.selected?.python || null;

    const diffusersDeps = [
      { name: 'python', required: true, available: Boolean(pythonRuntimeState?.selected?.executable), version: pythonVersion },
      { name: 'torch', required: true, available: Boolean(pythonRuntimeState?.selected?.modules?.torch), version: pythonRuntimeState?.selected?.torch || null },
      { name: 'diffusers', required: true, available: Boolean(pythonRuntimeState?.selected?.modules?.diffusers), version: pythonRuntimeState?.selected?.diffusers || null },
      { name: 'bitsandbytes', required: false, available: bitsandbytesAvailable, version: pythonRuntimeState?.selected?.versions?.bitsandbytes || null },
    ];
    const accelerator = cudaAvailable ? 'cuda' : rocmAvailable ? 'rocm' : xpuAvailable ? 'xpu' : mpsAvailable ? 'mps' : directmlAvailable ? 'directml' : 'cpu';

    for (const model of listed) {
      const modelDir = resolvedModelsRoot ? path.join(resolvedModelsRoot, model.id) : null;
      const manifest = modelDir ? await readJsonSafe(path.join(modelDir, MODEL_MANIFEST_NAME)) : null;
      const dirFiles = modelDir ? await walkDir(modelDir) : [];
      const partialFiles = dirFiles.filter(file => file.endsWith('.partial') || file.endsWith('.partial.meta.json'));
      const weightFiles = dirFiles.filter(file => WEIGHT_EXTENSIONS.has(path.extname(file).toLowerCase()));
      const hasConfig = dirFiles.some(file => ['model_index.json', 'config.json', 'modular_model_index.json'].includes(path.basename(file)));

      const spec = getModelCompatibility(model.id);
      const isNativeOnly = Boolean(spec?.native && !spec?.runtime?.includes('diffusers'));
      let nativePythonProfile = null;
      if (isNativeOnly && pythonRuntimeManager?.getProfile) {
        try { nativePythonProfile = await pythonRuntimeManager.getProfile('native-' + model.id); }
        catch (error) { errors.push({ runtime: 'native', scope: 'python-profile', modelId: model.id, error: error.message }); }
      }
      const modelRuntime = isNativeOnly ? 'native' : 'diffusers';
      const hostCompat = spec
        ? evaluateHostCompatibility({
            modelId: model.id,
            cudaAvailable,
            mpsAvailable,
            bitsandbytesAvailable,
            pythonVersion,
          })
        : null;

      // Never claim "verified" merely because a manifest exists on disk without hashing files.
      let integrity = 'untracked';
      let checksumChecked = false;
      const checksumErrors = [];
      let installState = 'installed';

      if (partialFiles.length > 0) {
        integrity = 'incomplete';
        installState = 'incomplete';
      } else if (modelDir && weightFiles.length === 0) {
        integrity = 'missing';
        installState = 'missing';
      } else if (manifest?.schemaVersion === 1 && Array.isArray(manifest?.files) && manifest.files.length > 0) {
        if (verifyChecksums && modelDir) {
          checksumChecked = true;
          let allHashed = true;
          for (const record of manifest.files) {
            const target = path.resolve(modelDir, ...String(record.path || '').split('/'));
            if (!target.startsWith(modelDir + path.sep)) {
              checksumErrors.push({ path: record.path, reason: 'unsafe-path' });
              continue;
            }
            const expected = record.sourceSha256 || record.sha256 || null;
            if (!expected) allHashed = false;
            const check = await verifyExpectedFile(target, expected, record.size ?? null);
            if (!check.ok) {
              checksumErrors.push({
                path: record.path,
                reason: check.reason,
                expectedSize: check.expectedSize ?? null,
                actualSize: check.sizeBytes ?? null,
                expectedSha256: check.expectedSha256 ?? null,
                actualSha256: check.actualSha256 ?? null,
              });
            }
          }
          if (checksumErrors.length > 0) {
            integrity = checksumErrors.some(item => item.reason === 'sha256-mismatch' || item.reason === 'size-mismatch')
              ? 'tampered'
              : 'incomplete';
            installState = integrity === 'tampered' ? 'error' : 'incomplete';
          } else {
            integrity = allHashed ? 'verified' : 'declared';
          }
        } else {
          integrity = 'declared';
        }
      }

      const supportedQuantizations = spec
        ? spec.quantizations.filter(q => !(modelRuntime === 'diffusers' && q === 'fp8'))
        : [...DIFFUSERS_SUPPORTED_QUANTIZATIONS];

      entries.push({
        id: model.id,
        name: model.name || model.id,
        kind: 'model',
        runtime: modelRuntime,
        family: spec?.family || null,
        version: manifest?.modelVersion || model.name || null,
        revision: manifest?.revision || model.revision || null,
        repository: manifest?.repository || model.repository || null,
        variant: manifest?.variant || model.variant || 'default',
        location: modelDir || model.path || model.id,
        sizeBytes: Number(manifest?.totalBytes || model.totalBytes || 0) || null,
        fileCount: Number(manifest?.files?.length || model.files || dirFiles.length || 0),
        partialFileCount: partialFiles.length,
        hasConfig,
        dependencies: isNativeOnly
          ? [
              { name: 'python', required: true, available: Boolean(nativePythonProfile?.pythonPath), version: nativePythonProfile?.pythonVersion || spec?.minPython || null },
              ...['torch','torchvision','diffusers','transformers','accelerate','safetensors','peft'].map(name => ({ name, required: ['torch','torchvision','diffusers','transformers','accelerate','safetensors'].includes(name), available: Boolean(nativePythonProfile?.modules?.[name]), version: nativePythonProfile?.modules?.[name] ? (nativePythonProfile?.versions?.[name] || null) : null })),
            ]
          : diffusersDeps,
        integrity,
        checksumChecked,
        checksumErrors,
        compatibility: {
          tasks: spec?.tasks || ['video-generation'],
          variants: spec?.variants || ['default'],
          devices: spec?.devices || (accelerator === 'cpu' ? ['cpu'] : [accelerator, 'cpu']),
          dtypes: spec?.dtypes || ['float16', 'bfloat16', 'float32'],
          quantizations: supportedQuantizations,
          disabledQuantizations: modelRuntime === 'diffusers' ? DIFFUSERS_DISABLED_QUANTIZATIONS : [],
          offloadModes: spec?.offloadModes || ['none', 'model', 'sequential'],
          requiresCuda: Boolean(spec?.requiresCuda),
          linuxOnly: Boolean(spec?.linuxOnly),
          auxComponents: spec?.auxComponents || [],
          homologationStatus: isNativeOnly ? (nativePythonProfile?.validation?.ok ? 'dependencies-validated' : 'unverified') : (spec?.homologationStatus || 'unverified'),
          dependencyValidation: isNativeOnly ? (nativePythonProfile?.validation || null) : null,
          hostCompatible: hostCompat ? hostCompat.compatible : null,
          issues: hostCompat?.issues || [],
          warnings: hostCompat?.warnings || [],
        },
        installState,
        loaded: false,
      });

      if (modelDir) {
        const loraDir = path.join(modelDir, 'loras');
        const loraManifest = await readJsonSafe(path.join(loraDir, LORA_MANIFEST_NAME));
        const manifestFiles = loraManifest?.files && typeof loraManifest.files === 'object' ? loraManifest.files : {};
        let loraFiles = [];
        try {
          loraFiles = (await fs.readdir(loraDir, { withFileTypes: true }))
            .filter(item => item.isFile() && !item.name.startsWith('.') && WEIGHT_EXTENSIONS.has(path.extname(item.name).toLowerCase()))
            .map(item => item.name);
        } catch {
          loraFiles = [];
        }
        const loraNames = [...new Set([...loraFiles, ...Object.keys(manifestFiles)])].sort();
        for (const name of loraNames) {
          const filePath = path.join(loraDir, name);
          const meta = manifestFiles[name] || null;
          const expectedSha256 = meta?.expectedSha256 || meta?.sourceSha256 || meta?.sha256 || null;
          let sizeBytes = null;
          let actualSha256 = null;
          let loraIntegrity = 'untracked';
          let loraInstallState = 'installed';
          let loraChecked = false;
          try {
            const stat = await fs.lstat(filePath);
            if (!stat.isFile() || stat.isSymbolicLink()) {
              loraIntegrity = 'tampered';
              loraInstallState = 'error';
            } else {
              sizeBytes = stat.size;
              if (verifyChecksums && expectedSha256) {
                loraChecked = true;
                actualSha256 = await sha256File(filePath);
                loraIntegrity = actualSha256 === String(expectedSha256).toLowerCase() ? 'verified' : 'tampered';
                if (loraIntegrity === 'tampered') loraInstallState = 'error';
              } else if (expectedSha256) {
                // Hash exists in manifest, but file bytes were not verified in this scan.
                loraIntegrity = 'declared';
              }
            }
          } catch {
            loraIntegrity = 'missing';
            loraInstallState = 'missing';
          }
          entries.push({
            id: `${model.id}:lora:${name}`,
            name,
            parentModelId: model.id,
            kind: 'lora',
            runtime: modelRuntime,
            version: meta?.version || null,
            revision: meta?.revision || null,
            repository: meta?.repository || null,
            location: filePath,
            sizeBytes,
            expectedSha256,
            actualSha256,
            dependencies: diffusersDeps,
            integrity: loraIntegrity,
            checksumChecked: loraChecked,
            compatibility: {
              tasks: ['lora-adapter'],
              parentModelId: model.id,
              devices: accelerator === 'cpu' ? ['cpu'] : [accelerator, 'cpu'],
              supportedByModel: Boolean(spec?.lora),
            },
            installState: loraInstallState,
            loaded: false,
          });
        }
      }
    }

    return { entries, errors, pythonRuntimeState };
  }

  async function collectGgufModels({ verifyChecksums = false } = {}) {
    const entries = [];
    const errors = [];
    if (!nativeLlmRuntime?.listModels) return { entries, errors };
    let runtimeStatus = null;
    try {
      runtimeStatus = nativeLlmRuntime.status ? await nativeLlmRuntime.status() : null;
    } catch (error) {
      errors.push({ runtime: 'gguf', scope: 'status', error: error.message });
    }
    const deps = [
      {
        name: 'llama-server',
        required: true,
        available: Boolean(runtimeStatus?.executableAvailable || runtimeStatus?.available || runtimeStatus?.llamaServerAvailable || runtimeStatus?.binaryPath),
        version: runtimeStatus?.version || null,
      },
    ];
    try {
      const models = await nativeLlmRuntime.listModels();
      for (const model of Array.isArray(models) ? models : []) {
        const hasProjector = Boolean(model.projectorInstalled || model.mmprojPath || model.projectorPath || model.hasProjector || model.visionCapable);
        const modelDeps = [
          ...deps,
          ...(hasProjector || model.task === 'vision'
            ? [{ name: 'mmproj', required: true, available: hasProjector, version: null }]
            : []),
        ];
        const expectedSha256 = model.expectedSha256 || model.sha256 || null;
        const modelFilePath = model.path || model.filePath || (runtimeStatus?.modelsRoot && model.file ? path.join(runtimeStatus.modelsRoot, model.file) : null);
        let integrity = expectedSha256 ? 'declared' : 'untracked';
        let checksumChecked = false;
        const checksumErrors = [];
        let installState = model.missing || model.installed === false ? 'missing' : 'installed';

        if (installState === 'missing') {
          integrity = 'missing';
        } else if (verifyChecksums && expectedSha256 && modelFilePath) {
          checksumChecked = true;
          const check = await verifyExpectedFile(modelFilePath, expectedSha256, model.sizeBytes ?? null);
          if (!check.ok) {
            checksumErrors.push({ path: model.file || modelFilePath, reason: check.reason, expectedSha256, actualSha256: check.actualSha256 });
            integrity = check.reason === 'missing' ? 'missing' : 'tampered';
            installState = integrity === 'missing' ? 'missing' : 'error';
          } else {
            integrity = 'verified';
          }
        }

        entries.push({
          id: model.id,
          name: model.name || model.id,
          kind: 'model',
          runtime: 'gguf',
          version: model.modelVersion || model.version || null,
          revision: model.revision ?? null,
          repository: model.repository || null,
          location: modelFilePath || model.id,
          sizeBytes: Number(model.actualSizeBytes || model.sizeBytes || 0) || null,
          expectedSha256,
          dependencies: modelDeps,
          integrity,
          checksumChecked,
          checksumErrors,
          compatibility: {
            tasks: hasProjector ? ['chat', 'vision', 'embeddings'] : ['chat', 'embeddings'],
            quantizations: model.quantization ? [model.quantization] : [],
            devices: ['cpu', 'cuda', 'mps'],
            multiInstanceSupported: true,
          },
          installState,
          loaded: Boolean(model.loaded),
          loadedTasks: Array.isArray(model.loadedTask) ? model.loadedTask : [],
        });
      }
    } catch (error) {
      errors.push({ runtime: 'gguf', scope: 'models', error: error.message });
    }
    return { entries, errors };
  }

  async function collectTransformersModels({ verifyChecksums = false } = {}) {
    const entries = [];
    const errors = [];
    if (!transformersRuntime?.listModels) return { entries, errors };
    let runtimeStatus = null;
    try {
      runtimeStatus = transformersRuntime.status ? await transformersRuntime.status() : null;
    } catch (error) {
      errors.push({ runtime: 'transformers', scope: 'status', error: error.message });
    }
    const deps = [
      { name: 'torch', required: true, available: Boolean(runtimeStatus?.torch), version: runtimeStatus?.torch || null },
      { name: 'transformers', required: true, available: Boolean(runtimeStatus?.transformers), version: runtimeStatus?.transformers || null },
    ];
    try {
      const models = await transformersRuntime.listModels();
      for (const model of Array.isArray(models) ? models : []) {
        const installed = model.installed !== false;
        const hasDeclaredHash = Boolean(model.sha256 || (Array.isArray(model.weightFiles) && model.weightFiles.some(f => f.sha256)));
        let integrity = !installed ? 'missing' : (hasDeclaredHash ? 'declared' : 'untracked');
        let checksumChecked = false;
        const checksumErrors = [];
        let installState = installed ? 'installed' : 'missing';

        if (installed && verifyChecksums && Array.isArray(model.weightFiles) && model.weightFiles.length && model.modelPath) {
          checksumChecked = true;
          for (const file of model.weightFiles) {
            const target = path.resolve(model.modelPath, ...String(file.path || '').split('/'));
            if (!target.startsWith(path.resolve(model.modelPath) + path.sep)) {
              checksumErrors.push({ path: file.path, reason: 'unsafe-path' });
              continue;
            }
            const check = await verifyExpectedFile(target, file.sha256 || null, file.sizeBytes ?? null);
            if (!check.ok) {
              checksumErrors.push({ path: file.path, reason: check.reason, expectedSha256: file.sha256 || null, actualSha256: check.actualSha256 });
            }
          }
          if (checksumErrors.length > 0) {
            integrity = checksumErrors.some(item => item.reason === 'sha256-mismatch' || item.reason === 'size-mismatch') ? 'tampered' : 'incomplete';
            installState = integrity === 'tampered' ? 'error' : 'incomplete';
          } else {
            integrity = hasDeclaredHash ? 'verified' : 'untracked';
          }
        } else if (installed && model.integrity && model.integrity !== 'verified') {
          integrity = model.integrity;
        }

        const cudaOk = Boolean(runtimeStatus?.cudaAvailable);
        const rocmOk = Boolean(runtimeStatus?.rocmAvailable);
        const xpuOk = Boolean(runtimeStatus?.xpuAvailable);
        const mpsOk = Boolean(runtimeStatus?.mpsAvailable);
        const directmlOk = Boolean(runtimeStatus?.directmlAvailable);
        const devices = [
          ...(cudaOk ? ['cuda'] : []),
          ...(rocmOk ? ['rocm'] : []),
          ...(xpuOk ? ['xpu'] : []),
          ...(mpsOk ? ['mps'] : []),
          ...(directmlOk ? ['directml'] : []),
          'cpu',
        ];
        entries.push({
          id: model.id,
          name: model.name || model.id,
          kind: 'model',
          runtime: 'transformers',
          version: model.version || model.modelType || null,
          revision: model.revision || null,
          repository: model.repo || model.repoId || model.repository || null,
          location: model.localPath || model.modelPath || model.path || model.id,
          sizeBytes: Number(model.sizeBytes || 0) || null,
          expectedSha256: model.sha256 || null,
          dependencies: deps,
          integrity,
          checksumChecked,
          checksumErrors,
          compatibility: {
            tasks: Array.isArray(model.tasks) && model.tasks.length ? model.tasks : [model.modelType || 'text-generation'],
            dtypes: ['float32', 'float16', 'bfloat16'],
            quantizations: cudaOk ? ['none', 'int8', 'int4'] : ['none'],
            devices,
          },
          installState,
          loaded: Boolean(model.loaded),
        });
      }
    } catch (error) {
      errors.push({ runtime: 'transformers', scope: 'models', error: error.message });
    }
    return { entries, errors };
  }

  async function build({ verifyChecksums = false } = {}) {
    const [diffusers, gguf, transformers, resources] = await Promise.all([
      collectDiffusersAndVideoModelsAndLoras({ verifyChecksums }),
      collectGgufModels({ verifyChecksums }),
      collectTransformersModels({ verifyChecksums }),
      resourceManager?.snapshot ? resourceManager.snapshot().catch(() => null) : Promise.resolve(null),
    ]);

    const items = [...diffusers.entries, ...gguf.entries, ...transformers.entries];
    const errors = [...diffusers.errors, ...gguf.errors, ...transformers.errors];

    const byRuntime = { diffusers: 0, native: 0, gguf: 0, transformers: 0 };
    const byKind = { model: 0, lora: 0 };
    const byIntegrity = { verified: 0, declared: 0, tampered: 0, untracked: 0, incomplete: 0, missing: 0 };
    const byInstallState = { installed: 0, incomplete: 0, missing: 0, error: 0 };

    for (const item of items) {
      if (item.runtime in byRuntime) byRuntime[item.runtime]++;
      if (item.kind in byKind) byKind[item.kind]++;
      if (item.integrity in byIntegrity) byIntegrity[item.integrity]++;
      if (item.installState in byInstallState) byInstallState[item.installState]++;
    }

    return {
      generatedAt: new Date().toISOString(),
      checksumsVerified: Boolean(verifyChecksums),
      quantizationPolicy: {
        diffusersSupported: DIFFUSERS_SUPPORTED_QUANTIZATIONS,
        diffusersDisabled: DIFFUSERS_DISABLED_QUANTIZATIONS,
      },
      summary: {
        totalItems: items.length,
        loadedItems: items.filter(item => item.loaded).length,
        overallIntegrity: items.length ? summarizeIntegrity(items) : 'empty',
        byRuntime,
        byKind,
        byIntegrity,
        byInstallState,
      },
      items,
      compatibilityMatrix: buildCompatibilityReport({ pythonState: diffusers.pythonRuntimeState }),
      errors,
      resources,
    };
  }

  return { build };
}

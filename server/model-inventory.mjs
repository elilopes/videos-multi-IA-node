import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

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
  if (files.every(item => item.integrity === 'verified')) return 'verified';
  return 'untracked';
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

  async function collectDiffusersModelsAndLoras({ verifyChecksums = false } = {}) {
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

    const seenIds = new Set();
    let pythonRuntimeState = null;
    if (pythonRuntimeManager?.detect) {
      try {
        pythonRuntimeState = await pythonRuntimeManager.detect();
      } catch (error) {
        errors.push({ runtime: 'diffusers', scope: 'python-runtime', error: error.message });
      }
    }

    const diffusersDeps = [
      { name: 'python', required: true, available: Boolean(pythonRuntimeState?.selected?.executable), version: pythonRuntimeState?.selected?.python || null },
      { name: 'torch', required: true, available: Boolean(pythonRuntimeState?.selected?.modules?.torch), version: pythonRuntimeState?.selected?.torch || null },
      { name: 'diffusers', required: true, available: Boolean(pythonRuntimeState?.selected?.modules?.diffusers), version: pythonRuntimeState?.selected?.diffusers || null },
    ];
    const accelerator = pythonRuntimeState?.selected?.cuda?.available
      ? 'cuda'
      : pythonRuntimeState?.selected?.mps?.available
        ? 'mps'
        : 'cpu';

    for (const model of listed) {
      seenIds.add(model.id);
      const modelDir = resolvedModelsRoot ? path.join(resolvedModelsRoot, model.id) : null;
      const manifest = modelDir ? await readJsonSafe(path.join(modelDir, MODEL_MANIFEST_NAME)) : null;
      const dirFiles = modelDir ? await walkDir(modelDir) : [];
      const partialFiles = dirFiles.filter(file => file.endsWith('.partial'));
      const weightFiles = dirFiles.filter(file => WEIGHT_EXTENSIONS.has(path.extname(file).toLowerCase()));
      const hasConfig = dirFiles.some(file => ['model_index.json', 'config.json', 'modular_model_index.json'].includes(path.basename(file)));

      let integrity = manifest?.schemaVersion === 1 ? 'verified' : 'untracked';
      let checksumErrors = [];
      let installState = 'installed';

      if (partialFiles.length > 0) {
        integrity = 'incomplete';
        installState = 'incomplete';
      } else if (modelDir && weightFiles.length === 0) {
        integrity = 'missing';
        installState = 'missing';
      } else if (verifyChecksums && manifest?.files?.length && modelDir) {
        for (const record of manifest.files) {
          const target = path.resolve(modelDir, ...String(record.path || '').split('/'));
          if (!target.startsWith(modelDir + path.sep)) continue;
          try {
            const stat = await fs.stat(target);
            if (record.size && stat.size !== Number(record.size)) {
              checksumErrors.push({ path: record.path, reason: 'size-mismatch', expectedSize: Number(record.size), actualSize: stat.size });
              continue;
            }
            const expected = record.sourceSha256 || record.sha256 || null;
            if (expected) {
              const actual = await sha256File(target);
              if (actual !== String(expected).toLowerCase()) {
                checksumErrors.push({ path: record.path, reason: 'sha256-mismatch', expectedSha256: expected, actualSha256: actual });
              }
            }
          } catch {
            checksumErrors.push({ path: record.path, reason: 'missing' });
          }
        }
        if (checksumErrors.length > 0) {
          integrity = checksumErrors.some(item => item.reason === 'sha256-mismatch' || item.reason === 'size-mismatch')
            ? 'tampered'
            : 'incomplete';
          installState = integrity === 'tampered' ? 'error' : 'incomplete';
        }
      }

      entries.push({
        id: model.id,
        name: model.name || model.id,
        kind: 'model',
        runtime: 'diffusers',
        version: manifest?.modelVersion || model.name || null,
        revision: manifest?.revision || model.revision || null,
        repository: manifest?.repository || model.repository || null,
        variant: manifest?.variant || model.variant || 'default',
        location: modelDir || model.path || model.id,
        sizeBytes: Number(manifest?.totalBytes || model.totalBytes || 0) || null,
        fileCount: Number(manifest?.files?.length || model.files || dirFiles.length || 0),
        partialFileCount: partialFiles.length,
        hasConfig,
        dependencies: diffusersDeps,
        integrity,
        checksumErrors,
        compatibility: {
          tasks: ['video-generation'],
          devices: accelerator === 'cpu' ? ['cpu'] : [accelerator, 'cpu'],
          dtypes: ['float16', 'bfloat16', 'float32'],
          quantizations: ['none', 'int8', 'int4', 'fp8'],
          offloadModes: ['none', 'model', 'sequential'],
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
          const expectedSha256 = meta?.expectedSha256 || meta?.sha256 || null;
          let sizeBytes = null;
          let actualSha256 = null;
          let loraIntegrity = 'untracked';
          let loraInstallState = 'installed';
          try {
            const stat = await fs.stat(filePath);
            sizeBytes = stat.size;
            if (verifyChecksums && expectedSha256) {
              actualSha256 = await sha256File(filePath);
              loraIntegrity = actualSha256 === String(expectedSha256).toLowerCase() ? 'verified' : 'tampered';
              if (loraIntegrity === 'tampered') loraInstallState = 'error';
            } else if (expectedSha256) {
              loraIntegrity = 'verified';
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
            runtime: 'diffusers',
            version: meta?.version || null,
            revision: meta?.revision || null,
            repository: meta?.repository || null,
            location: filePath,
            sizeBytes,
            expectedSha256,
            actualSha256,
            dependencies: diffusersDeps,
            integrity: loraIntegrity,
            compatibility: {
              tasks: ['lora-adapter'],
              parentModelId: model.id,
              devices: accelerator === 'cpu' ? ['cpu'] : [accelerator, 'cpu'],
            },
            installState: loraInstallState,
            loaded: false,
          });
        }
      }
    }

    return { entries, errors };
  }

  async function collectGgufModels() {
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
        available: Boolean(runtimeStatus?.available || runtimeStatus?.llamaServerAvailable || runtimeStatus?.binaryPath),
        version: runtimeStatus?.version || null,
      },
    ];
    try {
      const models = await nativeLlmRuntime.listModels();
      for (const model of Array.isArray(models) ? models : []) {
        const hasProjector = Boolean(model.mmprojPath || model.projectorPath || model.hasProjector || model.visionCapable);
        const modelDeps = [
          ...deps,
          ...(hasProjector || model.task === 'vision'
            ? [{ name: 'mmproj', required: true, available: hasProjector, version: null }]
            : []),
        ];
        const expectedSha256 = model.expectedSha256 || model.sha256 || null;
        entries.push({
          id: model.id,
          name: model.name || model.id,
          kind: 'model',
          runtime: 'gguf',
          version: model.modelVersion || model.version || null,
          revision: null,
          repository: model.repository || null,
          location: model.path || model.filePath || model.id,
          sizeBytes: Number(model.sizeBytes || 0) || null,
          expectedSha256,
          dependencies: modelDeps,
          integrity: expectedSha256 ? 'verified' : 'untracked',
          compatibility: {
            tasks: hasProjector ? ['chat', 'vision', 'embeddings'] : ['chat', 'embeddings'],
            quantizations: model.quantization ? [model.quantization] : [],
            devices: ['cpu', 'cuda', 'mps'],
          },
          installState: model.missing ? 'missing' : 'installed',
          loaded: Boolean(model.loaded),
        });
      }
    } catch (error) {
      errors.push({ runtime: 'gguf', scope: 'models', error: error.message });
    }
    return { entries, errors };
  }

  async function collectTransformersModels() {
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
        const integrity = model.integrity || (model.sha256 || model.revision ? 'verified' : (installed ? 'untracked' : 'missing'));
        entries.push({
          id: model.id,
          name: model.name || model.id,
          kind: 'model',
          runtime: 'transformers',
          version: model.version || model.modelType || null,
          revision: model.revision || null,
          repository: model.repo || model.repository || null,
          location: model.localPath || model.path || model.id,
          sizeBytes: Number(model.sizeBytes || 0) || null,
          expectedSha256: model.sha256 || null,
          dependencies: deps,
          integrity,
          compatibility: {
            tasks: Array.isArray(model.tasks) && model.tasks.length ? model.tasks : [model.modelType || 'text-generation'],
            dtypes: ['float32', 'float16', 'bfloat16'],
            quantizations: ['none', 'int8', 'int4'],
            devices: runtimeStatus?.cudaAvailable ? ['cuda', 'cpu'] : runtimeStatus?.mpsAvailable ? ['mps', 'cpu'] : ['cpu'],
          },
          installState: installed ? 'installed' : 'missing',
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
      collectDiffusersModelsAndLoras({ verifyChecksums }),
      collectGgufModels(),
      collectTransformersModels(),
      resourceManager?.snapshot ? resourceManager.snapshot().catch(() => null) : Promise.resolve(null),
    ]);

    const items = [...diffusers.entries, ...gguf.entries, ...transformers.entries];
    const errors = [...diffusers.errors, ...gguf.errors, ...transformers.errors];

    const byRuntime = { diffusers: 0, gguf: 0, transformers: 0 };
    const byKind = { model: 0, lora: 0 };
    const byIntegrity = { verified: 0, tampered: 0, untracked: 0, incomplete: 0, missing: 0 };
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
      errors,
      resources,
    };
  }

  return { build };
}

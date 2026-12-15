import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';

const hashFile = async file => {
  const hash = createHash('sha256');
  const handle = await fs.open(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let offset = 0;
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
      if (!bytesRead) break;
      hash.update(buffer.subarray(0, bytesRead));
      offset += bytesRead;
    }
    return hash.digest('hex');
  } finally { await handle.close(); }
};

function candidateRoots() {
  const home = os.homedir();
  return [
    process.env.MULTIAI_COMFYUI_PATH,
    process.env.COMFYUI_PATH,
    path.join(process.cwd(), 'ComfyUI'),
    path.join(process.cwd(), 'comfyui'),
    path.resolve(process.cwd(), '..', 'ComfyUI'),
    path.resolve(process.cwd(), '..', 'comfyui'),
    path.join(home, 'ComfyUI'),
    path.join(home, 'comfyui'),
    path.join(home, 'Documents', 'ComfyUI'),
    path.join(home, 'AI', 'ComfyUI'),
    path.join(home, 'ai', 'ComfyUI'),
    process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || home, 'Programs', 'ComfyUI') : '/opt/ComfyUI',
    process.platform === 'win32' ? path.join(process.env.USERPROFILE || home, 'ComfyUI') : '/workspace/ComfyUI'
  ].filter(Boolean);
}

function classify(filePath) {
  const lower = filePath.toLowerCase().replaceAll('\\\\', '/');
  const base = path.posix.basename(lower);
  const ext = path.extname(base);
  if (!['.safetensors', '.gguf', '.ckpt'].includes(ext)) return null;
  if (/lora|loras/.test(lower)) return 'loras';
  if (/controlnet|control_net/.test(lower)) return 'controlnet';
  if (/vae/.test(lower)) return 'vae';
  if (/text[_-]?encoder|(^|[/_.-])(clip|t5|umt5)([/_.-]|$)/.test(lower)) return 'text_encoders';
  if (/transformer|diffusion_pytorch_model|(^|[/_.-])unet([/_.-]|$)/.test(lower)) return 'diffusion_models';
  if (ext === '.ckpt') return 'checkpoints';
  // A single-file safetensors/gguf at repository root is treated as a full checkpoint.
  if (!lower.includes('/')) return 'checkpoints';
  return 'diffusion_models';
}

export function createComfyUIModelInstaller(options = {}) {
  const injectedCandidates = options.candidates;
  const detect = async () => {
    const candidates = injectedCandidates || candidateRoots();
    for (const candidate of [...new Set(candidates)]) {
      if (typeof candidate !== 'string' || !candidate.trim()) continue;
      try {
        const root = await fs.realpath(path.resolve(candidate));
        const rootStat = await fs.stat(root);
        if (!rootStat.isDirectory()) continue;
        const main = await fs.realpath(path.join(root, 'main.py'));
        if (!main.startsWith(root + path.sep)) continue;
        const mainStat = await fs.stat(main);
        if (!mainStat.isFile()) continue;
        const models = path.join(root, 'models');
        await fs.mkdir(models, { recursive: true, mode: 0o700 });
        const realModels = await fs.realpath(models);
        if (realModels !== root && !realModels.startsWith(root + path.sep)) continue;
        return { available: true, root, modelsPath: realModels, detection: injectedCandidates ? 'explicit-test-root' : 'safe-local-path-detection' };
      } catch { /* try next candidate without exposing arbitrary filesystem errors */ }
    }
    return { available: false, detection: 'not-found', hint: 'Configure MULTIAI_COMFYUI_PATH no ambiente do backend Node para apontar à pasta raiz que contém main.py.' };
  };

  const install = async ({ modelId, modelDir, manifest }) => {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(String(modelId || ''))) throw Object.assign(new Error('ID de modelo inválido para instalação ComfyUI.'), { status: 400 });
    const detected = await detect();
    if (!detected.available) throw Object.assign(new Error('ComfyUI local não detectado. Configure MULTIAI_COMFYUI_PATH no backend Node apontando para a pasta que contém main.py. Não informe caminhos pelo navegador.'), { status: 409 });
    const sourceRoot = await fs.realpath(modelDir);
    const installed = [];
    const skipped = [];
    for (const entry of manifest.files || []) {
      const category = classify(entry.path);
      if (!category) { skipped.push({ file: entry.path, reason: 'formato não reconhecido como peso ComfyUI (.safetensors, .gguf ou .ckpt)' }); continue; }
      const source = path.resolve(sourceRoot, ...entry.path.split('/'));
      if (!source.startsWith(sourceRoot + path.sep)) throw Object.assign(new Error('Caminho de origem inválido no manifesto.'), { status: 400 });
      const stat = await fs.lstat(source).catch(() => null);
      if (!stat?.isFile() || stat.isSymbolicLink()) { skipped.push({ file: entry.path, reason: 'arquivo ausente ou link simbólico recusado' }); continue; }
      const realSource = await fs.realpath(source);
      if (!realSource.startsWith(sourceRoot + path.sep)) throw Object.assign(new Error('Arquivo de origem saiu da pasta de modelos.'), { status: 400 });
      const sourceHash = await hashFile(realSource);
      if (entry.sha256 && sourceHash !== entry.sha256) throw Object.assign(new Error('Hash SHA-256 divergente antes da instalação: ' + entry.path), { status: 422 });
      const targetDir = path.join(detected.modelsPath, category);
      await fs.mkdir(targetDir, { recursive: true, mode: 0o700 });
      const realTargetDir = await fs.realpath(targetDir);
      if (!realTargetDir.startsWith(detected.root + path.sep)) throw Object.assign(new Error('Pasta de destino ComfyUI aponta para fora da instalação; link simbólico recusado.'), { status: 400 });
      const basename = path.basename(entry.path).replace(/[^a-zA-Z0-9._-]/g, '_');
      let targetName = modelId + '--' + basename;
      let target = path.join(realTargetDir, targetName);
      try {
        const existing = await fs.stat(target);
        if (existing.isFile() && existing.size === stat.size && await hashFile(target) === sourceHash) {
          installed.push({ source: entry.path, target: path.relative(detected.root, target).split(path.sep).join('/'), category, size: stat.size, sha256: sourceHash, method: 'already-present' });
          continue;
        }
        targetName = modelId + '--' + sourceHash.slice(0, 10) + '--' + basename;
        target = path.join(realTargetDir, targetName);
      } catch {}
      try {
        await fs.link(realSource, target);
        installed.push({ source: entry.path, target: path.relative(detected.root, target).split(path.sep).join('/'), category, size: stat.size, sha256: sourceHash, method: 'hardlink' });
      } catch (error) {
        if (!['EXDEV', 'EPERM', 'EACCES', 'ENOTSUP', 'EMLINK'].includes(error.code)) throw error;
        const disk = await fs.statfs(realTargetDir);
        const free = Number(disk.bavail) * Number(disk.bsize);
        if (free < stat.size * 1.05) throw Object.assign(new Error('Espaço insuficiente para copiar ' + basename + ' para o ComfyUI.'), { status: 507 });
        const temporary = target + '.partial';
        await fs.copyFile(realSource, temporary, fs.constants?.COPYFILE_EXCL).catch(async copyError => { if (copyError.code === 'EEXIST') await fs.unlink(temporary).then(() => fs.copyFile(realSource, temporary)); else throw copyError; });
        if (await hashFile(temporary) !== sourceHash) { await fs.unlink(temporary).catch(() => {}); throw new Error('Verificação SHA-256 falhou após copiar ' + basename); }
        await fs.rename(temporary, target);
        installed.push({ source: entry.path, target: path.relative(detected.root, target).split(path.sep).join('/'), category, size: stat.size, sha256: sourceHash, method: 'copy' });
      }
    }
    if (!installed.length) throw Object.assign(new Error('O repositório baixado não contém arquivos .safetensors, .gguf ou .ckpt reconhecíveis para instalação ComfyUI. O snapshot permanece em modelos/; este repositório pode exigir conversão ou workflow Diffusers específico.'), { status: 409 });
    const report = { schemaVersion: 1, modelId, comfyRoot: detected.root, installedAt: new Date().toISOString(), installed, skipped };
    const reportPath = path.join(sourceRoot, 'comfyui-install.json');
    const temp = reportPath + '.tmp';
    await fs.writeFile(temp, JSON.stringify(report, null, 2), { mode: 0o600 });
    await fs.rename(temp, reportPath);
    return { ...report, reportPath, integrity: 'sha256-verified' };
  };
  return { detect, install };
}

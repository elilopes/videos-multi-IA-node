import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const idPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const providers = new Set(['auto', 'cpu', 'cuda', 'directml', 'coreml', 'rocm', 'tensorrt', 'migraphx']);
const selectors = new Set(['reference', 'one', 'many']);
const analyserOrders = new Set(['left-right', 'right-left', 'top-bottom', 'bottom-top', 'small-large', 'large-small', 'best-worst', 'worst-best']);
const now = () => new Date().toISOString();
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

function commandResult(command, args, options = {}) {
  return new Promise(resolve => {
    const child = spawn(command, args, { windowsHide: true, ...options });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => { child.kill(); resolve({ code: -1, stdout, stderr: stderr + '\\nTimed out' }); }, options.timeout || 12000);
    child.stdout?.on('data', chunk => { stdout = (stdout + chunk.toString()).slice(-12000); });
    child.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-12000); });
    child.on('error', error => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: stderr + '\\n' + error.message }); });
    child.on('close', code => { clearTimeout(timer); resolve({ code: code ?? -1, stdout, stderr }); });
  });
}

function candidateRoots(root) {
  const configured = String(process.env.MULTIAI_FACEFUSION_PATH || process.env.FACEFUSION_PATH || '').trim();
  return [...new Set([
    configured,
    path.join(root, 'FaceFusion'),
    path.join(root, 'tools', 'FaceFusion'),
    path.join(root, 'tools', 'facefusion'),
    path.join(os.homedir(), 'FaceFusion'),
    path.join(os.homedir(), 'facefusion'),
    ...(process.platform === 'win32' ? [path.join(os.homedir(), 'AppData', 'Local', 'FaceFusion'), path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'FaceFusion'), process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'FaceFusion') : '', process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'FaceFusion') : ''] : [])
  ].filter(Boolean).map(value => path.resolve(value)))];
}

async function locateInstallation(root) {
  for (const installPath of candidateRoots(root)) {
    const scriptPath = path.join(installPath, 'facefusion.py');
    try {
      const stat = await fs.stat(scriptPath);
      if (!stat.isFile()) continue;
      const pythonCandidates = [
        process.env.MULTIAI_FACEFUSION_PYTHON,
        process.env.FACEFUSION_PYTHON,
        path.join(installPath, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'),
        path.join(installPath, 'venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'),
        process.env.PYTHON,
        process.platform === 'win32' ? 'python' : 'python3'
      ].filter(Boolean);
      for (const python of [...new Set(pythonCandidates)]) {
        const version = await commandResult(python, [scriptPath, '--version'], { cwd: installPath, timeout: 15000 });
        if (version.code === 0 && /facefusion/i.test(version.stdout + version.stderr)) return { installPath, scriptPath, python, version: (version.stdout + version.stderr).trim().slice(0, 200) };
      }
    } catch {}
  }
  return null;
}

export function validateFaceFusionJobInput(input = {}) {
  const projectId = String(input.projectId || '');
  const sourceObjectId = String(input.sourceObjectId || '');
  const referenceObjectId = String(input.referenceObjectId || '');
  const executionProvider = String(input.executionProvider || 'auto').toLowerCase();
  const faceSelectorMode = String(input.faceSelectorMode || 'reference').toLowerCase();
  const faceSelectorOrder = String(input.faceSelectorOrder || 'left-right').toLowerCase();
  const referenceFrameNumber = Number(input.referenceFrameNumber ?? 0);
  const referenceFacePosition = Number(input.referenceFacePosition ?? 0);
  if (!idPattern.test(projectId) || !idPattern.test(sourceObjectId) || !idPattern.test(referenceObjectId)) throw fail('Projeto, vídeo ou imagem de referência inválidos.');
  if (!providers.has(executionProvider)) throw fail('Provedor de execução FaceFusion inválido.');
  if (!selectors.has(faceSelectorMode)) throw fail('Modo de seleção facial inválido.');
  if (!analyserOrders.has(faceSelectorOrder)) throw fail('Ordem de análise facial inválida.');
  if (!Number.isSafeInteger(referenceFrameNumber) || referenceFrameNumber < 0 || referenceFrameNumber > 10000000) throw fail('Número do quadro de referência inválido.');
  if (!Number.isSafeInteger(referenceFacePosition) || referenceFacePosition < 0 || referenceFacePosition > 100) throw fail('Posição do rosto de referência inválida.');
  return { projectId, sourceObjectId, referenceObjectId, executionProvider, faceSelectorMode, faceSelectorOrder, referenceFrameNumber, referenceFacePosition, cleanupInputObjects: input.cleanupInputObjects === true };
}

export function buildFaceFusionArgs({ scriptPath, sourcePath, targetPath, outputPath, executionProvider = 'auto', faceSelectorMode = 'reference', faceSelectorOrder = 'left-right', referenceFrameNumber = 0, referenceFacePosition = 0 }) {
  return [scriptPath, 'headless-run',
    '--source-paths', sourcePath,
    '--target-path', targetPath,
    '--output-path', outputPath,
    '--processors', 'face_swapper',
    '--execution-providers', executionProvider,
    '--face-selector-mode', faceSelectorMode,
    '--face-selector-order', faceSelectorOrder,
    '--reference-frame-number', String(referenceFrameNumber),
    '--reference-face-position', String(referenceFacePosition),
    '--log-level', 'info'
  ];
}

export function createFaceFusionRuntime({ root, runtimeRoot, jobsPath, objectStorage, projectData, maxConcurrent = 1 }) {
  const workRoot = path.resolve(runtimeRoot || path.join(root, 'data', 'facefusion'));
  const statePath = path.resolve(jobsPath || path.join(workRoot, 'jobs.json'));
  const limit = Math.max(1, Math.min(2, Number(maxConcurrent) || 1));
  const jobs = new Map();
  const children = new Map();
  let active = 0;
  let queue = [];
  let persistChain = Promise.resolve();

  const persist = () => {
    persistChain = persistChain.then(async () => {
      await fs.mkdir(path.dirname(statePath), { recursive: true, mode: 0o700 });
      const temp = statePath + '.' + process.pid + '.tmp';
      await fs.writeFile(temp, JSON.stringify({ version: 1, jobs: [...jobs.values()].map(({ cancelRequested, ...job }) => job) }), { encoding: 'utf8', mode: 0o600 });
      await fs.rename(temp, statePath);
      await fs.chmod(statePath, 0o600).catch(() => {});
    });
    return persistChain;
  };

  const analyzeFrame = async ({ projectId, sourceObjectId, frameNumber = 0, faceSelectorOrder = 'left-right' }) => {
    if (!idPattern.test(String(projectId || '')) || !idPattern.test(String(sourceObjectId || ''))) throw fail('Projeto ou vídeo inválido.');
    const normalizedFrame = Number(frameNumber);
    if (!Number.isSafeInteger(normalizedFrame) || normalizedFrame < 0 || normalizedFrame > 10000000) throw fail('Número do quadro inválido.');
    if (!analyserOrders.has(String(faceSelectorOrder))) throw fail('Ordenação facial inválida.');
    const runtime = await inspect();
    if (!runtime.installed || !runtime.ready) throw fail('FaceFusion não está instalado ou não está pronto.', 409);
    const source = await objectStorage.get(projectId, sourceObjectId);
    if (!String(source.metadata?.mimeType || '').toLowerCase().startsWith('video/')) throw fail('O arquivo de origem não é um vídeo.', 415);
    await fs.mkdir(workRoot, { recursive: true, mode: 0o700 });
    const dir = await fs.mkdtemp(path.join(workRoot, 'analysis-'));
    try {
      const videoPath = path.join(dir, 'source' + (path.extname(source.metadata.filename || '') || '.mp4'));
      await fs.copyFile(source.path, videoPath);
      const script = [
        'import json, sys, cv2',
        'from facefusion import face_analyser',
        'try:',
        ' from facefusion import state_manager',
        ' state_manager.set_item("face_analyser_order", sys.argv[3])',
        ' state_manager.set_item("face_selector_order", sys.argv[3])',
        'except Exception:',
        ' import facefusion.globals',
        ' facefusion.globals.face_analyser_order = sys.argv[3]',
        'capture = cv2.VideoCapture(sys.argv[1])',
        'capture.set(cv2.CAP_PROP_POS_FRAMES, int(sys.argv[2]))',
        'ok, frame = capture.read()',
        'capture.release()',
        'if not ok or frame is None: raise RuntimeError("Não foi possível decodificar o quadro solicitado.")',
        'frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)',
        'if not face_analyser.pre_check(): raise RuntimeError("FaceFusion não conseguiu preparar o detector facial.")',
        'faces = face_analyser.get_many_faces(frame)',
        'height, width = frame.shape[:2]',
        'items = []',
        'for index, face in enumerate(faces):',
        ' box = getattr(face, "bounding_box", getattr(face, "bbox", None))',
        ' if box is None: continue',
        ' x1, y1, x2, y2 = [float(v) for v in box[:4]]',
        ' score_set = getattr(face, "score_set", {}) or {}',
        ' score = score_set.get("detector", getattr(face, "det_score", None))',
        ' items.append({"position": index, "x": max(0.0, x1 / width), "y": max(0.0, y1 / height), "width": max(0.0, min(1.0, (x2-x1) / width)), "height": max(0.0, min(1.0, (y2-y1) / height)), "score": float(score) if score is not None else None})',
        'print(json.dumps({"width": width, "height": height, "faces": items}, ensure_ascii=False))'
      ].join('\n');
      const result = await commandResult(runtime.python, ['-c', script, videoPath, String(normalizedFrame), String(faceSelectorOrder)], { cwd: runtime.installPath, timeout: 120000 });
      if (result.code !== 0) throw fail('Falha ao detectar rostos com FaceFusion. ' + (result.stderr || result.stdout).slice(-1600), 500);
      const output = result.stdout.trim().split(/\r?\n/).pop() || '{}';
      let parsed;
      try { parsed = JSON.parse(output); } catch { throw fail('O detector FaceFusion retornou uma resposta inválida. ' + output.slice(-800), 500); }
      return { frameNumber: normalizedFrame, width: Number(parsed.width) || 0, height: Number(parsed.height) || 0, faces: Array.isArray(parsed.faces) ? parsed.faces : [] };
    } finally { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
  };

  const inspect = async () => {
    const installation = await locateInstallation(root);
    if (!installation) return {
      installed: false, ready: false, version: null, installPath: null, python: null,
      executionProviders: [], gpu: { available: false, devices: [] },
      configuredPath: String(process.env.MULTIAI_FACEFUSION_PATH || process.env.FACEFUSION_PATH || ''),
      installGuide: 'https://docs.facefusion.io/installation'
    };
    const probe = await commandResult(installation.python, ['-c', "import json, onnxruntime as ort; print(json.dumps({'providers': ort.get_available_providers()}))"], { cwd: installation.installPath, timeout: 15000 });
    let hardware = { providers: [], gpus: [] };
    try { hardware = JSON.parse(probe.stdout.trim().split(/\r?\n/).pop() || '{}'); } catch {}
    const available = Array.isArray(hardware.providers) ? hardware.providers.map(value => String(value)) : [];
    const executionProviders = ['cpu'];
    if (available.includes('CUDAExecutionProvider')) executionProviders.push('cuda');
    if (available.includes('DmlExecutionProvider')) executionProviders.push('directml');
    if (available.includes('CoreMLExecutionProvider')) executionProviders.push('coreml');
    if (available.includes('ROCMExecutionProvider')) executionProviders.push('rocm');
    if (available.includes('TensorrtExecutionProvider')) executionProviders.push('tensorrt');
    if (available.includes('MIGraphXExecutionProvider')) executionProviders.push('migraphx');
    return {
      installed: true, ready: probe.code === 0 && available.length > 0,
      version: installation.version, installPath: installation.installPath, python: installation.python,
      executionProviders, gpu: { available: executionProviders.some(provider => provider !== 'cpu'), devices: hardware.gpus || [] },
      onnxRuntimeProviders: available, diagnostic: probe.code === 0 ? null : (probe.stderr || 'Não foi possível consultar ONNX Runtime.').slice(-1200),
      installGuide: 'https://docs.facefusion.io/installation'
    };
  };

  const update = async (id, patch) => {
    const job = jobs.get(id);
    if (!job) return null;
    Object.assign(job, patch, { updatedAt: now() });
    await persist();
    return { ...job };
  };

  const run = async id => {
    const job = jobs.get(id);
    if (!job || job.status !== 'queued') return;
    active++;
    let workDir = '';
    try {
      const runtime = await inspect();
      if (!runtime.installed || !runtime.ready) throw fail('FaceFusion não está pronto. Verifique a instalação e os provedores ONNX Runtime.', 409);
      if (job.executionProvider !== 'auto' && !runtime.executionProviders.includes(job.executionProvider)) throw fail('O provedor ' + job.executionProvider + ' não está disponível nesta instalação. Disponíveis: ' + runtime.executionProviders.join(', '), 409);
      const source = await objectStorage.get(job.projectId, job.sourceObjectId);
      const reference = await objectStorage.get(job.projectId, job.referenceObjectId);
      if (!String(source.metadata?.mimeType || '').toLowerCase().startsWith('video/')) throw fail('O arquivo de origem não é um vídeo.', 415);
      if (!String(reference.metadata?.mimeType || '').toLowerCase().startsWith('image/')) throw fail('A referência precisa ser uma imagem.', 415);
      await fs.mkdir(workRoot, { recursive: true, mode: 0o700 });
      workDir = await fs.mkdtemp(path.join(workRoot, 'job-'));
      const sourceExt = path.extname(source.metadata.filename || '') || '.mp4';
      const referenceExt = path.extname(reference.metadata.filename || '') || '.png';
      const sourcePath = path.join(workDir, 'source' + sourceExt);
      const referencePath = path.join(workDir, 'reference' + referenceExt);
      const outputPath = path.join(workDir, 'facefusion-output.mp4');
      await fs.copyFile(source.path, sourcePath);
      await fs.copyFile(reference.path, referencePath);
      if (job.cancelRequested) { await update(id, { status: 'cancelled', progress: 0, stage: 'Cancelado' }); return; }
      const preferredProvider = ['cuda', 'directml', 'coreml', 'rocm', 'tensorrt', 'migraphx', 'cpu'].find(provider => runtime.executionProviders.includes(provider)) || 'cpu';
      const args = buildFaceFusionArgs({ scriptPath: runtime.installPath + path.sep + 'facefusion.py', sourcePath: referencePath, targetPath: sourcePath, outputPath, executionProvider: job.executionProvider === 'auto' ? preferredProvider : job.executionProvider, faceSelectorMode: job.faceSelectorMode, faceSelectorOrder: job.faceSelectorOrder, referenceFrameNumber: job.referenceFrameNumber, referenceFacePosition: job.referenceFacePosition });
      await update(id, { status: 'running', progress: 5, stage: 'Iniciando FaceFusion', runtimeVersion: runtime.version, executionProvider: args[args.indexOf('--execution-providers') + 1] });
      const child = spawn(runtime.python, args, { cwd: runtime.installPath, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      children.set(id, child);
      if (job.cancelRequested) { child.kill('SIGTERM'); }
      let log = '';
      const collect = chunk => {
        log = (log + chunk.toString()).slice(-12000);
        const text = chunk.toString().toLowerCase();
        if (text.includes('extracting frames') && jobs.get(id)?.stage !== 'Extraindo frames') void update(id, { progress: 20, stage: 'Extraindo frames' });
        else if (text.includes('processing') && jobs.get(id)?.stage !== 'Aplicando troca facial') void update(id, { progress: 45, stage: 'Aplicando troca facial' });
        else if (text.includes('merging video') && jobs.get(id)?.stage !== 'Reconstruindo vídeo e áudio') void update(id, { progress: 85, stage: 'Reconstruindo vídeo e áudio' });
      };
      child.stdout.on('data', collect); child.stderr.on('data', collect);
      const exit = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code, signal) => resolve({ code, signal }));
      });
      children.delete(id);
      if (job.cancelRequested) { await update(id, { status: 'cancelled', progress: 0, stage: 'Cancelado' }); return; }
      if (exit.code !== 0) throw fail('FaceFusion encerrou com código ' + exit.code + '. ' + log.slice(-2200), 500);
      const outputStat = await fs.stat(outputPath).catch(() => null);
      if (!outputStat?.isFile() || outputStat.size < 1024) throw fail('FaceFusion terminou sem produzir um vídeo válido. ' + log.slice(-1200), 500);
      const object = await objectStorage.put((await import('node:fs')).createReadStream(outputPath), {
        projectId: job.projectId, filename: 'facefusion-' + id + '.mp4', mimeType: 'video/mp4'
      });
      const asset = {
        id: object.id, projectId: job.projectId, runId: id, providerId: 'local', model: 'FaceFusion',
        sourceUrl: '/api/storage/objects/' + object.id + '?projectId=' + encodeURIComponent(job.projectId),
        filename: object.filename, mimeType: object.mimeType, size: object.size, status: 'available',
        createdAt: object.createdAt, updatedAt: object.createdAt
      };
      try { await projectData.sync({ projectId: job.projectId, collections: { assets: [asset] } }); }
      catch (error) { await objectStorage.remove(job.projectId, object.id).catch(() => {}); throw error; }
      await update(id, { status: 'succeeded', progress: 100, stage: 'Concluído', asset, completedAt: now(), log: log.slice(-4000) });
    } catch (error) {
      const current = jobs.get(id);
      if (current?.cancelRequested) await update(id, { status: 'cancelled', progress: 0, stage: 'Cancelado' });
      else await update(id, { status: 'failed', progress: 0, stage: 'Falha', error: error.message || 'Falha no FaceFusion' });
    } finally {
      children.delete(id);
      if (workDir) await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
      if (job?.cleanupInputObjects) {
        await objectStorage.remove(job.projectId, job.sourceObjectId).catch(() => {});
        await objectStorage.remove(job.projectId, job.referenceObjectId).catch(() => {});
      }
      active = Math.max(0, active - 1);
      pump();
    }
  };

  const pump = () => {
    while (active < limit && queue.length) {
      const id = queue.shift();
      void run(id);
    }
  };

  const submit = async input => {
    const normalized = validateFaceFusionJobInput(input);
    const runtime = await inspect();
    if (!runtime.installed || !runtime.ready) throw fail('FaceFusion não está instalado ou não está pronto. Configure MULTIAI_FACEFUSION_PATH e instale as dependências conforme a documentação oficial.', 409);
    if (normalized.executionProvider !== 'auto' && !runtime.executionProviders.includes(normalized.executionProvider)) throw fail('Provedor de execução indisponível: ' + normalized.executionProvider, 409);
    const id = randomUUID();
    const job = { id, ...normalized, status: 'queued', progress: 0, stage: 'Na fila', createdAt: now(), updatedAt: now() };
    jobs.set(id, job); queue.push(id); await persist(); pump();
    return { ...job };
  };

  const get = id => {
    const job = jobs.get(id);
    if (!job) throw fail('Job FaceFusion não encontrado.', 404);
    const { cancelRequested, ...safe } = job;
    return safe;
  };

  const cancel = async id => {
    const job = jobs.get(id);
    if (!job) throw fail('Job FaceFusion não encontrado.', 404);
    if (job.status === 'queued') {
      queue = queue.filter(item => item !== id);
      await update(id, { status: 'cancelled', stage: 'Cancelado', progress: 0 });
      if (job.cleanupInputObjects) {
        await objectStorage.remove(job.projectId, job.sourceObjectId).catch(() => {});
        await objectStorage.remove(job.projectId, job.referenceObjectId).catch(() => {});
      }
    } else if (job.status === 'running') {
      job.cancelRequested = true;
      const child = children.get(id);
      if (child) {
        if (process.platform === 'win32' && child.pid) {
          const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
          killer.on('error', () => {}); killer.unref();
        } else child.kill('SIGTERM');
      }
      await update(id, { stage: 'Cancelando…' });
    }
    return get(id);
  };

  const recover = async () => {
    try {
      const parsed = JSON.parse(await fs.readFile(statePath, 'utf8'));
      for (const item of Array.isArray(parsed.jobs) ? parsed.jobs : []) {
        if (!item?.id || !idPattern.test(item.id)) continue;
        if (item.status === 'running' || item.status === 'queued') {
          Object.assign(item, { status: 'failed', stage: 'Interrompido pelo reinício do backend', error: 'O backend foi reiniciado durante o processamento; reenvie o job.', updatedAt: now() });
          if (item.cleanupInputObjects) {
            await objectStorage.remove(item.projectId, item.sourceObjectId).catch(() => {});
            await objectStorage.remove(item.projectId, item.referenceObjectId).catch(() => {});
          }
        }
        jobs.set(item.id, item);
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await persist();
  };

  return { inspect, analyzeFrame, submit, get, cancel, recover };
}

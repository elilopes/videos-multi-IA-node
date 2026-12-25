import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);

export function createNativeWorkflowStorage({ configPath, legacyConfigPath = null, defaultDirectory = '' }) {
  let settings = { directory: defaultDirectory };
  let loaded = false;
  let queue = Promise.resolve();
  async function load() {
    if (loaded) return;
    loaded = true;
    try {
      let raw;
      raw = await fs.readFile(configPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (typeof parsed?.directory === 'string') settings.directory = parsed.directory;
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Configuração da biblioteca MultiAI ilegível; arquivo preservado.');
      if (legacyConfigPath) {
        try {
          const legacyRaw = await fs.readFile(legacyConfigPath, 'utf8');
          const legacy = JSON.parse(legacyRaw);
          if (typeof legacy?.directory === 'string') settings.directory = legacy.directory;
          await persist();
        } catch (legacyError) {
          if (legacyError.code !== 'ENOENT') throw new Error('Configuração antiga de armazenamento ilegível; arquivo preservado.');
        }
      }
    }
  }
  async function persist() {
    await fs.mkdir(path.dirname(configPath), { recursive: true, mode: 0o700 });
    const temp = configPath + '.' + process.pid + '.' + randomUUID() + '.tmp';
    await fs.writeFile(temp, JSON.stringify(settings, null, 2), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await fs.rename(temp, configPath);
    await fs.chmod(configPath, 0o600).catch(() => {});
  }
  function directory() {
    if (!settings.directory) throw Object.assign(new Error('Configure uma pasta para a biblioteca MultiAI nas Configurações Gerais.'), { status: 409 });
    return path.resolve(settings.directory);
  }
  async function setDirectory(value) {
    await load();
    const raw = String(value || '').trim();
    if (!raw) { settings.directory = ''; await persist(); return getSettings(); }
    if (!path.isAbsolute(raw) && !(process.platform === 'win32' && path.win32.isAbsolute(raw))) throw Object.assign(new Error('Informe um caminho absoluto para a pasta. Exemplo: C:\\MultiAI\\MultiAI-Workflows'), { status: 400 });
    const resolved = path.resolve(raw);
    await fs.mkdir(resolved, { recursive: true });
    const probe = path.join(resolved, '.multiai-write-test-' + randomUUID());
    await fs.writeFile(probe, 'ok', { flag: 'wx' });
    await fs.unlink(probe);
    settings.directory = resolved;
    await persist();
    return getSettings();
  }
  async function getSettings() {
    await load();
    return { configured: Boolean(settings.directory), directory: settings.directory || '', storage: 'backend-folder' };
  }
  async function save(record) {
    await load();
    if (!validId(record?.projectId) || !validId(record?.id)) throw Object.assign(new Error('Identificador de projeto ou workflow inválido.'), { status: 400 });
    const root = directory();
    const projectRoot = path.join(root, record.projectId);
    await fs.mkdir(projectRoot, { recursive: true });
    const file = path.join(projectRoot, record.id + '.json');
    const payload = { ...record, name: String(record.name || 'Workflow sem nome').slice(0, 180), updatedAt: new Date().toISOString() };
    const temp = file + '.' + randomUUID() + '.tmp';
    queue = queue.catch(() => {}).then(async () => {
      await fs.writeFile(temp, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      await fs.rename(temp, file);
    });
    await queue;
    return { saved: true, id: record.id, projectId: record.projectId, file };
  }
  async function list(projectId) {
    await load();
    if (!validId(projectId)) throw Object.assign(new Error('projectId inválido.'), { status: 400 });
    const folder = path.join(directory(), projectId);
    let names = [];
    try { names = await fs.readdir(folder); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const rows = [];
    for (const name of names.filter(item => /^[a-zA-Z0-9_-]{1,128}\.json$/.test(item)).slice(0, 1000)) {
      try {
        const item = JSON.parse(await fs.readFile(path.join(folder, name), 'utf8'));
        if (item.projectId === projectId && validId(item.id)) rows.push(item);
      } catch { /* Ignore malformed individual files without blocking the library. */ }
    }
    return rows.sort((a,b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  }
  async function remove(projectId, id) {
    await load();
    if (!validId(projectId) || !validId(id)) throw Object.assign(new Error('Identificador inválido.'), { status: 400 });
    const file = path.join(directory(), projectId, id + '.json');
    try { await fs.unlink(file); return { deleted: true, id }; }
    catch (error) { if (error.code === 'ENOENT') return { deleted: false, id }; throw error; }
  }
  return { getSettings, setDirectory, save, list, remove };
}

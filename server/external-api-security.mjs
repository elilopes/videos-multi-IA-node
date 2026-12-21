import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const ALLOWED_SCOPES = new Set([
  'projects:read', 'projects:write', 'context:read',
  'providers:read', 'credentials:read', 'credentials:write', 'generation:estimate', 'generation:create', 'generation:read', 'generation:cancel',
  'media:read', 'media:write', 'postproduction:run',
]);
const PROJECT_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const now = () => new Date().toISOString();
const digest = token => createHash('sha256').update(token, 'utf8').digest('hex');
const safeEqual = (a, b) => {
  const left = Buffer.from(String(a), 'hex');
  const right = Buffer.from(String(b), 'hex');
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
};

function validateScopes(scopes) {
  if (!Array.isArray(scopes) || scopes.length < 1 || scopes.length > ALLOWED_SCOPES.size) throw new TypeError('Informe ao menos um scope válido.');
  const unique = [...new Set(scopes)];
  if (unique.some(scope => !ALLOWED_SCOPES.has(scope))) throw new TypeError('Scope desconhecido ou não permitido.');
  return unique;
}

function validateProjectAccess(projectAccess) {
  if (!projectAccess || typeof projectAccess !== 'object' || Array.isArray(projectAccess)) throw new TypeError('projectAccess deve ser um objeto de permissões por projeto.');
  const result = {};
  const entries = Object.entries(projectAccess);
  if (entries.length > 500) throw new TypeError('Limite de 500 projetos por aplicação excedido.');
  for (const [projectId, actions] of entries) {
    if (!PROJECT_ID.test(projectId) || !Array.isArray(actions) || !actions.length || actions.some(action => !['read', 'write'].includes(action))) {
      throw new TypeError('ACL de projeto inválida.');
    }
    result[projectId] = [...new Set(actions)];
  }
  return result;
}

export function createExternalApiSecurity({ storePath, rateLimit = 120, ipRateLimit = 300, rateWindowMs = 60_000, maxClients = 5000, maxRateLimitKeys = 20000, clock = Date.now } = {}) {
  if (!storePath) throw new TypeError('storePath obrigatório.');
  if (!Number.isSafeInteger(rateLimit) || rateLimit < 1) throw new TypeError('rateLimit deve ser um inteiro positivo.');
  if (!Number.isSafeInteger(ipRateLimit) || ipRateLimit < 1) throw new TypeError('ipRateLimit deve ser um inteiro positivo.');
  if (!Number.isFinite(rateWindowMs) || rateWindowMs < 1000) throw new TypeError('rateWindowMs deve ser de ao menos 1000 ms.');
  if (!Number.isSafeInteger(maxClients) || maxClients < 1) throw new TypeError('maxClients deve ser um inteiro positivo.');
  if (!Number.isSafeInteger(maxRateLimitKeys) || maxRateLimitKeys < 2) throw new TypeError('maxRateLimitKeys deve ser um inteiro de ao menos 2.');
  const clients = new Map();
  const tokenIndex = new Map();
  const windows = new Map();
  let loaded = false;
  let loading = null;
  let writeChain = Promise.resolve();

  async function load() {
    if (loaded) return;
    if (loading) return loading;
    loading = (async () => {
      try {
        const parsed = JSON.parse(await fs.readFile(storePath, 'utf8'));
        if (parsed?.version !== 1 || !Array.isArray(parsed.clients)) throw new Error('Registro de clientes externos inválido; arquivo preservado.');
        for (const record of parsed.clients) {
          if (!record || typeof record !== 'object' || !/^cli_[a-f0-9]{24}$/.test(record.clientId || '') ||
              !/^[a-f0-9]{64}$/.test(record.tokenHash || '') ||
              typeof record.name !== 'string' || !record.name.trim() || record.name.length > 100 ||
              !Array.isArray(record.scopes) || !record.projectAccess || typeof record.projectAccess !== 'object' ||
              (record.expiresAt !== null && !Number.isFinite(Date.parse(record.expiresAt))) ||
              (record.revokedAt !== null && !Number.isFinite(Date.parse(record.revokedAt))) ||
              !Number.isFinite(Date.parse(record.createdAt))) {
            throw new Error('Registro de cliente externo inválido; arquivo preservado.');
          }
          validateScopes(record.scopes);
          validateProjectAccess(record.projectAccess);
          if (clients.has(record.clientId) || tokenIndex.has(record.tokenHash)) throw new Error('Identificador ou hash de token externo duplicado; arquivo preservado.');
          clients.set(record.clientId, record);
          tokenIndex.set(record.tokenHash, record);
        }
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      loaded = true;
    })();
    try { await loading; } finally { loading = null; }
  }

  async function persist() {
    const snapshot = JSON.stringify({ version: 1, updatedAt: now(), clients: [...clients.values()] });
    writeChain = writeChain.then(async () => {
      await fs.mkdir(path.dirname(storePath), { recursive: true, mode: 0o700 });
      const temp = storePath + '.' + process.pid + '.' + randomBytes(6).toString('hex') + '.tmp';
      await fs.writeFile(temp, snapshot, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      try {
        await fs.rename(temp, storePath);
        await fs.chmod(storePath, 0o600).catch(() => {});
      } catch (error) {
        await fs.unlink(temp).catch(() => {});
        throw error;
      }
    });
    return writeChain;
  }

  async function createClient({ name, scopes, projectAccess, expiresAt = null }) {
    await load();
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) throw new TypeError('Nome de aplicação inválido.');
    if (clients.size >= maxClients) throw Object.assign(new Error('Limite de aplicações externas cadastradas atingido.'), { status: 429, code: 'client_capacity_reached' });
    const validScopes = validateScopes(scopes);
    const acl = validateProjectAccess(projectAccess);
    if (expiresAt !== null && (!Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= clock())) throw new TypeError('expiresAt deve ser uma data futura.');
    const clientId = 'cli_' + randomBytes(12).toString('hex');
    const token = 'mfs_' + randomBytes(32).toString('base64url');
    const record = {
      clientId, name: name.trim(), tokenHash: digest(token),
      scopes: validScopes, projectAccess: acl,
      createdAt: now(), expiresAt, revokedAt: null,
    };
    clients.set(clientId, record);
    tokenIndex.set(record.tokenHash, record);
    try { await persist(); } catch (error) { clients.delete(clientId); tokenIndex.delete(record.tokenHash); throw error; }
    return { clientId, name: record.name, token, scopes: [...validScopes], projectAccess: acl, createdAt: record.createdAt, expiresAt };
  }

  async function authenticateClient(req) {
    await load();
    const current = clock();
    const ip = String(req.socket?.remoteAddress || req.connection?.remoteAddress || 'unknown').slice(0, 128);
    const consume = (key, limit, message) => {
      let window = windows.get(key);
      if (!window || current - window.startedAt >= rateWindowMs) {
        window = { startedAt: current, count: 0 };
        if (!windows.has(key) && windows.size >= maxRateLimitKeys) {
          for (const [storedKey, storedWindow] of windows) {
            if (current - storedWindow.startedAt >= rateWindowMs) windows.delete(storedKey);
          }
          if (windows.size >= maxRateLimitKeys) {
            const error = new Error('Capacidade temporária do limitador de requisições esgotada.');
            error.status = 429;
            error.code = 'rate_limit_capacity';
            throw error;
          }
        }
        windows.set(key, window);
      }
      window.count += 1;
      if (window.count > limit) {
        const error = new Error(message);
        error.status = 429;
        error.code = 'rate_limit_exceeded';
        throw error;
      }
    };
    if (windows.size > Math.floor(maxRateLimitKeys * 0.75)) {
      for (const [key, value] of windows) if (current - value.startedAt >= rateWindowMs) windows.delete(key);
    }
    consume('ip:' + ip, ipRateLimit, 'Limite de requisições por origem excedido.');
    const header = String(req.headers?.authorization || '');
    const match = header.match(/^Bearer (mfs_[A-Za-z0-9_-]{40,})$/);
    if (!match) return null;
    const tokenHash = digest(match[1]);
    const record = tokenIndex.get(tokenHash);
    if (!record || record.revokedAt || (record.expiresAt && Date.parse(record.expiresAt) <= current)) return null;
    consume('client:' + record.clientId, rateLimit, 'Limite de requisições da aplicação excedido.');
    return { clientId: record.clientId, name: record.name, scopes: [...record.scopes] };
  }

  async function authorizeProject(principal, projectId, action = 'read') {
    await load();
    if (!principal || typeof principal.clientId !== 'string' || !PROJECT_ID.test(projectId) || !['read', 'write'].includes(action)) return false;
    const record = clients.get(principal.clientId);
    if (!record || record.revokedAt || (record.expiresAt && Date.parse(record.expiresAt) <= clock())) return false;
    const actions = record.projectAccess?.[projectId] || [];
    return actions.includes(action) || (action === 'read' && actions.includes('write'));
  }

  async function grantProjectAccess(principal, projectId, actions = ['read', 'write']) {
    await load();
    if (!principal || typeof principal.clientId !== 'string' || !PROJECT_ID.test(projectId) ||
        !Array.isArray(actions) || !actions.length || actions.some(action => !['read', 'write'].includes(action))) {
      throw new TypeError('Concessão de ACL de projeto inválida.');
    }
    const record = clients.get(principal.clientId);
    if (!record || record.revokedAt || (record.expiresAt && Date.parse(record.expiresAt) <= clock())) {
      throw Object.assign(new Error('Aplicação externa não encontrada ou expirada.'), { status: 401 });
    }
    if (!record.scopes.includes('projects:write')) {
      throw Object.assign(new Error('A aplicação não possui projects:write.'), { status: 403, code: 'insufficient_scope' });
    }
    const previous = record.projectAccess[projectId];
    const next = [...new Set([...(previous || []), ...actions])];
    if (!previous && Object.keys(record.projectAccess).length >= 500) throw new TypeError('Limite de 500 projetos por aplicação excedido.');
    record.projectAccess[projectId] = next;
    try { await persist(); } catch (error) {
      if (previous) record.projectAccess[projectId] = previous;
      else delete record.projectAccess[projectId];
      throw error;
    }
    return { projectId, actions: [...next] };
  }

  async function revokeClient(clientId) {
    await load();
    const record = clients.get(clientId);
    if (!record || record.revokedAt) return false;
    record.revokedAt = now();
    await persist();
    tokenIndex.delete(record.tokenHash);
    windows.delete('client:' + clientId);
    return true;
  }

  async function rotateClient(clientId) {
    await load();
    const record = clients.get(clientId);
    if (!record || record.revokedAt) throw Object.assign(new Error('Aplicação externa não encontrada ou revogada.'), { status: 404 });
    const token = 'mfs_' + randomBytes(32).toString('base64url');
    const previous = record.tokenHash;
    const previousRotatedAt = record.rotatedAt;
    record.tokenHash = digest(token);
    record.rotatedAt = now();
    tokenIndex.delete(previous);
    tokenIndex.set(record.tokenHash, record);
    try { await persist(); } catch (error) {
      tokenIndex.delete(record.tokenHash);
      record.tokenHash = previous;
      record.rotatedAt = previousRotatedAt;
      tokenIndex.set(previous, record);
      throw error;
    }
    return { clientId, token, rotatedAt: record.rotatedAt };
  }

  async function listClients() {
    await load();
    return [...clients.values()].map(({ tokenHash, ...record }) => ({ ...record, tokenConfigured: Boolean(tokenHash) }));
  }

  return {
    createClient, authenticateClient, authorizeProject, grantProjectAccess, revokeClient, rotateClient, listClients,
    scopes: [...ALLOWED_SCOPES],
  };
}

import { promises as fs } from 'node:fs';
import path from 'node:path';

export function createPersistentVideoJobStore({ filePath, legacyOrchestratorPath, legacyProvidersPath }) {
  let state = { version: 1, orchestrator: null, providers: null };
  let loaded = false;
  let chain = Promise.resolve();
  const load = async () => {
    if (loaded) return state;
    try {
      const parsed = JSON.parse(await fs.readFile(filePath, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid unified video job store.');
      state = { version: 1, orchestrator: parsed.orchestrator || null, providers: parsed.providers || null };
    if (!state.orchestrator && legacyOrchestratorPath) {
      try { state.orchestrator = JSON.parse(await fs.readFile(legacyOrchestratorPath, 'utf8')); } catch (legacyError) { if (legacyError.code !== 'ENOENT') throw legacyError; }
    }
    if (!state.providers && legacyProvidersPath) {
      try { state.providers = JSON.parse(await fs.readFile(legacyProvidersPath, 'utf8')); } catch (legacyError) { if (legacyError.code !== 'ENOENT') throw legacyError; }
    }
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Unified video job store is unreadable; original file was preserved.');
      if (legacyOrchestratorPath) { try { state.orchestrator = JSON.parse(await fs.readFile(legacyOrchestratorPath, 'utf8')); } catch (legacyError) { if (legacyError.code !== 'ENOENT') throw legacyError; } }
      if (legacyProvidersPath) { try { state.providers = JSON.parse(await fs.readFile(legacyProvidersPath, 'utf8')); } catch (legacyError) { if (legacyError.code !== 'ENOENT') throw legacyError; } }
    }
    loaded = true;
    return state;
  };
  const persist = () => {
    chain = chain.then(async () => {
      await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
      const temporary = filePath + '.' + process.pid + '.tmp';
      await fs.writeFile(temporary, JSON.stringify(state), { mode: 0o600 });
      await fs.rename(temporary, filePath);
      await fs.chmod(filePath, 0o600).catch(() => {});
    });
    return chain;
  };
  return {
    async read(section) {
      await load();
      return state[section] ? structuredClone(state[section]) : null;
    },
    async write(section, value) {
      if (!['orchestrator', 'providers'].includes(section)) throw new Error('Unknown video job store section.');
      await load();
      state[section] = structuredClone(value);
      await persist();
    },
    async flush() { await chain; }
  };
}

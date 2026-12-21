/**
 * Production HTTP mount for the external API facade.
 * The main Node.js listener and real HTTP integration tests share this adapter.
 */
export function createExternalApiHttpHandler({ facade, readJson, grantProjectAccess }) {
  if (typeof facade !== 'function') throw new TypeError('facade must be a function.');
  if (typeof readJson !== 'function') throw new TypeError('readJson must be a function.');
  return async function handleExternalApiHttp(req, res, url) {
    const target = url instanceof URL ? url : new URL(req.url || '/', 'http://localhost');
    if (!target.pathname.startsWith('/api/v1/')) return false;
    await facade(req, res, target, { readJson, grantProjectAccess });
    return true;
  };
}

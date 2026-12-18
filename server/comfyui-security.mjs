export function isLocalComfyProxyRequest(req, url, sameOrigin, fallbackUrl = 'http://127.0.0.1:8188') {
  if (!url.pathname.startsWith('/api/comfyui/proxy/')) return false;
  if (!sameOrigin(req)) return false;
  try {
    const target = new URL(String(req.headers['x-comfyui-base-url'] || fallbackUrl).trim());
    const hostname = target.hostname.toLowerCase().replace(/^\\[|\\]$/g, '');
    const loopback = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
    return loopback && ['http:', 'https:'].includes(target.protocol) &&
      !target.username && !target.password && !target.search && !target.hash &&
      !target.pathname.split('/').some(part => part === '.' || part === '..');
  } catch {
    return false;
  }
}

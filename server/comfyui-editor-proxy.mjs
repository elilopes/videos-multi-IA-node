export const COMFYUI_EDITOR_PREFIX = '/api/comfyui/editor';

export function mapComfyUIEditorPath(pathname, search = '') {
  if (pathname !== COMFYUI_EDITOR_PREFIX && !pathname.startsWith(COMFYUI_EDITOR_PREFIX + '/')) return null;
  let relative = pathname.slice(COMFYUI_EDITOR_PREFIX.length) || '/';
  if (relative === '/index.html') relative = '/';
  let decoded;
  try { decoded = decodeURIComponent(relative); } catch { throw Object.assign(new Error('Caminho do editor ComfyUI inválido.'), { status: 400 }); }
  if (!decoded.startsWith('/') || decoded.startsWith('//') || decoded.includes('\\') || decoded.includes('?') || decoded.includes('#') ||
      decoded.split('/').some(part => part === '.' || part === '..' || part.includes(String.fromCharCode(0)))) {
    throw Object.assign(new Error('Caminho do editor ComfyUI inválido.'), { status: 400 });
  }
  return decoded + String(search || '');
}

export function rewriteComfyUIEditorHtml(html) {
  const prefix = COMFYUI_EDITOR_PREFIX;
  return String(html)
    .replace(/(["'(])\/(assets|extensions|scripts|locales|web|src)\//gi, (match, quote, resource) => quote + prefix + '/' + resource + '/')
    .replace(/(["'(])\/favicon\.ico/gi, (match, quote) => quote + prefix + '/favicon.ico');
}

export function mapComfyUIEditorWebSocketPath(pathname, search = '') {
  if (pathname !== COMFYUI_EDITOR_PREFIX + '/ws') return null;
  return '/ws' + String(search || '');
}

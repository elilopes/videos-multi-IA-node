const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi', 'gif']);
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'bmp', 'tif', 'tiff', 'avif']);
const AUDIO_EXTENSIONS = new Set(['wav', 'mp3', 'ogg', 'm4a', 'flac', 'aac', 'opus']);

function extensionOf(file) {
  const name = String(file?.name || '');
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

export function parseComfyMediaMappings(value) {
  const lines = String(value || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const mappings = [];
  for (const line of lines) {
    const match = line.match(/^([^.\s]+)\.([^=\s]+)\s*=\s*(.+)$/);
    if (!match) throw new Error('Mapeamento inválido: ' + line + '. Use nodeId.inputName=nome-do-arquivo.');
    mappings.push({ nodeId: match[1], inputName: match[2], fileName: match[3].trim() });
  }
  const seen = new Set();
  for (const mapping of mappings) {
    const key = mapping.nodeId + '.' + mapping.inputName;
    if (seen.has(key)) throw new Error('Entrada mapeada mais de uma vez: ' + key + '.');
    seen.add(key);
  }
  return mappings;
}

export function getComfyMediaUploadAdapter(nodeType, inputName, file) {
  const type = String(nodeType || '');
  const input = String(inputName || '').toLowerCase();
  const mime = String(file?.type || '').toLowerCase();
  const extension = extensionOf(file);

  const isImage = mime.startsWith('image/') || IMAGE_EXTENSIONS.has(extension);
  const isMaskSocket = ['mask', 'mask_image', 'image_mask'].includes(input);
  if (isImage && (isMaskSocket || input === 'image' || input === 'images' || input === 'reference' || input === 'ref_image' || input === 'source_image')) {
    return { kind: 'image', role: isMaskSocket ? 'mask' : 'reference', endpoint: '/upload/image', formField: 'image', uploadType: 'input' };
  }

  if ((type === 'VHS_LoadVideo' || type === 'VHS_LoadVideoFFmpeg' || type === 'LoadVideoUpload') &&
      input === 'video' && (mime.startsWith('video/') || VIDEO_EXTENSIONS.has(extension))) {
    return { kind: 'video', endpoint: '/upload/image', formField: 'image', uploadType: 'input' };
  }

  if (['VHS_LoadAudioUpload'].includes(type) && input === 'audio' &&
      (mime.startsWith('audio/') || AUDIO_EXTENSIONS.has(extension))) {
    return { kind: 'audio', endpoint: '/upload/image', formField: 'image', uploadType: 'input' };
  }

  return null;
}

export function classifyComfyOutputAsset(item = {}) {
  const name = String(item.filename || '').toLowerCase();
  const mime = String(item.mimeType || item.mime_type || item.type || '').toLowerCase();
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv|avi|gif)$/.test(name)) return 'video';
  if (mime.startsWith('audio/') || /\.(wav|mp3|ogg|m4a|flac|aac|opus)$/.test(name)) return 'audio';
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|bmp|tiff?|avif)$/.test(name)) return 'image';
  return null;
}

export function getComfyUploadedInputValue(uploaded) {
  const name = String(uploaded?.name || '').trim();
  if (!name) throw new Error('ComfyUI não retornou o nome do arquivo enviado.');
  const subfolder = String(uploaded?.subfolder || '').replace(/^\/+|\/+$/g, '');
  return subfolder ? subfolder + '/' + name : name;
}

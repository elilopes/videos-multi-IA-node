const REDACTED = '[REDACTED]';

const SENSITIVE_KEY_RE = /^(api[_-]?key|apikey|authorization|proxy-authorization|password|passcode|passwd|secret|client[_-]?secret|access[_-]?token|refresh[_-]?token|id[_-]?token|auth[_-]?token|bearer|token|credential|credentials|cookie|set-cookie|private[_-]?key|master[_-]?key|session[_-]?secret|x-api-key|x-auth-token|hf[_-]?token|openai[_-]?api[_-]?key|gemini[_-]?api[_-]?key|anthropic[_-]?api[_-]?key)$/i;

const SECRET_VALUE_PATTERNS = [
  // Authorization headers / Bearer / Basic tokens
  { re: /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, replace: (_m, scheme) => `${scheme} ${REDACTED}` },
  // OpenAI / Anthropic / Groq / xAI / Replicate / Hugging Face / Google API keys
  { re: /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}/g, replace: () => `sk-${REDACTED}` },
  { re: /\bAIza[0-9A-Za-z_-]{20,}/g, replace: () => `AIza${REDACTED}` },
  { re: /\bhf_[A-Za-z0-9]{16,}/g, replace: () => `hf_${REDACTED}` },
  { re: /\bgsk_[A-Za-z0-9]{16,}/g, replace: () => `gsk_${REDACTED}` },
  { re: /\bxai-[A-Za-z0-9_-]{16,}/g, replace: () => `xai-${REDACTED}` },
  { re: /\br8_[A-Za-z0-9]{16,}/g, replace: () => `r8_${REDACTED}` },
  { re: /\bghp_[A-Za-z0-9]{20,}/g, replace: () => `ghp_${REDACTED}` },
  { re: /\bgho_[A-Za-z0-9]{20,}/g, replace: () => `gho_${REDACTED}` },
  // URL query parameters holding credentials
  { re: /([?&](?:api[_-]?key|key|token|access[_-]?token|refresh[_-]?token|auth|secret|password|sig|signature)=)[^&\s"'#]+/gi, replace: (_m, prefix) => `${prefix}${REDACTED}` },
  // Key/value assignments in logs (e.g. apiKey="...", password=...)
  { re: /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passcode|private[_-]?key|x-api-key|authorization)(\s*[:=]\s*["']?)[^\s"',;}&]{6,}/gi, replace: (_m, key, sep) => `${key}${sep}${REDACTED}` },
  // PEM private key blocks
  { re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, replace: () => `[REDACTED_PRIVATE_KEY]` },
];

export function redactText(input) {
  if (typeof input !== 'string') return input;
  let result = input;
  for (const rule of SECRET_VALUE_PATTERNS) {
    result = result.replace(rule.re, rule.replace);
  }
  return result;
}

export function redactValue(value, depth = 0, seen = new WeakSet()) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactText(value);
  if (typeof value !== 'object') return value;
  if (depth > 8) return '[MAX_DEPTH]';
  if (seen.has(value)) return '[CIRCULAR]';
  seen.add(value);

  if (value instanceof Error) {
    const out = {
      name: value.name,
      message: redactText(String(value.message || '')),
    };
    if (value.code !== undefined) out.code = value.code;
    if (value.status !== undefined) out.status = value.status;
    if (typeof value.stack === 'string') out.stack = redactText(value.stack);
    return out;
  }

  if (Array.isArray(value)) {
    return value.map(item => redactValue(item, depth + 1, seen));
  }

  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (SENSITIVE_KEY_RE.test(key)) {
      out[key] = item ? REDACTED : item;
    } else {
      out[key] = redactValue(item, depth + 1, seen);
    }
  }
  return out;
}

export function formatRedactedArgs(args) {
  return args.map(arg => {
    if (typeof arg === 'string') return redactText(arg);
    if (arg instanceof Error) return redactValue(arg);
    if (arg && typeof arg === 'object') return redactValue(arg);
    return arg;
  });
}

let installed = false;
export function installConsoleRedaction(target = console) {
  if (installed && target === console) return false;
  if (target === console) installed = true;
  for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
    const original = target[method];
    if (typeof original !== 'function') continue;
    target[method] = (...args) => original.apply(target, formatRedactedArgs(args));
  }
  return true;
}

export { REDACTED };

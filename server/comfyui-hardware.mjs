import { spawn } from 'node:child_process';

const PROBE = String.raw`
import json, platform
result = {"available": False, "accelerator": "cpu", "device": "CPU", "devices": [], "torchVersion": None, "reason": "PyTorch não encontrou backend de GPU compatível."}
try:
    import torch
    result["torchVersion"] = getattr(torch, "__version__", None)
    if torch.cuda.is_available():
        result["available"] = True
        result["accelerator"] = "cuda"
        for index in range(torch.cuda.device_count()):
            props = torch.cuda.get_device_properties(index)
            result["devices"].append({"name": props.name, "memoryTotalMB": round(props.total_memory / 1048576), "backend": "cuda"})
        result["device"] = result["devices"][0]["name"] if result["devices"] else "CUDA"
    else:
        mps = getattr(getattr(torch, "backends", None), "mps", None)
        if mps is not None and mps.is_available():
            result.update({"available": True, "accelerator": "mps", "device": "Apple Metal (MPS)", "devices": [{"name": "Apple Metal (MPS)", "backend": "mps"}]})
        else:
            xpu = getattr(torch, "xpu", None)
            if xpu is not None and xpu.is_available():
                result.update({"available": True, "accelerator": "xpu", "device": "Intel XPU", "devices": [{"name": "Intel XPU", "backend": "xpu"}]})
except Exception as error:
    result["reason"] = str(error)[:500]
print(json.dumps(result))
`;

const probeCache = new Map();

export async function probeTorchHardware(python, cwd, timeoutMs = 12000) {
  if (!python) return { available: false, accelerator: 'cpu', device: 'CPU', devices: [], torchVersion: null, reason: 'Ambiente Python/PyTorch não encontrado.' };
  const cacheKey = String(python) + '|' + String(cwd || '');
  const cached = probeCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 15000) return { ...cached.value, devices: cached.value.devices.map(device => ({ ...device })) };
  const result = await new Promise(resolve => {
    const child = spawn(python, ['-c', PROBE], { cwd, windowsHide: true, shell: false, env: { ...process.env, PYTHONUTF8: '1' }, stdio: ['ignore', 'pipe', 'ignore'] });
    let stdout = '';
    let settled = false;
    const finish = value => { if (settled) return; settled = true; clearTimeout(timer); resolve(value); };
    const timer = setTimeout(() => { child.kill(); finish({ available: false, accelerator: 'cpu', device: 'CPU', devices: [], torchVersion: null, reason: 'A verificação do PyTorch excedeu o tempo limite.' }); }, timeoutMs);
    child.stdout.on('data', chunk => { stdout += chunk.toString(); if (stdout.length > 65536) { child.kill(); finish({ available: false, accelerator: 'cpu', device: 'CPU', devices: [], torchVersion: null, reason: 'Resposta de hardware excedeu o limite.' }); } });
    child.once('error', error => finish({ available: false, accelerator: 'cpu', device: 'CPU', devices: [], torchVersion: null, reason: error.message }));
    child.once('close', code => {
      if (code !== 0) return finish({ available: false, accelerator: 'cpu', device: 'CPU', devices: [], torchVersion: null, reason: 'Não foi possível consultar o PyTorch.' });
      try {
        const parsed = JSON.parse(stdout.trim());
        finish({ available: Boolean(parsed.available), accelerator: parsed.available ? parsed.accelerator : 'cpu', device: parsed.available ? parsed.device : 'CPU', devices: Array.isArray(parsed.devices) ? parsed.devices : [], torchVersion: parsed.torchVersion || null, reason: parsed.available ? null : (parsed.reason || 'Sem backend de GPU compatível; usando CPU.') });
      } catch { finish({ available: false, accelerator: 'cpu', device: 'CPU', devices: [], torchVersion: null, reason: 'Resposta inválida da verificação PyTorch.' }); }
    });
  });
  probeCache.set(cacheKey, { at: Date.now(), value: result });
  return { ...result, devices: result.devices.map(device => ({ ...device })) };
}

import os from 'node:os';
import { promises as fs } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Reads physical process RSS bytes across Linux (/proc), macOS/POSIX (ps)
 * and Windows (PowerShell WorkingSet64). Always returns the exact source label
 * or 'unavailable' when not measurable — never fabricates a number.
 */
export async function readProcessRss(pid, { platform = process.platform, execImpl = execFileAsync } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return { bytes: null, source: 'unavailable', scope: 'process' };
  }
  if (platform === 'linux') {
    try {
      const text = await fs.readFile(`/proc/${pid}/status`, 'utf8');
      const match = text.match(/^VmRSS:\s+(\d+)\s+kB$/m);
      if (match) {
        const bytes = Number(match[1]) * 1024;
        if (Number.isSafeInteger(bytes) && bytes >= 0) {
          return { bytes, source: 'proc-vmrss', scope: 'process' };
        }
      }
    } catch {
      return { bytes: null, source: 'unavailable', scope: 'process' };
    }
  }
  if (platform === 'darwin' || platform === 'freebsd' || platform === 'openbsd' || platform === 'linux') {
    try {
      const { stdout } = await execImpl('ps', ['-o', 'rss=', '-p', String(pid)], {
        timeout: 2500,
        windowsHide: true,
      });
      const kb = Number(String(stdout || '').trim());
      if (Number.isFinite(kb) && kb >= 0) {
        return { bytes: Math.round(kb * 1024), source: 'ps-rss', scope: 'process' };
      }
    } catch {
      return { bytes: null, source: 'unavailable', scope: 'process' };
    }
  }
  if (platform === 'win32') {
    try {
      const { stdout } = await execImpl(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid} -ErrorAction Stop).WorkingSet64`],
        { timeout: 4000, windowsHide: true }
      );
      const bytes = Number(String(stdout || '').trim());
      if (Number.isSafeInteger(bytes) && bytes >= 0) {
        return { bytes, source: 'windows-working-set', scope: 'process' };
      }
    } catch {
      return { bytes: null, source: 'unavailable', scope: 'process' };
    }
  }
  return { bytes: null, source: 'unavailable', scope: 'process' };
}

/**
 * Collects host-level RAM and GPU VRAM telemetry across NVIDIA (nvidia-smi),
 * AMD ROCm (rocm-smi), Intel XPU (xpu-smi) and Windows DirectML/WDDM controllers.
 * Host metrics are explicitly tagged with scope='host-device' and exact source
 * labels so callers never confuse them with per-process allocations or estimates.
 */
export async function collectHostMemoryTelemetry({ execImpl = execFileAsync, platform = process.platform } = {}) {
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const ram = {
    scope: 'host',
    source: 'os-memory',
    totalBytes,
    freeBytes,
    usedBytes,
    measured: true,
  };
  const devices = [];
  const sources = [];

  try {
    const { stdout } = await execImpl(
      'nvidia-smi',
      ['--query-gpu=index,name,memory.total,memory.used,memory.free', '--format=csv,noheader,nounits'],
      { timeout: 3000, windowsHide: true }
    );
    const lines = String(stdout || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const parsed = lines.map(line => {
      const [index, name, totalMiB, usedMiB, freeMiB] = line.split(',').map(part => part.trim());
      const mib = v => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 1024 * 1024) : null);
      return {
        index: Number(index),
        backend: 'cuda',
        vendor: 'NVIDIA',
        name: name || 'NVIDIA GPU',
        totalBytes: mib(totalMiB),
        usedBytes: mib(usedMiB),
        freeBytes: mib(freeMiB),
        scope: 'host-device',
        source: 'nvidia-smi',
        measured: true,
      };
    });
    if (parsed.length) {
      devices.push(...parsed);
      sources.push('nvidia-smi');
    }
  } catch {
    // nvidia-smi unavailable
  }

  try {
    const { stdout } = await execImpl(
      'rocm-smi',
      ['--showmeminfo', 'vram', '--json'],
      { timeout: 3000, windowsHide: true }
    );
    const parsed = JSON.parse(String(stdout || '{}'));
    const rocmDevices = [];
    for (const [cardKey, info] of Object.entries(parsed || {})) {
      if (!info || typeof info !== 'object') continue;
      const idxMatch = String(cardKey).match(/(\d+)/);
      const total = Number(info['VRAM Total Memory (B)']);
      const used = Number(info['VRAM Total Used Memory (B)']);
      const validTotal = Number.isFinite(total) && total > 0 ? total : null;
      const validUsed = Number.isFinite(used) && used >= 0 ? used : null;
      rocmDevices.push({
        index: idxMatch ? Number(idxMatch[1]) : rocmDevices.length,
        backend: 'rocm',
        vendor: 'AMD',
        name: String(info['Card Series'] || info['Card Model'] || cardKey),
        totalBytes: validTotal,
        usedBytes: validUsed,
        freeBytes: validTotal !== null && validUsed !== null ? Math.max(0, validTotal - validUsed) : null,
        scope: 'host-device',
        source: 'rocm-smi',
        measured: validTotal !== null || validUsed !== null,
      });
    }
    if (rocmDevices.length) {
      devices.push(...rocmDevices);
      sources.push('rocm-smi');
    }
  } catch {
    // rocm-smi unavailable
  }

  try {
    const { stdout } = await execImpl(
      'xpu-smi',
      ['discovery', '--json'],
      { timeout: 3000, windowsHide: true }
    );
    const parsed = JSON.parse(String(stdout || '{}'));
    const rawList = Array.isArray(parsed.device_list) ? parsed.device_list : [];
    const xpuDevices = rawList.map((item, idx) => ({
      index: Number.isInteger(item.device_id) ? item.device_id : idx,
      backend: 'xpu',
      vendor: 'Intel',
      name: String(item.device_name || `Intel XPU #${idx}`),
      totalBytes: Number.isFinite(Number(item.memory_physical_size_byte)) ? Number(item.memory_physical_size_byte) : null,
      usedBytes: null,
      freeBytes: null,
      scope: 'host-device',
      source: 'xpu-smi',
      measured: Number.isFinite(Number(item.memory_physical_size_byte)),
    }));
    if (xpuDevices.length) {
      devices.push(...xpuDevices);
      sources.push('xpu-smi');
    }
  } catch {
    // xpu-smi unavailable
  }

  if (platform === 'win32' && !devices.some(d => d.backend === 'cuda')) {
    try {
      const { stdout } = await execImpl(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,PNPDeviceID | ConvertTo-Json -Compress',
        ],
        { timeout: 4000, windowsHide: true }
      );
      const raw = JSON.parse(String(stdout || '[]'));
      const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
      const winDevices = list
        .filter(item => item && item.Name)
        .map((item, idx) => {
          const ramBytes = Number(item.AdapterRAM);
          return {
            index: idx,
            backend: 'directml',
            vendor: /amd|radeon/i.test(item.Name) ? 'AMD' : /intel/i.test(item.Name) ? 'Intel' : /nvidia/i.test(item.Name) ? 'NVIDIA' : 'DirectML-compatible',
            name: String(item.Name),
            totalBytes: Number.isFinite(ramBytes) && ramBytes > 0 ? ramBytes : null,
            usedBytes: null,
            freeBytes: null,
            scope: 'host-device',
            source: 'win32-videocontroller',
            measured: Number.isFinite(ramBytes) && ramBytes > 0,
          };
        });
      if (winDevices.length) {
        devices.push(...winDevices);
        sources.push('win32-videocontroller');
      }
    } catch {
      // Win32 video controller probe unavailable
    }
  }

  const nodeProcess = process.memoryUsage();
  return {
    platform,
    arch: process.arch,
    observedAt: new Date().toISOString(),
    ram,
    processMemory: {
      scope: 'node-host-process',
      source: 'node-process-memory-usage',
      rssBytes: nodeProcess.rss,
      heapUsedBytes: nodeProcess.heapUsed,
      heapTotalBytes: nodeProcess.heapTotal,
      externalBytes: nodeProcess.external,
      measured: true,
    },
    gpu: {
      source: sources.length ? sources.join(',') : 'unavailable',
      sources,
      available: devices.length > 0,
      multiGpu: devices.filter(d => ['cuda', 'rocm', 'xpu', 'directml'].includes(d.backend)).length >= 2,
      devices,
    },
  };
}


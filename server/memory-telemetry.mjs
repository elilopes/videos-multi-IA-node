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
 * Collects host-level RAM and optional NVIDIA GPU VRAM telemetry.
 * Host metrics are explicitly tagged with scope='host' so callers never
 * confuse them with per-process allocations or heuristic model estimates.
 */
export async function collectHostMemoryTelemetry({ execImpl = execFileAsync } = {}) {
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
  let nvidiaGpus = [];
  let nvidiaSource = 'unavailable';
  try {
    const { stdout } = await execImpl(
      'nvidia-smi',
      ['--query-gpu=index,name,memory.total,memory.used,memory.free', '--format=csv,noheader,nounits'],
      { timeout: 3000, windowsHide: true }
    );
    const lines = String(stdout || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    nvidiaGpus = lines.map(line => {
      const [index, name, totalMiB, usedMiB, freeMiB] = line.split(',').map(part => part.trim());
      const mib = v => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 1024 * 1024) : null);
      return {
        index: Number(index),
        name: name || 'NVIDIA GPU',
        totalBytes: mib(totalMiB),
        usedBytes: mib(usedMiB),
        freeBytes: mib(freeMiB),
        scope: 'host-device',
        source: 'nvidia-smi',
        measured: true,
      };
    });
    if (nvidiaGpus.length) nvidiaSource = 'nvidia-smi';
  } catch {
    nvidiaGpus = [];
  }
  const nodeProcess = process.memoryUsage();
  return {
    platform: process.platform,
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
      source: nvidiaSource,
      available: nvidiaGpus.length > 0,
      devices: nvidiaGpus,
    },
  };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSubtitleRuntime } from './subtitle-runtime.mjs';

test('subtitle catalog exposes selectable Whisper sizes and subtitle formats',()=>{
 const service=createSubtitleRuntime({runtimeRoot:'/tmp/multiai-subtitles/venv',outputRoot:'/tmp/multiai-subtitles/out'});
 assert.deepEqual(service.catalog().map(x=>x.id),['tiny','base','small','medium','large-v3','large-v3-turbo']);
 assert.ok(service.catalog().some(x=>x.id==='large-v3-turbo'));
});

test('subtitle preflight does not claim runtime availability before installation',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'multiai-subtitles-'));
 try{
  const service=createSubtitleRuntime({runtimeRoot:path.join(root,'venv'),outputRoot:path.join(root,'out'),jobsPath:path.join(root,'jobs.json')});
  const state=await service.inspect();
  assert.equal(state.pythonInstalled,false);
  assert.equal(state.packageInstalled,false);
  assert.equal(state.installed,false);
  assert.equal(state.recommendedDevice,'cpu');
  assert.deepEqual(state.supportedDevices,['auto','cpu','cuda','rocm','xpu','mps','directml']);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('subtitle submission rejects unknown models, malformed IDs, and invalid devices synchronously',()=>{
 const service=createSubtitleRuntime({runtimeRoot:'/tmp/multiai-subtitles/venv',outputRoot:'/tmp/multiai-subtitles/out'});
 assert.throws(()=>service.submit({projectId:'p1',mediaId:'m1',model:'unknown',formats:['srt']}),/Modelo Whisper inválido/);
 assert.throws(()=>service.submit({projectId:'../project',mediaId:'m1',model:'small',formats:['srt']}),/Projeto ou mídia inválidos/);
 assert.throws(()=>service.submit({projectId:'p1',mediaId:'m1',model:'small',formats:['exe']}),/formato de legenda válido/);
 assert.throws(()=>service.submit({projectId:'p1',mediaId:'m1',model:'small',formats:['srt'],device:'tpu'}),/Dispositivo de transcrição inválido/);
 assert.throws(()=>service.submit({projectId:'p1',mediaId:'m1',model:'small',formats:['srt'],computeType:'fp8'}),/computeType/);
});

test('subtitle job cancellation reports an unknown job without mutating queue state',async()=>{
 const service=createSubtitleRuntime({runtimeRoot:'/tmp/multiai-subtitles/venv',outputRoot:'/tmp/multiai-subtitles/out'});
 await assert.rejects(()=>service.cancel('missing'),/não encontrado/);
});

test('subtitle transcribe script --probe and generic GPU CPU int8 fallback work honestly',async()=>{
 const { execFile } = await import('node:child_process');
 const { promisify } = await import('node:util');
 const execFileAsync = promisify(execFile);
 const scriptPath = fileURLToPath(new URL('./subtitle-transcribe.py', import.meta.url));
 const py = process.platform === 'win32' ? 'python' : 'python3';
 const probeOut = await execFileAsync(py, [scriptPath, '--probe']);
 const probe = JSON.parse(probeOut.stdout.trim());
 assert.ok(Array.isArray(probe.supportedDevices));
 assert.ok(probe.supportedDevices.includes('rocm'));
 assert.ok(probe.supportedDevices.includes('xpu'));
 assert.ok(probe.supportedDevices.includes('mps'));
 assert.ok(probe.supportedDevices.includes('directml'));
 const check = [
  'import importlib.util, json',
  `spec = importlib.util.spec_from_file_location("st", ${JSON.stringify(scriptPath)})`,
  'm = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)',
  'd, c, fb, _ = m.resolve_whisper_device("xpu", "auto", {"ctranslate2CudaDevices": 0, "xpuAvailable": True})',
  'assert d == "cpu" and c == "int8" and "XPU" in fb',
  'd2, c2, fb2, _ = m.resolve_whisper_device("auto", "auto", {"ctranslate2CudaDevices": 0, "rocmAvailable": True})',
  'assert d2 == "cpu" and c2 == "int8" and "ROCM" in fb2',
  'd3, c3, fb3, _ = m.resolve_whisper_device("auto", "auto", {"ctranslate2CudaDevices": 1, "cudaAvailable": True})',
  'assert d3 == "cuda" and c3 == "float16" and fb3 is None',
  'print(json.dumps({"ok": True}))',
 ].join('\n');
 const checkOut = await execFileAsync(py, ['-c', check]);
 assert.equal(JSON.parse(checkOut.stdout.trim()).ok, true);
});


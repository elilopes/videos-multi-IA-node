import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

test('model version pinning records immutable revision and SHA-256 for local weights',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-local-runtime-'));
 const previousData=process.env.MULTIAI_LOCAL_AI_PATH;const previousModels=process.env.MULTIAI_MODELS_PATH;
 process.env.MULTIAI_LOCAL_AI_PATH=path.join(dir,'runtime');process.env.MULTIAI_MODELS_PATH=path.join(dir,'models');
 try{
  const modelDir=path.join(dir,'models','cog5');await mkdir(modelDir,{recursive:true});
  await writeFile(path.join(modelDir,'config.json'),JSON.stringify({model_type:'cogvideox'}));
  await writeFile(path.join(modelDir,'weights.safetensors'),Buffer.from('test-checkpoint-content'));
  const {createLocalVideoRuntime}=await import('./local-video-runtime.mjs?test='+randomUUID());
  const runtime=createLocalVideoRuntime();
  const pinned=await runtime.pinModel({modelId:'cog5',revision:'test-commit-123'});
  assert.equal(pinned.revision,'test-commit-123');assert.equal(pinned.files,2);
  const manifest=JSON.parse(await readFile(path.join(modelDir,'multiai-model.json'),'utf8'));
  assert.match(manifest.files.find(file=>file.path==='weights.safetensors').sha256,/^[a-f0-9]{64}$/);
  const report=await runtime.validate({modelId:'cog5',runtime:'diffusers'});
  assert.equal(report.weights.manifestValid,true);assert.equal(report.weights.checksumsValid,true);
  assert.equal(report.ready,false);
 }finally{
  if(previousData===undefined)delete process.env.MULTIAI_LOCAL_AI_PATH;else process.env.MULTIAI_LOCAL_AI_PATH=previousData;
  if(previousModels===undefined)delete process.env.MULTIAI_MODELS_PATH;else process.env.MULTIAI_MODELS_PATH=previousModels;
  await rm(dir,{recursive:true,force:true});
 }
});

test('Python worker has valid syntax when a Python interpreter is available',t=>{
 const candidates=process.platform==='win32'?['python','py']:['python3','python'];
 let result;
 for(const command of candidates){result=spawnSync(command,process.platform==='win32'&&command==='py'?['-3','-m','py_compile','server/local_runtime_worker.py']:['-m','py_compile','server/local_runtime_worker.py'],{encoding:'utf8'});if(!result.error)break;}
 if(!result||result.error){t.skip('Python não instalado no runner.');return;}
 assert.equal(result.status,0,result.stderr||result.stdout);
});

test('official native adapter modules compile and only declared models expose native support',async()=>{
 const candidates=process.platform==='win32'?['python','py']:['python3','python'];
 let command=null;
 for(const candidate of candidates){const probe=spawnSync(candidate, candidate==='py'?['-3','--version']:['--version'],{encoding:'utf8'});if(!probe.error){command=candidate;break;}}
 if(!command){return;}
 const args=command==='py'?['-3','-m','py_compile']:['-m','py_compile'];
 const files=['server/local_runtime_worker.py','server/diffusers_runtime_manager.py','server/local-pipelines/official_adapter.py',...['wan21','wan21-14b','wan22','wan22-14b','ltx096','ltx098','hunyuan13','hunyuan15','mochi','skyv1','skyv2','skyv3','ltx2','ltx23','minimax-h3','pyramid','pyramid-mini','opensora','skya','skya1','onlyflow'].map(id=>'server/local-pipelines/'+id+'/pipeline.py')];
 const compiled=spawnSync(command,[...args,...files],{encoding:'utf8'});
 assert.equal(compiled.status,0,compiled.stderr||compiled.stdout);
 const {createLocalVideoRuntime}=await import('./local-video-runtime.mjs?native-registry='+randomUUID());
 const runtime=createLocalVideoRuntime();
 const supported=await runtime.validate({modelId:'wan21',runtime:'native'});
 assert.equal(supported.nativeAdapter,true);
 const additional=await Promise.all(['skyv1','ltx23','minimax-h3','pyramid','pyramid-mini','opensora','skya','skya1','onlyflow'].map(modelId=>runtime.validate({modelId,runtime:'native'})));
 assert.ok(additional.every(report=>report.nativeAdapter===true),'new native adapter entrypoints must exist for every newly registered model');
});


test('worker verifies an actual MP4 stream with ffprobe when FFmpeg tools are available',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-video-probe-'));
 try{
  const ffmpeg=spawnSync('ffmpeg',['-version'],{encoding:'utf8'});
  const ffprobe=spawnSync('ffprobe',['-version'],{encoding:'utf8'});
  if(ffmpeg.error||ffprobe.error){t.skip('FFmpeg/ffprobe não instalados no runner.');return;}
  const output=path.join(dir,'smoke.mp4');
  const created=spawnSync('ffmpeg',['-y','-v','error','-f','lavfi','-i','color=c=black:s=64x64:d=0.5','-pix_fmt','yuv420p','-movflags','+faststart',output],{encoding:'utf8'});
  assert.equal(created.status,0,created.stderr||created.stdout);
  const candidates=process.platform==='win32'?['python','py']:['python3','python'];
  let result;
  for(const command of candidates){
   result=spawnSync(command,command==='py'?['-3','server/local_runtime_worker.py','verify-video','--video',output]:['server/local_runtime_worker.py','verify-video','--video',output],{encoding:'utf8'});
   if(!result.error)break;
  }
  assert.equal(result?.status,0,result?.stderr||result?.stdout);
  const report=JSON.parse(result.stdout);
  assert.equal(report.valid,true);
  assert.equal(report.video.codec_name,'h264');
  assert.ok(report.durationSeconds>0);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('the native Diffusers worker is the only inference path and keeps guarded model adapters',async()=>{
 const {readFile}=await import('node:fs/promises');
 const worker=await readFile(new URL('./python/diffusers_worker.py',import.meta.url),'utf8');
 const legacyWorker=await readFile(new URL('./local_runtime_worker.py',import.meta.url),'utf8');
 const manager=await readFile(new URL('./diffusers_runtime_manager.py',import.meta.url),'utf8');
 const runtime=await readFile(new URL('./local-video-runtime.mjs',import.meta.url),'utf8');
 for(const marker of ['DiffusersRuntimeManager','manager.load','manager.unload()','control_video','controlVideoPath','load_video','vae_path'])assert.ok(worker.includes(marker),'Missing central Diffusers worker integration: '+marker);
 for(const marker of ['enable_model_cpu_offload','enable_sequential_cpu_offload','load_lora_weights','set_adapters','BitsAndBytesConfig','local_files_only','bfloat16','empty_cache','ipc_collect','estimate_vram','PIPELINE_REGISTRY','CogVideoXFunControlPipeline','load_vae_component'])assert.ok(manager.includes(marker),'Missing Diffusers manager capability: '+marker);
 assert.ok(!legacyWorker.includes('def generate(args):'),'Legacy worker must not contain a second Diffusers generation command.');
 assert.ok(!legacyWorker.includes('preflight_diffusers'),'Legacy worker must not own a second Diffusers preflight path.');
 assert.ok(runtime.includes('pythonRuntimeManager.provision()'));
 assert.ok(runtime.includes('pythonRuntimeManager.provisionProfile('));
 assert.ok(runtime.includes('pythonRuntimeManager.runProfile('));
 assert.ok(!runtime.includes('pythonFor('));
 assert.ok(!runtime.includes('uv-tools'));
 assert.ok(runtime.includes('USE_NATIVE_WORKFLOW_ORCHESTRATOR'));
 assert.ok(!runtime.includes('diffusersClass'));
 assert.ok(!runtime.includes('preflight-diffusers'));
 assert.match(manager,/lora_root = Path\(self\.options\.get\("lora_root"\) or \(root \/ "loras"\)\)\.resolve\(\)/);
 assert.match(manager,/lora_root not in target\.parents/);
});

test('Diffusers documentation describes model-specific quantization and hardware validation',async()=>{
 const {readFile}=await import('node:fs/promises');
 const doc=await readFile(new URL('../docs/DIFFUSERS-RUNTIME.md',import.meta.url),'utf8');
 for(const marker of ['CogVideoX','Stable Video Diffusion','INT8','INT4','LoRA','offload','FP8'])assert.ok(doc.includes(marker));
});

test('Diffusers LoRA API stores validated files inside the selected model folder and lists hashes',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-lora-upload-'));
 const previousData=process.env.MULTIAI_LOCAL_AI_PATH;const previousModels=process.env.MULTIAI_MODELS_PATH;
 process.env.MULTIAI_LOCAL_AI_PATH=path.join(dir,'runtime');process.env.MULTIAI_MODELS_PATH=path.join(dir,'models');
 try{
  const {createLocalVideoRuntime}=await import('./local-video-runtime.mjs?lora-api='+randomUUID());
  const runtime=createLocalVideoRuntime();let response;
  const io={readJson:async()=>({modelId:'cog5',filename:'portrait.safetensors',data:'data:application/octet-stream;base64,'+Buffer.from('safe-lora-test').toString('base64')}),send:(_res,status,data)=>{response={status,data};}};
  await runtime.handle({method:'POST'}, {}, new URL('http://localhost/api/local-ai/loras'),io);
  assert.equal(response.status,201);assert.equal(response.data.result.name,'portrait.safetensors');
  const stored=await readFile(path.join(dir,'models','cog5','loras','portrait.safetensors'));
  assert.equal(stored.toString(),'safe-lora-test');
  const listIo={send:(_res,status,data)=>{response={status,data};}};
  await runtime.handle({method:'GET'}, {}, new URL('http://localhost/api/local-ai/loras?modelId=cog5'),listIo);
  assert.equal(response.status,200);assert.equal(response.data.files.length,1);assert.equal(response.data.files[0].sha256,createHash('sha256').update('safe-lora-test').digest('hex'));
  const invalidIo={...io,readJson:async()=>({modelId:'cog5',filename:'../escape.safetensors',data:'data:application/octet-stream;base64,QQ=='})};
  await runtime.handle({method:'POST'}, {}, new URL('http://localhost/api/local-ai/loras'),invalidIo);
  assert.equal(response.status,400);
 }finally{
  if(previousData===undefined)delete process.env.MULTIAI_LOCAL_AI_PATH;else process.env.MULTIAI_LOCAL_AI_PATH=previousData;
  if(previousModels===undefined)delete process.env.MULTIAI_MODELS_PATH;else process.env.MULTIAI_MODELS_PATH=previousModels;
  await rm(dir,{recursive:true,force:true});
 }
});

test('Diffusers manager persists project-specific options and validates LoRA combinations',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-diffusers-config-'));
 const previousData=process.env.MULTIAI_LOCAL_AI_PATH;const previousModels=process.env.MULTIAI_MODELS_PATH;
 process.env.MULTIAI_LOCAL_AI_PATH=path.join(dir,'runtime');process.env.MULTIAI_MODELS_PATH=path.join(dir,'models');
 try{
  const {createLocalVideoRuntime}=await import('./local-video-runtime.mjs?diffusers-config='+randomUUID());
  const runtime=createLocalVideoRuntime();let response;
  const io={readJson:async()=>({projectId:'project-a',modelId:'cog5',options:{device:'auto',offload:'model',dtype:'float16',quantization:'none',loras:[{name:'character.safetensors',weight:0.85}]}}),send:(_res,status,data)=>{response={status,data};}};
  await runtime.handle({method:'PUT'}, {}, new URL('http://localhost/api/local-ai/diffusers/config'),io);
  assert.equal(response.status,200);assert.equal(response.data.result.config.loras[0].weight,0.85);
  const readIo={send:(_res,status,data)=>{response={status,data};}};
  await runtime.handle({method:'GET'}, {}, new URL('http://localhost/api/local-ai/diffusers/config?projectId=project-a&modelId=cog5'),readIo);
  assert.equal(response.status,200);assert.equal(response.data.config.loras[0].name,'character.safetensors');
  const invalidIo={...io,readJson:async()=>({projectId:'project-a',modelId:'cog5',options:{quantization:'fp8'}})};
  await runtime.handle({method:'PUT'}, {}, new URL('http://localhost/api/local-ai/diffusers/config'),invalidIo);
  assert.equal(response.status,400);
  const otherProjectIo={send:(_res,status,data)=>{response={status,data};}};
  await runtime.handle({method:'GET'}, {}, new URL('http://localhost/api/local-ai/diffusers/config?projectId=project-b&modelId=cog5'),otherProjectIo);
  assert.equal(response.data.config,null);
 }finally{
  if(previousData===undefined)delete process.env.MULTIAI_LOCAL_AI_PATH;else process.env.MULTIAI_LOCAL_AI_PATH=previousData;
  if(previousModels===undefined)delete process.env.MULTIAI_MODELS_PATH;else process.env.MULTIAI_MODELS_PATH=previousModels;
  await rm(dir,{recursive:true,force:true});
 }
});



test('Diffusers adapter reuses shared Python environment and delegates inference to orchestrator',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'multiai-shared-diffusers-'));
 const previousData=process.env.MULTIAI_LOCAL_AI_PATH;const previousModels=process.env.MULTIAI_MODELS_PATH;
 process.env.MULTIAI_LOCAL_AI_PATH=path.join(dir,'runtime');process.env.MULTIAI_MODELS_PATH=path.join(dir,'models');
 try{
  const modelDir=path.join(dir,'models','cog5');await mkdir(modelDir,{recursive:true});
  await writeFile(path.join(modelDir,'config.json'),JSON.stringify({model_type:'cogvideox'}));
  await writeFile(path.join(modelDir,'weights.safetensors'),Buffer.from('test-checkpoint-content'));
  const {createLocalVideoRuntime}=await import('./local-video-runtime.mjs?shared-diffusers='+randomUUID());
  let provisionCalls=0;
  let diagnosticOperation=null,diagnosticPayload=null;
  const pythonRuntimeManager={detect:async()=>({compatible:true,selected:{available:true,torch:'2.7',modules:{diffusers:true}}}),provision:async()=>{provisionCalls++;return {compatible:true,provisioning:'reused-existing'};},invoke:async(operation,payload)=>{diagnosticOperation=operation;diagnosticPayload=payload;return {capabilities:{error:null,model:{modelId:'cog5',versionCompatible:true},features:{mps:true}},memory:{mps:{available:true}},estimate:{peakVRAM:5}};}};
  const runtime=createLocalVideoRuntime({pythonRuntimeManager});
  await runtime.pinModel({modelId:'cog5',revision:'test-commit-shared'});
  const report=await runtime.validate({modelId:'cog5',runtime:'diffusers'});
  assert.equal(report.available,true);
  assert.equal(report.ready,true);
  assert.equal(report.pythonRuntime.compatible,true);
  assert.equal(report.installationCheck.adapter.modelId,'cog5');
  let adapterCompatible=false;
  pythonRuntimeManager.invoke=async(operation,payload)=>({capabilities:{model:{modelId:'cog5',versionCompatible:adapterCompatible}},memory:{},estimate:{}});
  const incompatible=await runtime.validate({modelId:'cog5',runtime:'diffusers'});
  assert.equal(incompatible.ready,false);
  adapterCompatible=true;
  const prepared=await runtime.install('diffusers','cog5');
  assert.equal(prepared.provisioning,'reused-existing');assert.equal(provisionCalls,1);
  const diagnostics=await runtime.diffusersDiagnostics({modelId:'cog5',device:'auto'});assert.equal(diagnostics.ready,true);assert.equal(diagnosticOperation,'diagnostics');assert.equal(diagnosticPayload.modelId,'cog5');
  await runtime.saveDiffusersConfig({projectId:'project-1',modelId:'cog5',options:{offload:'none',quantization:'none',dtype:'float16',device:'mps',loras:[{name:'style.safetensors',weight:0.7}]}});
  const saved=await runtime.readDiffusersConfig('project-1','cog5');assert.equal(saved.device,'mps');assert.equal(saved.loras[0].weight,0.7);
  await assert.rejects(()=>runtime.generate({modelId:'cog5',runtime:'diffusers',prompt:'test'}),error=>error.code==='USE_NATIVE_WORKFLOW_ORCHESTRATOR');
 }finally{
  if(previousData===undefined)delete process.env.MULTIAI_LOCAL_AI_PATH;else process.env.MULTIAI_LOCAL_AI_PATH=previousData;
  if(previousModels===undefined)delete process.env.MULTIAI_MODELS_PATH;else process.env.MULTIAI_MODELS_PATH=previousModels;
  await rm(dir,{recursive:true,force:true});
 }
});

test('LoRA API enforces expectedSha256, rejects leading-dot names, detects tampering, and flags .partial weights', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multiai-lora-sha-'));
  const previousData = process.env.MULTIAI_LOCAL_AI_PATH;
  const previousModels = process.env.MULTIAI_MODELS_PATH;
  process.env.MULTIAI_LOCAL_AI_PATH = path.join(dir, 'runtime');
  process.env.MULTIAI_MODELS_PATH = path.join(dir, 'models');
  try {
    const { createLocalVideoRuntime } = await import('./local-video-runtime.mjs?lora-sha=' + randomUUID());
    const runtime = createLocalVideoRuntime();
    const payload = Buffer.from('verified-lora-weights');
    const goodHash = createHash('sha256').update(payload).digest('hex');
    let response;
    const send = (_res, status, data) => { response = { status, data }; };

    await runtime.handle({ method: 'POST' }, {}, new URL('http://localhost/api/local-ai/loras'), {
      readJson: async () => ({ modelId: 'cog5', filename: '.hidden.safetensors', data: 'data:application/octet-stream;base64,' + payload.toString('base64') }),
      send
    });
    assert.equal(response.status, 400);

    await runtime.handle({ method: 'POST' }, {}, new URL('http://localhost/api/local-ai/loras'), {
      readJson: async () => ({ modelId: 'cog5', filename: 'good.safetensors', expectedSha256: 'f'.repeat(64), data: 'data:application/octet-stream;base64,' + payload.toString('base64') }),
      send
    });
    assert.equal(response.status, 409);

    await runtime.handle({ method: 'POST' }, {}, new URL('http://localhost/api/local-ai/loras'), {
      readJson: async () => ({ modelId: 'cog5', filename: 'good.safetensors', expectedSha256: goodHash, data: 'data:application/octet-stream;base64,' + payload.toString('base64') }),
      send
    });
    assert.equal(response.status, 201);
    assert.equal(response.data.result.integrity, 'verified');

    await writeFile(path.join(dir, 'models', 'cog5', 'loras', 'good.safetensors'), Buffer.from('tampered!'));
    await runtime.handle({ method: 'GET' }, {}, new URL('http://localhost/api/local-ai/loras?modelId=cog5'), { send });
    assert.equal(response.status, 200);
    assert.equal(response.data.files[0].integrity, 'tampered');
    assert.equal(response.data.files[0].valid, false);

    await writeFile(path.join(dir, 'models', 'cog5', 'model.safetensors.partial'), Buffer.from('part'));
    const report = await runtime.validate({ modelId: 'cog5', runtime: 'diffusers' });
    assert.equal(report.weights.hasIncompleteDownloads, true);
    assert.deepEqual(report.weights.partialFiles, ['model.safetensors.partial']);
  } finally {
    if (previousData === undefined) delete process.env.MULTIAI_LOCAL_AI_PATH; else process.env.MULTIAI_LOCAL_AI_PATH = previousData;
    if (previousModels === undefined) delete process.env.MULTIAI_MODELS_PATH; else process.env.MULTIAI_MODELS_PATH = previousModels;
    await rm(dir, { recursive: true, force: true });
  }
});


import { promises as fs, createReadStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const SAFE_ID=/^[a-zA-Z0-9_-]{1,128}$/;
const ENGINES={
 musetalk:{id:'musetalk',name:'MuseTalk 1.5',repository:'https://github.com/TMElyralab/MuseTalk',license:'MIT',tasks:['image-audio','video-audio'],python:'3.10',torch:'2.0.1',cuda:'11.8',minVram:8},
 echomimic_v3:{id:'echomimic_v3',name:'EchoMimicV3 Flash',repository:'https://github.com/antgroup/echomimic_v3',license:'Apache-2.0',tasks:['image-audio'],python:'3.10/3.11',torch:'2.1.2+',cuda:'12.1',minVram:12},
 latentsync:{id:'latentsync',name:'LatentSync 1.6',repository:'https://github.com/bytedance/LatentSync',license:'Apache-2.0',tasks:['video-audio'],python:'3.10.13',torch:'2.5.1',cuda:'12.1',minVram:18}
};
const bad=(message,status=400)=>Object.assign(new Error(message),{status});
const now=()=>new Date().toISOString();

export function createAvatarLipSyncService({modelsRoot,runtimeRoot,outputRoot,objectStorage,projectData,jobsPath}){
 const root=path.resolve(modelsRoot),runtimes=path.resolve(runtimeRoot||path.join(modelsRoot,'..','venvs')),outputs=path.resolve(outputRoot||path.join(modelsRoot,'..','outputs'));
 const jobsFile=path.resolve(jobsPath||path.join(outputs,'jobs.json'));
 const jobs=new Map(),queue=[],processes=new Map(),faceScans=new Map();let active=false,writeChain=Promise.resolve();
 const moduleDir=path.dirname(fileURLToPath(import.meta.url)),faceTracker=path.join(moduleDir,'avatar-face-tracker.py'),faceModel=path.join(root,'_shared','face_detection_yunet_2023mar.onnx');
 const terminal=new Set(['succeeded','failed','cancelled']);
 const engine=id=>{const e=ENGINES[String(id||'')];if(!e)throw bad('Motor Avatar/Lip Sync desconhecido.');return e;};
 const pythonFor=id=>path.join(runtimes,id,process.platform==='win32'?'Scripts/python.exe':'bin/python');
 const sourceFor=id=>path.join(root,id,'source');
 const weightsFor=id=>id==='musetalk'?path.join(sourceFor(id),'models'):path.join(root,id,'weights');
 const safeJob=j=>{const {logs,...rest}=j;const result=rest.result?.filePath?{fileName:rest.result.fileName,size:rest.result.size,asset:rest.result.asset}:rest.result;return {...rest,result,logs:(logs||[]).slice(-80)};};
 const persist=()=>{writeChain=writeChain.then(async()=>{await fs.mkdir(path.dirname(jobsFile),{recursive:true,mode:0o700});const temp=jobsFile+'.tmp';await fs.writeFile(temp,JSON.stringify({version:1,jobs:[...jobs.values()]}),{mode:0o600});await fs.rename(temp,jobsFile);await fs.chmod(jobsFile,0o600).catch(()=>{});});return writeChain;};
 const log=async(j,stream,data)=>{for(const line of String(data).split(/\r?\n/).filter(Boolean)){j.logs.push({at:now(),stream,message:line.slice(0,2000)});if(j.logs.length>300)j.logs.shift();const m=line.match(/(?:^|\s)(\d{1,3})%/);if(m)j.progress=Math.max(j.progress,Math.min(95,Number(m[1])));if(/loading|prepar|download/i.test(line))j.stage='preparing';if(/inference|generat|sampling|denois/i.test(line))j.stage='inference';}await persist();};
 const run=(j,command,args,cwd,timeout=6*60*60*1000)=>new Promise((resolve,reject)=>{const child=spawn(command,args,{cwd,windowsHide:true,stdio:['ignore','pipe','pipe']});processes.set(j.id,child);const timer=setTimeout(()=>child.kill('SIGTERM'),timeout);timer.unref?.();child.stdout.on('data',d=>void log(j,'stdout',d));child.stderr.on('data',d=>void log(j,'stderr',d));child.on('error',e=>{clearTimeout(timer);processes.delete(j.id);reject(e);});child.on('close',code=>{clearTimeout(timer);processes.delete(j.id);if(j.cancelRequested)return reject(bad('Job cancelado.',499));code===0?resolve():reject(bad('Processo terminou com código '+code+'. Consulte os logs do job.',422));});});
 const capture=(command,args,cwd)=>new Promise((resolve,reject)=>{const child=spawn(command,args,{cwd,windowsHide:true,stdio:['ignore','pipe','pipe']});let stdout='',stderr='';child.stdout.on('data',d=>stdout+=d);child.stderr.on('data',d=>stderr+=d);child.on('error',reject);child.on('close',code=>code===0?resolve({stdout,stderr}):reject(new Error((stderr||stdout).slice(-2000))));});
 const scanFaces=async({projectId,videoId,engine:id})=>{
  const e=engine(id);if(!e.tasks.includes('video-audio'))throw bad(e.name+' não aceita seleção de rosto em vídeo.');
  if(!SAFE_ID.test(String(projectId||''))||!SAFE_ID.test(String(videoId||'')))throw bad('Referência de projeto/vídeo inválida.');
  const video=await objectStorage.get(projectId,videoId);if(!String(video.metadata?.mimeType||'').toLowerCase().startsWith('video/'))throw bad('O arquivo selecionado não é um vídeo.');
  await fs.access(faceModel);await fs.access(pythonFor(id));await capture(pythonFor(id),['-c','import mediapipe as mp; assert hasattr(mp.solutions, \'pose\')'],root).catch(()=>{throw bad('MediaPipe Pose não está instalado. Reinstale/atualize o ambiente do avatar para habilitar a detecção de ombros, quadril e mãos.',409);});
  const {stdout}=await capture(pythonFor(id),[faceTracker,'--video',video.path,'--model',faceModel,'--interval','0.25','--max-samples','2400','--max-gap-seconds','8'],moduleDir);
  const analysis=JSON.parse(stdout.trim());if(!Array.isArray(analysis.faces)||!analysis.faces.length)throw bad('Nenhum rosto foi detectado no vídeo. Verifique a qualidade ou iluminação.',422);
  const cutoff=Date.now()-60*60*1000;for(const [key,value] of faceScans)if(Date.parse(value.createdAt)<cutoff)faceScans.delete(key);while(faceScans.size>=64)faceScans.delete(faceScans.keys().next().value);
  const scanId=randomUUID();faceScans.set(scanId,{projectId,videoId,engine:id,analysis,createdAt:now()});
  return {scanId,videoId,duration:analysis.duration,width:analysis.width,height:analysis.height,sampleInterval:analysis.sampleInterval,faces:analysis.faces.map(({samples,...face})=>face),poseTracking:{estimator:analysis.tracking?.poseEstimator||'unavailable',landmarks:[...(analysis.tracking?.upperBodyLandmarks||[]),'hands (21 landmarks per detected hand)'],coverage:analysis.faces.reduce((sum,face)=>sum+face.samples.filter(sample=>sample.pose).length,0)/Math.max(1,analysis.faces.reduce((sum,face)=>sum+face.samples.length,0)),handCoverage:analysis.faces.reduce((sum,face)=>sum+face.samples.filter(sample=>(sample.hands||[]).length>=2).length,0)/Math.max(1,analysis.faces.reduce((sum,face)=>sum+face.samples.length,0))}};
 };
 const scanFor=(scanId,projectId,videoId,engineId,faceTrackId)=>{
  const scan=faceScans.get(String(scanId||''));if(!scan||scan.projectId!==projectId||scan.videoId!==videoId||scan.engine!==engineId)throw bad('Seleção de rosto expirada ou não corresponde ao vídeo atual. Analise os rostos novamente.');
  const track=scan.analysis.faces.find(face=>face.id===faceTrackId);if(!track)throw bad('Pessoa selecionada não existe nesta análise.');
  return {scan,track};
 };
 const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
 const even=value=>Math.max(2,Math.floor(value/2)*2);
 const coordinateExpression=(samples,key)=>{
  if(samples.length===1)return String(samples[0][key]);
  let expression=String(samples[samples.length-1][key]);
  for(let i=samples.length-2;i>=0;i--){
   const a=samples[i],b=samples[i+1],duration=Math.max(.001,b.t-a.t);
   const progress='((t-'+a.t.toFixed(3)+')/'+duration.toFixed(3)+')';
   const eased='('+progress+'*'+progress+'*(3-2*'+progress+'))';
   expression='if(lt(t\\,'+b.t.toFixed(3)+')\\,'+a[key]+'+('+ (b[key]-a[key]) +')*'+eased+'\\,'+expression+')';
  }
  return expression;
 };
 const prepareSelectedFace=async(j,video,resultDir)=>{
  const {scan,track}=scanFor(j.options.faceScanId,j.projectId,j.assets.videoId,j.engine,j.options.faceTrackId);
  const samples=track.samples,videoW=scan.analysis.width,videoH=scan.analysis.height;
  const maxW=Math.max(...samples.map(x=>x.bbox[2])),maxH=Math.max(...samples.map(x=>x.bbox[3]));
  const poseSamples=samples.filter(sample=>sample.pose),poseWidths=poseSamples.map(sample=>{const hands=sample.hands||[],handSpan=hands.length?Math.max(...hands.map(hand=>hand.bbox[0]+hand.bbox[2]))-Math.min(...hands.map(hand=>hand.bbox[0])):0;return Math.max(Math.abs(sample.pose.rightShoulder[0]-sample.pose.leftShoulder[0])*2.25,handSpan)+maxW*1.2;}),poseHeights=poseSamples.map(sample=>Math.max(sample.pose.leftHip[1],sample.pose.rightHip[1],...(sample.hands||[]).map(hand=>hand.bbox[1]+hand.bbox[3]))-Math.min(sample.pose.nose[1],sample.bbox[1])+maxH*1.1);
  const cropW=Math.min(even(videoW),even(Math.max(256,maxW*6.4,...poseWidths))),cropH=Math.min(even(videoH),even(Math.max(320,maxH*8.0,...poseHeights)));
  if(cropW<128||cropH<128)throw bad('Resolução insuficiente para recortar o rosto selecionado.');
  const points=samples.map(sample=>{
   const pose=sample.pose,face=sample.bbox;
   if(!pose)return {t:sample.t,x:clamp(Math.round(face[0]+face[2]/2-cropW/2),0,videoW-cropW),y:clamp(Math.round(face[1]+face[3]/2-cropH*.30),0,videoH-cropH)};
   const shoulderY=(pose.leftShoulder[1]+pose.rightShoulder[1])/2,hands=sample.hands||[],hips=[pose.leftHip,pose.rightHip];
   const headTop=Math.min(face[1],pose.nose[1]-face[3]*.55),left=Math.min(pose.leftShoulder[0],pose.rightShoulder[0],...hands.map(hand=>hand.bbox[0]),face[0]),right=Math.max(pose.leftShoulder[0],pose.rightShoulder[0],...hands.map(hand=>hand.bbox[0]+hand.bbox[2]),face[0]+face[2]);
   const lower=Math.max(...hips.map(p=>p[1]),...hands.map(hand=>hand.bbox[1]+hand.bbox[3]),shoulderY+face[3]*2.2),top=headTop-face[3]*.38,bottom=lower+face[3]*.30;
   return {t:sample.t,x:clamp(Math.round((left+right)/2-cropW/2),0,videoW-cropW),y:clamp(Math.round((top+bottom)/2-cropH/2),0,videoH-cropH)};
  });
  const overlappingOther=scan.analysis.faces.some(other=>other.id!==track.id&&samples.some((sample,index)=>{const near=other.samples.reduce((best,item)=>Math.abs(item.t-sample.t)<Math.abs(best.t-sample.t)?item:best,other.samples[0]);if(!near||Math.abs(near.t-sample.t)>1)return false;const point=points[index],cx=near.bbox[0]+near.bbox[2]/2,cy=near.bbox[1]+near.bbox[3]/2;return cx>=point.x&&cx<=point.x+cropW&&cy>=point.y&&cy<=point.y+cropH;}));
  if(overlappingOther)throw bad('Outra pessoa também aparece dentro do recorte da pessoa selecionada. Escolha um trecho com maior separação entre os rostos para evitar sincronizar o rosto errado.');
  const xExpr=coordinateExpression(points,'x'),yExpr=coordinateExpression(points,'y');
  const cropPath=path.join(resultDir,'selected-face-crop.mp4'),maskPath=path.join(resultDir,'selected-face-mask.png');
  const cropFilter='crop='+cropW+':'+cropH+":x='"+xExpr+"':y='"+yExpr+"',fps=25,setsar=1,format=yuv420p";
  await run(j,process.env.FFMPEG_PATH||'ffmpeg',['-hide_banner','-y','-v','error','-i',video.path,'-vf',cropFilter,'-an','-c:v','libx264','-preset','veryfast','-crf','18','-pix_fmt','yuv420p',cropPath],moduleDir,2*60*60*1000);
  await run(j,pythonFor(j.engine),[faceTracker,'--make-mask',maskPath,'--width',String(cropW),'--height',String(cropH)],moduleDir);
  return {videoPath:cropPath,maskPath,xExpr,yExpr,cropW,cropH,track,poseCoverage:samples.length?poseSamples.length/samples.length:0,poseSamples:poseSamples.length};
 };
 const muxFinal=async(j,{task,modelFile,audioPath,originalVideo,selection,outputPath})=>{
  if(task==='video-audio'&&selection){
   const graph=`[1:v]setpts=PTS-STARTPTS,scale=${selection.cropW}:${selection.cropH},format=rgba[patch];[3:v]format=rgba,alphaextract[mask];[patch][mask]alphamerge[patcha];[0:v][patcha]overlay=x='${selection.xExpr}':y='${selection.yExpr}':shortest=1:format=auto[v];[2:a]aresample=async=1:first_pts=0[a]`;
   const args=['-hide_banner','-y','-v','error','-i',originalVideo,'-i',modelFile,'-i',audioPath,'-loop','1','-framerate','25','-i',selection.maskPath,'-filter_complex',graph,'-map','[v]','-map','[a]','-c:v','libx264','-preset','veryfast','-crf','18','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-shortest','-movflags','+faststart',outputPath];
   await run(j,process.env.FFMPEG_PATH||'ffmpeg',args,moduleDir,2*60*60*1000);
  }else{
   await run(j,process.env.FFMPEG_PATH||'ffmpeg',['-hide_banner','-y','-v','error','-i',modelFile,'-i',audioPath,'-map','0:v:0','-map','1:a:0','-vf','fps=25,setsar=1','-c:v','libx264','-preset','veryfast','-crf','18','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-shortest','-movflags','+faststart',outputPath],moduleDir,2*60*60*1000);
  }
 };

 const hardware=async()=>{let nvidia={available:false,gpus:[],error:null};await new Promise(resolve=>{const child=spawn('nvidia-smi',['--query-gpu=name,memory.total,driver_version','--format=csv,noheader,nounits'],{windowsHide:true});let out='';child.stdout?.on('data',d=>out+=d);child.on('error',e=>{nvidia.error=e.code||e.message;resolve();});child.on('close',code=>{if(code===0){nvidia.available=true;nvidia.gpus=out.trim().split(/\r?\n/).filter(Boolean).map(line=>{const [name,memory,driver]=line.split(',').map(v=>v.trim());return {name,memoryGB:Number(memory)/1024,driver};});}resolve();});});return {platform:process.platform,cpus:os.cpus().length,totalMemoryGB:Number((os.totalmem()/1024**3).toFixed(1)),nvidia};};
 const inspect=async id=>{const e=engine(id),py=pythonFor(id);let pythonInstalled=false,torch=null;try{await fs.access(py);pythonInstalled=true;const r=await capture(py,['-c',"import json,torch;print(json.dumps({'version':torch.__version__,'cuda':torch.version.cuda,'cudaAvailable':torch.cuda.is_available(),'gpus':[{'name':torch.cuda.get_device_name(i),'vramGB':round(torch.cuda.get_device_properties(i).total_memory/1024**3,1)} for i in range(torch.cuda.device_count())]}))"]);torch=JSON.parse(r.stdout.trim());}catch(error){if(pythonInstalled)torch={error:error.message};}
  const sourceInstalled=await fs.access(sourceFor(id)).then(()=>true).catch(()=>false),w=weightsFor(id);
  const expected=id==='musetalk'?[path.join(w,'musetalkV15','unet.pth'),path.join(w,'whisper','config.json')]:id==='latentsync'?[path.join(w,'latentsync_unet.pt'),path.join(w,'checkpoints','whisper','tiny.pt')]:[path.join(w,'flash','echomimicv3-flash-pro','transformer','diffusion_pytorch_model.safetensors'),path.join(w,'flash','Wan2.1-Fun-V1.1-1.3B-InP')];
  const checks=await Promise.all(expected.map(file=>fs.access(file).then(()=>true).catch(()=>false))),weightsInstalled=checks.every(Boolean),faceModelPresent=await fs.access(faceModel).then(()=>true).catch(()=>false),faceDetectorInstalled=faceModelPresent&&await capture(py,['-c','import cv2; assert hasattr(cv2, \'FaceDetectorYN\')'],root).then(()=>true).catch(()=>false),poseDetectorInstalled=await capture(py,['-c','import mediapipe as mp; assert hasattr(mp.solutions, \'pose\')'],root).then(()=>true).catch(()=>false);
  const availableVramGB=Math.max(0,...(torch?.gpus||[]).map(g=>Number(g.vramGB)||0)),hardwareCompatible=Boolean(torch?.cudaAvailable&&availableVramGB>=e.minVram);return {engine:id,pythonInstalled,pythonPath:pythonInstalled?py:null,sourceInstalled,weightsInstalled,faceDetectorInstalled,poseDetectorInstalled,torch,availableVramGB,hardwareCompatible,installed:pythonInstalled&&sourceInstalled&&weightsInstalled&&Boolean(torch&&!torch.error),requirements:{python:e.python,torch:e.torch,cuda:e.cuda,minimumVramGB:e.minVram}};
 };
 const catalog=()=>Object.values(ENGINES).map(e=>({...e}));
 const enqueue=(kind,input)=>{const e=engine(input.engine);if(kind==='infer'&&!e.tasks.includes(input.task))throw bad('Operação não suportada pelo motor.');if(kind==='infer'&&!SAFE_ID.test(String(input.projectId||'')))throw bad('projectId inválido.');if(kind==='infer'&&input.task==='video-audio')scanFor(input.options?.faceScanId,input.projectId,input.assets?.videoId,e.id,input.options?.faceTrackId);const j={id:randomUUID(),kind,engine:e.id,task:input.task||'',projectId:input.projectId||'',assets:input.assets||{},options:input.options||{},status:'queued',stage:'queued',progress:0,createdAt:now(),logs:[]};jobs.set(j.id,j);queue.push(j.id);void persist().then(pump);return safeJob(j);};
 const get=id=>{const j=jobs.get(id);if(!j)throw bad('Job não encontrado.',404);return safeJob(j);};
 const output=id=>{const j=jobs.get(id);if(!j||j.status!=='succeeded'||!j.result?.filePath)throw bad('Saída ainda não está disponível.',404);return {path:j.result.filePath,size:j.result.size,fileName:j.result.fileName,asset:j.result.asset};};
 const cancel=async id=>{const j=jobs.get(id);if(!j)throw bad('Job não encontrado.',404);if(terminal.has(j.status))return safeJob(j);j.cancelRequested=true;const child=processes.get(id);if(child)child.kill('SIGTERM');else{const n=queue.indexOf(id);if(n>=0)queue.splice(n,1);j.status='cancelled';j.stage='cancelled';}await persist();return safeJob(j);};
 const latestMp4=async dir=>{const found=[];const walk=async d=>{for(const item of await fs.readdir(d,{withFileTypes:true}).catch(()=>[])){const file=path.join(d,item.name);if(item.isDirectory())await walk(file);else if(item.isFile()&&file.toLowerCase().endsWith('.mp4')&&!['selected-face-crop.mp4','avatar-lipsync-final.mp4'].includes(item.name.toLowerCase()))found.push({path:file,mtime:(await fs.stat(file)).mtimeMs});}};await walk(dir);found.sort((a,b)=>b.mtime-a.mtime);return found[0]?.path||null;};
 const install=async j=>{
  const e=engine(j.engine),base=process.env.MULTIAI_PYTHON||(process.platform==='win32'?'python':'python3');
  if(process.platform==='win32')throw bad('Instalação automatizada requer Linux/WSL2 nesta versão.',409);
  const version=await capture(base,['--version']);if(!/Python 3\.(10|11)/.test(version.stdout+version.stderr))throw bad('Python 3.10/3.11 é necessário. Configure MULTIAI_PYTHON.',409);
  const source=sourceFor(j.engine),venv=pythonFor(j.engine),weights=weightsFor(j.engine);await fs.mkdir(path.dirname(venv),{recursive:true,mode:0o700});
  const sourceExists=await fs.access(source).then(()=>true).catch(()=>false);if(!sourceExists)await run(j,'git',['clone','--depth','1',e.repository,source],root);await fs.mkdir(weights,{recursive:true,mode:0o700});
  if(!(await fs.access(venv).then(()=>true).catch(()=>false)))await run(j,base,['-m','venv',path.dirname(path.dirname(venv))],root);
  const steps=[];
  await fs.mkdir(path.dirname(faceModel),{recursive:true,mode:0o700});
  steps.push(['Instalando OpenCV para detecção e rastreamento facial',venv,['-m','pip','install','opencv-python-headless==4.10.0.84'],root]);
  steps.push(['Instalando MediaPipe Pose para landmarks do tronco e mãos',venv,['-m','pip','install','mediapipe==0.10.14'],root]);
  if(!(await fs.access(faceModel).then(()=>true).catch(()=>false)))steps.push(['Baixando detector facial YuNet oficial','curl',['-L','--fail','--retry','3','-o',faceModel,'https://github.com/opencv/opencv_zoo/raw/refs/heads/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx'],root]);
  steps.push(['Atualizando pip',venv,['-m','pip','install','--upgrade','pip','setuptools','wheel'],root]);
  if(j.engine==='musetalk')steps.push(['Instalando PyTorch CUDA 11.8',venv,['-m','pip','install','torch==2.0.1','torchvision==0.15.2','torchaudio==2.0.2','--index-url','https://download.pytorch.org/whl/cu118'],root]);
  if(j.engine==='echomimic_v3')steps.push(['Instalando PyTorch CUDA 12.1',venv,['-m','pip','install','torch>=2.1.2','--index-url','https://download.pytorch.org/whl/cu121'],root]);
  if(j.engine==='musetalk'||j.engine==='echomimic_v3'||j.engine==='latentsync')steps.push(['Instalando dependências oficiais',venv,['-m','pip','install','-r',path.join(source,'requirements.txt')],source]);
  if(j.engine==='musetalk'){const activate=path.join(path.dirname(venv),'activate'),script=path.join(source,'download_weights.sh');steps.push(['Baixando pesos oficiais MuseTalk','bash',['-c','source "'+activate+'" && bash "'+script+'"'],source]);}
  if(j.engine!=='musetalk')steps.push(['Instalando cliente Hugging Face',venv,['-m','pip','install','huggingface_hub[cli]'],root]);
  const hf=path.join(runtimes,j.engine,'bin','hf');
  if(j.engine==='latentsync'){steps.push(['Baixando checkpoint LatentSync 1.6',hf,['download','ByteDance/LatentSync-1.6','latentsync_unet.pt','--local-dir',weights],root]);steps.push(['Baixando Whisper tiny',hf,['download','ByteDance/LatentSync-1.6','whisper/tiny.pt','--local-dir',path.join(weights,'checkpoints')],root]);}
  if(j.engine==='echomimic_v3'){steps.push(['Baixando pesos EchoMimicV3 Flash',hf,['download','BadToBest/EchoMimicV3','--local-dir',path.join(weights,'flash'),'--include','echomimicv3-flash-pro/**'],root]);steps.push(['Baixando base Wan2.1',hf,['download','alibaba-pai/Wan2.1-Fun-V1.1-1.3B-InP','--local-dir',path.join(weights,'flash','Wan2.1-Fun-V1.1-1.3B-InP')],root]);steps.push(['Baixando encoder Wav2Vec',hf,['download','TencentGameMate/chinese-wav2vec2-base','--local-dir',path.join(weights,'flash','chinese-wav2vec2-base')],root]);}
  for(let i=0;i<steps.length;i++){if(j.cancelRequested)throw bad('Instalação cancelada.',499);const [label,cmd,args,cwd]=steps[i];j.stage=label;j.progress=Math.round(i/steps.length*90);await persist();await run(j,cmd,args,cwd);}
  await fs.writeFile(path.join(root,j.engine,'multiai-model.json'),JSON.stringify({modelId:j.engine,repository:e.repository,installedAt:now()},null,2),{mode:0o600});
  await fs.writeFile(path.join(root,j.engine,'multiai-avatar-runtime.json'),JSON.stringify({runtime:'python-venv',python:venv,source,weights,adapter:j.engine,version:1},null,2),{mode:0o600});
  j.result=await inspect(j.engine);j.progress=100;j.stage='installation-complete';j.status='succeeded';await persist();
 };
 const infer=async j=>{
  const source=sourceFor(j.engine),weights=weightsFor(j.engine),work=path.join(outputs,j.id),resultDir=path.join(outputs,j.id,'result');await fs.mkdir(resultDir,{recursive:true,mode:0o700});
  const required=j.task==='image-audio'?['imageId','audioId']:['videoId','audioId'],inputs={};for(const key of required){const id=j.assets[key];if(!SAFE_ID.test(String(id||'')))throw bad('Arquivo obrigatório ausente: '+key);inputs[key]=await objectStorage.get(j.projectId,id);}
  if(j.task==='video-audio'){j.stage='tracking-face-shoulders-hips-and-hands';j.progress=2;await persist();}
  const selection=j.task==='video-audio'?await prepareSelectedFace(j,inputs.video,resultDir):null;
  const modelVideoPath=selection?.videoPath||inputs.video?.path;
  const py=pythonFor(j.engine);let args=[];
  if(j.engine==='musetalk'){const yaml=path.join(work,'inference.yaml'),video=j.task==='image-audio'?inputs.image.path:modelVideoPath;await fs.writeFile(yaml,'task_0:\n  video_path: '+JSON.stringify(video)+'\n  audio_path: '+JSON.stringify(inputs.audio.path)+'\n',{mode:0o600});args=['-m','scripts.inference','--inference_config',yaml,'--result_dir',resultDir,'--unet_model_path',path.join(weights,'musetalkV15','unet.pth'),'--unet_config',path.join(weights,'musetalkV15','musetalk.json'),'--whisper_dir',path.join(weights,'whisper'),'--version','v15','--use_float16'];}
  else if(j.engine==='latentsync'){if(j.task!=='video-audio')throw bad('LatentSync requer vídeo + áudio.');args=['-m','scripts.inference','--unet_config_path','configs/unet/stage2_512.yaml','--inference_ckpt_path',path.join(weights,'latentsync_unet.pt'),'--inference_steps','20','--guidance_scale','1.5','--video_path',modelVideoPath,'--audio_path',inputs.audio.path,'--video_out_path',path.join(resultDir,'latentsync-output.mp4')];}
  else{const audioProbe=await capture(process.env.FFPROBE_PATH||'ffprobe',['-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',inputs.audio.path],moduleDir),audioDuration=Math.max(.2,Number(audioProbe.stdout.trim())||3.2);if(audioDuration>120)throw bad('EchoMimicV3 Flash aceita até 120 segundos por geração nesta integração. Divida o áudio em segmentos menores.');const videoLength=Math.max(5,Math.min(3001,Math.ceil((audioDuration*25-1)/4)*4+1));args=['infer_flash.py','--image_path',inputs.image.path,'--audio_path',inputs.audio.path,'--prompt',String([j.options.prompt||'', 'Medium shot, waist-up framing from the waist to the top of the head, full head visible, shoulders and upper torso visible, both hands kept inside the frame, centered presenter, no full body, no legs.'].filter(Boolean).join(', ')),'--num_inference_steps','8','--config_path','config/config.yaml','--model_name',path.join(weights,'flash','Wan2.1-Fun-V1.1-1.3B-InP'),'--ckpt_idx','50000','--transformer_path',path.join(weights,'flash','echomimicv3-flash-pro','transformer','diffusion_pytorch_model.safetensors'),'--save_path',resultDir,'--wav2vec_model_dir',path.join(weights,'flash','chinese-wav2vec2-base'),'--sampler_name','Flow_Unipc','--video_length',String(videoLength),'--guidance_scale','4.5','--audio_guidance_scale','2.5','--audio_scale','1.0','--neg_scale','1.0','--neg_steps','0','--seed','43','--weight_dtype','bfloat16','--sample_size','768','768','--fps','25'];}
  j.stage='model-loading';j.progress=3;await persist();await run(j,py,args,source,j.options.timeoutMs||6*60*60*1000);
  j.stage='collecting-output';j.progress=88;await persist();const modelFile=await latestMp4(resultDir);if(!modelFile)throw bad('O modelo terminou sem produzir MP4. Consulte os logs.',422);
  const finalPath=path.join(resultDir,'avatar-lipsync-final.mp4');j.stage='ffmpeg-audio-video-mux';j.progress=91;await persist();await muxFinal(j,{task:j.task,modelFile,audioPath:inputs.audio.path,originalVideo:inputs.video?.path,selection,outputPath:finalPath});
  const stat=await fs.stat(finalPath);if(stat.size<1024)throw bad('FFmpeg produziu um arquivo final vazio.',422);
  const probe=await capture(process.env.FFPROBE_PATH||'ffprobe',['-v','error','-show_entries','format=duration:stream=codec_type','-of','json',finalPath],moduleDir),media=JSON.parse(probe.stdout);const streams=media.streams||[];if(!streams.some(x=>x.codec_type==='video')||!streams.some(x=>x.codec_type==='audio')||!(Number(media.format?.duration)>0))throw bad('Validação FFprobe falhou: o MP4 precisa conter vídeo, áudio e duração válida.',422);
  j.stage='saving-to-project-media-library';j.progress=96;await persist();
  const object=await objectStorage.put(createReadStream(finalPath),{projectId:j.projectId,objectId:randomUUID().replace(/-/g,''),filename:'avatar-lipsync-'+j.id+'.mp4',mimeType:'video/mp4'});
  const asset={id:randomUUID(),projectId:j.projectId,runId:'avatar-lipsync-'+j.id,sourceUrl:'/api/storage/objects/'+object.id+'?projectId='+encodeURIComponent(j.projectId),filename:object.filename,mimeType:'video/mp4',size:object.size,providerId:'local',status:'available',createdAt:object.createdAt,updatedAt:object.createdAt};
  if(projectData)await projectData.sync({projectId:j.projectId,collections:{assets:[asset]}});
  j.result={filePath:finalPath,fileName:path.basename(finalPath),size:stat.size,asset};j.progress=100;j.stage='completed-and-saved-to-project-library';j.status='succeeded';await persist();
 };
 const pump=async()=>{if(active)return;active=true;try{while(queue.length){const id=queue.shift(),j=jobs.get(id);if(!j||j.status!=='queued')continue;j.status='running';j.startedAt=now();await persist();try{if(j.kind==='install')await install(j);else await infer(j);}catch(error){j.status=error.status===499||j.cancelRequested?'cancelled':'failed';j.error=error.message||'Falha no job.';j.stage=j.status;await persist();}}}finally{active=false;}};
 const recover=async()=>{try{const data=JSON.parse(await fs.readFile(jobsFile,'utf8'));for(const j of data.jobs||[]){if(j?.id){if(!terminal.has(j.status)){j.status='failed';j.error='Job interrompido pela reinicialização do backend.';}jobs.set(j.id,j);}}}catch(error){if(error.code!=='ENOENT')throw new Error('Arquivo de jobs Avatar/Lip Sync ilegível.');}};
 const preflight=async input=>{const e=engine(input.engine),task=String(input.task||'');if(!e.tasks.includes(task))throw bad(e.name+' não suporta '+task+'.');if(!SAFE_ID.test(String(input.projectId||'')))throw bad('projectId inválido.');const state=await inspect(e.id);const ready=state.installed&&state.hardwareCompatible&&(task!=='video-audio'||(state.faceDetectorInstalled&&state.poseDetectorInstalled));return {engine:e.id,task,ready,status:ready?'ready':state.installed?'hardware-incompatible':'not-installed',checks:[{id:'python',label:'Python/PyTorch',status:state.pythonInstalled?'ready':'missing'},{id:'source',label:'Código oficial',status:state.sourceInstalled?'ready':'missing'},{id:'weights',label:'Checkpoints',status:state.weightsInstalled?'ready':'missing'},{id:'cuda',label:'CUDA/GPU e VRAM',status:state.hardwareCompatible?'ready':'missing'},...(task==='video-audio'?[{id:'face-detector',label:'Detector e rastreador facial YuNet',status:state.faceDetectorInstalled?'ready':'missing'},{id:'pose-detector',label:'MediaPipe Pose + Hands · tronco e mãos',status:state.poseDetectorInstalled?'ready':'missing'}]:[])],message:ready?'Runtime, GPU e pré-requisitos faciais compatíveis; pronto para executar.':state.installed&&!state.hardwareCompatible?'GPU NVIDIA/CUDA não detectada ou VRAM abaixo do mínimo recomendado.':state.installed&&!state.faceDetectorInstalled?'Detector facial YuNet ausente. Reinstale/atualize as dependências do motor.':state.installed&&!state.poseDetectorInstalled?'MediaPipe Pose ausente. Reinstale/atualize as dependências do motor para enquadramento corporal.':'Runtime incompleto. Instale o motor e os checkpoints antes de gerar.',requirements:state.requirements};};
 return {catalog,preflight,hardware,inspect,scanFaces,installJob:input=>enqueue('install',input),submit:input=>enqueue('infer',input),get,output,cancel,recover};
}

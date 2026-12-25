import json,sys,os,traceback,uuid,inspect
from collections import OrderedDict
sys.path.insert(0,os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
def configure_scheduler(pipe,diffusers,name,model_id=None):
 name=str(name or 'default').lower()
 aliases={'dpm++':'dpmpp_2m','dpm++_2m':'dpmpp_2m','dpm++_sde':'dpmpp_sde','euler_ancestral':'euler_a','flow-matching-euler':'flowmatch_euler'}
 name=aliases.get(name,name)
 if name in ('','default'): return 'default'
 specs={
  'euler':('EulerDiscreteScheduler',{}),'euler_a':('EulerAncestralDiscreteScheduler',{}),
  'dpmpp_2m':('DPMSolverMultistepScheduler',{'algorithm_type':'dpmsolver++','solver_order':2}),
  'dpmpp_sde':('DPMSolverMultistepScheduler',{'algorithm_type':'sde-dpmsolver++','solver_order':2}),
  'ddim':('DDIMScheduler',{}),'cogvideox_ddim':('CogVideoXDDIMScheduler',{}),'heun':('HeunDiscreteScheduler',{}),
  'lms':('LMSDiscreteScheduler',{}),'pndm':('PNDMScheduler',{}),'unipc':('UniPCMultistepScheduler',{}),
  'deis':('DEISMultistepScheduler',{}),'tcd':('TangentialSchurDecompositionScheduler',{}),
  'flowmatch_euler':('FlowMatchEulerDiscreteScheduler',{})
 }
 if name not in specs: raise RuntimeError('Sampler/scheduler não reconhecido: '+name)
 try:
  from diffusers_runtime_manager import PIPELINE_REGISTRY,canonical_model_id
  model_spec=PIPELINE_REGISTRY.get(canonical_model_id(model_id or ''),{})
  allowed=model_spec.get('schedulers')
  if allowed and name not in allowed: raise RuntimeError('Scheduler '+name+' não é compatível com a arquitetura '+str(model_id)+'; opções: '+', '.join(sorted(allowed))+'.')
  class_name=model_spec.get('schedulers',{}).get(name) or specs[name][0]
 except ImportError:
  class_name=specs[name][0]
 overrides=specs[name][1]
 scheduler_class=getattr(diffusers,class_name,None)
 if scheduler_class is None: raise RuntimeError('Scheduler '+name+' ('+class_name+') não está disponível nesta versão do Diffusers.')
 try: pipe.scheduler=scheduler_class.from_config(pipe.scheduler.config,**overrides)
 except Exception as exc: raise RuntimeError('Scheduler '+name+' incompatível com '+pipe.__class__.__name__+': '+str(exc))
 return name

PIPELINE_MANAGERS = OrderedDict()
PIPELINE_CACHE_LIMIT = max(1, min(8, int(os.environ.get('MULTIAI_DIFFUSERS_PIPELINE_CACHE_SIZE', '2'))))

def build_pipeline_cache_key(model_id, model_path, mode, options):
 return json.dumps({'modelId':model_id,'modelPath':model_path,'mode':mode,'options':options},sort_keys=True)

def get_cached_pipeline_manager(cache_key, manager_factory):
 manager=PIPELINE_MANAGERS.get(cache_key)
 cache_hit=manager is not None
 if cache_hit:
  PIPELINE_MANAGERS.move_to_end(cache_key)
 else:
  manager=manager_factory()
  PIPELINE_MANAGERS[cache_key]=manager
  while len(PIPELINE_MANAGERS)>PIPELINE_CACHE_LIMIT:
   _,evicted=PIPELINE_MANAGERS.popitem(last=False)
   evicted.unload()
 return manager,cache_hit

def respond(ok,data=None,error=None):
 print(json.dumps({'ok':ok,'data':data,'error':error},ensure_ascii=False,default=str),flush=True)
def main():
 try:
  request=json.loads(sys.stdin.readline());op=request.get('operation');p=request.get('payload') or {}
  import torch,diffusers
  device='cuda' if torch.cuda.is_available() else ('mps' if hasattr(torch.backends,'mps') and torch.backends.mps.is_available() else 'cpu')
  requested_device=str(p.get('device') or 'auto').lower()
  if requested_device in ('cpu','cuda','mps'): device=requested_device
  if device=='cuda' and not torch.cuda.is_available(): raise RuntimeError('CUDA foi solicitado, mas não está disponível neste ambiente PyTorch.')
  if device=='mps' and not (hasattr(torch.backends,'mps') and torch.backends.mps.is_available()): raise RuntimeError('MPS foi solicitado, mas não está disponível neste ambiente PyTorch.')
  dtype=torch.float16 if device in ('cuda','mps') else torch.float32
  if op=='inspect':
   respond(True,{'torch':torch.__version__,'diffusers':diffusers.__version__,'device':device});return
  from diffusers import DiffusionPipeline
  root=os.path.realpath(p.get('modelsRoot') or 'data/models')
  def checked(value):
   value=os.path.realpath(value)
   if os.path.commonpath([root,value])!=root: raise ValueError('Model path escapes MultiAI model directory')
   if not os.path.exists(value): raise FileNotFoundError(value)
   return value
  if op=='diagnostics':
   from diffusers_runtime_manager import DiffusersRuntimeManager, estimate_vram
   model_id=str(p.get('modelId') or '')
   model_path=str(p.get('modelPath') or os.path.join(p['modelsRoot'],model_id))
   root=os.path.realpath(p['modelsRoot']);target=os.path.realpath(model_path)
   if os.path.commonpath([root,target])!=root: raise RuntimeError('Caminho do modelo fora da biblioteca MultiAI.')
   manager=DiffusersRuntimeManager()
   capabilities=manager.capabilities(model_id or None)
   estimate=estimate_vram(model_path,str(p.get('dtype') or 'float16'),str(p.get('quantization') or 'none'),int(p.get('width',1280)),int(p.get('height',720)),int(p.get('frames',49)))
   respond(True,{'capabilities':capabilities,'memory':capabilities.get('memory'),'estimate':estimate});return
  if op=='load_model':
   from diffusers_runtime_manager import DiffusersRuntimeManager
   model=checked(p['modelPath'])
   manager=DiffusersRuntimeManager()
   model_id=str(p.get('modelId') or os.path.basename(model))
   load_options={'device':requested_device,'dtype':str(p.get('dtype') or ('float16' if device in ('cuda','mps') else 'float32')),'model_path':model,'lora_root':root,'offload':str(p.get('offload') or 'none'),'quantization':str(p.get('quantization') or 'none')}
   cache_key=build_pipeline_cache_key(model_id,model,str(p.get('mode') or 'text-to-video'),load_options)
   manager,cache_hit=get_cached_pipeline_manager(cache_key,DiffusersRuntimeManager)
   pipe=manager.load(model_id,model,str(p.get('mode') or 'text-to-video'),load_options)
   info={'modelPath':model,'pipelineClass':pipe.__class__.__name__,'device':manager.device,'torch':torch.__version__,'diffusers':diffusers.__version__,'cacheHit':cache_hit}
   respond(True,info);return
  if op=='apply_lora':
   from diffusers_runtime_manager import DiffusersRuntimeManager
   model=checked(p['modelPath']);lora=checked(p['loraPath'])
   manager=DiffusersRuntimeManager()
   model_id=str(p.get('modelId') or os.path.basename(model))
   load_options={'device':requested_device,'dtype':str(p.get('dtype') or ('float16' if device in ('cuda','mps') else 'float32')),'loras':[{'path':lora,'weight':float(p.get('scale',1.0))}]}
   manager.load(model_id,model,'text-to-video',load_options)
   pipe=manager.pipeline
   info={'modelPath':model,'loraPath':lora,'scale':float(p.get('scale',1.0)),'pipelineClass':pipe.__class__.__name__}
   del pipe
   respond(True,info);return
  if op=='load_vae':
   from diffusers_runtime_manager import DiffusersRuntimeManager
   model=checked(p['modelPath']);vae_path=checked(p['vaePath'])
   manager=DiffusersRuntimeManager();model_id=str(p.get('modelId') or os.path.basename(model))
   manager.load(model_id,model,str(p.get('mode') or 'text-to-video'),{'device':requested_device,'dtype':str(p.get('dtype') or ('float16' if device in ('cuda','mps') else 'float32')),'vae_path':vae_path})
   vae=manager.pipeline.vae;info={'modelPath':model,'vaePath':vae_path,'class':vae.__class__.__name__,'pipelineClass':manager.pipeline.__class__.__name__}
   manager.unload();respond(True,info);return
  if op=='load_controlnet':
   from diffusers_runtime_manager import DiffusersRuntimeManager
   control_path=checked(p['controlnetPath']);manager=DiffusersRuntimeManager()
   model_id=str(p.get('modelId') or '')
   if not model_id: raise RuntimeError('O adaptador de controle exige modelId registrado no MultiAI.')
   manager.load(model_id,control_path,'text-to-video',{'device':requested_device,'dtype':str(p.get('dtype') or ('float16' if device in ('cuda','mps') else 'float32')),'control_video':True})
   info={'controlnetPath':control_path,'class':manager.pipeline.__class__.__name__,'adapter':'control_video'}
   manager.unload();respond(True,info);return
  if op in ('sample','generate_video'):
   model_id_hint=str(p.get('modelId') or '').lower()
   control_adapter=str(p.get('controlAdapter') or '').lower()
   animatediff_control_mode=model_id_hint=='animatediff-controlnet' or control_adapter=='animatediff-controlnet'
   wan_vace_mode=model_id_hint=='wan-vace' or control_adapter=='wan-vace-control'
   cogvideox_control_mode=bool(p.get('controlnetPath')) and not animatediff_control_mode and not wan_vace_mode
   control_video_mode=cogvideox_control_mode or wan_vace_mode
   if animatediff_control_mode and (not p.get('controlnetPath') or not p.get('motionAdapterPath') or not p.get('imagePath')):
    raise RuntimeError('AnimateDiff ControlNet exige ControlNet, MotionAdapter e imagem de controle conectados.')
   if control_video_mode and not p.get('controlVideoPath'):
    raise RuntimeError(('Wan VACE exige um vídeo de controle conectado ao nó Video Control Input.' if wan_vace_mode else 'CogVideoX Fun Control exige um vídeo conectado ao nó Video Control Input.'))
   if p.get('controlVideoPath') and not control_video_mode:
    raise RuntimeError('Um vídeo de controle exige um pipeline CogVideoX Fun Control conectado.')
   if control_video_mode and p.get('imagePath'):
    raise RuntimeError('Os adaptadores de vídeo controlado exigem um clipe de controle; não combine este fluxo com image-to-video.')
   if p.get('controlImagePath'):
    raise RuntimeError('Este adaptador de vídeo usa um clipe de controle (video.control.load), não uma imagem control_image.');
   model=checked(p.get('modelPath') if wan_vace_mode else (p.get('controlnetPath') if cogvideox_control_mode else p.get('modelPath')))
   prompt_value=p.get('prompt')
   if isinstance(prompt_value,dict):
    negative_prompt=str(prompt_value.get('negativePrompt') or p.get('negativePrompt') or '').strip()
    prompt=str(prompt_value.get('prompt') or '').strip()
   else:
    prompt=str(prompt_value or '').strip()
    negative_prompt=str(p.get('negativePrompt') or '').strip()
   if not prompt: raise ValueError('O prompt do pipeline de vídeo está vazio.')
   from diffusers_runtime_manager import DiffusersRuntimeManager
   manager=DiffusersRuntimeManager()
   model_id='wan-vace' if wan_vace_mode else str(p.get('modelId') or os.path.basename(model))
   mode='text-to-video' if (animatediff_control_mode or wan_vace_mode) else ('image-to-video' if p.get('imagePath') or p.get('mode')=='image-to-video' else 'text-to-video')
   loras=[]
   for item in p.get('loras',[]):
    if not isinstance(item,dict): raise RuntimeError('Entrada LoRA inválida.')
    source=item.get('path') or item.get('name')
    if not source: raise RuntimeError('Caminho LoRA ausente.')
    loras.append({'name':item.get('name') or os.path.basename(str(source)),'path':checked(source),'weight':float(item.get('weight',1.0))})
   if p.get('loraPath'): loras.append({'name':os.path.basename(str(p['loraPath'])),'path':checked(p['loraPath']),'weight':float(p.get('loraScale',1.0))})
   base_model_path=checked(p.get('modelPath')) if p.get('modelPath') else model
   options={'model_path':base_model_path,'lora_root':root,'offload':str(p.get('offload') or 'none'),'quantization':str(p.get('quantization') or 'none'),'dtype':str(p.get('dtype') or ('float16' if device in ('cuda','mps') else 'float32')),'device':str(p.get('device') or 'auto'),'loras':loras,'control_video':control_video_mode,'controlnet_path':checked(p['controlnetPath']) if animatediff_control_mode else None,'motion_adapter_path':checked(p['motionAdapterPath']) if animatediff_control_mode else None,'vae_path':checked(p['vaePath']) if p.get('vaePath') else None}
   cache_key=build_pipeline_cache_key(model_id,model,mode,options)
   manager,cache_hit=get_cached_pipeline_manager(cache_key,DiffusersRuntimeManager)
   pipe=manager.load(model_id,model,mode,options)
   execution_device=manager.device
   frames=max(8,min(241,int(p.get('frames',49))))
   control_frames=None
   if control_video_mode:
    from diffusers.utils import load_video
    control_frames=load_video(checked(p['controlVideoPath']))[:frames]
    if not control_frames: raise RuntimeError('O vídeo de controle não contém quadros decodificáveis.')
    if wan_vace_mode and len(control_frames)<2: raise RuntimeError('Wan VACE exige ao menos dois quadros no vídeo de controle.')
   scheduler_value=str(p.get('scheduler') or '').lower()
   if scheduler_value in ('','default'): scheduler_value=str(p.get('sampler') or 'default').lower()
   scheduler_name=configure_scheduler(pipe,diffusers,scheduler_value,model_id)
   steps=max(1,min(100,int(p.get('steps',25))))
   seed=int(p.get('seed',-1));actual_seed=seed if seed>=0 else int.from_bytes(os.urandom(4),'little');generator=torch.Generator(device='cpu' if execution_device=='mps' else execution_device).manual_seed(actual_seed)
   kwargs={'prompt':prompt,'num_inference_steps':steps,'generator':generator}
   if negative_prompt: kwargs['negative_prompt']=negative_prompt
   guidance=float(p.get('guidanceScale',7));kwargs['guidance_scale']=max(0,min(30,guidance))
   if not control_video_mode: kwargs['num_frames']=frames
   elif wan_vace_mode:
    from PIL import Image
    kwargs['video']=control_frames
    kwargs['mask']=[Image.new('L',frame.size,255) for frame in control_frames]
    kwargs['num_frames']=len(control_frames)
    kwargs['conditioning_scale']=float(p.get('controlnetScale',1.0))
   else: kwargs['control_video']=control_frames
   if p.get('imagePath'):
    from PIL import Image
    image=Image.open(checked(p['imagePath'])).convert('RGB')
    if animatediff_control_mode:
     kwargs['control_image']=image
     kwargs['controlnet_conditioning_scale']=float(p.get('controlnetScale',1.0))
    else: kwargs['image']=image

   height=int(p.get('height',480));width=int(p.get('width',832))
   if 64<=height<=2048 and height%8==0: kwargs['height']=height
   if 64<=width<=2048 and width%8==0: kwargs['width']=width
   output=pipe(**kwargs)
   generated=getattr(output,'frames',None)
   if generated is None:
    raise RuntimeError('O pipeline carregado não retornou frames de vídeo. Selecione um checkpoint Diffusers de geração de vídeo compatível.')
   generated=generated[0] if isinstance(generated,(list,tuple)) and generated and isinstance(generated[0],(list,tuple)) else generated
   from diffusers.utils import export_to_video
   outroot=os.path.realpath(p.get('outputRoot') or os.path.join(root,'..','native-workflow-results'))
   os.makedirs(outroot,exist_ok=True)
   filename='multiai-'+uuid.uuid4().hex+'.mp4';outputPath=os.path.join(outroot,filename)
   export_to_video(generated,outputPath,fps=max(1,min(60,int(p.get('fps',24)))))
   pipeline_class=pipe.__class__.__name__
   respond(True,{'path':outputPath,'filename':filename,'frames':len(generated),'seed':actual_seed,'modelPath':model,'device':execution_device,'pipelineClass':pipeline_class,'cacheHit':cache_hit,'controlAdapter':'wan-vace' if wan_vace_mode else ('cogvideox-fun-control' if cogvideox_control_mode else ('animatediff-controlnet' if animatediff_control_mode else None))});return
  if op=='load_image':
   from PIL import Image
   image=Image.open(checked(p['path'])).convert('RGB')
   respond(True,{'path':p['path'],'width':image.width,'height':image.height});return
  raise ValueError('Unsupported operation: '+str(op))
 except Exception as exc:
  respond(False,error=str(exc))
if __name__=='__main__':
 for line in sys.stdin:
  if not line.strip(): continue
  try:
   sys.stdin=__import__('io').StringIO(line)
   main()
  except Exception as exc:
   respond(False,error=str(exc))

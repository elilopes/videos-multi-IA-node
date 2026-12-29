import json,sys,os,traceback,uuid,inspect
from collections import OrderedDict
sys.path.insert(0,os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
def configure_scheduler(pipe,diffusers,name,model_id=None):
 name=str(name or 'default').lower()
 aliases={'dpm++':'dpmpp_2m','dpm++_2m':'dpmpp_2m','dpm++_sde':'dpmpp_sde','euler_ancestral':'euler_a','flow-matching-euler':'flowmatch_euler','cogvideox_ddim':'ddim'}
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
 evicted_keys=[]
 manager=PIPELINE_MANAGERS.get(cache_key)
 cache_hit=manager is not None
 if cache_hit:
  PIPELINE_MANAGERS.move_to_end(cache_key)
 else:
  manager=manager_factory()
  PIPELINE_MANAGERS[cache_key]=manager
  while len(PIPELINE_MANAGERS)>PIPELINE_CACHE_LIMIT:
   evicted_key,evicted=PIPELINE_MANAGERS.popitem(last=False)
   try: evicted.unload()
   except Exception: pass
   evicted_keys.append(evicted_key)
 return manager,cache_hit,evicted_keys

def verify_file_sha256(file_path, expected_sha256):
 import hashlib,re
 expected=str(expected_sha256 or '').strip().lower()
 if not expected: return None
 if not re.fullmatch(r'[a-f0-9]{64}',expected): raise RuntimeError('Hash SHA-256 esperado inválido para '+os.path.basename(file_path))
 digest=hashlib.sha256()
 with open(file_path,'rb') as handle:
  for chunk in iter(lambda: handle.read(1024*1024), b''): digest.update(chunk)
 actual=digest.hexdigest()
 if actual!=expected: raise RuntimeError('Integridade SHA-256 inválida para '+os.path.basename(file_path)+'.')
 return actual

def encode_weighted_prompt(pipe,segments,negative_prompt,device,do_cfg=True):
 if not hasattr(pipe,'encode_prompt'): raise RuntimeError('Este pipeline não expõe encode_prompt para condicionamento textual ponderado.')
 call_parameters=set(inspect.signature(pipe.__call__).parameters)
 if 'prompt_embeds' not in call_parameters: raise RuntimeError('Este pipeline não aceita prompt_embeds; condicionamento ponderado não está disponível para esta arquitetura/versão.')
 if do_cfg and 'negative_prompt_embeds' not in call_parameters: raise RuntimeError('Este pipeline não aceita negative_prompt_embeds para guidance com condicionamento ponderado.')
 if not isinstance(segments,list) or not segments: raise RuntimeError('Condicionamento ponderado exige ao menos um segmento de texto.')
 signature=inspect.signature(pipe.encode_prompt);accepted=set(signature.parameters);positive_items=[];negative_items=[]
 for item in segments:
  if not isinstance(item,dict) or not str(item.get('text') or '').strip(): raise RuntimeError('Segmento de condicionamento inválido.')
  weight=float(item.get('weight',1.0))
  if not 0.0<=weight<=2.0: raise RuntimeError('Peso de condicionamento deve ficar entre 0 e 2.')
  values={'prompt':str(item['text']),'device':device,'num_videos_per_prompt':1,'do_classifier_free_guidance':bool(do_cfg),'negative_prompt':negative_prompt or None}
  encoded=pipe.encode_prompt(**{key:value for key,value in values.items() if key in accepted})
  if isinstance(encoded,dict): positive=encoded.get('prompt_embeds');negative=encoded.get('negative_prompt_embeds')
  elif isinstance(encoded,(tuple,list)): positive=encoded[0] if encoded else None;negative=encoded[1] if len(encoded)>1 else None
  else: positive=encoded;negative=None
  if positive is None: raise RuntimeError('encode_prompt não retornou prompt_embeds.')
  positive_items.append((positive,weight))
  if do_cfg:
   if negative is None: raise RuntimeError('encode_prompt não retornou negative_prompt_embeds para todos os segmentos ponderados.')
   negative_items.append((negative,weight))
 def weighted_average(items,label):
  total=sum(weight for _,weight in items)
  if total<=0: raise RuntimeError('A soma dos pesos de '+label+' não pode ser zero.')
  shape=getattr(items[0][0],'shape',None)
  if any(getattr(tensor,'shape',None)!=shape for tensor,_ in items):
   raise RuntimeError('Os embeddings de '+label+' possuem dimensões incompatíveis entre segmentos.')
  result=items[0][0]*items[0][1]
  for tensor,weight in items[1:]: result=result+(tensor*weight)
  return result/total
 positive=weighted_average(positive_items,'condicionamento positivo')
 negative=weighted_average(negative_items,'condicionamento negativo') if do_cfg else None
 return positive,negative

def respond(ok,data=None,error=None):
 print(json.dumps({'ok':ok,'data':data,'error':error},ensure_ascii=False,default=str),flush=True)
def main(raw_line=None):
 try:
  line=raw_line if raw_line is not None else sys.stdin.readline()
  request=json.loads(line);op=request.get('operation');p=request.get('payload') or {}
  if op=='unload':
   target_key=p.get('cacheKey')
   target_path=str(os.path.realpath(p['modelPath'])) if p.get('modelPath') else None
   removed=[]
   for key in list(PIPELINE_MANAGERS.keys()):
    mgr=PIPELINE_MANAGERS.get(key)
    matches=(target_key and key==target_key) or (target_path and mgr is not None and os.path.realpath(str(mgr.model_path or ''))==target_path) or (not target_key and not target_path)
    if matches:
     PIPELINE_MANAGERS.pop(key,None)
     try: mgr.unload()
     except Exception: pass
     removed.append(key)
   memory=None
   try:
    import torch
    from diffusers_runtime_manager import memory_snapshot
    memory=memory_snapshot(torch)
   except Exception:
    pass
   respond(True,{'unloaded':len(removed),'unloadedCacheKeys':removed,'resident':len(PIPELINE_MANAGERS),'memory':memory});return
  import torch,diffusers
  device='cuda' if torch.cuda.is_available() else ('mps' if hasattr(torch.backends,'mps') and torch.backends.mps.is_available() else 'cpu')
  requested_device=str(p.get('device') or 'auto').lower()
  if requested_device in ('cpu','cuda','mps'): device=requested_device
  if device=='cuda' and not torch.cuda.is_available(): raise RuntimeError('CUDA foi solicitado, mas não está disponível neste ambiente PyTorch.')
  if device=='mps' and not (hasattr(torch.backends,'mps') and torch.backends.mps.is_available()): raise RuntimeError('MPS foi solicitado, mas não está disponível neste ambiente PyTorch.')
  dtype=torch.float16 if device in ('cuda','mps') else torch.float32
  if op=='inspect':
   from diffusers_runtime_manager import memory_snapshot
   respond(True,{'torch':torch.__version__,'diffusers':diffusers.__version__,'device':device,'resident':len(PIPELINE_MANAGERS),'cacheKeys':list(PIPELINE_MANAGERS.keys()),'memory':memory_snapshot(torch)});return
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
   extra_paths=[item.get('path') for item in (p.get('loras') or []) if isinstance(item,dict) and item.get('path')]
   for key in ('vaePath','controlnetPath','motionAdapterPath'):
    if p.get(key): extra_paths.append(p[key])
   estimate=estimate_vram(model_path,str(p.get('dtype') or 'float16'),str(p.get('quantization') or 'none'),int(p.get('width',1280)),int(p.get('height',720)),int(p.get('frames',49)),extra_paths=extra_paths)
   respond(True,{'capabilities':capabilities,'memory':capabilities.get('memory'),'estimate':estimate});return
  output_root=os.path.realpath(p.get('outputRoot') or os.path.join(root,'..','native-workflow-results'))
  os.makedirs(output_root,exist_ok=True)
  def checked_media(value):
   target=os.path.realpath(value)
   if not (os.path.commonpath([root,target])==root or os.path.commonpath([output_root,target])==output_root): raise ValueError('Media path escapes MultiAI workspace')
   if not os.path.exists(target): raise FileNotFoundError(target)
   return target
  if op=='inspect_image':
   from PIL import Image
   source=checked_media(p['imagePath'])
   with Image.open(source) as image: respond(True,{'imagePath':source,'width':image.width,'height':image.height,'mode':image.mode,'format':image.format});return
  if op=='transform_image':
   from PIL import Image,ImageOps
   source=checked_media(p['imagePath']);transform=p.get('transform') or {}
   with Image.open(source) as original:
    image=original.convert('RGBA');rotation=int(transform.get('rotation',0))%360
    if rotation not in (0,90,180,270): raise RuntimeError('Rotação deve ser 0, 90, 180 ou 270 graus.')
    if rotation: image=image.rotate(-rotation,expand=True)
    if transform.get('flipHorizontal'): image=ImageOps.mirror(image)
    if transform.get('flipVertical'): image=ImageOps.flip(image)
    crop=transform.get('crop') or {}
    if crop:
     x=max(0,min(99,float(crop.get('x',0))));y=max(0,min(99,float(crop.get('y',0))));w=max(1,min(100-x,float(crop.get('width',100))));h=max(1,min(100-y,float(crop.get('height',100))))
     image=image.crop((int(image.width*x/100),int(image.height*y/100),max(1,int(image.width*(x+w)/100)),max(1,int(image.height*(y+h)/100))))
    width=int(transform.get('width') or image.width);height=int(transform.get('height') or image.height)
    if not 1<=width<=8192 or not 1<=height<=8192: raise RuntimeError('Resolução de imagem fora dos limites.')
    if image.size!=(width,height): image=image.resize((width,height),Image.Resampling.LANCZOS)
    target=os.path.join(output_root,'image-'+uuid.uuid4().hex+'.png');image.save(target,format='PNG')
   respond(True,{'imagePath':target,'width':width,'height':height,'mode':'RGBA','format':'PNG'});return
  if op=='composite_images':
   from PIL import Image
   base_path=checked_media(p['baseImagePath']);layers=p.get('layers')
   if not isinstance(layers,list) or not layers or len(layers)>32: raise RuntimeError('Composição exige de 1 a 32 camadas.')
   with Image.open(base_path) as base_image: canvas=base_image.convert('RGBA')
   for layer in layers:
    with Image.open(checked_media(layer['imagePath'])) as source_image: overlay=source_image.convert('RGBA')
    opacity=float(layer.get('opacity',1))
    if not 0<=opacity<=1: raise RuntimeError('Opacidade deve ficar entre 0 e 1.')
    if opacity<1: overlay.putalpha(overlay.getchannel('A').point(lambda value:int(value*opacity)))
    x=int(layer.get('x',0));y=int(layer.get('y',0))
    if x<0 or y<0 or x>=canvas.width or y>=canvas.height: raise RuntimeError('Posição da camada fora da imagem base.')
    canvas.alpha_composite(overlay,(x,y))
   target=os.path.join(output_root,'composite-'+uuid.uuid4().hex+'.png');canvas.save(target,format='PNG')
   respond(True,{'imagePath':target,'width':canvas.width,'height':canvas.height,'mode':'RGBA','format':'PNG'});return
  if op=='extract_frames':
   from diffusers.utils import load_video
   frames=load_video(checked(p['videoPath']))
   start=max(0,int(p.get('startFrame',0)));end=min(len(frames),int(p.get('endFrame',len(frames))));stride=max(1,min(120,int(p.get('stride',1))))
   selected=frames[start:end:stride]
   if not selected: raise RuntimeError('O intervalo solicitado não contém frames.')
   folder=os.path.join(output_root,'frames-'+uuid.uuid4().hex);os.makedirs(folder,exist_ok=False);paths=[]
   for index,frame in enumerate(selected):
    target=os.path.join(folder,'frame-%06d.png'%index);frame.save(target,format='PNG');paths.append(target)
   respond(True,{'framePaths':paths,'count':len(paths),'sourceStart':start,'stride':stride});return
  if op=='encode_frames':
   from PIL import Image
   from diffusers.utils import export_to_video
   paths=p.get('framePaths')
   if not isinstance(paths,list) or not paths or len(paths)>1000: raise RuntimeError('A sequência deve conter de 1 a 1000 frames.')
   fps=float(p.get('fps',24))
   if not 1<=fps<=120: raise RuntimeError('FPS deve estar entre 1 e 120.')
   frames=[Image.open(checked_media(source)).convert('RGB') for source in paths]
   filename='frames-'+uuid.uuid4().hex+'.mp4';target=os.path.join(output_root,filename)
   export_to_video(frames,target,fps=fps)
   if not os.path.isfile(target) or os.path.getsize(target)<1024: raise RuntimeError('A codificação da sequência de frames não produziu um vídeo válido.')
   respond(True,{'path':target,'frames':len(frames),'fps':fps,'sizeBytes':os.path.getsize(target)});return
  if op=='transform_frames':
   from PIL import Image,ImageOps
   paths=p.get('framePaths')
   if not isinstance(paths,list) or not paths or len(paths)>1000: raise RuntimeError('A sequência deve conter de 1 a 1000 frames.')
   transform=p.get('transform') or {};folder=os.path.join(output_root,'transformed-'+uuid.uuid4().hex);os.makedirs(folder,exist_ok=False);result=[]
   for index,source in enumerate(paths):
    frame=Image.open(checked_media(source)).convert('RGBA');rotation=int(transform.get('rotation',0))%360
    if rotation not in (0,90,180,270): raise RuntimeError('Rotação de frame deve ser 0, 90, 180 ou 270 graus.')
    if rotation: frame=frame.rotate(-rotation,expand=True)
    if transform.get('flipHorizontal'): frame=ImageOps.mirror(frame)
    if transform.get('flipVertical'): frame=ImageOps.flip(frame)
    crop=transform.get('crop') or {}
    if crop:
     x=max(0,min(99,float(crop.get('x',0))));y=max(0,min(99,float(crop.get('y',0))));w=max(1,min(100-x,float(crop.get('width',100))));h=max(1,min(100-y,float(crop.get('height',100))))
     frame=frame.crop((int(frame.width*x/100),int(frame.height*y/100),max(1,int(frame.width*(x+w)/100)),max(1,int(frame.height*(y+h)/100))))
    width=int(transform.get('width') or frame.width);height=int(transform.get('height') or frame.height)
    if not 1<=width<=8192 or not 1<=height<=8192: raise RuntimeError('Resolução de frame fora dos limites.')
    if width!=frame.width or height!=frame.height: frame=frame.resize((width,height),Image.Resampling.LANCZOS)
    target=os.path.join(folder,'frame-%06d.png'%index);frame.save(target,format='PNG');result.append(target)
   respond(True,{'framePaths':result,'count':len(result),'width':width,'height':height});return
  if op=='combine_masks':
   from PIL import Image,ImageChops,ImageOps,ImageFilter
   paths=p.get('maskPaths')
   if not isinstance(paths,list) or not paths or len(paths)>64: raise RuntimeError('A composição exige de 1 a 64 máscaras.')
   operation=str(p.get('operation') or 'union').lower()
   if operation not in ('union','intersect','subtract','xor','invert'): raise RuntimeError('Operação de máscara desconhecida.')
   if operation=='invert' and len(paths)!=1: raise RuntimeError('A inversão exige exatamente uma máscara de entrada.')
   images=[Image.open(checked_media(source)).convert('L') for source in paths];size=images[0].size;images=[image.resize(size,Image.Resampling.LANCZOS) for image in images];result=images[0]
   for image in images[1:]:
    if operation=='union': result=ImageChops.lighter(result,image)
    elif operation=='intersect': result=ImageChops.darker(result,image)
    elif operation=='subtract': result=ImageChops.subtract(result,image)
    elif operation=='xor': result=ImageChops.difference(result,image)
   if operation=='invert': result=ImageOps.invert(result)
   threshold=p.get('threshold')
   if threshold is not None: result=result.point(lambda value:255 if value>=int(threshold) else 0)
   feather=float(p.get('feather',0))
   if not 0<=feather<=64: raise RuntimeError('Feather da máscara deve ficar entre 0 e 64 pixels.')
   if feather: result=result.filter(ImageFilter.GaussianBlur(feather))
   target=os.path.join(output_root,'mask-'+uuid.uuid4().hex+'.png');result.save(target,format='PNG')
   respond(True,{'maskPath':target,'width':size[0],'height':size[1],'operation':operation});return
  if op=='load_model':
   from diffusers_runtime_manager import DiffusersRuntimeManager, memory_snapshot
   model=checked(p['modelPath'])
   model_id=str(p.get('modelId') or os.path.basename(model))
   load_options={'device':requested_device,'dtype':str(p.get('dtype') or ('float16' if device in ('cuda','mps') else 'float32')),'model_path':model,'lora_root':root,'offload':str(p.get('offload') or 'none'),'quantization':str(p.get('quantization') or 'none')}
   cache_key=build_pipeline_cache_key(model_id,model,str(p.get('mode') or 'text-to-video'),load_options)
   manager,cache_hit,evicted_keys=get_cached_pipeline_manager(cache_key,DiffusersRuntimeManager)
   try:
    pipe=manager.load(model_id,model,str(p.get('mode') or 'text-to-video'),load_options)
   except Exception:
    if not cache_hit:
     PIPELINE_MANAGERS.pop(cache_key,None)
     manager.unload()
    raise
   info={'modelPath':model,'pipelineClass':pipe.__class__.__name__,'device':manager.device,'torch':torch.__version__,'diffusers':diffusers.__version__,'cacheHit':cache_hit,'cacheKey':cache_key,'evictedCacheKeys':evicted_keys,'compatibility':manager.compatibility_report,'memory':memory_snapshot(torch)}
   respond(True,info);return
  if op=='apply_lora':
   from diffusers_runtime_manager import DiffusersRuntimeManager, memory_snapshot
   model=checked(p['modelPath']);lora=checked(p['loraPath'])
   if p.get('expectedSha256') or p.get('sha256'):
    verify_file_sha256(lora,p.get('expectedSha256') or p.get('sha256'))
   manager=DiffusersRuntimeManager()
   model_id=str(p.get('modelId') or os.path.basename(model))
   load_options={'device':requested_device,'dtype':str(p.get('dtype') or ('float16' if device in ('cuda','mps') else 'float32')),'loras':[{'path':lora,'weight':float(p.get('scale',1.0))}]}
   try:
    manager.load(model_id,model,'text-to-video',load_options)
    pipe=manager.pipeline
    info={'modelPath':model,'loraPath':lora,'scale':float(p.get('scale',1.0)),'pipelineClass':pipe.__class__.__name__,'device':manager.device,'memory':memory_snapshot(torch)}
   finally:
    manager.unload()
   respond(True,info);return
  if op=='load_vae':
   from diffusers_runtime_manager import DiffusersRuntimeManager
   model=checked(p['modelPath']);vae_path=checked(p['vaePath'])
   manager=DiffusersRuntimeManager();model_id=str(p.get('modelId') or os.path.basename(model))
   manager.load(model_id,model,str(p.get('mode') or 'text-to-video'),{'device':requested_device,'dtype':str(p.get('dtype') or ('float16' if device in ('cuda','mps') else 'float32')),'vae_path':vae_path})
   vae=manager.pipeline.vae;info={'modelPath':model,'vaePath':vae_path,'class':vae.__class__.__name__,'pipelineClass':manager.pipeline.__class__.__name__}
   manager.unload();respond(True,info);return
  if op=='load_controlnet':
   from diffusers_runtime_manager import DiffusersRuntimeManager,canonical_model_id
   model_id=canonical_model_id(str(p.get('modelId') or ''))
   if model_id!='animatediff-controlnet':
    raise RuntimeError('ControlNetModel é suportado somente pelo adaptador AnimateDiff registrado; CogVideoX Fun e Wan VACE usam adaptadores nativos de vídeo controlado.')
   model=checked(p['modelPath']);control_path=checked(p['controlnetPath']);motion_path=checked(p['motionAdapterPath'])
   manager=DiffusersRuntimeManager()
   manager.load(model_id,model,'text-to-video',{'device':requested_device,'dtype':str(p.get('dtype') or ('float16' if device in ('cuda','mps') else 'float32')),'controlnet_path':control_path,'motion_adapter_path':motion_path,'offload':str(p.get('offload') or 'none'),'quantization':'none','loras':[]})
   info={'modelPath':model,'controlnetPath':control_path,'motionAdapterPath':motion_path,'controlnetClass':manager.pipeline.controlnet.__class__.__name__,'pipelineClass':manager.pipeline.__class__.__name__,'adapter':'animatediff-controlnet','compatibility':manager.compatibility_report}
   manager.unload();respond(True,info);return
  if op in ('sample','generate_video'):
   model_id_hint=str(p.get('modelId') or '').lower()
   control_adapter=str(p.get('controlAdapter') or '').lower()
   animatediff_control_mode=model_id_hint=='animatediff-controlnet' or control_adapter=='animatediff-controlnet'
   wan_vace_mode=model_id_hint=='wan-vace' or control_adapter=='wan-vace-control'
   cogvideox_control_mode=model_id_hint.startswith('cog') and bool(p.get('controlVideoPath')) and not animatediff_control_mode
   control_video_mode=cogvideox_control_mode or wan_vace_mode
   if animatediff_control_mode and (not p.get('controlnetPath') or not p.get('motionAdapterPath') or not p.get('imagePath')):
    raise RuntimeError('AnimateDiff ControlNet exige ControlNet, MotionAdapter e imagem de controle conectados.')
   if control_video_mode and not p.get('controlVideoPath'):
    raise RuntimeError(('Wan VACE exige um vídeo de controle conectado ao nó Video Control Input.' if wan_vace_mode else 'CogVideoX Fun Control exige um vídeo conectado ao nó Video Control Input.'))
   if p.get('controlVideoPath') and not control_video_mode:
    raise RuntimeError('Um vídeo de controle exige um pipeline CogVideoX Fun Control conectado.')
   if control_video_mode and p.get('imagePath'):
    raise RuntimeError('Os adaptadores de vídeo controlado exigem um clipe de controle; não combine este fluxo com image-to-video.')
   if p.get('maskPath') and not wan_vace_mode:
    raise RuntimeError('Máscaras temporais são suportadas somente pelo adaptador Wan VACE; CogVideoX Fun e AnimateDiff não aceitam esta entrada.')
   if p.get('controlImagePath'):
    raise RuntimeError('Este adaptador de vídeo usa um clipe de controle (video.control.load), não uma imagem control_image.');
   model=checked(p.get('modelPath'))
   prompt_value=p.get('prompt')
   if isinstance(prompt_value,dict):
    negative_prompt=str(prompt_value.get('negativePrompt') or p.get('negativePrompt') or '').strip()
    prompt=str(prompt_value.get('prompt') or '').strip()
   else:
    prompt=str(prompt_value or '').strip()
    negative_prompt=str(p.get('negativePrompt') or '').strip()
   if not prompt: raise ValueError('O prompt do pipeline de vídeo está vazio.')
   from diffusers_runtime_manager import DiffusersRuntimeManager, memory_snapshot
   model_id='wan-vace' if wan_vace_mode else str(p.get('modelId') or os.path.basename(model))
   mode='text-to-video' if (animatediff_control_mode or wan_vace_mode) else ('image-to-video' if p.get('imagePath') or p.get('mode')=='image-to-video' else 'text-to-video')
   loras=[]
   for item in p.get('loras',[]):
    if not isinstance(item,dict): raise RuntimeError('Entrada LoRA inválida.')
    source=item.get('path') or item.get('name')
    if not source: raise RuntimeError('Caminho LoRA ausente.')
    checked_lora=checked(source)
    if item.get('expectedSha256') or item.get('sha256'):
     verify_file_sha256(checked_lora,item.get('expectedSha256') or item.get('sha256'))
    loras.append({'name':item.get('name') or os.path.basename(str(source)),'path':checked_lora,'weight':float(item.get('weight',1.0))})
   if p.get('loraPath'):
    checked_single_lora=checked(p['loraPath'])
    if p.get('loraSha256'): verify_file_sha256(checked_single_lora,p['loraSha256'])
    loras.append({'name':os.path.basename(str(p['loraPath'])),'path':checked_single_lora,'weight':float(p.get('loraScale',1.0))})
   base_model_path=checked(p.get('modelPath')) if p.get('modelPath') else model
   options={'model_path':base_model_path,'lora_root':root,'offload':str(p.get('offload') or 'none'),'quantization':str(p.get('quantization') or 'none'),'dtype':str(p.get('dtype') or ('float16' if device in ('cuda','mps') else 'float32')),'device':str(p.get('device') or 'auto'),'loras':loras,'control_video':control_video_mode,'controlnet_path':checked(p['controlnetPath']) if animatediff_control_mode else None,'motion_adapter_path':checked(p['motionAdapterPath']) if animatediff_control_mode else None,'vae_path':checked(p['vaePath']) if p.get('vaePath') else None}
   cache_key=build_pipeline_cache_key(model_id,model,mode,options)
   manager,cache_hit,evicted_keys=get_cached_pipeline_manager(cache_key,DiffusersRuntimeManager)
   try:
    pipe=manager.load(model_id,model,mode,options)
   except Exception:
    if not cache_hit:
     PIPELINE_MANAGERS.pop(cache_key,None)
     manager.unload()
    raise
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
   guidance=float(p.get('guidanceScale',7));kwargs={'prompt':prompt,'num_inference_steps':steps,'generator':generator,'guidance_scale':max(0,min(30,guidance))}
   weighted_segments=p.get('weightedSegments') or (prompt_value.get('weightedSegments') if isinstance(prompt_value,dict) else None)
   if weighted_segments:
    prompt_embeds,negative_embeds=encode_weighted_prompt(pipe,weighted_segments,negative_prompt,execution_device,guidance>1)
    kwargs.pop('prompt',None);kwargs['prompt_embeds']=prompt_embeds
    if negative_embeds is not None: kwargs['negative_prompt_embeds']=negative_embeds
   elif negative_prompt: kwargs['negative_prompt']=negative_prompt
   if not control_video_mode: kwargs['num_frames']=frames
   elif wan_vace_mode:
    from PIL import Image,ImageOps,ImageFilter
    call_parameters=set(inspect.signature(pipe.__call__).parameters)
    required={'video','mask','conditioning_scale','prompt_embeds'}
    missing=required-call_parameters
    if missing: raise RuntimeError('Wan VACE pipeline não implementa o contrato de entrada requerido: '+', '.join(sorted(missing))+'.')
    kwargs['video']=control_frames
    if p.get('maskPath'):
     mask_source=checked_media(p['maskPath'])
     if str(mask_source).lower().endswith(('.mp4','.mov','.mkv','.webm','.avi')): mask_frames=load_video(mask_source)
     else:
      still=Image.open(mask_source).convert('L');mask_frames=[still.copy()]
     if not mask_frames: raise RuntimeError('A máscara não contém frames válidos.')
     if len(mask_frames) not in (1,len(control_frames)):
      raise RuntimeError('A máscara de vídeo deve conter um frame ou exatamente '+str(len(control_frames))+' frames; não será repetido/truncado silenciosamente.')
     if len(mask_frames)==1: mask_frames=mask_frames*len(control_frames)
     masks=[]
     for index,frame in enumerate(control_frames):
      mask=mask_frames[index].convert('L').resize(frame.size)
      if p.get('maskInvert'): mask=ImageOps.invert(mask)
      threshold=p.get('maskThreshold')
      if threshold is not None:
       threshold=int(threshold)
       if not 0<=threshold<=255: raise RuntimeError('Limiar da máscara deve ficar entre 0 e 255.')
       mask=mask.point(lambda value:255 if value>=threshold else 0)
      feather=float(p.get('maskFeather',0))
      if not 0<=feather<=64: raise RuntimeError('Feather da máscara deve ficar entre 0 e 64 pixels.')
      if feather: mask=mask.filter(ImageFilter.GaussianBlur(feather))
      masks.append(mask)
     kwargs['mask']=masks
    else:
     # VACE uses black pixels to preserve the conditioning clip and white
     # pixels to mark regions that should be synthesized.
     kwargs['mask']=[Image.new('L',frame.size,0) for frame in control_frames]
    kwargs['num_frames']=len(control_frames)
    kwargs['conditioning_scale']=float(p.get('controlnetScale',1.0))
   else:
    call_parameters=set(inspect.signature(pipe.__call__).parameters)
    if 'control_video' not in call_parameters: raise RuntimeError('CogVideoX Fun pipeline não declara o parâmetro control_video.')
    kwargs['control_video']=control_frames
   if p.get('imagePath'):
    from PIL import Image
    image=Image.open(checked(p['imagePath'])).convert('RGB')
    if animatediff_control_mode:
     call_parameters=set(inspect.signature(pipe.__call__).parameters)
     if not {'control_image','controlnet_conditioning_scale'}.issubset(call_parameters):
      raise RuntimeError('AnimateDiff ControlNet pipeline não declara control_image e controlnet_conditioning_scale.')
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
   respond(True,{'path':outputPath,'filename':filename,'frames':len(generated),'seed':actual_seed,'modelPath':model,'device':execution_device,'pipelineClass':pipeline_class,'cacheHit':cache_hit,'cacheKey':cache_key,'evictedCacheKeys':evicted_keys,'compatibility':manager.compatibility_report,'memory':memory_snapshot(torch),'controlAdapter':'wan-vace' if wan_vace_mode else ('cogvideox-fun-control' if cogvideox_control_mode else ('animatediff-controlnet' if animatediff_control_mode else None))});return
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
   main(line)
  except Exception as exc:
   respond(False,error=str(exc))

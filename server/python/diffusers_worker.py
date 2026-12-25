import json,sys,os,traceback,uuid,inspect
sys.path.insert(0,os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
def respond(ok,data=None,error=None):
 print(json.dumps({'ok':ok,'data':data,'error':error},ensure_ascii=False,default=str),flush=True)
def main():
 try:
  request=json.load(sys.stdin);op=request.get('operation');p=request.get('payload') or {}
  import torch,diffusers
  device='cuda' if torch.cuda.is_available() else ('mps' if hasattr(torch.backends,'mps') and torch.backends.mps.is_available() else 'cpu')
  requested_device=str(p.get('device') or 'auto').lower()
  if requested_device in ('cpu','cuda','mps'): device=requested_device
  if device=='cuda' and not torch.cuda.is_available(): raise RuntimeError('CUDA foi solicitado, mas não está disponível neste ambiente PyTorch.')
  if device=='mps' and not (hasattr(torch.backends,'mps') and torch.backends.mps.is_available()): raise RuntimeError('MPS foi solicitado, mas não está disponível neste ambiente PyTorch.')
  dtype=torch.float16 if device in ('cuda','mps') else torch.float32
  if op=='inspect':
   respond(True,{'torch':torch.__version__,'diffusers':diffusers.__version__,'device':device});return
  from diffusers import DiffusionPipeline,AutoencoderKL,ControlNetModel
  root=os.path.realpath(p.get('modelsRoot') or 'data/models')
  def checked(value):
   value=os.path.realpath(value)
   if os.path.commonpath([root,value])!=root: raise ValueError('Model path escapes MultiAI model directory')
   if not os.path.exists(value): raise FileNotFoundError(value)
   return value
  def load_vae(path):
   target=checked(path)
   return AutoencoderKL.from_single_file(target,torch_dtype=dtype,local_files_only=True) if os.path.isfile(target) else AutoencoderKL.from_pretrained(target,torch_dtype=dtype,local_files_only=True)
  def load_controlnet(path):
   target=checked(path)
   return ControlNetModel.from_single_file(target,torch_dtype=dtype,local_files_only=True) if os.path.isfile(target) else ControlNetModel.from_pretrained(target,torch_dtype=dtype,local_files_only=True)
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
   load_options={'device':requested_device,'dtype':str(p.get('dtype') or ('float16' if device in ('cuda','mps') else 'float32'))}
   manager.load(model_id,model,'text-to-video',load_options) if model_id in ('cog2','cog5','cog15','svd') else manager.load_generic(model_id,model,'text-to-video',load_options)
   pipe=manager.pipeline
   manager.unload()
   info={'modelPath':model,'pipelineClass':pipe.__class__.__name__,'device':device,'torch':torch.__version__,'diffusers':diffusers.__version__}
   del pipe
   respond(True,info);return
  if op=='apply_lora':
   from diffusers_runtime_manager import DiffusersRuntimeManager
   model=checked(p['modelPath']);lora=checked(p['loraPath'])
   manager=DiffusersRuntimeManager()
   model_id=str(p.get('modelId') or os.path.basename(model))
   load_options={'device':requested_device,'dtype':str(p.get('dtype') or ('float16' if device in ('cuda','mps') else 'float32')),'loras':[{'path':lora,'weight':float(p.get('scale',1.0))}]}
   manager.load(model_id,model,'text-to-video',load_options) if model_id in ('cog2','cog5','cog15','svd') else manager.load_generic(model_id,model,'text-to-video',load_options)
   pipe=manager.pipeline
   info={'modelPath':model,'loraPath':lora,'scale':float(p.get('scale',1.0)),'pipelineClass':pipe.__class__.__name__}
   del pipe
   respond(True,info);return
  if op=='load_vae':
   vae=load_vae(p['vaePath'])
   respond(True,{'vaePath':p['vaePath'],'class':vae.__class__.__name__});return
  if op=='load_controlnet':
   controlnet=load_controlnet(p['controlnetPath'])
   respond(True,{'controlnetPath':p['controlnetPath'],'class':controlnet.__class__.__name__});return
  if op in ('sample','generate_video'):
   model=checked(p.get('modelPath'))
   prompt=str(p.get('prompt') or '').strip()
   if not prompt: raise ValueError('O prompt do pipeline de vídeo está vazio.')
   from diffusers_runtime_manager import DiffusersRuntimeManager
   manager=DiffusersRuntimeManager()
   model_id=str(p.get('modelId') or os.path.basename(model))
   mode='image-to-video' if p.get('imagePath') or p.get('mode')=='image-to-video' else 'text-to-video'
   loras=[{'name':item.get('name'),'path':item.get('path'),'weight':item.get('weight',1.0)} for item in p.get('loras',[]) if item.get('name') or item.get('path')]
   if p.get('loraPath'): loras.append({'path':checked(p['loraPath']),'weight':float(p.get('loraScale',1.0))})
   options={'model_path':model,'offload':str(p.get('offload') or 'none'),'quantization':str(p.get('quantization') or 'none'),'dtype':str(p.get('dtype') or ('float16' if device in ('cuda','mps') else 'float32')),'device':str(p.get('device') or 'auto'),'loras':loras}
   if model_id in ('cog2','cog5','cog15','svd'):
    pipe=manager.load(model_id,model,mode,options)
   else:
    pipe=manager.load_generic(model_id,model,mode,options)
   execution_device=manager.device
   if p.get('vaePath'):
    if not hasattr(pipe,'vae'): raise RuntimeError('Este pipeline não expõe um componente VAE substituível.')
    pipe.vae=load_vae(p['vaePath'])
   if p.get('controlnetPath'):
    if not p.get('controlImagePath'):
     raise RuntimeError('ControlNet exige uma imagem conectada à entrada controlImage.')
    call_parameters=inspect.signature(pipe.__call__).parameters
    if 'control_image' not in call_parameters or not hasattr(pipe,'controlnet'):
     raise RuntimeError('O pipeline '+pipe.__class__.__name__+' não declara o contrato explícito de ControlNet (componente controlnet + parâmetro control_image). Escolha um adaptador de vídeo compatível.')
    controlnet=load_controlnet(p['controlnetPath'])
    if hasattr(pipe,'register_modules'): pipe.register_modules(controlnet=controlnet)
    else: pipe.controlnet=controlnet
   scheduler_value=str(p.get('scheduler') or '').lower()
   if scheduler_value in ('','default'): scheduler_value=str(p.get('sampler') or 'default').lower()
   scheduler_name=scheduler_value
   scheduler_classes={'euler':getattr(diffusers,'EulerDiscreteScheduler',None),'euler_a':getattr(diffusers,'EulerAncestralDiscreteScheduler',None),'euler_ancestral':getattr(diffusers,'EulerAncestralDiscreteScheduler',None),'dpm++':getattr(diffusers,'DPMSolverMultistepScheduler',None),'dpm++_2m':getattr(diffusers,'DPMSolverMultistepScheduler',None),'dpmpp_2m':getattr(diffusers,'DPMSolverMultistepScheduler',None),'dpm++_sde':getattr(diffusers,'DPMSolverMultistepScheduler',None),'dpmpp_sde':getattr(diffusers,'DPMSolverMultistepScheduler',None),'ddim':getattr(diffusers,'DDIMScheduler',None),'heun':getattr(diffusers,'HeunDiscreteScheduler',None),'lms':getattr(diffusers,'LMSDiscreteScheduler',None),'pndm':getattr(diffusers,'PNDMScheduler',None),'unipc':getattr(diffusers,'UniPCMultistepScheduler',None),'deis':getattr(diffusers,'DEISMultistepScheduler',None),'tcd':getattr(diffusers,'TangentialSchurDecompositionScheduler',None),'flowmatch_euler':getattr(diffusers,'FlowMatchEulerDiscreteScheduler',None)}
   if scheduler_name not in ('default','') and scheduler_name not in scheduler_classes:
    raise RuntimeError('Sampler/scheduler não reconhecido: '+scheduler_name)
   if scheduler_name in scheduler_classes:
    scheduler_class=scheduler_classes[scheduler_name]
    if scheduler_class is None:
     raise RuntimeError('Scheduler '+scheduler_name+' não está disponível nesta versão do Diffusers.')
    try:
     pipe.scheduler=scheduler_class.from_config(pipe.scheduler.config)
    except Exception as scheduler_error:
     raise RuntimeError('Scheduler '+scheduler_name+' incompatível com '+pipe.__class__.__name__+': '+str(scheduler_error))
   steps=max(1,min(100,int(p.get('steps',25))))
   seed=int(p.get('seed',-1));actual_seed=seed if seed>=0 else int.from_bytes(os.urandom(4),'little');generator=torch.Generator(device='cpu' if execution_device=='mps' else execution_device).manual_seed(actual_seed)
   kwargs={'prompt':prompt,'num_inference_steps':steps,'generator':generator}
   guidance=float(p.get('guidanceScale',7));kwargs['guidance_scale']=max(0,min(30,guidance))
   frames=max(8,min(241,int(p.get('frames',49))))
   kwargs['num_frames']=frames
   if p.get('imagePath'):
    from PIL import Image
    kwargs['image']=Image.open(checked(p['imagePath'])).convert('RGB')
   if p.get('controlImagePath'):
    if not p.get('controlnetPath'):
     raise RuntimeError('Uma imagem de controle exige um nó ControlNet conectado.')
    from PIL import Image
    control_image=Image.open(checked(p['controlImagePath'])).convert('RGB')
    call_parameters=inspect.signature(pipe.__call__).parameters
    if 'control_image' not in call_parameters or not hasattr(pipe,'controlnet'):
     raise RuntimeError('O pipeline '+pipe.__class__.__name__+' não declara o contrato explícito de ControlNet (componente controlnet + parâmetro control_image). Escolha um adaptador de vídeo compatível.')
    kwargs['control_image']=control_image
    if 'controlnet_conditioning_scale' in call_parameters:
     kwargs['controlnet_conditioning_scale']=max(0.0,min(2.0,float(p.get('controlnetScale',1.0))))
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
   if manager is not None: manager.unload()
   respond(True,{'path':outputPath,'filename':filename,'frames':len(generated),'seed':actual_seed,'modelPath':model,'device':execution_device,'pipelineClass':pipeline_class});return
  if op=='load_image':
   from PIL import Image
   image=Image.open(checked(p['path'])).convert('RGB')
   respond(True,{'path':p['path'],'width':image.width,'height':image.height});return
  raise ValueError('Unsupported operation: '+str(op))
 except Exception as exc:
  respond(False,error=str(exc))
if __name__=='__main__': main()

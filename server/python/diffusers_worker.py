import json,sys,os,traceback,uuid
def respond(ok,data=None,error=None):
 print(json.dumps({'ok':ok,'data':data,'error':error},ensure_ascii=False,default=str),flush=True)
def main():
 try:
  request=json.load(sys.stdin);op=request.get('operation');p=request.get('payload') or {}
  import torch,diffusers
  device='cuda' if torch.cuda.is_available() else ('mps' if hasattr(torch.backends,'mps') and torch.backends.mps.is_available() else 'cpu')
  dtype=torch.float16 if device=='cuda' else torch.float32
  if op=='inspect':
   respond(True,{'torch':torch.__version__,'diffusers':diffusers.__version__,'device':device});return
  from diffusers import DiffusionPipeline,AutoencoderKL,ControlNetModel
  root=os.path.realpath(p.get('modelsRoot') or 'data/models')
  def checked(value):
   value=os.path.realpath(value)
   if os.path.commonpath([root,value])!=root: raise ValueError('Model path escapes MultiAI model directory')
   if not os.path.exists(value): raise FileNotFoundError(value)
   return value
  if op=='load_model':
   model=checked(p['modelPath'])
   pipe=DiffusionPipeline.from_pretrained(model,torch_dtype=dtype,local_files_only=True)
   pipe.to(device)
   info={'modelPath':model,'pipelineClass':pipe.__class__.__name__,'device':device,'torch':torch.__version__,'diffusers':diffusers.__version__}
   del pipe
   respond(True,info);return
  if op=='apply_lora':
   model=checked(p['modelPath']);lora=checked(p['loraPath'])
   pipe=DiffusionPipeline.from_pretrained(model,torch_dtype=dtype,local_files_only=True);pipe.to(device)
   pipe.load_lora_weights(lora,adapter_name='multiai_lora')
   pipe.set_adapters(['multiai_lora'],adapter_weights=[float(p.get('scale',1.0))])
   info={'modelPath':model,'loraPath':lora,'scale':float(p.get('scale',1.0)),'pipelineClass':pipe.__class__.__name__}
   del pipe
   respond(True,info);return
  if op=='load_vae':
   vae=AutoencoderKL.from_pretrained(checked(p['vaePath']),torch_dtype=dtype,local_files_only=True)
   respond(True,{'vaePath':p['vaePath'],'class':vae.__class__.__name__});return
  if op=='load_controlnet':
   controlnet=ControlNetModel.from_pretrained(checked(p['controlnetPath']),torch_dtype=dtype,local_files_only=True)
   respond(True,{'controlnetPath':p['controlnetPath'],'class':controlnet.__class__.__name__});return
  if op in ('sample','generate_video'):
   model=checked(p.get('modelPath'))
   prompt=str(p.get('prompt') or '').strip()
   if not prompt: raise ValueError('O prompt do pipeline de vídeo está vazio.')
   pipe=DiffusionPipeline.from_pretrained(model,torch_dtype=dtype,local_files_only=True)
   if p.get('loraPath'):
    pipe.load_lora_weights(checked(p['loraPath']),adapter_name='multiai_lora')
    pipe.set_adapters(['multiai_lora'],adapter_weights=[float(p.get('loraScale',1.0))])
   if p.get('vaePath'):
    pipe.vae=AutoencoderKL.from_pretrained(checked(p['vaePath']),torch_dtype=dtype,local_files_only=True)
   if p.get('controlnetPath'):
    if not hasattr(pipe,'controlnet'): raise RuntimeError('O pipeline selecionado não expõe uma entrada ControlNet compatível.')
    pipe.controlnet=ControlNetModel.from_pretrained(checked(p['controlnetPath']),torch_dtype=dtype,local_files_only=True)
   scheduler_name=str(p.get('scheduler') or p.get('sampler') or 'default').lower()
   scheduler_classes={'euler':getattr(diffusers,'EulerDiscreteScheduler',None),'dpm++':getattr(diffusers,'DPMSolverMultistepScheduler',None),'ddim':getattr(diffusers,'DDIMScheduler',None),'heun':getattr(diffusers,'HeunDiscreteScheduler',None)}
   if scheduler_name in scheduler_classes and scheduler_classes[scheduler_name] is not None:
    pipe.scheduler=scheduler_classes[scheduler_name].from_config(pipe.scheduler.config)
   pipe.to(device)
   steps=max(1,min(100,int(p.get('steps',25))))
   seed=int(p.get('seed',-1));generator=torch.Generator(device=device).manual_seed(seed if seed>=0 else int.from_bytes(os.urandom(4),'little'))
   kwargs={'prompt':prompt,'num_inference_steps':steps,'generator':generator}
   guidance=float(p.get('guidanceScale',7));kwargs['guidance_scale']=max(0,min(30,guidance))
   frames=max(8,min(241,int(p.get('frames',49))))
   kwargs['num_frames']=frames
   if p.get('imagePath'):
    from PIL import Image
    kwargs['image']=Image.open(checked(p['imagePath'])).convert('RGB')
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
   respond(True,{'path':outputPath,'filename':filename,'frames':len(generated),'seed':seed,'modelPath':model,'device':device,'pipelineClass':pipe.__class__.__name__});return
  if op=='load_image':
   from PIL import Image
   image=Image.open(checked(p['path'])).convert('RGB')
   respond(True,{'path':p['path'],'width':image.width,'height':image.height});return
  raise ValueError('Unsupported operation: '+str(op))
 except Exception as exc:
  respond(False,error=str(exc))
if __name__=='__main__': main()

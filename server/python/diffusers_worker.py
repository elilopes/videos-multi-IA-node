import json,sys,os,traceback
def respond(ok,data=None,error=None):
 print(json.dumps({'ok':ok,'data':data,'error':error},ensure_ascii=False,default=str))
def main():
 try:
  request=json.load(sys.stdin);op=request.get('operation');p=request.get('payload') or {}
  import torch
  import diffusers
  if op=='inspect':
   respond(True,{'torch':torch.__version__,'diffusers':diffusers.__version__,'cuda':torch.cuda.is_available(),'device':'cuda' if torch.cuda.is_available() else ('mps' if hasattr(torch.backends,'mps') and torch.backends.mps.is_available() else 'cpu')});return
  from diffusers import DiffusionPipeline,AutoencoderKL,ControlNetModel
  root=os.path.realpath(p.get('modelsRoot') or 'data/models')
  def checked(value):
   value=os.path.realpath(value)
   if os.path.commonpath([root,value])!=root: raise ValueError('Model path escapes MultiAI model directory')
   if not os.path.exists(value): raise FileNotFoundError(value)
   return value
  dtype=torch.float16 if torch.cuda.is_available() else torch.float32
  if op=='load_model':
   model=checked(p['model']);pipe=DiffusionPipeline.from_pretrained(model,torch_dtype=dtype,local_files_only=True)
   pipe.to('cuda' if torch.cuda.is_available() else ('mps' if hasattr(torch.backends,'mps') and torch.backends.mps.is_available() else 'cpu'))
   respond(True,{'model':model,'pipelineClass':pipe.__class__.__name__,'device':str(pipe.device),'torch':torch.__version__,'diffusers':diffusers.__version__});return
  if op=='apply_lora':
   raise RuntimeError('LoRA precisa ser aplicado na mesma sessão de pipeline; o worker stateless não mantém objetos entre chamadas. Use o operador de pipeline persistente da próxima versão.')
  if op=='load_vae':
   vae=AutoencoderKL.from_pretrained(checked(p['vae']),torch_dtype=dtype,local_files_only=True)
   respond(True,{'vae':p['vae'],'class':vae.__class__.__name__});return
  if op=='load_controlnet':
   model=ControlNetModel.from_pretrained(checked(p['controlnet']),torch_dtype=dtype,local_files_only=True)
   respond(True,{'controlnet':p['controlnet'],'class':model.__class__.__name__});return
  if op=='sample':
   raise RuntimeError('Sampling requer um pipeline persistente carregado e conexões de conditioning válidas; não será simulada uma geração sem esses recursos.')
  if op=='generate_video':
   raise RuntimeError('O pipeline de vídeo selecionado ainda não possui adaptador de geração validado. Configure um pipeline Diffusers de image-to-video compatível.')
  if op=='load_image':
   from PIL import Image
   image=Image.open(checked(p['path'])).convert('RGB')
   respond(True,{'path':p['path'],'width':image.width,'height':image.height});return
  raise ValueError('Unsupported operation: '+str(op))
 except Exception as exc:
  respond(False,error=str(exc))
if __name__=='__main__': main()

import argparse, importlib, json, os, sys, traceback
def inspect():
    result={"python":sys.version.split()[0],"torch":{"available":False},"cuda":{"torchAvailable":False,"available":False},"kernels":{}}
    try:
        import torch
        result["torch"]={"available":True,"version":torch.__version__}
        result["cuda"]={"torchAvailable":True,"available":bool(torch.cuda.is_available()),"version":torch.version.cuda,"deviceCount":torch.cuda.device_count(),"devices":[{"name":torch.cuda.get_device_name(i),"memoryTotal":round(torch.cuda.get_device_properties(i).total_memory/1024**3,2),"capability":torch.cuda.get_device_capability(i)} for i in range(torch.cuda.device_count())] if torch.cuda.is_available() else []}
        for name in ("xformers","flash_attn","triton"):
            try:
                module=importlib.import_module(name);result["kernels"][name]={"available":True,"version":getattr(module,"__version__","unknown")}
            except Exception as exc: result["kernels"][name]={"available":False,"error":str(exc)[:300]}
    except Exception as exc: result["torch"]={"available":False,"error":str(exc)[:1000]}
    print(json.dumps(result))
def generate(args):
    import torch
    from diffusers import CogVideoXPipeline, StableVideoDiffusionPipeline
    from diffusers.utils import export_to_video
    cls={"cog2":CogVideoXPipeline,"cog5":CogVideoXPipeline,"cog15":CogVideoXPipeline,"svd":StableVideoDiffusionPipeline}.get(args.model_id)
    if cls is None: raise RuntimeError("Nenhuma classe Diffusers explicitamente validada para este modelo.")
    pipe=cls.from_pretrained(args.model_path,torch_dtype=torch.float16 if torch.cuda.is_available() else torch.float32)
    if torch.cuda.is_available(): pipe.to("cuda")
    if args.model_id=="svd":
        if not args.image_data: raise RuntimeError("Stable Video Diffusion exige imagem inicial.")
        import base64, re
        from PIL import Image
        raw=re.sub(r"^data:image/[^;]+;base64,","",args.image_data)
        import io
        image=Image.open(io.BytesIO(base64.b64decode(raw))).convert("RGB")
        frames=pipe(image,num_frames=25,num_inference_steps=25).frames[0]
    else:
        frames=pipe(prompt=args.prompt,num_frames=min(49,args.duration*8),num_inference_steps=30).frames[0]
    export_to_video(frames,args.output,fps=8)
    print(json.dumps({"output":args.output}))
if __name__=="__main__":
    parser=argparse.ArgumentParser();parser.add_argument("command");parser.add_argument("--model-id");parser.add_argument("--model-path");parser.add_argument("--prompt",default="");parser.add_argument("--output");parser.add_argument("--duration",type=int,default=5);parser.add_argument("--image-data")
    args=parser.parse_args()
    try:
        if args.command=="inspect": inspect()
        elif args.command=="generate": generate(args)
        else: raise RuntimeError("Comando desconhecido")
    except Exception as exc:
        print(str(exc),file=sys.stderr);sys.exit(2)

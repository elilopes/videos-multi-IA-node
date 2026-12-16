import argparse, importlib, json, os, sys, traceback, subprocess, importlib.util, shutil
def inspect():
    result={"python":sys.version.split()[0],"pythonSupported":(sys.version_info.major==3 and (sys.version_info.minor==8 or 10<=sys.version_info.minor<=12)),"torch":{"available":False},"diffusers":{"available":False},"transformers":{"available":False},"cuda":{"torchAvailable":False,"available":False},"kernels":{}}
    try:
        import torch
        result["torch"]={"available":True,"version":torch.__version__}
        try:
            import diffusers
            result["diffusers"]={"available":True,"version":diffusers.__version__}
        except Exception as exc: result["diffusers"]={"available":False,"error":str(exc)[:500]}
        try:
            import transformers
            result["transformers"]={"available":True,"version":transformers.__version__}
        except Exception as exc: result["transformers"]={"available":False,"error":str(exc)[:500]}
        cuda={"torchAvailable":True,"available":bool(torch.cuda.is_available()),"version":torch.version.cuda,"deviceCount":torch.cuda.device_count(),"devices":[],"allocationTest":False}
        if torch.cuda.is_available():
            for i in range(torch.cuda.device_count()):
                props=torch.cuda.get_device_properties(i)
                cuda["devices"].append({"name":torch.cuda.get_device_name(i),"memoryTotal":round(props.total_memory/1024**3,2),"capability":torch.cuda.get_device_capability(i)})
            try:
                probe=torch.ones((128,128),device="cuda"); _=probe@probe; torch.cuda.synchronize(); cuda["allocationTest"]=True
            except Exception as exc: cuda["allocationError"]=str(exc)[:500]
        result["cuda"]=cuda
        for name in ("xformers","flash_attn","triton"):
            try:
                module=importlib.import_module(name);result["kernels"][name]={"available":True,"version":getattr(module,"__version__","unknown"),"smokeTest":None}
                if torch.cuda.is_available() and name=="xformers":
                    from xformers.ops import memory_efficient_attention
                    q=torch.randn((1,16,2,64),device="cuda",dtype=torch.float16)
                    memory_efficient_attention(q,q,q);torch.cuda.synchronize();result["kernels"][name]["smokeTest"]=True
                elif torch.cuda.is_available() and name=="flash_attn":
                    from flash_attn import flash_attn_func
                    q=torch.randn((1,16,2,64),device="cuda",dtype=torch.float16)
                    flash_attn_func(q,q,q);torch.cuda.synchronize();result["kernels"][name]["smokeTest"]=True
            except Exception as exc: result["kernels"][name]={"available":False,"smokeTest":False,"error":str(exc)[:500]}
    except Exception as exc: result["torch"]={"available":False,"error":str(exc)[:1000]}
    try:
        check=subprocess.run([sys.executable,"-m","pip","check"],capture_output=True,text=True,timeout=30)
        result["dependencyCheck"]={"ok":check.returncode==0,"output":(check.stdout+check.stderr)[:2000]}
    except Exception as exc: result["dependencyCheck"]={"ok":False,"error":str(exc)[:500]}
    print(json.dumps(result))

def preflight(args):
    model_id = args.model_id
    source = os.path.abspath(args.source_path)
    commands = {
        "wan21": [sys.executable, "generate.py", "--help"],
        "wan21-14b": [sys.executable, "generate.py", "--help"],
        "wan22": [sys.executable, "generate.py", "--help"],
        "wan22-14b": [sys.executable, "generate.py", "--help"],
        "ltx096": [sys.executable, "inference.py", "--help"],
        "ltx098": [sys.executable, "inference.py", "--help"],
        "ltx2": [sys.executable, "-m", "ltx_pipelines.distilled", "--help"],
        "mochi": [sys.executable, os.path.join("demos", "cli.py"), "--help"],
        "hunyuan13": [sys.executable, "sample_video.py", "--help"],
        "hunyuan15": [sys.executable, "generate.py", "--help"],
        "skyv2": [sys.executable, "generate_video.py", "--help"],
        "skyv1": [sys.executable, "video_generate.py", "--help"],
        "ltx23": [sys.executable, "-m", "ltx_pipelines.distilled", "--help"],
        "minimax-h3": [sys.executable, "-c", "from diffusers import ModularPipeline; from diffusers.modular_pipelines.minimax_h3 import MiniMaxH3ImageReference; print('MiniMax H3 modular pipeline ready')"],
        "pyramid": [sys.executable, "-c", "from pyramid_dit import PyramidDiTForVideoGeneration; print('Pyramid-Flow ready')"],
        "pyramid-mini": [sys.executable, "-c", "from pyramid_dit import PyramidDiTForVideoGeneration; print('Pyramid-Flow ready')"],
        "opensora": [sys.executable, "-c", "import colossalai, mmengine; print('Open-Sora dependencies ready')"],
        "skya": [sys.executable, "-c", "from models.transformer_a2 import A2Model; from models.pipeline_a2 import A2Pipeline; print('SkyReels A2 ready')"],
        "skya1": [sys.executable, "inference_audio.py", "--help"],
        "onlyflow": [sys.executable, "-c", "from models.flow_adaptor import FlowAdaptor, FlowEncoder; from pipelines.pipeline_animation import FlowCtrlPipeline; from tools.optical_flow import get_optical_flow; from torchvision.models.optical_flow import raft_large, Raft_Large_Weights; raft_large(weights=Raft_Large_Weights.DEFAULT); print('OnlyFlow modules and cached RAFT weights ready')"],
        "skyv3": [sys.executable, "generate_video.py", "--help"],
    }
    command = commands.get(model_id)
    if not command:
        raise RuntimeError("Modelo sem comando oficial de preflight: " + str(model_id))
    if not os.path.isdir(source):
        raise RuntimeError("Código oficial não encontrado: " + source)
    entrypoint = command[1] if command[1] not in ("-m", "-c") else None
    if entrypoint and not os.path.isfile(os.path.join(source, entrypoint)):
        raise RuntimeError("CLI oficial ausente: " + os.path.join(source, entrypoint))
    completed = subprocess.run(command, cwd=source, capture_output=True, text=True, timeout=180)
    output = (completed.stdout + "\n" + completed.stderr)[-6000:]
    result = {"modelId": model_id, "command": command[1:], "cliCheck": completed.returncode == 0,
              "exitCode": completed.returncode, "output": output}
    try:
        import torch
        result["torch"] = {"version": torch.__version__, "cudaAvailable": bool(torch.cuda.is_available()),
                           "cudaVersion": torch.version.cuda}
        if torch.cuda.is_available():
            result["gpu"] = [{"name": torch.cuda.get_device_name(i),
                              "vramGB": round(torch.cuda.get_device_properties(i).total_memory / 1024**3, 2)}
                             for i in range(torch.cuda.device_count())]
    except Exception as exc:
        result["torchError"] = str(exc)[:1000]
    try:
        check = subprocess.run([sys.executable, "-m", "pip", "check"], capture_output=True, text=True, timeout=30)
        result["dependencyCheck"] = {"ok": check.returncode == 0, "output": (check.stdout + check.stderr)[:3000]}
    except Exception as exc:
        result["dependencyCheck"] = {"ok": False, "error": str(exc)[:500]}
    result["ok"] = bool(result["cliCheck"] and result.get("dependencyCheck", {}).get("ok"))
    print(json.dumps(result))

def preflight_diffusers(args):
    import torch
    import diffusers
    if args.model_id == "svd":
        from diffusers import StableVideoDiffusionPipeline as Pipeline
        image_pipeline = None
    else:
        from diffusers import CogVideoXPipeline as Pipeline
        image_pipeline = None
        if args.model_id in ("cog5", "cog15"):
            from diffusers import CogVideoXImageToVideoPipeline
            image_pipeline = CogVideoXImageToVideoPipeline
    from diffusers.utils import export_to_video
    check = subprocess.run([sys.executable, "-m", "pip", "check"], capture_output=True, text=True, timeout=30)
    import peft
    try:
        import bitsandbytes
        bnb = {"available": True, "version": getattr(bitsandbytes, "__version__", "unknown")}
    except Exception as exc:
        bnb = {"available": False, "error": str(exc)[:500]}
    result = {"modelId": args.model_id, "pipelineClass": Pipeline.__name__,
              "diffusersVersion": diffusers.__version__, "torchVersion": torch.__version__,
              "peftVersion": getattr(peft, "__version__", "unknown"), "bitsandbytes": bnb,
              "cudaAvailable": bool(torch.cuda.is_available()),
              "capabilities": {"modelCpuOffload": hasattr(Pipeline, "enable_model_cpu_offload"),
                  "sequentialCpuOffload": hasattr(Pipeline, "enable_sequential_cpu_offload"),
                  "lora": hasattr(Pipeline, "load_lora_weights") and hasattr(Pipeline, "set_adapters"),
                  "cogvideoxQuantization": args.model_id != "svd"},
              "dependencyCheck": {"ok": check.returncode == 0, "output": (check.stdout + check.stderr)[:3000]},
              "videoExporter": callable(export_to_video),
              "imageToVideoPipelineClass": image_pipeline.__name__ if image_pipeline else None}
    result["ok"] = bool(result["dependencyCheck"]["ok"] and result["videoExporter"])
    print(json.dumps(result))

def verify_video(args):
    target = os.path.abspath(args.video)
    if not os.path.isfile(target):
        raise RuntimeError("Arquivo de vídeo não foi criado: " + target)
    size = os.path.getsize(target)
    if size < 1024:
        raise RuntimeError("Arquivo de vídeo muito pequeno para ser válido (" + str(size) + " bytes).")
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        raise RuntimeError("ffprobe não está instalado. Instale FFmpeg completo para validar codec, duração e streams.")
    completed = subprocess.run([ffprobe, "-v", "error", "-show_entries",
        "format=duration,format_name:stream=codec_type,codec_name,width,height",
        "-of", "json", target], capture_output=True, text=True, timeout=60)
    if completed.returncode:
        raise RuntimeError("ffprobe rejeitou o arquivo: " + (completed.stderr or completed.stdout)[-3000:])
    metadata = json.loads(completed.stdout)
    streams = metadata.get("streams", [])
    video_stream = next((stream for stream in streams if stream.get("codec_type") == "video"), None)
    duration = float((metadata.get("format") or {}).get("duration") or 0)
    if not video_stream or duration <= 0:
        raise RuntimeError("O MP4 não contém stream de vídeo ou duração válida.")
    print(json.dumps({"valid": True, "path": target, "sizeBytes": size, "durationSeconds": duration,
        "format": (metadata.get("format") or {}).get("format_name"),
        "video": {key: video_stream.get(key) for key in ("codec_name", "width", "height")},
        "audioPresent": any(stream.get("codec_type") == "audio" for stream in streams)}))

def generate(args):
    import torch
    import diffusers
    from diffusers import CogVideoXPipeline, StableVideoDiffusionPipeline
    from diffusers.utils import export_to_video
    options = {}
    if args.options_file:
        with open(args.options_file, encoding="utf-8") as handle:
            options = json.load(handle)
    offload = options.get("offload", "none")
    quantization = options.get("quantization", "none")
    if offload not in ("none", "model", "sequential"):
        raise RuntimeError("Estratégia de offloading inválida.")
    if quantization not in ("none", "int8", "int4", "fp8"):
        raise RuntimeError("Quantização inválida.")
    if quantization == "fp8":
        raise RuntimeError("FP8 requer checkpoint e kernels específicos; não é seguro aplicá-lo genericamente.")
    if quantization in ("int4", "int8") and offload != "none":
        raise RuntimeError("CogVideoX bitsandbytes INT4/INT8 requer offload=none neste adaptador; desative CPU offloading.")
    if quantization != "none" and not torch.cuda.is_available():
        raise RuntimeError("Quantização INT8/INT4 requer CUDA.")
    dtype_name = options.get("dtype", "float16" if torch.cuda.is_available() else "float32")
    dtype_map = {"float16": torch.float16, "bfloat16": torch.bfloat16, "float32": torch.float32}
    if dtype_name not in dtype_map:
        raise RuntimeError("Precisão numérica inválida.")
    dtype = dtype_map[dtype_name]
    if dtype == torch.bfloat16 and torch.cuda.is_available() and not torch.cuda.is_bf16_supported():
        raise RuntimeError("A GPU não oferece suporte BF16.")
    quant_config = None
    if quantization in ("int8", "int4"):
        try:
            from transformers import BitsAndBytesConfig
            import bitsandbytes
        except Exception as exc:
            raise RuntimeError("INT8/INT4 requer transformers e bitsandbytes instalados no ambiente Diffusers: " + str(exc))
        quant_args = {"load_in_8bit": quantization == "int8", "load_in_4bit": quantization == "int4"}
        if quantization == "int4":
            quant_args["bnb_4bit_compute_dtype"] = dtype
        quant_config = BitsAndBytesConfig(**quant_args)
    model_id = args.model_id
    if model_id in ("cog2", "cog5", "cog15") and args.mode == "image-to-video":
        from diffusers import CogVideoXImageToVideoPipeline
        cls = CogVideoXImageToVideoPipeline
    elif model_id in ("cog2", "cog5", "cog15"):
        cls = CogVideoXPipeline
    elif model_id == "svd":
        cls = StableVideoDiffusionPipeline
    else:
        raise RuntimeError("Nenhuma classe Diffusers explicitamente validada para este modelo.")
    load_kwargs = {"torch_dtype": dtype, "local_files_only": True}
    if quant_config is not None:
        if model_id == "svd":
            raise RuntimeError("INT4/INT8 ainda não é validado para os componentes UNet do Stable Video Diffusion; selecione FP16/BF16.")
        try:
            from diffusers import CogVideoXTransformer3DModel
            transformer = CogVideoXTransformer3DModel.from_pretrained(args.model_path,
                subfolder="transformer", quantization_config=quant_config,
                torch_dtype=dtype, local_files_only=True)
        except Exception as exc:
            raise RuntimeError("Não foi possível quantizar o transformer CogVideoX com bitsandbytes: " + str(exc))
        pipe = cls.from_pretrained(args.model_path, transformer=transformer, **load_kwargs)
    else:
        pipe = cls.from_pretrained(args.model_path, **load_kwargs)
    loras = options.get("loras", [])
    if not isinstance(loras, list) or len(loras) > 8:
        raise RuntimeError("Informe no máximo oito LoRAs.")
    adapter_names, adapter_weights = [], []
    lora_root = os.path.realpath(os.path.join(args.model_path, "loras"))
    for index, item in enumerate(loras):
        if not isinstance(item, dict):
            raise RuntimeError("Configuração LoRA inválida.")
        name = str(item.get("name", ""))
        if not name or os.path.basename(name) != name or name in (".", ".."):
            raise RuntimeError("Nome de LoRA inválido.")
        weight = float(item.get("weight", 1.0))
        if not 0.0 <= weight <= 2.0:
            raise RuntimeError("Peso LoRA deve estar entre 0 e 2.")
        candidate = os.path.realpath(os.path.join(lora_root, name))
        if not candidate.startswith(lora_root + os.sep) or not os.path.isfile(candidate):
            raise RuntimeError("LoRA local não encontrada em modelos/<modelo>/loras: " + name)
        adapter_name = "multiai_" + str(index)
        pipe.load_lora_weights(lora_root, weight_name=name, adapter_name=adapter_name)
        adapter_names.append(adapter_name)
        adapter_weights.append(weight)
    if adapter_names:
        pipe.set_adapters(adapter_names, adapter_weights=adapter_weights)
    if torch.cuda.is_available():
        if offload == "model":
            pipe.enable_model_cpu_offload()
        elif offload == "sequential":
            pipe.enable_sequential_cpu_offload()
        elif quant_config is None:
            pipe.to("cuda")
    generator_device = "cuda" if torch.cuda.is_available() else "cpu"
    generator = torch.Generator(device=generator_device).manual_seed(args.seed)
    common = {"num_inference_steps": 2 if args.test_mode else 30, "generator": generator}
    if model_id == "svd":
        if not args.image_path:
            raise RuntimeError("Stable Video Diffusion exige imagem inicial.")
        from PIL import Image
        image = Image.open(args.image_path).convert("RGB").resize((args.width, args.height))
        result = pipe(image, num_frames=9 if args.test_mode else 25, **common)
    elif args.mode == "image-to-video":
        if not args.image_path:
            raise RuntimeError("CogVideoX Image-to-Video exige imagem inicial.")
        from PIL import Image
        image = Image.open(args.image_path).convert("RGB").resize((args.width, args.height))
        result = pipe(prompt=args.prompt, image=image, width=args.width, height=args.height,
                      num_frames=9 if args.test_mode else min(49, args.duration * 8), **common)
    else:
        result = pipe(prompt=args.prompt, width=args.width, height=args.height,
                      num_frames=9 if args.test_mode else min(49, args.duration * 8), **common)
    export_to_video(result.frames[0], args.output, fps=8)
    print(json.dumps({"output": args.output, "pipelineClass": cls.__name__,
        "diffusersVersion": diffusers.__version__, "dtype": dtype_name,
        "offload": offload, "quantization": quantization,
        "loras": [{"name": item["name"], "weight": item.get("weight", 1.0)} for item in loras]}))

if __name__=="__main__":
    parser=argparse.ArgumentParser();parser.add_argument("command");parser.add_argument("--model-id");parser.add_argument("--model-path");parser.add_argument("--prompt",default="");parser.add_argument("--output");parser.add_argument("--duration",type=int,default=5);parser.add_argument("--width",type=int,default=1280);parser.add_argument("--height",type=int,default=720);parser.add_argument("--image-path");parser.add_argument("--adapter");parser.add_argument("--payload-file");parser.add_argument("--source-path");parser.add_argument("--video");parser.add_argument("--mode",choices=["text-to-video","image-to-video"],default="text-to-video");parser.add_argument("--seed",type=int,default=42);parser.add_argument("--test-mode",action="store_true");parser.add_argument("--options-file")
    args=parser.parse_args()
    try:
        if args.command=="inspect": inspect()
        elif args.command=="preflight": preflight(args)
        elif args.command=="preflight-diffusers": preflight_diffusers(args)
        elif args.command=="verify-video": verify_video(args)
        elif args.command=="generate": generate(args)
        elif args.command=="native":
            with open(args.payload_file,encoding="utf-8") as handle: payload=json.load(handle)
            spec=importlib.util.spec_from_file_location("multiai_native_pipeline",args.adapter)
            module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
            if not callable(getattr(module,"generate",None)): raise RuntimeError("O adaptador nativo deve expor generate(payload).")
            result=module.generate(payload)
            if isinstance(result,dict): print(json.dumps(result))
        else: raise RuntimeError("Comando desconhecido")
    except Exception as exc:
        print(str(exc),file=sys.stderr);sys.exit(2)

import base64, io, json, os, sys, traceback
from pathlib import Path

CACHE = {}
MAX_RESIDENT = max(1, min(4, int(os.environ.get("MULTIAI_TRANSFORMERS_MAX_RESIDENT", "2"))))
MAX_RESIDENT_BYTES = max(0, int(os.environ.get("MULTIAI_TRANSFORMERS_MAX_RESIDENT_BYTES", "0")))

def estimate_weight_bytes(model_path):
    total = 0
    for root, _, files in os.walk(model_path):
        for filename in files:
            if filename.lower().endswith((".safetensors", ".bin", ".pt", ".pth")):
                try:
                    total += os.path.getsize(os.path.join(root, filename))
                except OSError:
                    pass
    return total

def resident_weight_bytes():
    return sum(int(record.get("estimatedWeightBytes", 0)) for record in CACHE.values())

def emit(ok, data=None, error=None):
    print(json.dumps({"ok": ok, "data": data, "error": error}, ensure_ascii=False), flush=True)

def model_key(path, task):
    return str(Path(path).resolve()) + "::" + task

def unload(key=None):
    import torch
    if key and isinstance(key, tuple):
        keys = [item for item in CACHE if item.startswith(key[0] + "::") and (key[1] is None or item.endswith("::" + key[1]))]
    else:
        keys = [key] if key else list(CACHE.keys())
    removed = []
    for item in keys:
        record = CACHE.pop(item, None)
        if record:
            del record
            removed.append(item)
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
    if hasattr(torch, "xpu") and torch.xpu.is_available():
        torch.xpu.empty_cache()
    return {"unloaded": len(removed), "resident": len(CACHE)}

def load_model(payload):
    import torch
    from transformers import AutoTokenizer, AutoModel, AutoModelForCausalLM
    model_path = str(Path(payload["modelPath"]).resolve())
    task = payload.get("task", "text-generation")
    sentence_transformer = task == "embeddings" and (Path(model_path) / "modules.json").is_file()
    key = model_key(model_path, task)
    if key in CACHE:
        CACHE[key]["lastUsed"] = __import__("time").time()
        return {"loaded": True, "alreadyLoaded": True, "modelPath": model_path, "task": task, "resident": len(CACHE)}
    if len(CACHE) >= MAX_RESIDENT:
        raise RuntimeError("Limite de modelos Transformers residentes atingido; descarregue um modelo antes de carregar outro.")
    estimated_bytes = estimate_weight_bytes(model_path)
    if MAX_RESIDENT_BYTES and resident_weight_bytes() + estimated_bytes > MAX_RESIDENT_BYTES:
        raise RuntimeError("Orçamento estimado de pesos residentes excedido; descarregue um modelo ou ajuste MULTIAI_TRANSFORMERS_MAX_RESIDENT_BYTES.")
    device = payload.get("device", "auto")
    dtype_name = payload.get("dtype", "auto")
    dtype = torch.float16 if dtype_name == "float16" else torch.bfloat16 if dtype_name == "bfloat16" else torch.float32
    kwargs = {"local_files_only": True, "trust_remote_code": False, "low_cpu_mem_usage": True}
    if device in ("auto", "cuda", "xpu"):
        if device == "cuda" and not torch.cuda.is_available():
            raise RuntimeError("CUDA foi solicitado, mas não está disponível neste runtime.")
        if device == "xpu" and not (hasattr(torch, "xpu") and torch.xpu.is_available()):
            raise RuntimeError("Intel XPU foi solicitado, mas não está disponível neste runtime.")
        kwargs["device_map"] = "auto"
    if dtype_name != "auto":
        kwargs["torch_dtype"] = dtype
    tokenizer = None if task == "vision" or sentence_transformer else AutoTokenizer.from_pretrained(model_path, local_files_only=True, trust_remote_code=False)
    if task == "text-generation":
        model = AutoModelForCausalLM.from_pretrained(model_path, **kwargs)
    elif task == "embeddings" and sentence_transformer:
        from sentence_transformers import SentenceTransformer
        sentence_device = None if device == "auto" else ("cuda" if device == "cuda" else ("xpu" if device == "xpu" else device))
        model = SentenceTransformer(model_path, device=sentence_device, trust_remote_code=False)
        CACHE[key] = {"model": model, "tokenizer": None, "task": task, "sentenceTransformer": True, "estimatedWeightBytes": estimated_bytes, "lastUsed": __import__("time").time()}
        return {"loaded": True, "alreadyLoaded": False, "modelPath": model_path, "task": task, "device": str(model.device), "sentenceTransformer": True, "resident": len(CACHE)}
    elif task == "embeddings":
        model = AutoModel.from_pretrained(model_path, **kwargs)
    elif task == "vision":
        from transformers import AutoProcessor
        processor = AutoProcessor.from_pretrained(model_path, local_files_only=True, trust_remote_code=False)
        try:
            from transformers import AutoModelForImageTextToText
            model = AutoModelForImageTextToText.from_pretrained(model_path, **kwargs)
        except (ImportError, ValueError):
            from transformers import AutoModelForVision2Seq
            model = AutoModelForVision2Seq.from_pretrained(model_path, **kwargs)
        if device in ("cpu", "mps", "xpu"): model.to(device)
        CACHE[key] = {"model": model, "tokenizer": tokenizer, "processor": processor, "task": task, "estimatedWeightBytes": estimated_bytes, "lastUsed": __import__("time").time()}
        return {"loaded": True, "alreadyLoaded": False, "modelPath": model_path, "task": task, "device": str(model.device), "resident": len(CACHE)}
    else:
        raise ValueError("Tarefa Transformers não suportada: " + str(task))
    if device in ("cpu", "mps", "xpu"): model.to(device)
    CACHE[key] = {"model": model, "tokenizer": tokenizer, "task": task, "lastUsed": __import__("time").time()}
    return {"loaded": True, "alreadyLoaded": False, "modelPath": model_path, "task": task, "device": str(model.device), "resident": len(CACHE)}

def hardware_snapshot(torch):
    import platform
    memory = {"totalBytes": None, "availableBytes": None}
    try:
        import psutil
        vm = psutil.virtual_memory()
        memory = {"totalBytes": int(vm.total), "availableBytes": int(vm.available)}
    except Exception:
        if os.name != "nt" and hasattr(os, "sysconf"):
            try:
                page = os.sysconf("SC_PAGE_SIZE")
                memory = {
                    "totalBytes": int(os.sysconf("SC_PHYS_PAGES") * page),
                    "availableBytes": int(os.sysconf("SC_AVPHYS_PAGES") * page)
                }
            except Exception:
                pass
    devices = []
    cuda_available = bool(torch.cuda.is_available())
    cuda_version = getattr(torch.version, "cuda", None)
    hip_version = getattr(torch.version, "hip", None)
    if cuda_available:
        backend = "rocm" if hip_version else "cuda"
        for index in range(torch.cuda.device_count()):
            props = torch.cuda.get_device_properties(index)
            try:
                free_bytes, total_bytes = torch.cuda.mem_get_info(index)
            except Exception:
                free_bytes, total_bytes = None, int(props.total_memory)
            devices.append({
                "index": index,
                "name": torch.cuda.get_device_name(index),
                "backend": backend,
                "vendor": "AMD" if hip_version else "NVIDIA",
                "totalBytes": int(total_bytes or props.total_memory),
                "freeBytes": int(free_bytes) if free_bytes is not None else None,
                "allocatedBytes": int(torch.cuda.memory_allocated(index)),
                "reservedBytes": int(torch.cuda.memory_reserved(index)),
                "capability": list(torch.cuda.get_device_capability(index)) if not hip_version else None
            })
    xpu_available = bool(hasattr(torch, "xpu") and torch.xpu.is_available())
    if xpu_available:
        for index in range(torch.xpu.device_count()):
            props = torch.xpu.get_device_properties(index)
            devices.append({
                "index": index,
                "name": torch.xpu.get_device_name(index),
                "backend": "xpu",
                "vendor": "Intel",
                "totalBytes": int(getattr(props, "total_memory", 0) or 0) or None,
                "freeBytes": None,
                "allocatedBytes": int(torch.xpu.memory_allocated(index)),
                "reservedBytes": int(torch.xpu.memory_reserved(index)),
                "capability": None
            })
    mps_available = bool(getattr(torch.backends, "mps", None) and torch.backends.mps.is_available())
    if mps_available:
        devices.append({"index": 0, "name": "Apple Metal Performance Shaders", "backend": "mps", "vendor": "Apple", "totalBytes": None, "freeBytes": None, "allocatedBytes": None, "reservedBytes": None, "capability": None})
    directml_available = False
    try:
        import torch_directml
        directml_available = torch_directml.device_count() > 0
        for index in range(torch_directml.device_count()):
            devices.append({"index": index, "name": str(torch_directml.device(index)), "backend": "directml", "vendor": "DirectML-compatible", "totalBytes": None, "freeBytes": None, "allocatedBytes": None, "reservedBytes": None, "capability": None})
    except Exception:
        pass
    return {
        "platform": platform.platform(),
        "architecture": platform.machine(),
        "cpuCount": os.cpu_count(),
        "ram": memory,
        "cudaAvailable": cuda_available and not bool(hip_version),
        "cudaVersion": cuda_version,
        "rocmAvailable": bool(hip_version and cuda_available),
        "rocmVersion": hip_version,
        "xpuAvailable": xpu_available,
        "directmlAvailable": directml_available,
        "acceleratorDevices": devices,
        "cudaDevices": [item for item in devices if item["backend"] in ("cuda", "rocm")],
        "mpsAvailable": mps_available
    }


def resident_snapshot():
    items = []
    for key, record in CACHE.items():
        model = record.get("model")
        device_map = getattr(model, "hf_device_map", None) if model is not None else None
        items.append({
            "key": key,
            "task": record.get("task"),
            "lastUsed": record.get("lastUsed"),
            "device": str(getattr(model, "device", "managed/offloaded")) if model is not None else "unknown",
            "deviceMap": device_map,
            "estimatedWeightBytes": int(record.get("estimatedWeightBytes", 0))
        })
    return items


def run(payload):
    op = payload.get("operation")
    p = payload.get("payload") or {}
    if op == "inspect":
        import torch, transformers
        return {
            "torch": torch.__version__,
            "transformers": transformers.__version__,
            **hardware_snapshot(torch),
            "maxResident": MAX_RESIDENT,
            "resident": len(CACHE),
            "residentModels": resident_snapshot(),
            "maxResidentWeightBytes": MAX_RESIDENT_BYTES,
            "estimatedResidentWeightBytes": resident_weight_bytes()
        }
    if op == "download":
        from huggingface_hub import snapshot_download
        repo_id = str(p.get("repoId", ""))
        if "/" not in repo_id or len(repo_id) > 200: raise ValueError("Repositório Hugging Face inválido.")
        destination = str(Path(p["destination"]).resolve())
        snapshot = snapshot_download(repo_id=repo_id, revision=p.get("revision") or "main", local_dir=destination, token=os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN") or None, local_files_only=False)
        return {"downloaded": True, "repoId": repo_id, "revision": p.get("revision") or "main", "path": snapshot}
    if op == "load":
        return load_model(p)
    if op == "unload":
        key = (str(Path(p["modelPath"]).resolve()), p.get("task")) if p.get("modelPath") else None
        return unload(key)
    if op == "generate":
        import torch
        key = model_key(p["modelPath"], "text-generation")
        if key not in CACHE: load_model({**p, "task": "text-generation"})
        item = CACHE[key]
        encoded = item["tokenizer"](p.get("prompt", ""), return_tensors="pt")
        device = item["model"].get_input_embeddings().weight.device
        encoded = {k: v.to(device) for k, v in encoded.items()}
        with torch.inference_mode():
            output = item["model"].generate(**encoded, max_new_tokens=max(1, min(4096, int(p.get("maxTokens", 512)))), do_sample=float(p.get("temperature", 0.7)) > 0, temperature=max(0.01, float(p.get("temperature", 0.7))) if float(p.get("temperature", 0.7)) > 0 else 1.0)
        text = item["tokenizer"].decode(output[0][encoded["input_ids"].shape[1]:], skip_special_tokens=True)
        return {"text": text, "modelPath": p["modelPath"], "task": "text-generation"}
    if op == "embeddings":
        import torch
        key = model_key(p["modelPath"], "embeddings")
        if key not in CACHE: load_model({**p, "task": "embeddings"})
        item = CACHE[key]
        texts = p.get("input") or []
        if isinstance(texts, str): texts = [texts]
        if not texts or len(texts) > 128: raise ValueError("Informe entre 1 e 128 textos para embeddings.")
        if item.get("sentenceTransformer"):
            vectors = item["model"].encode(texts, batch_size=16, convert_to_numpy=True, normalize_embeddings=True).tolist()
            return {"data": vectors, "dimensions": len(vectors[0])}
        vectors = []
        for start in range(0, len(texts), 16):
            encoded = item["tokenizer"](texts[start:start+16], padding=True, truncation=True, max_length=8192, return_tensors="pt")
            device = item["model"].get_input_embeddings().weight.device
            encoded = {k: v.to(device) for k, v in encoded.items()}
            with torch.inference_mode(): hidden = item["model"](**encoded).last_hidden_state
            mask = encoded["attention_mask"].unsqueeze(-1).to(hidden.dtype)
            pooled = (hidden * mask).sum(dim=1) / mask.sum(dim=1).clamp(min=1)
            pooled = torch.nn.functional.normalize(pooled, p=2, dim=1)
            vectors.extend(pooled.float().cpu().tolist())
        return {"data": vectors, "dimensions": len(vectors[0])}
    if op == "vision":
        import torch
        from PIL import Image
        key = model_key(p["modelPath"], "vision")
        if key not in CACHE: load_model({**p, "task": "vision"})
        item = CACHE[key]
        image = Image.open(io.BytesIO(base64.b64decode(p["imageBase64"]))).convert("RGB")
        prompt = p.get("prompt", "Descreva a imagem.")
        messages = [{"role": "user", "content": [{"type": "image", "image": image}, {"type": "text", "text": prompt}]}]
        try: text = item["processor"].apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
        except Exception: text = prompt
        inputs = item["processor"](text=[text], images=[image], return_tensors="pt")
        device = item["model"].get_input_embeddings().weight.device
        inputs = {k: v.to(device) if hasattr(v, "to") else v for k, v in inputs.items()}
        with torch.inference_mode(): output = item["model"].generate(**inputs, max_new_tokens=max(1, min(1024, int(p.get("maxTokens", 256)))))
        return {"text": item["processor"].batch_decode(output, skip_special_tokens=True)[0], "task": "vision"}
    raise ValueError("Operação Transformers desconhecida: " + str(op))

for line in sys.stdin:
    try:
        request = json.loads(line)
        emit(True, run(request))
    except Exception as exc:
        emit(False, error=str(exc) + "\\n" + traceback.format_exc(limit=4))

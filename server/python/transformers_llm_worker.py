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
    import gc, torch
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
    gc.collect()
    if torch.cuda.is_available():
        if hasattr(torch.cuda, "synchronize"):
            torch.cuda.synchronize()
        torch.cuda.empty_cache()
        if hasattr(torch.cuda, "ipc_collect"):
            torch.cuda.ipc_collect()
    if hasattr(torch, "xpu") and torch.xpu.is_available():
        if hasattr(torch.xpu, "synchronize"):
            torch.xpu.synchronize()
        torch.xpu.empty_cache()
    if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available() and hasattr(torch, "mps"):
        if hasattr(torch.mps, "synchronize"):
            torch.mps.synchronize()
        torch.mps.empty_cache()
    return {"unloaded": len(removed), "unloadedKeys": removed, "resident": len(CACHE), "residentModels": resident_snapshot(), "memory": hardware_snapshot(torch)}

def _load_response(torch, model_path, task, device_str, already_loaded=False, sentence_transformer=False):
    hw = hardware_snapshot(torch)
    payload = {
        "loaded": True,
        "alreadyLoaded": already_loaded,
        "modelPath": model_path,
        "task": task,
        "device": device_str,
        "resident": len(CACHE),
        "residentModels": resident_snapshot(torch),
        "memory": hw
    }
    if sentence_transformer:
        payload["sentenceTransformer"] = True
    return payload

def load_model(payload):
    import time, torch
    from transformers import AutoTokenizer, AutoModel, AutoModelForCausalLM
    model_path = str(Path(payload["modelPath"]).resolve())
    task = payload.get("task", "text-generation")
    sentence_transformer = task == "embeddings" and (Path(model_path) / "modules.json").is_file()
    key = model_key(model_path, task)
    if key in CACHE:
        CACHE[key]["lastUsed"] = time.time()
        model_device = str(getattr(CACHE[key].get("model"), "device", "unknown"))
        return _load_response(torch, model_path, task, model_device, already_loaded=True, sentence_transformer=bool(CACHE[key].get("sentenceTransformer")))
    if len(CACHE) >= MAX_RESIDENT:
        raise RuntimeError("Limite de modelos Transformers residentes atingido; descarregue um modelo antes de carregar outro.")
    estimated_bytes = estimate_weight_bytes(model_path)
    if MAX_RESIDENT_BYTES and resident_weight_bytes() + estimated_bytes > MAX_RESIDENT_BYTES:
        raise RuntimeError("Orçamento estimado de pesos residentes excedido; descarregue um modelo ou ajuste MULTIAI_TRANSFORMERS_MAX_RESIDENT_BYTES.")
    device = str(payload.get("device", "auto") or "auto").lower()
    cuda_ok = bool(torch.cuda.is_available())
    xpu_ok = bool(hasattr(torch, "xpu") and torch.xpu.is_available())
    mps_ok = bool(getattr(torch.backends, "mps", None) and torch.backends.mps.is_available())
    if device == "cuda" and not cuda_ok:
        raise RuntimeError("CUDA foi solicitado, mas não está disponível neste runtime.")
    if device == "xpu" and not xpu_ok:
        raise RuntimeError("Intel XPU foi solicitado, mas não está disponível neste runtime.")
    if device == "mps" and not mps_ok:
        raise RuntimeError("Apple MPS foi solicitado, mas não está disponível neste runtime.")
    if device not in ("auto", "cpu", "cuda", "xpu", "mps"):
        raise RuntimeError("Dispositivo Transformers não suportado: " + device)
    resolved_device = device if device != "auto" else ("cuda" if cuda_ok else "xpu" if xpu_ok else "mps" if mps_ok else "cpu")
    dtype_name = payload.get("dtype", "auto")
    dtype = torch.float16 if dtype_name == "float16" else torch.bfloat16 if dtype_name == "bfloat16" else torch.float32
    kwargs = {"local_files_only": True, "trust_remote_code": False, "low_cpu_mem_usage": True}
    if resolved_device in ("cuda", "xpu"):
        kwargs["device_map"] = "auto"
    if dtype_name != "auto":
        kwargs["torch_dtype"] = dtype
    tokenizer = None if task == "vision" or sentence_transformer else AutoTokenizer.from_pretrained(model_path, local_files_only=True, trust_remote_code=False)
    if task == "text-generation":
        model = AutoModelForCausalLM.from_pretrained(model_path, **kwargs)
    elif task == "embeddings" and sentence_transformer:
        from sentence_transformers import SentenceTransformer
        sentence_device = resolved_device if resolved_device in ("cpu", "cuda", "xpu", "mps") else None
        model = SentenceTransformer(model_path, device=sentence_device, trust_remote_code=False)
        CACHE[key] = {"model": model, "tokenizer": None, "task": task, "modelPath": model_path, "device": resolved_device, "sentenceTransformer": True, "estimatedWeightBytes": estimated_bytes, "lastUsed": time.time()}
        return _load_response(torch, model_path, task, str(model.device), sentence_transformer=True)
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
        if resolved_device in ("cpu", "mps") or (resolved_device == "xpu" and "device_map" not in kwargs):
            model.to(resolved_device)
        CACHE[key] = {"model": model, "tokenizer": tokenizer, "processor": processor, "task": task, "modelPath": model_path, "device": resolved_device, "estimatedWeightBytes": estimated_bytes, "lastUsed": time.time()}
        return _load_response(torch, model_path, task, str(getattr(model, "device", resolved_device)))
    else:
        raise ValueError("Tarefa Transformers não suportada: " + str(task))
    if resolved_device in ("cpu", "mps") or (resolved_device == "xpu" and "device_map" not in kwargs):
        model.to(resolved_device)
    CACHE[key] = {"model": model, "tokenizer": tokenizer, "task": task, "modelPath": model_path, "device": resolved_device, "estimatedWeightBytes": estimated_bytes, "lastUsed": time.time()}
    return _load_response(torch, model_path, task, str(getattr(model, "device", resolved_device)))

def hardware_snapshot(torch):
    import platform
    memory = {"totalBytes": None, "availableBytes": None}
    process_rss_bytes = None
    try:
        import psutil
        vm = psutil.virtual_memory()
        memory = {"totalBytes": int(vm.total), "availableBytes": int(vm.available)}
        try:
            process_rss_bytes = int(psutil.Process().memory_info().rss)
        except Exception:
            process_rss_bytes = None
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
        mps_allocated = None
        mps_reserved = None
        if hasattr(torch, "mps"):
            try:
                if hasattr(torch.mps, "current_allocated_memory"):
                    mps_allocated = int(torch.mps.current_allocated_memory())
            except Exception:
                mps_allocated = None
            try:
                if hasattr(torch.mps, "driver_allocated_memory"):
                    mps_reserved = int(torch.mps.driver_allocated_memory())
            except Exception:
                mps_reserved = None
        devices.append({"index": 0, "name": "Apple Metal Performance Shaders", "backend": "mps", "vendor": "Apple", "totalBytes": None, "freeBytes": None, "allocatedBytes": mps_allocated, "reservedBytes": mps_reserved, "capability": None})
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
        "processRssBytes": process_rss_bytes,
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


def resident_snapshot(torch=None):
    items = []
    hw = hardware_snapshot(torch) if torch is not None else None
    devices = (hw or {}).get("acceleratorDevices") or []
    for key, record in CACHE.items():
        model = record.get("model")
        device_map = getattr(model, "hf_device_map", None) if model is not None else None
        device_str = str(getattr(model, "device", record.get("device") or "managed/offloaded")) if model is not None else "unknown"
        allocated_bytes = None
        reserved_bytes = None
        measurement_source = "unavailable"
        if device_str.startswith("cuda") and devices:
            cuda_dev = next((d for d in devices if d.get("backend") in ("cuda", "rocm")), None)
            if cuda_dev:
                allocated_bytes = cuda_dev.get("allocatedBytes")
                reserved_bytes = cuda_dev.get("reservedBytes")
                measurement_source = "torch-cuda-process"
        elif device_str.startswith("mps") and devices:
            mps_dev = next((d for d in devices if d.get("backend") == "mps"), None)
            if mps_dev and (mps_dev.get("allocatedBytes") is not None or mps_dev.get("reservedBytes") is not None):
                allocated_bytes = mps_dev.get("allocatedBytes")
                reserved_bytes = mps_dev.get("reservedBytes")
                measurement_source = "torch-mps-process"
        elif device_str.startswith("cpu") and hw and hw.get("processRssBytes") is not None:
            measurement_source = "psutil-rss-process"
        items.append({
            "key": key,
            "modelPath": record.get("modelPath"),
            "task": record.get("task"),
            "lastUsed": record.get("lastUsed"),
            "device": device_str,
            "deviceMap": device_map,
            "estimatedWeightBytes": int(record.get("estimatedWeightBytes", 0)) if record.get("estimatedWeightBytes") is not None else None,
            "allocatedBytes": allocated_bytes,
            "reservedBytes": reserved_bytes,
            "processRssBytes": (hw or {}).get("processRssBytes"),
            "measurementScope": "process",
            "measurementSource": measurement_source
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
            "residentModels": resident_snapshot(torch),
            "maxResidentWeightBytes": MAX_RESIDENT_BYTES,
            "estimatedResidentWeightBytes": resident_weight_bytes()
        }
    if op == "download":
        from huggingface_hub import snapshot_download
        repo_id = str(p.get("repoId", ""))
        if "/" not in repo_id or len(repo_id) > 200: raise ValueError("Repositório Hugging Face inválido.")
        destination = str(Path(p["destination"]).resolve())
        requested_revision = p.get("revision") or "main"
        resolved_revision = requested_revision
        try:
            from huggingface_hub import HfApi
            info = HfApi(token=os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN") or None).model_info(repo_id, revision=requested_revision)
            if getattr(info, "sha", None):
                resolved_revision = str(info.sha)
        except Exception:
            pass
        snapshot = snapshot_download(repo_id=repo_id, revision=resolved_revision, local_dir=destination, token=os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN") or None, local_files_only=False)
        return {"downloaded": True, "repoId": repo_id, "requestedRevision": requested_revision, "revision": resolved_revision, "path": snapshot}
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
        return {"text": text, "modelPath": p["modelPath"], "task": "text-generation", "device": str(device), "memory": hardware_snapshot(torch)}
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
            return {"data": vectors, "dimensions": len(vectors[0]), "device": str(item["model"].device), "memory": hardware_snapshot(torch)}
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
        return {"data": vectors, "dimensions": len(vectors[0]), "device": str(device), "memory": hardware_snapshot(torch)}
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
        return {"text": item["processor"].batch_decode(output, skip_special_tokens=True)[0], "task": "vision", "device": str(device), "memory": hardware_snapshot(torch)}
    raise ValueError("Operação Transformers desconhecida: " + str(op))

for line in sys.stdin:
    try:
        request = json.loads(line)
        emit(True, run(request))
    except Exception as exc:
        emit(False, error=str(exc) + "\\n" + traceback.format_exc(limit=4))

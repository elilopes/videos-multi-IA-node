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

SUPPORTED_DEVICES = ("auto", "cpu", "cuda", "rocm", "xpu", "mps", "directml")
GENERIC_GPU_NOTES = (
    "Backends suportados via PyTorch/torch_directml: CUDA, AMD ROCm, Intel XPU, Apple MPS e Windows DirectML. "
    "GPUs integradas/genéricas são recomendadas para embeddings e modelos de texto pequenos/médios; "
    "em modo 'auto', falhas ao alocar em GPU genérica fazem fallback seguro para CPU."
)

def _detect_directml():
    try:
        import torch_directml
        count = int(torch_directml.device_count())
        return torch_directml, max(0, count)
    except Exception:
        return None, 0

def _backend_flags(torch):
    hip_version = getattr(getattr(torch, "version", None), "hip", None)
    raw_cuda = bool(torch.cuda.is_available())
    cuda_ok = raw_cuda and not bool(hip_version)
    rocm_ok = raw_cuda and bool(hip_version)
    xpu_ok = bool(hasattr(torch, "xpu") and torch.xpu.is_available())
    mps_ok = bool(getattr(getattr(torch, "backends", None), "mps", None) and torch.backends.mps.is_available())
    directml_mod, directml_count = _detect_directml()
    directml_ok = directml_count > 0
    return {
        "cuda": cuda_ok,
        "rocm": rocm_ok,
        "xpu": xpu_ok,
        "mps": mps_ok,
        "directml": directml_ok,
        "directmlMod": directml_mod,
        "hipVersion": hip_version,
    }

def _recommended_backend(flags):
    for name in ("cuda", "rocm", "xpu", "mps", "directml"):
        if flags.get(name):
            return name
    return "cpu"

def _resolve_device(torch, requested="auto"):
    device = str(requested or "auto").strip().lower()
    if device not in SUPPORTED_DEVICES:
        raise RuntimeError("Dispositivo Transformers não suportado: " + device)
    flags = _backend_flags(torch)
    if device == "cuda" and not flags["cuda"]:
        raise RuntimeError("CUDA foi solicitado, mas não está disponível neste runtime.")
    if device == "rocm" and not flags["rocm"]:
        raise RuntimeError("AMD ROCm foi solicitado, mas não está disponível neste runtime.")
    if device == "xpu" and not flags["xpu"]:
        raise RuntimeError("Intel XPU foi solicitado, mas não está disponível neste runtime.")
    if device == "mps" and not flags["mps"]:
        raise RuntimeError("Apple MPS foi solicitado, mas não está disponível neste runtime.")
    if device == "directml" and not flags["directml"]:
        raise RuntimeError("DirectML foi solicitado, mas não está disponível neste runtime.")
    backend = _recommended_backend(flags) if device == "auto" else device
    if backend == "rocm":
        return backend, "cuda"
    if backend == "directml":
        return backend, flags["directmlMod"].device(0)
    return backend, backend

def _model_device(model, fallback="cpu"):
    if model is None:
        return fallback
    try:
        emb = model.get_input_embeddings()
        if emb is not None and getattr(emb, "weight", None) is not None:
            return emb.weight.device
    except Exception:
        pass
    try:
        return next(model.parameters()).device
    except Exception:
        return getattr(model, "device", fallback)

def _load_response(torch, model_path, task, device_str, already_loaded=False, sentence_transformer=False, backend=None, requested_device=None, fallback_from=None, fallback_reason=None):
    hw = hardware_snapshot(torch)
    payload = {
        "loaded": True,
        "alreadyLoaded": already_loaded,
        "modelPath": model_path,
        "task": task,
        "device": device_str,
        "backend": backend or device_str,
        "requestedDevice": requested_device,
        "resident": len(CACHE),
        "residentModels": resident_snapshot(torch),
        "memory": hw
    }
    if sentence_transformer:
        payload["sentenceTransformer"] = True
    if fallback_from:
        payload["fallbackFrom"] = fallback_from
    if fallback_reason:
        payload["fallbackReason"] = fallback_reason
    return payload

def _execute_model_load(torch, model_path, task, backend, torch_device, dtype_name, sentence_transformer):
    from transformers import AutoTokenizer, AutoModel, AutoModelForCausalLM
    dtype = torch.float16 if dtype_name == "float16" else torch.bfloat16 if dtype_name == "bfloat16" else torch.float32
    kwargs = {"local_files_only": True, "trust_remote_code": False, "low_cpu_mem_usage": True}
    # device_map="auto" apenas em CUDA/ROCm; GPUs integradas/genéricas (XPU/MPS/DirectML) usam .to() direto
    if backend in ("cuda", "rocm"):
        kwargs["device_map"] = "auto"
    if dtype_name != "auto":
        kwargs["torch_dtype"] = dtype
    fallback_from = None
    fallback_reason = None
    tokenizer = None if task == "vision" or sentence_transformer else AutoTokenizer.from_pretrained(model_path, local_files_only=True, trust_remote_code=False)
    processor = None
    if task == "text-generation":
        model = AutoModelForCausalLM.from_pretrained(model_path, **kwargs)
    elif task == "embeddings" and sentence_transformer:
        from sentence_transformers import SentenceTransformer
        if backend == "directml":
            sentence_device = "cpu"
            fallback_from = "directml"
            fallback_reason = "sentence-transformers não oferece suporte nativo a torch_directml; embeddings executados em CPU."
        elif backend == "rocm":
            sentence_device = "cuda"
        else:
            sentence_device = backend if backend in ("cpu", "cuda", "xpu", "mps") else "cpu"
        model = SentenceTransformer(model_path, device=sentence_device, trust_remote_code=False)
        return model, None, None, sentence_device, fallback_from, fallback_reason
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
    else:
        raise ValueError("Tarefa Transformers não suportada: " + str(task))
    if "device_map" not in kwargs:
        model.to(torch_device)
    effective_backend = backend
    return model, tokenizer, processor, effective_backend, fallback_from, fallback_reason

def load_model(payload):
    import gc, time, torch
    model_path = str(Path(payload["modelPath"]).resolve())
    task = payload.get("task", "text-generation")
    sentence_transformer = task == "embeddings" and (Path(model_path) / "modules.json").is_file()
    key = model_key(model_path, task)
    if key in CACHE:
        CACHE[key]["lastUsed"] = time.time()
        cached = CACHE[key]
        model_device = str(_model_device(cached.get("model"), cached.get("device", "unknown")))
        return _load_response(
            torch, model_path, task, model_device,
            already_loaded=True,
            sentence_transformer=bool(cached.get("sentenceTransformer")),
            backend=cached.get("backend"),
            requested_device=cached.get("requestedDevice"),
            fallback_from=cached.get("fallbackFrom"),
            fallback_reason=cached.get("fallbackReason"),
        )
    if len(CACHE) >= MAX_RESIDENT:
        raise RuntimeError("Limite de modelos Transformers residentes atingido; descarregue um modelo antes de carregar outro.")
    estimated_bytes = estimate_weight_bytes(model_path)
    if MAX_RESIDENT_BYTES and resident_weight_bytes() + estimated_bytes > MAX_RESIDENT_BYTES:
        raise RuntimeError("Orçamento estimado de pesos residentes excedido; descarregue um modelo ou ajuste MULTIAI_TRANSFORMERS_MAX_RESIDENT_BYTES.")
    requested_device = str(payload.get("device", "auto") or "auto").strip().lower()
    resolved_backend, torch_device = _resolve_device(torch, requested_device)
    dtype_name = payload.get("dtype", "auto")
    fallback_from = None
    fallback_reason = None
    try:
        model, tokenizer, processor, effective_backend, fallback_from, fallback_reason = _execute_model_load(
            torch, model_path, task, resolved_backend, torch_device, dtype_name, sentence_transformer
        )
    except Exception as exc:
        if requested_device == "auto" and resolved_backend in ("rocm", "xpu", "mps", "directml"):
            gc.collect()
            fallback_from = resolved_backend
            fallback_reason = f"Falha ao alocar em {resolved_backend.upper()}; fallback automático para CPU ({str(exc)[:300]})"
            model, tokenizer, processor, effective_backend, _, _ = _execute_model_load(
                torch, model_path, task, "cpu", "cpu", dtype_name, sentence_transformer
            )
        else:
            raise
    reported_device = str(_model_device(model, effective_backend))
    record = {
        "model": model,
        "tokenizer": tokenizer,
        "task": task,
        "modelPath": model_path,
        "device": reported_device,
        "backend": effective_backend,
        "requestedDevice": requested_device,
        "estimatedWeightBytes": estimated_bytes,
        "lastUsed": time.time()
    }
    if sentence_transformer:
        record["sentenceTransformer"] = True
    if processor is not None:
        record["processor"] = processor
    if fallback_from:
        record["fallbackFrom"] = fallback_from
    if fallback_reason:
        record["fallbackReason"] = fallback_reason
    CACHE[key] = record
    return _load_response(
        torch, model_path, task, reported_device,
        sentence_transformer=sentence_transformer,
        backend=effective_backend,
        requested_device=requested_device,
        fallback_from=fallback_from,
        fallback_reason=fallback_reason,
    )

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
        device_str = str(_model_device(model, record.get("device") or "managed/offloaded")) if model is not None else "unknown"
        backend = str(record.get("backend") or device_str).lower()
        allocated_bytes = None
        reserved_bytes = None
        measurement_source = "unavailable"
        if (device_str.startswith("cuda") or backend in ("cuda", "rocm")) and devices:
            cuda_dev = next((d for d in devices if d.get("backend") in ("cuda", "rocm")), None)
            if cuda_dev:
                allocated_bytes = cuda_dev.get("allocatedBytes")
                reserved_bytes = cuda_dev.get("reservedBytes")
                measurement_source = "torch-rocm-process" if cuda_dev.get("backend") == "rocm" else "torch-cuda-process"
        elif (device_str.startswith("xpu") or backend == "xpu") and devices:
            xpu_dev = next((d for d in devices if d.get("backend") == "xpu"), None)
            if xpu_dev:
                allocated_bytes = xpu_dev.get("allocatedBytes")
                reserved_bytes = xpu_dev.get("reservedBytes")
                measurement_source = "torch-xpu-process"
        elif (device_str.startswith("mps") or backend == "mps") and devices:
            mps_dev = next((d for d in devices if d.get("backend") == "mps"), None)
            if mps_dev and (mps_dev.get("allocatedBytes") is not None or mps_dev.get("reservedBytes") is not None):
                allocated_bytes = mps_dev.get("allocatedBytes")
                reserved_bytes = mps_dev.get("reservedBytes")
                measurement_source = "torch-mps-process"
        elif device_str.startswith("privateuseone") or backend == "directml":
            measurement_source = "psutil-rss-directml-process" if hw and hw.get("processRssBytes") is not None else "directml-unavailable-vram"
        elif device_str.startswith("cpu") and hw and hw.get("processRssBytes") is not None:
            measurement_source = "psutil-rss-process"
        item = {
            "key": key,
            "modelPath": record.get("modelPath"),
            "task": record.get("task"),
            "lastUsed": record.get("lastUsed"),
            "device": device_str,
            "backend": backend,
            "deviceMap": device_map,
            "estimatedWeightBytes": int(record.get("estimatedWeightBytes", 0)) if record.get("estimatedWeightBytes") is not None else None,
            "allocatedBytes": allocated_bytes,
            "reservedBytes": reserved_bytes,
            "processRssBytes": (hw or {}).get("processRssBytes"),
            "measurementScope": "process",
            "measurementSource": measurement_source
        }
        if record.get("fallbackFrom"):
            item["fallbackFrom"] = record.get("fallbackFrom")
        if record.get("fallbackReason"):
            item["fallbackReason"] = record.get("fallbackReason")
        items.append(item)
    return items


def run(payload):
    op = payload.get("operation")
    p = payload.get("payload") or {}
    if op == "inspect":
        import torch, transformers
        hw = hardware_snapshot(torch)
        recommended = _recommended_backend(_backend_flags(torch))
        return {
            "torch": torch.__version__,
            "transformers": transformers.__version__,
            **hw,
            "supportedDevices": list(SUPPORTED_DEVICES),
            "recommendedDevice": recommended,
            "genericGpuNotes": GENERIC_GPU_NOTES,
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
        device = _model_device(item["model"], item.get("device", "cpu"))
        encoded = {k: v.to(device) for k, v in encoded.items()}
        with torch.inference_mode():
            output = item["model"].generate(**encoded, max_new_tokens=max(1, min(4096, int(p.get("maxTokens", 512)))), do_sample=float(p.get("temperature", 0.7)) > 0, temperature=max(0.01, float(p.get("temperature", 0.7))) if float(p.get("temperature", 0.7)) > 0 else 1.0)
        text = item["tokenizer"].decode(output[0][encoded["input_ids"].shape[1]:], skip_special_tokens=True)
        resp = {"text": text, "modelPath": p["modelPath"], "task": "text-generation", "device": str(device), "backend": item.get("backend"), "memory": hardware_snapshot(torch)}
        if item.get("fallbackFrom"): resp["fallbackFrom"] = item["fallbackFrom"]
        if item.get("fallbackReason"): resp["fallbackReason"] = item["fallbackReason"]
        return resp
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
            resp = {"data": vectors, "dimensions": len(vectors[0]), "device": str(item["model"].device), "backend": item.get("backend"), "memory": hardware_snapshot(torch)}
            if item.get("fallbackFrom"): resp["fallbackFrom"] = item["fallbackFrom"]
            if item.get("fallbackReason"): resp["fallbackReason"] = item["fallbackReason"]
            return resp
        vectors = []
        device = _model_device(item["model"], item.get("device", "cpu"))
        for start in range(0, len(texts), 16):
            encoded = item["tokenizer"](texts[start:start+16], padding=True, truncation=True, max_length=8192, return_tensors="pt")
            encoded = {k: v.to(device) for k, v in encoded.items()}
            with torch.inference_mode(): hidden = item["model"](**encoded).last_hidden_state
            mask = encoded["attention_mask"].unsqueeze(-1).to(hidden.dtype)
            pooled = (hidden * mask).sum(dim=1) / mask.sum(dim=1).clamp(min=1)
            pooled = torch.nn.functional.normalize(pooled, p=2, dim=1)
            vectors.extend(pooled.float().cpu().tolist())
        resp = {"data": vectors, "dimensions": len(vectors[0]), "device": str(device), "backend": item.get("backend"), "memory": hardware_snapshot(torch)}
        if item.get("fallbackFrom"): resp["fallbackFrom"] = item["fallbackFrom"]
        if item.get("fallbackReason"): resp["fallbackReason"] = item["fallbackReason"]
        return resp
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
        device = _model_device(item["model"], item.get("device", "cpu"))
        inputs = {k: v.to(device) if hasattr(v, "to") else v for k, v in inputs.items()}
        with torch.inference_mode(): output = item["model"].generate(**inputs, max_new_tokens=max(1, min(1024, int(p.get("maxTokens", 256)))))
        resp = {"text": item["processor"].batch_decode(output, skip_special_tokens=True)[0], "task": "vision", "device": str(device), "backend": item.get("backend"), "memory": hardware_snapshot(torch)}
        if item.get("fallbackFrom"): resp["fallbackFrom"] = item["fallbackFrom"]
        if item.get("fallbackReason"): resp["fallbackReason"] = item["fallbackReason"]
        return resp
    raise ValueError("Operação Transformers desconhecida: " + str(op))

for line in sys.stdin:
    try:
        request = json.loads(line)
        emit(True, run(request))
    except Exception as exc:
        emit(False, error=str(exc) + "\\n" + traceback.format_exc(limit=4))

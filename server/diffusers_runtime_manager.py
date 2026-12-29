"""Shared Diffusers lifecycle manager.

Model adapters declare pipeline specs; this module owns loading, placement,
quantization, LoRA composition, memory diagnostics and teardown.
"""
from __future__ import annotations

import gc
import importlib
import json
import os
import shutil
import sys
from pathlib import Path
from typing import Any

PIPELINE_REGISTRY: dict[str, dict[str, Any]] = {
    "cog2": {
        "version": ">=0.32.2,<1.0", "class": "diffusers.CogVideoXPipeline", "family": "cogvideox", "schedulers": {"ddim": "CogVideoXDDIMScheduler"}, "control_adapter": "cogvideox-fun-control", "control_pipeline_class": "diffusers.CogVideoXFunControlPipeline", "control_video_tasks": ["text-to-video"], "vae_class": "diffusers.AutoencoderKLCogVideoX",
        "mode_classes": {"image-to-video": "diffusers.CogVideoXImageToVideoPipeline"},
        "quantizable_components": ["transformer"], "quantized_component_classes": {"transformer": "diffusers.CogVideoXTransformer3DModel"}, "lora": True,
        "tasks": ["text-to-video", "image-to-video"],
    },
    "cog5": {
        "version": ">=0.32.2,<1.0", "class": "diffusers.CogVideoXPipeline", "family": "cogvideox", "schedulers": {"ddim": "CogVideoXDDIMScheduler"}, "control_adapter": "cogvideox-fun-control", "control_pipeline_class": "diffusers.CogVideoXFunControlPipeline", "control_video_tasks": ["text-to-video"], "vae_class": "diffusers.AutoencoderKLCogVideoX",
        "mode_classes": {"image-to-video": "diffusers.CogVideoXImageToVideoPipeline"},
        "quantizable_components": ["transformer"], "lora": True,
        "tasks": ["text-to-video", "image-to-video"],
    },
    "cog15": {
        "version": ">=0.32.2,<1.0", "class": "diffusers.CogVideoXPipeline", "family": "cogvideox", "schedulers": {"ddim": "CogVideoXDDIMScheduler"}, "control_adapter": "cogvideox-fun-control", "control_pipeline_class": "diffusers.CogVideoXFunControlPipeline", "control_video_tasks": ["text-to-video"], "vae_class": "diffusers.AutoencoderKLCogVideoX",
        "mode_classes": {"image-to-video": "diffusers.CogVideoXImageToVideoPipeline"},
        "quantizable_components": ["transformer"], "lora": True,
        "tasks": ["text-to-video", "image-to-video"],
    },
    "svd": {
        "version": ">=0.32.2,<1.0", "class": "diffusers.StableVideoDiffusionPipeline", "family": "svd", "schedulers": {"euler": "EulerDiscreteScheduler"}, "vae_class": "diffusers.AutoencoderKLTemporalDecoder",
        "mode_classes": {}, "quantizable_components": [], "lora": True,
        "tasks": ["image-to-video"],
    },
    "wan": {
        "version": ">=0.33.0,<1.0", "class": "diffusers.WanPipeline", "family": "wan", "schedulers": {"flowmatch_euler": "FlowMatchEulerDiscreteScheduler"}, "vae_class": "diffusers.AutoencoderKLWan",
        "mode_classes": {}, "quantizable_components": [], "lora": True,
        "tasks": ["text-to-video"],
    },
    "wan-vace": {
        "version": ">=0.34.0,<1.0", "class": "diffusers.WanPipeline", "family": "wan", "schedulers": {"flowmatch_euler": "FlowMatchEulerDiscreteScheduler"},
        "control_adapter": "wan-vace", "control_pipeline_class": "diffusers.WanVACEPipeline",
        "control_video_tasks": ["text-to-video"],
        "vae_class": "diffusers.AutoencoderKLWan",
        "mode_classes": {}, "quantizable_components": [], "lora": True,
        "tasks": ["text-to-video"],
    },
    "hunyuan": {
        "version": ">=0.32.0,<1.0", "class": "diffusers.HunyuanVideoPipeline", "family": "hunyuan", "schedulers": {"flowmatch_euler": "FlowMatchEulerDiscreteScheduler"}, "vae_class": "diffusers.AutoencoderKLHunyuanVideo",
        "mode_classes": {}, "quantizable_components": [], "lora": True,
        "tasks": ["text-to-video"],
    },
    "ltx": {
        "version": ">=0.32.0,<1.0", "class": "diffusers.LTXPipeline", "family": "ltx", "schedulers": {"flowmatch_euler": "FlowMatchEulerDiscreteScheduler"}, "vae_class": "diffusers.AutoencoderKLLTXVideo",
        "mode_classes": {}, "quantizable_components": [], "lora": True,
        "tasks": ["text-to-video"],
    },
    "animatediff-controlnet": {
        "version": ">=0.30.0,<1.0", "class": "diffusers.AnimateDiffControlNetPipeline", "family": "animatediff", "schedulers": {"euler": "EulerDiscreteScheduler", "euler_a": "EulerAncestralDiscreteScheduler", "heun": "HeunDiscreteScheduler", "ddim": "DDIMScheduler", "dpmpp_2m": "DPMSolverMultistepScheduler", "dpmpp_sde": "DPMSolverMultistepScheduler", "unipc": "UniPCMultistepScheduler"},
        "control_adapter": "animatediff-controlnet", "controlnet_class": "diffusers.ControlNetModel", "motion_adapter_class": "diffusers.MotionAdapter", "vae_class": "diffusers.AutoencoderKL",
        "requires_controlnet": True, "mode_classes": {}, "quantizable_components": [],
        "lora": True, "tasks": ["text-to-video"],
    },
}

DTYPES = {"float16": "float16", "bfloat16": "bfloat16", "float32": "float32"}
QUANTIZATIONS = {"none", "int4", "int8", "fp8"}
OFFLOADS = {"none", "model", "sequential"}
SUPPORTED_DEVICE_BACKENDS = {"auto", "cpu", "cuda", "rocm", "xpu", "directml", "mps"}


def parse_device_spec(value: str | None) -> tuple[str, int | None, str]:
    """Parse device strings such as auto, cpu, cuda, cuda:1, rocm:0, xpu:0, directml:0, mps."""
    raw = str(value or "auto").strip().lower()
    if not raw or raw == "auto":
        return "auto", None, "auto"
    if ":" in raw:
        backend, idx_raw = raw.split(":", 1)
        if backend not in {"cuda", "rocm", "xpu", "directml"} or not idx_raw.isdigit():
            raise RuntimeError("Especificação de dispositivo inválida: " + str(value))
        index = int(idx_raw)
        return backend, index, f"{backend}:{index}"
    if raw not in SUPPORTED_DEVICE_BACKENDS:
        raise RuntimeError("Dispositivo não suportado: " + str(value))
    return raw, None, raw


def _directml_module():
    try:
        import torch_directml  # type: ignore
        return torch_directml if torch_directml.device_count() > 0 else None
    except Exception:
        return None


def resolve_torch_device(torch, requested: str | None = "auto") -> dict[str, Any]:
    """Resolve requested device/index to logical backend label and PyTorch device argument."""
    backend, index, canonical = parse_device_spec(requested)
    hip_version = getattr(getattr(torch, "version", None), "hip", None)
    cuda_available = bool(hasattr(torch, "cuda") and torch.cuda.is_available())
    rocm_available = bool(hip_version and cuda_available)
    nvidia_cuda_available = bool(cuda_available and not hip_version)
    xpu_available = bool(hasattr(torch, "xpu") and torch.xpu.is_available())
    mps_available = bool(hasattr(torch, "backends") and hasattr(torch.backends, "mps") and torch.backends.mps.is_available())
    dml = _directml_module()
    directml_available = bool(dml is not None)

    if backend == "auto":
        if nvidia_cuda_available:
            backend, canonical = "cuda", "cuda"
        elif rocm_available:
            backend, canonical = "rocm", "rocm"
        elif xpu_available:
            backend, canonical = "xpu", "xpu"
        elif mps_available:
            backend, canonical = "mps", "mps"
        elif directml_available:
            backend, canonical = "directml", "directml"
        else:
            backend, canonical = "cpu", "cpu"

    if backend == "cuda":
        if not cuda_available:
            raise RuntimeError("CUDA foi solicitado, mas não está disponível neste ambiente PyTorch.")
        if index is not None and index >= torch.cuda.device_count():
            raise RuntimeError(f"Dispositivo {canonical} inexistente (disponíveis: {torch.cuda.device_count()}).")
        torch_device = f"cuda:{index}" if index is not None else "cuda"
        logical = f"rocm:{index}" if (rocm_available and index is not None) else ("rocm" if rocm_available else torch_device)
        return {"backend": "rocm" if rocm_available else "cuda", "logicalDevice": logical, "torchDevice": torch_device, "deviceIndex": index, "cudaLike": True}

    if backend == "rocm":
        if not rocm_available:
            raise RuntimeError("AMD ROCm foi solicitado, mas torch.version.hip / GPU ROCm não está disponível.")
        if index is not None and index >= torch.cuda.device_count():
            raise RuntimeError(f"Dispositivo {canonical} inexistente (disponíveis: {torch.cuda.device_count()}).")
        torch_device = f"cuda:{index}" if index is not None else "cuda"
        logical = f"rocm:{index}" if index is not None else "rocm"
        return {"backend": "rocm", "logicalDevice": logical, "torchDevice": torch_device, "deviceIndex": index, "cudaLike": True}

    if backend == "xpu":
        if not xpu_available:
            raise RuntimeError("Intel XPU foi solicitado, mas torch.xpu não está disponível neste ambiente PyTorch.")
        if index is not None and index >= torch.xpu.device_count():
            raise RuntimeError(f"Dispositivo {canonical} inexistente (disponíveis: {torch.xpu.device_count()}).")
        torch_device = f"xpu:{index}" if index is not None else "xpu"
        return {"backend": "xpu", "logicalDevice": torch_device, "torchDevice": torch_device, "deviceIndex": index, "cudaLike": False}

    if backend == "directml":
        if not directml_available:
            raise RuntimeError("Windows DirectML foi solicitado, mas torch_directml não está disponível.")
        count = dml.device_count()
        dml_index = 0 if index is None else index
        if dml_index >= count:
            raise RuntimeError(f"Dispositivo {canonical} inexistente (disponíveis: {count}).")
        return {"backend": "directml", "logicalDevice": f"directml:{dml_index}" if index is not None else "directml", "torchDevice": dml.device(dml_index), "deviceIndex": dml_index, "cudaLike": False}

    if backend == "mps":
        if not mps_available:
            raise RuntimeError("Apple MPS foi solicitado, mas não está disponível neste ambiente PyTorch.")
        return {"backend": "mps", "logicalDevice": "mps", "torchDevice": "mps", "deviceIndex": 0, "cudaLike": False}

    return {"backend": "cpu", "logicalDevice": "cpu", "torchDevice": "cpu", "deviceIndex": None, "cudaLike": False}



MODEL_ID_ALIASES = {"cogvideox-2b": "cog2", "cogvideox-5b": "cog5", "cogvideox-1.5": "cog15", "stable-video-diffusion": "svd", "wan2.1": "wan", "wan2.2": "wan", "hunyuanvideo": "hunyuan", "ltx-video": "ltx"}

def canonical_model_id(model_id: str) -> str:
    value = str(model_id or "").strip().lower()
    return MODEL_ID_ALIASES.get(value, value)

def infer_model_family(value: str) -> str | None:
    text = str(value or "").lower()
    if "cogvideo" in text: return "cogvideox"
    if "wan" in text: return "wan"
    if "hunyuan" in text: return "hunyuan"
    if "ltx" in text: return "ltx"
    if "stable-video" in text or "svd" in text: return "svd"
    if "animatediff" in text: return "animatediff"
    return None

def inspect_component_metadata(component_path: str) -> dict[str, Any]:
    """Read Diffusers config, PEFT adapter config and SafeTensors metadata."""
    target = Path(component_path).resolve()
    candidates = (
        [target / "adapter_config.json", target / "config.json", target / "model_index.json"]
        if target.is_dir() else
        [target.with_suffix(target.suffix + ".json"), target.parent / "adapter_config.json", target.parent / "config.json"]
    )
    merged: dict[str, Any] = {}
    sources: list[str] = []
    for candidate in candidates:
        if not candidate.is_file():
            continue
        try:
            data = json.loads(candidate.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                merged.update(data)
                sources.append(candidate.name)
        except (OSError, json.JSONDecodeError):
            continue
    if target.is_file() and target.suffix.lower() == ".safetensors":
        try:
            from safetensors import safe_open
            with safe_open(str(target), framework="pt", device="cpu") as handle:
                metadata = handle.metadata() or {}
            for key, value in metadata.items():
                if key in {"modelspec.architecture", "modelspec.title", "ss_base_model_version", "ss_sd_model_name", "ss_network_module", "ss_network_dim", "ss_network_alpha"}:
                    merged.setdefault(key, value)
            # Common trainer metadata stores a JSON model specification in a single key.
            for key in ("modelspec", "multiai", "adapter_config"):
                raw = metadata.get(key)
                if raw:
                    try:
                        parsed = json.loads(raw)
                        if isinstance(parsed, dict):
                            merged.update(parsed)
                    except (TypeError, json.JSONDecodeError):
                        pass
            if metadata:
                sources.append("safetensors-metadata")
        except (ImportError, OSError, ValueError):
            # Loading the component later remains the authoritative runtime check.
            pass
    if sources:
        merged["_metadata_file"] = ",".join(sources)
    return merged


def validate_component_compatibility(model_id: str, component_path: str, kind: str, spec: dict[str, Any] | None = None) -> dict[str, Any]:
    model_key = canonical_model_id(model_id)
    model_spec = spec or PIPELINE_REGISTRY.get(model_key, {})
    metadata = inspect_component_metadata(component_path)
    expected_family = model_spec.get("family")
    declared_model = (metadata.get("modelId") or metadata.get("model_id") or metadata.get("base_model")
                      or metadata.get("baseModel") or metadata.get("base_model_name_or_path")
                      or metadata.get("ss_sd_model_name"))
    compatible = metadata.get("compatible_models") or metadata.get("compatibleModels")
    if isinstance(compatible, str):
        compatible = [item.strip() for item in compatible.split(",") if item.strip()]
    declared_family = (metadata.get("architecture") or metadata.get("model_family") or metadata.get("family")
                       or metadata.get("modelspec.architecture")
                       or (infer_model_family(str(declared_model)) if declared_model else None))
    exact_match = bool(declared_model and canonical_model_id(str(declared_model)) == model_key)
    compatible_match = isinstance(compatible, list) and any(
        canonical_model_id(str(item)) == model_key
        or (expected_family and infer_model_family(str(item)) == expected_family)
        for item in compatible
    )
    family_only = False
    if declared_model and not exact_match and not compatible_match:
        declared_model_family = infer_model_family(str(declared_model))
        if expected_family and declared_model_family == expected_family:
            family_only = True
        else:
            raise RuntimeError(kind + " declara compatibilidade com " + str(declared_model) + ", não com " + model_id + ".")
    if isinstance(compatible, list) and compatible and not (exact_match or compatible_match):
        raise RuntimeError(kind + " não declara compatibilidade com o modelo " + model_id + ".")
    if declared_family and expected_family:
        normalized_family = str(declared_family).lower()
        if normalized_family not in {expected_family, model_key} and infer_model_family(normalized_family) != expected_family:
            raise RuntimeError(kind + " pertence à família " + str(declared_family) + ", incompatível com " + expected_family + ".")
    expected_classes = {
        "vae": model_spec.get("vae_class", "diffusers.AutoencoderKL"),
        "controlnet": model_spec.get("controlnet_class"),
        "motionadapter": model_spec.get("motion_adapter_class"),
        "motion_adapter": model_spec.get("motion_adapter_class"),
    }
    expected_class = expected_classes.get(kind.lower())
    declared_class = metadata.get("_class_name") or metadata.get("class_name") or metadata.get("architectures")
    if isinstance(declared_class, list):
        declared_class = declared_class[0] if declared_class else None
    if expected_class and declared_class:
        expected_name = str(expected_class).rsplit(".", 1)[-1]
        declared_name = str(declared_class).rsplit(".", 1)[-1]
        if declared_name != expected_name:
            raise RuntimeError(kind + " declara classe " + declared_name + "; a arquitetura " + model_id + " exige " + expected_name + ".")
    if exact_match or compatible_match:
        status = "metadata-verified"
    elif family_only or declared_family:
        status = "family-only"
    else:
        status = "runtime-validation"
    return {"status": status, "modelId": model_key, "family": expected_family,
            "declaredModel": str(declared_model) if declared_model else None,
            "declaredClass": str(declared_class) if declared_class else None,
            "metadata": metadata.get("_metadata_file")}

def register_pipeline_spec(model_id: str, spec: dict[str, Any]) -> None:
    if not model_id or not isinstance(spec, dict) or not isinstance(spec.get("class"), str):
        raise ValueError("Pipeline spec precisa de model_id e caminho de classe.")
    PIPELINE_REGISTRY[model_id] = dict(spec)


def _resolve_class(path: str):
    module_name, _, attr = path.rpartition(".")
    if not module_name or not attr:
        raise RuntimeError("Caminho de classe Diffusers inválido: " + path)
    return getattr(importlib.import_module(module_name), attr)


def _version_ok(installed: str, constraint: str) -> bool:
    try:
        from packaging.specifiers import SpecifierSet
        from packaging.version import Version
        return Version(installed) in SpecifierSet(constraint)
    except Exception:
        return False


def _dtype(torch, name: str):
    if name not in DTYPES:
        raise RuntimeError("Precisão não suportada: " + str(name))
    value = getattr(torch, DTYPES[name])
    if name == "bfloat16" and torch.cuda.is_available() and not torch.cuda.is_bf16_supported():
        raise RuntimeError("A GPU não oferece suporte BF16.")
    if name == "float16" and not torch.cuda.is_available() and not (hasattr(torch.backends, "mps") and torch.backends.mps.is_available()):
        return torch.float32
    return value


def _has_module(name: str) -> bool:
    try:
        return importlib.util.find_spec(name) is not None
    except (ImportError, ModuleNotFoundError, ValueError):
        return False


def memory_snapshot(torch=None) -> dict[str, Any]:
    process_rss_bytes = None
    try:
        import psutil
        vm = psutil.virtual_memory()
        ram = {"available": True, "totalBytes": int(vm.total), "availableBytes": int(vm.available),
               "usedBytes": int(vm.used), "percent": float(vm.percent)}
        try:
            process_rss_bytes = int(psutil.Process().memory_info().rss)
        except Exception:
            process_rss_bytes = None
    except Exception as exc:
        ram = {"available": False, "reason": str(exc)[:300]}
    mps_available = bool(torch is not None and hasattr(torch, 'backends') and hasattr(torch.backends, 'mps') and torch.backends.mps.is_available())
    mps_info: dict[str, Any] = {"available": mps_available, "allocatedBytes": None, "reservedBytes": None}
    if mps_available and hasattr(torch, 'mps'):
        try:
            if hasattr(torch.mps, 'current_allocated_memory'):
                mps_info["allocatedBytes"] = int(torch.mps.current_allocated_memory())
        except Exception:
            mps_info["allocatedBytes"] = None
        try:
            if hasattr(torch.mps, 'driver_allocated_memory'):
                mps_info["reservedBytes"] = int(torch.mps.driver_allocated_memory())
        except Exception:
            mps_info["reservedBytes"] = None
    hip_version = getattr(getattr(torch, 'version', None), 'hip', None) if torch is not None else None
    cuda_available = bool(torch is not None and hasattr(torch, 'cuda') and torch.cuda.is_available())
    cuda_devices = []
    if cuda_available:
        for index in range(torch.cuda.device_count()):
            props = torch.cuda.get_device_properties(index)
            try:
                free, total = torch.cuda.mem_get_info(index)
            except Exception:
                free, total = None, getattr(props, 'total_memory', None)
            try:
                capability = list(torch.cuda.get_device_capability(index))
            except Exception:
                capability = None
            cuda_devices.append({
                "index": index,
                "name": torch.cuda.get_device_name(index),
                "backend": "rocm" if hip_version else "cuda",
                "totalBytes": int(total) if total is not None else None,
                "freeBytes": int(free) if free is not None else None,
                "allocatedBytes": int(torch.cuda.memory_allocated(index)),
                "reservedBytes": int(torch.cuda.memory_reserved(index)),
                "capability": capability,
            })
    xpu_available = bool(torch is not None and hasattr(torch, 'xpu') and torch.xpu.is_available())
    xpu_devices = []
    if xpu_available:
        for index in range(torch.xpu.device_count()):
            props = torch.xpu.get_device_properties(index)
            total_mem = getattr(props, 'total_memory', None)
            xpu_devices.append({
                "index": index,
                "name": torch.xpu.get_device_name(index),
                "backend": "xpu",
                "totalBytes": int(total_mem) if total_mem else None,
                "freeBytes": None,
                "allocatedBytes": int(torch.xpu.memory_allocated(index)),
                "reservedBytes": int(torch.xpu.memory_reserved(index)),
            })
    dml = _directml_module() if torch is not None else None
    directml_devices = []
    if dml is not None:
        for index in range(dml.device_count()):
            directml_devices.append({
                "index": index,
                "name": str(dml.device(index)),
                "backend": "directml",
                "totalBytes": None,
                "freeBytes": None,
                "allocatedBytes": None,
                "reservedBytes": None,
            })
    return {
        "ram": ram,
        "processRssBytes": process_rss_bytes,
        "cuda": {"available": bool(cuda_available and not hip_version), "devices": [] if hip_version else cuda_devices},
        "rocm": {"available": bool(cuda_available and hip_version), "version": hip_version, "devices": cuda_devices if hip_version else []},
        "xpu": {"available": xpu_available, "devices": xpu_devices},
        "directml": {"available": bool(directml_devices), "devices": directml_devices},
        "mps": mps_info,
    }


def _sum_weight_bytes(target: Path) -> int:
    total = 0
    if not target.exists():
        return 0
    if target.is_file():
        if target.suffix.lower() in {".safetensors", ".bin", ".pt", ".pth", ".ckpt"}:
            try:
                return int(target.stat().st_size)
            except OSError:
                return 0
        return 0
    for item in target.rglob("*"):
        if item.is_file() and item.suffix.lower() in {".safetensors", ".bin", ".pt", ".pth", ".ckpt"}:
            try:
                total += int(item.stat().st_size)
            except OSError:
                pass
    return total


def estimate_vram(model_path: str, dtype_name: str, quantization: str = "none",
                  width: int = 1280, height: int = 720, frames: int = 49,
                  extra_paths: list[str] | None = None) -> dict[str, Any]:
    root = Path(model_path)
    weight_bytes = _sum_weight_bytes(root)
    extra_bytes = 0
    if extra_paths:
        seen = {str(root.resolve())} if root.exists() else set()
        for raw_path in extra_paths:
            if not raw_path:
                continue
            candidate = Path(raw_path)
            try:
                resolved = str(candidate.resolve())
            except OSError:
                continue
            if resolved in seen:
                continue
            seen.add(resolved)
            extra_bytes += _sum_weight_bytes(candidate)
    if weight_bytes <= 0:
        return {
            "estimable": False,
            "estimatedModelBytes": None,
            "estimatedExtraBytes": extra_bytes if extra_bytes > 0 else None,
            "estimatedActivationBytes": None,
            "estimatedPeakBytes": None,
            "confidence": "unavailable",
            "note": "Não foi possível estimar a memória: nenhum arquivo de peso encontrado ou legível no caminho informado."
        }
    multiplier = {"float16": 1.0, "bfloat16": 1.0, "float32": 2.0}.get(dtype_name, 1.0)
    if quantization == "int8":
        multiplier *= 0.62
    elif quantization == "int4":
        multiplier *= 0.38
    elif quantization == "fp8":
        multiplier *= 0.55
    # A heuristic, deliberately labelled as an estimate: activations vary by architecture.
    activation = int(max(1, width * height * max(1, frames)) * 1.6)
    model_bytes = int(weight_bytes * multiplier)
    estimated_extra = int(extra_bytes * multiplier) if extra_bytes > 0 else 0
    estimated = model_bytes + estimated_extra + activation
    return {
        "estimable": True,
        "estimatedModelBytes": model_bytes,
        "estimatedExtraBytes": estimated_extra,
        "estimatedActivationBytes": activation,
        "estimatedPeakBytes": estimated,
        "confidence": "heuristic",
        "note": "Estimativa aproximada; resolução, frames, atenção, VAE, LoRAs e arquitetura alteram o pico real."
    }


class DiffusersRuntimeManager:
    def __init__(self):
        self.pipeline = None
        self.model_id = None
        self.model_path = None
        self.spec = None
        self.adapter_names: list[str] = []
        self.compatibility_report: list[dict[str, Any]] = []
        self.device = "cpu"
        self.options: dict[str, Any] = {}

    def capabilities(self, model_id: str | None = None) -> dict[str, Any]:
        result = {"python": sys.version.split()[0], "registry": PIPELINE_REGISTRY,
                  "installed": {}, "memory": None}
        try:
            import torch
            import diffusers
            result["installed"] = {"torch": torch.__version__, "diffusers": diffusers.__version__}
            snapshot = memory_snapshot(torch)
            result["memory"] = snapshot
            cuda_count = len(snapshot.get("cuda", {}).get("devices", []))
            rocm_count = len(snapshot.get("rocm", {}).get("devices", []))
            xpu_count = len(snapshot.get("xpu", {}).get("devices", []))
            dml_count = len(snapshot.get("directml", {}).get("devices", []))
            result["features"] = {
                "cuda": bool(snapshot["cuda"]["available"]),
                "rocm": bool(snapshot["rocm"]["available"]),
                "xpu": bool(snapshot["xpu"]["available"]),
                "directml": bool(snapshot["directml"]["available"]),
                "mps": bool(snapshot["mps"]["available"]),
                "multiGpu": max(cuda_count, rocm_count, xpu_count, dml_count) >= 2,
                "bf16": bool(torch.cuda.is_available() and torch.cuda.is_bf16_supported()),
                "bitsandbytes": _has_module("bitsandbytes"),
                "peft": _has_module("peft"),
                "quanto": _has_module("optimum.quanto"),
                "torchao": _has_module("torchao"),
            }
            if model_id:
                spec = PIPELINE_REGISTRY.get(model_id)
                if spec:
                    result["model"] = {"modelId": model_id, "class": spec["class"],
                        "versionCompatible": _version_ok(diffusers.__version__, spec.get("version", "")),
                        "tasks": spec.get("tasks", []), "quantizableComponents": spec.get("quantizable_components", []),
                        "lora": bool(spec.get("lora")), "vaeClass": spec.get("vae_class"),
                        "controlAdapter": spec.get("control_adapter"), "controlVideoTasks": spec.get("control_video_tasks", []),
                        "schedulers": spec.get("schedulers", {})}
        except Exception as exc:
            result["error"] = str(exc)[:1000]
        return result

    def _quantization_config(self, torch, dtype, quantization: str, spec: dict[str, Any]):
        if quantization == "none":
            return None
        if quantization not in QUANTIZATIONS:
            raise RuntimeError("Quantização inválida.")
        if quantization == "fp8":
            raise RuntimeError("FP8 não está habilitado: nenhum quantizador FP8 foi homologado para este pipeline/checkpoint.")
        if not spec.get("quantizable_components"):
            raise RuntimeError("Este pipeline não declara componentes compatíveis com quantização.")
        try:
            from transformers import BitsAndBytesConfig
            import bitsandbytes  # noqa: F401
        except Exception as exc:
            raise RuntimeError("INT4/INT8 requer transformers e bitsandbytes funcionais: " + str(exc))
        if not torch.cuda.is_available():
            raise RuntimeError("INT4/INT8 bitsandbytes exige CUDA neste runtime.")
        args = {"load_in_8bit": quantization == "int8", "load_in_4bit": quantization == "int4"}
        if quantization == "int4":
            args["bnb_4bit_compute_dtype"] = dtype
        return BitsAndBytesConfig(**args)

    def load(self, model_id: str, model_path: str, mode: str = "text-to-video",
             options: dict[str, Any] | None = None):
        import torch
        import diffusers
        model_id = canonical_model_id(model_id)
        options = dict(options or {})
        if self.pipeline is not None and self.model_id == model_id and self.model_path == str(model_path) and self.options == options:
            return self.pipeline
        spec = PIPELINE_REGISTRY.get(model_id)
        if not spec:
            return self._load_generic(model_id, model_path, mode, options)
        if not _version_ok(diffusers.__version__, spec.get("version", "")):
            raise RuntimeError("Diffusers " + diffusers.__version__ + " incompatível; esperado " + spec["version"])
        control_video = bool(options.get("control_video"))
        if spec.get("requires_controlnet"):
            if not options.get("controlnet_path") or not options.get("motion_adapter_path"):
                raise RuntimeError("AnimateDiff ControlNet exige um checkpoint ControlNet e um MotionAdapter compatíveis.")
            if mode not in spec.get("tasks", []):
                raise RuntimeError("O adaptador AnimateDiff ControlNet não declara suporte a " + mode + ".")
            offload = options.get("offload", "none")
            quantization = options.get("quantization", "none")
            dtype_name = options.get("dtype", "float16")
            placement = options.get("device", "auto")
            if offload not in OFFLOADS:
                raise RuntimeError("Estratégia de offload inválida para AnimateDiff ControlNet.")
            if quantization != "none":
                raise RuntimeError("Este adaptador AnimateDiff não declara quantização validada.")
            device_info = resolve_torch_device(torch, placement)
            resolved = device_info["logicalDevice"]
            torch_target = device_info["torchDevice"]
            if offload != "none" and not device_info["cudaLike"]:
                raise RuntimeError("CPU offload exige CUDA/ROCm neste adaptador.")
            dtype = _dtype(torch, dtype_name)
            pipeline_class = _resolve_class(spec["class"])
            control_class = _resolve_class(spec["controlnet_class"])
            motion_class = _resolve_class(spec["motion_adapter_class"])
            control_path = Path(options["controlnet_path"]).resolve()
            motion_path = Path(options["motion_adapter_path"]).resolve()
            if not control_path.exists() or not motion_path.exists(): raise FileNotFoundError("ControlNet ou MotionAdapter não encontrado.")
            control_compatibility = validate_component_compatibility(model_id, str(control_path), "ControlNet", spec)
            motion_compatibility = validate_component_compatibility(model_id, str(motion_path), "MotionAdapter", spec)
            load_kwargs = {"torch_dtype": dtype, "local_files_only": True}
            control_loader = getattr(control_class, "from_single_file", None) if control_path.is_file() else control_class.from_pretrained
            motion_loader = getattr(motion_class, "from_single_file", None) if motion_path.is_file() else motion_class.from_pretrained
            if not callable(control_loader) or not callable(motion_loader):
                raise RuntimeError("A classe registrada não oferece carregamento single-file para ControlNet/MotionAdapter.")
            control = control_loader(str(control_path), **load_kwargs)
            motion = motion_loader(str(motion_path), **load_kwargs)
            if not isinstance(control, control_class):
                raise RuntimeError("O loader ControlNet retornou " + control.__class__.__name__ + "; esperado " + control_class.__name__ + ".")
            if not isinstance(motion, motion_class):
                raise RuntimeError("O loader MotionAdapter retornou " + motion.__class__.__name__ + "; esperado " + motion_class.__name__ + ".")
            self.unload()
            self.compatibility_report.extend([
                {"kind": "controlnet", **control_compatibility, "status": "runtime-validated"},
                {"kind": "motion_adapter", **motion_compatibility, "status": "runtime-validated"},
            ])
            self.pipeline = pipeline_class.from_pretrained(model_path, controlnet=control, motion_adapter=motion, **load_kwargs)
            try:
                import inspect
                if "control_image" not in inspect.signature(self.pipeline.__call__).parameters:
                    raise RuntimeError("AnimateDiff ControlNet carregado, mas não declara o parâmetro control_image.")
                self.model_id, self.model_path, self.spec, self.options = model_id, str(model_path), spec, options
                self.device = resolved
                self.torch_device = torch_target
                if options.get("vae_path"):
                    if not hasattr(self.pipeline, "vae"): raise RuntimeError("Este pipeline não expõe VAE substituível.")
                    self.pipeline.vae = self.load_vae_component(options["vae_path"])
                self._apply_loras(options.get("loras", []))
                if device_info["cudaLike"]:
                    if offload == "model":
                        self.pipeline.enable_model_cpu_offload(gpu_id=device_info["deviceIndex"] or 0) if device_info["deviceIndex"] is not None else self.pipeline.enable_model_cpu_offload()
                    elif offload == "sequential":
                        self.pipeline.enable_sequential_cpu_offload(gpu_id=device_info["deviceIndex"] or 0) if device_info["deviceIndex"] is not None else self.pipeline.enable_sequential_cpu_offload()
                    else:
                        self.pipeline.to(torch_target)
                elif hasattr(self.pipeline, "to"):
                    self.pipeline.to(torch_target)
                return self.pipeline
            except Exception:
                self.unload()
                raise
        if control_video:
            if mode not in spec.get("control_video_tasks", []):
                raise RuntimeError("O adaptador não declara condicionamento de vídeo para " + mode + ".")
            pipeline_class_path = spec.get("control_pipeline_class")
            if not pipeline_class_path:
                raise RuntimeError("Este modelo não registra um pipeline de vídeo controlado.")
        else:
            if mode not in spec.get("tasks", []):
                raise RuntimeError("O adaptador não declara suporte a " + mode + ".")
            pipeline_class_path = spec.get("mode_classes", {}).get(mode, spec["class"])
        offload = options.get("offload", "none")
        quantization = options.get("quantization", "none")
        placement = options.get("device", "auto")
        if offload not in OFFLOADS:
            raise RuntimeError("Estratégia de offload inválida.")
        device_info = resolve_torch_device(torch, placement)
        resolved_device = device_info["logicalDevice"]
        torch_target = device_info["torchDevice"]
        dtype_name = options.get("dtype", "float16" if device_info["backend"] in {"cuda", "rocm", "xpu", "directml", "mps"} else "float32")
        if offload != "none" and not device_info["cudaLike"]:
            raise RuntimeError("CPU offload do Diffusers requer execução CUDA/ROCm; selecione device=auto/cuda/rocm.")
        if quantization != "none" and not device_info["cudaLike"]:
            raise RuntimeError("Quantização bitsandbytes requer CUDA neste runtime.")
        dtype = _dtype(torch, dtype_name)
        if quantization != "none" and offload != "none":
            raise RuntimeError("Este adaptador não homologou CPU offload combinado com componentes bitsandbytes quantizados; desative offload ou quantização.")
        if offload == "model" and not hasattr(_resolve_class(pipeline_class_path), "enable_model_cpu_offload"):
            raise RuntimeError("A classe de pipeline não oferece enable_model_cpu_offload().")
        if offload == "sequential" and not hasattr(_resolve_class(pipeline_class_path), "enable_sequential_cpu_offload"):
            raise RuntimeError("A classe de pipeline não oferece enable_sequential_cpu_offload().")
        quant_config = self._quantization_config(torch, dtype, quantization, spec)
        pipeline_class = _resolve_class(pipeline_class_path)
        load_kwargs = {"torch_dtype": dtype, "local_files_only": True}
        if quant_config is not None:
            component = spec["quantizable_components"][0]
            component_class_path = spec.get("quantized_component_classes", {}).get(component)
            if not component_class_path:
                raise RuntimeError("O registro do modelo não fornece classe de componente quantizado validada.")
            component_class = _resolve_class(component_class_path)
            load_kwargs[component] = component_class.from_pretrained(
                model_path, subfolder=component, quantization_config=quant_config,
                torch_dtype=dtype, local_files_only=True)
        self.unload()
        model_target = Path(model_path).resolve()
        if model_target.is_file():
            single_file_loader = getattr(pipeline_class, "from_single_file", None)
            if not callable(single_file_loader):
                raise RuntimeError("O adaptador " + model_id + " não oferece from_single_file(); forneça um diretório Diffusers com model_index.json.")
            self.pipeline = single_file_loader(str(model_target), **load_kwargs)
        else:
            # Preserve the caller's canonical path spelling; Path.resolve() may
            # rewrite drive/user casing on Windows and break cache identity.
            self.pipeline = pipeline_class.from_pretrained(model_path, **load_kwargs)
        self.model_id, self.model_path, self.spec, self.options = model_id, str(model_path), spec, options
        self.device = resolved_device
        self.torch_device = torch_target
        try:
            if options.get("vae_path"):
                if not hasattr(self.pipeline, "vae"):
                    raise RuntimeError("Este pipeline não expõe um componente VAE substituível.")
                self.pipeline.vae = self.load_vae_component(options["vae_path"])
            self._apply_loras(options.get("loras", []))
            if device_info["cudaLike"]:
                if offload == "model":
                    self.pipeline.enable_model_cpu_offload(gpu_id=device_info["deviceIndex"] or 0) if device_info["deviceIndex"] is not None else self.pipeline.enable_model_cpu_offload()
                elif offload == "sequential":
                    self.pipeline.enable_sequential_cpu_offload(gpu_id=device_info["deviceIndex"] or 0) if device_info["deviceIndex"] is not None else self.pipeline.enable_sequential_cpu_offload()
                elif quant_config is None:
                    self.pipeline.to(torch_target)
            elif quant_config is None and hasattr(self.pipeline, "to"):
                self.pipeline.to(torch_target)
            return self.pipeline
        except Exception:
            self.unload()
            raise

    def _load_generic(self, model_id: str, model_path: str, mode: str = "text-to-video",
                      options: dict[str, Any] | None = None):
        """Load a non-specialized local Diffusers checkpoint through the same lifecycle manager."""
        import torch
        from diffusers import DiffusionPipeline
        options = dict(options or {})
        if options.get("quantization", "none") != "none":
            raise RuntimeError("Este adaptador genérico não declara quantização validada; selecione um modelo com adaptador especializado ou desative quantização.")
        offload = options.get("offload", "none")
        placement = options.get("device", "auto")
        if offload not in OFFLOADS:
            raise RuntimeError("Estratégia de offload inválida.")
        device_info = resolve_torch_device(torch, placement)
        resolved = device_info["logicalDevice"]
        torch_target = device_info["torchDevice"]
        if offload != "none" and not device_info["cudaLike"]:
            raise RuntimeError("CPU offload do Diffusers requer CUDA/ROCm.")
        dtype = _dtype(torch, options.get("dtype", "float16" if device_info["backend"] in {"cuda", "rocm", "xpu", "directml", "mps"} else "float32"))
        target = Path(model_path).resolve()
        if not target.exists():
            raise FileNotFoundError(str(target))
        self.unload()
        kwargs = {"torch_dtype": dtype, "local_files_only": True}
        if target.is_file():
            pipeline = DiffusionPipeline.from_single_file(str(target), **kwargs)
        else:
            pipeline = DiffusionPipeline.from_pretrained(str(target), **kwargs)
        self.pipeline = pipeline
        self.model_id = model_id
        self.spec = {"lora": True, "family": infer_model_family(model_id), "tasks": [mode]}
        self.options = {**options, "model_path": str(target)}
        self.device = resolved
        self.torch_device = torch_target
        try:
            if options.get("vae_path"):
                if not hasattr(pipeline, "vae"):
                    raise RuntimeError("Este pipeline não expõe um componente VAE substituível.")
                pipeline.vae = self.load_vae_component(options["vae_path"])
            self._apply_loras(options.get("loras", []))
            if device_info["cudaLike"]:
                if offload == "model":
                    pipeline.enable_model_cpu_offload(gpu_id=device_info["deviceIndex"] or 0) if device_info["deviceIndex"] is not None else pipeline.enable_model_cpu_offload()
                elif offload == "sequential":
                    pipeline.enable_sequential_cpu_offload(gpu_id=device_info["deviceIndex"] or 0) if device_info["deviceIndex"] is not None else pipeline.enable_sequential_cpu_offload()
                else:
                    pipeline.to(torch_target)
            elif hasattr(pipeline, "to"):
                pipeline.to(torch_target)
            return pipeline
        except Exception:
            self.unload()
            raise

    def load_vae_component(self, vae_path: str):
        """Load a VAE using the class declared by the active model adapter."""
        if self.pipeline is None or not self.spec:
            raise RuntimeError("Carregue o pipeline antes de substituir o VAE.")
        target = Path(vae_path).resolve()
        if not target.exists():
            raise FileNotFoundError(str(target))
        compatibility = validate_component_compatibility(self.model_id or "", str(target), "VAE", self.spec)
        self.compatibility_report.append({"kind": "vae", **compatibility})
        vae_class_path = self.spec.get("vae_class", "diffusers.AutoencoderKL")
        vae_class = _resolve_class(vae_class_path)
        import torch
        dtype = _dtype(torch, self.options.get("dtype", "float32"))
        kwargs = {"torch_dtype": dtype, "local_files_only": True}
        if target.is_file():
            if not hasattr(vae_class, "from_single_file"):
                raise RuntimeError("O adaptador VAE " + vae_class_path + " não aceita checkpoint single-file.")
            vae = vae_class.from_single_file(str(target), **kwargs)
        else:
            vae = vae_class.from_pretrained(str(target), **kwargs)
        if not isinstance(vae, vae_class):
            raise RuntimeError("O VAE carregado retornou " + vae.__class__.__name__ + "; a arquitetura " + str(self.model_id) + " exige " + vae_class.__name__ + ".")
        vae_config = getattr(vae, "config", None)
        transformer = getattr(self.pipeline, "transformer", None) or getattr(self.pipeline, "transformer_2", None)
        transformer_config = getattr(transformer, "config", None)
        vae_channels = getattr(vae_config, "latent_channels", None) if vae_config is not None else None
        transformer_channels = (getattr(transformer_config, "out_channels", None) or
                                getattr(transformer_config, "in_channels", None)) if transformer_config is not None else None
        if vae_channels is not None and transformer_channels is not None and int(vae_channels) != int(transformer_channels):
            raise RuntimeError("VAE incompatível: latent_channels=" + str(vae_channels) + " e transformer.in_channels=" + str(transformer_channels) + ".")
        if self.options.get("offload", "none") == "none" and not str(self.device).startswith("cpu"):
            vae.to(getattr(self, "torch_device", self.device))
        if self.compatibility_report and self.compatibility_report[-1].get("kind") == "vae" and self.compatibility_report[-1].get("status") in {"runtime-validation", "family-only"}:
            self.compatibility_report[-1]["status"] = "runtime-validated"
        return vae

    def attach_controlnet(self, controlnet_path: str):
        """Attach ControlNet only to pipelines exposing its explicit call contract."""
        if self.pipeline is None or not self.spec:
            raise RuntimeError("Carregue o pipeline antes de conectar o ControlNet.")
        import inspect
        parameters = inspect.signature(self.pipeline.__call__).parameters
        if "control_image" not in parameters or not hasattr(self.pipeline, "controlnet"):
            raise RuntimeError("O pipeline " + self.pipeline.__class__.__name__ + " não declara componente ControlNet e parâmetro control_image; este adaptador não oferece condicionamento ControlNet.")
        if not self.spec.get("controlnet_class") or not self.spec.get("requires_controlnet"):
            raise RuntimeError("O adaptador ativo não declara componente ControlNet.")
        target = Path(controlnet_path).resolve()
        if not target.exists():
            raise FileNotFoundError(str(target))
        compatibility = validate_component_compatibility(self.model_id or "", str(target), "ControlNet", self.spec)
        controlnet_class_path = self.spec["controlnet_class"]
        controlnet_class = _resolve_class(controlnet_class_path)
        import torch
        dtype = _dtype(torch, self.options.get("dtype", "float32"))
        kwargs = {"torch_dtype": dtype, "local_files_only": True}
        if target.is_file():
            if not hasattr(controlnet_class, "from_single_file"):
                raise RuntimeError("O adaptador ControlNet " + controlnet_class_path + " não aceita checkpoint single-file.")
            component = controlnet_class.from_single_file(str(target), **kwargs)
        else:
            component = controlnet_class.from_pretrained(str(target), **kwargs)
        if not isinstance(component, controlnet_class):
            raise RuntimeError("O loader ControlNet retornou " + component.__class__.__name__ + "; esperado " + controlnet_class.__name__ + ".")
        if hasattr(self.pipeline, "register_modules"):
            self.pipeline.register_modules(controlnet=component)
        else:
            self.pipeline.controlnet = component
        if getattr(self.pipeline, "controlnet", None) is not component:
            raise RuntimeError("O ControlNet não foi anexado ao pipeline.")
        self.compatibility_report.append({"kind": "controlnet", **compatibility, "status": "runtime-validated"})
        return self.pipeline.controlnet
    def _apply_loras(self, loras: list[dict[str, Any]]):
        if not isinstance(loras, list) or len(loras) > 8:
            raise RuntimeError("Informe de zero a oito LoRAs.")
        if loras and not self.spec.get("lora"):
            raise RuntimeError("O pipeline não declara suporte a LoRA.")
        if loras and not (hasattr(self.pipeline, "load_lora_weights") and hasattr(self.pipeline, "set_adapters")):
            raise RuntimeError("A versão/classe do pipeline não oferece API de LoRA compatível.")
        root = Path(self.options.get("model_path") or self.model_path or "").resolve()
        lora_root = Path(self.options.get("lora_root") or (root / "loras")).resolve()
        prepared = []
        for index, item in enumerate(loras):
            if not isinstance(item, dict):
                raise RuntimeError("Configuração LoRA inválida.")
            filename = str(item.get("path") or item.get("name", ""))
            try:
                weight = float(item.get("weight", 1.0))
            except (TypeError, ValueError):
                raise RuntimeError("Peso LoRA inválido.")
            candidate = Path(filename)
            if not filename or candidate.name in {"", ".", ".."} or (not candidate.is_absolute() and candidate.name != filename):
                raise RuntimeError("Nome ou caminho de LoRA inválido.")
            if not 0.0 <= weight <= 2.0:
                raise RuntimeError("Peso LoRA deve estar entre 0 e 2.")
            target = (candidate if candidate.is_absolute() else lora_root / candidate).resolve()
            if not target.is_file() or lora_root not in target.parents:
                raise RuntimeError("LoRA local não encontrada ou fora da biblioteca autorizada: " + filename)
            compatibility = validate_component_compatibility(self.model_id, str(target), "LoRA", self.spec)
            prepared.append({"target": target, "weight": weight, "name": "multiai_" + str(index),
                             "compatibility": compatibility, "relative": not candidate.is_absolute()})
        loaded_names = []
        try:
            for item in prepared:
                loaded_names.append(item["name"])
                if item["relative"]:
                    self.pipeline.load_lora_weights(str(lora_root), weight_name=item["target"].name, adapter_name=item["name"])
                else:
                    self.pipeline.load_lora_weights(str(item["target"]), adapter_name=item["name"])
            if loaded_names:
                self.pipeline.set_adapters(loaded_names, adapter_weights=[item["weight"] for item in prepared])
        except Exception as exc:
            rolled_back = False
            if loaded_names and hasattr(self.pipeline, "delete_adapters"):
                delete_failed = False
                for adapter_name in reversed(loaded_names):
                    try:
                        self.pipeline.delete_adapters(adapter_name)
                    except Exception:
                        delete_failed = True
                rolled_back = not delete_failed
            if not rolled_back and loaded_names:
                # Do not keep a partially active LoRA stack in the persistent worker cache.
                self.unload()
            self.adapter_names = []
            raise RuntimeError("Falha ao compor a pilha LoRA; estado parcial foi revertido ou o pipeline foi descarregado: " + str(exc)) from exc
        for item in prepared:
            self.compatibility_report.append({"kind": "lora", "name": item["target"].name, **item["compatibility"],
                                              "status": "runtime-validated"})
        self.adapter_names = loaded_names

    def set_lora_weights(self, weights: list[float]):
        if self.pipeline is None or not self.adapter_names:
            raise RuntimeError("Nenhum adapter LoRA está carregado.")
        if len(weights) != len(self.adapter_names) or any(not 0 <= float(w) <= 2 for w in weights):
            raise RuntimeError("Pesos LoRA devem corresponder aos adapters carregados e ficar entre 0 e 2.")
        self.pipeline.set_adapters(self.adapter_names, adapter_weights=[float(w) for w in weights])

    def disable_loras(self):
        if self.pipeline is None:
            return
        if hasattr(self.pipeline, "disable_lora"):
            self.pipeline.disable_lora()
        elif self.adapter_names:
            self.pipeline.set_adapters(self.adapter_names, adapter_weights=[0.0] * len(self.adapter_names))

    def unload(self):
        old = self.pipeline
        self.pipeline = None
        self.adapter_names = []
        self.compatibility_report = []
        self.model_id = self.spec = self.model_path = None
        self.options = {}
        self.device = "cpu"
        self.torch_device = "cpu"
        if old is not None:
            try:
                if hasattr(old, "maybe_free_model_hooks"):
                    old.maybe_free_model_hooks()
            except Exception:
                pass
            del old
        gc.collect()
        try:
            import torch
            if torch.cuda.is_available():
                torch.cuda.synchronize()
                torch.cuda.empty_cache()
                if hasattr(torch.cuda, "ipc_collect"):
                    torch.cuda.ipc_collect()
            if hasattr(torch, "xpu") and torch.xpu.is_available():
                if hasattr(torch.xpu, "synchronize"):
                    torch.xpu.synchronize()
                torch.xpu.empty_cache()
            if hasattr(torch.backends, 'mps') and torch.backends.mps.is_available() and hasattr(torch, 'mps'):
                if hasattr(torch.mps, "synchronize"):
                    torch.mps.synchronize()
                torch.mps.empty_cache()
        except Exception:
            pass


def manager_diagnostics(model_id: str | None = None) -> dict[str, Any]:
    manager = DiffusersRuntimeManager()
    return manager.capabilities(model_id)


def main():
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-id")
    parser.add_argument("--model-path")
    parser.add_argument("--dtype", default="float16")
    parser.add_argument("--quantization", default="none")
    parser.add_argument("--width", type=int, default=1280)
    parser.add_argument("--height", type=int, default=720)
    parser.add_argument("--frames", type=int, default=49)
    args = parser.parse_args()
    import torch
    result = manager_diagnostics(args.model_id)
    if args.model_path:
        result["memoryEstimate"] = estimate_vram(args.model_path, args.dtype, args.quantization,
            args.width, args.height, args.frames)
    print(json.dumps(result, default=str))


if __name__ == "__main__":
    main()

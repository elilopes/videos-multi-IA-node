import argparse
import json
import os
from pathlib import Path

def stamp(seconds, separator=","):
    value = max(0.0, float(seconds or 0))
    hours = int(value // 3600)
    minutes = int((value % 3600) // 60)
    whole = int(value % 60)
    millis = int(round((value - int(value)) * 1000))
    if millis == 1000:
        whole += 1
        millis = 0
    return f"{hours:02d}:{minutes:02d}:{whole:02d}{separator}{millis:03d}"

def ass_stamp(seconds):
    value = max(0.0, float(seconds or 0))
    hours = int(value // 3600)
    minutes = int((value % 3600) // 60)
    return f"{hours}:{minutes:02d}:{value % 60:05.2f}"

def clean(text):
    return str(text or "").replace("\r", " ").strip()

SUPPORTED_DEVICES = ("auto", "cpu", "cuda", "rocm", "xpu", "mps", "directml")
SUPPORTED_COMPUTE_TYPES = ("auto", "default", "int8", "float16", "float32")


def probe_accelerators():
    ct2_version = None
    ct2_cuda_count = 0
    try:
        import ctranslate2
        ct2_version = getattr(ctranslate2, "__version__", "installed")
        if hasattr(ctranslate2, "get_cuda_device_count"):
            ct2_cuda_count = max(0, int(ctranslate2.get_cuda_device_count()))
    except Exception:
        pass

    cuda_available = ct2_cuda_count > 0
    rocm_available = False
    xpu_available = False
    mps_available = False
    directml_available = False
    accelerators = []

    try:
        import torch
        hip_version = getattr(getattr(torch, "version", None), "hip", None)
        raw_cuda = bool(torch.cuda.is_available())
        if raw_cuda and hip_version:
            rocm_available = True
            for idx in range(torch.cuda.device_count()):
                accelerators.append({
                    "index": idx,
                    "backend": "rocm",
                    "vendor": "AMD",
                    "name": torch.cuda.get_device_name(idx),
                    "ctranslate2Supported": False,
                })
        elif raw_cuda:
            cuda_available = True
            for idx in range(torch.cuda.device_count()):
                accelerators.append({
                    "index": idx,
                    "backend": "cuda",
                    "vendor": "NVIDIA",
                    "name": torch.cuda.get_device_name(idx),
                    "ctranslate2Supported": ct2_cuda_count > 0,
                })
        if hasattr(torch, "xpu") and torch.xpu.is_available():
            xpu_available = True
            for idx in range(torch.xpu.device_count()):
                accelerators.append({
                    "index": idx,
                    "backend": "xpu",
                    "vendor": "Intel",
                    "name": torch.xpu.get_device_name(idx),
                    "ctranslate2Supported": False,
                })
        if getattr(getattr(torch, "backends", None), "mps", None) and torch.backends.mps.is_available():
            mps_available = True
            accelerators.append({
                "index": 0,
                "backend": "mps",
                "vendor": "Apple",
                "name": "Apple Metal Performance Shaders",
                "ctranslate2Supported": False,
            })
    except Exception:
        pass

    try:
        import torch_directml
        dml_count = max(0, int(torch_directml.device_count()))
        if dml_count > 0:
            directml_available = True
            for idx in range(dml_count):
                accelerators.append({
                    "index": idx,
                    "backend": "directml",
                    "vendor": "DirectML-compatible",
                    "name": str(torch_directml.device(idx)),
                    "ctranslate2Supported": False,
                })
    except Exception:
        pass

    if ct2_cuda_count > 0 and not any(a["backend"] == "cuda" for a in accelerators):
        for idx in range(ct2_cuda_count):
            accelerators.append({
                "index": idx,
                "backend": "cuda",
                "vendor": "NVIDIA",
                "name": f"CUDA device {idx} (CTranslate2)",
                "ctranslate2Supported": True,
            })

    non_cuda = [name for name, ok in (("rocm", rocm_available), ("xpu", xpu_available), ("mps", mps_available), ("directml", directml_available)) if ok]
    if ct2_cuda_count > 0:
        recommended = "cuda"
        note = "CTranslate2/faster-whisper com aceleração nativa NVIDIA CUDA disponível."
    elif non_cuda:
        recommended = "cpu"
        note = (
            f"GPU genérica/integrada detectada ({', '.join(x.upper() for x in non_cuda)}), "
            "mas faster-whisper/CTranslate2 acelera nativamente apenas NVIDIA CUDA; "
            "a transcrição usará CPU com compute_type='int8'."
        )
    else:
        recommended = "cpu"
        note = "Nenhum acelerador NVIDIA CUDA detectado para CTranslate2; a transcrição usará CPU com compute_type='int8'."

    return {
        "ctranslate2Version": ct2_version,
        "ctranslate2CudaDevices": ct2_cuda_count,
        "cudaAvailable": cuda_available,
        "rocmAvailable": rocm_available,
        "xpuAvailable": xpu_available,
        "mpsAvailable": mps_available,
        "directmlAvailable": directml_available,
        "accelerators": accelerators,
        "supportedDevices": list(SUPPORTED_DEVICES),
        "recommendedDevice": recommended,
        "deviceNote": note,
    }


def resolve_whisper_device(requested="auto", compute_type="auto", probe=None):
    req = str(requested or "auto").strip().lower()
    ctype = str(compute_type or "auto").strip().lower()
    if req not in SUPPORTED_DEVICES:
        raise ValueError(f"Dispositivo inválido para transcrição: {req}")
    if ctype not in SUPPORTED_COMPUTE_TYPES:
        raise ValueError(f"compute_type inválido para transcrição: {ctype}")
    info = probe if probe is not None else probe_accelerators()
    ct2_cuda = int(info.get("ctranslate2CudaDevices") or 0)

    if req == "cuda":
        if ct2_cuda <= 0:
            raise RuntimeError("CUDA foi solicitado para transcrição, mas CTranslate2 não detectou GPU NVIDIA CUDA disponível.")
        resolved_ctype = "float16" if ctype in ("auto", "default") else ctype
        return "cuda", resolved_ctype, None, "Execução acelerada via NVIDIA CUDA (CTranslate2)."

    if req in ("rocm", "xpu", "mps", "directml"):
        resolved_ctype = "int8" if ctype in ("auto", "default") else ctype
        reason = (
            f"faster-whisper/CTranslate2 acelera nativamente apenas NVIDIA CUDA; "
            f"fallback seguro para CPU ({resolved_ctype}) ao solicitar {req.upper()}."
        )
        return "cpu", resolved_ctype, reason, reason

    if req == "auto":
        if ct2_cuda > 0:
            resolved_ctype = "float16" if ctype in ("auto", "default") else ctype
            return "cuda", resolved_ctype, None, "Execução automática em NVIDIA CUDA (CTranslate2)."
        resolved_ctype = "int8" if ctype in ("auto", "default") else ctype
        non_cuda = [
            name.upper() for name in ("rocm", "xpu", "mps", "directml")
            if info.get(f"{name}Available")
        ]
        if non_cuda:
            reason = (
                f"GPU genérica/integrada detectada ({', '.join(non_cuda)}), mas faster-whisper/CTranslate2 "
                f"não oferece aceleração nativa para esse backend; usando CPU ({resolved_ctype})."
            )
            return "cpu", resolved_ctype, reason, reason
        return "cpu", resolved_ctype, None, f"Execução automática em CPU ({resolved_ctype})."

    resolved_ctype = "int8" if ctype in ("auto", "default") else ctype
    return "cpu", resolved_ctype, None, f"Execução em CPU ({resolved_ctype})."


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--probe", action="store_true")
    parser.add_argument("--input")
    parser.add_argument("--model")
    parser.add_argument("--language", default="auto")
    parser.add_argument("--output-dir")
    parser.add_argument("--word-timestamps", default="true")
    parser.add_argument("--device", default="auto")
    parser.add_argument("--compute-type", default="auto")
    args = parser.parse_args()

    probe = probe_accelerators()
    if args.probe:
        print(json.dumps(probe, ensure_ascii=False))
        return

    if not args.input or not args.model or not args.output_dir:
        parser.error("--input, --model e --output-dir são obrigatórios quando --probe não é usado.")

    device_used, compute_type_used, fallback_reason, device_note = resolve_whisper_device(
        args.device, args.compute_type, probe
    )

    from faster_whisper import WhisperModel

    os.makedirs(args.output_dir, exist_ok=True)
    model = WhisperModel(args.model, device=device_used, compute_type=compute_type_used)
    language = None if args.language == "auto" else args.language
    segments, info = model.transcribe(
        args.input,
        language=language,
        beam_size=5,
        vad_filter=True,
        word_timestamps=args.word_timestamps == "true",
    )
    rows = []
    for segment in segments:
        words = []
        for word in (segment.words or []):
            words.append({
                "start": float(word.start),
                "end": float(word.end),
                "text": clean(word.word),
                "probability": float(word.probability) if word.probability is not None else None,
            })
        rows.append({
            "start": float(segment.start),
            "end": float(segment.end),
            "text": clean(segment.text),
            "words": words,
        })

    srt = []
    vtt = ["WEBVTT", ""]
    ass = [
        "[Script Info]", "ScriptType: v4.00+", "WrapStyle: 2", "ScaledBorderAndShadow: yes", "",
        "[V4+ Styles]", "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        "Style: Default,Arial,44,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,0,2,40,40,50,1", "",
        "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
    ]
    for index, row in enumerate(rows, 1):
        text = row["text"]
        srt.extend([str(index), f'{stamp(row["start"])} --> {stamp(row["end"])}', text, ""])
        vtt.extend([f'{stamp(row["start"], ".")} --> {stamp(row["end"], ".")}', text, ""])
        ass_text = text.replace("\n", "\\N").replace("{", "\\{").replace("}", "\\}")
        ass.append(f'Dialogue: 0,{ass_stamp(row["start"])},{ass_stamp(row["end"])},Default,,0,0,0,,{ass_text}')

    out = Path(args.output_dir)
    (out / "captions.srt").write_text("\n".join(srt), encoding="utf-8")
    (out / "captions.vtt").write_text("\n".join(vtt), encoding="utf-8")
    (out / "captions.ass").write_text("\n".join(ass) + "\n", encoding="utf-8")
    payload = {
        "language": info.language,
        "language_probability": float(info.language_probability),
        "duration": float(info.duration),
        "model": args.model,
        "requestedDevice": args.device,
        "deviceUsed": device_used,
        "computeType": compute_type_used,
        "fallbackReason": fallback_reason,
        "deviceNote": device_note,
        "segments": rows,
    }
    (out / "captions.json").write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({
        "language": info.language,
        "duration": float(info.duration),
        "segments": len(rows),
        "model": args.model,
        "requestedDevice": args.device,
        "deviceUsed": device_used,
        "computeType": compute_type_used,
        "fallbackReason": fallback_reason,
        "deviceNote": device_note,
    }, ensure_ascii=False))

if __name__ == "__main__":
    main()

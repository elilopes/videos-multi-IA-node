import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import uuid
os.environ.setdefault('MPLBACKEND', 'Agg')
from pathlib import Path

def fail(message):
    raise RuntimeError(message)

def run_checked(args, cwd, timeout=None):
    result = subprocess.run(args, cwd=str(cwd), capture_output=True, text=True, timeout=timeout)
    if result.returncode:
        fail((result.stderr or result.stdout or "Falha no comando oficial do modelo")[-5000:])
    return result

def is_relative_to(path, parent):
    try:
        path.relative_to(parent)
        return True
    except ValueError:
        return False

def require_weight(path, default_path, weights, label):
    item = Path(path or default_path).expanduser().resolve()
    if not is_relative_to(item, weights.resolve()):
        fail(label + " precisa estar dentro do diretório de pesos autorizado.")
    if not item.is_file():
        fail(label + " não encontrado: " + str(item))
    return item

def require_file(path, label):
    item = Path(path).expanduser().resolve()
    if not item.is_file():
        fail(label + " não encontrado: " + str(item))
    return item

def video_frames(video, folder, fps=None):
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        fail("FFmpeg não encontrado no PATH; a inferência de restauração exige FFmpeg.")
    folder.mkdir(parents=True, exist_ok=False)
    args = [ffmpeg, "-hide_banner", "-loglevel", "error", "-i", str(video)]
    if fps:
        args += ["-vf", "fps=" + str(float(fps))]
    args += ["-vsync", "0", str(folder / "%06d.jpg")]
    run_checked(args, folder.parent, timeout=3600)
    frames = sorted(folder.glob("*.jpg"))
    if not frames:
        fail("FFmpeg não extraiu frames do vídeo.")
    return frames

def normalized_mp4(video, work_dir):
    if video.suffix == ".mp4":
        return video
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        fail("FFmpeg é necessário para converter este formato para MP4.")
    target = work_dir / (video.stem + "-normalized.mp4")
    run_checked([ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", str(video), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", str(target)], work_dir, timeout=3600)
    if not target.is_file() or target.stat().st_size < 1024:
        fail("FFmpeg não conseguiu normalizar o vídeo para MP4.")
    return target

def sam2_track(p, source, weights, output):
    import numpy as np
    from PIL import Image
    import torch
    from sam2.build_sam import build_sam2_video_predictor

    video = require_file(p.get("videoPath"), "Vídeo")
    checkpoint = require_weight(p.get("checkpointPath"), weights / "sam2.1_hiera_large.pt", weights, "Checkpoint SAM2")
    config_value = str(p.get("config") or "").strip()
    if not config_value or Path(config_value).is_absolute() or ".." in Path(config_value).parts:
        fail("Informe um caminho de configuração SAM2 relativo ao repositório oficial.")
    config = (source / "sam2" / "configs" / config_value).resolve()
    if not config.is_file() or not is_relative_to(config, (source / "sam2" / "configs").resolve()):
        fail("Configuração SAM2 não encontrada dentro do repositório oficial.")
    out = output / ("sam2-" + uuid.uuid4().hex)
    frame_dir = out / "frames"
    mask_dir = out / "masks"
    out.mkdir(parents=True, exist_ok=False)
    mask_dir.mkdir()
    frames = video_frames(video, frame_dir, p.get("extractFps"))
    requested_device = str(p.get("device") or "auto").lower()
    device = ("cuda" if torch.cuda.is_available() else "cpu") if requested_device == "auto" else requested_device
    if device == "cuda" and not torch.cuda.is_available():
        fail("CUDA foi selecionado, mas não está disponível neste ambiente PyTorch.")
    if device not in ("cuda", "cpu", "mps"):
        fail("Dispositivo SAM2 inválido; use auto, cuda, cpu ou mps.")
    if device == "mps" and not (hasattr(torch.backends, "mps") and torch.backends.mps.is_available()):
        fail("MPS foi selecionado, mas não está disponível neste ambiente PyTorch.")
    predictor = build_sam2_video_predictor(str(Path("configs") / config_value), str(checkpoint), device=device)
    state = predictor.init_state(video_path=str(frame_dir), async_loading_frames=False)
    frame_idx = int(p.get("frameIndex", 0))
    obj_id = int(p.get("objectId", 1))
    points = p.get("points")
    labels = p.get("labels")
    box = p.get("box")
    mask_path = p.get("seedMaskPath")
    if mask_path:
        seed = np.array(Image.open(require_file(mask_path, "Máscara inicial")).convert("L")) > 0
        predictor.add_new_mask(state, frame_idx=frame_idx, obj_id=obj_id, mask=seed)
    elif points is not None and labels is not None:
        predictor.add_new_points_or_box(state, frame_idx=frame_idx, obj_id=obj_id, points=points, labels=labels, box=box, normalize_coords=True)
    elif box is not None:
        predictor.add_new_points_or_box(state, frame_idx=frame_idx, obj_id=obj_id, box=box, normalize_coords=True)
    else:
        fail("SAM2 exige seedMaskPath, points+labels ou box para iniciar o tracking.")
    tracked_masks = {}
    with torch.inference_mode():
        # Propagate in both directions from the annotated frame so an object
        # selected in the middle of a clip is tracked across the full sequence.
        for reverse in (True, False):
            for idx, object_ids, masks in predictor.propagate_in_video(state, start_frame_idx=frame_idx, reverse=reverse):
                if obj_id not in object_ids:
                    continue
                pos = object_ids.index(obj_id)
                binary = (masks[pos, 0] > 0).detach().cpu().numpy().astype(np.uint8) * 255
                tracked_masks[int(idx)] = binary
    manifest = []
    for idx in sorted(tracked_masks):
        target = mask_dir / ("mask-%06d.png" % idx)
        Image.fromarray(tracked_masks[idx], mode="L").save(target)
        manifest.append({"frameIndex": idx, "maskPath": str(target)})
    if not manifest:
        fail("SAM2 não produziu máscaras propagadas.")
    result = {"component": "sam2", "operation": "video-object-segmentation-and-tracking", "maskPaths": [x["maskPath"] for x in manifest], "frames": manifest, "count": len(manifest), "outputDirectory": str(out), "device": device}
    (out / "manifest.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    return result

def run_propainter(p, source, weights, output):
    video = require_file(p.get("videoPath"), "Vídeo")
    mask = Path(p.get("maskPath") or "").expanduser().resolve()
    if not mask.exists():
        fail("Máscara ou diretório de máscaras não encontrado.")
    required = ["ProPainter.pth", "raft-things.pth", "recurrent_flow_completion.pth"]
    missing = [name for name in required if not (weights / name).is_file()]
    if missing:
        fail("Pesos ProPainter ausentes (downloads automáticos bloqueados): " + ", ".join(missing))
    out = output / ("propainter-" + uuid.uuid4().hex)
    out.mkdir(parents=True, exist_ok=False)
    source_weights = source / "weights"
    source_weights.mkdir(parents=True, exist_ok=True)
    for name in required:
        link = source_weights / name
        if not link.exists():
            try:
                os.link(weights / name, link)
            except OSError:
                shutil.copy2(weights / name, link)
    video = normalized_mp4(video, out)
    args = [sys.executable, str(source / "inference_propainter.py"), "--video", str(video), "--mask", str(mask), "--output", str(out), "--save_fps", str(int(p.get("fps", 24)))]
    if p.get("width") and p.get("height"):
        args += ["--width", str(int(p["width"])), "--height", str(int(p["height"]))]
    if p.get("fp16") and p.get("device", "cuda") != "cpu":
        args.append("--fp16")
    run_checked(args, source, timeout=24 * 3600)
    candidates = list(out.rglob("inpaint_out.mp4"))
    if not candidates:
        fail("ProPainter terminou sem produzir inpaint_out.mp4.")
    result_video = candidates[0]
    return {"component": "propainter", "operation": "video-inpainting", "path": str(result_video), "outputDirectory": str(out), "sizeBytes": result_video.stat().st_size}

def run_e2fgvi(p, source, weights, output):
    video = require_file(p.get("videoPath"), "Vídeo")
    mask = Path(p.get("maskPath") or "").expanduser().resolve()
    if not mask.is_dir():
        fail("E2FGVI exige diretório com uma máscara por frame.")
    model = str(p.get("model") or "e2fgvi_hq")
    if model not in ("e2fgvi", "e2fgvi_hq"):
        fail("Modelo E2FGVI inválido.")
    ckpt = require_weight(p.get("checkpointPath"), weights / ("E2FGVI-HQ.pth" if model == "e2fgvi_hq" else "E2FGVI.pth"), weights, "Checkpoint E2FGVI")
    out = output / ("e2fgvi-" + uuid.uuid4().hex)
    out.mkdir(parents=True, exist_ok=False)
    # Official test.py writes its result under results/<video-stem>.
    video = normalized_mp4(video, out)
    args = [sys.executable, str(source / "test.py"), "--video", str(video), "--ckpt", str(ckpt), "--mask", str(mask), "--model", model, "--savefps", str(int(p.get("fps", 24)))]
    if model == "e2fgvi_hq" and p.get("width") and p.get("height"):
        args += ["--set_size", "--width", str(int(p["width"])), "--height", str(int(p["height"]))]
    result_file = source / "results" / (video.name.replace(".mp4", "_results.mp4") if video.suffix.lower() == ".mp4" else video.name + "_results.mp4")
    result_file.unlink(missing_ok=True)
    run_checked(args, source, timeout=24 * 3600)
    if not result_file.is_file():
        fail("E2FGVI terminou sem produzir o arquivo esperado " + str(result_file) + ".")
    target = out / "inpaint_out.mp4"
    shutil.move(str(result_file), target)
    return {"component": "e2fgvi", "operation": "video-inpainting", "path": str(target), "outputDirectory": str(out), "sizeBytes": target.stat().st_size}

def main():
    request = json.loads(sys.stdin.readline())
    p = request.get("payload") or {}
    root = Path(p["root"]).resolve()
    component = request.get("component")
    source = (root / "sources" / component).resolve()
    weights = (root / "weights" / component).resolve()
    output = (root / "results").resolve()
    output.mkdir(parents=True, exist_ok=True)
    if component not in ("sam2", "propainter", "e2fgvi"):
        fail("Componente de restauração desconhecido.")
    if not is_relative_to(source, (root / "sources").resolve()) or not is_relative_to(weights, (root / "weights").resolve()):
        fail("Caminho do componente inválido.")
    if component == "sam2":
        result = sam2_track(p, source, weights, output)
    elif component == "propainter":
        result = run_propainter(p, source, weights, output)
    else:
        result = run_e2fgvi(p, source, weights, output)
    print(json.dumps({"ok": True, "data": result}, ensure_ascii=False))
if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        sys.exit(1)

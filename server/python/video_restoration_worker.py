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

def run_checked(args, cwd, timeout=None, env=None):
    result = subprocess.run(args, cwd=str(cwd), capture_output=True, text=True, timeout=timeout, env=env)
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

def video_stream_info(video):
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        fail("FFprobe não encontrado no PATH; a reconstrução temporal exige FFprobe.")
    result = run_checked([ffprobe, "-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=width,height,avg_frame_rate,r_frame_rate,nb_read_frames,duration", "-of", "json", str(video)], video.parent, timeout=3600)
    try:
        stream = json.loads(result.stdout)["streams"][0]
        rate = stream.get("avg_frame_rate") or stream.get("r_frame_rate") or "0/0"
        numerator, denominator = rate.split("/")
        fps = float(numerator) / float(denominator) if float(denominator) else 0.0
        if fps <= 0:
            numerator, denominator = str(stream.get("r_frame_rate") or "0/0").split("/")
            fps = float(numerator) / float(denominator) if float(denominator) else 0.0
        width, height = int(stream["width"]), int(stream["height"])
        try:
            count = int(stream.get("nb_read_frames") or 0)
        except (TypeError, ValueError):
            count = 0
        if count <= 0:
            count = int(float(stream.get("duration") or 0) * fps + 0.5)
    except Exception:
        fail("Não foi possível ler resolução, duração e FPS do vídeo original.")
    if fps <= 0 or width <= 0 or height <= 0 or count < 2 or count > 100000:
        fail("Vídeo inválido ou excede o limite de 100.000 quadros para reconstrução.")
    return {"fps": fps, "width": width, "height": height, "frameCount": count}


def prepare_dense_mask_sequence(mask_dir, sample_fps, video_info, output_dir, video_path=None):
    import cv2
    import numpy as np
    from PIL import Image
    from bisect import bisect_left

    if not mask_dir.is_dir():
        fail("A sequência de máscaras aprovada não foi encontrada.")
    indexed = {}
    for file in mask_dir.iterdir():
        if not file.is_file() or file.suffix.lower() not in (".png", ".jpg", ".jpeg"):
            continue
        match = re.search(r"(\\d+)", file.stem)
        if match:
            indexed[int(match.group(1))] = file
    if len(indexed) < 2:
        fail("São necessárias pelo menos duas máscaras aprovadas para reconstrução temporal.")
    sample_fps = float(sample_fps or 4)
    if sample_fps <= 0 or sample_fps > 60:
        fail("FPS da sequência de máscaras inválido.")
    if not video_path:
        fail("O vídeo original é necessário para propagar máscaras com fluxo óptico.")
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        fail("OpenCV não conseguiu abrir o vídeo para propagar as máscaras.")
    flow_scale = min(1.0, 640.0 / float(max(video_info["width"], video_info["height"])))
    flow_width = max(2, int(round(video_info["width"] * flow_scale)))
    flow_height = max(2, int(round(video_info["height"] * flow_scale)))
    sample_frames = {max(0, min(video_info["frameCount"] - 1, int(round(index * video_info["fps"] / sample_fps)))): index for index in sorted(indexed)}
    ordered_frames = sorted(sample_frames)
    sample_cache = {}
    def read_sample(sample_index):
        if sample_index not in sample_cache:
            with Image.open(indexed[sample_index]) as image:
                mask = np.asarray(image.convert("L").resize((flow_width, flow_height), Image.NEAREST), dtype=np.uint8)
            sample_cache[sample_index] = mask
        return sample_cache[sample_index]
    def nearest_sample(frame_index):
        pos = bisect_left(ordered_frames, frame_index)
        candidates = ordered_frames[max(0, pos - 1):min(len(ordered_frames), pos + 1)]
        chosen = min(candidates, key=lambda value: abs(value - frame_index)) if candidates else ordered_frames[0]
        return read_sample(sample_frames[chosen])
    dense_dir = output_dir / "dense-masks"
    dense_dir.mkdir(parents=True, exist_ok=False)
    grid_x, grid_y = np.meshgrid(np.arange(flow_width, dtype=np.float32), np.arange(flow_height, dtype=np.float32))
    previous_gray = None
    current_mask = None
    ff_error_count = 0
    frame_index = 0
    while frame_index < video_info["frameCount"]:
        ok, frame = cap.read()
        if not ok:
            break
        small = cv2.resize(frame, (flow_width, flow_height), interpolation=cv2.INTER_AREA) if flow_scale < 1 else frame
        gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
        exact_sample = sample_frames.get(frame_index)
        if exact_sample is not None:
            current_mask = read_sample(exact_sample).copy()
        elif current_mask is None:
            current_mask = nearest_sample(frame_index).copy()
        elif previous_gray is not None:
            try:
                forward = cv2.calcOpticalFlowFarneback(previous_gray, gray, None, 0.5, 3, 17, 3, 5, 1.1, 0)
                backward = cv2.calcOpticalFlowFarneback(gray, previous_gray, None, 0.5, 3, 17, 3, 5, 1.1, 0)
                map_x = grid_x + backward[:, :, 0]
                map_y = grid_y + backward[:, :, 1]
                warped = cv2.remap(current_mask, map_x, map_y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
                sampled_forward_x = cv2.remap(forward[:, :, 0], map_x, map_y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
                sampled_forward_y = cv2.remap(forward[:, :, 1], map_x, map_y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
                residual_x = backward[:, :, 0] + sampled_forward_x
                residual_y = backward[:, :, 1] + sampled_forward_y
                residual = np.sqrt(residual_x * residual_x + residual_y * residual_y)
                magnitude = np.sqrt(backward[:, :, 0] ** 2 + backward[:, :, 1] ** 2)
                confidence = np.exp(-residual / (1.0 + 0.05 * magnitude))
                confidence[residual > 2.5] = 0.0
                fallback = nearest_sample(frame_index)
                blended = warped.astype(np.float32) * confidence + fallback.astype(np.float32) * (1.0 - confidence)
                current_mask = (blended >= 127.5).astype(np.uint8) * 255
                current_mask = cv2.morphologyEx(current_mask, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
            except Exception:
                ff_error_count += 1
                current_mask = nearest_sample(frame_index).copy()
        output_mask = cv2.resize(current_mask, (video_info["width"], video_info["height"]), interpolation=cv2.INTER_NEAREST) if flow_scale < 1 else current_mask
        Image.fromarray(output_mask, mode="L").save(dense_dir / ("mask-%06d.png" % frame_index))
        previous_gray = gray
        frame_index += 1
        if len(sample_cache) > 2:
            current_sample = sample_frames.get(frame_index - 1)
            keep = set()
            if current_sample is not None:
                keep.add(current_sample)
            next_pos = bisect_left(ordered_frames, frame_index)
            for frame_key in ordered_frames[max(0, next_pos - 1):min(len(ordered_frames), next_pos + 1)]:
                keep.add(sample_frames[frame_key])
            for cached_index in list(sample_cache):
                if cached_index not in keep:
                    del sample_cache[cached_index]
    cap.release()
    if frame_index < video_info["frameCount"]:
        fail("O vídeo terminou antes do número de quadros esperado durante a propagação das máscaras.")
    return dense_dir

def analyze_scene(p, output):
    import cv2
    import numpy as np

    video = require_file(p.get("videoPath"), "Vídeo")
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        fail("OpenCV não conseguiu abrir o vídeo para análise da cena.")
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 0)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    if fps <= 0 or total < 2 or width < 2 or height < 2:
        cap.release()
        fail("Metadados de vídeo insuficientes para estimar a câmera.")
    sample_step = max(1, int(round(fps * max(0.2, (total / fps) / 239.0))))
    max_side = 960
    scale = min(1.0, max_side / float(max(width, height)))
    sample_width = max(2, int(round(width * scale)))
    sample_height = max(2, int(round(height * scale)))
    orb = cv2.ORB_create(nfeatures=1800, scaleFactor=1.2, nlevels=8)
    matcher = cv2.BFMatcher(cv2.NORM_HAMMING)
    previous_gray = None
    previous_keypoints = None
    previous_descriptors = None
    accumulated = np.eye(3, dtype=np.float64)
    trajectory = []
    light_samples = []
    index = 0
    reference_corners = np.float32([[[0, 0]], [[sample_width-1, 0]], [[sample_width-1, sample_height-1]], [[0, sample_height-1]]])
    while index < total and len(trajectory) < 240:
        cap.set(cv2.CAP_PROP_POS_FRAMES, index)
        ok, frame = cap.read()
        if not ok:
            break
        frame = cv2.resize(frame, (sample_width, sample_height), interpolation=cv2.INTER_AREA) if scale < 1 else frame
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
        lab = cv2.cvtColor(frame, cv2.COLOR_BGR2LAB)
        rgb_mean = frame.mean(axis=(0, 1))
        light_samples.append({
            "time": round(index / fps, 3),
            "brightness": float(hsv[:, :, 2].mean() / 255.0),
            "contrast": float(lab[:, :, 0].std() / 64.0),
            "saturation": float(hsv[:, :, 1].mean() / 255.0),
            "temperature": float((rgb_mean[2] - rgb_mean[0]) / 255.0)
        })
        keypoints, descriptors = orb.detectAndCompute(gray, None)
        inliers = 0
        matches_count = 0
        if previous_gray is not None and descriptors is not None and previous_descriptors is not None and len(keypoints) >= 8 and len(previous_keypoints) >= 8:
            pairs = matcher.knnMatch(previous_descriptors, descriptors, k=2)
            good = [a for pair in pairs if len(pair) == 2 for a, b in [pair] if a.distance < 0.75 * b.distance]
            matches_count = len(good)
            if len(good) >= 8:
                src = np.float32([previous_keypoints[m.queryIdx].pt for m in good]).reshape(-1, 1, 2)
                dst = np.float32([keypoints[m.trainIdx].pt for m in good]).reshape(-1, 1, 2)
                step_h, inlier_mask = cv2.findHomography(src, dst, cv2.RANSAC, 3.5)
                if step_h is not None and inlier_mask is not None:
                    inliers = int(inlier_mask.sum())
                    accumulated = step_h @ accumulated
        projected = cv2.perspectiveTransform(reference_corners, accumulated).reshape(4, 2)
        normalized = [[round(float(point[0] / sample_width), 6), round(float(point[1] / sample_height), 6)] for point in projected]
        trajectory.append({
            "time": round(index / fps, 3),
            "corners": normalized,
            "inliers": inliers,
            "matches": matches_count,
            "confidence": round(min(1.0, inliers / max(12, matches_count)) if matches_count else 0.0, 3),
            "homography": [round(float(value), 9) for value in accumulated.reshape(-1).tolist()]
        })
        previous_gray = gray
        previous_keypoints = keypoints
        previous_descriptors = descriptors
        index += sample_step
    cap.release()
    if len(trajectory) < 2:
        fail("Não foi possível detectar pontos suficientes para rastrear a perspectiva da câmera.")
    brightness = float(np.median([x["brightness"] for x in light_samples]))
    contrast = float(np.median([x["contrast"] for x in light_samples]))
    saturation = float(np.median([x["saturation"] for x in light_samples]))
    temperature = float(np.median([x["temperature"] for x in light_samples]))
    lighting = {
        "brightness": round(max(-0.25, min(0.25, 0.5 - brightness)) * 1.5, 3),
        "contrast": round(max(75, min(135, 100 + (0.42 - contrast) * 35)), 1),
        "saturation": round(max(70, min(130, 100 + (0.45 - saturation) * 35)), 1),
        "temperature": round(max(-0.25, min(0.25, -temperature)), 3),
        "measured": {"brightness": round(brightness, 3), "contrast": round(contrast, 3), "saturation": round(saturation, 3), "temperature": round(temperature, 3)}
    }
    confidences = [x["confidence"] for x in trajectory[1:] if x["matches"]]
    return {
        "component": "opencv-scene-analysis",
        "operation": "camera-perspective-and-lighting-estimation",
        "video": {"width": width, "height": height, "fps": fps, "frameCount": total, "durationSeconds": round(total / fps, 3)},
        "geometry": {"type": "dominant-planar-homography", "trajectory": trajectory, "confidence": round(float(np.median(confidences)) if confidences else 0.0, 3), "limitations": "Estimativa 2D do plano dominante; não representa reconstrução métrica 3D nem separa objetos móveis do fundo em todas as cenas."},
        "lighting": lighting,
        "requiresUserApproval": True,
        "samples": len(trajectory)
    }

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
    if not mask.is_dir():
        fail("ProPainter exige a sequência de máscaras por quadro.")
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
    info = video_stream_info(video)
    dense_masks = prepare_dense_mask_sequence(mask, p.get("extractFps", 4), info, out, video)
    args = [sys.executable, str(source / "inference_propainter.py"), "--video", str(video), "--mask", str(dense_masks), "--output", str(out)]
    if p.get("width") and p.get("height"):
        args += ["--width", str(int(p["width"])), "--height", str(int(p["height"]))]
    subvideo_length = int(p.get("subvideoLength") or 20)
    if subvideo_length < 10 or subvideo_length > 100:
        fail("Tamanho de subvídeo inválido; use um valor entre 10 e 100 quadros.")
    args += ["--subvideo_length", str(subvideo_length)]
    device = str(p.get("device") or "auto").lower()
    if device not in ("auto", "cuda", "cpu"):
        fail("Dispositivo ProPainter inválido; use auto, cuda ou cpu.")
    env = os.environ.copy()
    use_cuda = device != "cpu"
    if device == "cuda":
        import torch
        if not torch.cuda.is_available():
            fail("CUDA foi selecionado, mas não está disponível neste ambiente PyTorch.")
    elif device == "cpu":
        env["CUDA_VISIBLE_DEVICES"] = ""
        use_cuda = False
    else:
        import torch
        use_cuda = torch.cuda.is_available()
    if use_cuda:
        args.append("--fp16")
    run_checked(args, source, timeout=24 * 3600, env=env)
    candidates = [item for item in out.rglob("inpaint_out.mp4") if item.is_file()]
    if not candidates:
        fail("ProPainter terminou sem produzir inpaint_out.mp4.")
    result_video = candidates[0]
    # Preserve the source audio; ProPainter emits the reconstructed video stream.
    muxed = out / "inpaint_with_original_audio.mp4"
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        fail("FFmpeg é necessário para preservar o áudio original.")
    run_checked([ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", str(result_video), "-i", str(video), "-map", "0:v:0", "-map", "1:a?", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-t", str(info["frameCount"] / info["fps"]), "-movflags", "+faststart", str(muxed)], out, timeout=3600)
    if not muxed.is_file() or muxed.stat().st_size < 1024:
        fail("A reconstrução terminou, mas a preservação do áudio falhou.")
    result_info = video_stream_info(muxed)
    if result_info["frameCount"] < 2:
        fail("O vídeo reconstruído não passou na verificação mínima de quadros.")
    if result_info["frameCount"] != info["frameCount"] or result_info["width"] != info["width"] or result_info["height"] != info["height"] or abs(result_info["fps"] - info["fps"]) > 0.1:
        fail("A validação temporal falhou: o vídeo reconstruído não preservou contagem de quadros, resolução e FPS do original.")
    return {"component": "propainter", "operation": "video-inpainting", "path": str(muxed), "outputDirectory": str(out), "sizeBytes": muxed.stat().st_size, "frameCount": result_info["frameCount"], "fps": result_info["fps"], "width": result_info["width"], "height": result_info["height"]}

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
    if component == "sam2" and p.get("operation") == "analyze-scene":
        result = analyze_scene(p, output)
    elif component == "sam2":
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

"""Launches vendor-maintained inference entrypoints without copying their model code."""
import base64
import glob
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import sys


def _run(command, cwd):
    env = os.environ.copy()
    env.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")
    completed = subprocess.run(command, cwd=cwd, env=env, text=True, stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT)
    if completed.returncode:
        raise RuntimeError("Pipeline oficial terminou com erro:\n" + completed.stdout[-12000:])


def _image(payload):
    value = payload.get("sourceImage")
    if not value:
        return None, None
    if isinstance(value, str) and value.startswith("data:image/"):
        header, encoded = value.split(",", 1)
        suffix = ".jpg" if "jpeg" in header else ".png"
        handle = tempfile.NamedTemporaryFile(prefix="multiai-ref-", suffix=suffix, delete=False)
        handle.write(base64.b64decode(encoded))
        handle.close()
        return handle.name, handle.name
    candidate = Path(str(value))
    if candidate.is_file():
        return str(candidate.resolve()), None
    raise RuntimeError("A imagem de referência não é um arquivo local nem um data URL válido.")


def _dimensions(payload, family):
    resolution = str(payload.get("resolution") or "720p").lower()
    width = int(payload.get("width") or (1920 if resolution == "1080p" else 1280))
    height = int(payload.get("height") or (1080 if resolution == "1080p" else 720))
    if family.startswith("wan"):
        if family == "wan21-1.3b":
            return "832*480" if width >= height else "480*832"
        if family == "wan22-5b":
            return "1280*704" if width >= height else "704*1280"
        if width >= height:
            return "1280*720" if resolution not in ("480p", "240p") else "832*480"
        return "720*1280" if resolution not in ("480p", "240p") else "480*832"
    return width, height


def generate_official(payload):
    model_id = payload["modelId"]
    source = Path(payload["sourceCodePath"]).resolve()
    weights = Path(payload["modelPath"]).resolve()
    output = Path(payload["outputPath"]).resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    if not source.is_dir():
        raise RuntimeError("Código oficial não instalado. Reinstale o runtime nativo deste modelo.")
    if not weights.is_dir():
        raise RuntimeError("Diretório de pesos não encontrado: " + str(weights))
    image_path, cleanup = _image(payload)
    prompt = str(payload.get("prompt") or "")
    duration = max(1, min(30, int(payload.get("durationSeconds") or 5)))
    try:
        if model_id in ("wan21", "wan21-14b", "wan22", "wan22-14b"):
            is_v2 = model_id.startswith("wan22")
            if is_v2:
                task = "ti2v-5B" if model_id == "wan22" else ("i2v-A14B" if image_path else "t2v-A14B")
            else:
                task = "t2v-1.3B" if model_id == "wan21" else ("i2v-14B" if image_path else "t2v-14B")
            size = _dimensions(payload, "wan21-1.3b" if model_id == "wan21" else "wan22-5b" if model_id == "wan22" else "wan")
            fps = 16 if not is_v2 else 24
            frames = max(17, min(241, duration * fps + 1))
            command = [sys.executable, str(source / "generate.py"),
                       "--task", task, "--size", size, "--ckpt_dir", str(weights),
                       "--prompt", prompt, "--frame_num", str(frames), "--save_file", str(output),
                       "--offload_model", "True", "--t5_cpu"]
            if is_v2:
                command.extend(["--convert_model_dtype"])
            if image_path:
                command.extend(["--image", image_path])
            _run(command, source)
        elif model_id in ("ltx096", "ltx098"):
            if model_id == "ltx096":
                checkpoint = weights / "ltxv-2b-0.9.6-distilled-04-25.safetensors"
                config_name = "ltxv-2b-0.9.6-distilled.yaml"
                upsampler = None
            else:
                checkpoint_13b = weights / "ltxv-13b-0.9.8-distilled.safetensors"
                checkpoint_2b = weights / "ltxv-2b-0.9.8-distilled.safetensors"
                checkpoint = checkpoint_13b if checkpoint_13b.is_file() else checkpoint_2b
                config_name = "ltxv-13b-0.9.8-distilled.yaml" if checkpoint == checkpoint_13b else "ltxv-2b-0.9.8-distilled.yaml"
                upsampler = weights / "ltxv-spatial-upscaler-0.9.8.safetensors"
                if not upsampler.is_file():
                    raise RuntimeError("LTX-Video 0.9.8 exige também ltxv-spatial-upscaler-0.9.8.safetensors.")
            if not checkpoint.is_file():
                raise RuntimeError("Checkpoint LTX oficial não encontrado em " + str(weights))
            config_path = source / "configs" / config_name
            if not config_path.is_file():
                raise RuntimeError("Config oficial LTX não encontrado: " + str(config_path))
            config_text = config_path.read_text(encoding="utf-8")
            updated_config = []
            for line in config_text.splitlines():
                if line.startswith("checkpoint_path:"):
                    line = 'checkpoint_path: "' + checkpoint.as_posix() + '"'
                if upsampler and line.startswith("spatial_upscaler_model_path:"):
                    line = 'spatial_upscaler_model_path: "' + upsampler.as_posix() + '"'
                updated_config.append(line)
            config_text = "\n".join(updated_config) + "\n"
            temp_config = tempfile.NamedTemporaryFile(prefix="multiai-ltx-", suffix=".yaml", delete=False)
            temp_config.write(config_text.encode("utf-8"))
            temp_config.close()
            resolution = str(payload.get("resolution", "720p")).lower()
            default_width, default_height = (960, 544) if resolution in ("240p", "480p") else (1920, 1088) if resolution == "1080p" else (1280, 704)
            width = int(payload.get("width") or default_width)
            height = int(payload.get("height") or default_height)
            frames = max(9, ((duration * 30 - 1 + 7) // 8) * 8 + 1)
            command = [sys.executable, str(source / "inference.py"), "--prompt", prompt,
                       "--height", str(height), "--width", str(width), "--num_frames", str(frames),
                       "--seed", str(int(payload.get("seed") or 42)), "--pipeline_config", temp_config.name,
                       "--output_path", str(output)]
            if image_path:
                command.extend(["--conditioning_media_paths", image_path, "--conditioning_start_frames", "0"])
            try:
                _run(command, source)
            finally:
                try:
                    os.unlink(temp_config.name)
                except OSError:
                    pass
        elif model_id == "ltx2":
            transformer = weights / "diffusion_models" / "ltx-2.5-22b-distilled-transformer-bf16.safetensors"
            text_encoder = weights / "text_encoders" / "gemma4-12b-with-proj-ltx-2.5-bf16.safetensors"
            video_vae = weights / "vae" / "ltx-2.5-video-vae-bf16.safetensors"
            audio_vae = weights / "vae" / "ltx-2.5-audio-vae-bf16.safetensors"
            upsampler = weights / "latent_upscale_models" / "ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors"
            required = [transformer, text_encoder, video_vae, audio_vae, upsampler]
            missing = [str(path) for path in required if not path.is_file()]
            if missing:
                raise RuntimeError("LTX-2.5 split checkpoint incompleto; faltam componentes: " + ", ".join(missing))
            resolution = str(payload.get("resolution", "720p")).lower()
            default_width, default_height = (848, 480) if resolution in ("240p", "480p") else (1920, 1080) if resolution == "1080p" else (1280, 720)
            width = int(payload.get("width") or default_width)
            height = int(payload.get("height") or default_height)
            frames = max(9, ((duration * 24 - 1) // 8) * 8 + 1)
            command = [sys.executable, "-m", "ltx_pipelines.distilled",
                       "--transformer-path", str(transformer), "--text-encoder-path", str(text_encoder),
                       "--video-vae-path", str(video_vae), "--audio-vae-path", str(audio_vae),
                       "--spatial-upsampler-path", str(upsampler), "--prompt", prompt,
                       "--output-path", str(output), "--height", str(height), "--width", str(width),
                       "--num-frames", str(frames), "--frame-rate", "24", "--seed", str(int(payload.get("seed") or 42)),
                       "--quantization", "fp8-cast", "--offload", "cpu"]
            if image_path:
                command.extend(["--image", image_path, "0", "1.0"])
            _run(command, source)
        elif model_id == "mochi":
            if shutil.which("ffmpeg") is None:
                raise RuntimeError("Mochi exige FFmpeg instalado e disponível no PATH.")
            if not (weights / "dit.safetensors").is_file() or not (weights / "decoder.safetensors").is_file():
                raise RuntimeError("Mochi exige dit.safetensors e decoder.safetensors em modelos/mochi/.")
            resolution = str(payload.get("resolution", "720p")).lower()
            width, height = 848, 480
            frames = max(7, ((duration * 24 - 1 + 3) // 6) * 6 + 1)
            run_dir = output.parent / (output.stem + "-official-output")
            run_dir.mkdir(parents=True, exist_ok=True)
            command = [sys.executable, str(source / "demos" / "cli.py"), "--model_dir", str(weights),
                       "--cpu_offload", "--prompt", prompt, "--width", str(width), "--height", str(height),
                       "--num_frames", str(frames), "--seed", str(int(payload.get("seed") or 42)),
                       "--num_steps", "64", "--out_dir", str(run_dir)]
            _run(command, source)
            generated = [Path(p) for p in glob.glob(str(run_dir / "output_*.mp4"))]
            if not generated:
                raise RuntimeError("Mochi terminou sem produzir MP4 em " + str(run_dir))
            shutil.copy2(max(generated, key=lambda p: p.stat().st_mtime), output)
        elif model_id == "hunyuan13":
            frames = max(49, min(257, duration * 24 + 9))
            resolution = str(payload.get("resolution", "720p")).lower()
            height, width = (544, 960) if resolution in ("240p", "480p") else (720, 1280)
            if width < height:
                height, width = width, height
            run_dir = output.parent / (output.stem + "-official-output")
            run_dir.mkdir(parents=True, exist_ok=True)
            command = [sys.executable, str(source / "sample_video.py"), "--model-base", str(weights),
                       "--prompt", prompt, "--video-size", str(height), str(width),
                       "--video-length", str(frames), "--infer-steps", "50",
                       "--flow-reverse", "--use-cpu-offload", "--save-path", str(run_dir)]
            _run(command, source)
            generated = [Path(p) for p in glob.glob(str(run_dir / "*.mp4"))]
            if not generated:
                raise RuntimeError("HunyuanVideo terminou sem produzir MP4 em " + str(run_dir))
            shutil.copy2(max(generated, key=lambda p: p.stat().st_mtime), output)
        elif model_id == "skyv2":
            resolution = "540P" if str(payload.get("resolution", "")).lower() in ("240p", "480p") else "720P"
            base_frames = 97 if resolution == "540P" else 121
            frames = max(base_frames, min(1457, ((duration * 24 - 1 + 3) // 4) * 4 + 1))
            run_dir = output.parent / (output.stem + "-official-output")
            run_dir.mkdir(parents=True, exist_ok=True)
            command = [sys.executable, str(source / "generate_video.py"), "--model_id", str(weights),
                       "--prompt", prompt, "--resolution", resolution, "--num_frames", str(frames),
                       "--inference_steps", "50", "--fps", "24", "--offload", "--outdir", str(run_dir)]
            if image_path:
                command.extend(["--image", image_path])
            _run(command, source)
            generated = [Path(p) for p in glob.glob(str(run_dir / "*.mp4"))]
            if not generated:
                raise RuntimeError("SkyReels-V2 terminou sem produzir MP4 em " + str(run_dir))
            shutil.copy2(max(generated, key=lambda p: p.stat().st_mtime), output)
        elif model_id == "hunyuan15":
            resolution = "480p" if str(payload.get("resolution", "720p")).lower() in ("240p", "480p") else "720p"
            frames = max(49, min(241, duration * 24 + 1))
            command = [sys.executable, str(source / "generate.py"),
                       "--prompt", prompt, "--resolution", resolution, "--model_path", str(weights),
                       "--video_length", str(frames), "--output_path", str(output),
                       "--offloading", "true", "--rewrite", "false"]
            if image_path:
                command.extend(["--image_path", image_path])
            _run(command, source)
        elif model_id == "skyv3":
            if not image_path:
                raise RuntimeError("SkyReels-V3 Reference-to-Video exige ao menos uma imagem de referência.")
            command = [sys.executable, str(source / "generate_video.py"),
                       "--task_type", "reference_to_video", "--model_id", str(weights),
                       "--ref_imgs", image_path, "--prompt", prompt, "--duration", str(min(duration, 5)),
                       "--resolution", "480P" if str(payload.get("resolution", "")).lower() in ("240p", "480p") else "720P",
                       "--offload"]
            before = set(glob.glob(str(source / "result" / "reference_to_video" / "*.mp4")))
            _run(command, source)
            generated = [Path(p) for p in glob.glob(str(source / "result" / "reference_to_video" / "*.mp4"))
                         if p not in before]
            if not generated:
                raise RuntimeError("SkyReels-V3 terminou sem produzir MP4 no diretório oficial result/reference_to_video.")
            newest = max(generated, key=lambda p: p.stat().st_mtime)
            shutil.copy2(newest, output)
        else:
            raise RuntimeError("Não há adaptador oficial registrado para " + model_id)
        if not output.is_file() or output.stat().st_size < 1024:
            raise RuntimeError("O pipeline oficial não criou um MP4 válido no caminho de saída.")
        return {"output": str(output), "modelId": model_id, "source": str(source)}
    finally:
        if cleanup:
            try:
                os.unlink(cleanup)
            except OSError:
                pass
, 'checkpoint_path: "' + checkpoint.as_posix() + '"', config_text)
            if upsampler:
                config_text = re.sub(r'(?m)^spatial_upscaler_model_path:.*
            transformer = weights / "diffusion_models" / "ltx-2.5-22b-distilled-transformer-bf16.safetensors"
            text_encoder = weights / "text_encoders" / "gemma4-12b-with-proj-ltx-2.5-bf16.safetensors"
            video_vae = weights / "vae" / "ltx-2.5-video-vae-bf16.safetensors"
            audio_vae = weights / "vae" / "ltx-2.5-audio-vae-bf16.safetensors"
            upsampler = weights / "latent_upscale_models" / "ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors"
            required = [transformer, text_encoder, video_vae, audio_vae, upsampler]
            missing = [str(path) for path in required if not path.is_file()]
            if missing:
                raise RuntimeError("LTX-2.5 split checkpoint incompleto; faltam componentes: " + ", ".join(missing))
            resolution = str(payload.get("resolution", "720p")).lower()
            default_width, default_height = (848, 480) if resolution in ("240p", "480p") else (1920, 1080) if resolution == "1080p" else (1280, 720)
            width = int(payload.get("width") or default_width)
            height = int(payload.get("height") or default_height)
            frames = max(9, ((duration * 24 - 1) // 8) * 8 + 1)
            command = [sys.executable, "-m", "ltx_pipelines.distilled",
                       "--transformer-path", str(transformer), "--text-encoder-path", str(text_encoder),
                       "--video-vae-path", str(video_vae), "--audio-vae-path", str(audio_vae),
                       "--spatial-upsampler-path", str(upsampler), "--prompt", prompt,
                       "--output-path", str(output), "--height", str(height), "--width", str(width),
                       "--num-frames", str(frames), "--frame-rate", "24", "--seed", str(int(payload.get("seed") or 42)),
                       "--quantization", "fp8-cast", "--offload", "cpu"]
            if image_path:
                command.extend(["--image", image_path, "0", "1.0"])
            _run(command, source)
        elif model_id == "mochi":
            if shutil.which("ffmpeg") is None:
                raise RuntimeError("Mochi exige FFmpeg instalado e disponível no PATH.")
            if not (weights / "dit.safetensors").is_file() or not (weights / "decoder.safetensors").is_file():
                raise RuntimeError("Mochi exige dit.safetensors e decoder.safetensors em modelos/mochi/.")
            resolution = str(payload.get("resolution", "720p")).lower()
            width, height = 848, 480
            frames = max(7, ((duration * 24 - 1 + 3) // 6) * 6 + 1)
            run_dir = output.parent / (output.stem + "-official-output")
            run_dir.mkdir(parents=True, exist_ok=True)
            command = [sys.executable, str(source / "demos" / "cli.py"), "--model_dir", str(weights),
                       "--cpu_offload", "--prompt", prompt, "--width", str(width), "--height", str(height),
                       "--num_frames", str(frames), "--seed", str(int(payload.get("seed") or 42)),
                       "--num_steps", "64", "--out_dir", str(run_dir)]
            _run(command, source)
            generated = [Path(p) for p in glob.glob(str(run_dir / "output_*.mp4"))]
            if not generated:
                raise RuntimeError("Mochi terminou sem produzir MP4 em " + str(run_dir))
            shutil.copy2(max(generated, key=lambda p: p.stat().st_mtime), output)
        elif model_id == "hunyuan13":
            frames = max(49, min(257, duration * 24 + 9))
            resolution = str(payload.get("resolution", "720p")).lower()
            height, width = (544, 960) if resolution in ("240p", "480p") else (720, 1280)
            if width < height:
                height, width = width, height
            run_dir = output.parent / (output.stem + "-official-output")
            run_dir.mkdir(parents=True, exist_ok=True)
            command = [sys.executable, str(source / "sample_video.py"), "--model-base", str(weights),
                       "--prompt", prompt, "--video-size", str(height), str(width),
                       "--video-length", str(frames), "--infer-steps", "50",
                       "--flow-reverse", "--use-cpu-offload", "--save-path", str(run_dir)]
            _run(command, source)
            generated = [Path(p) for p in glob.glob(str(run_dir / "*.mp4"))]
            if not generated:
                raise RuntimeError("HunyuanVideo terminou sem produzir MP4 em " + str(run_dir))
            shutil.copy2(max(generated, key=lambda p: p.stat().st_mtime), output)
        elif model_id == "skyv2":
            resolution = "540P" if str(payload.get("resolution", "")).lower() in ("240p", "480p") else "720P"
            base_frames = 97 if resolution == "540P" else 121
            frames = max(base_frames, min(1457, ((duration * 24 - 1 + 3) // 4) * 4 + 1))
            run_dir = output.parent / (output.stem + "-official-output")
            run_dir.mkdir(parents=True, exist_ok=True)
            command = [sys.executable, str(source / "generate_video.py"), "--model_id", str(weights),
                       "--prompt", prompt, "--resolution", resolution, "--num_frames", str(frames),
                       "--inference_steps", "50", "--fps", "24", "--offload", "--outdir", str(run_dir)]
            if image_path:
                command.extend(["--image", image_path])
            _run(command, source)
            generated = [Path(p) for p in glob.glob(str(run_dir / "*.mp4"))]
            if not generated:
                raise RuntimeError("SkyReels-V2 terminou sem produzir MP4 em " + str(run_dir))
            shutil.copy2(max(generated, key=lambda p: p.stat().st_mtime), output)
        elif model_id == "hunyuan15":
            resolution = "480p" if str(payload.get("resolution", "720p")).lower() in ("240p", "480p") else "720p"
            frames = max(49, min(241, duration * 24 + 1))
            command = [sys.executable, str(source / "generate.py"),
                       "--prompt", prompt, "--resolution", resolution, "--model_path", str(weights),
                       "--video_length", str(frames), "--output_path", str(output),
                       "--offloading", "true", "--rewrite", "false"]
            if image_path:
                command.extend(["--image_path", image_path])
            _run(command, source)
        elif model_id == "skyv3":
            if not image_path:
                raise RuntimeError("SkyReels-V3 Reference-to-Video exige ao menos uma imagem de referência.")
            command = [sys.executable, str(source / "generate_video.py"),
                       "--task_type", "reference_to_video", "--model_id", str(weights),
                       "--ref_imgs", image_path, "--prompt", prompt, "--duration", str(min(duration, 5)),
                       "--resolution", "480P" if str(payload.get("resolution", "")).lower() in ("240p", "480p") else "720P",
                       "--offload"]
            before = set(glob.glob(str(source / "result" / "reference_to_video" / "*.mp4")))
            _run(command, source)
            generated = [Path(p) for p in glob.glob(str(source / "result" / "reference_to_video" / "*.mp4"))
                         if p not in before]
            if not generated:
                raise RuntimeError("SkyReels-V3 terminou sem produzir MP4 no diretório oficial result/reference_to_video.")
            newest = max(generated, key=lambda p: p.stat().st_mtime)
            shutil.copy2(newest, output)
        else:
            raise RuntimeError("Não há adaptador oficial registrado para " + model_id)
        if not output.is_file() or output.stat().st_size < 1024:
            raise RuntimeError("O pipeline oficial não criou um MP4 válido no caminho de saída.")
        return {"output": str(output), "modelId": model_id, "source": str(source)}
    finally:
        if cleanup:
            try:
                os.unlink(cleanup)
            except OSError:
                pass
, 'spatial_upscaler_model_path: "' + upsampler.as_posix() + '"', config_text)
            temp_config = tempfile.NamedTemporaryFile(prefix="multiai-ltx-", suffix=".yaml", delete=False)
            temp_config.write(config_text.encode("utf-8"))
            temp_config.close()
            resolution = str(payload.get("resolution", "720p")).lower()
            default_width, default_height = (960, 544) if resolution in ("240p", "480p") else (1920, 1088) if resolution == "1080p" else (1280, 704)
            width = int(payload.get("width") or default_width)
            height = int(payload.get("height") or default_height)
            frames = max(9, ((duration * 30 - 1 + 7) // 8) * 8 + 1)
            command = [sys.executable, str(source / "inference.py"), "--prompt", prompt,
                       "--height", str(height), "--width", str(width), "--num_frames", str(frames),
                       "--seed", str(int(payload.get("seed") or 42)), "--pipeline_config", temp_config.name,
                       "--output_path", str(output)]
            if image_path:
                command.extend(["--conditioning_media_paths", image_path, "--conditioning_start_frames", "0"])
            try:
                _run(command, source)
            finally:
                try:
                    os.unlink(temp_config.name)
                except OSError:
                    pass
        elif model_id == "ltx2":
            transformer = weights / "diffusion_models" / "ltx-2.5-22b-distilled-transformer-bf16.safetensors"
            text_encoder = weights / "text_encoders" / "gemma4-12b-with-proj-ltx-2.5-bf16.safetensors"
            video_vae = weights / "vae" / "ltx-2.5-video-vae-bf16.safetensors"
            audio_vae = weights / "vae" / "ltx-2.5-audio-vae-bf16.safetensors"
            upsampler = weights / "latent_upscale_models" / "ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors"
            required = [transformer, text_encoder, video_vae, audio_vae, upsampler]
            missing = [str(path) for path in required if not path.is_file()]
            if missing:
                raise RuntimeError("LTX-2.5 split checkpoint incompleto; faltam componentes: " + ", ".join(missing))
            resolution = str(payload.get("resolution", "720p")).lower()
            default_width, default_height = (848, 480) if resolution in ("240p", "480p") else (1920, 1080) if resolution == "1080p" else (1280, 720)
            width = int(payload.get("width") or default_width)
            height = int(payload.get("height") or default_height)
            frames = max(9, ((duration * 24 - 1) // 8) * 8 + 1)
            command = [sys.executable, "-m", "ltx_pipelines.distilled",
                       "--transformer-path", str(transformer), "--text-encoder-path", str(text_encoder),
                       "--video-vae-path", str(video_vae), "--audio-vae-path", str(audio_vae),
                       "--spatial-upsampler-path", str(upsampler), "--prompt", prompt,
                       "--output-path", str(output), "--height", str(height), "--width", str(width),
                       "--num-frames", str(frames), "--frame-rate", "24", "--seed", str(int(payload.get("seed") or 42)),
                       "--quantization", "fp8-cast", "--offload", "cpu"]
            if image_path:
                command.extend(["--image", image_path, "0", "1.0"])
            _run(command, source)
        elif model_id == "mochi":
            if shutil.which("ffmpeg") is None:
                raise RuntimeError("Mochi exige FFmpeg instalado e disponível no PATH.")
            if not (weights / "dit.safetensors").is_file() or not (weights / "decoder.safetensors").is_file():
                raise RuntimeError("Mochi exige dit.safetensors e decoder.safetensors em modelos/mochi/.")
            resolution = str(payload.get("resolution", "720p")).lower()
            width, height = 848, 480
            frames = max(7, ((duration * 24 - 1 + 3) // 6) * 6 + 1)
            run_dir = output.parent / (output.stem + "-official-output")
            run_dir.mkdir(parents=True, exist_ok=True)
            command = [sys.executable, str(source / "demos" / "cli.py"), "--model_dir", str(weights),
                       "--cpu_offload", "--prompt", prompt, "--width", str(width), "--height", str(height),
                       "--num_frames", str(frames), "--seed", str(int(payload.get("seed") or 42)),
                       "--num_steps", "64", "--out_dir", str(run_dir)]
            _run(command, source)
            generated = [Path(p) for p in glob.glob(str(run_dir / "output_*.mp4"))]
            if not generated:
                raise RuntimeError("Mochi terminou sem produzir MP4 em " + str(run_dir))
            shutil.copy2(max(generated, key=lambda p: p.stat().st_mtime), output)
        elif model_id == "hunyuan13":
            frames = max(49, min(257, duration * 24 + 9))
            resolution = str(payload.get("resolution", "720p")).lower()
            height, width = (544, 960) if resolution in ("240p", "480p") else (720, 1280)
            if width < height:
                height, width = width, height
            run_dir = output.parent / (output.stem + "-official-output")
            run_dir.mkdir(parents=True, exist_ok=True)
            command = [sys.executable, str(source / "sample_video.py"), "--model-base", str(weights),
                       "--prompt", prompt, "--video-size", str(height), str(width),
                       "--video-length", str(frames), "--infer-steps", "50",
                       "--flow-reverse", "--use-cpu-offload", "--save-path", str(run_dir)]
            _run(command, source)
            generated = [Path(p) for p in glob.glob(str(run_dir / "*.mp4"))]
            if not generated:
                raise RuntimeError("HunyuanVideo terminou sem produzir MP4 em " + str(run_dir))
            shutil.copy2(max(generated, key=lambda p: p.stat().st_mtime), output)
        elif model_id == "skyv2":
            resolution = "540P" if str(payload.get("resolution", "")).lower() in ("240p", "480p") else "720P"
            base_frames = 97 if resolution == "540P" else 121
            frames = max(base_frames, min(1457, ((duration * 24 - 1 + 3) // 4) * 4 + 1))
            run_dir = output.parent / (output.stem + "-official-output")
            run_dir.mkdir(parents=True, exist_ok=True)
            command = [sys.executable, str(source / "generate_video.py"), "--model_id", str(weights),
                       "--prompt", prompt, "--resolution", resolution, "--num_frames", str(frames),
                       "--inference_steps", "50", "--fps", "24", "--offload", "--outdir", str(run_dir)]
            if image_path:
                command.extend(["--image", image_path])
            _run(command, source)
            generated = [Path(p) for p in glob.glob(str(run_dir / "*.mp4"))]
            if not generated:
                raise RuntimeError("SkyReels-V2 terminou sem produzir MP4 em " + str(run_dir))
            shutil.copy2(max(generated, key=lambda p: p.stat().st_mtime), output)
        elif model_id == "hunyuan15":
            resolution = "480p" if str(payload.get("resolution", "720p")).lower() in ("240p", "480p") else "720p"
            frames = max(49, min(241, duration * 24 + 1))
            command = [sys.executable, str(source / "generate.py"),
                       "--prompt", prompt, "--resolution", resolution, "--model_path", str(weights),
                       "--video_length", str(frames), "--output_path", str(output),
                       "--offloading", "true", "--rewrite", "false"]
            if image_path:
                command.extend(["--image_path", image_path])
            _run(command, source)
        elif model_id == "skyv3":
            if not image_path:
                raise RuntimeError("SkyReels-V3 Reference-to-Video exige ao menos uma imagem de referência.")
            command = [sys.executable, str(source / "generate_video.py"),
                       "--task_type", "reference_to_video", "--model_id", str(weights),
                       "--ref_imgs", image_path, "--prompt", prompt, "--duration", str(min(duration, 5)),
                       "--resolution", "480P" if str(payload.get("resolution", "")).lower() in ("240p", "480p") else "720P",
                       "--offload"]
            before = set(glob.glob(str(source / "result" / "reference_to_video" / "*.mp4")))
            _run(command, source)
            generated = [Path(p) for p in glob.glob(str(source / "result" / "reference_to_video" / "*.mp4"))
                         if p not in before]
            if not generated:
                raise RuntimeError("SkyReels-V3 terminou sem produzir MP4 no diretório oficial result/reference_to_video.")
            newest = max(generated, key=lambda p: p.stat().st_mtime)
            shutil.copy2(newest, output)
        else:
            raise RuntimeError("Não há adaptador oficial registrado para " + model_id)
        if not output.is_file() or output.stat().st_size < 1024:
            raise RuntimeError("O pipeline oficial não criou um MP4 válido no caminho de saída.")
        return {"output": str(output), "modelId": model_id, "source": str(source)}
    finally:
        if cleanup:
            try:
                os.unlink(cleanup)
            except OSError:
                pass

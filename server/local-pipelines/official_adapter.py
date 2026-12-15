"""Launches vendor-maintained inference entrypoints without copying their model code."""
import base64
import glob
import os
import re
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


def _decode_upload(value, allowed_prefix, max_bytes, label):
    if not isinstance(value, str):
        raise RuntimeError(label + " inválido.")
    match = re.fullmatch(r"data:(" + allowed_prefix + r");base64,([A-Za-z0-9+/=]+)", value)
    if not match:
        raise RuntimeError(label + " deve usar um data URL base64 válido.")
    try:
        data = base64.b64decode(match.group(2), validate=True)
    except Exception as exc:
        raise RuntimeError(label + " contém base64 inválido.") from exc
    if not data or len(data) > max_bytes:
        raise RuntimeError(label + " excede o limite de tamanho permitido.")
    return match.group(1), data


def _image(payload):
    value = payload.get("sourceImage")
    if not value:
        return None, None
    if isinstance(value, str) and value.startswith("data:image/"):
        mime, data = _decode_upload(value, r"image/(?:png|jpeg)", 8 * 1024 * 1024, "Imagem de referência")
        suffix = ".jpg" if mime.endswith("jpeg") else ".png"
        handle = tempfile.NamedTemporaryFile(prefix="multiai-ref-", suffix=suffix, delete=False)
        handle.write(data)
        handle.close()
        return handle.name, handle.name
    candidate = Path(str(value))
    if candidate.is_file():
        return str(candidate.resolve()), None
    raise RuntimeError("A imagem de referência não é um arquivo local nem um data URL válido.")


def _video(payload):
    value = payload.get("sourceVideo")
    if not value:
        return None, None
    if isinstance(value, str) and value.startswith("data:video/"):
        mime, data = _decode_upload(value, r"video/(?:mp4|quicktime|webm)", 8 * 1024 * 1024, "Vídeo de condução")
        suffix = ".webm" if mime.endswith("webm") else ".mov" if mime.endswith("quicktime") else ".mp4"
        handle = tempfile.NamedTemporaryFile(prefix="multiai-driving-", suffix=suffix, delete=False)
        handle.write(data)
        handle.close()
        return handle.name, handle.name
    candidate = Path(str(value))
    if candidate.is_file():
        return str(candidate.resolve()), None
    raise RuntimeError("O vídeo de condução não é um arquivo local nem um data URL válido.")


def _audio(payload):
    value = payload.get("sourceAudio")
    if not value:
        return None, None
    if isinstance(value, str):
        match = re.fullmatch(r"data:(audio/(?:wav|x-wav|mpeg|mp4));base64,([A-Za-z0-9+/=]+)", value)
        if not match:
            raise RuntimeError("Áudio de condução deve ser WAV, MP3 ou M4A em data URL base64.")
        try:
            data = base64.b64decode(match.group(2), validate=True)
        except Exception as exc:
            raise RuntimeError("O áudio de condução contém base64 inválido.") from exc
        if not data or len(data) > 8 * 1024 * 1024:
            raise RuntimeError("O áudio de condução deve ter no máximo 8 MiB.")
        suffix = ".wav" if match.group(1) in ("audio/wav", "audio/x-wav") else ".mp3" if match.group(1) == "audio/mpeg" else ".m4a"
        handle = tempfile.NamedTemporaryFile(prefix="multiai-driving-audio-", suffix=suffix, delete=False)
        handle.write(data)
        handle.close()
        return handle.name, handle.name
    candidate = Path(str(value))
    if candidate.is_file():
        return str(candidate.resolve()), None
    raise RuntimeError("O áudio de condução não é um arquivo local nem um data URL válido.")


def _reference_images(payload):
    values = payload.get("referenceImages") or []
    if not 1 <= len(values) <= 9:
        raise RuntimeError("MiniMax H3 Ref2VA exige de 1 a 9 imagens de referência (vídeos/áudios ainda não são aceitos pelo formulário do estúdio).")
    paths = []
    for value in values:
        if not isinstance(value, str) or not value.startswith("data:image/"):
            raise RuntimeError("As referências MiniMax H3 devem ser imagens PNG/JPEG.")
        mime, data = _decode_upload(value, r"image/(?:png|jpeg)", 2 * 1024 * 1024, "Referência MiniMax H3")
        suffix = ".jpg" if mime.endswith("jpeg") else ".png"
        handle = tempfile.NamedTemporaryFile(prefix="multiai-h3-ref-", suffix=suffix, delete=False)
        handle.write(data)
        handle.close()
        paths.append(handle.name)
    return paths

def _images(payload):
    values = payload.get("referenceImages") or []
    if len(values) != 3:
        raise RuntimeError("SkyReels-A2 exige três imagens de referência: pessoa/elemento, objeto e cenário.")
    paths = []
    for value in values:
        if not isinstance(value, str) or not value.startswith("data:image/"):
            raise RuntimeError("As três referências do SkyReels-A2 devem ser imagens PNG/JPEG enviadas pelo estúdio.")
        mime, data = _decode_upload(value, r"image/(?:png|jpeg)", 8 * 1024 * 1024, "Referência SkyReels-A2")
        suffix = ".jpg" if mime.endswith("jpeg") else ".png"
        handle = tempfile.NamedTemporaryFile(prefix="multiai-a2-ref-", suffix=suffix, delete=False)
        handle.write(data)
        handle.close()
        paths.append(handle.name)
    return paths

def _dimensions(payload, family):
    resolution = str(payload.get("resolution") or "720p").lower()
    width = int(payload.get("width") or (1920 if resolution == "1080p" else 1280))
    height = int(payload.get("height") or (1080 if resolution == "1080p" else 720))
    if family.startswith("wan"):
        if family == "wan21-1.3b":
            return "832*480" if width >= height else "480*832"
        if family == "wan22-5b":
            if resolution in ("480p", "240p"):
                return "832*480" if width >= height else "480*832"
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
    if str(source) not in sys.path:
        sys.path.insert(0, str(source))
    if not weights.is_dir():
        raise RuntimeError("Diretório de pesos não encontrado: " + str(weights))
    image_path, cleanup = _image(payload)
    video_path, cleanup_video = _video(payload)
    audio_path, cleanup_audio = _audio(payload)
    cleanup_refs = []
    prompt = str(payload.get("prompt") or "")
    duration = max(1, min(30, int(payload.get("durationSeconds") or 5)))
    try:
        if model_id in ("wan21", "wan21-14b", "wan22", "wan22-14b"):
            is_v2 = model_id.startswith("wan22")
            if is_v2:
                task = "ti2v-5B" if model_id == "wan22" else ("i2v-A14B" if str(payload.get("modelVariant") or "t2v") == "i2v" else "t2v-A14B")
            else:
                task = "t2v-1.3B" if model_id == "wan21" else ("i2v-14B" if str(payload.get("modelVariant") or "t2v") == "i2v480" else "t2v-14B")
            size = _dimensions(payload, "wan21-1.3b" if model_id == "wan21" else "wan22-5b" if model_id == "wan22" else "wan")
            fps = 16 if not is_v2 else 24
            frames = max(17, min(241, duration * fps + 1))
            command = [sys.executable, str(source / "generate.py"),
                       "--task", task, "--size", size, "--ckpt_dir", str(weights),
                       "--prompt", prompt, "--frame_num", str(frames), "--save_file", str(output),
                       "--offload_model", "True", "--t5_cpu", "--sample_steps", str(8 if payload.get("testMode") else 50)]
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
            frames = 9 if payload.get("testMode") else max(9, ((duration * 30 - 1 + 7) // 8) * 8 + 1)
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
                       "--num_steps", str(8 if payload.get("testMode") else 64), "--out_dir", str(run_dir)]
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
                       "--video-length", str(frames), "--infer-steps", str(8 if payload.get("testMode") else 50),
                       "--flow-reverse", "--use-cpu-offload", "--save-path", str(run_dir)]
            _run(command, source)
            generated = [Path(p) for p in glob.glob(str(run_dir / "*.mp4"))]
            if not generated:
                raise RuntimeError("HunyuanVideo terminou sem produzir MP4 em " + str(run_dir))
            shutil.copy2(max(generated, key=lambda p: p.stat().st_mtime), output)
        elif model_id == "skyv2":
            variant = str(payload.get("modelVariant") or ("i2v" if image_path else "t2v"))
            if variant not in ("i2v", "t2v"):
                raise RuntimeError("O adaptador nativo SkyReels-V2 suporta os checkpoints I2V e T2V; Diffusion Forcing requer outro fluxo.")
            if variant == "i2v" and not image_path:
                raise RuntimeError("SkyReels-V2 I2V exige imagem inicial.")
            if variant == "t2v" and image_path:
                raise RuntimeError("SkyReels-V2 T2V não aceita imagem inicial; selecione I2V.")
            resolution = "540P" if str(payload.get("resolution", "")).lower() in ("240p", "480p") else "720P"
            base_frames = 97 if resolution == "540P" else 121
            frames = max(base_frames, min(1457, ((duration * 24 - 1 + 3) // 4) * 4 + 1))
            run_dir = output.parent / (output.stem + "-official-output")
            run_dir.mkdir(parents=True, exist_ok=True)
            command = [sys.executable, str(source / "generate_video.py"), "--model_id", str(weights),
                       "--prompt", prompt, "--resolution", resolution, "--num_frames", str(frames),
                       "--inference_steps", str(8 if payload.get("testMode") else 50), "--fps", "24", "--offload", "--outdir", str(run_dir)]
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
                       "--offloading", "true", "--rewrite", "false", "--num_inference_steps", str(8 if payload.get("testMode") else 50)]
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
        elif model_id == "skyv1":
            variant = str(payload.get("modelVariant") or "default")
            task = "i2v" if image_path or variant == "i2v" else "t2v"
            if task == "i2v" and not image_path:
                raise RuntimeError("SkyReels-V1 I2V exige imagem inicial.")
            resolution = str(payload.get("resolution", "720p")).lower()
            width, height = (960, 544) if resolution in ("240p", "480p") else (1280, 720)
            if width < height:
                width, height = height, width
            frames = 97 if payload.get("testMode") else max(97, min(241, duration * 24 + 1))
            run_dir = output.parent / (output.stem + "-official-output")
            run_dir.mkdir(parents=True, exist_ok=True)
            command = [sys.executable, str(source / "video_generate.py"),
                       "--model_id", str(weights), "--outdir", output.stem,
                       "--task_type", task, "--height", str(height), "--width", str(width),
                       "--num_frames", str(frames), "--num_inference_steps", str(4 if payload.get("testMode") else 30),
                       "--prompt", prompt, "--seed", str(int(payload.get("seed") or 42)), "--offload"]
            if image_path:
                command.extend(["--image", image_path])
            _run(command, source)
            generated = [Path(p) for p in glob.glob(str(source / "results" / output.stem / "*.mp4"))]
            if not generated:
                raise RuntimeError("SkyReels-V1 terminou sem produzir MP4 no diretório oficial results.")
            shutil.copy2(max(generated, key=lambda p: p.stat().st_mtime), output)
        elif model_id == "ltx23":
            checkpoint = weights / "ltx-2.3-22b-distilled-1.1.safetensors"
            upsampler = weights / "ltx-2.3-spatial-upscaler-x2-1.1.safetensors"
            gemma_root = weights / "gemma-3-12b"
            if not checkpoint.is_file() or not upsampler.is_file():
                raise RuntimeError("LTX-2.3 exige ltx-2.3-22b-distilled-1.1.safetensors e ltx-2.3-spatial-upscaler-x2-1.1.safetensors.")
            if not gemma_root.is_dir():
                raise RuntimeError("Baixe o encoder Gemma 3 12B em modelos/ltx23/gemma-3-12b (repositório google/gemma-3-12b-it-qat-q4_0-unquantized).")
            resolution = str(payload.get("resolution", "720p")).lower()
            width, height = (768, 448) if resolution in ("240p", "480p") else (1280, 704)
            frames = max(9, ((duration * 24 - 1) // 8) * 8 + 1)
            command = [sys.executable, "-m", "ltx_pipelines.distilled",
                       "--distilled-checkpoint-path", str(checkpoint),
                       "--spatial-upsampler-path", str(upsampler),
                       "--gemma-root", str(gemma_root), "--prompt", prompt,
                       "--output-path", str(output), "--height", str(height), "--width", str(width),
                       "--num-frames", str(frames), "--seed", str(int(payload.get("seed") or 42))]
            if image_path:
                command.extend(["--image", image_path, "0", "0.8"])
            _run(command, source)
        elif model_id == "minimax-h3":
            import torch
            from diffusers import ComponentsManager, ModularPipeline
            from diffusers.utils.export_utils import encode_video
            if not torch.cuda.is_available():
                raise RuntimeError("MiniMax H3 exige GPU CUDA. O pipeline oficial usa BF16 e offload; memória RAM/VRAM suficiente continua obrigatória.")
            manager = ComponentsManager()
            manager.enable_auto_cpu_offload(device="cuda")
            workflow = str(payload.get("modelVariant") or "t2va")
            if workflow not in ("t2va", "fl2va", "ref2va"):
                raise RuntimeError("MiniMax H3 task variant must be t2va, fl2va or ref2va.")
            pipe = ModularPipeline.from_pretrained(str(weights), workflow=workflow, components_manager=manager)
            pipe.load_components(dtype=torch.bfloat16)
            frames = max(124, min(362, 17 * max(7, round((duration * 24 - 5) / 17)) + 5))
            frames = max(124, min(362, ((frames - 5 + 16) // 17) * 17 + 5))
            kwargs = {"prompt": prompt, "num_frames": frames,
                      "generator": torch.Generator(device="cuda").manual_seed(int(payload.get("seed") or 42)),
                      "output": ["videos", "audio", "sampling_rate"]}
            if workflow == "ref2va":
                from diffusers.modular_pipelines.minimax_h3 import MiniMaxH3ImageReference
                cleanup_refs = _reference_images(payload)
                kwargs["references"] = [MiniMaxH3ImageReference.from_file(ref) for ref in cleanup_refs]
            elif image_path:
                from diffusers.utils import load_image
                kwargs["image"] = load_image(image_path)
            result = pipe(**kwargs)
            encode_video(result["videos"][0], fps=24, output_path=str(output),
                         audio=result["audio"][0], audio_sample_rate=result["sampling_rate"])
        elif model_id in ("pyramid", "pyramid-mini"):
            import torch
            import PIL
            from PIL import Image
            from diffusers.utils import export_to_video
            from pyramid_dit import PyramidDiTForVideoGeneration
            model_name = "pyramid_flux" if model_id == "pyramid-mini" or str(payload.get("modelVariant") or "") == "miniflux" else "pyramid_mmdit"
            model_variant = "diffusion_transformer_384p" if str(payload.get("resolution", "")).lower() in ("240p", "480p") else "diffusion_transformer_768p"
            model_dtype = "bf16"
            if not torch.cuda.is_available():
                raise RuntimeError("Pyramid-Flow oficial requer CUDA para o caminho gerenciado.")
            torch.cuda.set_device(0)
            model = PyramidDiTForVideoGeneration(str(weights), model_dtype, model_name=model_name, model_variant=model_variant)
            model.vae.to("cuda"); model.dit.to("cuda"); model.text_encoder.to("cuda")
            model.vae.enable_tiling()
            width, height = (640, 384) if model_variant.endswith("384p") else (1280, 768)
            temp = max(1, min(31 if model_variant.endswith('768p') else 16, round(duration * 31 / 10)))
            with torch.no_grad(), torch.cuda.amp.autocast(enabled=True, dtype=torch.bfloat16):
                if image_path:
                    image = Image.open(image_path).convert("RGB").resize((width, height))
                    frames = model.generate_i2v(prompt=prompt, input_image=image,
                        num_inference_steps=[2, 2, 2] if payload.get("testMode") else [10, 10, 10],
                        temp=temp, guidance_scale=7.0, video_guidance_scale=4.0,
                        output_type="pil", save_memory=True)
                else:
                    frames = model.generate(prompt=prompt,
                        num_inference_steps=[2, 2, 2] if payload.get("testMode") else [20, 20, 20],
                        video_num_inference_steps=[2, 2, 2] if payload.get("testMode") else [10, 10, 10],
                        height=height, width=width, temp=temp, guidance_scale=7.0,
                        video_guidance_scale=5.0, output_type="pil", save_memory=True)
            export_to_video(frames, str(output), fps=24)
        elif model_id == "onlyflow":
            import gc
            import torch
            import torchvision
            import torchvision.transforms as T
            from PIL import Image
            from diffusers import MotionAdapter, DDIMScheduler, StableDiffusionPipeline
            from diffusers.utils import export_to_video, load_image
            from torchvision.models.optical_flow import raft_large, Raft_Large_Weights
            from models.flow_adaptor import FlowAdaptor, FlowEncoder
            from models.unet import UNetMotionModel
            from pipelines.pipeline_animation import FlowCtrlPipeline
            from tools.optical_flow import get_optical_flow
            if not torch.cuda.is_available():
                raise RuntimeError("OnlyFlow exige CUDA para o pipeline oficial de fluxo óptico.")
            if not video_path:
                raise RuntimeError("OnlyFlow é video-to-video: envie um vídeo-fonte com pelo menos 40 frames.")
            sd15 = weights / "stable-diffusion-v1-5"
            ip_adapter = weights / "ip-adapter"
            motion_path = weights / "animatediff-motion-adapter-v1-5-3"
            onlyflow_checkpoint = weights / "weights_fp16.ckpt"
            if not all(item.exists() for item in (sd15 / "model_index.json", ip_adapter / "models" / "ip-adapter_sd15.bin",
                                                   motion_path / "config.json", onlyflow_checkpoint)):
                raise RuntimeError("OnlyFlow requer pesos oficiais OnlyFlow, Stable Diffusion 1.5, IP-Adapter SD15 e AnimateDiff Motion Adapter instalados e verificados.")
            torch.backends.cuda.enable_cudnn_sdp(False)
            scheduler = DDIMScheduler.from_pretrained(str(sd15), subfolder="scheduler", clip_sample=False,
                timestep_spacing="linspace", beta_schedule="linear", steps_offset=1, local_files_only=True)
            base_pipe = StableDiffusionPipeline.from_pretrained(str(sd15), local_files_only=True)
            base_pipe.load_ip_adapter(str(ip_adapter), subfolder="models", weight_name="ip-adapter_sd15.bin", local_files_only=True)
            base_pipe.set_ip_adapter_scale(0.5)
            motion_adapter = MotionAdapter.from_pretrained(str(motion_path), local_files_only=True)
            unet = UNetMotionModel.from_unet2d(base_pipe.unet, motion_adapter=motion_adapter)
            unet.set_all_attn(flow_channels=[320, 640, 1280, 1280], add_spatial=False,
                add_temporal=True, encoder_only=False, query_condition=True, key_value_condition=True, flow_scale=1.0)
            flow_encoder = FlowEncoder(downscale_factor=8, channels=[320, 640, 1280, 1280],
                nums_rb=2, ksize=1, sk=True, use_conv=False, compression_factor=1,
                temporal_attention_nhead=8, positional_embeddings="sinusoidal",
                num_positional_embeddings=16, checkpointing=False)
            flow_adaptor = FlowAdaptor(unet, flow_encoder).eval().requires_grad_(False)
            pipe = FlowCtrlPipeline(vae=base_pipe.vae, text_encoder=base_pipe.text_encoder,
                tokenizer=base_pipe.tokenizer, unet=flow_adaptor.unet, motion_adapter=motion_adapter,
                flow_encoder=flow_adaptor.flow_encoder, image_encoder=base_pipe.image_encoder,
                feature_extractor=base_pipe.feature_extractor, scheduler=scheduler)
            checkpoint = torch.load(onlyflow_checkpoint, map_location="cpu", weights_only=True)
            missing_encoder, unexpected_encoder = flow_adaptor.flow_encoder.load_state_dict(checkpoint["flow_encoder_state_dict"], strict=False)
            _, unexpected_unet = flow_adaptor.unet.load_state_dict(checkpoint["attention_processor_state_dict"], strict=False)
            if missing_encoder or unexpected_encoder or unexpected_unet:
                raise RuntimeError("O checkpoint OnlyFlow não corresponde às arquiteturas oficiais do adaptador/UNet.")
            del checkpoint, base_pipe
            gc.collect()
            torch.cuda.empty_cache()
            pipe.enable_model_cpu_offload()
            pipe.enable_vae_slicing()
            pipe.enable_vae_tiling()
            pipe.enable_free_noise(context_length=16, context_stride=12)
            pipe.enable_free_noise_split_inference(temporal_split_size=16, spatial_split_size=256)
            pipe.unet.enable_forward_chunking(16)
            raft = raft_large(weights=Raft_Large_Weights.DEFAULT, progress=False).to("cuda").eval().requires_grad_(False)
            raw_video = torchvision.io.read_video(video_path, output_format="TCHW", pts_unit="sec")[0]
            video_length = 40
            if raw_video.shape[0] < video_length:
                raise RuntimeError("O vídeo-fonte OnlyFlow precisa conter pelo menos 40 frames.")
            raw_video = raw_video[:video_length]
            video = T.CenterCrop(min(raw_video.shape[2], raw_video.shape[3]))(raw_video)
            video = T.Resize((512, 512))(video).unsqueeze(0).contiguous()
            video = T.ConvertImageDtype(torch.float32)(video).to("cuda")
            optical_flow = get_optical_flow(raft, pixel_values=(video * 2) - 1,
                video_length=video_length, encode_chunk_size=16).to("cpu")
            del raft, video
            gc.collect()
            torch.cuda.empty_cache()
            image = load_image(image_path) if image_path else Image.fromarray(raw_video[0].permute(1, 2, 0).cpu().numpy()).convert("RGB")
            result = pipe(prompt=prompt, negative_prompt="bad quality, worst quality",
                optical_flow=optical_flow, width=512, height=512, num_frames=video_length,
                guidance_scale=7.5, num_inference_steps=4 if payload.get("testMode") else 30,
                val_scale_factor_temporal=0.75, generator=torch.Generator("cpu").manual_seed(int(payload.get("seed") or 42)),
                ip_adapter_image=image, output_type="pil",
                motion_cross_attention_kwargs={"attn_scale": 1.0, "attn_scale_flow": 1.0})
            export_to_video(result.frames[0], str(output), fps=8)
        elif model_id == "skya1":
            if not image_path or not video_path:
                raise RuntimeError("SkyReels-A1 exige uma imagem de retrato e um vídeo de condução.")
            pretrained = source / "pretrained_models"
            pretrained.mkdir(parents=True, exist_ok=True)
            model_link = pretrained / "SkyReels-A1-5B"
            if not model_link.exists():
                model_link.symlink_to(weights, target_is_directory=True)
            for name in ("FLAME", "mediapipe", "smirk"):
                target = pretrained / name
                origin = weights / "extra_models" / name
                if origin.is_dir() and not target.exists():
                    target.symlink_to(origin, target_is_directory=True)
            required = [pretrained / "SkyReels-A1-5B" / "transformer",
                        pretrained / "smirk" / "SMIRK_em1.pt",
                        pretrained / "FLAME", pretrained / "mediapipe"]
            if str(payload.get("modelVariant") or "") == "audio":
                if not audio_path:
                    raise RuntimeError("SkyReels-A1 Audio exige imagem de retrato e arquivo de áudio.")
                diffpose = weights / "diffposetalk"
                if not diffpose.is_dir():
                    raise RuntimeError("SkyReels-A1 Audio requer os assets DiffPoseTalk. Baixe o modelo oficial da pasta https://drive.google.com/drive/folders/1pOwtK95u8O1qG_CiRdD8YcvuKSlFEk-b e coloque style/, iter_0110000.pt e stats_train.npz em modelos/skya1/diffposetalk/.")
                if not (pretrained / "diffposetalk").exists():
                    (pretrained / "diffposetalk").symlink_to(diffpose, target_is_directory=True)
                required.extend([pretrained / "diffposetalk" / "style",
                                 pretrained / "diffposetalk" / "iter_0110000.pt",
                                 pretrained / "diffposetalk" / "stats_train.npz"])
            elif not video_path:
                raise RuntimeError("SkyReels-A1 Video exige imagem de retrato e vídeo de condução.")
            missing = [str(item) for item in required if not item.exists()]
            if missing:
                raise RuntimeError("SkyReels-A1 pesos auxiliares incompletos: " + ", ".join(missing))
            run_dir = output.parent / (output.stem + "-official-output")
            run_dir.mkdir(parents=True, exist_ok=True)
            if str(payload.get("modelVariant") or "") == "audio":
                command = [sys.executable, str(source / "inference_audio.py"),
                           "--image_path", image_path, "--driving_audio_path", audio_path,
                           "--output_path", str(run_dir)]
            else:
                command = [sys.executable, str(source / "inference.py"),
                           "--image_path", image_path, "--driving_video_path", video_path,
                           "--output_path", str(run_dir)]
            _run(command, source)
            generated = [Path(p) for p in glob.glob(str(run_dir / "*.mp4"))]
            preferred = [p for p in generated if p.name.endswith("_audio.mp4") and "_merge" not in p.name]
            if not preferred:
                preferred = [p for p in generated if p.name.endswith("_output.mp4")]
            if not preferred:
                raise RuntimeError("SkyReels-A1 terminou sem produzir vídeo MP4.")
            shutil.copy2(max(preferred, key=lambda p: p.stat().st_mtime), output)
        elif model_id == "skya":
            import torch
            import numpy as np
            from PIL import Image
            from diffusers import AutoencoderKLWan, UniPCMultistepScheduler
            from diffusers.utils import export_to_video, load_image
            from diffusers.video_processor import VideoProcessor
            from diffusers.image_processor import VaeImageProcessor
            from transformers import CLIPVisionModel
            from models.transformer_a2 import A2Model
            from models.pipeline_a2 import A2Pipeline
            from models.utils import _crop_and_resize_pad, _crop_and_resize
            if not torch.cuda.is_available():
                raise RuntimeError("SkyReels-A2 oficial requer GPU CUDA.")
            refs = _images(payload)
            try:
                width, height = (832, 480) if str(payload.get("resolution", "")).lower() in ("240p", "480p") else (960, 544)
                dtype = torch.bfloat16
                image_encoder = CLIPVisionModel.from_pretrained(str(weights), subfolder="image_encoder", torch_dtype=torch.float32)
                vae = AutoencoderKLWan.from_pretrained(str(weights), subfolder="vae", torch_dtype=torch.float32)
                transformer = A2Model.from_pretrained(str(weights / "transformer"), torch_dtype=dtype, use_safetensors=True)
                transformer.to("cuda", dtype=dtype)
                pipe = A2Pipeline.from_pretrained(str(weights), transformer=transformer, vae=vae,
                                                  image_encoder=image_encoder, torch_dtype=dtype)
                pipe.scheduler = UniPCMultistepScheduler(prediction_type="flow_prediction", use_flow_sigmas=True,
                                                          num_train_timesteps=1000, flow_shift=8)
                pipe.to("cuda")
                processor = VideoProcessor(vae_scale_factor=8)
                image_clip, image_vae = [], []
                for index, ref in enumerate(refs):
                    image = load_image(ref).convert("RGB")
                    image_clip.append(_crop_and_resize_pad(image, height=512, width=512))
                    vae_image = _crop_and_resize_pad(image, height=height, width=width) if index < 2 else _crop_and_resize(image, height=height, width=width)
                    tensor = processor.preprocess(vae_image, height=height, width=width).to(memory_format=torch.contiguous_format)
                    image_vae.append(tensor.unsqueeze(2).to("cuda", dtype=torch.float32))
                frames_count = 81
                result = pipe(image_clip=image_clip, image_vae=image_vae, prompt=prompt,
                              negative_prompt="low quality, blurry, distorted anatomy, malformed hands",
                              height=height, width=width, num_frames=frames_count, guidance_scale=5.0,
                              generator=torch.Generator("cuda").manual_seed(int(payload.get("seed") or 42)),
                              output_type="pt", num_inference_steps=4 if payload.get("testMode") else 50,
                              vae_combine="before", tea_cache_l1_thresh=0.3,
                              tea_cache_model_id="Wan2.1-I2V-14B-480P").frames
                video_tensor = result[0]
                video_tensor = torch.stack([video_tensor[i] for i in range(video_tensor.shape[0])])[12:]
                frames = VaeImageProcessor.numpy_to_pil(VaeImageProcessor.pt_to_numpy(video_tensor))
                export_to_video(frames, str(output), fps=15)
            finally:
                for ref in refs:
                    try: os.unlink(ref)
                    except OSError: pass
        elif model_id == "opensora":
            if os.name == "nt":
                raise RuntimeError("Open-Sora oficial requer Linux e torchrun. Use WSL2/Linux.")
            ckpts = source / "ckpts"
            ckpts.mkdir(parents=True, exist_ok=True)
            for item in weights.iterdir():
                target = ckpts / item.name
                if not target.exists():
                    target.symlink_to(item, target_is_directory=item.is_dir())
            required = [ckpts / "Open_Sora_v2.safetensors", ckpts / "hunyuan_vae.safetensors",
                        ckpts / "flux1-dev.safetensors", ckpts / "flux1-dev-ae.safetensors",
                        ckpts / "google" / "t5-v1_1-xxl", ckpts / "openai" / "clip-vit-large-patch14"]
            missing = [str(item) for item in required if not item.exists()]
            if missing:
                raise RuntimeError("Open-Sora 2.0 checkpoint incompleto: " + ", ".join(missing))
            run_dir = output.parent / (output.stem + "-official-output")
            run_dir.mkdir(parents=True, exist_ok=True)
            config = "configs/diffusion/inference/t2i2v_256px.py"
            num_frames = max(5, min(129, ((max(1, duration * 24) - 1) // 4) * 4 + 1))
            command = [shutil.which("torchrun") or str(Path(sys.executable).with_name("torchrun")),
                       "--nproc_per_node", "1", "--standalone",
                       str(source / "scripts" / "diffusion" / "inference.py"),
                       str(source / config), "--save-dir", str(run_dir),
                       "--prompt", prompt, "--num_frames", str(num_frames),
                       "--aspect_ratio", "16:9", "--offload", "True"]
            _run(command, source)
            generated = [Path(p) for p in glob.glob(str(run_dir / "**" / "*.mp4"), recursive=True)]
            if not generated:
                raise RuntimeError("Open-Sora concluiu sem gerar MP4. Verifique se o checkpoint é compatível com a configuração t2i2v_256px.")
            shutil.copy2(max(generated, key=lambda p: p.stat().st_mtime), output)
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
        if cleanup_video:
            try:
                os.unlink(cleanup_video)
            except OSError:
                pass
        if cleanup_audio:
            try:
                os.unlink(cleanup_audio)
            except OSError:
                pass
        for reference in cleanup_refs:
            try:
                os.unlink(reference)
            except OSError:
                pass

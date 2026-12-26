# Central Diffusers runtime

The React/Node application uses one Python/PyTorch/Diffusers environment manager and one inference worker. `server/python-runtime-manager.mjs` detects and validates existing Python 3.10–3.12 environments, reuses a compatible interpreter, or provisions a managed environment when required. It maintains shared pip and Hugging Face caches and never creates a second Diffusers-specific venv. `MULTIAI_PYTHON_PREFERENCE=isolated` prefers a compatible managed venv; an already compatible managed venv is reused.

The single `PythonRuntimeManager` owns interpreter discovery/bootstrap, PyTorch wheel selection, Diffusers dependencies, profile provisioning, process execution, caches, diagnostics and profile inventory. Diffusers uses the shared `diffusers` environment; official native adapters use compatibility profiles (`native-<modelId>`) managed by the same service. Profiles may have isolated Python/PyTorch versions when upstream constraints conflict, but there is no second installer or independent runtime manager. Existing `data/local-ai/venvs/native-*` environments are detected and reused when their Python version matches; new profiles are stored under `data/python-runtime/profiles/`.

The only Diffusers inference worker is `server/python/diffusers_worker.py`. It delegates registered CogVideoX and Stable Video Diffusion (SVD) model loading, device placement, LoRA application, quantization, offload and cleanup to `server/diffusers_runtime_manager.py`. Official native adapters continue to use `server/local_runtime_worker.py` as their model-adapter bridge, but all Python processes and profile environments are resolved and launched by `PythonRuntimeManager`; this worker does not install or own environments.

## Device and memory policy

- Device placement supports `auto`, `cpu`, `cuda` and Apple `mps`. Auto selects CUDA, then MPS, then CPU.
- FP16 is used on CUDA/MPS when selected; CPU falls back to FP32. BF16 is capability-gated.
- CPU offload and bitsandbytes INT4/INT8 quantization require CUDA. bitsandbytes is optional; Linux provisioning can install it with `MULTIAI_INSTALL_BITSANDBYTES=true`. FP8 is intentionally disabled until a model-specific backend exposes a validated implementation.
- MPS jobs use a CPU random generator for compatibility with PyTorch MPS.
- Memory diagnostics include RAM, CUDA/MPS availability, model weight estimates and a heuristic peak VRAM estimate. Estimates are advisory, not a guarantee.
- Unsupported model/device/offload/quantization combinations fail with explicit errors.

## Native operators

The graph library exposes local checkpoint loading (Diffusers directories and supported single-file weights), chained LoRAs, VAE, ControlNet, text/image conditioning, scheduler selection and video generation. ControlNet requires both a ControlNet model and a connected conditioning image; the selected pipeline must accept `control_image`. VAE and ControlNet can be loaded from local Diffusers directories or supported single-file weights.

LoRA project settings are validated and stored by project/model in the backend. The local video orchestrator reads those settings when creating a native graph and adds a chain of `model.lora.apply` nodes. Offload, quantization, precision and device settings are passed to the same central worker. The editor can also construct these nodes manually.

## API

- `GET /api/local-ai/status`: shared Python/PyTorch/Diffusers status, registered native Python profiles, and per-model native adapter diagnostics.
- `GET /api/local-ai/diffusers/manager?modelId=...`: central runtime capabilities, memory and model estimate.
- `GET /api/local-ai/diffusers/config?projectId=...&modelId=...`: read project/model settings.
- `PUT /api/local-ai/diffusers/config`: save offload, quantization, dtype, device and LoRA list.
- `POST /api/video-orchestrator/jobs`: all Diffusers generation is scheduled through the shared video queue and history.

## Architecture-aware components and conditioning

- AnimateDiff ControlNet is a true `ControlNetModel` + `MotionAdapter` integration. The base model, ControlNet and MotionAdapter are loaded together and their runtime classes are checked before the pipeline is exposed.
- CogVideoX uses the dedicated `CogVideoXFunControlPipeline` and its `control_video` input. This is not interchangeable with a `ControlNetModel`.
- Wan VACE uses `WanVACEPipeline` with aligned `video` and `mask` sequences plus `conditioning_scale`. A still mask may be broadcast to the clip; a video mask must contain exactly one frame or the same number of frames as the control clip. The default black mask preserves the control clip; white regions are synthesized.
- HunyuanVideo, LTX and Stable Video Diffusion do not advertise generic ControlNet or VACE masking until an upstream pipeline provides a matching component and call contract. Unsupported combinations fail explicitly.
- VAE replacement is checked against the architecture's declared VAE class and, when available, latent-channel compatibility with the transformer's output channels.
- LoRA stacks are validated in full before loading, use independent adapter names and weights, and roll back partially loaded adapters if a later load or composition fails. Runtime compatibility is reported only after successful application.
- Weighted conditioning combines positive and negative embeddings with the same normalized segment weights. It is enabled only when the pipeline exposes `encode_prompt`, `prompt_embeds`, and (for classifier-free guidance) `negative_prompt_embeds`.
- Scheduler aliases are normalized before lookup; the selected scheduler class must be registered for the model architecture and successfully instantiate from the pipeline's scheduler config.

## Real inference validation

The normal CI matrix validates Node/TypeScript/Python syntax and mocked adapter behavior on Linux, Windows and macOS. It does not download large model weights. The manual `Real Diffusers Inference` workflow runs actual MP4 inference on configured self-hosted CUDA (Linux/Windows) and MPS (macOS) runners. Runners must have a local model under `MULTIAI_MODELS_ROOT`, a supported Python interpreter, FFmpeg/ffprobe and any required PyTorch wheel index configured.


## Unified native runtime profiles

- `provisionProfile()` creates or reuses a named environment with an explicit Python version, PyTorch wheel set, and shared packages.
- `runProfile()` is the supported launcher for native model Python commands, including preflight, generation, video verification, pip and upstream adapter setup.
- `syncUvProfile()` reuses the central uv bootstrap and synchronizes upstream locked environments into the selected profile instead of creating a separate uv tool venv per model.
- `listProfiles()` exposes Python, PyTorch, Diffusers, device and package metadata for diagnostics. Profile locks record requirements and installed package versions.
- Model-specific isolation is retained only where upstream Python/PyTorch/CUDA requirements conflict; it is managed, cached and diagnosed by the same runtime service.

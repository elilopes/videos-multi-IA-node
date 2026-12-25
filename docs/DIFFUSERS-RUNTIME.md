# Central Diffusers runtime

The React/Node application uses one Python/PyTorch/Diffusers environment manager and one inference worker. `server/python-runtime-manager.mjs` detects and validates existing Python 3.10–3.12 environments, reuses a compatible interpreter, or provisions a managed environment when required. It maintains shared pip and Hugging Face caches and never creates a second Diffusers-specific venv. `MULTIAI_PYTHON_PREFERENCE=isolated` prefers a compatible managed venv; an already compatible managed venv is reused.

The only Diffusers inference worker is `server/python/diffusers_worker.py`. It delegates registered CogVideoX and Stable Video Diffusion (SVD) model loading, device placement, LoRA application, quantization, offload and cleanup to `server/diffusers_runtime_manager.py`. The legacy `local_runtime_worker.py` no longer contains Diffusers preflight, diagnostics or generation commands; it remains for non-Diffusers native model adapters.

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

- `GET /api/local-ai/status`: shared Python/PyTorch/Diffusers environment status plus non-Diffusers native adapters.
- `GET /api/local-ai/diffusers/manager?modelId=...`: central runtime capabilities, memory and model estimate.
- `GET /api/local-ai/diffusers/config?projectId=...&modelId=...`: read project/model settings.
- `PUT /api/local-ai/diffusers/config`: save offload, quantization, dtype, device and LoRA list.
- `POST /api/video-orchestrator/jobs`: all Diffusers generation is scheduled through the shared video queue and history.

## Real inference validation

The normal CI matrix validates Node/TypeScript/Python syntax and mocked adapter behavior on Linux, Windows and macOS. It does not download large model weights. The manual `Real Diffusers Inference` workflow runs actual MP4 inference on configured self-hosted CUDA (Linux/Windows) and MPS (macOS) runners. Runners must have a local model under `MULTIAI_MODELS_ROOT`, a supported Python interpreter, FFmpeg/ffprobe and any required PyTorch wheel index configured.

# Native workflow engine

The MultiAI workflow format is `multiai.workflow@1`. Execution is performed by the MultiAI Node.js engine and registered native adapters. The application does not download, install, start, call, or proxy the ComfyUI runtime.

## Graph contract

- A workflow contains `nodes`, directed `edges`, named `outputs`, a project ID, and a stable workflow ID.
- Node adapters expose an async `execute({ node, inputs, context, signal })` contract.
- Validation checks identifiers, duplicate edges, graph cycles, registered executors, required typed inputs, and declared source/destination ports.
- Execution jobs are queued and serialized on the local runtime to avoid simultaneous GPU model loads. Jobs and results are persisted and recoverable.
- Cancellation is cooperative through `AbortSignal`.
- Importing ComfyUI JSON is a data conversion only. Unsupported nodes remain visible as non-executable records. A mapped legacy type is not considered implemented until a native adapter is validated.

## Native node library

The current library includes:

- Core data nodes: constant, object, merge, concatenate, select, output.
- Model descriptors: Diffusers checkpoint, LoRA, VAE, ControlNet.
- Conditioning: text prompt and reference image.
- Sampling/video: Diffusers sampler and video generation.

Model descriptors validate that model paths remain inside the configured MultiAI model library. A Diffusers pipeline is loaded once for the sampling/video operation; LoRA, VAE, ControlNet, scheduler, seed, steps, guidance, frame count and optional reference image are applied within that operation. Generated MP4 output is copied into the project's object storage and synchronized into its media asset collection.

The worker intentionally fails rather than pretending to execute an unsupported pipeline. The selected Diffusers checkpoint must be a local pipeline directory with `model_index.json`, and the selected pipeline must return video frames that Diffusers can export.

## Python, PyTorch and Diffusers

`createPythonRuntimeManager()` probes configured Python executables and existing system environments before creating anything. It reuses an existing compatible Python/PyTorch/Diffusers environment by default. If no compatible environment exists but a base Python interpreter is present, the first local inference provisions an isolated venv under `data/python-runtime/venv` and installs PyTorch, Diffusers, Transformers, Accelerate, Safetensors, Pillow and imageio-ffmpeg. This phase does not bootstrap the Python interpreter itself: if Python is absent, the runtime reports `PYTHON_NOT_FOUND` instead of silently downloading an interpreter. Set `MULTIAI_AUTO_PROVISION_PYTHON=false` to disable this behavior, or `MULTIAI_PYTHON` to select a specific interpreter. `MULTIAI_PYTHON_PREFERENCE=isolated` prefers the managed environment; `auto` reuses a compatible existing interpreter first.

The runtime detects CUDA and Apple MPS when exposed by PyTorch. Android/iOS and unsupported CPU architectures do not receive a desktop Python/PyTorch install; local execution is reported unavailable and online providers remain available. Mobile browser capability detection is not a claim that a browser can run a local Diffusers model.

## API and editor

- `GET /api/workflows/native/nodes`: native node catalog and adapter capabilities.
- `GET /api/workflows/native/capabilities`: engine capabilities.
- `GET /api/local/python-runtime`: detected environments and accelerator details.
- `POST /api/local/python-runtime/provision`: explicitly prepare the isolated environment.
- `GET|POST /api/workflows/native`: project workflow library.
- `POST /api/workflows/native/:id/execute`: queue execution.
- `GET /api/workflows/native/jobs`: persisted execution history.
- `GET|PUT /api/workflows/native/storage`: optional backend folder for workflow JSON copies.

The existing workflow navigation now opens the native graph editor. It supports node insertion, source/destination port wiring, JSON input editing, import, export, IndexedDB persistence, optional folder copies, and job status. Project script, storyboard, production, editor and timeline panels submit to the same native workflow queue. Local Diffusers requests from the video orchestrator are translated into a native graph (model → prompt/image conditioning → video generation), then pass through the same queue, output publisher, object storage and project asset synchronization as editor-authored workflows. Online Kling, Veo, Runway, Replicate and fal.ai submissions remain on the same video-orchestrator queue and history; model-specific native pipelines use the independent local runtime adapter.

## Validation boundaries

The CI pipeline tests the graph engine, node catalog, model-path restrictions, async job lifecycle, storage migration, and Python worker syntax. Linux, Windows and macOS build jobs run in CI. Mobile platforms are capability-gated: when a compatible Python/PyTorch runtime is unavailable, local Diffusers execution is disabled and online providers remain available. Actual model inference still requires compatible hardware, model weights, disk space and a supported Diffusers video pipeline; CI does not download multi-gigabyte checkpoints or claim end-to-end GPU inference.

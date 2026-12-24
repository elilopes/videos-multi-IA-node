# Native workflow service

The native workflow service persists MultiAI-format workflows and execution records, and runs only registered built-in node adapters. It does not call, launch, install, download, or inspect ComfyUI.

Initial built-in node types are deliberately limited to data-flow primitives: `core.constant`, `core.object`, `core.merge`, `core.concat`, `core.select`, and `core.output`. They validate the graph executor and persistence contract; they are not image/video generation operators.

Model-loading, diffusion, conditioning, sampling, VAE, ControlNet, image/video I/O and provider nodes must be added only when their independent implementation and tests are ready. Do not mark an imported legacy node executable merely because its source type is recognized by the converter.

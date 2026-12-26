# Native workflow service

The native workflow service persists MultiAI-format graph definitions, validates them against the registered node library and executes a graph inline when invoked by the video orchestrator. It intentionally does not own a job queue, execution history, retry system or independent scheduler.

All user-facing generation jobs—online provider submissions, native local pipelines, Diffusers and editor-authored workflows—are scheduled and recorded by `video-orchestrator.mjs`. The native workflow service receives the orchestrator's job ID and AbortSignal, executes dependency order and publishes results through the shared asset callback. The orchestrator is responsible for queue position, concurrency, history, cancellation and retry.

The state file remains backward-readable for the previous workflow-definition format; old native-service job records are not re-created as a second history. New state snapshots contain workflow definitions only. The former external workflow-folder preference is read once as a migration source when the new MultiAI storage configuration is absent; the original file is preserved.

The registered library currently contains core data-flow nodes plus checkpoint, LoRA, VAE, ControlNet, text/image conditioning, sampler and video-generation adapters. A graph can be saved with unsupported imported nodes for inspection, but validation/execution refuses to run a node without an implemented native adapter. The external workflow JSON importer is import-only and never launches an external workflow runtime.

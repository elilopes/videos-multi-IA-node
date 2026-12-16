# Creative Editing, VACE, Shorts and Motion Graphics

## Shared edit decision model
The existing `productionSequences` and `timelineVersions` tables remain the source of truth. Agent plans are proposals against a sequence snapshot; they are validated against actual clip IDs, previewed, and applied only after explicit approval. Applying a plan writes a timeline checkpoint and a project event. Revert uses the existing timeline version restore flow.

The edit-director endpoint accepts only bounded timeline operations: clip duration, transition, color, audio gain, and title elements. It does not accept arbitrary code, shell commands, paths, FFmpeg arguments, or provider URLs.

## Research findings and integration boundaries

- **VACE** supports reference-to-video, video-to-video and masked video-to-video tasks. Its official inference path is a Python pipeline with preprocessing and model-specific Wan/LTX checkpoints; the repo is not a generic Diffusers pipeline. Keep it as a dedicated adapter/runtime. Mask sequence and object-removal/insertion features already present in the studio should be reused as inputs; do not implement another mask editor or tracking engine. Checkpoint licenses differ by model variant (Wan-derived Apache-2.0 versus LTX RAIL-M); validate the selected checkpoint license before distribution.
- **WanGP** is a large standalone application with its own model/runtime manager, memory scheduling, UI, and agent. Do not embed its UI or duplicate its runtime in the studio. Use it as a reference for hardware-aware execution and low-VRAM strategies. Its repository license and model/checkpoint terms must be reviewed before any code/model redistribution; integration should be via a separately installed runtime/adapter, not vendored source.
- **FireRed-OpenStoryline** documents conversational editing, media search, script generation, style skills and reusable editing workflows. Its README declares Apache-2.0 and Python >=3.11. Reuse the design pattern, not its independent project/media/timeline model: agent proposals map to the studio's existing sequence and timeline version tables.
- **Diffusion Studio Editor** represents compositions as code and supports agent-driven editing. Treat it as a design reference for programmatic compositions and bidirectional editing, not a React component drop-in. The studio keeps its existing React editor and FFmpeg export pipeline.
- **OpenShorts** provides clip ranking, speaker-aware vertical reframing, word-level captions, review UI and API/MCP patterns. Its self-hosted repo declares MIT. Reuse algorithms/interfaces conceptually; do not add a second transcription/render pipeline where existing transcription/media/FFmpeg services can be reused.
- **ShortsFlow** declares MIT and supports local transcription, moment search, speaker-aware framing and MCP/API workflows. Use as an optional external adapter after runtime/command availability checks, not a mandatory dependency or silently downloaded binary.

## Current implementation boundary
The edit-director backend produces validated proposals. The project editor must render preview operations and commit them to the existing sequence only after approval. VACE inference, full local Shorts transcription/diarization, and complete motion-graphics rendering require separately installed model/runtime dependencies and must be reported as unavailable until detected and tested. No model weights or third-party executables are downloaded automatically.

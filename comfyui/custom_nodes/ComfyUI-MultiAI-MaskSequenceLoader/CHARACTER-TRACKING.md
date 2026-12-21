# ComfyUI MultiAI Character Replacement Tracking

This custom node provides the first executable stage of the character-replacement pipeline: person segmentation and persistent track IDs across decoded video frames.

## Install

Copy this folder into `ComfyUI/custom_nodes/ComfyUI-MultiAI-MaskSequenceLoader`, install its requirements with the Python interpreter used by ComfyUI, and restart ComfyUI:

```powershell
python -m pip install -r requirements.txt
```

The first run downloads the selected Ultralytics segmentation checkpoint automatically. Checkpoint files are stored under ComfyUI's `models/ultralytics` directory. Use a GPU-enabled PyTorch installation for practical processing speeds; CPU execution may be very slow.

## Node

Add **MultiAI/Video/Tracking → MultiAI Person Detection + Tracking Masks**.

- `video`: filename of the uploaded source video inside ComfyUI's input directory.
- `model`: supported person-segmentation checkpoint (YOLO11n/s/m-seg or YOLOv8n/s-seg).
- `confidence` / `iou`: detector thresholds.
- `target_track_id = -1`: union of all detected people; a non-negative ID isolates one ByteTrack identity.
- `max_frames`: hard frame-count limit; the node fails instead of silently returning a partial clip.
- `mask_max_side`: maximum output mask dimension. The workflow must resize masks to the source video dimensions before temporal inpainting.

Outputs:
- `person_masks`: float MASK batch shaped [frames, mask_height, mask_width], white for the selected person(s), black for background.
- `track_manifest_json`: source metadata and per-frame track IDs, confidence scores and bounding boxes.

## Character replacement workflow contract

Connect the mask batch to a temporal segmentation/inpainting or video-diffusion workflow. Use the manifest to map a selected track ID to the corresponding reference identity. A separate identity-conditioned generation node/model is still required to synthesize the replacement appearance; this node does not perform face swapping or identity transfer.

For multiple people, execute one mask branch per selected track ID (or construct per-track branches from the manifest) and map each branch to a distinct reference image. Do not use the all-people union mask for independent multi-identity replacement.

## Safety and limits

- Input paths are constrained to ComfyUI's input directory.
- Only the listed segmentation checkpoints are accepted.
- Maximum 3,600 decoded frames and 120 million output mask pixels per execution.
- The output mask is downscaled to `mask_max_side`; resize it to the exact source-video dimensions in the workflow before compositing.
- ByteTrack IDs are clip-local tracking identities, not biometric identity verification. Occlusions, cuts, similar clothing and long gaps can cause ID switches. Inspect the manifest and masks before rendering.
- This node detects/tracks people only. It does not guarantee identity correspondence with the reference photo, face fidelity, occlusion-aware synthesis, or flicker-free output.

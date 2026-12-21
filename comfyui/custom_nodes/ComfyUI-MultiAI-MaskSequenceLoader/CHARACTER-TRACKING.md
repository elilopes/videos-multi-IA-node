# ComfyUI MultiAI Character Replacement Tracking

This custom node provides the first executable stage of character replacement: person segmentation and temporal track IDs across video frames.

## Install

When using the MultiAI Film Studio installer, run **Sistema → ComfyUI → Instalar/atualizar nós MultiAI** once. The Studio copies this managed node package into `ComfyUI/custom_nodes`. Restart ComfyUI after installation.

The node uses the `torch` and `torchvision` packages already installed by ComfyUI. No additional pip package is required. The first execution downloads the pretrained TorchVision Mask R-CNN ResNet-50 FPN COCO weights into ComfyUI's Torch Hub model cache. The node uses the accelerator selected by ComfyUI; CPU fallback is supported but can be considerably slower.

## Node

Add **MultiAI/Video/Tracking → MultiAI Person Detection + Tracking Masks** and connect the `IMAGE` batch output of your video loader (for example, VHS Load Video) to `frames`.

- `confidence`: minimum person-detection confidence.
- `track_iou`: minimum intersection-over-union used to associate a detection with an existing track.
- `target_track_id = -1`: union of all detected people; a positive ID isolates one tracked person.
- `max_frames`: hard frame-count limit; the node fails instead of silently returning a partial clip.
- `mask_max_side`: maximum output mask dimension. The workflow must resize masks to the source video dimensions before temporal inpainting.
- `max_gap`: number of missed frames during which an existing track can be reacquired.

Outputs:
- `person_masks`: float MASK batch shaped [frames, mask_height, mask_width], white for the selected person(s), black for background.
- `track_manifest_json`: source dimensions and per-frame track IDs, confidence scores and bounding boxes.

## Workflow contract

1. Use one video loader and connect its IMAGE batch to both the tracking node and the video-generation branch.
2. Connect `person_masks` to a temporal segmentation/inpainting or video-diffusion workflow. Resize the mask batch to the video frame dimensions before compositing.
3. Use the manifest and selected track ID to map one tracked subject to one reference identity.
4. For multiple people, create one tracking branch per selected track ID and map each branch to a distinct reference image. Do not use the all-people union mask for independent multi-identity replacement.
5. The downstream workflow must perform identity-conditioned synthesis, temporal propagation, occlusion handling and final video encoding.

## Limits and known behavior

- Uses TorchVision Mask R-CNN ResNet-50 FPN pretrained on COCO; the COCO person class is selected.
- Maximum 3,600 frames and 120 million output mask pixels per execution.
- The output mask is downscaled to `mask_max_side`; resize it to the exact source-video dimensions in the workflow before compositing.
- Track IDs are clip-local tracking identities, not biometric identity verification. The tracker combines velocity-predicted boxes, IoU, normalized center distance and an RGB histogram from each detected person crop. This is more resilient to short missed detections and moderate movement than IoU-only matching, but occlusions, scene cuts, similar clothing, camera cuts and large movements can still cause ID switches. Inspect the manifest and masks before rendering.
- This node detects and tracks people only. It does not perform face swapping, identity transfer, occlusion-aware synthesis, or flicker-free rendering.

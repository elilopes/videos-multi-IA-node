# ComfyUI MultiAI Mask Sequence Loader

A small custom node that loads the ordered mask PNG files uploaded by MultiAI Film Studio and exposes them as one ComfyUI `MASK` batch.

## Install

1. Copy this folder into `ComfyUI/custom_nodes/ComfyUI-MultiAI-MaskSequenceLoader`.
2. Restart ComfyUI.
3. In the workflow editor, add **MultiAI/Video → MultiAI Mask Sequence Loader**.
4. Connect its `masks` output to the mask-sequence/batch input of the temporal video-inpainting node you use.

No third-party Python package is added. The node uses ComfyUI's existing Python, NumPy, Pillow and PyTorch environment.

## Input contract

- `filenames_json`: JSON array of strings, in chronological frame order. Example: `["tracked-mask-000001.png","tracked-mask-000002.png"]`.
- `invert`: optional inversion. Leave disabled for the studio convention: white = remove (mask value 1), black = preserve (mask value 0).
- `expected_frames`: expected number of masks from the source video; the studio fills this automatically.
- `expected_width` / `expected_height`: expected source video dimensions; the studio fills these automatically.
- All images must have identical dimensions and, when expected dimensions are supplied, match the source video exactly.
- The number of files must match `expected_frames` when it is non-zero.
- The JSON list order is the temporal frame order. The node does not sort filenames; the studio validates contiguous zero-based indices before sending the list.
- Files are resolved only beneath ComfyUI's input directory; path traversal is rejected.
- Maximum 1,000 masks and 120,000,000 total pixels per batch to limit accidental memory exhaustion.

The node returns a single `MASK` tensor with shape `[frames, height, width]`. It does not perform tracking or inpainting itself; those remain the responsibility of the connected temporal model/workflow.

## MultiAI Film Studio mapping

In the Production Editor's inpainting workflow mapping:
- **Sequence node ID**: the API workflow node ID whose `class_type` is `MultiAIMaskSequenceLoader`.
- **Sequence input**: `filenames_json`.

The studio sends the JSON array as a string to this input. The workflow must connect the node's `masks` output to the inpainting node's mask batch input. Keep the separate seed-mask input connected to the tracker when the workflow requires it.

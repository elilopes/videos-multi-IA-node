import json
import os

import numpy as np
import torch
from PIL import Image

import folder_paths


class MultiAIMaskSequenceLoader:
    """Load an ordered JSON list of binary/greyscale masks as a ComfyUI MASK batch."""

    MAX_FRAMES = 1000
    MAX_TOTAL_PIXELS = 120_000_000

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "filenames_json": (
                    "STRING",
                    {
                        "default": "[]",
                        "multiline": True,
                        "tooltip": "JSON array of uploaded mask filenames, in video frame order.",
                    },
                ),
                "invert": ("BOOLEAN", {"default": False}),
                "expected_frames": ("INT", {"default": 0, "min": 0, "max": 1000, "tooltip": "Expected frame count from the source video; 0 disables this check."}),
                "expected_width": ("INT", {"default": 0, "min": 0, "max": 16384, "tooltip": "Expected source video width; 0 disables this check."}),
                "expected_height": ("INT", {"default": 0, "min": 0, "max": 16384, "tooltip": "Expected source video height; 0 disables this check."}),
            }
        }

    RETURN_TYPES = ("MASK",)
    RETURN_NAMES = ("masks",)
    FUNCTION = "load_masks"
    CATEGORY = "MultiAI/Video"

    @classmethod
    def IS_CHANGED(cls, filenames_json, invert=False, expected_frames=0, expected_width=0, expected_height=0):
        return (filenames_json, bool(invert), int(expected_frames), int(expected_width), int(expected_height))

    def load_masks(self, filenames_json, invert=False, expected_frames=0, expected_width=0, expected_height=0):
        try:
            filenames = json.loads(filenames_json)
        except (TypeError, json.JSONDecodeError) as exc:
            raise ValueError("filenames_json must be a JSON array of file names.") from exc

        if not isinstance(filenames, list) or not filenames:
            raise ValueError("At least one mask filename is required.")
        if len(filenames) > self.MAX_FRAMES:
            raise ValueError(f"Mask sequence exceeds {self.MAX_FRAMES} frames.")
        if expected_frames and len(filenames) != int(expected_frames):
            raise ValueError(
                f"Mask sequence has {len(filenames)} frames; expected {int(expected_frames)}."
            )
        if expected_width < 0 or expected_height < 0:
            raise ValueError("Expected dimensions cannot be negative.")
        if bool(expected_width) != bool(expected_height):
            raise ValueError("Expected width and height must both be set, or both be zero.")

        input_root = os.path.realpath(folder_paths.get_input_directory())
        masks = []
        expected_size = None
        total_pixels = 0

        for index, raw_name in enumerate(filenames):
            if not isinstance(raw_name, str) or not raw_name.strip():
                raise ValueError(f"Invalid filename at sequence index {index}.")

            relative_name = raw_name.replace("\\", "/").lstrip("/")
            full_path = os.path.realpath(os.path.join(input_root, relative_name))
            try:
                inside_input = os.path.commonpath((input_root, full_path)) == input_root
            except ValueError:
                inside_input = False
            if not inside_input:
                raise ValueError(f"Mask path escapes the ComfyUI input directory: {raw_name}")
            if not os.path.isfile(full_path):
                raise FileNotFoundError(f"Mask file not found in ComfyUI input: {raw_name}")

            with Image.open(full_path) as source:
                mask_image = source.convert("L")
                if expected_size is None:
                    expected_size = mask_image.size
                elif mask_image.size != expected_size:
                    raise ValueError(
                        f"Mask {index + 1} has size {mask_image.size}; "
                        f"expected {expected_size}."
                    )
                if expected_width and mask_image.size != (int(expected_width), int(expected_height)):
                    raise ValueError(
                        f"Mask {index + 1} has size {mask_image.size}; expected source video "
                        f"size {(int(expected_width), int(expected_height))}."
                    )
                mask = np.asarray(mask_image, dtype=np.float32).copy() / 255.0

            if invert:
                mask = 1.0 - mask

            total_pixels += int(mask.shape[0] * mask.shape[1])
            if total_pixels > self.MAX_TOTAL_PIXELS:
                raise ValueError(
                    "Mask sequence exceeds the loader memory safety limit "
                    f"({self.MAX_TOTAL_PIXELS:,} total pixels). Reduce temporal sampling "
                    "or resolution in the tracking workflow."
                )

            masks.append(mask)

        batch = np.stack(masks, axis=0)
        return (torch.from_numpy(batch),)


NODE_CLASS_MAPPINGS = {
    "MultiAIMaskSequenceLoader": MultiAIMaskSequenceLoader,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "MultiAIMaskSequenceLoader": "MultiAI Mask Sequence Loader",
}

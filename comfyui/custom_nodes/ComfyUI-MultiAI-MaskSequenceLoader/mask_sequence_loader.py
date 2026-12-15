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
            }
        }

    RETURN_TYPES = ("MASK",)
    RETURN_NAMES = ("masks",)
    FUNCTION = "load_masks"
    CATEGORY = "MultiAI/Video"

    @classmethod
    def IS_CHANGED(cls, filenames_json, invert=False):
        return (filenames_json, bool(invert))

    def load_masks(self, filenames_json, invert=False):
        try:
            filenames = json.loads(filenames_json)
        except (TypeError, json.JSONDecodeError) as exc:
            raise ValueError("filenames_json must be a JSON array of file names.") from exc

        if not isinstance(filenames, list) or not filenames:
            raise ValueError("At least one mask filename is required.")
        if len(filenames) > self.MAX_FRAMES:
            raise ValueError(f"Mask sequence exceeds {self.MAX_FRAMES} frames.")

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

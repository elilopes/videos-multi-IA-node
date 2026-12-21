import json
import os

import numpy as np
import torch
import torch.nn.functional as functional
import folder_paths


class MultiAIPersonTrackMasks:
    """Segment people with TorchVision Mask R-CNN and associate detections over time."""

    MAX_MASK_PIXELS = 120_000_000

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "frames": ("IMAGE",),
                "confidence": ("FLOAT", {"default": 0.65, "min": 0.1, "max": 0.99, "step": 0.05}),
                "track_iou": ("FLOAT", {"default": 0.25, "min": 0.05, "max": 0.9, "step": 0.05}),
                "target_track_id": ("INT", {"default": -1, "min": -1, "max": 1000000, "tooltip": "-1 combines all detected people; a positive ID isolates one tracked person."}),
                "max_frames": ("INT", {"default": 360, "min": 1, "max": 3600}),
                "mask_max_side": ("INT", {"default": 512, "min": 128, "max": 1024, "step": 64}),
                "max_gap": ("INT", {"default": 15, "min": 1, "max": 120, "tooltip": "Maximum number of missed frames before a track is considered inactive."}),
            }
        }

    RETURN_TYPES = ("MASK", "STRING")
    RETURN_NAMES = ("person_masks", "track_manifest_json")
    FUNCTION = "track"
    CATEGORY = "MultiAI/Video/Tracking"

    @staticmethod
    def _box_iou(first, second):
        left = max(float(first[0]), float(second[0]))
        top = max(float(first[1]), float(second[1]))
        right = min(float(first[2]), float(second[2]))
        bottom = min(float(first[3]), float(second[3]))
        intersection = max(0.0, right - left) * max(0.0, bottom - top)
        first_area = max(0.0, float(first[2]) - float(first[0])) * max(0.0, float(first[3]) - float(first[1]))
        second_area = max(0.0, float(second[2]) - float(second[0])) * max(0.0, float(second[3]) - float(second[1]))
        union = first_area + second_area - intersection
        return intersection / union if union > 0 else 0.0

    def track(self, frames, confidence=0.65, track_iou=0.25, target_track_id=-1, max_frames=360, mask_max_side=512, max_gap=15):
        if int(target_track_id) < -1:
            raise ValueError("target_track_id must be -1 (all people) or a non-negative track ID.")
        if not 1 <= int(max_frames) <= 3600:
            raise ValueError("max_frames must be between 1 and 3600.")
        if not 128 <= int(mask_max_side) <= 1024:
            raise ValueError("mask_max_side must be between 128 and 1024.")
        if not 1 <= int(max_gap) <= 120:
            raise ValueError("max_gap must be between 1 and 120.")
        if not isinstance(frames, torch.Tensor) or frames.ndim != 4 or frames.shape[-1] < 3:
            raise ValueError("frames must be a ComfyUI IMAGE batch with shape [frames, height, width, channels].")

        try:
            from torchvision.models.detection import MaskRCNN_ResNet50_FPN_Weights, maskrcnn_resnet50_fpn
        except Exception as exc:
            raise RuntimeError(
                "TorchVision Mask R-CNN is unavailable in this ComfyUI Python environment. "
                "Repair the matching torch/torchvision installation and restart ComfyUI."
            ) from exc

        frame_count, source_height, source_width = [int(value) for value in frames.shape[:3]]
        if frame_count < 1 or source_width < 1 or source_height < 1:
            raise ValueError("The source IMAGE batch is empty or has invalid dimensions.")
        if frame_count > int(max_frames):
            raise ValueError(
                f"The source batch has {frame_count} frames, exceeding max_frames={int(max_frames)}. "
                "Increase max_frames or process a shorter source clip."
            )

        scale = min(1.0, float(mask_max_side) / float(max(source_width, source_height)))
        mask_width = max(1, int(round(source_width * scale)))
        mask_height = max(1, int(round(source_height * scale)))
        total_pixels = mask_width * mask_height * frame_count
        if total_pixels > self.MAX_MASK_PIXELS:
            raise ValueError(
                f"Mask batch would contain {total_pixels:,} pixels; limit is "
                f"{self.MAX_MASK_PIXELS:,}. Reduce mask_max_side or shorten the clip."
            )

        model_cache = os.path.join(folder_paths.models_dir, "torchvision")
        os.makedirs(model_cache, exist_ok=True)
        torch.hub.set_dir(model_cache)
        try:
            import comfy.model_management as model_management
            device = model_management.get_torch_device()
        except Exception:
            device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        weights = MaskRCNN_ResNet50_FPN_Weights.DEFAULT
        detector = maskrcnn_resnet50_fpn(weights=weights).to(device).eval()

        active_tracks = {}
        next_track_id = 1
        masks = []
        frame_records = []

        with torch.inference_mode():
            for frame_index in range(frame_count):
                rgb = frames[frame_index, :, :, :3].to(device=device, dtype=torch.float32)
                if float(rgb.max().item()) > 1.0:
                    rgb = rgb / 255.0
                image = rgb.permute(2, 0, 1).contiguous()
                output = detector([image])[0]

                labels = output["labels"].detach().cpu().numpy()
                scores = output["scores"].detach().cpu().numpy()
                boxes = output["boxes"].detach().cpu().numpy()
                raw_masks = output["masks"][:, 0].detach()
                person_indices = [
                    index for index, label in enumerate(labels)
                    if int(label) == 1 and float(scores[index]) >= float(confidence)
                ]

                detections = []
                for index in person_indices:
                    detections.append({
                        "box": boxes[index].astype(np.float32),
                        "score": float(scores[index]),
                        "mask": raw_masks[index],
                    })

                active_tracks = {track_id: state for track_id, state in active_tracks.items() if frame_index - state['last_seen'] <= int(max_gap)}
                pairs = []
                for detection_index, detection in enumerate(detections):
                    for track_id, state in active_tracks.items():
                        age = frame_index - state["last_seen"]
                        if age <= int(max_gap):
                            overlap = self._box_iou(detection["box"], state["box"])
                            if overlap >= float(track_iou):
                                pairs.append((overlap, detection_index, track_id))
                pairs.sort(reverse=True)

                assigned_detections = set()
                assigned_tracks = set()
                for _, detection_index, track_id in pairs:
                    if detection_index in assigned_detections or track_id in assigned_tracks:
                        continue
                    detections[detection_index]["track_id"] = track_id
                    assigned_detections.add(detection_index)
                    assigned_tracks.add(track_id)

                for detection_index, detection in enumerate(detections):
                    if detection_index not in assigned_detections:
                        detection["track_id"] = next_track_id
                        next_track_id += 1
                    active_tracks[detection["track_id"]] = {
                        "box": detection["box"],
                        "last_seen": frame_index,
                    }

                frame_mask = torch.zeros((mask_height, mask_width), dtype=torch.float32, device=device)
                frame_manifest = []
                for detection in detections:
                    track_id = int(detection["track_id"])
                    if int(target_track_id) >= 0 and track_id != int(target_track_id):
                        continue
                    mask = detection["mask"].reshape(1, 1, source_height, source_width)
                    mask = functional.interpolate(mask, size=(mask_height, mask_width), mode="bilinear", align_corners=False)[0, 0]
                    frame_mask = torch.maximum(frame_mask, (mask > 0.5).to(dtype=torch.float32))
                    frame_manifest.append({
                        "track_id": track_id,
                        "confidence": round(float(detection["score"]), 5),
                        "box_xyxy": [round(float(value), 2) for value in detection["box"].tolist()],
                    })

                masks.append(frame_mask.cpu().numpy())
                frame_records.append({"frame": frame_index, "detections": frame_manifest})

        if int(target_track_id) >= 0 and not any(
            detection["track_id"] == int(target_track_id)
            for record in frame_records for detection in record["detections"]
        ):
            raise ValueError(f"Track ID {int(target_track_id)} was not detected in this video.")

        batch = torch.from_numpy(np.stack(masks, axis=0).astype(np.float32, copy=False))
        manifest = {
            "schema": "multiai.person-tracks.v1",
            "source": {"width": source_width, "height": source_height, "frame_count": frame_count},
            "mask": {
                "width": mask_width,
                "height": mask_height,
                "scale": round(scale, 6),
                "white": "detected person",
                "black": "background",
            },
            "selection": {
                "target_track_id": int(target_track_id),
                "mode": "all_people_union" if int(target_track_id) < 0 else "single_track",
            },
            "tracking": {
                "model": "TorchVision Mask R-CNN ResNet-50 FPN (COCO)",
                "tracker": "greedy IoU association",
                "confidence": float(confidence),
                "track_iou": float(track_iou),
                "max_gap": int(max_gap),
            },
            "frames": frame_records,
        }
        return (batch, json.dumps(manifest, ensure_ascii=False, separators=(",", ":")))


NODE_CLASS_MAPPINGS = {
    "MultiAIPersonTrackMasks": MultiAIPersonTrackMasks,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "MultiAIPersonTrackMasks": "MultiAI Person Detection + Tracking Masks",
}

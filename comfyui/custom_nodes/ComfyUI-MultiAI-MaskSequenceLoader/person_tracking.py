import json
import os
import re

import numpy as np
import torch
import folder_paths


class MultiAIPersonTrackMasks:
    """Detect and track people in a video and return a temporally ordered mask batch."""

    MAX_MASK_PIXELS = 120_000_000
    ALLOWED_MODELS = {
        "yolo11n-seg.pt",
        "yolo11s-seg.pt",
        "yolo11m-seg.pt",
        "yolov8n-seg.pt",
        "yolov8s-seg.pt",
    }

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "video": ("STRING", {"default": "", "multiline": False}),
                "model": (sorted(cls.ALLOWED_MODELS), {"default": "yolo11n-seg.pt"}),
                "confidence": ("FLOAT", {"default": 0.35, "min": 0.05, "max": 0.95, "step": 0.05}),
                "iou": ("FLOAT", {"default": 0.5, "min": 0.1, "max": 0.9, "step": 0.05}),
                "target_track_id": ("INT", {"default": -1, "min": -1, "max": 1000000, "tooltip": "-1 combines all detected people; a positive ID isolates one tracked person."}),
                "max_frames": ("INT", {"default": 360, "min": 1, "max": 3600}),
                "mask_max_side": ("INT", {"default": 512, "min": 128, "max": 1024, "step": 64}),
            }
        }

    RETURN_TYPES = ("MASK", "STRING")
    RETURN_NAMES = ("person_masks", "track_manifest_json")
    FUNCTION = "track"
    CATEGORY = "MultiAI/Video/Tracking"

    @classmethod
    def IS_CHANGED(cls, video, model, confidence, iou, target_track_id, max_frames, mask_max_side):
        return (video, model, float(confidence), float(iou), int(target_track_id), int(max_frames), int(mask_max_side))

    @staticmethod
    def _resolve_input(video):
        if not isinstance(video, str) or not video.strip():
            raise ValueError("Select a video file from the ComfyUI input directory.")
        input_root = os.path.realpath(folder_paths.get_input_directory())
        candidate = os.path.realpath(os.path.join(input_root, video.replace("\\", "/").lstrip("/")))
        try:
            inside_input = os.path.commonpath((input_root, candidate)) == input_root
        except ValueError:
            inside_input = False
        if not inside_input:
            raise ValueError("Video path must remain inside the ComfyUI input directory.")
        if not os.path.isfile(candidate):
            raise FileNotFoundError("Video file was not found in the ComfyUI input directory.")
        return candidate

    def track(self, video, model, confidence=0.35, iou=0.5, target_track_id=-1, max_frames=360, mask_max_side=512):
        if model not in self.ALLOWED_MODELS:
            raise ValueError("Choose one of the supported YOLO segmentation checkpoints.")
        if int(target_track_id) < -1:
            raise ValueError("target_track_id must be -1 (all people) or a non-negative track ID.")
        if not 1 <= int(max_frames) <= 3600:
            raise ValueError("max_frames must be between 1 and 3600.")
        if not 128 <= int(mask_max_side) <= 1024:
            raise ValueError("mask_max_side must be between 128 and 1024.")

        try:
            import cv2
            from ultralytics import YOLO
        except ImportError as exc:
            raise RuntimeError(
                "Person tracking dependencies are missing. Install the custom node requirements "
                "in the ComfyUI Python environment and restart ComfyUI."
            ) from exc

        source_path = self._resolve_input(video)
        capture = cv2.VideoCapture(source_path)
        if not capture.isOpened():
            raise RuntimeError("OpenCV could not decode the selected video.")

        source_width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        source_height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        source_fps = float(capture.get(cv2.CAP_PROP_FPS) or 0)
        source_frames = int(capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        if source_width < 1 or source_height < 1:
            capture.release()
            raise RuntimeError("The source video has invalid dimensions.")
        if source_frames > int(max_frames):
            capture.release()
            raise ValueError(
                f"The video has {source_frames} frames, exceeding max_frames={int(max_frames)}. "
                "Increase max_frames or process a shorter source clip."
            )

        scale = min(1.0, float(mask_max_side) / float(max(source_width, source_height)))
        mask_width = max(1, int(round(source_width * scale)))
        mask_height = max(1, int(round(source_height * scale)))
        total_pixels = mask_width * mask_height * max(1, source_frames)
        if total_pixels > self.MAX_MASK_PIXELS:
            capture.release()
            raise ValueError(
                f"Mask batch would contain {total_pixels:,} pixels; limit is "
                f"{self.MAX_MASK_PIXELS:,}. Reduce mask_max_side or shorten the clip."
            )

        checkpoint = os.path.join(folder_paths.models_dir, "ultralytics", model)
        os.makedirs(os.path.dirname(checkpoint), exist_ok=True)
        detector = YOLO(checkpoint if os.path.isfile(checkpoint) else model)

        masks = []
        frame_records = []
        frame_index = 0
        try:
            while True:
                ok, frame = capture.read()
                if not ok:
                    break
                result = detector.track(
                    source=frame,
                    persist=True,
                    tracker="bytetrack.yaml",
                    classes=[0],
                    conf=float(confidence),
                    iou=float(iou),
                    verbose=False,
                )[0]

                frame_mask = np.zeros((mask_height, mask_width), dtype=np.float32)
                detections = []
                if result.boxes is not None and result.masks is not None and result.boxes.id is not None:
                    track_ids = result.boxes.id.int().cpu().tolist()
                    boxes = result.boxes.xyxy.cpu().tolist()
                    scores = result.boxes.conf.cpu().tolist()
                    segmentation = result.masks.data.cpu().numpy()
                    for position, track_id in enumerate(track_ids):
                        if int(target_track_id) >= 0 and int(track_id) != int(target_track_id):
                            continue
                        mask = cv2.resize(
                            segmentation[position].astype(np.float32),
                            (mask_width, mask_height),
                            interpolation=cv2.INTER_NEAREST,
                        )
                        frame_mask = np.maximum(frame_mask, (mask > 0.5).astype(np.float32))
                        detections.append({
                            "track_id": int(track_id),
                            "confidence": round(float(scores[position]), 5),
                            "box_xyxy": [round(float(value), 2) for value in boxes[position]],
                        })

                masks.append(frame_mask)
                frame_records.append({"frame": frame_index, "detections": detections})
                frame_index += 1
        finally:
            capture.release()

        if not masks:
            raise RuntimeError("No frames could be decoded from the source video.")
        if int(target_track_id) >= 0 and not any(
            detection["track_id"] == int(target_track_id)
            for record in frame_records for detection in record["detections"]
        ):
            raise ValueError(f"Track ID {int(target_track_id)} was not detected in this video.")

        batch = torch.from_numpy(np.stack(masks, axis=0).astype(np.float32, copy=False))
        manifest = {
            "schema": "multiai.person-tracks.v1",
            "source": {
                "filename": os.path.basename(source_path),
                "width": source_width,
                "height": source_height,
                "fps": source_fps,
                "frame_count": frame_index,
            },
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
                "model": model,
                "tracker": "ByteTrack",
                "confidence": float(confidence),
                "iou": float(iou),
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

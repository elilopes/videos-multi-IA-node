import argparse
import base64
import json
import os
import sys

import cv2
import numpy as np


def overlap(a, b):
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    x1, y1 = max(ax, bx), max(ay, by)
    x2, y2 = min(ax + aw, bx + bw), min(ay + ah, by + bh)
    intersection = max(0, x2 - x1) * max(0, y2 - y1)
    union = aw * ah + bw * bh - intersection
    return intersection / union if union else 0.0


def center_distance(a, b, diagonal):
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    ac = (ax + aw / 2, ay + ah / 2)
    bc = (bx + bw / 2, by + bh / 2)
    return float(np.hypot(ac[0] - bc[0], ac[1] - bc[1])) / max(1.0, diagonal)


def make_mask(output, width, height):
    width, height = int(width), int(height)
    mask = np.zeros((height, width), dtype=np.uint8)
    cv2.ellipse(mask, (width // 2, height // 2), (max(2, int(width * .46)), max(2, int(height * .48))), 0, 0, 360, 255, -1)
    mask = cv2.GaussianBlur(mask, (0, 0), max(2, min(width, height) * .035))
    rgba = np.dstack([np.full_like(mask, 255), np.full_like(mask, 255), np.full_like(mask, 255), mask])
    if not cv2.imwrite(output, rgba):
        raise RuntimeError("Could not write face compositing mask")


def scan(video, model, interval, max_samples):
    cap = cv2.VideoCapture(video)
    if not cap.isOpened():
        raise RuntimeError("Não foi possível abrir o vídeo.")
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 25)
    frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    if not width or not height:
        cap.release()
        raise RuntimeError("Vídeo sem dimensões válidas.")
    detector = cv2.FaceDetectorYN.create(model, "", (320, 320), .72, .3, 5000)
    step = max(1, int(round(fps * max(.25, min(2.0, interval)))))
    diagonal = float(np.hypot(width, height))
    tracks = []
    sample_number = 0
    frame_index = 0
    while frame_index < frame_count and sample_number < max_samples:
        cap.set(cv2.CAP_PROP_POS_FRAMES, frame_index)
        ok, frame = cap.read()
        if not ok:
            break
        detector.setInputSize((width, height))
        _, detections = detector.detect(frame)
        current = []
        if detections is not None:
            for item in detections:
                x, y, w, h = [int(round(v)) for v in item[:4]]
                if w < 16 or h < 16:
                    continue
                x, y = max(0, x), max(0, y)
                w, h = min(w, width - x), min(h, height - y)
                current.append(((x, y, w, h), float(item[-1])))
        candidates = []
        for ti, track in enumerate(tracks):
            if frame_index - track["last_frame"] > step * 5:
                continue
            for di, (bbox, score) in enumerate(current):
                iou = overlap(track["last_bbox"], bbox)
                distance = center_distance(track["last_bbox"], bbox, diagonal)
                if iou >= .015 or distance <= .13:
                    candidates.append((iou * 2.0 - distance, ti, di))
        candidates.sort(reverse=True)
        used_tracks, used_detections = set(), set()
        assignments = []
        for quality, ti, di in candidates:
            if ti in used_tracks or di in used_detections:
                continue
            used_tracks.add(ti)
            used_detections.add(di)
            assignments.append((ti, di))
        for ti, di in assignments:
            bbox, score = current[di]
            track = tracks[ti]
            track["last_bbox"] = bbox
            track["last_frame"] = frame_index
            track["samples"].append({"t": round(frame_index / fps, 3), "bbox": list(bbox)})
            track["scores"].append(score)
            track["union"][0] = min(track["union"][0], bbox[0])
            track["union"][1] = min(track["union"][1], bbox[1])
            track["union"][2] = max(track["union"][2], bbox[0] + bbox[2])
            track["union"][3] = max(track["union"][3], bbox[1] + bbox[3])
            if score > track["best_score"]:
                track["best_score"] = score
                crop = frame[max(0, bbox[1] - bbox[3] // 2):min(height, bbox[1] + bbox[3] * 3 // 2), max(0, bbox[0] - bbox[2] // 2):min(width, bbox[0] + bbox[2] * 3 // 2)]
                if crop.size:
                    crop = cv2.resize(crop, (160, 160))
                    ok, encoded = cv2.imencode(".jpg", crop, [cv2.IMWRITE_JPEG_QUALITY, 82])
                    if ok:
                        track["thumbnail"] = "data:image/jpeg;base64," + base64.b64encode(encoded).decode("ascii")
        for di, (bbox, score) in enumerate(current):
            if di in used_detections:
                continue
            crop = frame[max(0, bbox[1] - bbox[3] // 2):min(height, bbox[1] + bbox[3] * 3 // 2), max(0, bbox[0] - bbox[2] // 2):min(width, bbox[0] + bbox[2] * 3 // 2)]
            thumbnail = None
            if crop.size:
                crop = cv2.resize(crop, (160, 160))
                ok, encoded = cv2.imencode(".jpg", crop, [cv2.IMWRITE_JPEG_QUALITY, 82])
                if ok:
                    thumbnail = "data:image/jpeg;base64," + base64.b64encode(encoded).decode("ascii")
            tracks.append({"id": "face-" + str(len(tracks) + 1), "last_bbox": bbox, "last_frame": frame_index, "samples": [{"t": round(frame_index / fps, 3), "bbox": list(bbox)}], "scores": [score], "union": [bbox[0], bbox[1], bbox[0] + bbox[2], bbox[1] + bbox[3]], "best_score": score, "thumbnail": thumbnail})
        sample_number += 1
        frame_index += step
    cap.release()
    results = []
    for track in tracks:
        if len(track["samples"]) < 1:
            continue
        x1, y1, x2, y2 = track["union"]
        results.append({
            "id": track["id"],
            "firstSeen": track["samples"][0]["t"],
            "lastSeen": track["samples"][-1]["t"],
            "samples": track["samples"],
            "bbox": [x1, y1, x2 - x1, y2 - y1],
            "sampleCount": len(track["samples"]),
            "confidence": round(float(np.mean(track["scores"])), 3),
            "thumbnail": track["thumbnail"]
        })
    results.sort(key=lambda item: (item["sampleCount"], item["confidence"]), reverse=True)
    return {"duration": round(frame_count / fps, 3) if fps else 0, "width": width, "height": height, "fps": round(fps, 3), "sampleInterval": round(step / fps, 3), "faces": results[:16]}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--video")
    parser.add_argument("--model")
    parser.add_argument("--interval", type=float, default=.5)
    parser.add_argument("--max-samples", type=int, default=1200)
    parser.add_argument("--make-mask")
    parser.add_argument("--width", type=int)
    parser.add_argument("--height", type=int)
    args = parser.parse_args()
    if args.make_mask:
        make_mask(args.make_mask, args.width, args.height)
        return
    if not args.video or not args.model:
        raise RuntimeError("video and model are required")
    print(json.dumps(scan(args.video, args.model, args.interval, args.max_samples), separators=(",", ":")))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(2)

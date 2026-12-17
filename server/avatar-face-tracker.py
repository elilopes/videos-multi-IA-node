import argparse
import base64
import json
import sys

import cv2
import numpy as np
import mediapipe as mp


def overlap(a, b):
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    intersection = max(0, min(ax + aw, bx + bw) - max(ax, bx)) * max(0, min(ay + ah, by + bh) - max(ay, by))
    union = aw * ah + bw * bh - intersection
    return intersection / union if union else 0.0


def center_distance(a, b, diagonal):
    ac = (a[0] + a[2] / 2, a[1] + a[3] / 2)
    bc = (b[0] + b[2] / 2, b[1] + b[3] / 2)
    return float(np.hypot(ac[0] - bc[0], ac[1] - bc[1])) / max(1.0, diagonal)


def appearance_descriptor(frame, bbox):
    x, y, w, h = bbox
    pad_x, pad_y = int(w * .12), int(h * .12)
    crop = frame[max(0, y + pad_y):min(frame.shape[0], y + h - pad_y), max(0, x + pad_x):min(frame.shape[1], x + w - pad_x)]
    if crop.size == 0:
        return None
    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    hist = cv2.calcHist([hsv], [0, 1], None, [12, 8], [0, 180, 0, 256])
    cv2.normalize(hist, hist, alpha=1.0, norm_type=cv2.NORM_L1)
    return hist


def appearance_similarity(a, b):
    if a is None or b is None:
        return .5
    return float(max(0.0, min(1.0, cv2.compareHist(a, b, cv2.HISTCMP_CORREL) * .5 + .5)))


def transform_bbox(bbox, matrix, width, height):
    x, y, w, h = bbox
    corners = np.array([[[x, y], [x + w, y], [x + w, y + h], [x, y + h]]], dtype=np.float32)
    transformed = cv2.transform(corners, matrix)[0]
    x1, y1 = np.min(transformed, axis=0)
    x2, y2 = np.max(transformed, axis=0)
    left, top = max(0, int(round(x1))), max(0, int(round(y1)))
    right, bottom = min(width, int(round(x2))), min(height, int(round(y2)))
    return (left, top, max(2, right - left), max(2, bottom - top))


def estimate_camera_motion(previous_gray, current_gray):
    if previous_gray is None:
        return None
    points = cv2.goodFeaturesToTrack(previous_gray, maxCorners=250, qualityLevel=.01, minDistance=8, blockSize=7)
    if points is None or len(points) < 8:
        return None
    moved, status, _ = cv2.calcOpticalFlowPyrLK(previous_gray, current_gray, points, None, winSize=(21, 21), maxLevel=3)
    if moved is None or status is None:
        return None
    valid_old = points[status.reshape(-1) == 1].reshape(-1, 2)
    valid_new = moved[status.reshape(-1) == 1].reshape(-1, 2)
    if len(valid_old) < 8:
        return None
    matrix, inliers = cv2.estimateAffinePartial2D(valid_old, valid_new, method=cv2.RANSAC, ransacReprojThreshold=3.0, maxIters=500)
    if matrix is None or inliers is None or int(inliers.sum()) < 6:
        return None
    scale = float(np.hypot(matrix[0, 0], matrix[1, 0]))
    if not .75 <= scale <= 1.33 or abs(matrix[0, 1]) > .35 or abs(matrix[1, 0]) > .35:
        return None
    return matrix.astype(np.float32)


def pose_landmarks(frame, pose):
    result = pose.process(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
    if not result.pose_landmarks:
        return None
    h, w = frame.shape[:2]
    landmarks = result.pose_landmarks.landmark
    indexes = {"nose": 0, "leftShoulder": 11, "rightShoulder": 12, "leftHip": 23, "rightHip": 24, "leftWrist": 15, "rightWrist": 16}
    points = {}
    for name, index in indexes.items():
        point = landmarks[index]
        if point.visibility >= .35 and 0 <= point.x <= 1 and 0 <= point.y <= 1:
            points[name] = [round(point.x * w, 2), round(point.y * h, 2), round(float(point.visibility), 3)]
    required = ("nose", "leftShoulder", "rightShoulder", "leftHip", "rightHip")
    return points if all(name in points for name in required) else None


def hand_landmarks(frame, hands_engine):
    result = hands_engine.process(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
    hands = []
    if not result.multi_hand_landmarks:
        return hands
    h, w = frame.shape[:2]
    for index, hand in enumerate(result.multi_hand_landmarks):
        points = [(point.x * w, point.y * h) for point in hand.landmark]
        left, right = min(p[0] for p in points), max(p[0] for p in points)
        top, bottom = min(p[1] for p in points), max(p[1] for p in points)
        label = "hand-" + str(index + 1)
        score = 0.0
        if result.multi_handedness and index < len(result.multi_handedness):
            classification = result.multi_handedness[index].classification[0]
            label, score = classification.label.lower(), float(classification.score)
        hands.append({"label": label, "bbox": [round(left, 2), round(top, 2), round(right - left, 2), round(bottom - top, 2)], "confidence": round(score, 3)})
    return hands


def pose_matches_face(pose_points, bbox):
    if not pose_points:
        return False
    x, y, w, h = bbox
    nose = pose_points["nose"]
    return x - w * .9 <= nose[0] <= x + w * 1.9 and y - h * .9 <= nose[1] <= y + h * 2.0


def make_mask(output, width, height):
    width, height = int(width), int(height)
    mask = np.zeros((height, width), dtype=np.uint8)
    cv2.ellipse(mask, (width // 2, height // 2), (max(2, int(width * .46)), max(2, int(height * .48))), 0, 0, 360, 255, -1)
    sigma = max(2.0, min(width, height) * .025)
    mask = cv2.GaussianBlur(mask, (0, 0), sigma)
    rgba = np.dstack([np.full_like(mask, 255), np.full_like(mask, 255), np.full_like(mask, 255), mask])
    if not cv2.imwrite(output, rgba):
        raise RuntimeError("Could not write face compositing mask")


def scan(video, model, interval, max_samples, max_gap_seconds=8.0):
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
    detector = cv2.FaceDetectorYN.create(model, "", (320, 320), .68, .3, 5000)
    step = max(1, int(round(fps * max(.2, min(1.0, interval)))))
    diagonal = float(np.hypot(width, height))
    tracks, previous_gray = [], None
    pose_engine = mp.solutions.pose.Pose(static_image_mode=False, model_complexity=1, smooth_landmarks=True, enable_segmentation=False, min_detection_confidence=.5, min_tracking_confidence=.5)
    hands_engine = mp.solutions.hands.Hands(static_image_mode=False, max_num_hands=2, model_complexity=1, min_detection_confidence=.5, min_tracking_confidence=.5)
    sample_number = frame_index = 0
    while frame_index < frame_count and sample_number < max_samples:
        cap.set(cv2.CAP_PROP_POS_FRAMES, frame_index)
        ok, frame = cap.read()
        if not ok:
            break
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        pose_points = pose_landmarks(frame, pose_engine)
        hands_points = hand_landmarks(frame, hands_engine)
        camera = estimate_camera_motion(previous_gray, gray)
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
                bbox = (x, y, w, h)
                current.append({"bbox": bbox, "score": float(item[-1]), "appearance": appearance_descriptor(frame, bbox), "pose": pose_points if pose_matches_face(pose_points, bbox) else None, "hands": hands_points if pose_matches_face(pose_points, bbox) else []})
        candidates = []
        for ti, track in enumerate(tracks):
            gap = frame_index - track["last_frame"]
            if gap > fps * max_gap_seconds:
                continue
            camera_bbox = track.get("camera_bbox", track["last_bbox"])
            camera_prediction = transform_bbox(camera_bbox, camera, width, height) if camera is not None else camera_bbox
            track["camera_bbox"] = camera_prediction
            elapsed = max(1, gap) / fps
            vx, vy = track["velocity"]
            predicted = (int(round(camera_prediction[0] + vx * elapsed)), int(round(camera_prediction[1] + vy * elapsed)), camera_prediction[2], camera_prediction[3])
            predicted = (max(0, min(width - 2, predicted[0])), max(0, min(height - 2, predicted[1])), min(predicted[2], width), min(predicted[3], height))
            for di, detection in enumerate(current):
                bbox = detection["bbox"]
                iou = overlap(predicted, bbox)
                distance = center_distance(predicted, bbox, diagonal)
                size_ratio = min(predicted[2] * predicted[3], bbox[2] * bbox[3]) / max(1, predicted[2] * predicted[3], bbox[2] * bbox[3])
                appearance = appearance_similarity(track["appearance"], detection["appearance"])
                max_distance = min(.24, .075 + elapsed * .035)
                if distance <= max_distance and size_ratio >= .28 and (iou >= .005 or appearance >= .58):
                    gap_penalty = min(.22, elapsed * .025)
                    quality = .38 * iou + .27 * max(0, 1 - distance / max_distance) + .25 * appearance + .10 * size_ratio - gap_penalty
                    candidates.append((quality, ti, di, camera_prediction))
        candidates.sort(key=lambda item: item[0], reverse=True)
        used_tracks, used_detections = set(), set()
        assignments = []
        for quality, ti, di, camera_prediction in candidates:
            if ti in used_tracks or di in used_detections:
                continue
            used_tracks.add(ti)
            used_detections.add(di)
            assignments.append((ti, di, camera_prediction))
        for ti, di, camera_prediction in assignments:
            detection = current[di]
            bbox = detection["bbox"]
            track = tracks[ti]
            old_center = (track["last_bbox"][0] + track["last_bbox"][2] / 2, track["last_bbox"][1] + track["last_bbox"][3] / 2)
            new_center = (bbox[0] + bbox[2] / 2, bbox[1] + bbox[3] / 2)
            elapsed = max(1 / fps, (frame_index - track["last_frame"]) / fps)
            camera_center = (camera_prediction[0] + camera_prediction[2] / 2, camera_prediction[1] + camera_prediction[3] / 2)
            measured = ((new_center[0] - camera_center[0]) / elapsed, (new_center[1] - camera_center[1]) / elapsed)
            track["velocity"] = (.55 * track["velocity"][0] + .45 * measured[0], .55 * track["velocity"][1] + .45 * measured[1])
            track["last_bbox"], track["camera_bbox"], track["last_frame"] = bbox, bbox, frame_index
            track["samples"].append({"t": round(frame_index / fps, 3), "bbox": list(bbox), "pose": detection["pose"], "hands": detection["hands"]})
            track["scores"].append(detection["score"])
            track["appearance"] = detection["appearance"]
            track["union"][0] = min(track["union"][0], bbox[0])
            track["union"][1] = min(track["union"][1], bbox[1])
            track["union"][2] = max(track["union"][2], bbox[0] + bbox[2])
            track["union"][3] = max(track["union"][3], bbox[1] + bbox[3])
            if detection["score"] > track["best_score"]:
                track["best_score"] = detection["score"]
                crop = frame[max(0, bbox[1] - bbox[3] // 2):min(height, bbox[1] + bbox[3] * 3 // 2), max(0, bbox[0] - bbox[2] // 2):min(width, bbox[0] + bbox[2] * 3 // 2)]
                if crop.size:
                    crop = cv2.resize(crop, (160, 160))
                    ok, encoded = cv2.imencode(".jpg", crop, [cv2.IMWRITE_JPEG_QUALITY, 84])
                    if ok:
                        track["thumbnail"] = "data:image/jpeg;base64," + base64.b64encode(encoded).decode("ascii")
        for di, detection in enumerate(current):
            if di in used_detections:
                continue
            bbox, score = detection["bbox"], detection["score"]
            crop = frame[max(0, bbox[1] - bbox[3] // 2):min(height, bbox[1] + bbox[3] * 3 // 2), max(0, bbox[0] - bbox[2] // 2):min(width, bbox[0] + bbox[2] * 3 // 2)]
            thumbnail = None
            if crop.size:
                crop = cv2.resize(crop, (160, 160))
                ok, encoded = cv2.imencode(".jpg", crop, [cv2.IMWRITE_JPEG_QUALITY, 84])
                if ok:
                    thumbnail = "data:image/jpeg;base64," + base64.b64encode(encoded).decode("ascii")
            tracks.append({"id": "face-" + str(len(tracks) + 1), "last_bbox": bbox, "last_frame": frame_index, "samples": [{"t": round(frame_index / fps, 3), "bbox": list(bbox), "pose": detection["pose"], "hands": detection["hands"]}], "scores": [score], "union": [bbox[0], bbox[1], bbox[0] + bbox[2], bbox[1] + bbox[3]], "best_score": score, "thumbnail": thumbnail, "velocity": (0.0, 0.0), "camera_bbox": bbox, "appearance": detection["appearance"]})
        previous_gray = gray
        sample_number += 1
        frame_index += step
    cap.release()
    pose_engine.close()
    hands_engine.close()
    results = []
    for track in tracks:
        if not track["samples"]:
            continue
        x1, y1, x2, y2 = track["union"]
        results.append({"id": track["id"], "firstSeen": track["samples"][0]["t"], "lastSeen": track["samples"][-1]["t"], "samples": track["samples"], "bbox": [x1, y1, x2 - x1, y2 - y1], "sampleCount": len(track["samples"]), "confidence": round(float(np.mean(track["scores"])), 3), "thumbnail": track["thumbnail"]})
    results.sort(key=lambda item: (item["sampleCount"], item["confidence"]), reverse=True)
    return {"duration": round(frame_count / fps, 3) if fps else 0, "width": width, "height": height, "fps": round(fps, 3), "sampleInterval": round(step / fps, 3), "tracking": {"method": "camera-compensated-motion-plus-local-appearance", "poseEstimator": "MediaPipe Pose", "upperBodyLandmarks": ["nose", "shoulders", "hips"], "handDetector": "MediaPipe Hands", "handLandmarksPerHand": 21, "maxOcclusionGapSeconds": max_gap_seconds}, "faces": results[:16]}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--video")
    parser.add_argument("--model")
    parser.add_argument("--interval", type=float, default=.25)
    parser.add_argument("--max-samples", type=int, default=2400)
    parser.add_argument("--max-gap-seconds", type=float, default=8.0)
    parser.add_argument("--make-mask")
    parser.add_argument("--width", type=int)
    parser.add_argument("--height", type=int)
    args = parser.parse_args()
    if args.make_mask:
        make_mask(args.make_mask, args.width, args.height)
        return
    if not args.video or not args.model:
        raise RuntimeError("video and model are required")
    print(json.dumps(scan(args.video, args.model, args.interval, args.max_samples, args.max_gap_seconds), separators=(",", ":")))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(2)

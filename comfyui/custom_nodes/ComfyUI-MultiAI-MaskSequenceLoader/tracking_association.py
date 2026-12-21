"""Dependency-light temporal association helpers for MultiAI person tracking."""

import math


def box_iou(first, second):
    left, top = max(float(first[0]), float(second[0])), max(float(first[1]), float(second[1]))
    right, bottom = min(float(first[2]), float(second[2])), min(float(first[3]), float(second[3]))
    intersection = max(0.0, right - left) * max(0.0, bottom - top)
    area_a = max(0.0, float(first[2]) - float(first[0])) * max(0.0, float(first[3]) - float(first[1]))
    area_b = max(0.0, float(second[2]) - float(second[0])) * max(0.0, float(second[3]) - float(second[1]))
    union = area_a + area_b - intersection
    return intersection / union if union > 0 else 0.0


def predict_box(box, velocity, elapsed):
    dx, dy = float(velocity[0]) * max(0, int(elapsed)), float(velocity[1]) * max(0, int(elapsed))
    return [float(box[0]) + dx, float(box[1]) + dy, float(box[2]) + dx, float(box[3]) + dy]


def appearance_similarity(first, second):
    if not first or not second or len(first) != len(second):
        return 0.0
    coefficient = sum(math.sqrt(max(0.0, float(a)) * max(0.0, float(b))) for a, b in zip(first, second))
    return max(0.0, min(1.0, coefficient))


def candidate_pairs(detections, tracks, frame_index, iou_threshold=0.25, max_gap=15, min_appearance=0.45, max_center_distance=0.22):
    pairs = []
    for detection_index, detection in enumerate(detections):
        for track_id, state in tracks.items():
            elapsed = int(frame_index) - int(state["last_seen"])
            if elapsed < 1 or elapsed > int(max_gap):
                continue
            predicted = predict_box(state["box"], state.get("velocity", (0.0, 0.0)), elapsed)
            overlap = box_iou(detection["box"], predicted)
            cx = (float(detection["box"][0]) + float(detection["box"][2])) / 2.0
            cy = (float(detection["box"][1]) + float(detection["box"][3])) / 2.0
            px, py = (predicted[0] + predicted[2]) / 2.0, (predicted[1] + predicted[3]) / 2.0
            diagonal = max(1.0, math.hypot(predicted[2] - predicted[0], predicted[3] - predicted[1]))
            distance = math.hypot(cx - px, cy - py) / diagonal
            appearance = appearance_similarity(detection.get("appearance"), state.get("appearance"))
            if overlap < float(iou_threshold) and not (distance <= float(max_center_distance) and appearance >= float(min_appearance)):
                continue
            proximity = max(0.0, 1.0 - distance / max(float(max_center_distance), 1e-6))
            score = 0.45 * overlap + 0.35 * appearance + 0.20 * proximity
            pairs.append((score, detection_index, int(track_id)))
    return sorted(pairs, key=lambda item: (-item[0], item[1], item[2]))


def update_track_state(previous, box, appearance, frame_index):
    box = [float(value) for value in box]
    current = list(appearance or [])
    if previous is None:
        return {"box": box, "velocity": [0.0, 0.0], "appearance": current, "last_seen": int(frame_index)}
    elapsed = max(1, int(frame_index) - int(previous["last_seen"]))
    old_cx, old_cy = (previous["box"][0] + previous["box"][2]) / 2.0, (previous["box"][1] + previous["box"][3]) / 2.0
    new_cx, new_cy = (box[0] + box[2]) / 2.0, (box[1] + box[3]) / 2.0
    measured = [(new_cx - old_cx) / elapsed, (new_cy - old_cy) / elapsed]
    velocity = [0.65 * float(previous.get("velocity", [0.0, 0.0])[axis]) + 0.35 * measured[axis] for axis in range(2)]
    old = previous.get("appearance") or []
    if len(old) == len(current) and current:
        blended = [0.75 * float(old[i]) + 0.25 * float(current[i]) for i in range(len(current))]
        total = sum(blended) or 1.0
        current = [value / total for value in blended]
    return {"box": box, "velocity": velocity, "appearance": current, "last_seen": int(frame_index)}

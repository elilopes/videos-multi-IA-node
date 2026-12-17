#!/usr/bin/env python3
"""Propose LIBRAS segment boundaries from visual motion minima.

These are review candidates only, not validated sign boundaries. A pause or
motion minimum is not guaranteed to be a linguistic boundary.
Requires opencv-python-headless and numpy.
"""
import argparse, csv, json
from pathlib import Path
import cv2
import numpy as np


def motion_curve(path, sample_fps=8.0, width=320):
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        raise RuntimeError(f"Não foi possível abrir o vídeo: {path}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    frame_count = cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0
    duration = frame_count / fps if frame_count else 0.0
    step = max(1, round(fps / sample_fps))
    prev = None
    times, energy = [], []
    index = 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        if index % step == 0:
            h, w = frame.shape[:2]
            resized = cv2.resize(frame, (width, max(1, round(h * width / w))))
            gray = cv2.cvtColor(resized, cv2.COLOR_BGR2GRAY)
            if prev is not None:
                energy.append(float(np.mean(cv2.absdiff(gray, prev))))
                times.append(index / fps)
            prev = gray
        index += 1
    cap.release()
    return duration, np.asarray(times), np.asarray(energy)


def propose_boundaries(times, energy, duration, min_gap):
    if len(energy) < 5:
        return [0.0, duration]
    # Smooth over roughly half a second; select local minima in the lower
    # motion-energy quantile, with a minimum distance between candidates.
    kernel = max(1, round(0.5 / max(times[1] - times[0], 1e-6)))
    smooth = np.convolve(energy, np.ones(kernel) / kernel, mode="same")
    threshold = float(np.quantile(smooth, 0.20))
    candidates = []
    for i in range(1, len(smooth) - 1):
        if smooth[i] <= threshold and smooth[i] <= smooth[i-1] and smooth[i] <= smooth[i+1]:
            t = float(times[i])
            if t >= min_gap and duration - t >= min_gap:
                if not candidates or t - candidates[-1] >= min_gap:
                    candidates.append(t)
                elif smooth[i] < smooth[np.argmin(np.abs(times - candidates[-1]))]:
                    candidates[-1] = t
    return [0.0] + candidates + [float(duration)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--catalog", required=True)
    ap.add_argument("--input-dir", required=True, help="Pasta local dos MP4s; nomes seguem relative_path do catálogo")
    ap.add_argument("--output", required=True, help="CSV de candidatos para correção humana")
    ap.add_argument("--sample-fps", type=float, default=8.0)
    ap.add_argument("--min-gap", type=float, default=0.8)
    ap.add_argument("--video-id", action="append", default=[], help="Process only this video_id; may be repeated")
    args = ap.parse_args()
    catalog = json.loads(Path(args.catalog).read_text(encoding="utf-8"))
    root = Path(args.input_dir)
    rows = []
    selected = [v for v in catalog["videos"] if not args.video_id or v["video_id"] in set(args.video_id)]
    missing_ids = set(args.video_id) - {v["video_id"] for v in selected}
    if missing_ids:
        raise SystemExit("video_id não encontrado no catálogo: " + ", ".join(sorted(missing_ids)))
    for video in selected:
        media = root / (video.get("filename") or Path(video["relative_path"]).name)
        if not media.is_file():
            raise SystemExit(f"Vídeo ausente: {media}")
        duration, times, energy = motion_curve(media, args.sample_fps)
        boundaries = propose_boundaries(times, energy, duration, args.min_gap)
        for n, (start, end) in enumerate(zip(boundaries, boundaries[1:]), 1):
            if end - start < 0.25:
                continue
            rows.append({
                "segment_id": f'{video["video_id"]}_seg_{n:04d}',
                "video_id": video["video_id"], "recording_id": video["recording_id"],
                "signer_id": video["signer_id"], "start_seconds": f"{start:.3f}",
                "end_seconds": f"{end:.3f}", "source_ptbr": "", "gloss": "", "category": "", "description": "",
                "boundary_status": "needs_human_review",
                "annotation_status": "unannotated", "reviewer_status": "not_evaluated",
                "region": "unspecified", "variant": "unspecified"
            })
    if not rows:
        raise SystemExit("Nenhum candidato foi produzido.")
    out = Path(args.output)
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    print(json.dumps({"candidateSegments": len(rows), "output": str(out),
                      "warning": "Limites automáticos são sugestões visuais; revisar antes de atribuir significado/glosa."}, ensure_ascii=False))


if __name__ == "__main__":
    main()

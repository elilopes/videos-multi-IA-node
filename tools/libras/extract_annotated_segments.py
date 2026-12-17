#!/usr/bin/env python3
"""Extract manually checked LIBRAS segments and emit the supervised JSONL corpus."""
import argparse, csv, json, subprocess
from pathlib import Path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--catalog", required=True)
    ap.add_argument("--annotations", required=True, help="CSV after checking boundaries and entering Portuguese/gloss")
    ap.add_argument("--input-dir", required=True)
    ap.add_argument("--output-dir", required=True)
    ap.add_argument("--require-human-approval", action="store_true",
                    help="Require reviewer_status=approved for every extracted segment")
    args = ap.parse_args()
    catalog = json.loads(Path(args.catalog).read_text(encoding="utf-8"))
    videos = {v["video_id"]: v for v in catalog["videos"]}
    input_root, output_root = Path(args.input_dir), Path(args.output_dir)
    clips_dir = output_root / "clips"
    clips_dir.mkdir(parents=True, exist_ok=True)
    records = []
    with open(args.annotations, newline="", encoding="utf-8-sig") as handle:
        for line_no, row in enumerate(csv.DictReader(handle), 2):
            video = videos.get((row.get("video_id") or "").strip())
            if not video:
                raise SystemExit(f"Linha {line_no}: video_id não existe no catálogo.")
            try:
                start, end = float(row["start_seconds"]), float(row["end_seconds"])
            except (KeyError, ValueError):
                raise SystemExit(f"Linha {line_no}: tempos inválidos.")
            if start < 0 or end <= start or end > float(video["duration_seconds"]) + 1:
                raise SystemExit(f"Linha {line_no}: intervalo fora da duração da gravação.")
            source = (row.get("source_ptbr") or "").strip()
            gloss = (row.get("gloss") or "").strip()
            if not source or not gloss:
                continue
            reviewer = (row.get("reviewer_status") or "not_evaluated").strip()
            if reviewer not in {"approved", "not_evaluated"}:
                raise SystemExit(f"Linha {line_no}: reviewer_status inválido.")
            if args.require_human_approval and reviewer != "approved":
                raise SystemExit(f"Linha {line_no}: revisão humana obrigatória nesta execução.")
            boundary_status = (row.get("boundary_status") or "").strip()
            if boundary_status not in {"human_checked", "approved"}:
                raise SystemExit(f"Linha {line_no}: confira os limites e defina boundary_status=human_checked antes de extrair.")
            segment_id = (row.get("segment_id") or f'{video["video_id"]}_seg_{line_no:04d}').strip()
            input_file = input_root / (video.get("filename") or Path(video["relative_path"]).name)
            if not input_file.is_file():
                raise SystemExit(f"Vídeo ausente: {input_file}")
            clip_path = clips_dir / f"{segment_id}.mp4"
            cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{start:.3f}",
                   "-i", str(input_file), "-t", f"{end-start:.3f}", "-map", "0:v:0", "-an",
                   "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", str(clip_path)]
            subprocess.run(cmd, check=True)
            records.append({
                "source": source, "target": gloss, "segment_id": segment_id,
                "category": (row.get("category") or "não_classificada").strip(),
                "description": (row.get("description") or "").strip(),
                "recording_id": video["recording_id"], "video_id": video["video_id"],
                "signer_id": video["signer_id"], "interpreter_id": video.get("interpreter_id", "not_recorded"),
                "source_url": video.get("source_url", "not_recorded"),
                "source_title": video["source_title"], "source_owner": video.get("source_owner", "not_identified"),
                "license": video.get("license", "direct_permission_terms_not_documented"),
                "permission_status": video["permission_status"],
                "permission_basis": video.get("permission_basis", "user_attestation"),
                "permission_scope": video.get("permission_scope", "training_only"),
                "rights_evidence_note": video.get("rights_evidence_note", ""),
                "start_seconds": start, "end_seconds": end,
                "clip_path": str(clip_path), "capture_method": "source_video",
                "region": row.get("region") or "unspecified",
                "variant": row.get("variant") or "unspecified",
                "boundary_status": boundary_status,
                "reviewer_status": reviewer
            })
    if not records:
        raise SystemExit("Nenhum segmento com texto em português e glosa foi encontrado.")
    output_root.mkdir(parents=True, exist_ok=True)
    with (output_root / "corpus.jsonl").open("w", encoding="utf-8") as handle:
        for item in records:
            handle.write(json.dumps(item, ensure_ascii=False) + "\n")
    print(json.dumps({"segmentsExtracted": len(records), "corpus": str(output_root / "corpus.jsonl"),
                      "clipsDirectory": str(clips_dir),
                      "note": "Rascunhos not_evaluated são preservados como tal; revisão não é inferida."}, ensure_ascii=False))


if __name__ == "__main__":
    main()

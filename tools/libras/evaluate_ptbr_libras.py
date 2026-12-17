#!/usr/bin/env python3
"""Generate held-out Portuguese->LIBRAS gloss predictions for optional human review.

No BLEU, chrF, accuracy score or automatic linguistic correctness claim is
computed. The output is an annotation/review package, not a language score.
"""
import argparse, csv, json
from pathlib import Path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--test", required=True, help="heldout-test.jsonl from the training run")
    ap.add_argument("--checkpoint", required=True)
    ap.add_argument("--output-dir", default="human-evaluation")
    ap.add_argument("--batch-size", type=int, default=1)
    args = ap.parse_args()
    try:
        import torch
        from transformers import AutoTokenizer, AutoModelForSeq2SeqLM
    except ImportError as exc:
        raise SystemExit("Instale torch e transformers conforme requirements-training.txt") from exc
    rows = [json.loads(line) for line in Path(args.test).read_text(encoding="utf-8").splitlines() if line.strip()]
    if not rows:
        raise SystemExit("O conjunto de teste está vazio.")
    tokenizer = AutoTokenizer.from_pretrained(args.checkpoint, local_files_only=True)
    model = AutoModelForSeq2SeqLM.from_pretrained(args.checkpoint, local_files_only=True)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model.to(device)
    model.eval()
    out = Path(args.output_dir)
    out.mkdir(parents=True, exist_ok=True)
    predictions = []
    for index, row in enumerate(rows, 1):
        inputs = tokenizer(row["source"], return_tensors="pt", truncation=True, max_length=256).to(device)
        with torch.no_grad():
            generated = model.generate(**inputs, num_beams=4, max_new_tokens=256)
        predicted = tokenizer.decode(generated[0], skip_special_tokens=True).strip()
        predictions.append({
            "sample_id": row.get("segment_id", f"test-{index:05d}"),
            "source_ptbr": row["source"],
            "reference_gloss": row.get("target", ""),
            "model_gloss": predicted,
            "signer_id": row.get("signer_id", ""),
            "video_id": row.get("video_id", ""),
            "recording_id": row.get("recording_id", ""),
            "start_seconds": row.get("start_seconds", ""),
            "end_seconds": row.get("end_seconds", ""),
            "reviewer_status": "not_evaluated"
        })
    with (out / "predictions.jsonl").open("w", encoding="utf-8") as handle:
        for item in predictions:
            handle.write(json.dumps(item, ensure_ascii=False) + "\n")
    fields = ["sample_id", "source_ptbr", "reference_gloss", "model_gloss", "signer_id",
              "video_id", "recording_id", "start_seconds", "end_seconds", "reviewer_status",
              "semantic_accuracy", "grammaticality", "spatial_reference", "non_manual_markers",
              "naturalness", "critical_error", "comments", "reviewer_id", "review_date"]
    with (out / "human-review.csv").open("w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        for item in predictions:
            writer.writerow({key: item.get(key, "") for key in fields})
    report = {
        "testSamples": len(predictions),
        "checkpoint": str(args.checkpoint),
        "automaticLinguisticMetrics": "not_computed_by_policy",
        "humanReview": "optional_not_evaluated",
        "status": "predictions_generated_no_linguistic_correctness_claim",
        "outputs": ["predictions.jsonl", "human-review.csv"]
    }
    (out / "evaluation-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()

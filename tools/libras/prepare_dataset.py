#!/usr/bin/env python3
"""Prepare a rights-audited LIBRAS corpus with identity-disjoint splits.

Input JSONL: one clip/segment per line. Required:
  source, target, recording_id, video_id, signer_id, interpreter_id,
  source_url, source_title, source_owner, license, permission_status
Optional: start_seconds, end_seconds, region, variant, notes, reviewer_status.

permission_status must be "authorized" before a row is eligible for training.
Use stable pseudonymous IDs for people; never put names or personal data here.
Rows sharing a video, recording, signer OR interpreter are kept in one split.
"""
import argparse
import json
import random
import re
import hashlib
from collections import defaultdict
from pathlib import Path

ALLOWED_PERMISSION = {"authorized", "permission_pending", "blocked"}
REVIEW_STATUS = {"approved", "not_evaluated"}
SPLITS = ("train", "validation", "test")


def normalize_id(value):
    return str(value or "").strip()


class UnionFind:
    def __init__(self, n):
        self.parent = list(range(n))
        self.rank = [0] * n

    def find(self, x):
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def union(self, a, b):
        a, b = self.find(a), self.find(b)
        if a == b:
            return
        if self.rank[a] < self.rank[b]:
            a, b = b, a
        self.parent[b] = a
        if self.rank[a] == self.rank[b]:
            self.rank[a] += 1


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True, help="JSONL with clip metadata")
    ap.add_argument("--output", required=True)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--train-ratio", type=float, default=.8)
    ap.add_argument("--validation-ratio", type=float, default=.1)
    ap.add_argument("--split-map", help="JSON map signer_id -> train|validation|test; recommended for fixed signer holdouts")
    args = ap.parse_args()
    if args.train_ratio <= 0 or args.validation_ratio <= 0 or args.train_ratio + args.validation_ratio >= 1:
        raise SystemExit("Ratios inválidas: treino e validação devem ser positivos e deixar espaço para teste.")

    rows = []
    for line_no, line in enumerate(Path(args.input).read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError as exc:
            raise SystemExit(f"JSON inválido na linha {line_no}: {exc}")
        for key in ("source", "target", "recording_id", "video_id", "signer_id",
                    "interpreter_id", "source_url", "source_title", "source_owner",
                    "license", "permission_status"):
            if not normalize_id(row.get(key)):
                raise SystemExit(f"Linha {line_no}: campo obrigatório ausente: {key}")
        if not normalize_id(row.get("rights_evidence_url") or row.get("rights_evidence_note")):
            raise SystemExit(f"Linha {line_no}: informe rights_evidence_url ou rights_evidence_note (não invente URL).")
        if row["permission_status"] not in ALLOWED_PERMISSION:
            raise SystemExit(f"Linha {line_no}: permission_status inválido.")
        if row.get("reviewer_status", "not_evaluated") not in REVIEW_STATUS:
            raise SystemExit(f"Linha {line_no}: reviewer_status deve ser approved ou not_evaluated.")
        for key in ("start_seconds", "end_seconds"):
            if row.get(key) is not None and float(row[key]) < 0:
                raise SystemExit(f"Linha {line_no}: {key} não pode ser negativo.")
        if row.get("start_seconds") is not None and row.get("end_seconds") is not None:
            if float(row["end_seconds"]) <= float(row["start_seconds"]):
                raise SystemExit(f"Linha {line_no}: end_seconds deve ser maior que start_seconds.")
        row.setdefault("capture_method", "source_video")
        row.setdefault("region", "unspecified")
        row.setdefault("variant", "unspecified")
        row.setdefault("reviewer_status", "not_evaluated")
        row["source_record_hash"] = hashlib.sha256(
            (row["source_url"] + "|" + row["recording_id"] + "|" +
             str(row.get("start_seconds", "")) + "|" + str(row.get("end_seconds", ""))).encode()
        ).hexdigest()
        rows.append(row)

    if len(rows) < 10:
        raise SystemExit("Corpus muito pequeno para três conjuntos; são necessários ao menos 10 segmentos.")
    # Build connected components: any shared recording/video/signer/interpreter
    # identity forces all associated segments into the same split.
    uf = UnionFind(len(rows))
    first_seen = {}
    for idx, row in enumerate(rows):
        for field in ("recording_id", "video_id", "signer_id", "interpreter_id"):
            value = normalize_id(row[field])
            if field == "interpreter_id" and value.lower() in {"", "unknown", "not_recorded", "not-recorded", "unavailable"}:
                continue
            token = field + ":" + value
            if token in first_seen:
                uf.union(idx, first_seen[token])
            else:
                first_seen[token] = idx

    components = defaultdict(list)
    for idx in range(len(rows)):
        components[uf.find(idx)].append(idx)
    groups = list(components.values())
    if len(groups) < 3:
        raise SystemExit(
            "Não há pelo menos 3 grupos independentes de identidade/gravação. "
            "Não é possível criar treino, validação e teste sem vazamento; colete mais pessoas/gravações."
        )

    total = len(rows)
    targets = {
        "train": total * args.train_ratio,
        "validation": total * args.validation_ratio,
        "test": total * (1 - args.train_ratio - args.validation_ratio),
    }
    assigned = {name: [] for name in SPLITS}
    counts = {name: 0 for name in SPLITS}
    if args.split_map:
        split_map = json.loads(Path(args.split_map).read_text(encoding="utf-8"))
        for group in groups:
            signer_splits = {split_map.get(rows[idx]["signer_id"]) for idx in group}
            signer_splits.discard(None)
            if len(signer_splits) > 1:
                raise SystemExit("split-map conflitante dentro de um componente de identidade.")
            if not signer_splits:
                raise SystemExit("split-map precisa mapear todos os signer_id presentes.")
            split = signer_splits.pop()
            if split not in SPLITS:
                raise SystemExit("split-map aceita somente train, validation ou test.")
            assigned[split].extend(group)
            counts[split] += len(group)
        if any(not assigned[name] for name in SPLITS):
            raise SystemExit("split-map precisa preencher train, validation e test.")
    else:
        rng = random.Random(args.seed)
        rng.shuffle(groups)
        ordered_groups = sorted(groups, key=len, reverse=True)
        # Seed each split with an independent component, then balance remaining groups.
        for split, group in zip(SPLITS, ordered_groups[:3]):
            assigned[split].extend(group)
            counts[split] += len(group)
        for group in ordered_groups[3:]:
            candidates = []
            for split in SPLITS:
                projected = counts[split] + len(group)
                overflow = max(0, projected - targets[split])
                deficit = max(0, targets[split] - counts[split])
                candidates.append((overflow, -deficit, counts[split] / max(targets[split], 1), split))
            split = min(candidates)[-1]
            assigned[split].extend(group)
            counts[split] += len(group)

    output = Path(args.output)
    output.mkdir(parents=True, exist_ok=True)
    for split, indices in assigned.items():
        with (output / f"{split}.jsonl").open("w", encoding="utf-8") as handle:
            for idx in sorted(indices):
                row = dict(rows[idx])
                row["split"] = split
                # Permission-pending/blocked records remain in the audit manifest,
                # but are excluded from model-ready split files.
                if row["permission_status"] == "authorized":
                    handle.write(json.dumps(row, ensure_ascii=False) + "\n")

    split_by_index = {idx: split for split, indices in assigned.items() for idx in indices}
    identity_splits = defaultdict(set)
    for idx, row in enumerate(rows):
        split = split_by_index[idx]
        for field in ("video_id", "recording_id", "signer_id", "interpreter_id"):
            value = normalize_id(row[field])
            if field == "interpreter_id" and value.lower() in {"", "unknown", "not_recorded", "not-recorded", "unavailable"}:
                continue
            identity_splits[field + ":" + value].add(split)
    leakage = {k: sorted(v) for k, v in identity_splits.items() if len(v) > 1}
    if leakage:
        raise SystemExit("Falha interna: identidade/gravação apareceu em mais de um split: " + str(list(leakage)[:5]))

    manifest = {
        "schemaVersion": 1,
        "task": "pt-BR-to-LIBRAS-gloss-and-video-corpus",
        "splitPolicy": "connected-components-by-recording-video-signer-and-known-interpreter",
        "splitMap": args.split_map or None,
        "seed": args.seed,
        "ratiosRequested": targets,
        "rows": len(rows),
        "groups": len(groups),
        "splitRowsBeforeRightsFilter": counts,
        "splitRowsAuthorized": {
            split: sum(1 for i in assigned[split] if rows[i]["permission_status"] == "authorized")
            for split in SPLITS
        },
        "rights": {
            "trainingGate": "permission_status must equal authorized",
            "pendingOrBlockedRows": "retained in audit input only; excluded from split JSONL",
            "youtube": "URL metadata alone is not permission to download, reproduce, extract frames, or train"
        },
        "humanReview": {
            "statuses": ["approved", "not_evaluated"],
            "default": "not_evaluated",
            "reviewIsOptional": True,
            "approvalDoesNotMeanUniversalOrRegionIndependentCorrectness": True
        },
        "regionalVariation": "region and variant are preserved as labels; never automatically treated as errors",
        "leakageCheck": "passed" if not leakage else "failed",
        "identityCounts": {
            split: {
                field: len({rows[i][field] for i in assigned[split]})
                for field in ("video_id", "recording_id", "signer_id", "interpreter_id")
            } for split in SPLITS
        }
    }
    (output / "dataset-manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"status": "prepared", "output": str(output), "manifest": manifest}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()

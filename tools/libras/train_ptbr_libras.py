#!/usr/bin/env python3
"""Fine-tune Portuguese -> LIBRAS glosses from a rights-cleared prepared corpus.

Preferred input: --prepared-dir produced by prepare_dataset.py. This preserves
recording/video/signer/interpreter-disjoint train/validation/test boundaries.
Legacy --csv is retained only for sentence-level split experiments and is not
identity-disjoint.
"""
import argparse
import csv
import json
import random
from pathlib import Path


def load_jsonl(path):
    return [json.loads(line) for line in Path(path).read_text(encoding="utf-8").splitlines() if line.strip()]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--prepared-dir")
    ap.add_argument("--csv", help="Legacy CSV mode; not identity-disjoint")
    ap.add_argument("--base-model", default="Helsinki-NLP/opus-mt-pt-gl")
    ap.add_argument("--output", required=True)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--epochs", type=int, default=5)
    ap.add_argument("--license", default="recorded-per-source-in-dataset-manifest")
    ap.add_argument("--dataset-id", default="pt-br-libras-corpus")
    args = ap.parse_args()
    if bool(args.prepared_dir) == bool(args.csv):
        raise SystemExit("Informe exatamente um: --prepared-dir (recomendado) ou --csv (legado).")
    try:
        from datasets import Dataset
        from transformers import (AutoTokenizer, AutoModelForSeq2SeqLM,
            Seq2SeqTrainer, Seq2SeqTrainingArguments, DataCollatorForSeq2Seq)
    except ImportError as exc:
        raise SystemExit("Dependências ausentes: instale PyTorch adequado e requirements-training.txt") from exc

    split_metadata = {}
    if args.prepared_dir:
        root = Path(args.prepared_dir)
        manifest_path = root / "dataset-manifest.json"
        if not manifest_path.is_file():
            raise SystemExit("dataset-manifest.json não encontrado no prepared-dir.")
        split_metadata = json.loads(manifest_path.read_text(encoding="utf-8"))
        if split_metadata.get("leakageCheck") != "passed":
            raise SystemExit("Manifesto não confirma separação sem vazamento.")
        splits = {name: load_jsonl(root / f"{name}.jsonl") for name in ("train", "validation", "test")}
        for name, items in splits.items():
            for item in items:
                if item.get("permission_status") != "authorized":
                    raise SystemExit(f"Registro sem autorização no split {name}; treinamento bloqueado.")
        train, validation, test = splits["train"], splits["validation"], splits["test"]
        for name, items in splits.items():
            if not items:
                raise SystemExit(f"Split {name} vazio após filtro de direitos; colete mais dados autorizados.")
        if len(train) < 20:
            raise SystemExit("Treino autorizado muito pequeno; mínimo operacional: 20 segmentos.")
        grouping = split_metadata.get("splitPolicy")
    else:
        rng = random.Random(args.seed)
        rows = []
        with open(args.csv, newline="", encoding="utf-8-sig") as handle:
            for row in csv.DictReader(handle):
                source = (row.get("pt-br") or "").strip()
                target = (row.get("libras-gloss") or "").strip()
                if source and target:
                    rows.append({"source": source, "target": target})
        if len(rows) < 100:
            raise SystemExit("Corpus insuficiente para CSV legado: mínimo operacional de 100 pares.")
        import unicodedata, re
        def source_key(value):
            value = unicodedata.normalize("NFD", value.lower())
            value = "".join(ch for ch in value if unicodedata.category(ch) != "Mn")
            return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", value, flags=re.UNICODE)).strip()
        groups = {}
        for item in rows:
            groups.setdefault(source_key(item["source"]), []).append(item)
        keys = list(groups)
        rng.shuffle(keys)
        if len(keys) < 20:
            raise SystemExit("CSV legado requer pelo menos 20 frases-fonte distintas.")
        n_test = max(1, round(len(keys) * .1))
        n_val = max(1, round(len(keys) * .1))
        test = [item for key in keys[:n_test] for item in groups[key]]
        validation = [item for key in keys[n_test:n_test+n_val] for item in groups[key]]
        train = [item for key in keys[n_test+n_val:] for item in groups[key]]
        grouping = "legacy-normalized-source-only-not-person-or-video-disjoint"

    for name, items in (("train", train), ("validation", validation), ("test", test)):
        for item in items:
            if not item.get("source") or not item.get("target"):
                raise SystemExit(f"Registro inválido no split {name}: source/target ausente.")

    tokenizer = AutoTokenizer.from_pretrained(args.base_model)
    model = AutoModelForSeq2SeqLM.from_pretrained(args.base_model)

    def encode(batch):
        inputs = tokenizer(batch["source"], max_length=256, truncation=True)
        labels = tokenizer(text_target=batch["target"], max_length=256, truncation=True)
        inputs["labels"] = labels["input_ids"]
        return inputs

    train_ds = Dataset.from_list([{"source": x["source"], "target": x["target"]} for x in train]).map(
        encode, batched=True, remove_columns=["source", "target"])
    val_ds = Dataset.from_list([{"source": x["source"], "target": x["target"]} for x in validation]).map(
        encode, batched=True, remove_columns=["source", "target"])
    output = Path(args.output)
    output.mkdir(parents=True, exist_ok=True)
    training = Seq2SeqTrainingArguments(
        output_dir=str(output / "training"), learning_rate=3e-5,
        num_train_epochs=args.epochs, per_device_train_batch_size=8,
        per_device_eval_batch_size=8, weight_decay=.01,
        evaluation_strategy="epoch", save_strategy="epoch",
        predict_with_generate=True, logging_steps=25, load_best_model_at_end=True,
        report_to=[], seed=args.seed)
    trainer = Seq2SeqTrainer(
        model=model, args=training, train_dataset=train_ds, eval_dataset=val_ds,
        tokenizer=tokenizer, data_collator=DataCollatorForSeq2Seq(tokenizer, model=model))
    trainer.train()
    model_dir = output / "checkpoint"
    trainer.save_model(str(model_dir))
    tokenizer.save_pretrained(str(model_dir))
    with (output / "heldout-test.jsonl").open("w", encoding="utf-8") as handle:
        for item in test:
            handle.write(json.dumps(item, ensure_ascii=False) + "\n")

    provenance = sorted({(x.get("source_url", ""), x.get("license", ""), x.get("source_owner", ""),
                           x.get("rights_evidence_url", ""), x.get("rights_evidence_note", ""),
                           x.get("permission_basis", ""), x.get("permission_scope", ""))
                         for x in train + validation + test})
    manifest = {
        "schemaVersion": 2, "task": "pt-BR-to-LIBRAS-gloss",
        "modelId": args.base_model + "-finetuned", "checkpointPath": "checkpoint",
        "dataset": {
            "id": args.dataset_id, "license": args.license,
            "split": {"train": len(train), "validation": len(validation), "test": len(test),
                      "grouping": grouping,
                      "sourceManifest": split_metadata.get("rows") if split_metadata else None},
            "provenance": [{"url": u, "license": lic, "owner": owner, "rightsEvidenceUrl": evidence,
                            "rightsEvidenceNote": note, "permissionBasis": basis, "permissionScope": scope}
                           for u, lic, owner, evidence, note, basis, scope in provenance]
        },
        "training": {"epochs": args.epochs, "baseModel": args.base_model},
        "evaluation": {
            "automaticMetrics": {"status": "not_computed_by_policy", "metrics": []},
            "baseModelCaveat": "Helsinki-NLP/opus-mt-pt-gl is Portuguese-to-Galician, not a pretrained LIBRAS model; this fine-tuning is experimental and cannot establish linguistic correctness.",
            "humanReview": {"status": "optional_not_evaluated", "reviewers": [],
                            "statuses": ["approved", "not_evaluated"],
                            "protocol": "tools/libras/human-review-template.csv"}
        }
    }
    (output / "model-manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"checkpoint": str(model_dir), "manifest": str(output / "model-manifest.json"),
                      "testSet": str(output / "heldout-test.jsonl"),
                      "status": "trained-not-linguistically-validated"}, ensure_ascii=False))


if __name__ == "__main__":
    main()

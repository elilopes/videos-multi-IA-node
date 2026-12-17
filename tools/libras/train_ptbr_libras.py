#!/usr/bin/env python3
"""Fine-tune a seq2seq checkpoint on an authorized pt-br/gloss CSV corpus.

CSV columns: pt-br,libras-gloss. Split is deterministic and sentence-level.
The script exports model artifacts only; it does not certify linguistic quality.
"""
import argparse
import csv
import json
import random
from pathlib import Path

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", required=True)
    ap.add_argument("--base-model", default="Helsinki-NLP/opus-mt-pt-gl")
    ap.add_argument("--output", required=True)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--epochs", type=int, default=5)
    ap.add_argument("--license", required=True)
    ap.add_argument("--dataset-id", default="pt-br2libras-gloss")
    args = ap.parse_args()
    try:
        from datasets import Dataset
        from transformers import AutoTokenizer, AutoModelForSeq2SeqLM, Seq2SeqTrainer, Seq2SeqTrainingArguments, DataCollatorForSeq2Seq
    except ImportError as exc:
        raise SystemExit("Dependências ausentes: pip install torch transformers datasets sentencepiece accelerate") from exc
    random.seed(args.seed)
    rows=[]
    with open(args.csv, newline="", encoding="utf-8-sig") as handle:
        reader=csv.DictReader(handle)
        for row in reader:
            source=(row.get("pt-br") or "").strip()
            target=(row.get("libras-gloss") or "").strip()
            if source and target:
                rows.append({"source":source,"target":target})
    if len(rows)<100:
        raise SystemExit("Corpus insuficiente para treinamento: mínimo operacional de 100 pares.")
    random.shuffle(rows)
    n=len(rows); n_test=max(1,round(n*.10)); n_val=max(1,round(n*.10))
    test=rows[:n_test]; validation=rows[n_test:n_test+n_val]; train=rows[n_test+n_val:]
    tokenizer=AutoTokenizer.from_pretrained(args.base_model)
    model=AutoModelForSeq2SeqLM.from_pretrained(args.base_model)
    def encode(batch):
        x=tokenizer(batch["source"],max_length=256,truncation=True)
        y=tokenizer(text_target=batch["target"],max_length=256,truncation=True)
        x["labels"]=y["input_ids"]
        return x
    train_ds=Dataset.from_list(train).map(encode,batched=True,remove_columns=["source","target"])
    val_ds=Dataset.from_list(validation).map(encode,batched=True,remove_columns=["source","target"])
    output=Path(args.output); output.mkdir(parents=True,exist_ok=True)
    training=Seq2SeqTrainingArguments(output_dir=str(output/"training"),learning_rate=3e-5,num_train_epochs=args.epochs,per_device_train_batch_size=8,per_device_eval_batch_size=8,weight_decay=.01,evaluation_strategy="epoch",save_strategy="epoch",predict_with_generate=True,logging_steps=25,load_best_model_at_end=True,report_to=[],seed=args.seed)
    trainer=Seq2SeqTrainer(model=model,args=training,train_dataset=train_ds,eval_dataset=val_ds,tokenizer=tokenizer,data_collator=DataCollatorForSeq2Seq(tokenizer,model=model))
    trainer.train()
    model_dir=output/"checkpoint"; trainer.save_model(str(model_dir)); tokenizer.save_pretrained(str(model_dir))
    # A held-out test split is saved for a separate, auditable evaluation pass.
    with open(output/"heldout-test.jsonl","w",encoding="utf-8") as out:
        for item in test: out.write(json.dumps(item,ensure_ascii=False)+"\n")
    manifest={"schemaVersion":1,"task":"pt-BR-to-LIBRAS-gloss","modelId":args.base_model+"-finetuned","checkpointPath":"checkpoint","dataset":{"id":args.dataset_id,"license":args.license,"rows":n,"split":{"train":len(train),"validation":len(validation),"test":len(test)},"seed":args.seed},"training":{"epochs":args.epochs,"baseModel":args.base_model},"evaluation":{"automaticMetrics":{"status":"pending","metrics":["sacreBLEU","chrF"]},"humanReview":{"approved":False,"reviewers":[],"protocol":"tools/libras/human-review-template.csv"}}}
    (output/"model-manifest.json").write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding="utf-8")
    print(json.dumps({"checkpoint":str(model_dir),"manifest":str(output/"model-manifest.json"),"testSet":str(output/"heldout-test.jsonl"),"status":"trained-not-linguistically-validated"},ensure_ascii=False))

if __name__=="__main__":
    main()

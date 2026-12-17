#!/usr/bin/env python3
"""Fine-tune mT5-small for Portuguese -> LIBRAS gloss using an explicit split CSV.

CSV columns: pt-br,libras-gloss,split
split must be train, validation, or test. Do not randomly split clips from the
same signer across partitions; construct the split by signer/session beforehand.
"""
import argparse, csv, hashlib, json, os, random
from pathlib import Path
import torch
from torch.utils.data import Dataset
from sacrebleu.metrics import BLEU, CHRF
from transformers import (AutoTokenizer, AutoModelForSeq2SeqLM,
                          DataCollatorForSeq2Seq, Seq2SeqTrainer,
                          Seq2SeqTrainingArguments)

PREFIX = "translate Portuguese to LIBRAS gloss: "

class ParallelDataset(Dataset):
    def __init__(self, rows, tokenizer, max_source=256, max_target=256):
        self.items=[]
        for row in rows:
            source=PREFIX+row["pt-br"].strip()
            target=row["libras-gloss"].strip()
            x=tokenizer(source,max_length=max_source,truncation=True)
            y=tokenizer(text_target=target,max_length=max_target,truncation=True)
            self.items.append({"input_ids":x["input_ids"],"attention_mask":x["attention_mask"],"labels":y["input_ids"]})
    def __len__(self): return len(self.items)
    def __getitem__(self,index): return self.items[index]

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--dataset",required=True)
    ap.add_argument("--output",default="models/libras-neural")
    ap.add_argument("--base-model",default="models/libras-neural/base-model")
    ap.add_argument("--epochs",type=int,default=8)
    ap.add_argument("--batch-size",type=int,default=2)
    ap.add_argument("--learning-rate",type=float,default=3e-5)
    ap.add_argument("--seed",type=int,default=42)
    args=ap.parse_args()
    random.seed(args.seed);torch.manual_seed(args.seed)
    source=Path(args.dataset);raw=source.read_bytes()
    rows=list(csv.DictReader(raw.decode("utf-8-sig").splitlines()))
    required={"pt-br","libras-gloss","split","signer_id"}
    if not rows or not required.issubset(set(rows[0].keys())):
        raise SystemExit("CSV deve conter as colunas pt-br,libras-gloss,split,signer_id.")
    splits={name:[] for name in ("train","validation","test")}
    signer_splits={}
    for i,row in enumerate(rows,2):
        split=(row.get("split") or "").strip().lower()
        if split not in splits: raise SystemExit(f"Linha {i}: split deve ser train, validation ou test.")
        if not (row.get("pt-br") or "").strip() or not (row.get("libras-gloss") or "").strip() or not (row.get("signer_id") or "").strip():
            raise SystemExit(f"Linha {i}: texto, glosa e signer_id pseudônimo são obrigatórios.")
        signer=row["signer_id"].strip()
        signer_splits.setdefault(signer,set()).add(split)
        splits[split].append(row)
    leaked=[signer for signer,partitions in signer_splits.items() if len(partitions)>1]
    if leaked: raise SystemExit("Vazamento de identidade: signer_id aparece em mais de um split: "+", ".join(leaked[:10]))
    if any(not splits[s] for s in splits):
        raise SystemExit("Forneça exemplos separados nos três conjuntos: train, validation e test.")
    if len(splits["train"])<10: raise SystemExit("O treino requer ao menos 10 pares para iniciar o ajuste.")
    out=Path(args.output).resolve();checkpoint=out/"checkpoint";checkpoint.mkdir(parents=True,exist_ok=True)
    tokenizer=AutoTokenizer.from_pretrained(args.base_model)
    model=AutoModelForSeq2SeqLM.from_pretrained(args.base_model)
    datasets={s:ParallelDataset(items,tokenizer) for s,items in splits.items()}
    collator=DataCollatorForSeq2Seq(tokenizer=tokenizer,model=model,padding=True)
    training_args=Seq2SeqTrainingArguments(
        output_dir=str(out/"training-runs"),num_train_epochs=args.epochs,
        per_device_train_batch_size=args.batch_size,per_device_eval_batch_size=args.batch_size,
        learning_rate=args.learning_rate,weight_decay=0.01,
        evaluation_strategy="epoch",save_strategy="epoch",logging_strategy="steps",
        logging_steps=10,load_best_model_at_end=True,metric_for_best_model="eval_loss",
        greater_is_better=False,predict_with_generate=True,generation_max_length=256,fp16=torch.cuda.is_available(),
        report_to=[],save_total_limit=2,seed=args.seed)
    trainer=Seq2SeqTrainer(model=model,args=training_args,train_dataset=datasets["train"],
        eval_dataset=datasets["validation"],data_collator=collator,tokenizer=tokenizer)
    trainer.train()
    prediction=trainer.predict(datasets["test"],metric_key_prefix="test")
    generated=prediction.predictions[0] if isinstance(prediction.predictions,tuple) else prediction.predictions
    generated=generated.tolist()
    labels=prediction.label_ids.tolist()
    labels=[[token if token!=-100 else tokenizer.pad_token_id for token in row] for row in labels]
    hypotheses=tokenizer.batch_decode(generated,skip_special_tokens=True)
    references=tokenizer.batch_decode(labels,skip_special_tokens=True)
    metrics={"testLoss":prediction.metrics.get("test_loss"),"sacreBLEU":BLEU().corpus_score(hypotheses,[references]).score,"chrF":CHRF().corpus_score(hypotheses,[references]).score}
    trainer.save_model(str(checkpoint));tokenizer.save_pretrained(str(checkpoint))
    manifest={
      "schemaVersion":1,"task":"pt-BR-to-LIBRAS-gloss","checkpointPath":"checkpoint",
      "modelId":"multiai-mt5-small-ptbr-libras-gloss","baseModel":args.base_model,
      "baseModelLicense":"Apache-2.0","dataset":{"id":"user-reviewed-ptbr-libras-parallel-corpus","source":"user-provided and linguistically reviewed parallel corpus","sha256":hashlib.sha256(raw).hexdigest(),"counts":{k:len(v) for k,v in splits.items()},"uniqueSigners":{k:len({row["signer_id"].strip() for row in v}) for k,v in splits.items()},"uniqueSigners":{k:len({row["signer_id"].strip() for row in v}) for k,v in splits.items()}},
      "training":{"epochs":args.epochs,"batchSize":args.batch_size,"learningRate":args.learning_rate,"seed":args.seed},
      "evaluation":{"testLoss":metrics.get("testLoss"),"automaticMetrics":{"status":"reported","sacreBLEU":metrics.get("sacreBLEU"),"chrF":metrics.get("chrF"),"testSamples":len(splits["test"])},"humanReview":{"status":"not_evaluated","approved":False,"note":"A avaliação automática não substitui validação linguística por pessoas surdas nativas e profissionais fluentes em Libras."}},
      "inference":{"prefix":PREFIX,"maxInputTokens":512,"maxNewTokens":256},
      "limitations":["Gera glosas textuais, não parâmetros MMS nem animações.","Requer corpus paralelo de português brasileiro e glosa Libras.","Não usar em produção antes de avaliação com conjunto de teste reservado e revisão linguística independente."]
    }
    (out/"model-manifest.json").write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding="utf-8")
    print(json.dumps({"status":"trained-awaiting-linguistic-review","output":str(out),"manifest":manifest},ensure_ascii=False,indent=2))

if __name__=="__main__": main()

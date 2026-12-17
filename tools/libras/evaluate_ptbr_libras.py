#!/usr/bin/env python3
"""Evaluate a fine-tuned Portuguese->LIBRAS gloss checkpoint on held-out JSONL."""
import argparse, json
from pathlib import Path

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--test",required=True)
    ap.add_argument("--checkpoint",required=True)
    ap.add_argument("--output",default="evaluation-metrics.json")
    args=ap.parse_args()
    try:
        import sacrebleu
        from transformers import AutoTokenizer,AutoModelForSeq2SeqLM
        import torch
    except ImportError as exc:
        raise SystemExit("Instale sacrebleu, torch e transformers.") from exc
    rows=[json.loads(x) for x in Path(args.test).read_text(encoding="utf-8").splitlines() if x.strip()]
    tokenizer=AutoTokenizer.from_pretrained(args.checkpoint,local_files_only=True)
    model=AutoModelForSeq2SeqLM.from_pretrained(args.checkpoint,local_files_only=True)
    model.eval(); predictions=[]; references=[]
    for row in rows:
        inputs=tokenizer(row["source"],return_tensors="pt",truncation=True,max_length=256)
        with torch.no_grad(): output=model.generate(**inputs,num_beams=4,max_new_tokens=256)
        predictions.append(tokenizer.decode(output[0],skip_special_tokens=True).strip())
        references.append(row["target"])
    bleu=sacrebleu.corpus_bleu(predictions,[references])
    chrf=sacrebleu.corpus_chrf(predictions,[references])
    result={"testSamples":len(rows),"sacreBLEU":round(float(bleu.score),4),"chrF":round(float(chrf.score),4),"checkpoint":str(args.checkpoint),"status":"automatic-metrics-only-human-review-required"}
    Path(args.output).write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding="utf-8")
    print(json.dumps(result,ensure_ascii=False))
if __name__=="__main__": main()

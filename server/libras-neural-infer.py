#!/usr/bin/env python3
"""Local-only inference for a reviewed Portuguese -> LIBRAS gloss checkpoint."""
import argparse
import json
import sys

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--checkpoint", required=True)
    args = parser.parse_args()
    payload = json.load(sys.stdin)
    text = str(payload.get("text", "")).strip()
    if not text:
        raise ValueError("Texto vazio")
    try:
        from transformers import AutoTokenizer, AutoModelForSeq2SeqLM
    except ImportError as exc:
        raise RuntimeError("Instale transformers, torch e sentencepiece no ambiente Python do runtime LIBRAS.") from exc
    tokenizer = AutoTokenizer.from_pretrained(args.checkpoint, local_files_only=True)
    model = AutoModelForSeq2SeqLM.from_pretrained(args.checkpoint, local_files_only=True)
    inputs = tokenizer("translate Portuguese to LIBRAS gloss: " + text, return_tensors="pt", truncation=True, max_length=512)
    output = model.generate(**inputs, num_beams=4, max_new_tokens=256)
    gloss = tokenizer.decode(output[0], skip_special_tokens=True).strip()
    if not gloss:
        raise RuntimeError("O checkpoint retornou glosa vazia.")
    json.dump({"segments": [{"sourceText": text, "gloss": gloss, "start": 0, "end": 0}]}, sys.stdout, ensure_ascii=False)

if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)

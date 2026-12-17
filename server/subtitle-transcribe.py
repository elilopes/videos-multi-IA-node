import argparse
import json
import os
from pathlib import Path

def stamp(seconds, separator=","):
    value = max(0.0, float(seconds or 0))
    hours = int(value // 3600)
    minutes = int((value % 3600) // 60)
    whole = int(value % 60)
    millis = int(round((value - int(value)) * 1000))
    if millis == 1000:
        whole += 1
        millis = 0
    return f"{hours:02d}:{minutes:02d}:{whole:02d}{separator}{millis:03d}"

def ass_stamp(seconds):
    value = max(0.0, float(seconds or 0))
    hours = int(value // 3600)
    minutes = int((value % 3600) // 60)
    return f"{hours}:{minutes:02d}:{value % 60:05.2f}"

def clean(text):
    return str(text or "").replace("\r", " ").strip()

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--language", default="auto")
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--word-timestamps", default="true")
    args = parser.parse_args()

    from faster_whisper import WhisperModel

    os.makedirs(args.output_dir, exist_ok=True)
    model = WhisperModel(args.model, device="auto", compute_type="default")
    language = None if args.language == "auto" else args.language
    segments, info = model.transcribe(
        args.input,
        language=language,
        beam_size=5,
        vad_filter=True,
        word_timestamps=args.word_timestamps == "true",
    )
    rows = []
    for segment in segments:
        words = []
        for word in (segment.words or []):
            words.append({
                "start": float(word.start),
                "end": float(word.end),
                "text": clean(word.word),
                "probability": float(word.probability) if word.probability is not None else None,
            })
        rows.append({
            "start": float(segment.start),
            "end": float(segment.end),
            "text": clean(segment.text),
            "words": words,
        })

    srt = []
    vtt = ["WEBVTT", ""]
    ass = [
        "[Script Info]", "ScriptType: v4.00+", "WrapStyle: 2", "ScaledBorderAndShadow: yes", "",
        "[V4+ Styles]", "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        "Style: Default,Arial,44,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,0,2,40,40,50,1", "",
        "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
    ]
    for index, row in enumerate(rows, 1):
        text = row["text"]
        srt.extend([str(index), f'{stamp(row["start"])} --> {stamp(row["end"])}', text, ""])
        vtt.extend([f'{stamp(row["start"], ".")} --> {stamp(row["end"], ".")}', text, ""])
        ass_text = text.replace("\n", "\\N").replace("{", "\\{").replace("}", "\\}")
        ass.append(f'Dialogue: 0,{ass_stamp(row["start"])},{ass_stamp(row["end"])},Default,,0,0,0,,{ass_text}')

    out = Path(args.output_dir)
    (out / "captions.srt").write_text("\n".join(srt), encoding="utf-8")
    (out / "captions.vtt").write_text("\n".join(vtt), encoding="utf-8")
    (out / "captions.ass").write_text("\n".join(ass) + "\n", encoding="utf-8")
    payload = {
        "language": info.language,
        "language_probability": float(info.language_probability),
        "duration": float(info.duration),
        "model": args.model,
        "segments": rows,
    }
    (out / "captions.json").write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({
        "language": info.language,
        "duration": float(info.duration),
        "segments": len(rows),
        "model": args.model,
    }, ensure_ascii=False))

if __name__ == "__main__":
    main()

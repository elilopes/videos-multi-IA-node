#!/usr/bin/env python3
"""Smoke tests for identity-disjoint LIBRAS dataset preparation."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("prepare_dataset.py")


class PrepareDatasetTests(unittest.TestCase):
    def test_identity_components_stay_together_and_pending_rights_are_excluded(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / "input.jsonl"
            rows = []
            # Four disconnected groups; each has several clips from the same signer/interpreter.
            for group in range(4):
                for clip in range(3):
                    rows.append({
                        "source": f"frase {group} exemplo {clip}",
                        "target": f"GLOSA_{group}_{clip}",
                        "recording_id": f"rec-{group}",
                        "video_id": f"video-{group}",
                        "signer_id": f"signer-{group}",
                        "interpreter_id": f"interpreter-{group}",
                        "source_url": f"https://example.org/{group}",
                        "source_title": f"Fonte {group}",
                        "source_owner": "Titular autorizado",
                        "license": "CC0-1.0",
                        "rights_evidence_url": f"https://example.org/rights/{group}",
                        "permission_status": "authorized",
                        "region": "Sudeste",
                        "variant": "variante local",
                        "reviewer_status": "not_evaluated"
                    })
            rows[-1]["permission_status"] = "permission_pending"
            source.write_text("\\n".join(json.dumps(x, ensure_ascii=False) for x in rows) + "\\n", encoding="utf-8")
            out = root / "prepared"
            subprocess.run([sys.executable, str(SCRIPT), "--input", str(source), "--output", str(out)], check=True, capture_output=True, text=True)
            manifest = json.loads((out / "dataset-manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["leakageCheck"], "passed")
            identity_to_split = {}
            for split in ("train", "validation", "test"):
                items = [json.loads(x) for x in (out / f"{split}.jsonl").read_text(encoding="utf-8").splitlines() if x.strip()]
                for item in items:
                    self.assertEqual(item["permission_status"], "authorized")
                    for field in ("video_id", "recording_id", "signer_id", "interpreter_id"):
                        previous = identity_to_split.setdefault((field, item[field]), split)
                        self.assertEqual(previous, split)
            self.assertEqual(sum(manifest["splitRowsAuthorized"].values()), 11)


if __name__ == "__main__":
    unittest.main()

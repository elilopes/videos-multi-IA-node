"""Fail-closed bridge placeholder for a separately installed MMS-Player.

The public MMS-Player is a research prototype and does not expose a stable CLI
contract that can safely be assumed here. This bridge refuses to render until
an explicitly configured, audited adapter module is installed.
"""
import argparse
import importlib
import json
import os
import sys

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--job",required=True)
    args,_=parser.parse_known_args()
    with open(args.job,encoding="utf-8") as handle:
        job=json.load(handle)
    module_name=job.get("adapterCommand","").strip()
    if not module_name or not module_name.replace("_","").replace(".","").isalnum():
        raise RuntimeError("Configure um módulo Python MMS-Player auditado em MULTIAI_MMS_BLENDER_ADAPTER.")
    adapter=importlib.import_module(module_name)
    render=getattr(adapter,"render_mms_sequence",None)
    if not callable(render):
        raise RuntimeError("O adapter deve exportar render_mms_sequence(job).")
    render(job)
    if not os.path.isfile(job["outputPath"]):
        raise RuntimeError("Adapter não criou outputPath.")
    print("MMS_RENDER_OK")

if __name__=="__main__":
    try: main()
    except Exception as exc:
        print(str(exc),file=sys.stderr)
        sys.exit(2)

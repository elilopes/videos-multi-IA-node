#!/usr/bin/env python3
"""Inspect a GLB/GLTF avatar rig with Blender and report LIBRAS retarget readiness.

This is a structural preflight, not proof of linguistic or animation quality.
"""
import argparse
import json
import re
import sys
from pathlib import Path

def norm(value):
    return re.sub(r"[^a-z0-9]", "", value.lower())

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--input",required=True)
    parser.add_argument("--output",required=True)
    args=parser.parse_args()
    import bpy
    source=Path(args.input).resolve()
    if not source.is_file():
        raise RuntimeError("Arquivo GLB/GLTF não encontrado")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if source.suffix.lower()==".glb":
        bpy.ops.import_scene.gltf(filepath=str(source))
    elif source.suffix.lower()==".gltf":
        bpy.ops.import_scene.gltf(filepath=str(source))
    else:
        raise RuntimeError("Formato esperado: .glb ou .gltf")
    armatures=[obj for obj in bpy.context.scene.objects if obj.type=="ARMATURE"]
    if not armatures:
        raise RuntimeError("Nenhum armature encontrado no avatar")
    armature=max(armatures,key=lambda item:len(item.data.bones))
    bones=[bone.name for bone in armature.data.bones]
    normalized={norm(name):name for name in bones}
    def find_any(tokens):
        return [original for key,original in normalized.items() if any(token in key for token in tokens)]
    fingers=find_any(["thumb","index","middle","ring","pinky","little","pollex","digit"])
    wrists=find_any(["wrist","hand"])
    elbows=find_any(["elbow","forearm"])
    shoulders=find_any(["shoulder","clavicle"])
    torso=find_any(["spine","chest","neck","head"])
    facial=set()
    for obj in bpy.context.scene.objects:
        if obj.type=="MESH" and obj.data.shape_keys:
            facial.update(block.name for block in obj.data.shape_keys.key_blocks if block.name!="Basis")
    face_tokens=("brow","eye","gaze","look","mouth","jaw","cheek","blink","smile","frown")
    face_targets=[name for name in facial if any(token in norm(name) for token in face_tokens)]
    checks={
      "shoulders":bool(shoulders),
      "elbows":bool(elbows),
      "wristsHands":bool(wrists),
      "articulatedFingers":len(fingers)>=10,
      "headNeckTorso":len(torso)>=2,
      "facialBlendShapes":len(face_targets)>=4
    }
    score=sum(checks.values())
    state="compatible-candidate" if score==len(checks) else "partial" if score>=4 else "incompatible"
    report={"schemaVersion":1,"sourceFile":source.name,"armature":armature.name,"boneCount":len(bones),"bones":bones,"checks":checks,"score":score,"maxScore":len(checks),"fingerBones":fingers,"shoulderBones":shoulders,"elbowBones":elbows,"wristHandBones":wrists,"torsoHeadBones":torso,"facialBlendShapes":face_targets,"animicsRetargeting":"requires-explicit-bone-and-morph-target-mapping","mmsPreview":"requires-bone-name/axis mapping; preview JSON is not automatically retargeted","status":state}
    Path(args.output).write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding="utf-8")
    print(json.dumps(report,ensure_ascii=False))
if __name__=="__main__":
    try: main()
    except Exception as exc:
        print(str(exc),file=sys.stderr)
        sys.exit(2)

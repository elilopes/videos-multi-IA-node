#!/usr/bin/env python3
"""Apply MultiAI LIBRAS rig-editor keyframes to a GLB avatar using Blender."""
import argparse, json, math, sys
from pathlib import Path

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--avatar",required=True)
    parser.add_argument("--animation",required=True)
    parser.add_argument("--output",required=True)
    args=parser.parse_args()
    avatar=Path(args.avatar).resolve(); animation_file=Path(args.animation).resolve(); output=Path(args.output).resolve()
    if not avatar.is_file() or not animation_file.is_file():
        raise RuntimeError("Avatar GLB e arquivo JSON de animação são obrigatórios.")
    data=json.loads(animation_file.read_text(encoding="utf-8"))
    if data.get("schemaVersion") != 1: raise RuntimeError("Versão de schema não suportada.")
    import bpy
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(avatar))
    armatures=[obj for obj in bpy.context.scene.objects if obj.type=="ARMATURE"]
    if not armatures: raise RuntimeError("Nenhum armature encontrado no avatar.")
    armature=max(armatures,key=lambda obj:len(obj.data.bones))
    mapping=data.get("rig",{}).get("boneMap",{}); keys=data.get("keyframes",[])
    if not keys: raise RuntimeError("O JSON não contém keyframes.")
    missing=[]; scene=bpy.context.scene; scene.render.fps=30
    scene.frame_start=min(int(k["frame"]) for k in keys); scene.frame_end=max(int(k["frame"]) for k in keys)
    for key in keys:
        semantic=str(key.get("bone","")); bone_name=str(mapping.get(semantic,"")).strip()
        if not bone_name or bone_name not in armature.pose.bones:
            missing.append({"semantic":semantic,"bone":bone_name,"frame":key.get("frame")}); continue
        pose=armature.pose.bones[bone_name]; pose.rotation_mode="XYZ"; frame=int(key["frame"])
        pose.location=(float(key.get("x",0)),float(key.get("y",0)),float(key.get("z",0)))
        pose.rotation_euler=tuple(math.radians(float(key.get(axis,0))) for axis in ("rx","ry","rz"))
        pose.keyframe_insert(data_path="location",frame=frame,group=bone_name)
        pose.keyframe_insert(data_path="rotation_euler",frame=frame,group=bone_name)
        morphs=key.get("morphs") or {}
        if isinstance(morphs,dict) and morphs:
            for obj in bpy.context.scene.objects:
                if obj.type=="MESH" and obj.data.shape_keys:
                    for morph_name, morph_val in morphs.items():
                        block=obj.data.shape_keys.key_blocks.get(str(morph_name))
                        if block is not None:
                            block.value=float(morph_val)
                            block.keyframe_insert(data_path="value",frame=frame)
    if missing: raise RuntimeError("Mapeamento incompleto ou ossos inexistentes: "+json.dumps(missing,ensure_ascii=False))
    if armature.animation_data and armature.animation_data.action: armature.animation_data.action.name="MultiAI_LIBRAS_Sequence"
    scene.frame_set(scene.frame_start); output.parent.mkdir(parents=True,exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(output),export_format="GLB",export_animations=True,export_skins=True,export_morph=True,export_apply=False)
    print(json.dumps({"status":"exported","output":str(output),"armature":armature.name,"keyframes":len(keys),"frameStart":scene.frame_start,"frameEnd":scene.frame_end,"fps":scene.render.fps},ensure_ascii=False))

if __name__=="__main__":
    try: main()
    except Exception as exc: print(str(exc),file=sys.stderr); sys.exit(2)

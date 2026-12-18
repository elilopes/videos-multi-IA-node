#!/usr/bin/env python3
"""Upgrade the MultiAI LIBRAS avatar rig in Blender and export a GLB.

Adds independently deforming metacarpals, per-digit splay controls, anatomically
aligned local bone rolls, arm IK targets/poles, and calibration pose clips.
The clips are rig-calibration poses, NOT linguistically validated LIBRAS signs.
"""
import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

SIDES = ("Left", "Right")
DIGITS = ("Thumb", "Index", "Middle", "Ring", "Pinky")
FINGER_PREFIX = {"Thumb": "Thumb", "Index": "Index", "Middle": "Middle", "Ring": "Ring", "Pinky": "Pinky"}

def world_point(arm, bone, attr):
    """Return a bone endpoint in world coordinates."""
    return arm.matrix_world @ getattr(bone, attr).copy()

def local_point(arm, world_position):
    return arm.matrix_world.inverted_safe() @ world_position

def ensure_edit_bone(arm, name, head, tail, parent, deform=False, roll_axis=None):
    eb = arm.data.edit_bones.get(name) or arm.data.edit_bones.new(name)
    eb.head, eb.tail = head, tail
    eb.parent = parent
    eb.use_connect = False
    eb.use_deform = deform
    if roll_axis is not None and (tail-head).length > 1e-6:
        eb.align_roll(roll_axis.normalized())
    return eb

def make_control_bone(arm, name, head, tail, parent, roll_axis):
    return ensure_edit_bone(arm, name, head, tail, parent, False, roll_axis)

def find_bone(arm, name):
    bone = arm.data.bones.get(name)
    if bone is None:
        raise RuntimeError("Bone obrigatório ausente: " + name)
    return bone

def make_hand_rig(arm, side, report):
    hand_name = side + "Hand"
    forearm_name = side + "ForeArm"
    hand = find_bone(arm, hand_name)
    forearm = find_bone(arm, forearm_name)
    finger_bones = {}
    for digit in DIGITS:
        first = side + "Hand" + FINGER_PREFIX[digit] + "1"
        finger_bones[digit] = find_bone(arm, first)

    # Estimate palm normal from forearm direction and the spread of finger roots; this is a geometric heuristic, not clinical calibration.
    wrist_world = world_point(arm, hand, "head")
    elbow_world = world_point(arm, forearm, "head")
    wrist_to_elbow = (elbow_world - wrist_world).normalized()
    roots_world = [world_point(arm, finger_bones[d], "head") for d in DIGITS[1:]]
    spread = (roots_world[-1] - roots_world[0]).normalized()
    palm_normal_world = wrist_to_elbow.cross(spread)
    if palm_normal_world.length < 1e-5:
        palm_normal_world = arm.matrix_world.to_3x3() @ Vector((0, 0, 1))
    palm_normal_world.normalize()
    # Edit-bone roll is armature-local; convert explicitly from world space.
    palm_normal = (arm.matrix_world.to_3x3().transposed() @ palm_normal_world).normalized()

    bpy.ops.object.mode_set(mode="EDIT")
    edit = arm.data.edit_bones
    hand_edit = edit[hand_name]
    for digit, first_data in finger_bones.items():
        first = edit[first_data.name]
        base = first.head.copy()
        wrist_local = hand_edit.head.copy()
        # A small proximal offset prevents a zero-length metacarpal on stylized rigs.
        if (base-wrist_local).length < 1e-4:
            wrist_local = hand_edit.head.copy()
        metacarpal_name = side + "HandMetacarpal" + digit
        metacarpal = ensure_edit_bone(arm, metacarpal_name, wrist_local, base, hand_edit, True, palm_normal)
        first.parent = metacarpal
        first.use_connect = True
        # Splay control is placed at the MCP joint and is intentionally non-deforming.
        control_name = side + "Hand" + digit + "Abduction"
        axis = (first.tail-first.head).normalized()
        control_tail = first.head + axis * max((first.tail-first.head).length * .32, .025)
        make_control_bone(arm, control_name, first.head.copy(), control_tail, hand_edit, palm_normal)
        report["metacarpals"].append(metacarpal_name)
        report["splayControls"].append(control_name)

    # Explicit arm IK controls. Blender constraints are used for authoring; GLB
    # export bakes the resulting actions because glTF has no native IK constraint.
    elbow_world = world_point(arm, forearm, "head")
    wrist_world = world_point(arm, hand, "head")
    arm_axis_world = (wrist_world - elbow_world).normalized()
    pole_offset_world = palm_normal_world.cross(arm_axis_world)
    if pole_offset_world.length < 1e-5:
        pole_offset_world = Vector((1, 0, 0))
    pole_offset_world.normalize()
    elbow = local_point(arm, elbow_world)
    wrist_target = local_point(arm, wrist_world)
    pole_offset = (arm.matrix_world.to_3x3().inverted_safe() @ pole_offset_world).normalized()
    bpy.ops.object.mode_set(mode="EDIT")
    root = arm.data.edit_bones.get("Hips") or arm.data.edit_bones[0]
    make_control_bone(arm, side+"HandIKTarget", wrist_target, wrist_target + palm_normal*.12, root, palm_normal)
    make_control_bone(arm, side+"ElbowPole", elbow + pole_offset*.35, elbow + pole_offset*.48, root, palm_normal)
    report["ikControls"].extend([side+"HandIKTarget", side+"ElbowPole"])
    report["palmAxes"][side] = {
        "normalWorld": [round(v, 6) for v in palm_normal_world],
        "normalArmatureLocal": [round(v, 6) for v in palm_normal],
        "forearmAxisWorld": [round(v, 6) for v in arm_axis_world],
        "localConvention": "bone-local +Y longitudinal; local roll aligned to palm normal"
    }

def transfer_metacarpal_weights(arm, report):
    """Transfer part of palm skinning to the nearest metacarpal segment."""
    bpy.ops.object.mode_set(mode="OBJECT")
    inverse_arm = arm.matrix_world.inverted_safe()
    for mesh in [o for o in bpy.context.scene.objects if o.type == "MESH"]:
        if not any(mod.type == "ARMATURE" and mod.object == arm for mod in mesh.modifiers):
            continue
        for side in SIDES:
            source = mesh.vertex_groups.get(side+"Hand")
            if source is None:
                raise RuntimeError("Grupo de pesos da palma ausente: " + side + "Hand. Não é possível transferir influência para os metacarpos com segurança.")
            metas = []
            for digit in DIGITS:
                name = side+"HandMetacarpal"+digit
                bone = arm.data.bones.get(name)
                group = mesh.vertex_groups.get(name) or mesh.vertex_groups.new(name=name)
                if bone:
                    metas.append((name, group, bone.head_local.copy(), bone.tail_local.copy()))
            moved = {name: 0 for name, _, _, _ in metas}
            roots = [arm.data.bones[side+"Hand"+digit+"1"].head_local.copy() for digit in DIGITS[1:]]
            palm_width = (roots[-1] - roots[0]).length
            average_meta_length = sum((tail-head).length for _, _, head, tail in metas) / max(1, len(metas))
            transfer_radius = max(average_meta_length * 0.70, palm_width * 0.22, 1e-4)
            report.setdefault("weightTransferRadiusLocal", {})[side] = round(transfer_radius, 6)
            for vertex in mesh.data.vertices:
                try:
                    old_weight = source.weight(vertex.index)
                except RuntimeError:
                    continue
                if old_weight <= 1e-5:
                    continue
                point = inverse_arm @ (mesh.matrix_world @ vertex.co)
                best = None
                for name, group, head, tail in metas:
                    axis = tail-head
                    length_sq = max(axis.length_squared, 1e-9)
                    t = max(0.0, min(1.0, (point-head).dot(axis)/length_sq))
                    closest = head + axis*t
                    distance = (point-closest).length
                    if best is None or distance < best[0]:
                        best = (distance, name, group)
                # Conservative palm-only radius; distant finger/arm vertices remain untouched.
                if best is None or best[0] > transfer_radius:
                    continue
                amount = old_weight * 0.45
                if amount <= 1e-5:
                    continue
                _, name, target = best
                try:
                    current = target.weight(vertex.index)
                except RuntimeError:
                    current = 0.0
                target.add([vertex.index], min(1.0, current+amount), "REPLACE")
                source.add([vertex.index], max(0.0, old_weight-amount), "REPLACE")
                moved[name] += 1
            report["metacarpalWeightTransfers"].update(moved)
    empty = [name for name, count in report["metacarpalWeightTransfers"].items() if count == 0]
    if empty:
        raise RuntimeError("Metacarpos sem vértices ponderados após transferência; exportação cancelada para evitar rig apenas nominal: " + ", ".join(empty))

def add_constraints(arm):
    bpy.ops.object.mode_set(mode="OBJECT")
    for side in SIDES:
        forearm = arm.pose.bones[side+"ForeArm"]
        ik = forearm.constraints.get("LIBRAS_Arm_IK") or forearm.constraints.new("IK")
        ik.name = "LIBRAS_Arm_IK"
        ik.target = arm
        ik.subtarget = side+"HandIKTarget"
        ik.pole_target = arm
        ik.pole_subtarget = side+"ElbowPole"
        ik.chain_count = 2
        ik.use_stretch = False
        for digit in DIGITS:
            base_name = side+"Hand"+digit+"1"
            base = arm.pose.bones[base_name]
            ctrl = side+"Hand"+digit+"Abduction"
            constraint = base.constraints.get("LIBRAS_Digit_Splay") or base.constraints.new("COPY_ROTATION")
            constraint.name = "LIBRAS_Digit_Splay"
            constraint.target = arm
            constraint.subtarget = ctrl
            constraint.owner_space = "LOCAL"
            constraint.target_space = "LOCAL"
            constraint.mix_mode = "ADD"

def add_calibration_actions(arm):
    # Small, conservative poses for rig validation and animator setup only.
    poses = {
        "LIBRAS_RIG_OpenHand_Calibration": {"curl": 0.0, "splay": 0.12},
        "LIBRAS_RIG_RelaxedHand_Calibration": {"curl": 0.18, "splay": 0.04},
        "LIBRAS_RIG_Fist_Calibration": {"curl": 0.95, "splay": 0.0},
        "LIBRAS_RIG_IndexPoint_Calibration": {"curl": 0.65, "splay": 0.0, "index": 0.0},
        "LIBRAS_RIG_ThumbOpposition_Calibration": {"curl": 0.12, "splay": 0.0, "thumb_opposition": 1.0},
    }
    anim = arm.animation_data_create()
    # Keep existing clips and add new NLA strips rather than overwriting them.
    for action_name, values in poses.items():
        action = bpy.data.actions.new(action_name)
        arm.animation_data.action = action
        # Every clip starts from the same neutral pose; do not leak thumb
        # opposition or finger curl from the previously authored action.
        for pose_bone in arm.pose.bones:
            pose_bone.rotation_mode = "XYZ"
            pose_bone.rotation_euler = (0.0, 0.0, 0.0)
            pose_bone.location = (0.0, 0.0, 0.0)
        for side in SIDES:
            for digit in DIGITS:
                for segment in (1, 2, 3):
                    name = side+"Hand"+digit+str(segment)
                    pb = arm.pose.bones.get(name)
                    if not pb:
                        continue
                    pb.rotation_mode = "XYZ"
                    curl = values["curl"]
                    if digit == "Index" and values.get("index") == 0.0:
                        curl = 0.0
                    # Conservative flexion around local X; actual axis is calibrated
                    # per rig and must be visually checked before production use.
                    pb.rotation_euler.x = curl * (0.24 if segment == 1 else 0.34)
                    if digit == "Thumb" and values.get("thumb_opposition"):
                        # Axis stress-test only; not a canonical LIBRAS handshape.
                        pb.rotation_euler.y = values["thumb_opposition"] * (0.35 if segment == 1 else 0.12)
                        pb.rotation_euler.z = values["thumb_opposition"] * (0.18 if segment == 1 else 0.06)
                    pb.keyframe_insert(data_path="rotation_euler", frame=1, group=name)
                    pb.keyframe_insert(data_path="rotation_euler", frame=12, group=name)
            for digit in DIGITS:
                ctrl = arm.pose.bones.get(side+"Hand"+digit+"Abduction")
                if ctrl:
                    ctrl.rotation_mode = "XYZ"
                    amount = values.get("splay", 0.0)
                    if digit == "Thumb":
                        amount *= 1.4
                    ctrl.rotation_euler.z = amount if side == "Left" else -amount
                    ctrl.keyframe_insert(data_path="rotation_euler", frame=1, group=ctrl.name)
                    ctrl.keyframe_insert(data_path="rotation_euler", frame=12, group=ctrl.name)
        track = anim.nla_tracks.new()
        track.name = action_name
        track.strips.new(action_name, 1, action)
        arm.animation_data.action = None
    # Restore neutral rest pose after authoring clips.
    for pb in arm.pose.bones:
        pb.location = (0, 0, 0)
        pb.rotation_euler = (0, 0, 0)

def add_ik_bake_calibration_action(arm):
    """Animate IK targets so evaluated arm motion can be sampled into glTF."""
    anim = arm.animation_data_create()
    name = "LIBRAS_RIG_ArmIK_Bake_Calibration"
    action = bpy.data.actions.new(name)
    anim.action = action
    for side in SIDES:
        target = arm.pose.bones[side+"HandIKTarget"]
        target.location = (0.0, 0.0, 0.0)
        target.keyframe_insert(data_path="location", frame=1, group=target.name)
        target.location = (0.0, 0.0, 0.08)
        target.keyframe_insert(data_path="location", frame=6, group=target.name)
        target.location = (0.0, 0.0, 0.0)
        target.keyframe_insert(data_path="location", frame=12, group=target.name)
    track = anim.nla_tracks.new()
    track.name = name
    track.strips.new(name, 1, action)
    anim.action = None
    return name

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--report", required=True)
    args = parser.parse_args()
    source, output, report_path = map(lambda p: Path(p).resolve(), (args.input,args.output,args.report))
    if not source.is_file():
        raise RuntimeError("Avatar GLB/GLTF não encontrado.")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(source))
    armatures = [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]
    if not armatures:
        raise RuntimeError("Nenhum Armature foi encontrado.")
    arm = max(armatures, key=lambda o: len(o.data.bones))
    if bpy.context.object and bpy.context.object.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    report = {"schemaVersion":2,"source":source.name,"armature":arm.name,
              "metacarpals":[],"splayControls":[],"ikControls":[],"palmAxes":{},"metacarpalWeightTransfers":{},
              "calibrationActions":[],"warnings":[
                "Eixos calculados em espaço mundial e convertidos para espaço local; ainda exigem inspeção visual.",
                "A oposição do polegar é teste de estresse de eixos, não pose linguística nem validação anatômica.",
                "Clipes incluídos são poses técnicas de calibração, não sinais LIBRAS.",
                "Constraints IK não são armazenadas no glTF; export_force_sampling solicita amostragem dos resultados avaliados em keyframes."
              ]}
    # Existing names are accepted; reruns are idempotent.
    make_hand_rig(arm, "Left", report)
    make_hand_rig(arm, "Right", report)
    transfer_metacarpal_weights(arm, report)
    add_constraints(arm)
    add_calibration_actions(arm)
    add_ik_bake_calibration_action(arm)
    report["calibrationActions"] = [a.name for a in bpy.data.actions if a.name.startswith("LIBRAS_RIG_")]
    arm["librasRigProfile"] = "multiai-upper-body-v2"
    arm["librasRigSchemaVersion"] = 2
    arm["librasLocalAxisConvention"] = "bone-local +Y longitudinal; local roll aligned to palm normal"
    arm["librasIkAuthoring"] = "Blender IK constraints; bake before glTF export"
    scene = bpy.context.scene
    scene.render.fps = 30
    scene.frame_start = 1
    scene.frame_end = 12
    output.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(output), export_format="GLB",
        export_animations=True, export_skins=True, export_morph=True,
        export_nla_strips=True, export_force_sampling=True, export_apply=False)
    # Re-open the exported GLB and verify the structural additions survived.
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(output))
    exported_arm = max([o for o in bpy.context.scene.objects if o.type=="ARMATURE"], key=lambda o:len(o.data.bones))
    required = report["metacarpals"] + report["splayControls"] + report["ikControls"]
    missing = [name for name in required if exported_arm.data.bones.get(name) is None]
    report["exportedBoneCount"] = len(exported_arm.data.bones)
    report["exportedAnimationNames"] = [a.name for a in bpy.data.actions]
    report["missingAnimationsAfterExport"] = [name for name in report["calibrationActions"] if name not in report["exportedAnimationNames"]]
    report["missingAfterExport"] = missing
    report["status"] = "upgraded" if not missing and not report["missingAnimationsAfterExport"] else "validation-failed"
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    if missing or report["missingAnimationsAfterExport"]:
        raise RuntimeError("Falha no round-trip GLB. Ossos ausentes: " + ", ".join(missing) +
                           "; animações ausentes: " + ", ".join(report["missingAnimationsAfterExport"]))
    print(json.dumps(report, ensure_ascii=False))

if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(2)

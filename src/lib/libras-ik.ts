import * as THREE from 'three';

/**
 * CCD two-segment arm IK for the MultiAI LIBRAS avatar.
 * The target and pole are non-deforming bones in the GLB. This solver runs
 * in the Three.js preview because glTF does not serialize Blender constraints.
 */
export function solveTwoBoneArmIK(
  upperArm: THREE.Bone,
  forearm: THREE.Bone,
  hand: THREE.Bone,
  target: THREE.Object3D,
  pole?: THREE.Object3D,
  iterations = 10,
): number {
  const endPosition = new THREE.Vector3();
  const targetPosition = new THREE.Vector3();
  const jointPosition = new THREE.Vector3();
  const toEnd = new THREE.Vector3();
  const toTarget = new THREE.Vector3();
  const worldDelta = new THREE.Quaternion();
  const parentWorld = new THREE.Quaternion();
  const inverseParent = new THREE.Quaternion();
  const localDelta = new THREE.Quaternion();

  for (let pass = 0; pass < Math.max(1, iterations); pass += 1) {
    upperArm.updateMatrixWorld(true);
    hand.getWorldPosition(endPosition);
    target.getWorldPosition(targetPosition);
    if (endPosition.distanceToSquared(targetPosition) < 1e-7) break;

    for (const joint of [forearm, upperArm]) {
      joint.getWorldPosition(jointPosition);
      hand.getWorldPosition(endPosition);
      toEnd.copy(endPosition).sub(jointPosition);
      toTarget.copy(targetPosition).sub(jointPosition);
      if (toEnd.lengthSq() < 1e-9 || toTarget.lengthSq() < 1e-9) continue;
      worldDelta.setFromUnitVectors(toEnd.normalize(), toTarget.normalize());
      if (joint.parent) joint.parent.getWorldQuaternion(parentWorld);
      else parentWorld.identity();
      inverseParent.copy(parentWorld).invert();
      localDelta.copy(inverseParent).multiply(worldDelta).multiply(parentWorld);
      joint.quaternion.premultiply(localDelta).normalize();
      joint.updateMatrixWorld(true);
    }
  }

  // Resolve the elbow plane toward the pole target without changing reach.
  if (pole) {
    upperArm.updateMatrixWorld(true);
    const rootPosition = upperArm.getWorldPosition(new THREE.Vector3());
    const elbowPosition = forearm.getWorldPosition(new THREE.Vector3());
    hand.getWorldPosition(endPosition);
    pole.getWorldPosition(targetPosition);
    const axis = endPosition.clone().sub(rootPosition).normalize();
    const currentPlane = elbowPosition.sub(rootPosition);
    currentPlane.addScaledVector(axis, -currentPlane.dot(axis));
    const desiredPlane = targetPosition.sub(rootPosition);
    desiredPlane.addScaledVector(axis, -desiredPlane.dot(axis));
    if (currentPlane.lengthSq() > 1e-8 && desiredPlane.lengthSq() > 1e-8) {
      currentPlane.normalize();
      desiredPlane.normalize();
      const angle = Math.atan2(axis.dot(currentPlane.clone().cross(desiredPlane)), currentPlane.dot(desiredPlane));
      worldDelta.setFromAxisAngle(axis, angle);
      if (upperArm.parent) upperArm.parent.getWorldQuaternion(parentWorld);
      else parentWorld.identity();
      inverseParent.copy(parentWorld).invert();
      localDelta.copy(inverseParent).multiply(worldDelta).multiply(parentWorld);
      upperArm.quaternion.premultiply(localDelta).normalize();
      upperArm.updateMatrixWorld(true);
    }
  }

  hand.getWorldPosition(endPosition);
  target.getWorldPosition(targetPosition);
  return endPosition.distanceTo(targetPosition);
}

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { CameraPresetView } from '@sculpt-glb/shared-types';

export interface CameraRigHandle {
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  targetPos: THREE.Vector3;
  targetLookAt: THREE.Vector3;
  transitionActive: boolean;
}

export function createCameraRig(
  width: number,
  height: number,
  domElement: HTMLElement,
  isSoftwareGl: boolean
): CameraRigHandle {
  const camera = new THREE.PerspectiveCamera(36, width / Math.max(1, height), 0.1, 100);
  camera.position.set(0.18, 0.16, 6.15);

  const controls = new OrbitControls(camera, domElement);
  controls.enableDamping = !isSoftwareGl;
  controls.dampingFactor = 0.07;
  controls.minDistance = 1.5;
  controls.maxDistance = 12.0;
  controls.target.set(0, 0.14, 0);

  return {
    camera,
    controls,
    targetPos: camera.position.clone(),
    targetLookAt: new THREE.Vector3(0, 0.14, 0),
    transitionActive: false,
  };
}

export function applyCameraPresetTarget(
  rig: CameraRigHandle,
  preset: CameraPresetView,
  isSoftwareGl: boolean
): void {
  rig.targetLookAt.set(0, 0.14, 0);
  if (preset === 'front') {
    rig.targetPos.set(0.18, 0.16, 6.15);
  } else if (preset === 'left') {
    rig.targetPos.set(-6.25, 0.16, 0.32);
  } else if (preset === 'right') {
    rig.targetPos.set(6.25, 0.16, 0.32);
  } else if (preset === 'back') {
    rig.targetPos.set(-0.18, 0.18, -6.15);
  } else {
    rig.targetPos.set(2.45, 0.58, 5.65);
  }

  if (isSoftwareGl) {
    rig.camera.position.copy(rig.targetPos);
    rig.controls.target.copy(rig.targetLookAt);
    rig.transitionActive = false;
  } else {
    rig.transitionActive = true;
  }
}

export function dampCameraRig(rig: CameraRigHandle, dt: number): boolean {
  if (!rig.transitionActive) return false;
  rig.camera.position.x = THREE.MathUtils.damp(rig.camera.position.x, rig.targetPos.x, 7, dt);
  rig.camera.position.y = THREE.MathUtils.damp(rig.camera.position.y, rig.targetPos.y, 7, dt);
  rig.camera.position.z = THREE.MathUtils.damp(rig.camera.position.z, rig.targetPos.z, 7, dt);
  rig.controls.target.x = THREE.MathUtils.damp(rig.controls.target.x, rig.targetLookAt.x, 7, dt);
  rig.controls.target.y = THREE.MathUtils.damp(rig.controls.target.y, rig.targetLookAt.y, 7, dt);
  rig.controls.target.z = THREE.MathUtils.damp(rig.controls.target.z, rig.targetLookAt.z, 7, dt);

  if (rig.camera.position.distanceTo(rig.targetPos) < 0.015) {
    rig.transitionActive = false;
    return false;
  }
  return true;
}

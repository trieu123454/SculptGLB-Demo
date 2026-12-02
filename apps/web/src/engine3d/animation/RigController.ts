import * as THREE from 'three';
import { HUMANOID_18_BONES, type HumanoidBoneName } from '@sculpt-glb/shared-types';

export class RigController {
  private boneMap = new Map<HumanoidBoneName, THREE.Bone>();
  private restRotations = new Map<HumanoidBoneName, THREE.Quaternion>();
  private helper: THREE.SkeletonHelper | null = null;
  private boundRoot: THREE.Object3D | null = null;

  bind(root: THREE.Object3D | null): HumanoidBoneName[] {
    this.clearHelper();
    this.boneMap.clear();
    this.restRotations.clear();
    this.boundRoot = root;

    if (!root) return [];

    const candidates = new Map<string, THREE.Bone>();
    root.traverse((obj) => {
      if ((obj as THREE.Bone).isBone) {
        const b = obj as THREE.Bone;
        candidates.set(b.name.toLowerCase(), b);
      } else {
        const skinned = obj as THREE.SkinnedMesh;
        if (skinned.isSkinnedMesh && skinned.skeleton) {
          for (const b of skinned.skeleton.bones) {
            candidates.set(b.name.toLowerCase(), b);
          }
        }
      }
    });

    const found: HumanoidBoneName[] = [];
    for (const canonical of HUMANOID_18_BONES) {
      const key = canonical.toLowerCase();
      const matched =
        candidates.get(key) ??
        candidates.get(`mixamorig${key}`) ??
        candidates.get(`armature_${key}`);
      if (matched) {
        this.boneMap.set(canonical, matched);
        this.restRotations.set(canonical, matched.quaternion.clone());
        found.push(canonical);
      }
    }

    if (found.length > 0 && root.parent) {
      this.helper = new THREE.SkeletonHelper(root);
      this.helper.visible = false;
      root.parent.add(this.helper);
    }

    return found;
  }

  setHelperVisible(visible: boolean): void {
    if (this.helper) {
      this.helper.visible = visible && this.boneMap.size > 0;
    }
  }

  getBoneCount(): number {
    return this.boneMap.size;
  }

  getBoundBones(): HumanoidBoneName[] {
    return Array.from(this.boneMap.keys());
  }

  setBoneEulerOffset(bone: HumanoidBoneName, rx: number, ry: number, rz: number): void {
    const target = this.boneMap.get(bone);
    const rest = this.restRotations.get(bone);
    if (!target || !rest) return;
    const offset = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));
    target.quaternion.copy(rest).multiply(offset);
  }

  resetPose(): void {
    for (const [name, bone] of this.boneMap.entries()) {
      const rest = this.restRotations.get(name);
      if (rest) bone.quaternion.copy(rest);
    }
  }

  getTargetRoot(): THREE.Object3D | null {
    return this.boundRoot;
  }

  clearHelper(): void {
    if (this.helper) {
      this.helper.parent?.remove(this.helper);
      this.helper.dispose();
      this.helper = null;
    }
  }
}

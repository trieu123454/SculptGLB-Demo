import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';

const loader = new GLTFLoader();

export interface LoadedGlbAsset {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

export async function loadGlbModel(url: string): Promise<LoadedGlbAsset> {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (gltf: GLTF) => {
        resolve({
          scene: gltf.scene,
          animations: gltf.animations || [],
        });
      },
      undefined,
      (err) => reject(err)
    );
  });
}

/**
 * Recursively disposes GPU geometries, materials, and textures on any Three.js subtree
 * to prevent WebGL memory leaks when switching models or presets.
 */
export function disposeObject3D(root: THREE.Object3D | null | undefined): void {
  if (!root) return;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const mats = Array.isArray(mesh.material)
      ? mesh.material
      : mesh.material
        ? [mesh.material]
        : [];
    for (const mat of mats) {
      const std = mat as THREE.MeshStandardMaterial;
      std.map?.dispose();
      std.normalMap?.dispose();
      std.roughnessMap?.dispose();
      std.metalnessMap?.dispose();
      std.aoMap?.dispose();
      mat.dispose();
    }
  });
}

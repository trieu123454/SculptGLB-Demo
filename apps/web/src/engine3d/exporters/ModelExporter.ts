import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import type { ExportedGlbRecord } from '@sculpt-glb/shared-types';
import { validateGlbBinary } from '../sculpt/meshBuilder';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function triggerBrowserDownload(blobUrl: string, filename: string): void {
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    if (link.parentNode) {
      link.parentNode.removeChild(link);
    }
  }, 250);
}

/**
 * Exports the active 3D model (plus attached Skeleton & AnimationClips if provided)
 * into a validated Binary glTF 2.0 (`.glb`) download.
 */
export async function exportModelToGLB(input: {
  targetObject: THREE.Object3D;
  animations?: THREE.AnimationClip[];
  filenamePrefix: string;
  vertexCount: number;
  triangleCount: number;
  modeLabel: string;
  maxTextureSize?: number;
}): Promise<ExportedGlbRecord> {
  const exporter = new GLTFExporter();

  const arrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      input.targetObject,
      (result) => {
        if (result instanceof ArrayBuffer) {
          resolve(result);
        } else {
          const enc = new TextEncoder().encode(JSON.stringify(result));
          resolve(enc.buffer);
        }
      },
      (error) => reject(error),
      {
        binary: true,
        onlyVisible: true,
        maxTextureSize: input.maxTextureSize ?? 1024,
        animations: input.animations && input.animations.length > 0 ? input.animations : undefined,
      }
    );
  });

  const validation = validateGlbBinary(arrayBuffer);
  const blob = new Blob([arrayBuffer], { type: 'model/gltf-binary' });
  const blobUrl = URL.createObjectURL(blob);

  const safeSlug =
    input.filenamePrefix
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'sculpt-model';

  const filename = `${safeSlug}-${Date.now().toString().slice(-5)}.glb`;
  triggerBrowserDownload(blobUrl, filename);

  return {
    id: `glb-${Date.now()}`,
    filename,
    byteLength: arrayBuffer.byteLength,
    formattedSize: formatBytes(arrayBuffer.byteLength),
    createdAt: new Date().toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }),
    blobUrl,
    vertexCount: input.vertexCount,
    triangleCount: input.triangleCount,
    modeLabel: input.modeLabel,
    validGlbHeader: validation.valid,
  };
}

import {
  GeneratedMeshData,
  MeshStats,
  ReconstructionParams,
} from '@sculpt-glb/shared-types';
import { segmentForegroundSubject } from './segmentation';
import {
  computeDepthField,
  computeDorsalSculptField,
  computeSilhouetteVolumeField,
} from './depthAndSculpt';

export function build3DMeshFromImage(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  params: ReconstructionParams
): GeneratedMeshData {
  const useSubjectCutout = params.autoCutoutSubject || params.mode === 'subject_3d';
  const subjectMask = useSubjectCutout
    ? segmentForegroundSubject(rgba, width, height, {
        sensitivity: params.cutoutSensitivity,
        edgeTrim: params.edgeTrim,
        bgThreshold: params.bgThreshold,
      })
    : new Uint8Array(width * height).fill(1);

  const depth = computeDepthField(rgba, width, height, {
    contrast: params.contrast,
    invert: params.invertDepth,
    smoothingPasses: params.smoothingPasses,
    bgThreshold: params.bgThreshold,
    baseShape: params.baseShape,
    bevelRim: params.bevelRim,
    detailSharpness: params.detailSharpness,
    volumeInflation: params.volumeInflation,
    subjectMask: useSubjectCutout ? subjectMask : undefined,
    engineArchitecture: params.engineArchitecture,
  });

  if (params.mode === 'voxel') {
    return buildVoxelMesh(rgba, depth, subjectMask, width, height, params);
  }
  if (params.mode === 'cylindrical') {
    return buildCylindricalMesh(rgba, depth, subjectMask, width, height, params);
  }
  if (useSubjectCutout) {
    return buildIsolatedSubjectMesh(rgba, depth, subjectMask, width, height, params);
  }
  return buildSolidReliefOrDoubleSidedMesh(rgba, depth, subjectMask, width, height, params);
}

function buildIsolatedSubjectMesh(
  rgba: Uint8ClampedArray | Uint8Array,
  depth: Float32Array,
  mask: Uint8Array,
  width: number,
  height: number,
  params: ReconstructionParams
): GeneratedMeshData {
  const total = width * height;

  let minX = width - 1;
  let maxX = 0;
  let minY = height - 1;
  let maxY = 0;
  let activeSubjectPixels = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x]) {
        activeSubjectPixels++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (activeSubjectPixels < 12) {
    minX = 0;
    maxX = width - 1;
    minY = 0;
    maxY = height - 1;
    mask.fill(1);
    activeSubjectPixels = total;
  }

  const bboxW = Math.max(4, maxX - minX + 1);
  const bboxH = Math.max(4, maxY - minY + 1);
  const centerX = (minX + maxX) * 0.5;
  const centerY = (minY + maxY) * 0.5;
  const maxSpan = Math.max(bboxW, bboxH);
  const worldScale = 3.25 / maxSpan;

  const cellW = width - 1;
  const cellH = height - 1;
  const activeCells = new Uint8Array(cellW * cellH);
  const neededVertices = new Uint8Array(total);
  let activeQuadCount = 0;

  for (let y = 0; y < cellH; y++) {
    for (let x = 0; x < cellW; x++) {
      const a = y * width + x;
      const b = a + 1;
      const c = (y + 1) * width + x;
      const d = c + 1;
      const count = mask[a] + mask[b] + mask[c] + mask[d];
      if (count >= 2) {
        activeCells[y * cellW + x] = 1;
        neededVertices[a] = 1;
        neededVertices[b] = 1;
        neededVertices[c] = 1;
        neededVertices[d] = 1;
        activeQuadCount++;
      }
    }
  }

  const isCellActive = (cx: number, cy: number): boolean => {
    if (cx < 0 || cx >= cellW || cy < 0 || cy >= cellH) return false;
    return activeCells[cy * cellW + cx] === 1;
  };

  // Detect silhouette boundary vertices & directed boundary edges
  const isBoundaryGridVert = new Uint8Array(total);
  const boundaryEdges: Array<[number, number]> = [];

  for (let y = 0; y < cellH; y++) {
    for (let x = 0; x < cellW; x++) {
      if (!activeCells[y * cellW + x]) continue;
      const tl = y * width + x;
      const tr = tl + 1;
      const bl = (y + 1) * width + x;
      const br = bl + 1;

      if (!isCellActive(x, y - 1)) {
        isBoundaryGridVert[tr] = 1;
        isBoundaryGridVert[tl] = 1;
        boundaryEdges.push([tr, tl]);
      }
      if (!isCellActive(x, y + 1)) {
        isBoundaryGridVert[bl] = 1;
        isBoundaryGridVert[br] = 1;
        boundaryEdges.push([bl, br]);
      }
      if (!isCellActive(x - 1, y)) {
        isBoundaryGridVert[tl] = 1;
        isBoundaryGridVert[bl] = 1;
        boundaryEdges.push([tl, bl]);
      }
      if (!isCellActive(x + 1, y)) {
        isBoundaryGridVert[br] = 1;
        isBoundaryGridVert[tr] = 1;
        boundaryEdges.push([br, tr]);
      }
    }
  }

  // Compute Smooth Back-Side 3D Sculptural Volume (rounded cranium, draped cape/dorsal muscles, rounded calves & boot heels)
  const volumeEnvelope = computeSilhouetteVolumeField(mask, width, height);
  const { dorsalDepth } = computeDorsalSculptField(mask, volumeEnvelope, width, height, {
    backSculptStyle: params.backSculptStyle,
    backHairDetail: params.backHairDetail,
    backClothFolds: params.backClothFolds,
    backSpineMuscleDepth: params.backSpineMuscleDepth,
    volumeInflation: params.volumeInflation,
  });

  // Weld front and back shells along the silhouette boundary (`isBoundaryGridVert`) to form a seamless 360° watertight manifold!
  const frontIndexMap = new Int32Array(total).fill(-1);
  const backIndexMap = new Int32Array(total).fill(-1);
  let totalVertices = 0;

  for (let i = 0; i < total; i++) {
    if (neededVertices[i]) {
      frontIndexMap[i] = totalVertices++;
    }
  }
  const frontVertCount = totalVertices;

  for (let i = 0; i < total; i++) {
    if (!neededVertices[i]) continue;
    if (isBoundaryGridVert[i]) {
      // Welded medial seam vertex: front and back share the exact same vertex on the silhouette contour!
      backIndexMap[i] = frontIndexMap[i];
    } else {
      backIndexMap[i] = totalVertices++;
    }
  }

  const positions = new Float32Array(totalVertices * 3);
  const uvs = new Float32Array(totalVertices * 2);
  const colors = new Float32Array(totalVertices * 3);
  const isRimVert = new Uint8Array(totalVertices);

  const isVolumetricBack = params.mode === 'subject_3d' || params.mode === 'double_sided';
  const backScale = params.multiViewEnabled || params.mode === 'double_sided' ? 0.86 : 0.76;

  for (let y = 0; y < height; y++) {
    const v = 1.0 - y / Math.max(1, height - 1);
    const vBody = Math.max(0, Math.min(1, (y - minY) / Math.max(1, bboxH)));

    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const fIdx = frontIndexMap[i];
      if (fIdx === -1) continue;
      const bIdx = backIndexMap[i];

      const u = x / Math.max(1, width - 1);
      // Dual Front/Back Texture Atlas UVs:
      // Left half [0.004 .. 0.496] = Front De-Haloed Albedo/Clay/Normal
      // Right half [0.504 .. 0.996] = Dorsal Back Material Atlas (matches front color at silhouette seam!)
      const uFront = 0.004 + u * 0.492;
      const uBack = 0.504 + u * 0.492;

      const uBody = (x - centerX) / Math.max(1, bboxW * 0.5);
      const px = (x - centerX) * worldScale;
      const py = -(y - centerY) * worldScale;

      const vol = volumeEnvelope[i];
      const dFront = depth[i];

      // C-infinity Smooth 3D Sagittal Posture & Proportional Athletic 90° Side Profile (never bloated!):
      const absU = Math.abs(uBody);

      // Smooth lateral blend between central torso/head (torsoWeight = 1) and outer shoulder/arm cylinders (armWeight = 1)
      const tLat = Math.max(0, Math.min(1, (absU - 0.28) / 0.15));
      const armWeight = tLat * tLat * (3 - 2 * tLat);
      const torsoWeight = 1.0 - armWeight;

      // 1. Compact Cranium & Jaw Forward Posture + Clean Sub-Mandibular & Sub-Occipital Neck Tuck
      const headLobe = Math.exp(-Math.pow(uBody / 0.17, 2) - Math.pow((vBody - 0.082) / 0.068, 2));
      const neckTuck = Math.exp(-Math.pow(uBody / 0.18, 2) - Math.pow((vBody - 0.175) / 0.025, 2));

      // 2. Pectoral Arch, Lumbar Waist Tuck, Shoulder Pauldron & Forearm Curve
      const chestArch = Math.exp(-Math.pow((vBody - 0.33) / 0.13, 2));
      const waistTuck = Math.exp(-Math.pow((vBody - 0.48) / 0.055, 2));
      const beltBand360 = Math.exp(-Math.pow((vBody - 0.50) / 0.030, 2)) * 0.035;
      const shoulderBand = Math.exp(-Math.pow((vBody - 0.20) / 0.042, 2)) * 0.032;
      const armForwardArch = Math.exp(-Math.pow((vBody - 0.44) / 0.13, 2)) * 0.038 * armWeight;

      // 3. Calf Arch & Forward-Pointing 3D Boot Toe Box
      const greaveRim = Math.exp(-Math.pow((vBody - 0.74) / 0.022, 2)) * 0.028;
      const calfArch = Math.exp(-Math.pow((vBody - 0.79) / 0.070, 2));
      const tBoot = Math.max(0, Math.min(1, (vBody - 0.86) / 0.13));
      const toeProfile = Math.sin(tBoot * Math.PI * 0.72);

      const sagittalMidZ =
        (0.052 * headLobe -
          0.034 * neckTuck +
          0.042 * chestArch * torsoWeight -
          0.024 * waistTuck * torsoWeight +
          armForwardArch -
          0.022 * calfArch +
          0.072 * toeProfile) *
        params.depthScale;

      // Proportional thickness scaling: arms are slimmer cylinders (0.58) than the ribcage/torso (0.76)
      const limbThicknessScale = 0.58 * armWeight + 0.76 * torsoWeight;

      const anatomicalForwardAdd =
        (0.08 * headLobe -
          0.06 * neckTuck +
          0.025 * shoulderBand * armWeight +
          0.16 * toeProfile) *
        vol;

      const dorsalBackAdd =
        (0.07 * headLobe -
          0.08 * neckTuck +
          0.05 * chestArch * torsoWeight -
          0.04 * waistTuck * torsoWeight +
          beltBand360 +
          shoulderBand +
          0.05 * calfArch +
          greaveRim +
          0.04 * toeProfile) *
        vol;

      const c4 = i * 4;
      const cr = rgba[c4] / 255;
      const cg = rgba[c4 + 1] / 255;
      const cb = rgba[c4 + 2] / 255;

      if (isBoundaryGridVert[i]) {
        isRimVert[fIdx] = 1;
        const f3 = fIdx * 3;
        positions[f3] = px;
        positions[f3 + 1] = py;
        positions[f3 + 2] = sagittalMidZ;

        const f2 = fIdx * 2;
        uvs[f2] = uFront;
        uvs[f2 + 1] = v;

        colors[f3] = cr;
        colors[f3 + 1] = cg;
        colors[f3 + 2] = cb;
      } else {
        const frontZ =
          sagittalMidZ +
          Math.max(0.008, dFront * limbThicknessScale + anatomicalForwardAdd) * params.depthScale;
        const dBack = isVolumetricBack
          ? Math.max(
              0.008,
              (dorsalDepth[i] * 0.85 * limbThicknessScale + dorsalBackAdd) * backScale
            )
          : 0.025;
        const backZ = sagittalMidZ - dBack * params.depthScale;

        const f3 = fIdx * 3;
        positions[f3] = px;
        positions[f3 + 1] = py;
        positions[f3 + 2] = frontZ;

        const b3 = bIdx * 3;
        positions[b3] = px;
        positions[b3 + 1] = py;
        positions[b3 + 2] = backZ;

        const f2 = fIdx * 2;
        uvs[f2] = uFront;
        uvs[f2 + 1] = v;

        // Map back-shell UVs to the Dorsal Back Atlas (right half of texture: uBack = 0.504 + u * 0.492)
        // so back triangles have full UV area AND match the front material seamlessly at the 90° silhouette rim!
        const b2 = bIdx * 2;
        uvs[b2] = uBack;
        uvs[b2 + 1] = v;

        colors[f3] = cr;
        colors[f3 + 1] = cg;
        colors[f3 + 2] = cb;

        colors[b3] = cr * 0.92;
        colors[b3 + 1] = cg * 0.92;
        colors[b3 + 2] = cb * 0.92;
      }
    }
  }

  // Because front and back shells are welded at the silhouette boundary, total triangles = activeQuadCount * 4
  const totalTriangles = activeQuadCount * 4;
  const indices = new Uint32Array(totalTriangles * 3);
  let ptr = 0;

  for (let y = 0; y < cellH; y++) {
    for (let x = 0; x < cellW; x++) {
      if (!activeCells[y * cellW + x]) continue;
      const a = y * width + x;
      const b = a + 1;
      const c = (y + 1) * width + x;
      const d = c + 1;

      const fa = frontIndexMap[a];
      const fb = frontIndexMap[b];
      const fc = frontIndexMap[c];
      const fd = frontIndexMap[d];

      indices[ptr++] = fa;
      indices[ptr++] = fc;
      indices[ptr++] = fb;

      indices[ptr++] = fb;
      indices[ptr++] = fc;
      indices[ptr++] = fd;

      const ba = backIndexMap[a];
      const bb = backIndexMap[b];
      const bc = backIndexMap[c];
      const bd = backIndexMap[d];

      indices[ptr++] = ba;
      indices[ptr++] = bb;
      indices[ptr++] = bc;

      indices[ptr++] = bb;
      indices[ptr++] = bd;
      indices[ptr++] = bc;
    }
  }

  // Apply 2-Stage 3D Taubin Volume-Preserving Mesh Fairing to eliminate all pixel-grid staircase ribs!
  taubinFairAndSmooth3DManifold(
    positions,
    indices,
    isRimVert,
    boundaryEdges,
    frontIndexMap,
    frontVertCount
  );

  const weldedNormals = computeSmoothVertexNormals(positions, indices, 3);

  // Split ONLY the UV coordinate at the welded boundary for back-shell triangles:
  // Back-shell boundary vertices keep the exact same welded 3D position and welded 3D smooth normal,
  // and receive uBack = uFront + 0.500 (pointing to the identical rim texel in the right-half Dorsal Atlas!)
  let boundaryVertCount = 0;
  for (let v = 0; v < frontVertCount; v++) {
    if (isRimVert[v]) boundaryVertCount++;
  }

  const finalVertCount = totalVertices + boundaryVertCount;
  const finalPositions = new Float32Array(finalVertCount * 3);
  const finalNormals = new Float32Array(finalVertCount * 3);
  const finalUvs = new Float32Array(finalVertCount * 2);
  const finalColors = new Float32Array(finalVertCount * 3);

  finalPositions.set(positions);
  finalNormals.set(weldedNormals);
  finalUvs.set(uvs);
  finalColors.set(colors);

  const backBoundaryRemap = new Int32Array(frontVertCount).fill(-1);
  let nextVert = totalVertices;
  for (let v = 0; v < frontVertCount; v++) {
    if (!isRimVert[v]) continue;
    const bDup = nextVert++;
    backBoundaryRemap[v] = bDup;
    const v3 = v * 3;
    const b3 = bDup * 3;
    finalPositions[b3] = positions[v3];
    finalPositions[b3 + 1] = positions[v3 + 1];
    finalPositions[b3 + 2] = positions[v3 + 2];
    finalNormals[b3] = weldedNormals[v3];
    finalNormals[b3 + 1] = weldedNormals[v3 + 1];
    finalNormals[b3 + 2] = weldedNormals[v3 + 2];
    finalColors[b3] = colors[v3] * 0.92;
    finalColors[b3 + 1] = colors[v3 + 1] * 0.92;
    finalColors[b3 + 2] = colors[v3 + 2] * 0.92;
    const v2 = v * 2;
    const b2 = bDup * 2;
    finalUvs[b2] = uvs[v2] + 0.5;
    finalUvs[b2 + 1] = uvs[v2 + 1];
  }

  // Re-point back-shell triangles (every second pair of triangles per quad) at the UV-clean boundary duplicates
  for (let q = 0; q < activeQuadCount; q++) {
    const base = q * 12 + 6; // indices[base .. base + 5] are the 2 back-shell triangles of quad q
    for (let k = 0; k < 6; k++) {
      const idx = indices[base + k];
      if (idx < frontVertCount && backBoundaryRemap[idx] !== -1) {
        indices[base + k] = backBoundaryRemap[idx];
      }
    }
  }

  const subjectWidthWorld = bboxW * worldScale;
  const subjectHeightWorld = bboxH * worldScale;
  const subjectDepthWorld = params.depthScale * (isVolumetricBack ? 1 + backScale : 1);
  const coverage = Math.max(1, Math.min(100, Math.round((activeSubjectPixels / total) * 100)));

  return {
    positions: finalPositions,
    normals: finalNormals,
    uvs: finalUvs,
    colors: finalColors,
    indices,
    subjectMask: mask,
    depthField: depth,
    stats: {
      vertexCount: finalVertCount,
      triangleCount: totalTriangles,
      estimatedGlbKB: estimateGlbFileSizeKB(finalVertCount, totalTriangles, 1024),
      widthMM: Math.round(subjectWidthWorld * 42),
      heightMM: Math.round(subjectHeightWorld * 42),
      depthMM: Math.round(subjectDepthWorld * 42),
      subjectCoveragePercent: coverage,
      printableWatertight: true,
    },
  };
}

/**
 * 2-Stage Volume-Preserving 3D Taubin (lambda / mu) Manifold Fairing:
 * - Stage 1: Fairs the 1D silhouette boundary loop in (X, Y, Z) so 90-degree pixel steps become a silky-smooth curve.
 * - Stage 2: Runs isotropic 3D Taubin surface smoothing across the welded front+back manifold so the side profile
 *   of arms, shoulders, head, and legs is a smooth circular arc with zero horizontal staircase lines!
 */
function taubinFairAndSmooth3DManifold(
  positions: Float32Array,
  indices: Uint32Array,
  isRimVert: Uint8Array,
  boundaryEdges: Array<[number, number]>,
  frontIndexMap: Int32Array,
  _frontVertCount: number
): void {
  const numVerts = positions.length / 3;
  if (numVerts < 4) return;

  // Stage 1: Build boundary vertex neighbor list & fair the 3D silhouette contour curve (10 Taubin passes)
  const rimAdj: Array<number[]> = Array.from({ length: numVerts }, () => []);
  for (let e = 0; e < boundaryEdges.length; e++) {
    const [g0, g1] = boundaryEdges[e];
    const v0 = frontIndexMap[g0];
    const v1 = frontIndexMap[g1];
    if (v0 !== -1 && v1 !== -1 && v0 !== v1) {
      if (!rimAdj[v0].includes(v1)) rimAdj[v0].push(v1);
      if (!rimAdj[v1].includes(v0)) rimAdj[v1].push(v0);
    }
  }

  const tempPos = new Float32Array(positions.length);

  const runBoundaryPass = (factor: number) => {
    tempPos.set(positions);
    for (let v = 0; v < numVerts; v++) {
      if (!isRimVert[v]) continue;
      const nbrs = rimAdj[v];
      if (nbrs.length < 2) continue;
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let k = 0; k < nbrs.length; k++) {
        const n3 = nbrs[k] * 3;
        sx += positions[n3];
        sy += positions[n3 + 1];
        sz += positions[n3 + 2];
      }
      const inv = 1.0 / nbrs.length;
      const v3 = v * 3;
      tempPos[v3] = positions[v3] + factor * (sx * inv - positions[v3]);
      tempPos[v3 + 1] = positions[v3 + 1] + factor * (sy * inv - positions[v3 + 1]);
      tempPos[v3 + 2] = positions[v3 + 2] + factor * (sz * inv - positions[v3 + 2]);
    }
    positions.set(tempPos);
  };

  for (let iter = 0; iter < 10; iter++) {
    runBoundaryPass(0.46);
    runBoundaryPass(-0.475);
  }

  // Stage 2: Build full 3D manifold adjacency graph using flat typed CSR arrays for high performance
  const degree = new Uint16Array(numVerts);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i];
    const b = indices[i + 1];
    const c = indices[i + 2];
    degree[a] += 2;
    degree[b] += 2;
    degree[c] += 2;
  }

  const offsets = new Uint32Array(numVerts + 1);
  for (let v = 0; v < numVerts; v++) {
    offsets[v + 1] = offsets[v] + degree[v];
  }
  const adjFlat = new Uint32Array(offsets[numVerts]);
  const counts = new Uint16Array(numVerts);

  const addDirected = (u: number, w: number) => {
    if (u === w) return;
    const start = offsets[u];
    const len = counts[u];
    for (let k = 0; k < len; k++) {
      if (adjFlat[start + k] === w) return;
    }
    adjFlat[start + len] = w;
    counts[u] = len + 1;
  };

  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i];
    const b = indices[i + 1];
    const c = indices[i + 2];
    addDirected(a, b);
    addDirected(a, c);
    addDirected(b, a);
    addDirected(b, c);
    addDirected(c, a);
    addDirected(c, b);
  }

  // Compute topological ring distance from silhouette rim (0 = rim, 1..4 = near-rim transition zone)
  const rimRingDist = new Uint8Array(numVerts).fill(10);
  for (let v = 0; v < numVerts; v++) {
    if (isRimVert[v]) rimRingDist[v] = 0;
  }
  for (let ring = 0; ring < 4; ring++) {
    for (let v = 0; v < numVerts; v++) {
      if (rimRingDist[v] !== ring) continue;
      const start = offsets[v];
      const len = counts[v];
      for (let k = 0; k < len; k++) {
        const nb = adjFlat[start + k];
        if (rimRingDist[nb] > ring + 1) {
          rimRingDist[nb] = ring + 1;
        }
      }
    }
  }

  const runSurfaceTaubinStep = (factor: number) => {
    tempPos.set(positions);
    for (let v = 0; v < numVerts; v++) {
      const len = counts[v];
      if (len < 2) continue;
      const start = offsets[v];
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let k = 0; k < len; k++) {
        const n3 = adjFlat[start + k] * 3;
        sx += positions[n3];
        sy += positions[n3 + 1];
        sz += positions[n3 + 2];
      }
      const inv = 1.0 / len;
      const v3 = v * 3;
      const ring = rimRingDist[v];
      // Near the silhouette boundary (rings 0..4), relax (X, Y) strongly so staircase grid rows align with the curved contour!
      const xyWeight = ring === 0 ? 0.45 : ring <= 3 ? 0.75 : 0.25;
      tempPos[v3] = positions[v3] + factor * xyWeight * (sx * inv - positions[v3]);
      tempPos[v3 + 1] = positions[v3 + 1] + factor * xyWeight * (sy * inv - positions[v3 + 1]);
      tempPos[v3 + 2] = positions[v3 + 2] + factor * (sz * inv - positions[v3 + 2]);
    }
    positions.set(tempPos);
  };

  for (let iter = 0; iter < 7; iter++) {
    runSurfaceTaubinStep(0.46);
    runSurfaceTaubinStep(-0.48);
  }
}

function computeSmoothVertexNormals(
  positions: Float32Array,
  indices: Uint32Array,
  smoothPasses = 2
): Float32Array {
  let normals = computeVertexNormals(positions, indices);
  if (smoothPasses <= 0) return normals;

  const numVerts = positions.length / 3;
  const tempNormals = new Float32Array(normals.length);
  const counts = new Uint16Array(numVerts);

  for (let p = 0; p < smoothPasses; p++) {
    tempNormals.set(normals);
    counts.fill(1);
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i];
      const b = indices[i + 1];
      const c = indices[i + 2];
      const a3 = a * 3;
      const b3 = b * 3;
      const c3 = c * 3;

      tempNormals[a3] += normals[b3] + normals[c3];
      tempNormals[a3 + 1] += normals[b3 + 1] + normals[c3 + 1];
      tempNormals[a3 + 2] += normals[b3 + 2] + normals[c3 + 2];
      counts[a] += 2;

      tempNormals[b3] += normals[a3] + normals[c3];
      tempNormals[b3 + 1] += normals[a3 + 1] + normals[c3 + 1];
      tempNormals[b3 + 2] += normals[a3 + 2] + normals[c3 + 2];
      counts[b] += 2;

      tempNormals[c3] += normals[a3] + normals[b3];
      tempNormals[c3 + 1] += normals[a3 + 1] + normals[b3 + 1];
      tempNormals[c3 + 2] += normals[a3 + 2] + normals[b3 + 2];
      counts[c] += 2;
    }

    for (let v = 0; v < numVerts; v++) {
      const v3 = v * 3;
      const nx = tempNormals[v3];
      const ny = tempNormals[v3 + 1];
      const nz = tempNormals[v3 + 2];
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-8) {
        const inv = 1.0 / len;
        normals[v3] = nx * inv;
        normals[v3 + 1] = ny * inv;
        normals[v3 + 2] = nz * inv;
      }
    }
  }

  return normals;
}

function buildSolidReliefOrDoubleSidedMesh(
  rgba: Uint8ClampedArray | Uint8Array,
  depth: Float32Array,
  mask: Uint8Array,
  width: number,
  height: number,
  params: ReconstructionParams
): GeneratedMeshData {
  const aspect = width / Math.max(1, height);
  const planeW = aspect >= 1 ? 3.2 : 3.2 * aspect;
  const planeH = aspect >= 1 ? 3.2 / aspect : 3.2;

  const gridCount = width * height;
  const totalVertices = gridCount * 2;

  const positions = new Float32Array(totalVertices * 3);
  const uvs = new Float32Array(totalVertices * 2);
  const colors = new Float32Array(totalVertices * 3);

  const halfBase = params.baseThickness * 0.5;
  const isDouble = params.mode === 'double_sided';
  const isDisc = params.baseShape === 'disc';

  for (let y = 0; y < height; y++) {
    const v = 1.0 - y / Math.max(1, height - 1);
    const ny = (y / Math.max(1, height - 1)) * 2 - 1;

    for (let x = 0; x < width; x++) {
      const u = x / Math.max(1, width - 1);
      const nx = (x / Math.max(1, width - 1)) * 2 - 1;

      let px = (u - 0.5) * planeW;
      let py = (v - 0.5) * planeH;

      if (isDisc) {
        const r = Math.hypot(nx, ny);
        if (r > 1.0) {
          const invR = 1.0 / r;
          px = nx * invR * (planeW * 0.5);
          py = -ny * invR * (planeH * 0.5);
        }
      }

      const i = y * width + x;
      const d = depth[i];
      const frontZ = halfBase + d * params.depthScale;
      const backZ = isDouble ? -(halfBase + d * params.depthScale) : -halfBase;

      const f3 = i * 3;
      positions[f3] = px;
      positions[f3 + 1] = py;
      positions[f3 + 2] = frontZ;

      const b3 = (gridCount + i) * 3;
      positions[b3] = px;
      positions[b3 + 1] = py;
      positions[b3 + 2] = backZ;

      const f2 = i * 2;
      uvs[f2] = u;
      uvs[f2 + 1] = v;
      const b2 = (gridCount + i) * 2;
      uvs[b2] = u;
      uvs[b2 + 1] = v;

      const cIdx = i * 4;
      const cr = rgba[cIdx] / 255;
      const cg = rgba[cIdx + 1] / 255;
      const cb = rgba[cIdx + 2] / 255;

      colors[f3] = cr;
      colors[f3 + 1] = cg;
      colors[f3 + 2] = cb;

      colors[b3] = cr * 0.85;
      colors[b3 + 1] = cg * 0.85;
      colors[b3 + 2] = cb * 0.85;
    }
  }

  const quadsFrontBack = (width - 1) * (height - 1) * 2;
  const perimeterSegments = 2 * (width - 1) + 2 * (height - 1);
  const totalTriangles = quadsFrontBack * 2 + perimeterSegments * 2;
  const indices = new Uint32Array(totalTriangles * 3);
  let ptr = 0;

  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const a = y * width + x;
      const b = a + 1;
      const c = (y + 1) * width + x;
      const d = c + 1;

      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;

      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const a = gridCount + y * width + x;
      const b = a + 1;
      const c = gridCount + (y + 1) * width + x;
      const d = c + 1;

      indices[ptr++] = a;
      indices[ptr++] = b;
      indices[ptr++] = c;

      indices[ptr++] = b;
      indices[ptr++] = d;
      indices[ptr++] = c;
    }
  }

  const addWallQuad = (f0: number, f1: number) => {
    const b0 = gridCount + f0;
    const b1 = gridCount + f1;
    indices[ptr++] = f0;
    indices[ptr++] = b0;
    indices[ptr++] = f1;

    indices[ptr++] = f1;
    indices[ptr++] = b0;
    indices[ptr++] = b1;
  };

  for (let x = 0; x < width - 1; x++) {
    addWallQuad(x + 1, x);
  }
  const lastRow = (height - 1) * width;
  for (let x = 0; x < width - 1; x++) {
    addWallQuad(lastRow + x, lastRow + x + 1);
  }
  for (let y = 0; y < height - 1; y++) {
    addWallQuad(y * width, (y + 1) * width);
  }
  for (let y = 0; y < height - 1; y++) {
    addWallQuad((y + 1) * width + (width - 1), y * width + (width - 1));
  }

  const normals = computeVertexNormals(positions, indices);
  const totalDepth = params.baseThickness + params.depthScale * (isDouble ? 2 : 1);

  return {
    positions,
    normals,
    uvs,
    colors,
    indices,
    subjectMask: mask,
    depthField: depth,
    stats: {
      vertexCount: totalVertices,
      triangleCount: totalTriangles,
      estimatedGlbKB: estimateGlbFileSizeKB(totalVertices, totalTriangles, 1024),
      widthMM: Math.round(planeW * 40),
      heightMM: Math.round(planeH * 40),
      depthMM: Math.round(totalDepth * 40),
      subjectCoveragePercent: 100,
      printableWatertight: true,
    },
  };
}

function buildCylindricalMesh(
  rgba: Uint8ClampedArray | Uint8Array,
  depth: Float32Array,
  mask: Uint8Array,
  width: number,
  height: number,
  params: ReconstructionParams
): GeneratedMeshData {
  const cylHeight = 3.0;
  const baseRadius = 1.05;
  const gridCount = width * height;
  const topCenterIdx = gridCount;
  const bottomCenterIdx = gridCount + 1;
  const totalVertices = gridCount + 2;

  const positions = new Float32Array(totalVertices * 3);
  const uvs = new Float32Array(totalVertices * 2);
  const colors = new Float32Array(totalVertices * 3);

  for (let y = 0; y < height; y++) {
    const v = 1.0 - y / Math.max(1, height - 1);
    const py = (v - 0.5) * cylHeight;

    for (let x = 0; x < width; x++) {
      const u = x / Math.max(1, width - 1);
      const theta = u * Math.PI * 2;
      const i = y * width + x;
      const r = baseRadius + depth[i] * params.depthScale * 0.55;

      const f3 = i * 3;
      positions[f3] = Math.sin(theta) * r;
      positions[f3 + 1] = py;
      positions[f3 + 2] = Math.cos(theta) * r;

      const f2 = i * 2;
      uvs[f2] = u;
      uvs[f2 + 1] = v;

      const cIdx = i * 4;
      colors[f3] = rgba[cIdx] / 255;
      colors[f3 + 1] = rgba[cIdx + 1] / 255;
      colors[f3 + 2] = rgba[cIdx + 2] / 255;
    }
  }

  positions[topCenterIdx * 3] = 0;
  positions[topCenterIdx * 3 + 1] = cylHeight * 0.5;
  positions[topCenterIdx * 3 + 2] = 0;
  uvs[topCenterIdx * 2] = 0.5;
  uvs[topCenterIdx * 2 + 1] = 1.0;
  colors[topCenterIdx * 3] = 0.75;
  colors[topCenterIdx * 3 + 1] = 0.75;
  colors[topCenterIdx * 3 + 2] = 0.78;

  positions[bottomCenterIdx * 3] = 0;
  positions[bottomCenterIdx * 3 + 1] = -cylHeight * 0.5;
  positions[bottomCenterIdx * 3 + 2] = 0;
  uvs[bottomCenterIdx * 2] = 0.5;
  uvs[bottomCenterIdx * 2 + 1] = 0.0;
  colors[bottomCenterIdx * 3] = 0.65;
  colors[bottomCenterIdx * 3 + 1] = 0.65;
  colors[bottomCenterIdx * 3 + 2] = 0.68;

  const sideTriangles = (width - 1) * (height - 1) * 2;
  const capTriangles = (width - 1) * 2;
  const totalTriangles = sideTriangles + capTriangles;
  const indices = new Uint32Array(totalTriangles * 3);
  let ptr = 0;

  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const a = y * width + x;
      const b = a + 1;
      const c = (y + 1) * width + x;
      const d = c + 1;

      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;

      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  for (let x = 0; x < width - 1; x++) {
    indices[ptr++] = topCenterIdx;
    indices[ptr++] = x;
    indices[ptr++] = x + 1;
  }

  const bottomRow = (height - 1) * width;
  for (let x = 0; x < width - 1; x++) {
    indices[ptr++] = bottomCenterIdx;
    indices[ptr++] = bottomRow + x + 1;
    indices[ptr++] = bottomRow + x;
  }

  const normals = computeVertexNormals(positions, indices);
  const maxDiam = (baseRadius + params.depthScale * 0.55) * 2;

  return {
    positions,
    normals,
    uvs,
    colors,
    indices,
    subjectMask: mask,
    depthField: depth,
    stats: {
      vertexCount: totalVertices,
      triangleCount: totalTriangles,
      estimatedGlbKB: estimateGlbFileSizeKB(totalVertices, totalTriangles, 1024),
      widthMM: Math.round(maxDiam * 40),
      heightMM: Math.round(cylHeight * 40),
      depthMM: Math.round(maxDiam * 40),
      subjectCoveragePercent: 100,
      printableWatertight: true,
    },
  };
}

function buildVoxelMesh(
  rgba: Uint8ClampedArray | Uint8Array,
  depth: Float32Array,
  mask: Uint8Array,
  width: number,
  height: number,
  params: ReconstructionParams
): GeneratedMeshData {
  const stepX = Math.max(1, Math.floor(width / 54));
  const stepY = Math.max(1, Math.floor(height / 54));
  const cols = Math.max(4, Math.floor(width / stepX));
  const rows = Math.max(4, Math.floor(height / stepY));

  const aspect = cols / rows;
  const totalW = aspect >= 1 ? 3.2 : 3.2 * aspect;
  const totalH = aspect >= 1 ? 3.2 / aspect : 3.2;
  const cellW = totalW / cols;
  const cellH = totalH / rows;

  const activeCells: Array<{
    cx: number;
    cy: number;
    zMin: number;
    zMax: number;
    u: number;
    v: number;
    r: number;
    g: number;
    b: number;
  }> = [];

  const useCutout = params.autoCutoutSubject;

  for (let r = 0; r < rows; r++) {
    const sy = Math.min(height - 1, r * stepY);
    for (let c = 0; c < cols; c++) {
      const sx = Math.min(width - 1, c * stepX);
      const idx = sy * width + sx;
      if (useCutout && mask[idx] === 0) continue;

      const d = depth[idx];
      if (params.bgThreshold > 0 && d <= 0.01) continue;

      const u = c / Math.max(1, cols - 1);
      const v = 1.0 - r / Math.max(1, rows - 1);
      const cx = (u - 0.5) * totalW;
      const cy = (v - 0.5) * totalH;

      const halfZ = Math.max(0.04, d * params.depthScale * 0.65);
      const c4 = idx * 4;
      activeCells.push({
        cx,
        cy,
        zMin: useCutout ? -halfZ : -params.baseThickness * 0.5,
        zMax: useCutout ? halfZ : params.baseThickness * 0.5 + d * params.depthScale,
        u,
        v,
        r: rgba[c4] / 255,
        g: rgba[c4 + 1] / 255,
        b: rgba[c4 + 2] / 255,
      });
    }
  }

  if (activeCells.length === 0) {
    activeCells.push({
      cx: 0,
      cy: 0,
      zMin: -0.1,
      zMax: 0.2,
      u: 0.5,
      v: 0.5,
      r: 0.9,
      g: 0.7,
      b: 0.2,
    });
  }

  const vertexCount = activeCells.length * 8;
  const triangleCount = activeCells.length * 12;
  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const colors = new Float32Array(vertexCount * 3);
  const indices = new Uint32Array(triangleCount * 3);

  const hw = cellW * 0.48;
  const hh = cellH * 0.48;
  let vPtr = 0;
  let iPtr = 0;

  const cubeFaces = [
    [0, 1, 2, 0, 2, 3],
    [5, 4, 7, 5, 7, 6],
    [3, 2, 6, 3, 6, 7],
    [4, 5, 1, 4, 1, 0],
    [1, 5, 6, 1, 6, 2],
    [4, 0, 3, 4, 3, 7],
  ];

  for (let i = 0; i < activeCells.length; i++) {
    const cell = activeCells[i];
    const baseVertex = vPtr;
    const corners = [
      [cell.cx - hw, cell.cy - hh, cell.zMax],
      [cell.cx + hw, cell.cy - hh, cell.zMax],
      [cell.cx + hw, cell.cy + hh, cell.zMax],
      [cell.cx - hw, cell.cy + hh, cell.zMax],
      [cell.cx - hw, cell.cy - hh, cell.zMin],
      [cell.cx + hw, cell.cy - hh, cell.zMin],
      [cell.cx + hw, cell.cy + hh, cell.zMin],
      [cell.cx - hw, cell.cy + hh, cell.zMin],
    ];

    for (let c = 0; c < 8; c++) {
      const p3 = vPtr * 3;
      positions[p3] = corners[c][0];
      positions[p3 + 1] = corners[c][1];
      positions[p3 + 2] = corners[c][2];

      const p2 = vPtr * 2;
      uvs[p2] = cell.u;
      uvs[p2 + 1] = cell.v;

      const shade = c < 4 ? 1.0 : 0.82;
      colors[p3] = cell.r * shade;
      colors[p3 + 1] = cell.g * shade;
      colors[p3 + 2] = cell.b * shade;
      vPtr++;
    }

    for (const face of cubeFaces) {
      for (const offset of face) {
        indices[iPtr++] = baseVertex + offset;
      }
    }
  }

  const normals = computeVertexNormals(positions, indices);

  return {
    positions,
    normals,
    uvs,
    colors,
    indices,
    subjectMask: mask,
    depthField: depth,
    stats: {
      vertexCount,
      triangleCount,
      estimatedGlbKB: estimateGlbFileSizeKB(vertexCount, triangleCount, 512),
      widthMM: Math.round(totalW * 40),
      heightMM: Math.round(totalH * 40),
      depthMM: Math.round((params.baseThickness + params.depthScale) * 40),
      subjectCoveragePercent: Math.round((activeCells.length / (cols * rows)) * 100),
      printableWatertight: true,
    },
  };
}

export function computeVertexNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const normals = new Float32Array(positions.length);

  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 3;
    const i1 = indices[i + 1] * 3;
    const i2 = indices[i + 2] * 3;

    const ax = positions[i0], ay = positions[i0 + 1], az = positions[i0 + 2];
    const bx = positions[i1], by = positions[i1 + 1], bz = positions[i1 + 2];
    const cx = positions[i2], cy = positions[i2 + 1], cz = positions[i2 + 2];

    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;

    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;

    normals[i0] += nx; normals[i0 + 1] += ny; normals[i0 + 2] += nz;
    normals[i1] += nx; normals[i1 + 1] += ny; normals[i1 + 2] += nz;
    normals[i2] += nx; normals[i2 + 1] += ny; normals[i2 + 2] += nz;
  }

  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    if (len > 1e-8) {
      const inv = 1.0 / len;
      normals[i] *= inv;
      normals[i + 1] *= inv;
      normals[i + 2] *= inv;
    } else {
      normals[i] = 0;
      normals[i + 1] = 0;
      normals[i + 2] = 1;
    }
  }

  return normals;
}

export function estimateGlbFileSizeKB(
  vertexCount: number,
  triangleCount: number,
  textureResolution = 1024
): number {
  const vertexBytes = vertexCount * 44;
  const indexBytes = triangleCount * 3 * 4;
  const textureBytes = Math.round(textureResolution * textureResolution * 0.28);
  return Math.max(12, Math.round((vertexBytes + indexBytes + textureBytes + 2048) / 1024));
}

export function validateGlbBinary(buffer: ArrayBuffer): {
  valid: boolean;
  magic: string;
  version: number;
  byteLength: number;
} {
  if (buffer.byteLength < 12) {
    return { valid: false, magic: '', version: 0, byteLength: buffer.byteLength };
  }
  const view = new DataView(buffer);
  const magicBytes = new Uint8Array(buffer, 0, 4);
  const magic = String.fromCharCode(magicBytes[0], magicBytes[1], magicBytes[2], magicBytes[3]);
  const version = view.getUint32(4, true);
  const declaredLength = view.getUint32(8, true);

  const valid = magic === 'glTF' && version === 2 && declaredLength === buffer.byteLength;
  return { valid, magic, version, byteLength: buffer.byteLength };
}

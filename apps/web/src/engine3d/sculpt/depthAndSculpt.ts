import {
  BackSculptStyle,
  BaseShape,
  DorsalSculptFieldResult,
  EngineArchitectureId,
} from '@sculpt-glb/shared-types';

export type { DorsalSculptFieldResult } from '@sculpt-glb/shared-types';

/**
 * Computes a 360° Anatomical Volume Field combining:
 * 1. 2-pass Chamfer Euclidean Distance Transform
 * 2. Per-row Horizontal Chord Elliptical Cross-Sections (so head, left arm, torso, right arm, and each leg/boot
 *    each receive a true circular/elliptical 3D cylinder cross-section rather than pinching flat!)
 * 3. Per-column Vertical Chord Elliptical Taper
 */
export function computeSilhouetteVolumeField(
  mask: Uint8Array,
  width: number,
  height: number
): Float32Array {
  const total = width * height;
  const dist = new Float32Array(total);
  const INF = width + height;

  let minX = width - 1;
  let maxX = 0;
  let minY = height;
  let maxY = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (mask[idx]) {
        dist[idx] = INF;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      } else {
        dist[idx] = 0;
      }
    }
  }

  const bboxW = Math.max(8, maxX - minX + 1);
  const bboxH = Math.max(8, maxY - minY + 1);
  const centerX = (minX + maxX) * 0.5;
  const halfBboxW = Math.max(4, bboxW * 0.5);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (dist[idx] === 0) continue;
      let d = dist[idx];
      if (x > 0) d = Math.min(d, dist[idx - 1] + 1);
      if (y > 0) d = Math.min(d, dist[idx - width] + 1);
      if (x > 0 && y > 0) d = Math.min(d, dist[idx - width - 1] + 1.414);
      if (x < width - 1 && y > 0) d = Math.min(d, dist[idx - width + 1] + 1.414);
      dist[idx] = d;
    }
  }

  let maxDist = 1;
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const idx = y * width + x;
      if (dist[idx] === 0) continue;
      let d = dist[idx];
      if (x < width - 1) d = Math.min(d, dist[idx + 1] + 1);
      if (y < height - 1) d = Math.min(d, dist[idx + width] + 1);
      if (x < width - 1 && y < height - 1) d = Math.min(d, dist[idx + width + 1] + 1.414);
      if (x > 0 && y < height - 1) d = Math.min(d, dist[idx + width - 1] + 1.414);
      dist[idx] = d;
      if (d > maxDist) maxDist = d;
    }
  }

  // Compute Proportional Anatomical Elliptical Cross-Section:
  // Separates central head/torso cylinder from left/right arm cylinders and left/right leg cylinders
  // so the full arm-to-arm silhouette span never inflates into a bloated barrel!
  const volume = new Float32Array(total);

  for (let y = 0; y < height; y++) {
    const vBody = Math.max(0, Math.min(1, (y - minY) / Math.max(1, bboxH)));
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!mask[i]) {
        volume[i] = 0;
        continue;
      }
      const uBody = (x - centerX) / halfBboxW;
      const absU = Math.abs(uBody);

      // Smooth lateral weight separating central head/torso/pelvis (torsoW) from outer arms (armW)
      const tLat = Math.max(0, Math.min(1, (absU - 0.28) / 0.14));
      const armW = tLat * tLat * (3 - 2 * tLat);
      const torsoW = 1.0 - armW;

      // Region-specific anatomical radius cap in pixels:
      // Head (~0.125*bboxW), Torso (~0.155*bboxW), Arms (~0.098*bboxW), Legs (~0.115*bboxW)
      const headWeight = Math.exp(-Math.pow((vBody - 0.09) / 0.085, 2));
      const legWeight = Math.max(0, Math.min(1, (vBody - 0.54) / 0.12));
      const torsoCapRatio =
        0.125 * headWeight +
        0.155 * (1 - headWeight) * (1 - legWeight) +
        0.115 * legWeight;
      const anatRadiusCapPx = Math.max(2.5, bboxW * (0.098 * armW + torsoCapRatio * torsoW));

      const tLocal = Math.min(1.0, dist[i] / anatRadiusCapPx);
      // Sleek elliptical cross-section (power 0.62 -> circular tangent at rim, proportional peak without flat plateau)
      let baseVol = Math.pow(tLocal, 0.62);

      // Smooth silhouette boundary taper so all anatomical lobes/grooves meet the welded 360° rim cleanly
      const rimT = Math.min(1, Math.max(0, (dist[i] - 1.0) / 4.0));
      const rimSmooth = rimT * rimT * (3 - 2 * rimT);

      // 1. Compact Cranium & Jaw Dome (vBody ~ 0.088, |uBody| < 0.18)
      const headDome =
        0.18 *
        Math.exp(-Math.pow(uBody / 0.16, 2) - Math.pow((vBody - 0.088) / 0.068, 2));

      // 2. Defined Shoulder Pauldron & Forearm Bracer Cylinder (|uBody| ~ 0.54, vBody ~ 0.18..0.48)
      const armCylinderBoost =
        0.14 *
        Math.exp(-Math.pow((absU - 0.54) / 0.20, 2)) *
        Math.exp(-Math.pow((vBody - 0.30) / 0.18, 2));

      // 3. Cranium-to-Pauldron Collar Valleys (|uBody| ~ 0.21, vBody ~ 0.13)
      const collarValley =
        0.38 *
        Math.exp(-Math.pow((absU - 0.21) / 0.055, 2)) *
        Math.exp(-Math.pow((vBody - 0.13) / 0.055, 2));

      // 4. Sub-Mandibular & Sub-Occipital Neck Recess (|uBody| < 0.18, vBody ~ 0.175)
      const neckTuck =
        0.32 *
        Math.exp(-Math.pow(uBody / 0.17, 2)) *
        Math.exp(-Math.pow((vBody - 0.175) / 0.028, 2));

      // 5. Deep Deltopectoral & Axillary Arm-to-Torso Separation Grooves (|uBody| ~ 0.34, vBody ~ 0.35)
      const deltoGroove =
        0.34 *
        Math.exp(-Math.pow((absU - 0.34) / 0.048, 2)) *
        Math.exp(-Math.pow((vBody - 0.35) / 0.15, 2));

      // 6. Waist Taper & Inguinal Pelvis-to-Thigh Grooves (|uBody| ~ 0.15, vBody ~ 0.60)
      const thighGroove =
        0.24 *
        Math.exp(-Math.pow((absU - 0.15) / 0.045, 2)) *
        Math.exp(-Math.pow((vBody - 0.60) / 0.085, 2));

      const totalBoost = (headDome + armCylinderBoost) * rimSmooth;
      const totalCarve = Math.min(
        0.58,
        (collarValley + neckTuck + deltoGroove + thighGroove) * rimSmooth
      );

      baseVol = (baseVol + totalBoost) * (1.0 - totalCarve);
      volume[i] = Math.max(0.01, Math.min(1.0, baseVol));
    }
  }

  return smoothFieldPasses(volume, width, height, 4);
}

/**
 * Extracts normalized [0..1] 3D height combining:
 * - Articulated 7-Part 360° Proportional Limb & Cranium Volume (non-bloated sagittal profile)
 * - Albedo-Normalized Multi-Scale Shape-from-Shading (SFS) anatomical muscle, facial, and armor relief
 */
export function computeDepthField(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  options: {
    contrast: number;
    invert: boolean;
    smoothingPasses: number;
    bgThreshold: number;
    baseShape: BaseShape;
    bevelRim: boolean;
    detailSharpness?: number;
    volumeInflation?: number;
    subjectMask?: Uint8Array;
    engineArchitecture?: EngineArchitectureId;
  }
): Float32Array {
  const total = width * height;
  if (rgba.length < total * 4) {
    throw new Error(`Invalid RGBA buffer length: expected at least ${total * 4}, got ${rgba.length}`);
  }

  const arch = options.engineArchitecture ?? 'hunyuan3d_21';
  const contrast = Math.max(0.2, Math.min(4.0, options.contrast));
  const detailSharpness =
    (options.detailSharpness ?? 1.45) *
    (arch === 'trellis_2' ? 1.18 : arch === 'pixal3d' ? 1.12 : 1.0);
  const volumeInflation =
    (options.volumeInflation ?? 0.88) *
    (arch === 'hunyuan3d_21' ? 1.02 : arch === 'pixal3d' ? 0.92 : 0.98);
  const mask = options.subjectMask;

  const rawLuma = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    const r = rgba[idx] / 255;
    const g = rgba[idx + 1] / 255;
    const b = rgba[idx + 2] / 255;
    let lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (options.invert) lum = 1.0 - lum;
    lum = Math.max(0, Math.min(1, (lum - 0.5) * contrast + 0.5));
    rawLuma[i] = lum;
  }

  // Multi-scale frequency bands:
  // blurFine (1 pass) captures individual hair strands & fabric threads
  // blurSmooth (3 passes), blurMid (8 passes), blurBroad (16 passes) capture muscles, folds, and armor plates
  const blurFine = smoothFieldPasses(rawLuma, width, height, 1);
  const blurSmooth = smoothFieldPasses(rawLuma, width, height, 3);
  const blurMid = smoothFieldPasses(rawLuma, width, height, 8);
  const blurBroad = smoothFieldPasses(rawLuma, width, height, 16);

  const volumeDome = mask ? computeSilhouetteVolumeField(mask, width, height) : null;

  let depth: Float32Array = new Float32Array(total);

  for (let i = 0; i < total; i++) {
    const a = rgba[i * 4 + 3] / 255;
    if (mask && mask[i] === 0) {
      depth[i] = 0;
      continue;
    }

    // Divide local band differences by local broad albedo so dark armor/leather/tunic/beard never sink inward
    const localAlbedo = Math.max(0.20, blurBroad[i] * 0.76 + 0.18);
    const fineBand = (blurFine[i] - blurSmooth[i]) / localAlbedo;
    const midBand = (blurSmooth[i] - blurMid[i]) / localAlbedo;
    const structuralBand = (blurMid[i] - blurBroad[i]) / localAlbedo;
    const anatomicalRelief =
      (fineBand * 0.75 + midBand * 0.98 + structuralBand * 0.92) * (detailSharpness * 0.24);

    if (volumeDome) {
      const v = volumeDome[i];
      // Smooth Hermite transition over the outermost 4 grid vertices (v in [0.08..0.28]) so the 90-degree side profile is a 100% smooth cylinder
      const tInt = Math.max(0, Math.min(1, (v - 0.08) / 0.20));
      const interiorWeight = tInt * tInt * (3 - 2 * tInt);
      const albedoNormShade =
        Math.max(-0.32, Math.min(0.32, (blurSmooth[i] - blurBroad[i]) / localAlbedo)) *
        0.18 *
        interiorWeight;
      const combined =
        v * (0.68 * volumeInflation) +
        v * albedoNormShade +
        anatomicalRelief * 0.18 * interiorWeight;
      depth[i] = Math.max(0.012, Math.min(1, combined)) * a;
    } else {
      let val = blurSmooth[i] + anatomicalRelief * 0.25;
      if (a < 0.05 || (options.bgThreshold > 0 && rawLuma[i] < options.bgThreshold)) {
        val = 0;
      }
      depth[i] = Math.max(0, Math.min(1, val)) * a;
    }
  }

  const basePasses = arch === 'hunyuan3d_21' ? options.smoothingPasses + 1 : options.smoothingPasses;
  const passes = Math.max(2, Math.min(6, Math.round(basePasses)));
  depth = smoothFieldPasses(depth, width, height, passes);

  // Re-inject unblurred 0-pass & 1-pass Ultra-Fine Micro-Detail (hair strands, beard hairs, fabric weave, armor rivets, seam stitches)
  // strictly inside the interior (v > 0.16) so the 90° silhouette rim remains 100% silky-smooth while interior micro-details stay razor-sharp!
  for (let i = 0; i < total; i++) {
    if (mask && mask[i] === 0) {
      depth[i] = 0;
      continue;
    }
    const v = volumeDome ? volumeDome[i] : 0.65;
    const tMicro = Math.max(0, Math.min(1, (v - 0.16) / 0.22));
    const microFade = tMicro * tMicro * (3 - 2 * tMicro);
    if (microFade > 0.001) {
      const localAlbedo = Math.max(0.18, blurBroad[i] * 0.76 + 0.18);
      const rawStrandSignal = (rawLuma[i] - blurFine[i]) / localAlbedo;
      const fineCreaseSignal = (blurFine[i] - blurSmooth[i]) / localAlbedo;
      const microBoost =
        (rawStrandSignal * 0.022 + fineCreaseSignal * 0.032) * detailSharpness * microFade;
      depth[i] = Math.max(0.01, Math.min(1.0, depth[i] + microBoost));
    }
  }

  if (options.baseShape === 'disc' && !mask) {
    for (let y = 0; y < height; y++) {
      const ny = (y / Math.max(1, height - 1)) * 2 - 1;
      for (let x = 0; x < width; x++) {
        const nx = (x / Math.max(1, width - 1)) * 2 - 1;
        const r = Math.hypot(nx, ny);
        const idx = y * width + x;
        if (r > 1.0) {
          depth[idx] = 0;
        } else if (options.bevelRim && r > 0.88 && r <= 0.96) {
          const ringFactor = Math.sin(((r - 0.88) / 0.08) * Math.PI);
          depth[idx] = Math.max(depth[idx], 0.42 * ringFactor);
        }
      }
    }
  }

  return depth;
}

/**
 * Generates an authentic 3D Dorsal (Back-Side) Sculptural Depth & Micro-Relief Field:
 * - 100% eliminates the "two-faced person" (Người 2 mặt) artifact: NEVER copies eyes, nose, mouth, or front chest features onto the back.
 * - Crafts every single dorsal micro-detail from crown hair strands & braids to nape collar, spinal groove,
 *   scapular plates, rear cross-straps / flowing cape folds, 360° rear belt buckle, pleated tunic/trouser wrinkles,
 *   rear shin-greave bindings, and boot heel counters.
 */
export function computeDorsalSculptField(
  mask: Uint8Array,
  volumeEnvelope: Float32Array,
  width: number,
  height: number,
  options?: {
    backSculptStyle?: BackSculptStyle;
    backHairDetail?: number;
    backClothFolds?: number;
    backSpineMuscleDepth?: number;
    volumeInflation?: number;
  }
): DorsalSculptFieldResult {
  const total = width * height;
  const dorsalDepth = new Float32Array(total);
  const dorsalMicroRelief = new Float32Array(total);

  const style: BackSculptStyle = options?.backSculptStyle ?? 'anatomical_hair_cloth';
  const hairDetail = Math.max(0, Math.min(2.5, options?.backHairDetail ?? 1.45));
  const clothFolds = Math.max(0, Math.min(2.5, options?.backClothFolds ?? 1.45));
  const spineDepth = Math.max(0, Math.min(2.5, options?.backSpineMuscleDepth ?? 1.35));
  const volInf = Math.max(0.2, Math.min(1.6, options?.volumeInflation ?? 0.92));

  let minX = width - 1;
  let maxX = 0;
  let minY = height - 1;
  let maxY = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const bboxW = Math.max(8, maxX - minX + 1);
  const bboxH = Math.max(8, maxY - minY + 1);
  const centerX = (minX + maxX) * 0.5;
  const halfBboxW = Math.max(4, bboxW * 0.5);

  for (let y = 0; y < height; y++) {
    const vBody = Math.max(0, Math.min(1, (y - minY) / bboxH));
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!mask[i]) continue;

      const vol = volumeEnvelope[i];
      const uBody = (x - centerX) / halfBboxW;
      const absU = Math.abs(uBody);

      // Smooth fade at silhouette boundary so front & back weld with 100% C1 continuity at the 90° profile seam
      const tRim = Math.max(0, Math.min(1, (vol - 0.05) / 0.20));
      const interiorFade = tRim * tRim * (3 - 2 * tRim);

      // 1. Occipital Cranium, Crown Whorl, Layered V-Groove Hair Locks, Individual Razor Hair Strands, Braids & Nape Collar (vBody in [0.00 .. 0.21])
      // Normalize horizontal coordinate to actual head width (~32% of full arm-to-arm span)
      const uHead = uBody / 0.31;
      const absUHead = Math.abs(uHead);
      const headMask =
        Math.max(0, Math.min(1, (0.208 - vBody) / 0.026)) *
        Math.exp(-Math.pow(absUHead / 0.96, 4));

      // Organic S-wave hair flow radiating from the occipital crown whorl (uHead = 0, vBody = 0.038)
      const dyCrown = vBody - 0.038;
      const flowSway =
        0.09 * Math.sin(vBody * 38.0 + uHead * 2.8) +
        0.045 * Math.cos(vBody * 74.0 - uHead * 4.6);
      const hairCoord = uHead / (0.48 + Math.max(0, dyCrown) * 2.2) + flowSway;

      // Convex sculpted hair locks separated by sharp V-cut crevices (1 - |sin|^0.58)
      const lockArchPrimary =
        0.62 - 1.24 * Math.pow(Math.abs(Math.sin(hairCoord * 5.5 * Math.PI)), 0.58);
      const lockArchSecondary =
        0.48 - 0.96 * Math.pow(Math.abs(Math.sin((hairCoord * 11.0 + 0.25) * Math.PI)), 0.62);

      // Layered horizontal/chevron hair tiers (tapered lock tips at vBody = 0.08, 0.12, 0.16, 0.195)
      const tierCoord = vBody * 26.0 - Math.abs(hairCoord) * 1.45;
      const tierFrac = tierCoord - Math.floor(tierCoord);
      const hairTierStep = (0.55 - tierFrac) * 0.42 * Math.max(0, Math.min(1, (vBody - 0.04) / 0.03));

      // Individual razor-sharp hair strands & occipital warrior braids etched into every lock
      const strandMed =
        0.35 - 0.70 * Math.pow(Math.abs(Math.sin((hairCoord * 24.0 + vBody * 4.5) * Math.PI)), 0.65);
      const strandFine = Math.sin((hairCoord * 58.0 - vBody * 16.0) * Math.PI) * 0.28;
      const strandMicro =
        Math.sin((hairCoord * 118.0 + vBody * 32.0) * Math.PI) * 0.22 +
        Math.cos((hairCoord * 176.0 - vBody * 44.0) * Math.PI) * 0.14;

      // Bilateral & central warrior braids with cross-woven plait geometry + metal hair rings at vBody = 0.165
      const braidMask =
        (Math.exp(-Math.pow(uHead / 0.14, 2)) +
          Math.exp(-Math.pow((absUHead - 0.36) / 0.12, 2))) *
        Math.max(0, Math.min(1, (vBody - 0.07) / 0.03));
      const braidWeave =
        braidMask *
        (0.32 * Math.sin(vBody * 195.0 + Math.sign(uHead) * uHead * 42.0) +
          0.26 * Math.exp(-Math.pow((vBody - 0.168) / 0.007, 2)));

      const hairRelief =
        headMask *
        hairDetail *
        (lockArchPrimary * 0.34 +
          lockArchSecondary * 0.24 +
          hairTierStep * 0.28 +
          strandMed * 0.26 +
          strandFine * 0.22 +
          strandMicro * 0.20 +
          braidWeave * 0.32);

      // Sub-occipital nape hollow + raised collar / hood rim + double collar stitching (vBody ~ 0.194)
      const napeHollow =
        -0.18 *
        Math.exp(-Math.pow(uHead / 0.65, 2) - Math.pow((vBody - 0.178) / 0.014, 2)) *
        spineDepth;
      const collarCurveV = 0.195 + 0.012 * (1.0 - Math.min(1.2, uHead * uHead));
      const collarBand =
        Math.exp(-Math.pow((vBody - collarCurveV) / 0.011, 2)) *
        Math.exp(-Math.pow(uHead / 0.92, 4));
      const collarStitch =
        Math.exp(-Math.pow((Math.abs(vBody - collarCurveV) - 0.007) / 0.0025, 2)) *
        Math.cos(uHead * 92.0) *
        0.14;
      const collarRelief = (collarBand * 0.32 + collarStitch) * clothFolds;

      // 2. Upper & Mid Back — Spinal Groove, Vertebrae, Oblique Scapular Plates, Pauldron Back-Plates & Style Relief (vBody in [0.18 .. 0.50])
      const upperBackMask =
        Math.max(0, Math.min(1, (vBody - 0.188) / 0.024)) *
        Math.max(0, Math.min(1, (0.50 - vBody) / 0.024));

      const spineGroove =
        -0.30 *
        Math.exp(-Math.pow(uBody / 0.036, 2)) *
        upperBackMask *
        spineDepth;
      const vertebraeNodes =
        0.085 *
        (0.5 - Math.pow(Math.abs(Math.sin(vBody * 72.0 * Math.PI)), 0.65)) *
        Math.exp(-Math.pow(uBody / 0.022, 2)) *
        upperBackMask *
        spineDepth;

      // Diagonal Scapular Wing & Teres/Latissimus Oblique Sweeps (angled at ~32 degrees, never vertical stripes!)
      const scapDiag = vBody - (0.25 + absU * 0.38);
      const scapulaSwell =
        0.22 *
        Math.exp(-Math.pow((absU - 0.135) / 0.072, 2) - Math.pow(scapDiag / 0.058, 2)) *
        upperBackMask *
        spineDepth;
      const scapulaRidge =
        -0.16 *
        Math.exp(-Math.pow((scapDiag - 0.048) / 0.011, 2)) *
        Math.exp(-Math.pow((absU - 0.145) / 0.078, 2)) *
        upperBackMask *
        spineDepth;
      const latObliqueRibs =
        0.09 *
        (0.5 - Math.pow(Math.abs(Math.sin((vBody - absU * 0.44) * 32.0 * Math.PI)), 0.65)) *
        Math.exp(-Math.pow((absU - 0.175) / 0.065, 2) - Math.pow((vBody - 0.39) / 0.075, 2)) *
        spineDepth;

      // Outer Shoulder Pauldron Overlapping Armor Lames & Rivets (|uBody| > 0.23, vBody in [0.12 .. 0.33])
      const pauldronBackMask =
        Math.max(0, Math.min(1, (absU - 0.225) / 0.045)) *
        Math.exp(-Math.pow((vBody - 0.225) / 0.085, 2));
      const lameCoord = (vBody - absU * 0.26) * 26.0;
      const lameFrac = lameCoord - Math.floor(lameCoord);
      const pauldronLames =
        pauldronBackMask *
        ((0.55 - lameFrac) * 0.38 +
          0.18 * Math.exp(-Math.pow((lameFrac - 0.14) / 0.045, 2)) * Math.cos(uBody * 110.0)) *
        spineDepth;

      // Forearm Bracer Rear Leather Straps, Lacing & Buckles (|uBody| > 0.30, vBody in [0.36 .. 0.56])
      const bracerRearMask =
        Math.max(0, Math.min(1, (absU - 0.295) / 0.045)) *
        Math.exp(-Math.pow((vBody - 0.475) / 0.088, 2));
      const bracerCrossLace =
        Math.exp(-Math.pow(Math.sin((vBody * 54.0 + (absU - 0.38) * 65.0) * Math.PI), 2) / 0.08) +
        Math.exp(-Math.pow(Math.sin((vBody * 54.0 - (absU - 0.38) * 65.0) * Math.PI), 2) / 0.08);
      const bracerLacing =
        bracerRearMask *
        (0.18 * bracerCrossLace - 0.12 + 0.11 * Math.sin(vBody * 120.0)) *
        clothFolds;

      // Style-Specific Upper & Mid Back Clothing / Harness / Cape / Plated Cuirass
      let styleBackRelief = 0;
      if (style === 'flowing_cape_folds') {
        // Heavy Sculpted Cloak anchored by two Shoulder Brooches (uBody = ±0.175, vBody = 0.205) with Catenary Drape & Radial Pipe Folds
        const capeTopV = 0.195 + 0.022 * Math.max(0, 1.0 - Math.pow(uBody / 0.18, 2));
        const capeHalfWidth = 0.24 + Math.max(0, vBody - 0.19) * 0.28;
        const uCape = uBody / capeHalfWidth;
        const capeMask =
          Math.max(0, Math.min(1, (vBody - capeTopV) / 0.018)) *
          Math.max(0, Math.min(1, (0.785 - vBody) / 0.022)) *
          Math.exp(-Math.pow(Math.abs(uCape) / 0.96, 8));

        // Bilateral Shoulder Cloak Clasps / Medallion Brooches
        const broochDist = Math.hypot(absU - 0.172, vBody - 0.206);
        const shoulderBrooch =
          0.38 * Math.exp(-Math.pow(broochDist / 0.024, 2)) -
          0.18 * Math.exp(-Math.pow((broochDist - 0.015) / 0.005, 2));

        // Catenary U-drape cowl folds between the shoulder clasps (vBody in [0.20 .. 0.34])
        const catenaryV = vBody - (0.215 + 0.055 * Math.max(0, 1.0 - Math.pow(uCape * 1.35, 2)));
        const cowlDrape =
          Math.exp(-Math.pow((vBody - 0.26) / 0.055, 2)) *
          (0.32 - 0.64 * Math.pow(Math.abs(Math.sin(catenaryV * 28.0 * Math.PI)), 0.65));

        // Radial Pipe Folds fanning downward with convex cloth ridges & sharp V-valleys + diagonal secondary creases
        const radialWave = uCape + 0.05 * Math.sin(vBody * 24.0 + uCape * 4.0);
        const pipeFoldArch =
          0.54 - 1.08 * Math.pow(Math.abs(Math.sin(radialWave * 3.5 * Math.PI)), 0.62);
        const secondaryFold =
          0.26 - 0.52 * Math.pow(Math.abs(Math.sin((radialWave * 7.5 - vBody * 1.8) * Math.PI)), 0.68);
        const diagTensionCrease =
          0.16 * Math.sin((Math.abs(uCape) * 14.0 - vBody * 22.0) * Math.PI);
        const linenWeave =
          0.065 * Math.sin(uCape * 165.0) * Math.cos(vBody * 210.0);

        // Embroidered Double-Stitched Cloak Bottom Hem at vBody ~ 0.768
        const hemV = 0.765 + 0.014 * Math.cos(uCape * 3.5 * Math.PI);
        const capeHem =
          0.34 * Math.exp(-Math.pow((vBody - hemV) / 0.010, 2)) -
          0.14 * Math.exp(-Math.pow((vBody - (hemV - 0.013)) / 0.004, 2));

        styleBackRelief =
          shoulderBrooch * clothFolds +
          capeMask *
            clothFolds *
            (cowlDrape * 0.48 +
              pipeFoldArch * 0.52 +
              secondaryFold * 0.30 +
              diagTensionCrease * 0.24 +
              linenWeave +
              capeHem);
      } else if (style === 'plated_back_armor') {
        // Articulated V-Chevron Dorsal Plate Cuirass + Hexagonal Vertebral Spine Guard + Forged Rivets
        const armorMask =
          upperBackMask * Math.exp(-Math.pow(absU / 0.25, 6));
        const vChevron = vBody - absU * 0.34;
        const platePhase = vChevron * 21.0;
        const plateFrac = platePhase - Math.floor(platePhase);
        // Overlapping armor lame step with raised lower bevel lip and deep shadow under-cut
        const plateLame =
          (0.52 - plateFrac) * 0.42 +
          0.24 * Math.exp(-Math.pow((plateFrac - 0.12) / 0.045, 2)) -
          0.22 * Math.exp(-Math.pow((plateFrac - 0.94) / 0.035, 2));
        // Central Articulated Spine Guard Ridge with segmented vertebral shields
        const spineSeg = 0.5 - Math.pow(Math.abs(Math.sin(vBody * 38.0 * Math.PI)), 0.55);
        const spineRidge =
          (0.32 + 0.18 * spineSeg) * Math.exp(-Math.pow(uBody / 0.028, 4));
        // Raised Armor Rivets along each chevron lame border
        const rivetRow = Math.exp(-Math.pow((plateFrac - 0.22) / 0.055, 2));
        const rivetDots =
          rivetRow * 0.22 * Math.pow(Math.max(0, Math.cos(uBody * 115.0)), 6);

        styleBackRelief =
          armorMask * spineDepth * (plateLame + spineRidge + rivetDots);
      } else {
        // Default 'anatomical_hair_cloth': Rear Crossed Leather X-Straps with Stitched Borders + Central Forged Iron O-Ring + Diagonal Tunic Tension Folds
        const torsoInner = Math.exp(-Math.pow(absU / 0.25, 6));
        const dStrap1 = Math.abs(uBody * 0.92 - (vBody - 0.335));
        const dStrap2 = Math.abs(uBody * 0.92 + (vBody - 0.335));
        const strapProfile1 =
          Math.exp(-Math.pow(dStrap1 / 0.026, 4)) *
          (0.34 -
            0.16 * Math.exp(-Math.pow((dStrap1 - 0.019) / 0.0035, 2)) +
            0.07 * Math.cos((uBody + vBody) * 210.0));
        const strapProfile2 =
          Math.exp(-Math.pow(dStrap2 / 0.026, 4)) *
          (0.34 -
            0.16 * Math.exp(-Math.pow((dStrap2 - 0.019) / 0.0035, 2)) +
            0.07 * Math.cos((uBody - vBody) * 210.0));

        // Central Dorsal Forged Iron O-Ring Buckle & Rivet Boss at (uBody = 0, vBody = 0.335)
        const dorsalRingDist = Math.hypot(uBody * 1.2, vBody - 0.335);
        const dorsalRing =
          0.44 * Math.exp(-Math.pow((dorsalRingDist - 0.038) / 0.011, 2)) -
          0.26 * Math.exp(-Math.pow(dorsalRingDist / 0.024, 2));

        // Diagonal V-shaped tunic tension folds pulling toward the waist belt (never vertical barcode stripes!)
        const diagFoldCoord = (absU * 1.35 + (vBody - 0.34) * 0.85) * 14.0;
        const undertunicFolds =
          (0.16 - 0.32 * Math.pow(Math.abs(Math.sin(diagFoldCoord * Math.PI)), 0.65)) +
          0.08 * Math.sin((uBody * 24.0 + (vBody - 0.35) * 32.0) * Math.PI);

        styleBackRelief =
          upperBackMask *
          torsoInner *
          clothFolds *
          (Math.max(strapProfile1, strapProfile2) + dorsalRing + undertunicFolds * 0.72);
      }

      // 3. 360° Rear War-Belt, Rear Cinch Buckle, Bilateral Utility Pouches & Saddle Stitching (vBody in [0.465 .. 0.545])
      const beltV = 0.502;
      const beltMask =
        Math.exp(-Math.pow((vBody - beltV) / 0.024, 4)) *
        Math.exp(-Math.pow(absU / 0.255, 6));
      const beltBorderWelts =
        0.16 *
        Math.exp(-Math.pow((Math.abs(vBody - beltV) - 0.018) / 0.004, 2)) *
        Math.exp(-Math.pow(absU / 0.25, 6));
      const rearBuckle =
        Math.exp(-Math.pow(uBody / 0.052, 4)) *
        Math.exp(-Math.pow((vBody - beltV) / 0.028, 4)) *
        (0.38 -
          0.30 *
            Math.exp(
              -Math.pow(uBody / 0.028, 2) - Math.pow((vBody - beltV) / 0.016, 2)
            ) +
          0.22 * Math.exp(-Math.pow(vBody - beltV, 2) / 0.00003) * (uBody > -0.02 && uBody < 0.03 ? 1 : 0));
      // Bilateral Rear Belt Leather Pouches at uBody = ±0.155
      const pouchMask =
        Math.exp(-Math.pow((absU - 0.155) / 0.042, 4)) *
        Math.exp(-Math.pow((vBody - 0.512) / 0.028, 4));
      const pouchFlap =
        pouchMask *
        (0.26 - 0.18 * Math.exp(-Math.pow((vBody - 0.508) / 0.004, 2)));
      const beltStitch =
        beltMask *
        0.09 *
        Math.cos(uBody * 185.0) *
        Math.exp(-Math.pow((Math.abs(vBody - beltV) - 0.014) / 0.003, 2));
      const beltRelief =
        (beltMask * 0.24 + beltBorderWelts + rearBuckle + pouchFlap + beltStitch) *
        Math.max(0.65, clothFolds * 0.85);

      // 4. Lower Split Tunic / Layered Leather Kilt Tassets & Diagonal Leg Drape Folds (vBody in [0.53 .. 0.74])
      // Center each leg around |uBody| ~ 0.145 so folds drape naturally over Left and Right thighs/glutes
      const uLeg = (absU - 0.142) / 0.135;
      const kiltMask =
        Math.max(0, Math.min(1, (vBody - 0.528) / 0.018)) *
        Math.max(0, Math.min(1, (0.685 - vBody) / 0.024)) *
        Math.exp(-Math.pow(absU / 0.28, 6));

      // Split central rear vent at uBody = 0 + overlapping leather tasset strips & diagonal cloth pleats
      const centerSplitGroove = -0.28 * Math.exp(-Math.pow(uBody / 0.024, 2));
      const fanFoldCoord = uLeg * (1.15 - (vBody - 0.53) * 1.4) + Math.sin(vBody * 26.0) * 0.14;
      const kiltFoldArch =
        0.42 - 0.84 * Math.pow(Math.abs(Math.sin(fanFoldCoord * 2.2 * Math.PI)), 0.62);
      const tassetHorizontalTier =
        0.18 * (0.5 - ((vBody * 28.0 + Math.abs(uLeg) * 0.45) % 1.0));
      const kiltPleats =
        kiltMask *
        clothFolds *
        (centerSplitGroove + kiltFoldArch * 0.48 + tassetHorizontalTier * 0.45);

      // Gluteal & Hamstring Diagonal Trouser Wrinkles (vBody in [0.62 .. 0.75])
      const trouserMask =
        Math.max(0, Math.min(1, (vBody - 0.615) / 0.025)) *
        Math.max(0, Math.min(1, (0.755 - vBody) / 0.025));
      const diagCreasePhase = (uLeg * 1.4 - (vBody - 0.68) * 16.0) * Math.PI;
      const chevronWrinkles =
        trouserMask *
        clothFolds *
        ((0.22 - 0.44 * Math.pow(Math.abs(Math.sin(diagCreasePhase)), 0.65)) *
          Math.exp(-Math.pow(uLeg / 1.1, 2)));

      // 5. Popliteal Diamond Knee Creases, Gastrocnemius Calf Bellies, 3 Buckled Greave Straps & Boot Heel Cups (vBody in [0.72 .. 0.99])
      const kneeCrease =
        (-0.22 * Math.exp(-Math.pow((vBody - 0.732 - uLeg * 0.018) / 0.009, 2)) -
          0.18 * Math.exp(-Math.pow((vBody - 0.738 + uLeg * 0.018) / 0.009, 2))) *
        Math.exp(-Math.pow(uLeg / 0.95, 2)) *
        clothFolds;

      const calfMuscleSwell =
        0.16 *
        Math.exp(-Math.pow(uLeg / 0.72, 2) - Math.pow((vBody - 0.805) / 0.048, 2)) *
        spineDepth;

      const strap1 = Math.exp(-Math.pow((vBody - 0.778) / 0.0075, 4));
      const strap2 = Math.exp(-Math.pow((vBody - 0.835) / 0.0075, 4));
      const strap3 = Math.exp(-Math.pow((vBody - 0.892) / 0.0075, 4));
      const strapBuckleBoss =
        0.18 * Math.exp(-Math.pow(uLeg / 0.22, 4));
      const greaveStraps =
        (strap1 + strap2 + strap3) *
        (0.24 + strapBuckleBoss) *
        clothFolds;

      const bootHeelCup =
        (0.28 * Math.exp(-Math.pow((vBody - 0.948) / 0.024, 2)) -
          0.16 * Math.exp(-Math.pow((vBody - 0.914) / 0.006, 2)) +
          0.14 * Math.exp(-Math.pow((vBody - 0.976) / 0.005, 2))) *
        Math.max(0.7, clothFolds * 0.85);

      const rawMicroSignal =
        (hairRelief +
          napeHollow +
          collarRelief +
          spineGroove +
          vertebraeNodes +
          scapulaSwell +
          scapulaRidge +
          latObliqueRibs +
          pauldronLames +
          bracerLacing +
          styleBackRelief +
          beltRelief +
          kiltPleats +
          chevronWrinkles +
          kneeCrease +
          calfMuscleSwell +
          greaveStraps +
          bootHeelCup) *
        interiorFade;

      dorsalMicroRelief[i] = Math.max(-0.95, Math.min(0.95, rawMicroSignal));
      dorsalDepth[i] = Math.max(
        0.012,
        Math.min(1.0, vol * (0.64 * volInf) + rawMicroSignal * 0.25)
      );
    }
  }

  return { dorsalDepth, dorsalMicroRelief };
}

export function smoothFieldPasses(
  input: Float32Array,
  width: number,
  height: number,
  passes: number
): Float32Array {
  let curr: Float32Array = input;
  for (let p = 0; p < passes; p++) {
    curr = smoothDepthPass(curr, width, height);
  }
  return curr;
}

function smoothDepthPass(input: Float32Array, width: number, height: number): Float32Array {
  const temp = new Float32Array(width * height);
  const output = new Float32Array(width * height);

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      const xm1 = Math.max(0, x - 1);
      const xp1 = Math.min(width - 1, x + 1);
      temp[rowOffset + x] =
        0.25 * input[rowOffset + xm1] +
        0.5 * input[rowOffset + x] +
        0.25 * input[rowOffset + xp1];
    }
  }

  for (let y = 0; y < height; y++) {
    const ym1 = Math.max(0, y - 1) * width;
    const y0 = y * width;
    const yp1 = Math.min(height - 1, y + 1) * width;
    for (let x = 0; x < width; x++) {
      output[y0 + x] = 0.25 * temp[ym1 + x] + 0.5 * temp[y0 + x] + 0.25 * temp[yp1 + x];
    }
  }

  return output;
}

/**
 * Generates an RGBA tangent-space normal map combining macro 3D depth gradient and albedo-normalized high-pass micro-relief.
 */
export function computeNormalMapRGBA(
  depth: Float32Array,
  width: number,
  height: number,
  strength = 4.5,
  rgbaSource?: Uint8ClampedArray | Uint8Array
): Uint8ClampedArray {
  const total = width * height;
  const out = new Uint8ClampedArray(total * 4);

  let normHighPass: Float32Array | null = null;
  if (rgbaSource) {
    const lumaArr = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      const c4 = i * 4;
      lumaArr[i] =
        (0.299 * rgbaSource[c4] + 0.587 * rgbaSource[c4 + 1] + 0.114 * rgbaSource[c4 + 2]) / 255;
    }
    const broad = smoothFieldPasses(lumaArr, width, height, 10);
    normHighPass = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      const localAlbedo = Math.max(0.16, broad[i] * 0.76 + 0.16);
      normHighPass[i] = (lumaArr[i] - broad[i]) / localAlbedo;
    }
  }

  const sample = (x: number, y: number) => {
    const cx = Math.max(0, Math.min(width - 1, x));
    const cy = Math.max(0, Math.min(height - 1, y));
    const idx = cy * width + cx;
    let val = depth[idx];
    if (normHighPass) {
      val = val * 0.72 + normHighPass[idx] * 0.28;
    }
    return val;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dX = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dY = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dZ = 1.0;

      const invLen = 1.0 / Math.hypot(dX, dY, dZ);
      const nx = -dX * invLen;
      const ny = dY * invLen;
      const nz = dZ * invLen;

      const idx = (y * width + x) * 4;
      out[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }

  return out;
}

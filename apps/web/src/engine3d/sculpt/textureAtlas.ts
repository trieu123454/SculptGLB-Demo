import { ReconstructionParams } from '@sculpt-glb/shared-types';
import { segmentForegroundSubject } from './segmentation';
import {
  computeDepthField,
  computeDorsalSculptField,
  computeNormalMapRGBA,
  computeSilhouetteVolumeField,
  smoothFieldPasses,
} from './depthAndSculpt';

export interface ProcessedImageBundle {
  sourceDataUrl: string;
  cutoutPreviewDataUrl: string;
  depthMapDataUrl: string;
  normalMapDataUrl: string;
  metallicRoughnessMapDataUrl: string;
  gridWidth: number;
  gridHeight: number;
  rgbaBuffer: Uint8ClampedArray;
  colorCanvas: HTMLCanvasElement;
  clayCavityCanvas: HTMLCanvasElement;
  normalCanvas: HTMLCanvasElement;
  roughnessCanvas: HTMLCanvasElement;
  metalnessCanvas: HTMLCanvasElement;
}

export function drawProceduralEmblemCanvas(size = 512): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const cx = size / 2;
  const cy = size / 2;
  const rMax = size * 0.42;

  ctx.fillStyle = '#070b14';
  ctx.fillRect(0, 0, size, size);

  const outerGrad = ctx.createRadialGradient(cx, cy, rMax * 0.65, cx, cy, rMax);
  outerGrad.addColorStop(0, '#94a3b8');
  outerGrad.addColorStop(0.7, '#f8fafc');
  outerGrad.addColorStop(1, '#475569');

  ctx.save();
  ctx.translate(cx, cy);
  const teeth = 24;
  ctx.beginPath();
  for (let i = 0; i < teeth * 2; i++) {
    const angle = (i * Math.PI) / teeth;
    const rad = i % 2 === 0 ? rMax : rMax * 0.91;
    const x = Math.cos(angle) * rad;
    const y = Math.sin(angle) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = outerGrad;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(0, 0, rMax * 0.82, 0, Math.PI * 2);
  ctx.fillStyle = '#334155';
  ctx.fill();

  const wingGrad = ctx.createLinearGradient(-rMax * 0.7, -rMax * 0.7, rMax * 0.7, rMax * 0.7);
  wingGrad.addColorStop(0, '#fde68a');
  wingGrad.addColorStop(0.5, '#f59e0b');
  wingGrad.addColorStop(1, '#b45309');

  for (let k = 0; k < 8; k++) {
    ctx.save();
    ctx.rotate((k * Math.PI) / 4);
    ctx.beginPath();
    ctx.moveTo(0, -rMax * 0.78);
    ctx.lineTo(rMax * 0.17, -rMax * 0.22);
    ctx.lineTo(0, 0);
    ctx.lineTo(-rMax * 0.17, -rMax * 0.22);
    ctx.closePath();
    ctx.fillStyle = k % 2 === 0 ? wingGrad : '#e2e8f0';
    ctx.fill();
    ctx.restore();
  }

  const coreGrad = ctx.createRadialGradient(-rMax * 0.08, -rMax * 0.08, rMax * 0.03, 0, 0, rMax * 0.34);
  coreGrad.addColorStop(0, '#ffffff');
  coreGrad.addColorStop(0.45, '#fbbf24');
  coreGrad.addColorStop(0.85, '#b45309');
  coreGrad.addColorStop(1, '#475569');

  ctx.beginPath();
  ctx.arc(0, 0, rMax * 0.34, 0, Math.PI * 2);
  ctx.fillStyle = coreGrad;
  ctx.fill();

  ctx.restore();
  return canvas;
}

/**
 * Loads an image URL or procedural identifier and produces:
 * - Segmented Subject Cutout Preview
 * - De-haloed Albedo + Alpha Texture Canvas (`colorCanvas`)
 * - ZBrush/Blender Matte Gray Sculpting Clay Cavity & Curvature Map (`clayCavityCanvas`)
 * - High-definition 512px Multi-Scale Depth Map, Sobel Normal Map, Roughness Map & Metallic Map (for TRELLIS.2 / Hunyuan3D-2.1 / Pixal3D)
 */
export async function processImageFor3D(
  imageUrl: string,
  params: ReconstructionParams,
  customBackImageUrl?: string | null
): Promise<ProcessedImageBundle> {
  let rawCanvas: HTMLCanvasElement;

  if (imageUrl === 'procedural:falcon_shield') {
    rawCanvas = drawProceduralEmblemCanvas(768);
  } else {
    try {
      const img = await loadImageElement(imageUrl);
      rawCanvas = document.createElement('canvas');
      const maxTex = 768;
      const aspect = img.naturalWidth / Math.max(1, img.naturalHeight);
      rawCanvas.width = aspect >= 1 ? maxTex : Math.max(96, Math.round(maxTex * aspect));
      rawCanvas.height = aspect >= 1 ? Math.max(96, Math.round(maxTex / aspect)) : maxTex;
      const ctx = rawCanvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0, rawCanvas.width, rawCanvas.height);
    } catch {
      rawCanvas = drawProceduralEmblemCanvas(768);
    }
  }

  const aspect = rawCanvas.width / Math.max(1, rawCanvas.height);
  const targetRes = Math.max(64, Math.min(240, Math.round(params.resolution)));
  const gridWidth = aspect >= 1 ? targetRes : Math.max(64, Math.round(targetRes * aspect));
  const gridHeight = aspect >= 1 ? Math.max(64, Math.round(targetRes / aspect)) : targetRes;

  const gridCanvas = document.createElement('canvas');
  gridCanvas.width = gridWidth;
  gridCanvas.height = gridHeight;
  const gridCtx = gridCanvas.getContext('2d')!;
  gridCtx.drawImage(rawCanvas, 0, 0, gridWidth, gridHeight);
  const rgbaBuffer = gridCtx.getImageData(0, 0, gridWidth, gridHeight).data;

  // High-resolution 512px texture maps for razor-sharp sculptural detail
  const mapMax = 512;
  const mapW = aspect >= 1 ? mapMax : Math.max(128, Math.round(mapMax * aspect));
  const mapH = aspect >= 1 ? Math.max(128, Math.round(mapMax / aspect)) : mapMax;

  const mapCanvas = document.createElement('canvas');
  mapCanvas.width = mapW;
  mapCanvas.height = mapH;
  const mapCtx = mapCanvas.getContext('2d')!;
  mapCtx.drawImage(rawCanvas, 0, 0, mapW, mapH);
  const mapImgData = mapCtx.getImageData(0, 0, mapW, mapH);
  const mapRgba = mapImgData.data;

  // Optional Custom Back-View Reference Image uploaded by the user
  let customBackRgba: Uint8ClampedArray | null = null;
  if (customBackImageUrl) {
    try {
      const backImg = await loadImageElement(customBackImageUrl);
      const bCanvas = document.createElement('canvas');
      bCanvas.width = mapW;
      bCanvas.height = mapH;
      const bCtx = bCanvas.getContext('2d')!;
      bCtx.drawImage(backImg, 0, 0, mapW, mapH);
      customBackRgba = bCtx.getImageData(0, 0, mapW, mapH).data;
    } catch {
      customBackRgba = null;
    }
  }

  const useCutout = params.autoCutoutSubject || params.mode === 'subject_3d';
  const highMask = useCutout
    ? segmentForegroundSubject(mapRgba, mapW, mapH, {
        sensitivity: params.cutoutSensitivity,
        edgeTrim: params.edgeTrim,
        bgThreshold: params.bgThreshold,
      })
    : new Uint8Array(mapW * mapH).fill(1);

  // Compute exact pixel distance from silhouette boundary on the 512px map
  const mapTotal = mapW * mapH;
  const rimDistPx = new Float32Array(mapTotal);
  let minY = mapH - 1;
  let maxY = 0;
  let minX = mapW - 1;
  let maxX = 0;
  for (let y = 0; y < mapH; y++) {
    for (let x = 0; x < mapW; x++) {
      const i = y * mapW + x;
      if (highMask && highMask[i] === 0) {
        rimDistPx[i] = 0;
      } else {
        rimDistPx[i] = 999;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const bboxH = Math.max(8, maxY - minY + 1);
  const centerX = (minX + maxX) * 0.5;
  const halfBboxW = Math.max(4, (maxX - minX + 1) * 0.5);

  for (let y = 0; y < mapH; y++) {
    for (let x = 0; x < mapW; x++) {
      const idx = y * mapW + x;
      let d = rimDistPx[idx];
      if (d === 0) continue;
      if (x > 0) d = Math.min(d, rimDistPx[idx - 1] + 1);
      if (y > 0) d = Math.min(d, rimDistPx[idx - mapW] + 1);
      rimDistPx[idx] = d;
    }
  }
  for (let y = mapH - 1; y >= 0; y--) {
    for (let x = mapW - 1; x >= 0; x--) {
      const idx = y * mapW + x;
      let d = rimDistPx[idx];
      if (d === 0) continue;
      if (x < mapW - 1) d = Math.min(d, rimDistPx[idx + 1] + 1);
      if (y < mapH - 1) d = Math.min(d, rimDistPx[idx + mapW] + 1);
      rimDistPx[idx] = d;
    }
  }

  const cutoutCanvas = document.createElement('canvas');
  cutoutCanvas.width = mapW;
  cutoutCanvas.height = mapH;
  const cutoutCtx = cutoutCanvas.getContext('2d')!;
  const cutoutImgData = cutoutCtx.createImageData(mapW, mapH);

  // Inward Albedo Rim De-Lighting (`dehaloRgba`):
  // Strips the bright 2D rim-lighting highlight along the outermost 10px of the silhouette (`rimDistPx <= 10`)
  // by sampling the true interior material color at `rimDistPx >= 11`.
  const dehaloRgba = new Uint8ClampedArray(mapRgba);

  for (let y = 0; y < mapH; y++) {
    for (let x = 0; x < mapW; x++) {
      const i = y * mapW + x;
      const idx = i * 4;
      const dRim = rimDistPx[i];

      if (highMask[i]) {
        cutoutImgData.data[idx] = mapRgba[idx];
        cutoutImgData.data[idx + 1] = mapRgba[idx + 1];
        cutoutImgData.data[idx + 2] = mapRgba[idx + 2];
        cutoutImgData.data[idx + 3] = 255;
      } else {
        const checker = ((x >> 3) + (y >> 3)) & 1 ? 242 : 226;
        cutoutImgData.data[idx] = checker;
        cutoutImgData.data[idx + 1] = checker + 2;
        cutoutImgData.data[idx + 2] = checker + 5;
        cutoutImgData.data[idx + 3] = 255;
      }

      if (dRim <= 10) {
        let bestNi = i;
        let bestDist = dRim;
        for (let r = 2; r <= 12; r += 2) {
          for (let dy = -r; dy <= r; dy += r) {
            for (let dx = -r; dx <= r; dx += r) {
              const nx = x + dx;
              const ny = y + dy;
              if (nx >= 0 && nx < mapW && ny >= 0 && ny < mapH) {
                const ni = ny * mapW + nx;
                const nd = rimDistPx[ni];
                if (nd > bestDist) {
                  bestDist = nd;
                  bestNi = ni;
                }
              }
            }
          }
          if (bestDist >= 11) break;
        }

        const b4 = bestNi * 4;
        const intR = mapRgba[b4];
        const intG = mapRgba[b4 + 1];
        const intB = mapRgba[b4 + 2];

        if (dRim === 0) {
          dehaloRgba[idx] = intR;
          dehaloRgba[idx + 1] = intG;
          dehaloRgba[idx + 2] = intB;
        } else {
          const curR = mapRgba[idx];
          const curG = mapRgba[idx + 1];
          const curB = mapRgba[idx + 2];
          const curLum = 0.299 * curR + 0.587 * curG + 0.114 * curB;
          const intLum = 0.299 * intR + 0.587 * intG + 0.114 * intB;

          const tInward = Math.max(0, Math.min(1, (dRim - 1.5) / 8.5));
          const rimHighlightSuppression = curLum > intLum ? tInward * 0.35 : tInward;

          dehaloRgba[idx] = Math.round(intR + (curR - intR) * rimHighlightSuppression);
          dehaloRgba[idx + 1] = Math.round(intG + (curG - intG) * rimHighlightSuppression);
          dehaloRgba[idx + 2] = Math.round(intB + (curB - intB) * rimHighlightSuppression);
        }
      }
    }
  }
  cutoutCtx.putImageData(cutoutImgData, 0, 0);

  const highDepth = computeDepthField(dehaloRgba, mapW, mapH, {
    contrast: params.contrast,
    invert: params.invertDepth,
    smoothingPasses: params.smoothingPasses,
    bgThreshold: params.bgThreshold,
    baseShape: params.baseShape,
    bevelRim: params.bevelRim,
    detailSharpness: params.detailSharpness,
    volumeInflation: params.volumeInflation,
    subjectMask: useCutout ? highMask : undefined,
    engineArchitecture: params.engineArchitecture,
  });

  // Compute 512px Dorsal Sculpt Field (Hair Strands, Nape Collar, Spine, Scapulae, Rear Harness/Cape, Belt, Cloth Pleats, Greave Straps)
  const highVolume = computeSilhouetteVolumeField(highMask, mapW, mapH);
  const { dorsalDepth, dorsalMicroRelief } = computeDorsalSculptField(
    highMask,
    highVolume,
    mapW,
    mapH,
    {
      backSculptStyle: params.backSculptStyle,
      backHairDetail: params.backHairDetail,
      backClothFolds: params.backClothFolds,
      backSpineMuscleDepth: params.backSpineMuscleDepth,
      volumeInflation: params.volumeInflation,
    }
  );

  // Sample non-facial Cranium Crown / Hair / Helmet color from top of head (vBody < 0.055)
  let crownSumR = 0;
  let crownSumG = 0;
  let crownSumB = 0;
  let crownCnt = 0;
  for (let y = minY; y <= minY + Math.round(bboxH * 0.06); y++) {
    if (y < 0 || y >= mapH) continue;
    for (let x = minX; x <= maxX; x++) {
      const i = y * mapW + x;
      if (rimDistPx[i] >= 3) {
        const idx = i * 4;
        crownSumR += dehaloRgba[idx];
        crownSumG += dehaloRgba[idx + 1];
        crownSumB += dehaloRgba[idx + 2];
        crownCnt++;
      }
    }
  }
  const crownHairR = crownCnt > 0 ? (crownSumR / crownCnt) * 0.86 : 68;
  const crownHairG = crownCnt > 0 ? (crownSumG / crownCnt) * 0.86 : 72;
  const crownHairB = crownCnt > 0 ? (crownSumB / crownCnt) * 0.86 : 62;

  // Compute per-row Dorsal Material Base Color (strictly excluding central face & central chest so eyes/mouth/front-face NEVER leak onto the back!)
  const rowDorsalR = new Float32Array(mapH);
  const rowDorsalG = new Float32Array(mapH);
  const rowDorsalB = new Float32Array(mapH);
  let prevR = crownHairR;
  let prevG = crownHairG;
  let prevB = crownHairB;

  for (let y = 0; y < mapH; y++) {
    const vBody = Math.max(0, Math.min(1, (y - minY) / bboxH));
    if (vBody < 0.185) {
      // Head & Nape region: use clean occipital hair / helmet crown material, NEVER the front face (eyes/nose/mouth)
      let rimR = 0;
      let rimG = 0;
      let rimB = 0;
      let rimC = 0;
      for (let x = 0; x < mapW; x++) {
        const i = y * mapW + x;
        if (rimDistPx[i] >= 3 && rimDistPx[i] <= 6) {
          const idx = i * 4;
          rimR += dehaloRgba[idx];
          rimG += dehaloRgba[idx + 1];
          rimB += dehaloRgba[idx + 2];
          rimC++;
        }
      }
      if (rimC > 0) {
        prevR = crownHairR * 0.58 + (rimR / rimC) * 0.42;
        prevG = crownHairG * 0.58 + (rimG / rimC) * 0.42;
        prevB = crownHairB * 0.58 + (rimB / rimC) * 0.42;
      } else {
        prevR = crownHairR;
        prevG = crownHairG;
        prevB = crownHairB;
      }
    } else {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let cnt = 0;
      for (let x = 0; x < mapW; x++) {
        const i = y * mapW + x;
        if (rimDistPx[i] < 4) continue;
        const uAbs = Math.abs((x - centerX) / halfBboxW);
        // Exclude central chest / belt buckle center (uAbs < 0.16) so front-specific emblems don't mirror to the back
        if (uAbs < 0.16 && rimDistPx[i] > 9) continue;
        const idx = i * 4;
        sumR += dehaloRgba[idx];
        sumG += dehaloRgba[idx + 1];
        sumB += dehaloRgba[idx + 2];
        cnt++;
      }
      if (cnt > 0) {
        prevR = sumR / cnt;
        prevG = sumG / cnt;
        prevB = sumB / cnt;
      }
    }
    rowDorsalR[y] = prevR;
    rowDorsalG[y] = prevG;
    rowDorsalB[y] = prevB;
  }

  // Dual Front/Back Texture Atlas Canvases (`atlasW = mapW * 2`, `atlasH = mapH`):
  // Left half [0 .. mapW-1] = Front De-Haloed Subject Texture
  // Right half [mapW .. 2*mapW-1] = True Dorsal Back Material & Sculpted Hair/Cloth Texture (ZERO front-face leak!)
  const atlasW = mapW * 2;
  const atlasH = mapH;

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = atlasW;
  colorCanvas.height = atlasH;
  const colorCtx = colorCanvas.getContext('2d')!;
  const colorAtlasData = colorCtx.createImageData(atlasW, atlasH);

  const clayCavityCanvas = document.createElement('canvas');
  clayCavityCanvas.width = atlasW;
  clayCavityCanvas.height = atlasH;
  const clayCtx = clayCavityCanvas.getContext('2d')!;
  const clayAtlasData = clayCtx.createImageData(atlasW, atlasH);

  const depthCanvas = document.createElement('canvas');
  depthCanvas.width = mapW;
  depthCanvas.height = mapH;
  const depthCtx = depthCanvas.getContext('2d')!;
  const depthImgData = depthCtx.createImageData(mapW, mapH);

  const roughnessCanvas = document.createElement('canvas');
  roughnessCanvas.width = atlasW;
  roughnessCanvas.height = atlasH;
  const roughCtx = roughnessCanvas.getContext('2d')!;
  const roughAtlasData = roughCtx.createImageData(atlasW, atlasH);

  const metalnessCanvas = document.createElement('canvas');
  metalnessCanvas.width = atlasW;
  metalnessCanvas.height = atlasH;
  const metalCtx = metalnessCanvas.getContext('2d')!;
  const metalAtlasData = metalCtx.createImageData(atlasW, atlasH);

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = atlasW;
  normalCanvas.height = atlasH;
  const normalCtx = normalCanvas.getContext('2d')!;
  const normalAtlasData = normalCtx.createImageData(atlasW, atlasH);

  // Compute Albedo-Invariant Multi-Scale High-Pass Crevice Field for Front Sculpting Gray Clay
  const mapLuma = new Float32Array(mapTotal);
  for (let i = 0; i < mapTotal; i++) {
    const idx = i * 4;
    mapLuma[i] =
      (0.299 * dehaloRgba[idx] + 0.587 * dehaloRgba[idx + 1] + 0.114 * dehaloRgba[idx + 2]) / 255;
  }
  const lumaFine = smoothFieldPasses(mapLuma, mapW, mapH, 1);
  const lumaMid = smoothFieldPasses(mapLuma, mapW, mapH, 5);
  const lumaBroad = smoothFieldPasses(mapLuma, mapW, mapH, 14);
  const depthMid = smoothFieldPasses(highDepth, mapW, mapH, 6);

  // Multi-scale high-pass crevice bands on dorsalMicroRelief & dorsalDepth for razor-sharp 512px dorsal hair strands, braids, stitches & cloth folds
  const dorsalMicroFine = smoothFieldPasses(dorsalMicroRelief, mapW, mapH, 1);
  const dorsalMicroMid = smoothFieldPasses(dorsalMicroRelief, mapW, mapH, 4);
  const dorsalMicroBroad = smoothFieldPasses(dorsalMicroRelief, mapW, mapH, 10);
  const dorsalDepthMid = smoothFieldPasses(dorsalDepth, mapW, mapH, 5);

  // Build a high-contrast 512px dorsal surface RGBA buffer so computeNormalMapRGBA extracts dual-source micro-normals for every hair strand & stitch
  const dorsalSyntheticRgba = new Uint8ClampedArray(mapTotal * 4);
  for (let y = 0; y < mapH; y++) {
    for (let x = 0; x < mapW; x++) {
      const i = y * mapW + x;
      const idx = i * 4;
      const dStrand = dorsalMicroRelief[i] - dorsalMicroFine[i];
      const dFine = dorsalMicroFine[i] - dorsalMicroMid[i];
      const dMid = dorsalMicroMid[i] - dorsalMicroBroad[i];
      const dGeom = dorsalDepth[i] - dorsalDepthMid[i];
      const lumByte = Math.max(
        0,
        Math.min(
          255,
          Math.round((0.5 + dStrand * 1.45 + dFine * 1.35 + dMid * 0.95 + dGeom * 1.8) * 255)
        )
      );
      dorsalSyntheticRgba[idx] = lumByte;
      dorsalSyntheticRgba[idx + 1] = lumByte;
      dorsalSyntheticRgba[idx + 2] = lumByte;
      dorsalSyntheticRgba[idx + 3] = 255;
    }
  }

  const normalRgba = computeNormalMapRGBA(
    highDepth,
    mapW,
    mapH,
    3.6 + params.detailSharpness * 1.45,
    dehaloRgba
  );

  // True 512px Dorsal Normal Map computed from dorsalDepth + dorsalSyntheticRgba (or customBackRgba if uploaded by the user)
  const dorsalNormalRgba = computeNormalMapRGBA(
    dorsalDepth,
    mapW,
    mapH,
    5.8 + params.detailSharpness * 1.75,
    customBackRgba ?? dorsalSyntheticRgba
  );

  for (let y = 0; y < mapH; y++) {
    const vBody = Math.max(0, Math.min(1, (y - minY) / bboxH));
    for (let x = 0; x < mapW; x++) {
      const i = y * mapW + x;
      const idx = i * 4;
      const dVal = Math.round(highDepth[i] * 255);
      depthImgData.data[idx] = dVal;
      depthImgData.data[idx + 1] = dVal;
      depthImgData.data[idx + 2] = dVal;
      depthImgData.data[idx + 3] = 255;

      const localAlbedo = Math.max(0.16, lumaBroad[i] * 0.76 + 0.16);
      const rawStrandCrevice = (mapLuma[i] - lumaFine[i]) / localAlbedo;
      const fineCrevice = (lumaFine[i] - lumaMid[i]) / localAlbedo;
      const midCrevice = (lumaMid[i] - lumaBroad[i]) / localAlbedo;
      const geomCrevice = highDepth[i] - depthMid[i];

      const tRim = Math.max(0, Math.min(1, (rimDistPx[i] - 2.0) / 7.5));
      const interiorFade = tRim * tRim * (3 - 2 * tRim);

      const creviceSignal =
        (rawStrandCrevice * 0.85 + fineCrevice * 1.25 + midCrevice * 0.88 + geomCrevice * 1.9) *
        interiorFade;
      const cavityShade = Math.max(0.26, Math.min(0.98, 0.82 + creviceSignal * 0.64));
      const clayGray = Math.round(cavityShade * 234);

      const r = dehaloRgba[idx] / 255;
      const g = dehaloRgba[idx + 1] / 255;
      const b = dehaloRgba[idx + 2] / 255;
      const cMax = Math.max(r, g, b);
      const cMin = Math.min(r, g, b);
      const sat = cMax > 0.02 ? (cMax - cMin) / cMax : 0;
      const specPeak = Math.max(0, fineCrevice * 1.4 + midCrevice * 0.9);
      const armorMetalHeuristic = Math.max(
        0.04,
        Math.min(0.92, (1.0 - sat * 1.25) * 0.42 + specPeak * 0.85)
      );
      const mVal = Math.round(armorMetalHeuristic * interiorFade * 255);
      const rVal = Math.round(
        Math.max(58, Math.min(238, 208 - armorMetalHeuristic * 75 - creviceSignal * 48))
      );

      const tNormRim = Math.max(0, Math.min(1, (rimDistPx[i] - 2.5) / 12.0));
      const normFade = tNormRim * tNormRim * (3 - 2 * tNormRim);
      const nxVal = Math.round(128 + (normalRgba[idx] - 128) * normFade);
      const nyVal = Math.round(128 + (normalRgba[idx + 1] - 128) * normFade);
      const nzVal = Math.round(255 - (255 - normalRgba[idx + 2]) * normFade);

      // 1. Write Left Half of Atlas (Front Shell: x in [0 .. mapW-1])
      const fAtlasIdx = (y * atlasW + x) * 4;
      colorAtlasData.data[fAtlasIdx] = dehaloRgba[idx];
      colorAtlasData.data[fAtlasIdx + 1] = dehaloRgba[idx + 1];
      colorAtlasData.data[fAtlasIdx + 2] = dehaloRgba[idx + 2];
      colorAtlasData.data[fAtlasIdx + 3] = 255;

      clayAtlasData.data[fAtlasIdx] = clayGray;
      clayAtlasData.data[fAtlasIdx + 1] = clayGray;
      clayAtlasData.data[fAtlasIdx + 2] = Math.min(255, clayGray + 2);
      clayAtlasData.data[fAtlasIdx + 3] = 255;

      roughAtlasData.data[fAtlasIdx] = rVal;
      roughAtlasData.data[fAtlasIdx + 1] = rVal;
      roughAtlasData.data[fAtlasIdx + 2] = rVal;
      roughAtlasData.data[fAtlasIdx + 3] = 255;

      metalAtlasData.data[fAtlasIdx] = mVal;
      metalAtlasData.data[fAtlasIdx + 1] = rVal;
      metalAtlasData.data[fAtlasIdx + 2] = mVal;
      metalAtlasData.data[fAtlasIdx + 3] = 255;

      normalAtlasData.data[fAtlasIdx] = nxVal;
      normalAtlasData.data[fAtlasIdx + 1] = nyVal;
      normalAtlasData.data[fAtlasIdx + 2] = nzVal;
      normalAtlasData.data[fAtlasIdx + 3] = 255;

      // 2. Write Right Half of Atlas (Dorsal Back Shell: x + mapW in [mapW .. 2*mapW-1])
      // At the silhouette rim (rimDistPx <= 2), dorsalBlend == 0 so Dorsal RGB == Front De-Lighted RGB (seamless 90° weld).
      // By rimDistPx >= 6.5, dorsalBlend == 1.0 (100% pure Dorsal Hair / Spine / Armor / Cloth Relief — ZERO front-face leak!).
      const tBack = Math.max(0, Math.min(1, (rimDistPx[i] - 2.0) / 4.5));
      const dorsalBlend = tBack * tBack * (3 - 2 * tBack);

      const uBody = (x - centerX) / halfBboxW;
      const absU = Math.abs(uBody);

      // Multi-band dorsal crevice signal (1px strand + 4px lock/stitch + 10px structural fold + depth crevice)
      const dStrandCrevice = dorsalMicroRelief[i] - dorsalMicroFine[i];
      const dFineCrevice = dorsalMicroFine[i] - dorsalMicroMid[i];
      const dMidCrevice = dorsalMicroMid[i] - dorsalMicroBroad[i];
      const dGeomCrevice = dorsalDepth[i] - dorsalDepthMid[i];

      // On peripheral limbs (outer shoulder pauldrons |uBody| > 0.25 && vBody > 0.16, forearm bracers, hands, and lower legs/boots vBody > 0.72),
      // blend in 45% of the non-facial photographic armor/leather micro-grain so limb armor wraps 360° while Head & Torso stay 100% front-free!
      const isPeripheralLimb =
        vBody > 0.215
          ? Math.max(0, Math.min(1, (absU - 0.24) / 0.05)) *
              Math.max(0, Math.min(1, (vBody - 0.16) / 0.04)) +
            Math.max(0, Math.min(1, (vBody - 0.72) / 0.05))
          : 0;
      const limbMicroGrain =
        Math.min(0.45, isPeripheralLimb * 0.45) *
        (rawStrandCrevice * 0.65 + fineCrevice * 0.55);

      const dorsalCreviceSignal =
        (dorsalMicroRelief[i] * 0.42 +
          dStrandCrevice * 1.35 +
          dFineCrevice * 1.48 +
          dMidCrevice * 0.96 +
          dGeomCrevice * 2.15 +
          limbMicroGrain) *
        interiorFade;

      const dorsalShade = Math.max(
        0.44,
        Math.min(1.28, 0.88 + 0.46 * dorsalCreviceSignal)
      );

      // On peripheral limbs (pauldrons, bracers, hands, greaves, boots), blend base material hue with local de-haloed limb color
      const limbHueWeight = Math.min(0.55, isPeripheralLimb * 0.55);
      const baseDorsalR =
        rowDorsalR[y] * (1 - limbHueWeight) + dehaloRgba[idx] * limbHueWeight;
      const baseDorsalG =
        rowDorsalG[y] * (1 - limbHueWeight) + dehaloRgba[idx + 1] * limbHueWeight;
      const baseDorsalB =
        rowDorsalB[y] * (1 - limbHueWeight) + dehaloRgba[idx + 2] * limbHueWeight;

      const targetBackR = customBackRgba ? customBackRgba[idx] : baseDorsalR * dorsalShade;
      const targetBackG = customBackRgba ? customBackRgba[idx + 1] : baseDorsalG * dorsalShade;
      const targetBackB = customBackRgba ? customBackRgba[idx + 2] : baseDorsalB * dorsalShade;

      const backR = Math.round(dehaloRgba[idx] * (1 - dorsalBlend) + targetBackR * dorsalBlend);
      const backG = Math.round(dehaloRgba[idx + 1] * (1 - dorsalBlend) + targetBackG * dorsalBlend);
      const backB = Math.round(dehaloRgba[idx + 2] * (1 - dorsalBlend) + targetBackB * dorsalBlend);

      const bAtlasIdx = (y * atlasW + (mapW + x)) * 4;
      colorAtlasData.data[bAtlasIdx] = Math.max(0, Math.min(255, backR));
      colorAtlasData.data[bAtlasIdx + 1] = Math.max(0, Math.min(255, backG));
      colorAtlasData.data[bAtlasIdx + 2] = Math.max(0, Math.min(255, backB));
      colorAtlasData.data[bAtlasIdx + 3] = 255;

      // Pure Dorsal Clay Cavity Shade: 0% front face clay leak inside the back shell, with razor-sharp V-crevice contrast!
      const dorsalCavityVal = Math.max(
        0.24,
        Math.min(0.98, 0.82 + dorsalCreviceSignal * 0.68)
      );
      const pureDorsalClay = Math.round(dorsalCavityVal * 234);
      const backClay = Math.round(clayGray * (1 - dorsalBlend) + pureDorsalClay * dorsalBlend);
      clayAtlasData.data[bAtlasIdx] = backClay;
      clayAtlasData.data[bAtlasIdx + 1] = backClay;
      clayAtlasData.data[bAtlasIdx + 2] = Math.min(255, backClay + 2);
      clayAtlasData.data[bAtlasIdx + 3] = 255;

      const backRough = Math.round(
        Math.max(54, Math.min(238, 198 - dorsalCreviceSignal * 64))
      );
      const backMetal = Math.round(
        Math.max(
          10,
          Math.min(218, (0.16 + Math.max(0, dorsalCreviceSignal) * 0.45) * interiorFade * 255)
        )
      );
      roughAtlasData.data[bAtlasIdx] = backRough;
      roughAtlasData.data[bAtlasIdx + 1] = backRough;
      roughAtlasData.data[bAtlasIdx + 2] = backRough;
      roughAtlasData.data[bAtlasIdx + 3] = 255;

      metalAtlasData.data[bAtlasIdx] = backMetal;
      metalAtlasData.data[bAtlasIdx + 1] = backRough;
      metalAtlasData.data[bAtlasIdx + 2] = backMetal;
      metalAtlasData.data[bAtlasIdx + 3] = 255;

      // Pure Dorsal Tangent-Space Normal Map from dorsalDepth + dorsalSyntheticRgba:
      const dnx = Math.round(128 + (dorsalNormalRgba[idx] - 128) * normFade);
      const dny = Math.round(128 + (dorsalNormalRgba[idx + 1] - 128) * normFade);
      const dnz = Math.round(255 - (255 - dorsalNormalRgba[idx + 2]) * normFade);
      normalAtlasData.data[bAtlasIdx] = dnx;
      normalAtlasData.data[bAtlasIdx + 1] = dny;
      normalAtlasData.data[bAtlasIdx + 2] = dnz;
      normalAtlasData.data[bAtlasIdx + 3] = 255;
    }
  }

  colorCtx.putImageData(colorAtlasData, 0, 0);
  clayCtx.putImageData(clayAtlasData, 0, 0);
  depthCtx.putImageData(depthImgData, 0, 0);
  roughCtx.putImageData(roughAtlasData, 0, 0);
  metalCtx.putImageData(metalAtlasData, 0, 0);
  normalCtx.putImageData(normalAtlasData, 0, 0);

  // Create single-panel 512px normal preview for the 4-map inspector modal
  const normalPreviewCanvas = document.createElement('canvas');
  normalPreviewCanvas.width = mapW;
  normalPreviewCanvas.height = mapH;
  normalPreviewCanvas
    .getContext('2d')!
    .putImageData(new ImageData(new Uint8ClampedArray(normalRgba), mapW, mapH), 0, 0);

  return {
    sourceDataUrl: rawCanvas.toDataURL('image/jpeg', 0.92),
    cutoutPreviewDataUrl: cutoutCanvas.toDataURL('image/png'),
    depthMapDataUrl: depthCanvas.toDataURL('image/png'),
    normalMapDataUrl: normalPreviewCanvas.toDataURL('image/png'),
    metallicRoughnessMapDataUrl: metalnessCanvas.toDataURL('image/png'),
    gridWidth,
    gridHeight,
    rgbaBuffer,
    colorCanvas,
    clayCavityCanvas,
    normalCanvas,
    roughnessCanvas,
    metalnessCanvas,
  };
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

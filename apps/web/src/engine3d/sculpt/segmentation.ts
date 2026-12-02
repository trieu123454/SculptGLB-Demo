/**
 * Automatically segments the foreground subject (character, creature, product, statue) from the background:
 * 1. Native alpha channel if transparent PNG/WebP
 * 2. Row-interpolated left/right studio backdrop model + perimeter color cluster matching
 * 3. Edge-barrier flood fill from borders + enclosed background gap detection (e.g. gaps between arms & torso)
 * 4. Smart hole filtering: fills tiny internal dark features (< 1.2% area, such as eyes/nostrils/rivets)
 *    while keeping true background openings (between legs or arms) cleanly cut out.
 */
export function segmentForegroundSubject(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  options: {
    sensitivity: number;
    edgeTrim: number;
    bgThreshold: number;
  }
): Uint8Array {
  const total = width * height;
  const mask = new Uint8Array(total);

  // 1. Check if image already has an explicit alpha mask
  let transparentCount = 0;
  for (let i = 0; i < total; i++) {
    if (rgba[i * 4 + 3] < 210) {
      transparentCount++;
    }
  }

  if (transparentCount > total * 0.03) {
    for (let i = 0; i < total; i++) {
      mask[i] = rgba[i * 4 + 3] > 64 ? 1 : 0;
    }
    return refineSubjectMaskTopology(mask, width, height, options.edgeTrim);
  }

  // 2. Perceptual luminance & combined RGB + luminance Sobel gradient magnitude
  const lum = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    lum[i] = (0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]) / 255;
  }

  const gradMag = new Float32Array(total);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      const gx = lum[idx + 1] - lum[idx - 1];
      const gy = lum[idx + width] - lum[idx - width];
      const lumGrad = Math.hypot(gx, gy);

      const pR = (idx + 1) * 4;
      const pL = (idx - 1) * 4;
      const pD = (idx + width) * 4;
      const pU = (idx - width) * 4;
      const rgbGradX = Math.hypot(
        rgba[pR] - rgba[pL],
        rgba[pR + 1] - rgba[pL + 1],
        rgba[pR + 2] - rgba[pL + 2]
      ) / 255;
      const rgbGradY = Math.hypot(
        rgba[pD] - rgba[pU],
        rgba[pD + 1] - rgba[pU + 1],
        rgba[pD + 2] - rgba[pU + 2]
      ) / 255;
      const rgbGrad = Math.hypot(rgbGradX, rgbGradY) * 0.58;

      gradMag[idx] = Math.max(lumGrad, rgbGrad);
    }
  }

  // 3. Build row-by-row left & right border background color profile (handles vertical floor/backdrop lighting gradients!)
  const bgLeftR = new Float32Array(height);
  const bgLeftG = new Float32Array(height);
  const bgLeftB = new Float32Array(height);
  const bgRightR = new Float32Array(height);
  const bgRightG = new Float32Array(height);
  const bgRightB = new Float32Array(height);

  const sampleSpan = Math.max(2, Math.floor(width * 0.04));
  for (let y = 0; y < height; y++) {
    let lr = 0, lg = 0, lb = 0;
    let rr = 0, rg = 0, rb = 0;
    for (let dx = 0; dx < sampleSpan; dx++) {
      const iL = (y * width + dx) * 4;
      lr += rgba[iL];
      lg += rgba[iL + 1];
      lb += rgba[iL + 2];

      const iR = (y * width + (width - 1 - dx)) * 4;
      rr += rgba[iR];
      rg += rgba[iR + 1];
      rb += rgba[iR + 2];
    }
    bgLeftR[y] = lr / sampleSpan;
    bgLeftG[y] = lg / sampleSpan;
    bgLeftB[y] = lb / sampleSpan;
    bgRightR[y] = rr / sampleSpan;
    bgRightG[y] = rg / sampleSpan;
    bgRightB[y] = rb / sampleSpan;
  }

  // Also collect outer border color clusters
  const borderSamples: Array<[number, number, number]> = [];
  const marginX = Math.max(1, Math.floor(width * 0.04));
  const marginY = Math.max(1, Math.floor(height * 0.04));
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      if (x < marginX || x >= width - marginX || y < marginY || y >= height - marginY) {
        const idx = (y * width + x) * 4;
        borderSamples.push([rgba[idx], rgba[idx + 1], rgba[idx + 2]]);
      }
    }
  }
  const clusters = buildColorClusters(borderSamples, 8);

  const sens = Math.max(0.1, Math.min(0.95, options.sensitivity));
  const clusterDistThreshold = 13 + sens * 25;
  const rowBackdropThreshold = 11 + sens * 22;
  const stepDistThreshold = 5.5 + sens * 10.5;
  const edgeBarrierThreshold = Math.max(0.022, 0.068 - sens * 0.036);

  const colorDistToBg = (x: number, y: number, pixelIdx: number): number => {
    const r = rgba[pixelIdx * 4];
    const g = rgba[pixelIdx * 4 + 1];
    const b = rgba[pixelIdx * 4 + 2];

    // Distance to row-interpolated studio backdrop color + chromatic hue separation
    const u = x / Math.max(1, width - 1);
    const expR = bgLeftR[y] * (1 - u) + bgRightR[y] * u;
    const expG = bgLeftG[y] * (1 - u) + bgRightG[y] * u;
    const expB = bgLeftB[y] * (1 - u) + bgRightB[y] * u;
    const warmShift = Math.max(0, r - b - (expR - expB), g - b - (expG - expB));
    const chromaPenalty = warmShift > 5.0 ? (warmShift - 5.0) * 1.35 : 0;

    let minD = Math.hypot(r - expR, g - expG, b - expB);
    for (let c = 0; c < clusters.length; c++) {
      const d = Math.hypot(r - clusters[c][0], g - clusters[c][1], b - clusters[c][2]);
      if (d < minD) minD = d;
    }
    return minD + chromaPenalty;
  };

  // 4. Flood-fill background from all 4 outer borders
  const isBackground = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const trySeedBorder = (x: number, y: number) => {
    const idx = y * width + x;
    if (isBackground[idx]) return;
    const dBg = colorDistToBg(x, y, idx);
    if (dBg <= clusterDistThreshold * 1.35 || lum[idx] <= options.bgThreshold) {
      isBackground[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    trySeedBorder(x, 0);
    trySeedBorder(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    trySeedBorder(0, y);
    trySeedBorder(width - 1, y);
  }

  const dxs = [-1, 1, 0, 0, -1, 1, -1, 1];
  const dys = [0, 0, -1, 1, -1, -1, 1, 1];
  while (head < tail) {
    const curr = queue[head++];
    const cx = curr % width;
    const cy = (curr - cx) / width;
    const cr = rgba[curr * 4];
    const cg = rgba[curr * 4 + 1];
    const cb = rgba[curr * 4 + 2];

    for (let n = 0; n < 8; n++) {
      const nx = cx + dxs[n];
      const ny = cy + dys[n];
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const next = ny * width + nx;
      if (isBackground[next]) continue;

      const nr = rgba[next * 4];
      const ng = rgba[next * 4 + 1];
      const nb = rgba[next * 4 + 2];
      // True cool-navy studio backdrop pixels have strictly higher blue than red and green (protects dark brown/black beard & armor!)
      const isCoolDarkBackdrop = nb >= nr + 6 && nb >= ng + 5 && lum[next] < 0.32;
      const localBarrier = isCoolDarkBackdrop
        ? edgeBarrierThreshold * 1.35
        : edgeBarrierThreshold;
      if (gradMag[next] > localBarrier) continue;

      const stepDelta = Math.hypot(nr - cr, ng - cg, nb - cb);
      const bgDelta = colorDistToBg(nx, ny, next);
      const localClusterThresh = isCoolDarkBackdrop
        ? clusterDistThreshold * 1.22
        : clusterDistThreshold;
      const localStepThresh = isCoolDarkBackdrop
        ? stepDistThreshold * 1.20
        : stepDistThreshold;

      if (
        (stepDelta <= localStepThresh && bgDelta <= localClusterThresh) ||
        (options.bgThreshold > 0 && lum[next] < options.bgThreshold)
      ) {
        isBackground[next] = 1;
        queue[tail++] = next;
      }
    }
  }

  for (let i = 0; i < total; i++) {
    mask[i] = isBackground[i] ? 0 : 1;
  }

  // Safeguard if image has almost no border contrast
  let fgCount = 0;
  for (let i = 0; i < total; i++) fgCount += mask[i];

  if (fgCount < total * 0.02 || fgCount > total * 0.96) {
    for (let y = 0; y < height; y++) {
      const ny = (y / Math.max(1, height - 1)) * 2 - 1;
      for (let x = 0; x < width; x++) {
        const nx = (x / Math.max(1, width - 1)) * 2 - 1;
        const idx = y * width + x;
        const rDist = Math.hypot(nx, ny);
        const dBg = colorDistToBg(x, y, idx);
        mask[idx] = dBg > clusterDistThreshold * 0.62 && rDist < 0.92 ? 1 : 0;
      }
    }
  }

  return refineSubjectMaskTopology(mask, width, height, options.edgeTrim);
}

function buildColorClusters(
  samples: Array<[number, number, number]>,
  k: number
): Array<[number, number, number]> {
  if (samples.length === 0) return [[0, 0, 0]];
  const centers: Array<[number, number, number]> = [samples[0]];

  while (centers.length < k && centers.length < samples.length) {
    let bestSample = samples[0];
    let bestMinDist = -1;
    for (let i = 0; i < samples.length; i += 3) {
      const s = samples[i];
      let minDist = 999999;
      for (const c of centers) {
        const d = (s[0] - c[0]) ** 2 + (s[1] - c[1]) ** 2 + (s[2] - c[2]) ** 2;
        if (d < minDist) minDist = d;
      }
      if (minDist > bestMinDist) {
        bestMinDist = minDist;
        bestSample = s;
      }
    }
    centers.push([...bestSample]);
  }

  for (let iter = 0; iter < 2; iter++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (const s of samples) {
      let bestIdx = 0;
      let bestD = 999999;
      for (let c = 0; c < centers.length; c++) {
        const d =
          (s[0] - centers[c][0]) ** 2 +
          (s[1] - centers[c][1]) ** 2 +
          (s[2] - centers[c][2]) ** 2;
        if (d < bestD) {
          bestD = d;
          bestIdx = c;
        }
      }
      sums[bestIdx][0] += s[0];
      sums[bestIdx][1] += s[1];
      sums[bestIdx][2] += s[2];
      sums[bestIdx][3] += 1;
    }
    for (let c = 0; c < centers.length; c++) {
      if (sums[c][3] > 0) {
        centers[c] = [
          sums[c][0] / sums[c][3],
          sums[c][1] / sums[c][3],
          sums[c][2] / sums[c][3],
        ];
      }
    }
  }

  return centers;
}

/**
 * Cleans up a raw binary subject mask:
 * 1. Keeps the primary central connected subject component(s)
 * 2. Fills small enclosed interior holes (< 2.5% of image area, e.g. dark eyes, nostrils, belt buckles)
 *    while preserving true background gaps (like the gap between arms and torso!)
 * 3. Applies optional silhouette erosion (edgeTrim) to remove background color halos
 */
export function refineSubjectMaskTopology(
  rawMask: Uint8Array,
  width: number,
  height: number,
  edgeTrim: number
): Uint8Array {
  const total = width * height;
  const labels = new Int32Array(total);
  const queue = new Int32Array(total);
  let currentLabel = 0;

  const compStats: Array<{
    label: number;
    area: number;
    centerWeight: number;
  }> = [];

  for (let i = 0; i < total; i++) {
    if (rawMask[i] === 1 && labels[i] === 0) {
      currentLabel++;
      let head = 0;
      let tail = 0;
      queue[tail++] = i;
      labels[i] = currentLabel;
      let area = 0;
      let centerWeight = 0;

      while (head < tail) {
        const curr = queue[head++];
        area++;
        const cx = curr % width;
        const cy = (curr - cx) / width;
        const nx = (cx / Math.max(1, width - 1)) * 2 - 1;
        const ny = (cy / Math.max(1, height - 1)) * 2 - 1;
        const distCenter = Math.hypot(nx, ny);
        centerWeight += Math.max(0.1, 1.35 - distCenter);

        if (cx > 0 && rawMask[curr - 1] === 1 && labels[curr - 1] === 0) {
          labels[curr - 1] = currentLabel;
          queue[tail++] = curr - 1;
        }
        if (cx < width - 1 && rawMask[curr + 1] === 1 && labels[curr + 1] === 0) {
          labels[curr + 1] = currentLabel;
          queue[tail++] = curr + 1;
        }
        if (cy > 0 && rawMask[curr - width] === 1 && labels[curr - width] === 0) {
          labels[curr - width] = currentLabel;
          queue[tail++] = curr - width;
        }
        if (cy < height - 1 && rawMask[curr + width] === 1 && labels[curr + width] === 0) {
          labels[curr + width] = currentLabel;
          queue[tail++] = curr + width;
        }
      }

      compStats.push({ label: currentLabel, area, centerWeight });
    }
  }

  let cleaned: Uint8Array = new Uint8Array(total);
  if (compStats.length === 0) {
    cleaned.fill(1);
    return cleaned;
  }

  compStats.sort((a, b) => b.centerWeight - a.centerWeight);
  const bestScore = compStats[0].centerWeight;
  const bestArea = compStats[0].area;
  const keepLabels = new Set<number>([compStats[0].label]);

  for (let i = 1; i < compStats.length; i++) {
    if (compStats[i].centerWeight >= bestScore * 0.22 && compStats[i].area >= bestArea * 0.14) {
      keepLabels.add(compStats[i].label);
    }
  }

  for (let i = 0; i < total; i++) {
    cleaned[i] = keepLabels.has(labels[i]) ? 1 : 0;
  }

  // Morphological closing by 1px to bridge tiny 1px cracks
  cleaned = dilateBinaryMask(cleaned, width, height);
  cleaned = erodeBinaryMask(cleaned, width, height);

  // Connected-components on background (0) to distinguish exterior/large gaps vs small interior holes (eyes/rivets)
  const bgVisited = new Uint8Array(total);
  const maxInteriorHoleArea = Math.max(16, Math.floor(total * 0.025));

  for (let i = 0; i < total; i++) {
    if (cleaned[i] === 0 && bgVisited[i] === 0) {
      let head = 0;
      let tail = 0;
      queue[tail++] = i;
      bgVisited[i] = 1;
      let touchesBorder = false;

      while (head < tail) {
        const curr = queue[head++];
        const cx = curr % width;
        const cy = (curr - cx) / width;
        if (cx === 0 || cx === width - 1 || cy === 0 || cy === height - 1) {
          touchesBorder = true;
        }

        if (cx > 0 && cleaned[curr - 1] === 0 && bgVisited[curr - 1] === 0) {
          bgVisited[curr - 1] = 1;
          queue[tail++] = curr - 1;
        }
        if (cx < width - 1 && cleaned[curr + 1] === 0 && bgVisited[curr + 1] === 0) {
          bgVisited[curr + 1] = 1;
          queue[tail++] = curr + 1;
        }
        if (cy > 0 && cleaned[curr - width] === 0 && bgVisited[curr - width] === 0) {
          bgVisited[curr - width] = 1;
          queue[tail++] = curr - width;
        }
        if (cy < height - 1 && cleaned[curr + width] === 0 && bgVisited[curr + width] === 0) {
          bgVisited[curr + width] = 1;
          queue[tail++] = curr + width;
        }
      }

      // If this background hole is completely enclosed inside the subject AND small (< 2.5% area), fill it!
      if (!touchesBorder && tail <= maxInteriorHoleArea) {
        for (let k = 0; k < tail; k++) {
          cleaned[queue[k]] = 1;
        }
      }
    }
  }

  // Optional edge trim to strip away any 1-3px background color halo along the boundary
  const trims = Math.max(0, Math.min(4, Math.round(edgeTrim)));
  for (let t = 0; t < trims; t++) {
    const eroded = erodeBinaryMask(cleaned, width, height);
    let sum = 0;
    for (let i = 0; i < total; i++) sum += eroded[i];
    if (sum > total * 0.02) {
      cleaned = eroded;
    }
  }

  return cleaned;
}

function dilateBinaryMask(mask: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (
        mask[idx] ||
        (x > 0 && mask[idx - 1]) ||
        (x < width - 1 && mask[idx + 1]) ||
        (y > 0 && mask[idx - width]) ||
        (y < height - 1 && mask[idx + width])
      ) {
        out[idx] = 1;
      }
    }
  }
  return out;
}

function erodeBinaryMask(mask: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      if (
        mask[idx] &&
        mask[idx - 1] &&
        mask[idx + 1] &&
        mask[idx - width] &&
        mask[idx + width]
      ) {
        out[idx] = 1;
      }
    }
  }
  return out;
}

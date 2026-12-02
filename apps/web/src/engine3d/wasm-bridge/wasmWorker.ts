export interface WasmMeshMetricsRequest {
  id: number;
  type: 'mesh_metrics';
  positions: Float32Array;
  indices: Uint32Array;
  mmPerUnit: number;
}

export interface WasmMeshMetricsResponse {
  id: number;
  type: 'mesh_metrics_result';
  widthMM: number;
  heightMM: number;
  depthMM: number;
  surfaceAreaMM2: number;
  backend: 'rust-wasm' | 'ts-worker-fallback';
}

interface RustWasmExports {
  default?: () => Promise<unknown>;
  wasm_compute_bounding_box_mm: (positions: Float32Array, mmPerUnit: number) => Float32Array;
  wasm_compute_surface_area_mm2: (positions: Float32Array, indices: Uint32Array, mmPerUnit: number) => number;
}

let rustMod: RustWasmExports | null = null;
let attemptedLoad = false;

async function tryLoadRustWasm(): Promise<RustWasmExports | null> {
  if (attemptedLoad) return rustMod;
  attemptedLoad = true;
  try {
    // Load compiled wasm-pack artifact from runtime path if built (`npm run wasm:build`)
    const wasmEntry = '/wasm/sculpt_glb_wasm_engine.js';
    const mod = (await import(/* @vite-ignore */ wasmEntry)) as RustWasmExports;
    if (typeof mod.default === 'function') {
      await mod.default();
    }
    if (typeof mod.wasm_compute_bounding_box_mm === 'function') {
      rustMod = mod;
    }
  } catch {
    rustMod = null;
  }
  return rustMod;
}

function computeMetricsFallback(
  positions: Float32Array,
  indices: Uint32Array,
  mmPerUnit: number
): Omit<WasmMeshMetricsResponse, 'id' | 'type' | 'backend'> {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  let area = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 3;
    const i1 = indices[i + 1] * 3;
    const i2 = indices[i + 2] * 3;
    const abx = positions[i1] - positions[i0];
    const aby = positions[i1 + 1] - positions[i0 + 1];
    const abz = positions[i1 + 2] - positions[i0 + 2];
    const acx = positions[i2] - positions[i0];
    const acy = positions[i2 + 1] - positions[i0 + 1];
    const acz = positions[i2 + 2] - positions[i0 + 2];
    const cx = aby * acz - abz * acy;
    const cy = abz * acx - abx * acz;
    const cz = abx * acy - aby * acx;
    area += 0.5 * Math.hypot(cx, cy, cz);
  }

  const s = mmPerUnit > 0 ? mmPerUnit : 42;
  return {
    widthMM: Math.round((maxX - minX) * s),
    heightMM: Math.round((maxY - minY) * s),
    depthMM: Math.round((maxZ - minZ) * s),
    surfaceAreaMM2: Math.round(area * s * s),
  };
}

self.onmessage = async (ev: MessageEvent<WasmMeshMetricsRequest>) => {
  const req = ev.data;
  if (!req || req.type !== 'mesh_metrics') return;

  const wasm = await tryLoadRustWasm();
  if (wasm) {
    const bbox = wasm.wasm_compute_bounding_box_mm(req.positions, req.mmPerUnit);
    const area = wasm.wasm_compute_surface_area_mm2(req.positions, req.indices, req.mmPerUnit);
    const resp: WasmMeshMetricsResponse = {
      id: req.id,
      type: 'mesh_metrics_result',
      widthMM: Math.round(bbox[3] ?? 0),
      heightMM: Math.round(bbox[4] ?? 0),
      depthMM: Math.round(bbox[5] ?? 0),
      surfaceAreaMM2: Math.round(area),
      backend: 'rust-wasm',
    };
    self.postMessage(resp);
    return;
  }

  const fb = computeMetricsFallback(req.positions, req.indices, req.mmPerUnit);
  const resp: WasmMeshMetricsResponse = {
    id: req.id,
    type: 'mesh_metrics_result',
    ...fb,
    backend: 'ts-worker-fallback',
  };
  self.postMessage(resp);
};

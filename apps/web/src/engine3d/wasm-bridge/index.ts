import type {
  WasmMeshMetricsRequest,
  WasmMeshMetricsResponse,
} from './wasmWorker';

class WasmEngineBridge {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, (res: WasmMeshMetricsResponse) => void>();

  private getWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null;
    if (!this.worker) {
      this.worker = new Worker(new URL('./wasmWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (ev: MessageEvent<WasmMeshMetricsResponse>) => {
        const res = ev.data;
        const resolver = this.pending.get(res.id);
        if (resolver) {
          this.pending.delete(res.id);
          resolver(res);
        }
      };
    }
    return this.worker;
  }

  async computeMeshMetrics(
    positions: Float32Array,
    indices: Uint32Array,
    mmPerUnit = 42
  ): Promise<Omit<WasmMeshMetricsResponse, 'id' | 'type'>> {
    const worker = this.getWorker();
    if (!worker) {
      return { widthMM: 0, heightMM: 0, depthMM: 0, surfaceAreaMM2: 0, backend: 'ts-worker-fallback' };
    }
    const id = ++this.seq;
    return new Promise((resolve) => {
      this.pending.set(id, (res) =>
        resolve({
          widthMM: res.widthMM,
          heightMM: res.heightMM,
          depthMM: res.depthMM,
          surfaceAreaMM2: res.surfaceAreaMM2,
          backend: res.backend,
        })
      );
      const req: WasmMeshMetricsRequest = {
        id,
        type: 'mesh_metrics',
        positions: new Float32Array(positions),
        indices: new Uint32Array(indices),
        mmPerUnit,
      };
      worker.postMessage(req);
    });
  }
}

export const wasmEngineBridge = new WasmEngineBridge();

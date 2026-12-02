import type {
  JobProgressEvent,
  PipelineJob,
  ReconstructionParams,
  UploadedFileRef,
} from '@sculpt-glb/shared-types';

async function parseJson<T>(res: Response): Promise<T> {
  const json = (await res.json()) as { ok?: boolean; error?: string } & T;
  if (!res.ok || json.ok === false) {
    throw new Error(json.error || `Gateway HTTP ${res.status}`);
  }
  return json;
}

export async function uploadImageToGateway(input: {
  filename: string;
  imageBase64: string;
}): Promise<UploadedFileRef> {
  const res = await fetch('/api/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await parseJson<{ file: UploadedFileRef }>(res);
  return data.file;
}

export async function createImageTo3DJob(input: {
  name: string;
  storageKey: string;
  autoRig: boolean;
  params: ReconstructionParams;
}): Promise<PipelineJob> {
  const res = await fetch('/api/jobs/image-to-3d', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await parseJson<{ job: PipelineJob }>(res);
  return data.job;
}

export async function createTextToMotionJob(input: {
  prompt: string;
  glbKey?: string;
  durationSec?: number;
}): Promise<PipelineJob> {
  const res = await fetch('/api/jobs/text-to-motion', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await parseJson<{ job: PipelineJob }>(res);
  return data.job;
}

export function subscribeGatewayJobStream(
  jobId: string,
  onEvent: (ev: JobProgressEvent) => void
): () => void {
  const es = new EventSource(`/api/stream/${jobId}`);
  const handle = (msg: MessageEvent<string>) => {
    try {
      const ev = JSON.parse(msg.data) as JobProgressEvent;
      onEvent(ev);
    } catch {
      // Ignore malformed SSE frames
    }
  };
  es.onmessage = handle;
  for (const status of [
    'queued',
    'removing_bg',
    'reconstructing_3d',
    'auto_rigging',
    'synthesizing_motion',
    'packaging_glb',
    'completed',
    'failed',
  ]) {
    es.addEventListener(status, handle as EventListener);
  }
  return () => es.close();
}

import {
  REDIS_CHANNELS,
  type AssetRecord,
  type JobProgressEvent,
  type JobStatus,
  type JobType,
  type MotionClipDTO,
  type PipelineJob,
} from '@sculpt-glb/shared-types';
import type { JobStorePort } from '../db/client.ts';
import { orchestratorConfig } from '../queues/index.ts';

export const ALLOWED_TRANSITIONS: Record<JobStatus, ReadonlyArray<JobStatus>> = {
  queued: ['uploading', 'removing_bg', 'synthesizing_motion', 'failed'],
  uploading: ['removing_bg', 'failed'],
  removing_bg: ['reconstructing_3d', 'failed'],
  reconstructing_3d: ['auto_rigging', 'packaging_glb', 'failed'],
  auto_rigging: ['packaging_glb', 'failed'],
  synthesizing_motion: ['packaging_glb', 'completed', 'failed'],
  packaging_glb: ['completed', 'failed'],
  completed: [],
  failed: [],
};

export function assertValidTransition(from: JobStatus, to: JobStatus): void {
  const allowed = ALLOWED_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    throw new Error(`Invalid job state transition: ${from} -> ${to}`);
  }
}

export interface ProgressPublisher {
  publish(channel: string, event: JobProgressEvent): Promise<void>;
}

export interface AiWorkerInvoker {
  runImageTo3D(payload: {
    jobId: string;
    name: string;
    storageKey: string;
    autoRig: boolean;
    params: Record<string, unknown>;
  }): Promise<{ asset: AssetRecord }>;

  runTextToMotion(payload: {
    jobId: string;
    prompt: string;
    glbKey?: string;
    durationSec: number;
  }): Promise<{ motionClip: MotionClipDTO; asset?: AssetRecord }>;
}

export const httpAiWorkerInvoker: AiWorkerInvoker = {
  async runImageTo3D(payload) {
    const res = await fetch(`${orchestratorConfig.aiWorkerUrl}/internal/image-to-3d`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`AI Worker HTTP ${res.status}`);
    return (await res.json()) as { asset: AssetRecord };
  },
  async runTextToMotion(payload) {
    const res = await fetch(`${orchestratorConfig.aiWorkerUrl}/internal/text-to-motion`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`AI Worker HTTP ${res.status}`);
    return (await res.json()) as { motionClip: MotionClipDTO; asset?: AssetRecord };
  },
};

async function advanceState(
  state: { current: JobStatus; jobId: string; type: JobType },
  next: JobStatus,
  progress: number,
  stageMessage: string,
  deps: { store: JobStorePort; publisher: ProgressPublisher },
  extra?: { asset?: AssetRecord; motionClip?: MotionClipDTO; error?: string }
): Promise<void> {
  assertValidTransition(state.current, next);
  state.current = next;
  await deps.store.updateJobProgress(
    state.jobId,
    next,
    progress,
    stageMessage,
    extra?.asset,
    extra?.error
  );
  await deps.publisher.publish(REDIS_CHANNELS.JOB_PROGRESS, {
    jobId: state.jobId,
    type: state.type,
    status: next,
    progress,
    stageMessage,
    asset: extra?.asset,
    motionClip: extra?.motionClip,
    error: extra?.error,
    timestamp: new Date().toISOString(),
  });
}

export async function executeImageTo3DWorkflow(
  jobId: string,
  input: { name: string; storageKey: string; autoRig?: boolean; params?: Record<string, unknown> },
  deps: { store: JobStorePort; publisher: ProgressPublisher; worker?: AiWorkerInvoker }
): Promise<AssetRecord> {
  const worker = deps.worker ?? httpAiWorkerInvoker;
  const now = new Date().toISOString();
  const initialJob: PipelineJob = {
    id: jobId,
    type: 'image-to-3d',
    status: 'queued',
    progress: 0,
    stageMessage: 'Job đã sẵn sàng trong Orchestrator',
    input,
    createdAt: now,
    updatedAt: now,
  };
  await deps.store.upsertJob(initialJob);
  const state = { current: 'queued' as JobStatus, jobId, type: 'image-to-3d' as JobType };

  try {
    await advanceState(state, 'removing_bg', 20, 'Đang tách nền ảnh tại AI Worker...', deps);
    await advanceState(state, 'reconstructing_3d', 45, 'Đang tái tạo lưới 3D kín 360°...', deps);

    const autoRig = input.autoRig !== false;
    if (autoRig) {
      await advanceState(state, 'auto_rigging', 70, 'Đang gắn khung xương 18 khớp & tính Skin Weights...', deps);
    }

    const result = await worker.runImageTo3D({
      jobId,
      name: input.name,
      storageKey: input.storageKey,
      autoRig,
      params: input.params ?? {},
    });

    await advanceState(state, 'packaging_glb', 90, 'Đang đóng gói texture, xương & xuất .GLB...', deps);
    await deps.store.saveAsset(result.asset);
    await advanceState(state, 'completed', 100, 'Hoàn tất tạo mô hình 3D (.GLB)!', deps, {
      asset: result.asset,
    });
    return result.asset;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Workflow failed';
    await advanceState(state, 'failed', 0, msg, deps, { error: msg });
    throw err;
  }
}

export async function executeTextToMotionWorkflow(
  jobId: string,
  input: { prompt: string; glbKey?: string; durationSec?: number },
  deps: { store: JobStorePort; publisher: ProgressPublisher; worker?: AiWorkerInvoker }
): Promise<{ motionClip: MotionClipDTO; asset?: AssetRecord }> {
  const worker = deps.worker ?? httpAiWorkerInvoker;
  const now = new Date().toISOString();
  await deps.store.upsertJob({
    id: jobId,
    type: 'text-to-motion',
    status: 'queued',
    progress: 0,
    stageMessage: 'Đang chuẩn bị tổng hợp chuyển động...',
    input,
    createdAt: now,
    updatedAt: now,
  });

  const state = { current: 'queued' as JobStatus, jobId, type: 'text-to-motion' as JobType };
  try {
    await advanceState(state, 'synthesizing_motion', 45, 'Đang sinh chuỗi Keyframe Quaternion & khóa chân...', deps);
    const result = await worker.runTextToMotion({
      jobId,
      prompt: input.prompt,
      glbKey: input.glbKey,
      durationSec: input.durationSec ?? 2.5,
    });

    await advanceState(state, 'packaging_glb', 85, 'Đang ghi AnimationSampler vào file .GLB...', deps);
    if (result.asset) {
      await deps.store.saveAsset(result.asset);
    }
    await advanceState(state, 'completed', 100, 'Hoàn tất gắn chuyển động 3D!', deps, {
      asset: result.asset,
      motionClip: result.motionClip,
    });
    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Motion workflow failed';
    await advanceState(state, 'failed', 0, msg, deps, { error: msg });
    throw err;
  }
}

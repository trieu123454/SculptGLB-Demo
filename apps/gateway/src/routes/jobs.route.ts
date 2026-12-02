import { Queue } from 'bullmq';
import { Hono } from 'hono';
import {
  DEFAULT_RECONSTRUCTION_PARAMS,
  QUEUE_NAMES,
  type AssetRecord,
  type MotionClipDTO,
  type PipelineJob,
  type ReconstructionParams,
} from '@sculpt-glb/shared-types';
import {
  createGatewayRedis,
  gatewayConfig,
  localRuntimeHub,
} from '../config/index.ts';
import { GatewayHttpError } from '../middlewares/error.middleware.ts';

export const jobsRoutes = new Hono();

const redisConn = createGatewayRedis();
let genQueue: Queue | null = null;
let motionQueue: Queue | null = null;

async function tryEnqueueBullMQ(
  queueName: string,
  jobId: string,
  payload: Record<string, unknown>
): Promise<boolean> {
  try {
    if (redisConn.status !== 'ready') {
      await Promise.race([
        redisConn.connect(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('Redis connect timeout')), 500)),
      ]);
    }
    if (queueName === QUEUE_NAMES.GENERATION) {
      genQueue ??= new Queue(QUEUE_NAMES.GENERATION, { connection: redisConn });
      await genQueue.add('image-to-3d', payload, { jobId, removeOnComplete: 50 });
    } else {
      motionQueue ??= new Queue(QUEUE_NAMES.MOTION, { connection: redisConn });
      await motionQueue.add('text-to-motion', payload, { jobId, removeOnComplete: 50 });
    }
    return true;
  } catch {
    return false;
  }
}

async function dispatchDirectlyToAiWorker(
  jobId: string,
  type: 'image-to-3d' | 'text-to-motion',
  payload: Record<string, unknown>
): Promise<void> {
  const endpoint =
    type === 'image-to-3d'
      ? `${gatewayConfig.aiWorkerUrl}/internal/image-to-3d`
      : `${gatewayConfig.aiWorkerUrl}/internal/text-to-motion`;

  try {
    localRuntimeHub.publishProgress({
      jobId,
      type,
      status: type === 'image-to-3d' ? 'reconstructing_3d' : 'synthesizing_motion',
      progress: 40,
      stageMessage:
        type === 'image-to-3d'
          ? 'Đang dựng khối 3D & gắn 18 khớp xương tại Python AI Worker...'
          : 'Đang tổng hợp chuyển động & khóa bàn chân tại Python AI Worker...',
      timestamp: new Date().toISOString(),
    });

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId, ...payload }),
    });

    if (!res.ok) {
      throw new Error(`AI Worker HTTP ${res.status}`);
    }

    const result = (await res.json()) as {
      asset?: AssetRecord;
      motionClip?: MotionClipDTO;
    };

    localRuntimeHub.publishProgress({
      jobId,
      type,
      status: 'completed',
      progress: 100,
      stageMessage:
        type === 'image-to-3d'
          ? 'Hoàn tất dựng mô hình 3D & Auto-Rig 18 khớp xương!'
          : 'Hoàn tất tổng hợp chuyển động & đóng gói GLB!',
      asset: result.asset,
      motionClip: result.motionClip,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'AI Worker unavailable';
    localRuntimeHub.publishProgress({
      jobId,
      type,
      status: 'failed',
      progress: 0,
      stageMessage: `Lỗi xử lý tại AI Worker: ${message}`,
      error: message,
      timestamp: new Date().toISOString(),
    });
  }
}

jobsRoutes.get('/jobs', (c) => {
  return c.json({ ok: true, jobs: localRuntimeHub.listJobs() });
});

jobsRoutes.get('/jobs/:jobId', (c) => {
  const jobId = c.req.param('jobId');
  const job = localRuntimeHub.getJob(jobId);
  if (!job) {
    throw new GatewayHttpError(404, `Không tìm thấy job ${jobId}`);
  }
  return c.json({ ok: true, job });
});

jobsRoutes.post('/jobs/image-to-3d', async (c) => {
  const body = (await c.req.json()) as {
    name?: string;
    storageKey?: string;
    params?: Partial<ReconstructionParams>;
    autoRig?: boolean;
  };

  if (!body.storageKey) {
    throw new GatewayHttpError(400, 'Thiếu storageKey ảnh đầu vào.');
  }

  const jobId = `job3d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const now = new Date().toISOString();
  const payload = {
    name: body.name || 'SculptGLB Character',
    storageKey: body.storageKey,
    autoRig: body.autoRig !== false,
    params: { ...DEFAULT_RECONSTRUCTION_PARAMS, ...(body.params || {}) },
  };

  const job: PipelineJob = {
    id: jobId,
    type: 'image-to-3d',
    status: 'queued',
    progress: 5,
    stageMessage: 'Đã tiếp nhận yêu cầu Image-to-3D vào hàng đợi...',
    input: payload,
    createdAt: now,
    updatedAt: now,
  };
  localRuntimeHub.saveJob(job);

  const enqueued = await tryEnqueueBullMQ(QUEUE_NAMES.GENERATION, jobId, payload);
  if (!enqueued) {
    void dispatchDirectlyToAiWorker(jobId, 'image-to-3d', payload);
  }

  return c.json({ ok: true, job, queuedVia: enqueued ? 'bullmq-redis' : 'direct-worker' }, 202);
});

jobsRoutes.post('/jobs/text-to-motion', async (c) => {
  const body = (await c.req.json()) as {
    prompt?: string;
    glbKey?: string;
    durationSec?: number;
  };

  const prompt = (body.prompt || '').trim();
  if (!prompt) {
    throw new GatewayHttpError(400, 'Vui lòng nhập prompt mô tả chuyển động.');
  }

  const jobId = `jobmot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const now = new Date().toISOString();
  const payload = {
    prompt,
    glbKey: body.glbKey,
    durationSec: Math.max(1.0, Math.min(8.0, Number(body.durationSec) || 2.5)),
  };

  const job: PipelineJob = {
    id: jobId,
    type: 'text-to-motion',
    status: 'queued',
    progress: 5,
    stageMessage: 'Đang đưa yêu cầu Text-to-Motion vào hàng đợi...',
    input: payload,
    createdAt: now,
    updatedAt: now,
  };
  localRuntimeHub.saveJob(job);

  const enqueued = await tryEnqueueBullMQ(QUEUE_NAMES.MOTION, jobId, payload);
  if (!enqueued) {
    void dispatchDirectlyToAiWorker(jobId, 'text-to-motion', payload);
  }

  return c.json({ ok: true, job, queuedVia: enqueued ? 'bullmq-redis' : 'direct-worker' }, 202);
});

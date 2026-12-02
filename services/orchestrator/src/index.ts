import { Worker, type Job } from 'bullmq';
import { QUEUE_NAMES, type JobProgressEvent } from '@sculpt-glb/shared-types';
import { jobStore } from './db/client.ts';
import { createOrchestratorRedis } from './queues/index.ts';
import {
  executeImageTo3DWorkflow,
  executeTextToMotionWorkflow,
  type ProgressPublisher,
} from './workflows/jobStateMachine.ts';

const redisWorkerConn = createOrchestratorRedis();
const redisPubConn = createOrchestratorRedis();

const redisPublisher: ProgressPublisher = {
  async publish(channel: string, event: JobProgressEvent) {
    await redisPubConn.publish(channel, JSON.stringify(event));
  },
};

const generationWorker = new Worker(
  QUEUE_NAMES.GENERATION,
  async (job: Job) => {
    const id = job.id || `job3d-${Date.now()}`;
    return executeImageTo3DWorkflow(
      id,
      job.data as { name: string; storageKey: string; autoRig?: boolean; params?: Record<string, unknown> },
      { store: jobStore, publisher: redisPublisher }
    );
  },
  { connection: redisWorkerConn }
);

const motionWorker = new Worker(
  QUEUE_NAMES.MOTION,
  async (job: Job) => {
    const id = job.id || `jobmot-${Date.now()}`;
    return executeTextToMotionWorkflow(
      id,
      job.data as { prompt: string; glbKey?: string; durationSec?: number },
      { store: jobStore, publisher: redisPublisher }
    );
  },
  { connection: redisWorkerConn }
);

console.log('@sculpt-glb/orchestrator BullMQ workers started (3d-generation, motion-synthesis)');

async function shutdown(): Promise<void> {
  await Promise.allSettled([
    generationWorker.close(),
    motionWorker.close(),
    redisWorkerConn.quit(),
    redisPubConn.quit(),
  ]);
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

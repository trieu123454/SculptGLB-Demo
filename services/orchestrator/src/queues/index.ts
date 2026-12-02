import 'dotenv/config';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { QUEUE_NAMES } from '@sculpt-glb/shared-types';

export const orchestratorConfig = {
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  aiWorkerUrl: process.env.AI_WORKER_URL || 'http://localhost:8000',
};

export function createOrchestratorRedis(): Redis {
  const client = new Redis(orchestratorConfig.redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
  client.on('error', () => {
    // Prevent unhandled crash logs on transient reconnects
  });
  return client;
}

export function createQueues(connection: Redis) {
  return {
    generationQueue: new Queue(QUEUE_NAMES.GENERATION, { connection }),
    motionQueue: new Queue(QUEUE_NAMES.MOTION, { connection }),
  };
}

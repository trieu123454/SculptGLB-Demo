import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import { fileURLToPath } from 'url';
import Redis from 'ioredis';
import type { JobProgressEvent, PipelineJob } from '@sculpt-glb/shared-types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const MONOREPO_ROOT = path.resolve(__dirname, '../../../..');

const rawStorageDir = process.env.STORAGE_DIR || './storage';
const resolvedStorageDir = path.isAbsolute(rawStorageDir)
  ? rawStorageDir
  : path.resolve(MONOREPO_ROOT, rawStorageDir);

export const gatewayConfig = {
  port: Number(process.env.GATEWAY_PORT || process.env.PORT) || 4000,
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  s3Endpoint: process.env.S3_ENDPOINT || 'http://localhost:9000',
  s3Bucket: process.env.S3_BUCKET || 'sculptglb',
  storageMode: (process.env.STORAGE_MODE || 'local') as 'local' | 's3',
  storageDir: resolvedStorageDir,
  uploadsDir: path.join(resolvedStorageDir, 'uploads'),
  outputsDir: path.join(resolvedStorageDir, 'outputs'),
  tempDir: path.join(resolvedStorageDir, 'temp'),
  aiWorkerUrl: process.env.AI_WORKER_URL || 'http://localhost:8000',
  maxUploadBytes: Math.max(1, Number(process.env.MAX_UPLOAD_MB) || 20) * 1024 * 1024,
};

export function ensureGatewayStorage(): void {
  for (const dir of [
    gatewayConfig.storageDir,
    gatewayConfig.uploadsDir,
    gatewayConfig.outputsDir,
    gatewayConfig.tempDir,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function createGatewayRedis(): Redis {
  const client = new Redis(gatewayConfig.redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    retryStrategy: () => null,
  });
  client.on('error', () => {
    // Handled via local fallback when Redis is offline in dev
  });
  return client;
}

class LocalRuntimeHub extends EventEmitter {
  private jobs = new Map<string, PipelineJob>();

  saveJob(job: PipelineJob): void {
    this.jobs.set(job.id, job);
  }

  getJob(jobId: string): PipelineJob | undefined {
    return this.jobs.get(jobId);
  }

  listJobs(): PipelineJob[] {
    return Array.from(this.jobs.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  publishProgress(event: JobProgressEvent): void {
    const existing = this.jobs.get(event.jobId);
    if (existing) {
      existing.status = event.status;
      existing.progress = event.progress;
      existing.stageMessage = event.stageMessage;
      existing.asset = event.asset ?? existing.asset;
      existing.motionClip = event.motionClip ?? existing.motionClip;
      existing.error = event.error;
      existing.updatedAt = event.timestamp;
    }
    this.emit(event.jobId, event);
  }
}

export const localRuntimeHub = new LocalRuntimeHub();

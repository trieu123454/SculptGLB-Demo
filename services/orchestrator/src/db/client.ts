import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { AssetRecord, JobStatus, JobType, MeshStats, PipelineJob } from '@sculpt-glb/shared-types';
import * as schema from './schema.ts';

const databaseUrl =
  process.env.DATABASE_URL || 'postgresql://sculpt:sculpt@localhost:5432/sculptglb';

const pool = new Pool({
  connectionString: databaseUrl,
  connectionTimeoutMillis: 1500,
});
pool.on('error', () => {
  // Handled by in-memory fallback during disconnected tests
});

export const db = drizzle(pool, { schema });

export interface JobStorePort {
  upsertJob(job: PipelineJob): Promise<void>;
  updateJobProgress(
    jobId: string,
    status: JobStatus,
    progress: number,
    stageMessage: string,
    asset?: AssetRecord,
    error?: string
  ): Promise<void>;
  saveAsset(asset: AssetRecord): Promise<void>;
}

export class PostgresOrMemoryJobStore implements JobStorePort {
  private memoryJobs = new Map<string, PipelineJob>();
  private memoryAssets = new Map<string, AssetRecord>();
  private dbAvailable: boolean | null = null;

  private async canUsePg(): Promise<boolean> {
    if (this.dbAvailable !== null) return this.dbAvailable;
    try {
      await pool.query('SELECT 1');
      this.dbAvailable = true;
    } catch {
      this.dbAvailable = false;
    }
    return this.dbAvailable;
  }

  async upsertJob(job: PipelineJob): Promise<void> {
    this.memoryJobs.set(job.id, job);
    if (!(await this.canUsePg())) return;

    await db
      .insert(schema.jobsTable)
      .values({
        id: job.id,
        type: job.type as JobType,
        status: job.status,
        progress: job.progress,
        stageMessage: job.stageMessage,
        inputJson: job.input,
        outputGlbKey: job.asset?.glbKey,
        statsJson: job.asset?.stats,
        error: job.error,
      })
      .onConflictDoUpdate({
        target: schema.jobsTable.id,
        set: {
          status: job.status,
          progress: job.progress,
          stageMessage: job.stageMessage,
          updatedAt: new Date(),
        },
      });
  }

  async updateJobProgress(
    jobId: string,
    status: JobStatus,
    progress: number,
    stageMessage: string,
    asset?: AssetRecord,
    error?: string
  ): Promise<void> {
    const prev = this.memoryJobs.get(jobId);
    if (prev) {
      prev.status = status;
      prev.progress = progress;
      prev.stageMessage = stageMessage;
      if (asset) prev.asset = asset;
      if (error) prev.error = error;
      prev.updatedAt = new Date().toISOString();
    }

    if (!(await this.canUsePg())) return;

    await db
      .update(schema.jobsTable)
      .set({
        status,
        progress,
        stageMessage,
        outputGlbKey: asset?.glbKey,
        statsJson: asset?.stats as MeshStats | undefined,
        error,
        updatedAt: new Date(),
      })
      .where(eq(schema.jobsTable.id, jobId));
  }

  async saveAsset(asset: AssetRecord): Promise<void> {
    this.memoryAssets.set(asset.id, asset);
    if (!(await this.canUsePg())) return;

    await db.insert(schema.assetsTable).values({
      id: asset.id,
      jobId: asset.jobId,
      name: asset.name,
      glbKey: asset.glbKey,
      byteLength: asset.byteLength,
      rigged: asset.rigged,
      boneCount: asset.boneCount,
      animationNames: asset.animationNames,
      statsJson: asset.stats,
    });
  }

  getMemoryJob(jobId: string): PipelineJob | undefined {
    return this.memoryJobs.get(jobId);
  }
}

export const jobStore = new PostgresOrMemoryJobStore();

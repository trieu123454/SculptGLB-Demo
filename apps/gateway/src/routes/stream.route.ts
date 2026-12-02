import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { REDIS_CHANNELS, type JobProgressEvent } from '@sculpt-glb/shared-types';
import { createGatewayRedis, localRuntimeHub } from '../config/index.ts';

export const streamRoutes = new Hono();

streamRoutes.get('/stream/:jobId', (c) => {
  const jobId = c.req.param('jobId');

  return streamSSE(c, async (stream) => {
    let closed = false;
    const sub = createGatewayRedis();

    const pushEvent = async (ev: JobProgressEvent) => {
      if (closed) return;
      await stream.writeSSE({
        event: ev.status,
        data: JSON.stringify(ev),
        id: `${ev.jobId}-${ev.progress}`,
      });
    };

    const currentJob = localRuntimeHub.getJob(jobId);
    if (currentJob) {
      await pushEvent({
        jobId: currentJob.id,
        type: currentJob.type,
        status: currentJob.status,
        progress: currentJob.progress,
        stageMessage: currentJob.stageMessage,
        asset: currentJob.asset,
        motionClip: currentJob.motionClip,
        error: currentJob.error,
        timestamp: currentJob.updatedAt,
      });
    }

    const onLocal = (ev: JobProgressEvent) => {
      void pushEvent(ev);
    };
    localRuntimeHub.on(jobId, onLocal);

    try {
      await Promise.race([
        sub.connect(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 400)),
      ]);
      await sub.subscribe(REDIS_CHANNELS.JOB_PROGRESS);
      sub.on('message', (_channel, raw) => {
        try {
          const ev = JSON.parse(raw) as JobProgressEvent;
          if (ev.jobId === jobId) {
            localRuntimeHub.saveJob({
              id: ev.jobId,
              type: ev.type,
              status: ev.status,
              progress: ev.progress,
              stageMessage: ev.stageMessage,
              input: localRuntimeHub.getJob(jobId)?.input ?? {},
              asset: ev.asset,
              motionClip: ev.motionClip,
              error: ev.error,
              createdAt: localRuntimeHub.getJob(jobId)?.createdAt ?? ev.timestamp,
              updatedAt: ev.timestamp,
            });
            void pushEvent(ev);
          }
        } catch {
          // Ignore malformed Redis Pub/Sub payload
        }
      });
    } catch {
      // Redis offline -> rely cleanly on localRuntimeHub events
    }

    stream.onAbort(() => {
      closed = true;
      localRuntimeHub.off(jobId, onLocal);
      sub.disconnect();
    });

    while (!closed) {
      await stream.sleep(15000);
      if (!closed) {
        await stream.writeSSE({ event: 'ping', data: 'keepalive' });
      }
    }
  });
});

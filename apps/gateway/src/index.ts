import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { ensureGatewayStorage, gatewayConfig } from './config/index.ts';
import { corsMiddleware } from './middlewares/cors.middleware.ts';
import { errorHandler } from './middlewares/error.middleware.ts';
import { jobsRoutes } from './routes/jobs.route.ts';
import { streamRoutes } from './routes/stream.route.ts';
import { uploadRoutes } from './routes/upload.route.ts';

ensureGatewayStorage();

const app = new Hono();

app.use('*', corsMiddleware);
app.onError(errorHandler);

app.get('/api/health', (c) => {
  return c.json({
    ok: true,
    service: '@sculpt-glb/gateway',
    tier: 'Tier 1B (Hono API Gateway & SSE)',
    storageMode: gatewayConfig.storageMode,
    timestamp: new Date().toISOString(),
  });
});

app.route('/api', uploadRoutes);
app.route('/api', jobsRoutes);
app.route('/api', streamRoutes);

// Dual runtime support: Bun native export OR Node `@hono/node-server`
if (typeof (globalThis as { Bun?: unknown }).Bun === 'undefined') {
  serve({ fetch: app.fetch, port: gatewayConfig.port }, (info) => {
    console.log(`@sculpt-glb/gateway listening on http://localhost:${info.port}`);
  });
}

export default {
  port: gatewayConfig.port,
  fetch: app.fetch,
};

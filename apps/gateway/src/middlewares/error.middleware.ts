import type { ErrorHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

export class GatewayHttpError extends Error {
  status: ContentfulStatusCode;

  constructor(status: ContentfulStatusCode, message: string) {
    super(message);
    this.status = status;
    this.name = 'GatewayHttpError';
  }
}

export const errorHandler: ErrorHandler = (err, c) => {
  if (err instanceof GatewayHttpError) {
    return c.json({ ok: false, error: err.message }, err.status);
  }
  const message = err instanceof Error ? err.message : 'Internal Gateway Error';
  return c.json({ ok: false, error: message }, 500);
};

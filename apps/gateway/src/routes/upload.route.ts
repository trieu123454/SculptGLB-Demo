import fs from 'fs';
import path from 'path';
import { Hono } from 'hono';
import type { UploadedFileRef } from '@sculpt-glb/shared-types';
import { ensureGatewayStorage, gatewayConfig } from '../config/index.ts';
import { GatewayHttpError } from '../middlewares/error.middleware.ts';
import { validateAndDecodeBase64Upload } from '../middlewares/validation.middleware.ts';

export const uploadRoutes = new Hono();

uploadRoutes.post('/upload', async (c) => {
  ensureGatewayStorage();
  const contentType = c.req.header('content-type') || '';

  let filename = 'upload.png';
  let buffer: Buffer;
  let ext = 'png';
  let mimeType = 'image/png';

  if (contentType.includes('multipart/form-data')) {
    const body = await c.req.parseBody();
    const fileField = body['file'];
    if (!(fileField instanceof File)) {
      throw new GatewayHttpError(400, 'Trường multipart "file" không hợp lệ.');
    }
    filename = fileField.name || 'upload.png';
    mimeType = fileField.type || 'image/png';
    const arrBuf = await fileField.arrayBuffer();
    if (arrBuf.byteLength === 0 || arrBuf.byteLength > gatewayConfig.maxUploadBytes) {
      throw new GatewayHttpError(400, 'Kích thước file không hợp lệ.');
    }
    buffer = Buffer.from(arrBuf);
    const m = /\.([a-zA-Z0-9]+)$/.exec(filename);
    ext = m ? m[1].toLowerCase() : 'png';
  } else {
    const json = (await c.req.json()) as { filename?: string; imageBase64?: string };
    filename = json.filename || 'upload.png';
    const decoded = validateAndDecodeBase64Upload(json.imageBase64 || '', filename);
    buffer = decoded.buffer;
    ext = decoded.ext;
    mimeType = decoded.mimeType;
  }

  const fileId = `up-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const storedName = `${fileId}.${ext}`;
  const storageKey = `uploads/${storedName}`;
  const targetPath = path.join(gatewayConfig.uploadsDir, storedName);
  fs.writeFileSync(targetPath, buffer);

  const ref: UploadedFileRef = {
    fileId,
    filename,
    storageKey,
    url: `/api/files/uploads/${storedName}`,
    mimeType,
    byteLength: buffer.byteLength,
    createdAt: new Date().toISOString(),
  };

  return c.json({ ok: true, file: ref }, 201);
});

uploadRoutes.get('/files/:bucket/:filename', (c) => {
  const bucket = c.req.param('bucket');
  const filename = path.basename(c.req.param('filename'));

  const baseDir =
    bucket === 'uploads'
      ? gatewayConfig.uploadsDir
      : bucket === 'outputs'
        ? gatewayConfig.outputsDir
        : null;

  if (!baseDir) {
    throw new GatewayHttpError(404, 'Bucket không tồn tại.');
  }

  const filePath = path.join(baseDir, filename);
  if (!fs.existsSync(filePath)) {
    throw new GatewayHttpError(404, `Không tìm thấy file ${filename}.`);
  }

  const bytes = fs.readFileSync(filePath);
  const contentType = filename.endsWith('.glb')
    ? 'model/gltf-binary'
    : filename.endsWith('.png')
      ? 'image/png'
      : 'application/octet-stream';

  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Disposition':
        bucket === 'outputs' ? `attachment; filename="${filename}"` : 'inline',
    },
  });
});

import { GatewayHttpError } from './error.middleware.ts';
import { gatewayConfig } from '../config/index.ts';

export function validateAndDecodeBase64Upload(
  dataUrlOrBase64: string,
  filename: string
): { buffer: Buffer; ext: string; mimeType: string } {
  let mimeType = 'image/png';
  let base64 = dataUrlOrBase64;
  if (dataUrlOrBase64.startsWith('data:')) {
    const comma = dataUrlOrBase64.indexOf(',');
    if (comma > 5) {
      const meta = dataUrlOrBase64.slice(5, comma);
      mimeType = meta.split(';')[0] || 'image/png';
      base64 = dataUrlOrBase64.slice(comma + 1);
    }
  }

  if (!base64 || base64.length < 16) {
    throw new GatewayHttpError(400, 'Thiếu dữ liệu ảnh upload.');
  }

  const buffer = Buffer.from(base64, 'base64');
  if (buffer.byteLength === 0 || buffer.byteLength > gatewayConfig.maxUploadBytes) {
    throw new GatewayHttpError(
      400,
      `Kích thước file vượt giới hạn (${Math.round(gatewayConfig.maxUploadBytes / (1024 * 1024))} MB).`
    );
  }

  const extMatch = /\.([a-zA-Z0-9]+)$/.exec(filename);
  const ext = extMatch ? extMatch[1].toLowerCase() : mimeType.includes('jpeg') ? 'jpg' : 'png';
  return { buffer, ext, mimeType };
}

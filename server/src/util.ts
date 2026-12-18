import crypto from 'node:crypto';
import path from 'node:path';

export const now = () => Date.now();

export const uid = () => crypto.randomUUID();

export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export const randomToken = () => crypto.randomBytes(32).toString('base64url');

/** Reduce an arbitrary client-supplied file name to a safe base name. */
export function safeFilename(name: string): string {
  let base = path.basename(String(name).replace(/\\/g, '/')).normalize('NFC');
  base = base.replace(/[\u0000-\u001f\u007f<>:"|?*\\/]/g, '_').replace(/^\.+/, '').trim();
  if (!base) base = 'file';
  if (base.length > 120) {
    const ext = path.extname(base).slice(0, 16);
    base = base.slice(0, 120 - ext.length) + ext;
  }
  return base;
}

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.html': 'text/html',
  '.xml': 'application/xml',
  '.zip': 'application/zip',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.py': 'text/x-python',
  '.js': 'text/javascript',
  '.ts': 'text/typescript',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
};

export function mimeFor(filename: string, fallback?: string): string {
  const ext = path.extname(filename).toLowerCase();
  if (MIME[ext]) return MIME[ext];
  if (fallback && fallback !== 'application/octet-stream') return fallback;
  return 'application/octet-stream';
}

export const INLINE_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

export function contentDisposition(type: 'inline' | 'attachment', filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

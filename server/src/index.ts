import './umask.js'; // must stay first: files created by the app and the CLI are private to the service user
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { authRouter, loadUser, originCheck } from './auth.js';
import { config } from './config.js';
import './db.js';
import { stopAllRuns } from './runner.js';
import { adminRouter } from './routes/admin.js';
import { chatsRouter, filesRouter, purgeOrphanUploads } from './routes/chats.js';


const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy === 'false' ? false : config.trustProxy);

// Security headers
app.use((_req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  });
  if (config.secureCookies) res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});

app.use(express.json({ limit: '2mb' }));
// Unauthenticated liveness probe (used by setup.sh). Must be registered before the authenticated routers.
app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api', loadUser, originCheck);
app.use('/api/auth', authRouter);
app.use('/api/files', filesRouter);
app.use('/api/admin', adminRouter);
app.use('/api', chatsRouter);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// Built React app (SPA fallback)
if (fs.existsSync(path.join(config.webDir, 'index.html'))) {
  app.use('/assets', express.static(path.join(config.webDir, 'assets'), { immutable: true, maxAge: '1y' }));
  app.use(express.static(config.webDir, { maxAge: '5m', index: false }));
  app.get('*', (_req, res) => res.sendFile(path.join(config.webDir, 'index.html')));
} else {
  app.get('/', (_req, res) => res.type('text').send('API is running. Build the web app with `npm run build` (or run `npm run dev`).'));
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err?.code === 'LIMIT_FILE_SIZE') return void res.status(413).json({ error: `File too large (max ${Math.round(config.maxUploadBytes / 1048576)} MB)` });
  if (err?.code === 'LIMIT_FILE_COUNT' || err?.code === 'LIMIT_UNEXPECTED_FILE') return void res.status(400).json({ error: `Too many files (max ${config.maxFilesPerMessage})` });
  if (err?.type === 'entity.parse.failed') return void res.status(400).json({ error: 'Invalid JSON' });
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

purgeOrphanUploads();
setInterval(purgeOrphanUploads, 3600_000).unref();

const server = app.listen(config.port, config.host, () => {
  console.log(`Claude chat server listening on http://${config.host}:${config.port}`);
  console.log(`Data directory: ${config.dataDir}`);
});
server.requestTimeout = 0; // long uploads / SSE
server.headersTimeout = 65_000;

const shutdown = () => {
  stopAllRuns();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

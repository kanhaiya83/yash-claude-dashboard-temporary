import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const env = process.env;
const here = path.dirname(fileURLToPath(import.meta.url));

const bool = (v: string | undefined, d = false) => (v === undefined ? d : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()));

const dataDir = path.resolve(env.DATA_DIR ?? path.join(process.cwd(), 'data'));

export const config = {
  port: Number(env.PORT ?? 3001),
  host: env.HOST ?? '127.0.0.1',
  dataDir,
  workspacesDir: path.join(dataDir, 'workspaces'),
  secretsDir: path.join(dataDir, 'secrets'),
  dbPath: path.join(dataDir, 'app.db'),
  /** Directory of the built React app. */
  webDir: path.resolve(env.WEB_DIR ?? path.join(here, '..', '..', 'web', 'dist')),
  /** Root of the installed application (denied to the sandboxed CLI). */
  appDir: path.resolve(here, '..', '..'),
  claudeBin: env.CLAUDE_BIN ?? 'claude',
  /** Where the Claude CLI keeps its login (credentials, transcripts). */
  claudeConfigDir: path.resolve(env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude')),
  /** Pass the full server environment to the CLI (development only). */
  inheritEnv: bool(env.CLAUDE_INHERIT_ENV),
  secureCookies: bool(env.COOKIE_SECURE),
  trustProxy: env.TRUST_PROXY ?? 'loopback',
  maxUploadBytes: Number(env.MAX_UPLOAD_MB ?? 50) * 1024 * 1024,
  maxFilesPerMessage: Number(env.MAX_FILES_PER_MESSAGE ?? 10),
  maxConcurrentRuns: Math.max(1, Number(env.MAX_CONCURRENT_RUNS ?? 4)),
  /** How many answers one user may have in flight at once (fairness). */
  maxRunsPerUser: Math.max(1, Number(env.MAX_RUNS_PER_USER ?? 2)),
  runTimeoutMs: Number(env.RUN_TIMEOUT_MIN ?? 20) * 60_000,
  sessionDays: Number(env.SESSION_DAYS ?? 30),
  sandboxDomains: (env.SANDBOX_ALLOWED_DOMAINS ?? 'pypi.org,files.pythonhosted.org,registry.npmjs.org,github.com,raw.githubusercontent.com')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  /** Extra env var names copied from the server env into the CLI env. */
  passthroughEnv: (env.CLAUDE_PASSTHROUGH_ENV ?? '').split(',').map((s) => s.trim()).filter(Boolean),
};

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

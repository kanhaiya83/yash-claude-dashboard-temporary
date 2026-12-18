import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { apiKeyFilePath, claudeEnv } from './claudeEnv.js';
import { getAuthMode, setAuthMode, type AuthMode } from './settings.js';

function run(cmd: string, args: string[], timeoutMs = 20_000): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { env: claudeEnv(), timeout: timeoutMs, maxBuffer: 1_000_000 }, (err, stdout, stderr) => {
      resolve({ code: err ? ((err as any).code ?? 1) : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

export const hasApiKey = () => {
  try {
    return fs.statSync(apiKeyFilePath()).size > 0;
  } catch {
    return false;
  }
};

export function saveApiKey(key: string) {
  fs.mkdirSync(config.secretsDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(apiKeyFilePath(), key.trim(), { mode: 0o600 });
}

export function removeApiKey() {
  fs.rmSync(apiKeyFilePath(), { force: true });
}

export async function getClaudeStatus() {
  const [ver, st] = await Promise.all([run(config.claudeBin, ['--version'], 10_000), run(config.claudeBin, ['auth', 'status', '--json'], 15_000)]);
  const installed = ver.code === 0;
  let auth: any = null;
  try {
    auth = JSON.parse(st.stdout);
  } catch {
    /* not JSON (logged out prints text) */
  }
  const mode = getAuthMode();
  return {
    installed,
    version: installed ? ver.stdout.trim() : null,
    authMode: mode,
    loggedIn: !!auth?.loggedIn,
    authMethod: auth?.authMethod ?? null,
    email: auth?.email ?? auth?.account?.email ?? null,
    subscription: auth?.subscriptionType ?? auth?.account?.subscriptionType ?? null,
    org: auth?.organization ?? auth?.orgName ?? null,
    apiKeySaved: hasApiKey(),
    ready: installed && (mode === 'apikey' ? hasApiKey() : !!auth?.loggedIn),
    raw: auth,
  };
}

export async function claudeLogout() {
  const r = await run(config.claudeBin, ['auth', 'logout'], 20_000);
  return { ok: r.code === 0, output: (r.stdout + r.stderr).trim() };
}

export function setMode(mode: AuthMode) {
  setAuthMode(mode);
}

// --- interactive `claude auth login` ----------------------------------------

type LoginState = 'idle' | 'starting' | 'awaiting_code' | 'success' | 'error';

interface LoginSession {
  state: LoginState;
  url: string | null;
  message: string;
  output: string;
  child: ChildProcess | null;
  startedAt: number;
  timer: NodeJS.Timeout | null;
}

const login: LoginSession = { state: 'idle', url: null, message: '', output: '', child: null, startedAt: 0, timer: null };

export function loginSnapshot() {
  return { state: login.state, url: login.url, message: login.message, startedAt: login.startedAt };
}

export function cancelLogin() {
  if (login.timer) clearTimeout(login.timer);
  if (login.child) {
    try {
      login.child.kill('SIGTERM');
    } catch {
      /* gone */
    }
  }
  login.child = null;
  login.state = 'idle';
  login.url = null;
  login.message = '';
  login.output = '';
}

export function startLogin(kind: 'claudeai' | 'console') {
  cancelLogin();
  login.state = 'starting';
  login.startedAt = Date.now();
  login.message = 'Starting sign-in…';
  const child = spawn(config.claudeBin, ['auth', 'login', kind === 'console' ? '--console' : '--claudeai'], {
    env: { ...claudeEnv(), BROWSER: 'true' }, // never try to open a browser on the server
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  login.child = child;
  login.timer = setTimeout(() => {
    login.message = 'Sign-in timed out. Please start again.';
    login.state = 'error';
    try {
      child.kill('SIGTERM');
    } catch {
      /* gone */
    }
  }, 10 * 60_000);

  const onData = (chunk: Buffer) => {
    login.output = (login.output + chunk.toString()).slice(-4000);
    // eslint-disable-next-line no-control-regex
    const clean = login.output.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
    const m = clean.match(/https:\/\/[^\s"'<>]+/);
    if (m && !login.url && login.state === 'starting') {
      login.url = m[0];
      login.state = 'awaiting_code';
      login.message = 'Open the link, sign in, then paste the code you are shown.';
    }
    const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    // The CLI's prompt has no trailing newline, so a validation error arrives glued to it.
    const last = (lines[lines.length - 1] ?? '').replace(/^.*paste code here if prompted\s*>\s*/i, '');
    if (login.state === 'awaiting_code' && last && !/^https:/.test(last) && !/visit:|browser/i.test(last)) {
      login.message = last;
    }
  };
  child.stdout!.on('data', onData);
  child.stderr!.on('data', onData);
  child.on('error', (err) => {
    login.state = 'error';
    login.message = `Could not run the Claude CLI: ${err.message}`;
  });
  child.on('close', (code) => {
    if (login.timer) clearTimeout(login.timer);
    login.child = null;
    if (login.state === 'idle') return; // cancelled
    if (code === 0) {
      login.state = 'success';
      login.message = 'Signed in successfully.';
    } else if (login.state !== 'error') {
      login.state = 'error';
      login.message = login.message && login.state === 'error' ? login.message : 'Sign-in did not complete. Please try again.';
    }
  });
}

export function submitLoginCode(code: string): boolean {
  if (!login.child || login.state !== 'awaiting_code') return false;
  login.message = 'Verifying code…';
  login.child.stdin!.write(code.trim() + '\n');
  return true;
}

// --- diagnostics ------------------------------------------------------------

export async function diagnostics() {
  const checks: { name: string; ok: boolean; detail: string }[] = [];
  const claude = await run(config.claudeBin, ['--version'], 10_000);
  checks.push({ name: 'Claude CLI installed', ok: claude.code === 0, detail: claude.code === 0 ? claude.stdout.trim() : 'Not found. Re-run setup.sh or install with: npm i -g @anthropic-ai/claude-code' });

  const bw = await run('bwrap', ['--ro-bind', '/', '/', '--unshare-all', '--', 'true'], 10_000);
  checks.push({
    name: 'Sandbox (bubblewrap) works',
    ok: bw.code === 0,
    detail: bw.code === 0 ? 'OK' : (bw.stderr || 'bwrap not available').trim().slice(0, 300) + ' — code execution would be unavailable or unsafe.',
  });
  const socat = await run('socat', ['-V'], 5_000);
  checks.push({ name: 'socat installed (sandbox network proxy)', ok: socat.code === 0, detail: socat.code === 0 ? 'OK' : 'Missing: apt install socat' });

  const py = await run('python3', ['-c', 'import docx, openpyxl, pptx, reportlab, pypdf, pandas, matplotlib, PIL; print("ok")'], 15_000);
  checks.push({ name: 'Python document libraries', ok: py.code === 0, detail: py.code === 0 ? 'python-docx, openpyxl, python-pptx, reportlab, pypdf, pandas, matplotlib, pillow' : 'Some libraries are missing (documents may be limited)' });

  let writable = true;
  try {
    fs.accessSync(config.dataDir, fs.constants.W_OK);
  } catch {
    writable = false;
  }
  checks.push({ name: 'Data directory writable', ok: writable, detail: config.dataDir });
  return checks;
}

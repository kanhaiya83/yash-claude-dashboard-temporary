import bcrypt from 'bcryptjs';
import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import { config } from './config.js';
import { db } from './db.js';
import { now, randomToken, sha256 } from './util.js';

export interface User {
  id: number;
  username: string;
  role: 'admin' | 'user';
  disabled: number;
  created_at: number;
  last_login_at: number | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

const COOKIE = 'cc_session';

export const hashPassword = (pw: string) => bcrypt.hashSync(pw, 11);

export function validateUsername(u: string): string | null {
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(u)) return 'Username must be 3–32 characters: letters, numbers, dot, dash, underscore';
  return null;
}

export function validatePassword(p: string): string | null {
  if (typeof p !== 'string' || p.length < 8) return 'Password must be at least 8 characters';
  if (p.length > 200) return 'Password is too long';
  return null;
}

export function createUser(username: string, password: string, role: 'admin' | 'user'): User {
  const info = db
    .prepare('INSERT INTO users(username, password_hash, role, created_at) VALUES (?,?,?,?)')
    .run(username, hashPassword(password), role, now());
  return db.prepare('SELECT id, username, role, disabled, created_at, last_login_at FROM users WHERE id=?').get(info.lastInsertRowid) as User;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function setSessionCookie(res: Response, token: string, maxAgeMs: number) {
  const attrs = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${Math.floor(maxAgeMs / 1000)}`];
  if (config.secureCookies) attrs.push('Secure');
  res.append('Set-Cookie', attrs.join('; '));
}

export function loadUser(req: Request, _res: Response, next: NextFunction) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) {
    const row = db
      .prepare(
        `SELECT u.id, u.username, u.role, u.disabled, u.created_at, u.last_login_at, s.expires_at
         FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
      )
      .get(sha256(token)) as (User & { expires_at: number }) | undefined;
    if (row && row.expires_at > now() && !row.disabled) {
      const { expires_at: _e, ...user } = row;
      req.user = user;
    }
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return void res.status(401).json({ error: 'Not signed in' });
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return void res.status(401).json({ error: 'Not signed in' });
  if (req.user.role !== 'admin') return void res.status(403).json({ error: 'Admin only' });
  next();
}

/** Reject cross-site state-changing requests (defence in depth on top of SameSite=Lax). */
export function originCheck(req: Request, res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.host) return void res.status(403).json({ error: 'Cross-origin request blocked' });
    } catch {
      return void res.status(403).json({ error: 'Bad origin' });
    }
  }
  next();
}

// --- login throttling -------------------------------------------------------
const attempts = new Map<string, { count: number; first: number; lockedUntil: number }>();
const WINDOW = 15 * 60_000;
const MAX_FAILS = 8;

function throttleKey(req: Request, username: string) {
  return `${req.ip}|${username.toLowerCase()}`;
}
function isLocked(key: string): number {
  const a = attempts.get(key);
  if (!a) return 0;
  if (now() - a.first > WINDOW && a.lockedUntil < now()) {
    attempts.delete(key);
    return 0;
  }
  return Math.max(0, a.lockedUntil - now());
}
function noteFail(key: string) {
  const a = attempts.get(key) ?? { count: 0, first: now(), lockedUntil: 0 };
  if (now() - a.first > WINDOW) {
    a.count = 0;
    a.first = now();
  }
  a.count++;
  if (a.count >= MAX_FAILS) a.lockedUntil = now() + WINDOW;
  attempts.set(key, a);
}
setInterval(() => {
  for (const [k, a] of attempts) if (now() - a.first > WINDOW && a.lockedUntil < now()) attempts.delete(k);
}, 10 * 60_000).unref();

// Used to keep timing similar when the user does not exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 11);

export function publicUser(u: User) {
  return { id: u.id, username: u.username, role: u.role };
}

export const authRouter = Router();

authRouter.post('/login', (req, res) => {
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  const key = throttleKey(req, username);
  const locked = isLocked(key);
  if (locked) return void res.status(429).json({ error: `Too many attempts. Try again in ${Math.ceil(locked / 60000)} minute(s).` });

  const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username) as (User & { password_hash: string }) | undefined;
  const ok = bcrypt.compareSync(password, row?.password_hash ?? DUMMY_HASH);
  if (!row || !ok || row.disabled) {
    noteFail(key);
    return void res.status(401).json({ error: row?.disabled && ok ? 'This account is disabled' : 'Invalid username or password' });
  }
  attempts.delete(key);
  const token = randomToken();
  const maxAge = config.sessionDays * 86_400_000;
  db.prepare('INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)').run(sha256(token), row.id, now(), now() + maxAge);
  db.prepare('UPDATE users SET last_login_at=? WHERE id=?').run(now(), row.id);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now());
  setSessionCookie(res, token, maxAge);
  res.json({ user: publicUser(row) });
});

authRouter.post('/logout', (req, res) => {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(token));
  setSessionCookie(res, '', 0);
  res.json({ ok: true });
});

authRouter.get('/me', (req, res) => {
  if (!req.user) return void res.status(401).json({ error: 'Not signed in' });
  res.json({ user: publicUser(req.user) });
});

authRouter.post('/password', requireAuth, (req, res) => {
  const current = String(req.body?.currentPassword ?? '');
  const next = String(req.body?.newPassword ?? '');
  const row = db.prepare('SELECT password_hash FROM users WHERE id=?').get(req.user!.id) as { password_hash: string };
  if (!bcrypt.compareSync(current, row.password_hash)) return void res.status(400).json({ error: 'Current password is incorrect' });
  const err = validatePassword(next);
  if (err) return void res.status(400).json({ error: err });
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(next), req.user!.id);
  // Sign out other devices; keep this one.
  const token = parseCookies(req.headers.cookie)[COOKIE];
  db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash != ?').run(req.user!.id, sha256(token ?? ''));
  res.json({ ok: true });
});

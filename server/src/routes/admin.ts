import { Router } from 'express';
import { createUser, hashPassword, requireAdmin, validatePassword, validateUsername } from '../auth.js';
import { db } from '../db.js';
import { chatDto, messageDtos, type ChatRow } from '../dto.js';
import {
  cancelLogin,
  claudeLogout,
  diagnostics,
  getClaudeStatus,
  hasApiKey,
  loginSnapshot,
  removeApiKey,
  saveApiKey,
  setMode,
  startLogin,
  submitLoginCode,
} from '../claudeAuth.js';
import { getAppSettings, updateAppSettings } from '../settings.js';
import { deleteUserWorkspaces } from './chats.js';

export const adminRouter = Router();
adminRouter.use(requireAdmin);

// --- users ------------------------------------------------------------------
adminRouter.get('/users', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT u.id, u.username, u.role, u.disabled, u.created_at, u.last_login_at,
              (SELECT COUNT(*) FROM chats c WHERE c.user_id=u.id) AS chat_count,
              (SELECT COUNT(*) FROM messages m JOIN chats c ON c.id=m.chat_id WHERE c.user_id=u.id AND m.role='user') AS message_count,
              (SELECT COALESCE(SUM(m.cost_usd),0) FROM messages m JOIN chats c ON c.id=m.chat_id WHERE c.user_id=u.id) AS cost_usd,
              (SELECT MAX(m.created_at) FROM messages m JOIN chats c ON c.id=m.chat_id WHERE c.user_id=u.id) AS last_active_at
       FROM users u ORDER BY u.created_at`,
    )
    .all();
  res.json({ users: rows });
});

adminRouter.post('/users', (req, res) => {
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  const err = validateUsername(username) ?? validatePassword(password);
  if (err) return void res.status(400).json({ error: err });
  if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) return void res.status(409).json({ error: 'That username is already taken' });
  const user = createUser(username, password, 'user');
  res.status(201).json({ user });
});

adminRouter.patch('/users/:id', (req, res) => {
  const id = Number(req.params.id);
  const target = db.prepare('SELECT id, role FROM users WHERE id=?').get(id) as { id: number; role: string } | undefined;
  if (!target) return void res.status(404).json({ error: 'User not found' });
  if (req.body?.password !== undefined) {
    const err = validatePassword(String(req.body.password));
    if (err) return void res.status(400).json({ error: err });
    db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(String(req.body.password)), id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
  }
  if (req.body?.disabled !== undefined) {
    if (id === req.user!.id) return void res.status(400).json({ error: "You can't disable your own account" });
    const disabled = req.body.disabled ? 1 : 0;
    db.prepare('UPDATE users SET disabled=? WHERE id=?').run(disabled, id);
    if (disabled) db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
  }
  res.json({ ok: true });
});

adminRouter.delete('/users/:id', (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user!.id) return void res.status(400).json({ error: "You can't delete your own account" });
  const target = db.prepare('SELECT id FROM users WHERE id=?').get(id);
  if (!target) return void res.status(404).json({ error: 'User not found' });
  deleteUserWorkspaces(id);
  db.prepare('DELETE FROM users WHERE id=?').run(id); // cascades to sessions, chats, messages, attachments
  res.json({ ok: true });
});

// --- chats (read-only) ------------------------------------------------------
adminRouter.get('/chats', (req, res) => {
  const userId = Number(req.query.userId) || null;
  const q = String(req.query.q ?? '').trim();
  const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
  const rows = db
    .prepare(
      `SELECT c.*, u.username,
              (SELECT COUNT(*) FROM messages m WHERE m.chat_id=c.id) AS message_count,
              (SELECT COALESCE(SUM(m.cost_usd),0) FROM messages m WHERE m.chat_id=c.id) AS cost_usd
       FROM chats c JOIN users u ON u.id=c.user_id
       WHERE (? IS NULL OR c.user_id=?)
         AND (? = '' OR c.title LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\'
              OR EXISTS (SELECT 1 FROM messages m WHERE m.chat_id=c.id AND m.content LIKE ? ESCAPE '\\'))
       ORDER BY c.updated_at DESC LIMIT 300`,
    )
    .all(userId, userId, q, like, like, like) as (ChatRow & { username: string; message_count: number; cost_usd: number })[];
  res.json({
    chats: rows.map((c) => ({ ...chatDto(c), username: c.username, userId: c.user_id, messageCount: c.message_count, costUsd: c.cost_usd })),
  });
});

adminRouter.get('/chats/:id', (req, res) => {
  const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(req.params.id) as ChatRow | undefined;
  if (!chat) return void res.status(404).json({ error: 'Chat not found' });
  const owner = db.prepare('SELECT id, username FROM users WHERE id=?').get(chat.user_id);
  res.json({ chat: chatDto(chat), owner, messages: messageDtos(chat.id) });
});

// --- usage ------------------------------------------------------------------
adminRouter.get('/usage', (_req, res) => {
  const day = 86_400_000;
  const since = Date.now() - 30 * day;
  const totals = db
    .prepare(
      `SELECT COUNT(CASE WHEN role='user' THEN 1 END) AS user_messages,
              COUNT(CASE WHEN role='assistant' THEN 1 END) AS replies,
              COALESCE(SUM(cost_usd),0) AS cost_usd, COALESCE(SUM(input_tokens),0) AS input_tokens, COALESCE(SUM(output_tokens),0) AS output_tokens
       FROM messages`,
    )
    .get();
  const perUser = db
    .prepare(
      `SELECT u.id, u.username,
              COUNT(DISTINCT c.id) AS chats,
              COUNT(CASE WHEN m.role='user' THEN 1 END) AS messages,
              COALESCE(SUM(m.cost_usd),0) AS cost_usd,
              COALESCE(SUM(m.input_tokens),0) AS input_tokens,
              COALESCE(SUM(m.output_tokens),0) AS output_tokens,
              COALESCE(SUM(CASE WHEN m.created_at >= ? THEN m.cost_usd ELSE 0 END),0) AS cost_30d,
              MAX(m.created_at) AS last_active_at
       FROM users u LEFT JOIN chats c ON c.user_id=u.id LEFT JOIN messages m ON m.chat_id=c.id
       GROUP BY u.id ORDER BY cost_usd DESC, messages DESC`,
    )
    .all(since);
  const perModel = db
    .prepare(
      `SELECT COALESCE(model,'unknown') AS model, COUNT(*) AS replies, COALESCE(SUM(cost_usd),0) AS cost_usd,
              COALESCE(SUM(input_tokens),0) AS input_tokens, COALESCE(SUM(output_tokens),0) AS output_tokens
       FROM messages WHERE role='assistant' AND status IN ('done','stopped') GROUP BY model ORDER BY replies DESC`,
    )
    .all();
  const daily = db
    .prepare(
      `SELECT strftime('%Y-%m-%d', created_at/1000, 'unixepoch') AS day,
              COUNT(CASE WHEN role='user' THEN 1 END) AS messages, COALESCE(SUM(cost_usd),0) AS cost_usd
       FROM messages WHERE created_at >= ? GROUP BY day ORDER BY day`,
    )
    .all(since);
  res.json({ totals, perUser, perModel, daily });
});

// --- settings ---------------------------------------------------------------
adminRouter.get('/settings', (_req, res) => res.json({ settings: getAppSettings() }));

adminRouter.put('/settings', (req, res) => {
  const err = updateAppSettings(req.body ?? {});
  if (err) return void res.status(400).json({ error: err });
  res.json({ settings: getAppSettings() });
});

// --- Claude connection ------------------------------------------------------
adminRouter.get('/claude/status', async (_req, res) => {
  const status = await getClaudeStatus();
  const { raw: _raw, ...rest } = status;
  res.json({ status: rest, login: loginSnapshot() });
});

adminRouter.post('/claude/login/start', (req, res) => {
  startLogin(req.body?.kind === 'console' ? 'console' : 'claudeai');
  setMode('oauth');
  res.json({ login: loginSnapshot() });
});

adminRouter.get('/claude/login', (_req, res) => res.json({ login: loginSnapshot() }));

adminRouter.post('/claude/login/code', (req, res) => {
  const code = String(req.body?.code ?? '').trim();
  if (!code) return void res.status(400).json({ error: 'Paste the code first' });
  if (!submitLoginCode(code)) return void res.status(409).json({ error: 'No sign-in is waiting for a code. Start again.' });
  res.json({ login: loginSnapshot() });
});

adminRouter.post('/claude/login/cancel', (_req, res) => {
  cancelLogin();
  res.json({ login: loginSnapshot() });
});

adminRouter.post('/claude/logout', async (_req, res) => {
  cancelLogin();
  const r = await claudeLogout();
  res.json(r);
});

adminRouter.put('/claude/mode', (req, res) => {
  const mode = req.body?.mode === 'apikey' ? 'apikey' : 'oauth';
  if (mode === 'apikey' && !hasApiKey()) return void res.status(400).json({ error: 'Save an API key first' });
  setMode(mode);
  res.json({ ok: true });
});

adminRouter.put('/claude/apikey', (req, res) => {
  const key = String(req.body?.apiKey ?? '').trim();
  if (!/^sk-ant-[A-Za-z0-9_\-]{20,}$/.test(key)) return void res.status(400).json({ error: 'That does not look like an Anthropic API key (sk-ant-…)' });
  saveApiKey(key);
  setMode('apikey');
  res.json({ ok: true });
});

adminRouter.delete('/claude/apikey', (_req, res) => {
  removeApiKey();
  setMode('oauth');
  res.json({ ok: true });
});

adminRouter.get('/diagnostics', async (_req, res) => res.json({ checks: await diagnostics() }));

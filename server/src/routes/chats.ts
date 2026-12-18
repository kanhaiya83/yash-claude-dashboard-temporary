import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import multer from 'multer';
import { requireAuth } from '../auth.js';
import { config, EFFORTS } from '../config.js';
import { db } from '../db.js';
import { attachmentDto, chatDto, messageDtos, type ChatRow } from '../dto.js';
import { isRunning, startRun, stopRun, subscribe, userRunCount } from '../runner.js';
import { getAppSettings } from '../settings.js';
import { contentDisposition, INLINE_IMAGE_MIMES, mimeFor, now, safeFilename, truncate, uid } from '../util.js';
import { ensureWorkspace, removeWorkspace, resolveWorkspaceFile, wsDir } from '../workspace.js';

export const chatsRouter = Router();
chatsRouter.use(requireAuth);

function ownChat(req: Request, res: Response): ChatRow | null {
  const chat = db.prepare('SELECT * FROM chats WHERE id=? AND user_id=? AND deleted_at IS NULL').get(req.params.id, req.user!.id) as ChatRow | undefined;
  if (!chat) {
    res.status(404).json({ error: 'Chat not found' });
    return null;
  }
  return chat;
}

function validModel(id: unknown): string | null {
  const s = getAppSettings();
  const enabled = s.models.filter((m) => m.enabled);
  if (typeof id === 'string' && enabled.some((m) => m.id === id)) return id;
  return null;
}
const validEffort = (e: unknown): string | null => (e === '' || e === null || e === undefined ? '' : (EFFORTS as readonly string[]).includes(String(e)) ? String(e) : null);

// --- public config ----------------------------------------------------------
chatsRouter.get('/config', (_req, res) => {
  const s = getAppSettings();
  res.json({
    models: s.models.filter((m) => m.enabled).map((m) => ({ id: m.id, label: m.label, description: m.description })),
    efforts: EFFORTS,
    defaultModel: s.defaultModel,
    defaultEffort: s.defaultEffort,
    maxUploadBytes: config.maxUploadBytes,
    maxFiles: config.maxFilesPerMessage,
  });
});

// --- chats ------------------------------------------------------------------
chatsRouter.get('/chats', (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const rows = q
    ? (db
        .prepare(
          `SELECT * FROM chats WHERE user_id=? AND deleted_at IS NULL AND (title LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM messages m WHERE m.chat_id=chats.id AND m.content LIKE ? ESCAPE '\\'))
           ORDER BY updated_at DESC LIMIT 200`,
        )
        .all(req.user!.id, `%${q.replace(/[%_\\]/g, '\\$&')}%`, `%${q.replace(/[%_\\]/g, '\\$&')}%`) as ChatRow[])
    : (db.prepare('SELECT * FROM chats WHERE user_id=? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 500').all(req.user!.id) as ChatRow[]);
  res.json({ chats: rows.map(chatDto) });
});

chatsRouter.post('/chats', (req, res) => {
  const s = getAppSettings();
  const model = validModel(req.body?.model) ?? s.defaultModel;
  const effort = validEffort(req.body?.effort) ?? s.defaultEffort;
  const id = uid();
  const t = now();
  db.prepare('INSERT INTO chats(id,user_id,title,model,effort,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(id, req.user!.id, 'New chat', model, effort || null, t, t);
  res.status(201).json({ chat: chatDto(db.prepare('SELECT * FROM chats WHERE id=?').get(id) as ChatRow) });
});

chatsRouter.get('/chats/:id', (req, res) => {
  const chat = ownChat(req, res);
  if (!chat) return;
  res.json({ chat: chatDto(chat), messages: messageDtos(chat.id) });
});

chatsRouter.patch('/chats/:id', (req, res) => {
  const chat = ownChat(req, res);
  if (!chat) return;
  if (req.body?.title !== undefined) {
    const title = String(req.body.title).trim().slice(0, 120);
    if (!title) return void res.status(400).json({ error: 'Title cannot be empty' });
    db.prepare('UPDATE chats SET title=? WHERE id=?').run(title, chat.id);
  }
  if (req.body?.model !== undefined) {
    const m = validModel(req.body.model);
    if (!m) return void res.status(400).json({ error: 'Unknown model' });
    db.prepare('UPDATE chats SET model=? WHERE id=?').run(m, chat.id);
  }
  if (req.body?.effort !== undefined) {
    const e = validEffort(req.body.effort);
    if (e === null) return void res.status(400).json({ error: 'Unknown effort level' });
    db.prepare('UPDATE chats SET effort=? WHERE id=?').run(e || null, chat.id);
  }
  res.json({ chat: chatDto(db.prepare('SELECT * FROM chats WHERE id=?').get(chat.id) as ChatRow) });
});

// Soft delete: the owner no longer sees it; administrators still can.
chatsRouter.delete('/chats/:id', (req, res) => {
  const chat = ownChat(req, res);
  if (!chat) return;
  stopRun(chat.id);
  db.prepare('UPDATE chats SET deleted_at=? WHERE id=?').run(now(), chat.id);
  res.json({ ok: true });
});

// --- uploads ----------------------------------------------------------------
const upload = multer({
  limits: { fileSize: config.maxUploadBytes, files: config.maxFilesPerMessage },
  storage: multer.diskStorage({
    destination: (req, _file, cb) => cb(null, path.join(ensureWorkspace(req.params.id), 'uploads')),
    filename: (req, file, cb) => {
      const original = Buffer.from(file.originalname, 'latin1').toString('utf8'); // multer decodes names as latin1
      const dir = path.join(wsDir(req.params.id), 'uploads');
      let name = safeFilename(original);
      const ext = path.extname(name);
      const stem = name.slice(0, name.length - ext.length);
      for (let i = 1; fs.existsSync(path.join(dir, name)); i++) name = `${stem}-${i}${ext}`;
      cb(null, name);
    },
  }),
});

function checkChatForUpload(req: Request, res: Response, next: NextFunction) {
  if (ownChat(req, res)) next();
}

chatsRouter.post('/chats/:id/uploads', checkChatForUpload, upload.array('files', config.maxFilesPerMessage), (req, res) => {
  const files = (req.files as Express.Multer.File[]) ?? [];
  const out = [];
  for (const f of files) {
    const id = uid();
    const rel = `uploads/${f.filename}`;
    const mime = mimeFor(f.filename, f.mimetype);
    db.prepare(`INSERT INTO attachments(id,chat_id,message_id,kind,name,rel_path,mime,size,created_at) VALUES (?,?,?,?,?,?,?,?,?)`).run(id, req.params.id, null, 'upload', f.filename, rel, mime, f.size, now());
    out.push(attachmentDto({ id, chat_id: req.params.id, message_id: null, kind: 'upload', name: f.filename, mime, size: f.size, created_at: now() }));
  }
  res.status(201).json({ attachments: out });
});

chatsRouter.delete('/chats/:id/uploads/:attId', (req, res) => {
  const chat = ownChat(req, res);
  if (!chat) return;
  const a = db.prepare(`SELECT * FROM attachments WHERE id=? AND chat_id=? AND kind='upload' AND message_id IS NULL`).get(req.params.attId, chat.id) as { rel_path: string } | undefined;
  if (!a) return void res.status(404).json({ error: 'Upload not found' });
  const abs = resolveWorkspaceFile(chat.id, a.rel_path);
  if (abs) fs.rmSync(abs, { force: true });
  db.prepare('DELETE FROM attachments WHERE id=?').run(req.params.attId);
  res.json({ ok: true });
});

// --- sending ----------------------------------------------------------------
chatsRouter.post('/chats/:id/messages', (req, res) => {
  const chat = ownChat(req, res);
  if (!chat) return;
  if (isRunning(chat.id)) return void res.status(409).json({ error: 'Claude is still answering in this chat' });
  if (userRunCount(req.user!.id) >= config.maxRunsPerUser)
    return void res.status(429).json({ error: `You already have ${config.maxRunsPerUser} answers in progress. Wait for one to finish or stop it.` });

  const mode = String(req.body?.mode ?? 'send');
  const model = validModel(req.body?.model) ?? validModel(chat.model) ?? getAppSettings().defaultModel;
  const effort = validEffort(req.body?.effort);
  if (effort === null) return void res.status(400).json({ error: 'Unknown effort level' });
  const text = String(req.body?.text ?? '').trim();
  if (text.length > 200_000) return void res.status(400).json({ error: 'Message is too long' });
  const attachmentIds: string[] = Array.isArray(req.body?.attachmentIds) ? req.body.attachmentIds.map(String).slice(0, config.maxFilesPerMessage) : [];

  type Att = { id: string; name: string };
  const claimable = (): Att[] => {
    if (!attachmentIds.length) return [];
    const q = db.prepare(`SELECT id,name FROM attachments WHERE id=? AND chat_id=? AND kind='upload' AND message_id IS NULL`);
    return attachmentIds.map((id) => q.get(id, chat.id) as Att | undefined).filter((x): x is Att => !!x);
  };

  let userMessageId: number;
  let assistantId: number;

  try {
    const tx = db.transaction(() => {
      let carried: string[] = [];
      if (mode === 'regenerate') {
        const last = db.prepare('SELECT id, role FROM messages WHERE chat_id=? ORDER BY id DESC LIMIT 1').get(chat.id) as { id: number; role: string } | undefined;
        if (!last || last.role !== 'assistant') throw new HttpError(400, 'Nothing to regenerate');
        const lastUser = db.prepare(`SELECT id FROM messages WHERE chat_id=? AND role='user' ORDER BY id DESC LIMIT 1`).get(chat.id) as { id: number } | undefined;
        if (!lastUser) throw new HttpError(400, 'Nothing to regenerate');
        deleteMessagesFrom(chat.id, last.id);
        userMessageId = lastUser.id;
      } else {
        if (mode === 'edit') {
          const target = db.prepare(`SELECT id FROM messages WHERE id=? AND chat_id=? AND role='user'`).get(Number(req.body?.messageId), chat.id) as { id: number } | undefined;
          if (!target) throw new HttpError(404, 'Message not found');
          carried = (db.prepare(`SELECT id FROM attachments WHERE message_id=? AND kind='upload'`).all(target.id) as { id: string }[]).map((r) => r.id);
          deleteMessagesFrom(chat.id, target.id);
        } else if (mode !== 'send') throw new HttpError(400, 'Unknown mode');

        const atts = claimable();
        if (!text && !atts.length && !carried.length) throw new HttpError(400, 'Message is empty');
        const info = db.prepare(`INSERT INTO messages(chat_id,role,content,status,created_at) VALUES (?,?,?,?,?)`).run(chat.id, 'user', text, 'done', now());
        userMessageId = Number(info.lastInsertRowid);
        const set = db.prepare('UPDATE attachments SET message_id=? WHERE id=?');
        for (const id of carried) set.run(userMessageId, id);
        for (const a of atts) set.run(userMessageId, a.id);

        if (chat.title === 'New chat') {
          const firstName = atts[0]?.name;
          const t = truncate((text.split('\n').find((l) => l.trim()) ?? firstName ?? 'New chat').trim(), 60);
          db.prepare('UPDATE chats SET title=? WHERE id=?').run(t, chat.id);
        }
      }
      const a = db
        .prepare(`INSERT INTO messages(chat_id,role,content,status,model,effort,created_at) VALUES (?,?,?,?,?,?,?)`)
        .run(chat.id, 'assistant', '', 'queued', model, effort || null, now());
      assistantId = Number(a.lastInsertRowid);
      db.prepare('UPDATE chats SET model=?, effort=?, updated_at=?, claude_session_id=NULL WHERE id=?').run(
        model,
        effort || null,
        now(),
        chat.id,
      );
      // Keep the CLI session only for plain follow-ups (edits/regenerations rewrite history).
      if (mode === 'send') db.prepare('UPDATE chats SET claude_session_id=? WHERE id=?').run(chat.claude_session_id, chat.id);
    });
    tx();
  } catch (e) {
    if (e instanceof HttpError) return void res.status(e.status).json({ error: e.message });
    throw e;
  }

  startRun({ chatId: chat.id, userId: req.user!.id, assistantId: assistantId!, userMessageId: userMessageId!, model, effort: effort || '' });
  const all = messageDtos(chat.id);
  res.status(202).json({
    chat: chatDto(db.prepare('SELECT * FROM chats WHERE id=?').get(chat.id) as ChatRow),
    messages: all,
  });
});

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function deleteMessagesFrom(chatId: string, fromId: number) {
  const ids = (db.prepare('SELECT id FROM messages WHERE chat_id=? AND id>=?').all(chatId, fromId) as { id: number }[]).map((r) => r.id);
  for (const id of ids) {
    db.prepare(`DELETE FROM attachments WHERE message_id=? AND kind='generated'`).run(id);
    db.prepare(`UPDATE attachments SET message_id=NULL WHERE message_id=?`).run(id); // uploads re-claimed by caller if wanted
  }
  db.prepare('DELETE FROM messages WHERE chat_id=? AND id>=?').run(chatId, fromId);
}

chatsRouter.post('/chats/:id/stop', (req, res) => {
  const chat = ownChat(req, res);
  if (!chat) return;
  res.json({ stopped: stopRun(chat.id) });
});

// Server-sent events: live view of the running answer (reconnectable).
chatsRouter.get('/chats/:id/stream', (req, res) => {
  const chat = ownChat(req, res);
  if (!chat) return;
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  const send = (data: unknown) => res.write(`data: ${JSON.stringify(data)}\n\n`);
  const unsub = subscribe(chat.id, (ev) => {
    send(ev);
    if (ev.type === 'end') {
      cleanup();
      res.end();
    }
  });
  if (!unsub) {
    send({ type: 'idle' });
    return void res.end();
  }
  const hb = setInterval(() => res.write(': ping\n\n'), 15_000);
  const cleanup = () => {
    clearInterval(hb);
    unsub();
  };
  req.on('close', cleanup);
});

// --- files ------------------------------------------------------------------
export const filesRouter = Router();
filesRouter.use(requireAuth);

filesRouter.get('/:id', (req, res) => {
  const a = db
    .prepare(`SELECT a.*, c.user_id FROM attachments a JOIN chats c ON c.id=a.chat_id WHERE a.id=?`)
    .get(req.params.id) as { chat_id: string; name: string; rel_path: string; mime: string; user_id: number } | undefined;
  if (!a || (a.user_id !== req.user!.id && req.user!.role !== 'admin')) return void res.status(404).json({ error: 'File not found' });
  const abs = resolveWorkspaceFile(a.chat_id, a.rel_path);
  if (!abs) return void res.status(404).json({ error: 'File is no longer available' });
  const inline = req.query.inline === '1' && INLINE_IMAGE_MIMES.has(a.mime);
  res.set({
    'Content-Type': inline ? a.mime : 'application/octet-stream',
    'Content-Disposition': contentDisposition(inline ? 'inline' : 'attachment', a.name),
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cache-Control': 'private, max-age=300',
  });
  fs.createReadStream(abs).pipe(res);
});

// Housekeeping: drop uploads that were never attached to a message.
export function purgeOrphanUploads() {
  const cutoff = now() - 24 * 3600_000;
  const rows = db.prepare(`SELECT id, chat_id, rel_path FROM attachments WHERE kind='upload' AND message_id IS NULL AND created_at < ?`).all(cutoff) as { id: string; chat_id: string; rel_path: string }[];
  for (const r of rows) {
    const abs = resolveWorkspaceFile(r.chat_id, r.rel_path);
    if (abs) fs.rmSync(abs, { force: true });
    db.prepare('DELETE FROM attachments WHERE id=?').run(r.id);
  }
}

export function deleteUserWorkspaces(userId: number) {
  const chats = db.prepare('SELECT id FROM chats WHERE user_id=?').all(userId) as { id: string }[];
  for (const c of chats) {
    stopRun(c.id);
    removeWorkspace(c.id);
  }
}

import { db } from './db.js';
import { getRun } from './runner.js';

export interface ChatRow {
  id: string;
  user_id: number;
  title: string;
  model: string | null;
  effort: string | null;
  claude_session_id: string | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

interface MessageRow {
  id: number;
  chat_id: string;
  role: 'user' | 'assistant';
  content: string;
  status: string;
  error: string | null;
  model: string | null;
  effort: string | null;
  activity: string | null;
  cost_usd: number;
  input_tokens: number;
  output_tokens: number;
  duration_ms: number | null;
  created_at: number;
}

interface AttachmentRow {
  id: string;
  chat_id: string;
  message_id: number | null;
  kind: 'upload' | 'generated';
  name: string;
  mime: string;
  size: number;
  created_at: number;
}

export const attachmentDto = (a: AttachmentRow) => ({ id: a.id, name: a.name, mime: a.mime, size: a.size, kind: a.kind });

export function chatDto(c: ChatRow) {
  return {
    id: c.id,
    title: c.title,
    model: c.model,
    effort: c.effort,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
    deleted: !!c.deleted_at,
    running: !!getRun(c.id),
  };
}

export function messageDtos(chatId: string) {
  const rows = db.prepare('SELECT * FROM messages WHERE chat_id=? ORDER BY id').all(chatId) as MessageRow[];
  const atts = db.prepare('SELECT * FROM attachments WHERE chat_id=? AND message_id IS NOT NULL ORDER BY created_at, rowid').all(chatId) as AttachmentRow[];
  const byMsg = new Map<number, AttachmentRow[]>();
  for (const a of atts) {
    if (!byMsg.has(a.message_id!)) byMsg.set(a.message_id!, []);
    byMsg.get(a.message_id!)!.push(a);
  }
  const run = getRun(chatId);
  return rows.map((m) => {
    const live = run && run.assistantId === m.id;
    let activity: unknown = null;
    if (live) activity = run.activity;
    else if (m.activity) {
      try {
        activity = JSON.parse(m.activity);
      } catch {
        /* ignore */
      }
    }
    return {
      id: m.id,
      role: m.role,
      content: live ? run.text : m.content,
      status: live ? (run.status === 'queued' ? 'queued' : 'streaming') : m.status,
      error: m.error,
      model: m.model,
      effort: m.effort,
      activity,
      costUsd: m.cost_usd,
      inputTokens: m.input_tokens,
      outputTokens: m.output_tokens,
      durationMs: m.duration_ms,
      createdAt: m.created_at,
      attachments: (byMsg.get(m.id) ?? []).map(attachmentDto),
    };
  });
}

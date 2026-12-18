export interface User {
  id: number;
  username: string;
  role: 'admin' | 'user';
}
export interface Attachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: 'upload' | 'generated';
}
export interface Activity {
  id: string;
  name: string;
  label: string;
  detail?: string;
}
export interface Msg {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  status: 'done' | 'error' | 'stopped' | 'streaming' | 'queued';
  error: string | null;
  model: string | null;
  effort: string | null;
  activity: Activity[] | null;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  durationMs: number | null;
  createdAt: number;
  attachments: Attachment[];
}
export interface Chat {
  id: string;
  title: string;
  model: string | null;
  effort: string | null;
  createdAt: number;
  updatedAt: number;
  deleted: boolean;
  running: boolean;
}
export interface AppConfig {
  models: { id: string; label: string; description: string }[];
  efforts: string[];
  defaultModel: string;
  defaultEffort: string;
  maxUploadBytes: number;
  maxFiles: number;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  const res = await fetch('/api' + path, {
    method,
    credentials: 'same-origin',
    headers: body && !isForm ? { 'Content-Type': 'application/json' } : undefined,
    body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON */
  }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('session-expired'));
    throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`);
  }
  return data as T;
}

export type StreamEvent =
  | { type: 'snapshot'; text: string; status: string; activity: Activity[] }
  | { type: 'delta'; text: string }
  | { type: 'activity'; activity: Activity[] }
  | { type: 'status'; status: string }
  | { type: 'end'; status: 'done' | 'error' | 'stopped'; error?: string }
  | { type: 'idle' };

/** Subscribe to a chat's live answer. Resolves when the stream ends. */
export async function streamChat(chatId: string, onEvent: (e: StreamEvent) => void, signal: AbortSignal): Promise<void> {
  const res = await fetch(`/api/chats/${chatId}/stream`, { credentials: 'same-origin', signal });
  if (!res.ok || !res.body) throw new ApiError(res.status, 'Could not open stream');
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (chunk.startsWith('data: ')) {
        try {
          onEvent(JSON.parse(chunk.slice(6)));
        } catch {
          /* ignore malformed */
        }
      }
    }
  }
}

export const fileUrl = (id: string, inline = false) => `/api/files/${id}${inline ? '?inline=1' : ''}`;

export function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

export function fmtTime(ms: number | null | undefined): string {
  if (!ms) return '—';
  const d = new Date(ms);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

export const fmtCost = (n: number) => (n === 0 ? '$0' : n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`);
export const fmtNum = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));

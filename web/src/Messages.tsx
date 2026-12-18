import { useState } from 'react';
import { fileUrl, fmtCost, fmtSize, type Activity, type Attachment, type Msg } from './api';
import { Icon } from './Icons';
import { CopyButton, Markdown } from './Markdown';

export function AttachmentList({ items }: { items: Attachment[] }) {
  if (!items.length) return null;
  return (
    <div className="attachments">
      {items.map((a) =>
        a.mime.startsWith('image/') && ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(a.mime) ? (
          <a key={a.id} className="thumb" href={fileUrl(a.id, true)} target="_blank" rel="noopener noreferrer" title={a.name}>
            <img src={fileUrl(a.id, true)} alt={a.name} loading="lazy" />
          </a>
        ) : (
          <a key={a.id} className="file-card" href={fileUrl(a.id)} download={a.name} title={`Download ${a.name}`}>
            <span className="ico">
              <Icon name="file" size={18} />
            </span>
            <span className="meta">
              <div className="nm">{a.name}</div>
              <div className="sz">{a.kind === 'generated' ? 'Download · ' : ''}{fmtSize(a.size)}</div>
            </span>
            {a.kind === 'generated' && <Icon name="download" size={16} />}
          </a>
        ),
      )}
    </div>
  );
}

const TOOL_ICON: Record<string, string> = { WebSearch: 'globe', WebFetch: 'globe', Bash: 'terminal', Read: 'file', Write: 'file', Edit: 'edit', Glob: 'search', Grep: 'search' };

function ActivityList({ items, live }: { items: Activity[]; live: boolean }) {
  if (!items.length) return null;
  const rows = items.map((a) => (
    <div className="activity-item" key={a.id}>
      <Icon name={TOOL_ICON[a.name] ?? 'spark'} size={14} />
      <span>{a.label}</span>
      {a.detail && <span className="detail">· {a.detail}</span>}
    </div>
  ));
  if (live) return <div className="activity">{rows}</div>;
  return (
    <details className="activity">
      <summary>
        <Icon name="terminal" size={14} /> {items.length} step{items.length === 1 ? '' : 's'}
        <Icon name="down" size={13} />
      </summary>
      {rows}
    </details>
  );
}

export interface MessageProps {
  m: Msg;
  isLast: boolean;
  readOnly?: boolean;
  busy?: boolean;
  showCost?: boolean;
  modelLabel?: (id: string | null) => string;
  onEdit?: (id: number, text: string) => void;
  onRegenerate?: () => void;
}

export function MessageView({ m, isLast, readOnly, busy, showCost, modelLabel, onEdit, onRegenerate }: MessageProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.content);

  if (m.role === 'user') {
    return (
      <div className={`msg user ${isLast ? 'last' : ''}`}>
        {editing ? (
          <div className="edit-box">
            <textarea value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn small" onClick={() => setEditing(false)}>Cancel</button>
              <button
                className="btn small primary"
                disabled={!draft.trim() && !m.attachments.length}
                onClick={() => {
                  setEditing(false);
                  onEdit?.(m.id, draft.trim());
                }}
              >
                Save &amp; resend
              </button>
            </div>
          </div>
        ) : (
          <>
            <AttachmentList items={m.attachments} />
            {m.content && <div className="bubble">{m.content}</div>}
            <div className="msg-actions">
              <CopyButton text={m.content} />
              {!readOnly && (
                <button
                  className="icon-btn small"
                  title="Edit message"
                  disabled={busy}
                  onClick={() => {
                    setDraft(m.content);
                    setEditing(true);
                  }}
                >
                  <Icon name="edit" size={15} />
                </button>
              )}
            </div>
          </>
        )}
      </div>
    );
  }

  const live = m.status === 'streaming' || m.status === 'queued';
  return (
    <div className={`msg assistant ${isLast ? 'last' : ''}`}>
      {m.activity && <ActivityList items={m.activity} live={live} />}
      <div className="body">
        {m.content ? (
          live ? (
            <div className="cursor">
              <Markdown text={m.content} />
            </div>
          ) : (
            <Markdown text={m.content} />
          )
        ) : live ? (
          <div className="thinking" aria-label={m.status === 'queued' ? 'Waiting in queue' : 'Claude is thinking'}>
            <i /><i /><i />
            {m.status === 'queued' && <span className="hint" style={{ marginLeft: 8 }}>Waiting for a free slot…</span>}
          </div>
        ) : null}
      </div>
      {m.status === 'error' && <div className="err-box">{m.error || 'Something went wrong.'}</div>}
      {m.status === 'stopped' && <div className="stopped-note">Response stopped.</div>}
      <AttachmentList items={m.attachments} />
      {!live && (
        <div className="msg-actions">
          {m.content && <CopyButton text={m.content} />}
          {!readOnly && isLast && (
            <button className="icon-btn small" title="Regenerate" disabled={busy} onClick={onRegenerate}>
              <Icon name="refresh" size={15} />
              <span>{m.status === 'error' ? 'Retry' : 'Regenerate'}</span>
            </button>
          )}
          <span className="msg-meta">
            {modelLabel && m.model ? modelLabel(m.model) : ''}
            {m.effort ? ` · ${m.effort}` : ''}
            {showCost && m.costUsd > 0 ? ` · ${fmtCost(m.costUsd)} · ${m.inputTokens + m.outputTokens} tok` : ''}
          </span>
        </div>
      )}
    </div>
  );
}

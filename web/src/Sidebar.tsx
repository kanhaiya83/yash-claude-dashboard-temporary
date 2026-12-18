import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, ApiError, type Chat } from './api';
import { useApp } from './ctx';
import { Icon } from './Icons';
import { Logo, Modal, useClickOutside } from './ui';

function group(chats: Chat[]): { label: string; items: Chat[] }[] {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const day = 86_400_000;
  const buckets: [string, (t: number) => boolean][] = [
    ['Today', (t) => t >= start.getTime()],
    ['Yesterday', (t) => t >= start.getTime() - day],
    ['Previous 7 days', (t) => t >= start.getTime() - 7 * day],
    ['Previous 30 days', (t) => t >= start.getTime() - 30 * day],
    ['Older', () => true],
  ];
  const out = buckets.map(([label]) => ({ label, items: [] as Chat[] }));
  for (const c of chats) out[buckets.findIndex(([, f]) => f(c.updatedAt))].items.push(c);
  return out.filter((g) => g.items.length);
}

export function Sidebar() {
  const { chats, refreshChats, user, sidebarOpen } = useApp();
  const [q, setQ] = useState('');
  const loc = useLocation();
  const activeId = loc.pathname.startsWith('/chat/') ? loc.pathname.split('/')[2] : null;

  useEffect(() => {
    const t = setTimeout(() => void refreshChats(q.trim() || undefined), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [q, refreshChats]);

  // Keep running indicators fresh.
  const anyRunning = chats.some((c) => c.running);
  useEffect(() => {
    if (!anyRunning) return;
    const t = setInterval(() => void refreshChats(q.trim() || undefined), 3000);
    return () => clearInterval(t);
  }, [anyRunning, q, refreshChats]);

  return (
    <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
      <div className="sidebar-head">
        <div className="brand">
          <Logo size={24} /> Claude
        </div>
      </div>
      <Link to="/" className="btn new-chat">
        <Icon name="plus" size={17} /> New chat
      </Link>
      <div className="search">
        <Icon name="search" size={15} />
        <input className="input" placeholder="Search chats" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search chats" />
      </div>
      <nav className="chat-list" aria-label="Chats">
        {group(chats).map((g) => (
          <div key={g.label}>
            <h4>{g.label}</h4>
            {g.items.map((c) => (
              <ChatItem key={c.id} chat={c} active={c.id === activeId} />
            ))}
          </div>
        ))}
        {!chats.length && <p className="hint" style={{ padding: '8px 10px' }}>{q ? 'No matching chats.' : 'No chats yet.'}</p>}
      </nav>
      <UserFooter role={user.role} />
    </aside>
  );
}

function ChatItem({ chat, active }: { chat: Chat; active: boolean }) {
  const { refreshChats, toast } = useApp();
  const nav = useNavigate();
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(chat.title);
  const [confirmDel, setConfirmDel] = useState(false);
  const ref = useClickOutside<HTMLDivElement>(menu, () => setMenu(false));
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (renaming) inputRef.current?.select();
  }, [renaming]);

  async function saveTitle() {
    setRenaming(false);
    const t = title.trim();
    if (!t || t === chat.title) return setTitle(chat.title);
    try {
      await api('PATCH', `/chats/${chat.id}`, { title: t });
      await refreshChats();
    } catch (e) {
      toast((e as ApiError).message, 'error');
    }
  }

  async function del() {
    setConfirmDel(false);
    try {
      await api('DELETE', `/chats/${chat.id}`);
      if (active) nav('/');
      await refreshChats();
    } catch (e) {
      toast((e as ApiError).message, 'error');
    }
  }

  return (
    <div className={`chat-item ${active ? 'active' : ''} ${menu ? 'menu-open' : ''}`} ref={ref}>
      {renaming ? (
        <input
          ref={inputRef}
          className="input"
          value={title}
          maxLength={120}
          autoFocus
          onChange={(e) => setTitle(e.target.value)}
          onBlur={saveTitle}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void saveTitle();
            if (e.key === 'Escape') {
              setTitle(chat.title);
              setRenaming(false);
            }
          }}
        />
      ) : (
        <Link to={`/chat/${chat.id}`} title={chat.title}>
          {chat.title}
        </Link>
      )}
      {chat.running && <span className="running-dot" title="Claude is responding" />}
      {!renaming && (
        <button className="icon-btn dots" aria-label="Chat options" onClick={() => setMenu((m) => !m)}>
          <Icon name="more" size={17} />
        </button>
      )}
      {menu && (
        <div className="menu" style={{ right: 4, top: 36 }}>
          <button
            onClick={() => {
              setMenu(false);
              setRenaming(true);
            }}
          >
            <Icon name="edit" size={15} /> Rename
          </button>
          <button
            className="danger"
            onClick={() => {
              setMenu(false);
              setConfirmDel(true);
            }}
          >
            <Icon name="trash" size={15} /> Delete
          </button>
        </div>
      )}
      {confirmDel && (
        <Modal
          title="Delete chat?"
          onClose={() => setConfirmDel(false)}
          actions={
            <>
              <button className="btn" onClick={() => setConfirmDel(false)}>Cancel</button>
              <button className="btn danger solid" onClick={del}>Delete</button>
            </>
          }
        >
          <p style={{ margin: 0 }}>“{chat.title}” will be removed from your chat list.</p>
        </Modal>
      )}
    </div>
  );
}

function UserFooter({ role }: { role: string }) {
  const { user, logout, theme, toggleTheme, toast } = useApp();
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState(false);
  const ref = useClickOutside<HTMLDivElement>(open, () => setOpen(false));

  return (
    <div className="sidebar-foot" ref={ref}>
      {open && (
        <div className="menu" style={{ bottom: 58, left: 12, right: 12 }}>
          {role === 'admin' && (
            <Link to="/admin" onClick={() => setOpen(false)}>
              <Icon name="shield" size={16} /> Admin dashboard
            </Link>
          )}
          <button onClick={toggleTheme}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} /> {theme === 'dark' ? 'Light mode' : 'Dark mode'}
          </button>
          <button
            onClick={() => {
              setOpen(false);
              setPw(true);
            }}
          >
            <Icon name="key" size={16} /> Change password
          </button>
          <hr />
          <button onClick={logout}>
            <Icon name="logout" size={16} /> Sign out
          </button>
        </div>
      )}
      <button className="user-btn" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        <span className="avatar">{user.username[0]}</span>
        <span style={{ minWidth: 0 }}>
          <div className="name">{user.username}</div>
          <div className="role">{role === 'admin' ? 'Administrator' : 'Member'}</div>
        </span>
      </button>
      {pw && <PasswordModal onClose={() => setPw(false)} onDone={() => toast('Password updated')} />}
    </div>
  );
}

export function PasswordModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    setErr('');
    try {
      await api('POST', '/auth/password', { currentPassword: cur, newPassword: next });
      onDone();
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="Change password"
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !cur || next.length < 8} onClick={save}>Update</button>
        </>
      }
    >
      <div className="field">
        <label>Current password</label>
        <input className="input" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
      </div>
      <div className="field">
        <label>New password</label>
        <input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        <span className="hint">At least 8 characters.</span>
      </div>
      {err && <p className="error-text">{err}</p>}
    </Modal>
  );
}

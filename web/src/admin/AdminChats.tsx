import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, fmtCost, fmtTime, type Chat, type Msg } from '../api';
import { useApp } from '../ctx';
import { Icon } from '../Icons';
import { MessageView } from '../Messages';
import { Spinner } from '../ui';

interface AC extends Chat {
  username: string;
  userId: number;
  messageCount: number;
  costUsd: number;
}

export function AdminChats() {
  const { toast } = useApp();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const userId = params.get('userId') ?? '';
  const [q, setQ] = useState('');
  const [chats, setChats] = useState<AC[] | null>(null);
  const [users, setUsers] = useState<{ id: number; username: string }[]>([]);

  useEffect(() => {
    api<{ users: { id: number; username: string }[] }>('GET', '/admin/users').then((r) => setUsers(r.users)).catch(() => {});
  }, []);

  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        const qs = new URLSearchParams();
        if (userId) qs.set('userId', userId);
        if (q.trim()) qs.set('q', q.trim());
        setChats((await api<{ chats: AC[] }>('GET', `/admin/chats?${qs}`)).chats);
      } catch (e) {
        toast((e as Error).message, 'error');
      }
    }, 200);
    return () => clearTimeout(t);
  }, [userId, q, toast]);

  return (
    <>
      <h2>All chats</h2>
      <p className="lead">Read-only view of every conversation, including chats users have deleted.</p>
      <div className="row" style={{ marginBottom: 14 }}>
        <select className="input" style={{ maxWidth: 220 }} value={userId} onChange={(e) => setParams(e.target.value ? { userId: e.target.value } : {})} aria-label="Filter by user">
          <option value="">All users</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>{u.username}</option>
          ))}
        </select>
        <div className="search" style={{ margin: 0, flex: 1, minWidth: 200 }}>
          <Icon name="search" size={15} />
          <input className="input" placeholder="Search titles, usernames and message text" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      <div className="card table-scroll" style={{ padding: 8 }}>
        {!chats ? (
          <div style={{ padding: 24, textAlign: 'center' }}><Spinner /></div>
        ) : !chats.length ? (
          <p className="hint" style={{ padding: 16 }}>No chats found.</p>
        ) : (
          <table className="table">
            <thead>
              <tr><th>Title</th><th>User</th><th className="num">Messages</th><th className="num">Est. cost</th><th>Updated</th></tr>
            </thead>
            <tbody>
              {chats.map((c) => (
                <tr key={c.id} className="clickable" onClick={() => nav(`/admin/chats/${c.id}`)}>
                  <td>
                    {c.title} {c.deleted && <span className="badge bad">deleted by user</span>} {c.running && <span className="badge accent">live</span>}
                  </td>
                  <td>{c.username}</td>
                  <td className="num">{c.messageCount}</td>
                  <td className="num">{fmtCost(c.costUsd)}</td>
                  <td>{fmtTime(c.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

export function AdminChatView() {
  const { id } = useParams();
  const { toast, config } = useApp();
  const [data, setData] = useState<{ chat: Chat; owner: { id: number; username: string }; messages: Msg[] } | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await api<typeof data>('GET', `/admin/chats/${id}`);
        if (alive) setData(r);
        return r;
      } catch (e) {
        toast((e as Error).message, 'error');
      }
    };
    void load();
    const t = setInterval(() => {
      if (data?.chat.running) void load();
    }, 2500);
    return () => {
      alive = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, data?.chat.running]);

  if (!data)
    return (
      <div className="center-screen" style={{ flex: 1 }}><Spinner /></div>
    );
  const label = (mid: string | null) => config.models.find((m) => m.id === mid)?.label ?? mid ?? '';
  return (
    <>
      <div className="readonly-banner">
        Read-only view · <strong>{data.owner.username}</strong>
        {data.chat.deleted && ' · deleted by user'} · <Link to="/admin/chats">← all chats</Link>
      </div>
      <div className="messages" style={{ flex: 1 }}>
        <div className="messages-inner">
          <h2 style={{ fontFamily: 'var(--serif)', fontWeight: 500 }}>{data.chat.title}</h2>
          {data.messages.map((m, i) => (
            <MessageView key={m.id} m={m} isLast={i === data.messages.length - 1} readOnly showCost modelLabel={label} />
          ))}
        </div>
      </div>
    </>
  );
}

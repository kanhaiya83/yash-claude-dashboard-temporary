import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtCost, fmtTime } from '../api';
import { useApp } from '../ctx';
import { Icon } from '../Icons';
import { Modal, Spinner } from '../ui';

interface U {
  id: number;
  username: string;
  role: 'admin' | 'user';
  disabled: number;
  created_at: number;
  last_login_at: number | null;
  chat_count: number;
  message_count: number;
  cost_usd: number;
  last_active_at: number | null;
}

function genPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const a = new Uint32Array(14);
  crypto.getRandomValues(a);
  return [...a].map((n) => chars[n % chars.length]).join('');
}

export function AdminUsers() {
  const { toast, user: me } = useApp();
  const [users, setUsers] = useState<U[] | null>(null);
  const [create, setCreate] = useState(false);
  const [reset, setReset] = useState<U | null>(null);
  const [del, setDel] = useState<U | null>(null);

  const load = useCallback(async () => {
    try {
      setUsers((await api<{ users: U[] }>('GET', '/admin/users')).users);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }, [toast]);
  useEffect(() => void load(), [load]);

  async function toggle(u: U) {
    try {
      await api('PATCH', `/admin/users/${u.id}`, { disabled: !u.disabled });
      toast(u.disabled ? `${u.username} enabled` : `${u.username} disabled`);
      void load();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  return (
    <>
      <div className="row" style={{ marginBottom: 6 }}>
        <h2>Users</h2>
        <span className="spacer" />
        <button className="btn primary" onClick={() => setCreate(true)}>
          <Icon name="plus" size={16} /> Create user
        </button>
      </div>
      <p className="lead">Users can only chat. They sign in with the username and password you create here.</p>
      <div className="card table-scroll" style={{ padding: 8 }}>
        {!users ? (
          <div style={{ padding: 24, textAlign: 'center' }}><Spinner /></div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>User</th><th>Status</th><th className="num">Chats</th><th className="num">Messages</th><th className="num">Est. cost</th><th>Last active</th><th>Created</th><th />
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td>
                    <strong>{u.username}</strong> {u.role === 'admin' && <span className="badge accent">admin</span>}
                  </td>
                  <td>{u.disabled ? <span className="badge bad">disabled</span> : <span className="badge ok">active</span>}</td>
                  <td className="num">
                    {u.chat_count ? <Link to={`/admin/chats?userId=${u.id}`}>{u.chat_count}</Link> : 0}
                  </td>
                  <td className="num">{u.message_count}</td>
                  <td className="num">{fmtCost(u.cost_usd)}</td>
                  <td>{fmtTime(u.last_active_at ?? u.last_login_at)}</td>
                  <td>{new Date(u.created_at).toLocaleDateString()}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button className="btn small" onClick={() => setReset(u)}>Reset password</button>{' '}
                    {u.id !== me.id && (
                      <>
                        <button className="btn small" onClick={() => void toggle(u)}>{u.disabled ? 'Enable' : 'Disable'}</button>{' '}
                        <button className="btn small danger" onClick={() => setDel(u)}>Delete</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {create && <CreateModal onClose={() => setCreate(false)} onDone={() => void load()} />}
      {reset && <ResetModal user={reset} onClose={() => setReset(null)} />}
      {del && (
        <Modal
          title={`Delete ${del.username}?`}
          onClose={() => setDel(null)}
          actions={
            <>
              <button className="btn" onClick={() => setDel(null)}>Cancel</button>
              <button
                className="btn danger solid"
                onClick={async () => {
                  try {
                    await api('DELETE', `/admin/users/${del.id}`);
                    toast('User deleted');
                    setDel(null);
                    void load();
                  } catch (e) {
                    toast((e as Error).message, 'error');
                  }
                }}
              >
                Delete user and all their chats
              </button>
            </>
          }
        >
          <p style={{ margin: 0 }}>This permanently removes the account, all of its chats and uploaded or generated files. This cannot be undone. To keep the data, disable the account instead.</p>
        </Modal>
      )}
    </>
  );
}

function PasswordField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [show, setShow] = useState(true);
  return (
    <div className="field">
      <label>Password</label>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <input className="input" type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="new-password" />
        <button type="button" className="icon-btn" title={show ? 'Hide' : 'Show'} onClick={() => setShow((s) => !s)}><Icon name="eye" /></button>
        <button type="button" className="btn small" onClick={() => onChange(genPassword())}>Generate</button>
      </div>
      <span className="hint">At least 8 characters. Share it with the user securely; they can change it after signing in.</span>
    </div>
  );
}

function CreateModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState(genPassword());
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(false);
  async function save() {
    setBusy(true);
    setErr('');
    try {
      await api('POST', '/admin/users', { username, password });
      setCreated(true);
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (created)
    return (
      <Modal title="User created" onClose={onClose} actions={<button className="btn primary" onClick={onClose}>Done</button>}>
        <p style={{ marginTop: 0 }}>Share these credentials with the user:</p>
        <div className="link-box">Username: {username}{'\n'}Password: {password}</div>
        <button className="btn small" onClick={() => { void navigator.clipboard.writeText(`Username: ${username}\nPassword: ${password}`); toast('Copied'); }}>Copy credentials</button>
      </Modal>
    );
  return (
    <Modal
      title="Create user"
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !username || password.length < 8} onClick={save}>Create</button>
        </>
      }
    >
      <div className="field">
        <label>Username</label>
        <input className="input" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" />
        <span className="hint">3–32 characters: letters, numbers, dot, dash, underscore.</span>
      </div>
      <PasswordField value={password} onChange={setPassword} />
      {err && <p className="error-text">{err}</p>}
    </Modal>
  );
}

function ResetModal({ user, onClose }: { user: U; onClose: () => void }) {
  const { toast } = useApp();
  const [password, setPassword] = useState(genPassword());
  const [err, setErr] = useState('');
  async function save() {
    try {
      await api('PATCH', `/admin/users/${user.id}`, { password });
      toast(`Password reset for ${user.username}`);
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  return (
    <Modal
      title={`Reset password for ${user.username}`}
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={password.length < 8} onClick={save}>Reset password</button>
        </>
      }
    >
      <PasswordField value={password} onChange={setPassword} />
      <p className="hint">They will be signed out of all devices.</p>
      {err && <p className="error-text">{err}</p>}
    </Modal>
  );
}

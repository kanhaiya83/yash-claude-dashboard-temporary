import { useState, type FormEvent } from 'react';
import { api } from './api';
import { Logo, Spinner } from './ui';

export default function Login({ onLoggedIn }: { onLoggedIn: () => void | Promise<void> }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('POST', '/auth/login', { username, password });
      await onLoggedIn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <Logo size={34} />
        <h1>Welcome back</h1>
        <p className="sub">Sign in to continue to Claude.</p>
        <div className="field">
          <label htmlFor="u">Username</label>
          <input id="u" className="input" autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="p">Password</label>
          <input id="p" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn primary" style={{ width: '100%', marginTop: 6 }} disabled={busy || !username || !password}>
          {busy ? <Spinner /> : 'Sign in'}
        </button>
        <p className="hint" style={{ marginTop: 16, textAlign: 'center' }}>Accounts are created by your administrator.</p>
      </form>
    </div>
  );
}

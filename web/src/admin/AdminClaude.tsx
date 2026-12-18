import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useApp } from '../ctx';
import { CopyButton } from '../Markdown';
import { Modal, Spinner } from '../ui';

interface Status {
  installed: boolean;
  version: string | null;
  authMode: 'oauth' | 'apikey';
  loggedIn: boolean;
  authMethod: string | null;
  email: string | null;
  subscription: string | null;
  org: string | null;
  apiKeySaved: boolean;
  ready: boolean;
}
interface Login {
  state: 'idle' | 'starting' | 'awaiting_code' | 'success' | 'error';
  url: string | null;
  message: string;
}
interface Check { name: string; ok: boolean; detail: string }

export function AdminClaude() {
  const { toast } = useApp();
  const [status, setStatus] = useState<Status | null>(null);
  const [login, setLogin] = useState<Login>({ state: 'idle', url: null, message: '' });
  const [code, setCode] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const prevState = useRef(login.state);

  const loadStatus = useCallback(async () => {
    try {
      const r = await api<{ status: Status; login: Login }>('GET', '/admin/claude/status');
      setStatus(r.status);
      setLogin(r.login);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }, [toast]);

  const runChecks = useCallback(async () => {
    setChecks(null);
    try {
      setChecks((await api<{ checks: Check[] }>('GET', '/admin/diagnostics')).checks);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }, [toast]);

  useEffect(() => {
    void loadStatus();
    void runChecks();
  }, [loadStatus, runChecks]);

  // Poll while a sign-in is in progress.
  const active = login.state === 'starting' || login.state === 'awaiting_code';
  useEffect(() => {
    if (!active) return;
    const t = setInterval(async () => {
      try {
        setLogin((await api<{ login: Login }>('GET', '/admin/claude/login')).login);
      } catch {
        /* ignore */
      }
    }, 1200);
    return () => clearInterval(t);
  }, [active]);

  useEffect(() => {
    if (prevState.current !== login.state && login.state === 'success') {
      toast('Signed in to Claude');
      setCode('');
      void loadStatus();
    }
    prevState.current = login.state;
  }, [login.state, toast, loadStatus]);

  async function act<T>(fn: () => Promise<T>, ok?: string) {
    setBusy(true);
    try {
      const r = await fn();
      if (ok) toast(ok);
      return r;
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const start = (kind: 'claudeai' | 'console') =>
    act(async () => {
      setCode('');
      const r = await api<{ login: Login }>('POST', '/admin/claude/login/start', { kind });
      setLogin(r.login);
    });

  const submitCode = () =>
    act(async () => {
      const r = await api<{ login: Login }>('POST', '/admin/claude/login/code', { code });
      setLogin(r.login);
    });

  if (!status) return <div style={{ textAlign: 'center', padding: 40 }}><Spinner /></div>;

  return (
    <>
      <h2>Claude connection</h2>
      <p className="lead">Every answer in this app is produced by the Claude CLI on this server. Sign in once here; all users share this connection.</p>

      <div className="card">
        <h3>Status</h3>
        <dl className="kv">
          <dt>Claude CLI</dt>
          <dd><span className={`status-dot ${status.installed ? 'ok' : 'bad'}`} />{status.installed ? status.version : 'Not installed'}</dd>
          <dt>Active method</dt>
          <dd>{status.authMode === 'apikey' ? 'Anthropic API key' : 'CLI login (Claude account)'}</dd>
          <dt>Connection</dt>
          <dd>
            <span className={`status-dot ${status.ready ? 'ok' : 'bad'}`} />
            {status.ready ? 'Ready — users can chat' : status.authMode === 'apikey' ? 'No API key saved' : 'Not signed in'}
          </dd>
          {status.authMode === 'oauth' && status.loggedIn && (
            <>
              {status.email && (<><dt>Account</dt><dd>{status.email}</dd></>)}
              {status.subscription && (<><dt>Plan</dt><dd>{status.subscription}</dd></>)}
              {status.org && (<><dt>Organization</dt><dd>{status.org}</dd></>)}
              {status.authMethod && (<><dt>Auth method</dt><dd>{status.authMethod}</dd></>)}
            </>
          )}
        </dl>
        {status.loggedIn && (
          <div style={{ marginTop: 14 }}>
            <button className="btn small danger" onClick={() => setConfirmLogout(true)}>Sign out of Claude</button>
          </div>
        )}
      </div>

      <div className="card">
        <h3>Sign in with the Claude CLI</h3>
        {login.state === 'idle' || login.state === 'success' || login.state === 'error' ? (
          <>
            {login.state === 'error' && <p className="error-text">{login.message}</p>}
            <p className="hint" style={{ marginTop: 0 }}>
              This runs <code>claude auth login</code> on the server. You will open a link, approve access, and paste the code you are shown back here.
            </p>
            <div className="row">
              <button className="btn primary" disabled={busy || !status.installed} onClick={() => void start('claudeai')}>
                Sign in with Claude subscription
              </button>
              <button className="btn" disabled={busy || !status.installed} onClick={() => void start('console')}>
                Sign in with Anthropic Console
              </button>
            </div>
          </>
        ) : (
          <>
            {login.state === 'starting' ? (
              <p><Spinner /> &nbsp;Starting sign-in…</p>
            ) : (
              <>
                <p style={{ marginTop: 0 }}><strong>1.</strong> Open this link and sign in to the Claude account you want to use:</p>
                <div className="link-box">
                  <a href={login.url ?? '#'} target="_blank" rel="noopener noreferrer">{login.url}</a>
                </div>
                <div className="row" style={{ marginBottom: 14 }}>
                  <a className="btn small" href={login.url ?? '#'} target="_blank" rel="noopener noreferrer">Open link</a>
                  {login.url && <CopyButton text={login.url} label="Copy link" />}
                </div>
                <p><strong>2.</strong> Paste the code shown after you approve:</p>
                <div className="row" style={{ flexWrap: 'nowrap' }}>
                  <input className="input" placeholder="Paste code here" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && code.trim() && void submitCode()} autoComplete="off" spellCheck={false} />
                  <button className="btn primary" disabled={busy || !code.trim()} onClick={() => void submitCode()}>Submit</button>
                </div>
                {login.message && <p className="hint" style={{ marginTop: 10 }}>{login.message}</p>}
              </>
            )}
            <div style={{ marginTop: 12 }}>
              <button className="btn small" onClick={() => void act(async () => setLogin((await api<{ login: Login }>('POST', '/admin/claude/login/cancel')).login))}>Cancel</button>
            </div>
          </>
        )}
      </div>

      <div className="card">
        <h3>Use an API key instead (optional)</h3>
        <p className="hint" style={{ marginTop: 0 }}>
          If you serve many people, an Anthropic API key (pay per use) is the safer choice than sharing a personal subscription. The key is stored on the server with restricted permissions and never exposed to users or to code that Claude runs.
        </p>
        <div className="row" style={{ flexWrap: 'nowrap', marginBottom: 12 }}>
          <input className="input" type="password" placeholder={status.apiKeySaved ? 'A key is saved — paste a new one to replace it' : 'sk-ant-…'} value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off" />
          <button
            className="btn primary"
            disabled={busy || !apiKey}
            onClick={async () => {
              await act(() => api('PUT', '/admin/claude/apikey', { apiKey }), 'API key saved and activated');
              setApiKey('');
              void loadStatus();
            }}
          >
            Save key
          </button>
        </div>
        <div className="row">
          <label className="row" style={{ gap: 6 }}>
            <input type="radio" name="mode" checked={status.authMode === 'oauth'} onChange={async () => { await act(() => api('PUT', '/admin/claude/mode', { mode: 'oauth' })); void loadStatus(); }} />
            Use CLI login
          </label>
          <label className="row" style={{ gap: 6 }}>
            <input type="radio" name="mode" checked={status.authMode === 'apikey'} disabled={!status.apiKeySaved} onChange={async () => { await act(() => api('PUT', '/admin/claude/mode', { mode: 'apikey' })); void loadStatus(); }} />
            Use API key
          </label>
          {status.apiKeySaved && (
            <button className="btn small danger" onClick={async () => { await act(() => api('DELETE', '/admin/claude/apikey'), 'API key removed'); void loadStatus(); }}>Remove saved key</button>
          )}
        </div>
      </div>

      <div className="card">
        <div className="row"><h3 style={{ margin: 0 }}>Server checks</h3><span className="spacer" /><button className="btn small" onClick={() => void runChecks()}>Re-run</button></div>
        {!checks ? (
          <p><Spinner /></p>
        ) : (
          <table className="table" style={{ marginTop: 8 }}>
            <tbody>
              {checks.map((c) => (
                <tr key={c.name}>
                  <td style={{ width: 28 }}><span className={`status-dot ${c.ok ? 'ok' : 'bad'}`} /></td>
                  <td><strong>{c.name}</strong></td>
                  <td className="hint">{c.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {confirmLogout && (
        <Modal
          title="Sign out of Claude?"
          onClose={() => setConfirmLogout(false)}
          actions={
            <>
              <button className="btn" onClick={() => setConfirmLogout(false)}>Cancel</button>
              <button
                className="btn danger solid"
                onClick={async () => {
                  setConfirmLogout(false);
                  await act(() => api('POST', '/admin/claude/logout'), 'Signed out');
                  void loadStatus();
                }}
              >
                Sign out
              </button>
            </>
          }
        >
          <p style={{ margin: 0 }}>Users will not be able to chat until you sign in again.</p>
        </Modal>
      )}
    </>
  );
}

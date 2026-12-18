import { useEffect, useState } from 'react';
import { api } from '../api';
import { useApp } from '../ctx';
import { Icon } from '../Icons';
import { Spinner } from '../ui';

interface ModelDef { id: string; label: string; description: string; enabled: boolean }
interface S { models: ModelDef[]; defaultModel: string; defaultEffort: string; systemPrompt: string }

const EFFORTS = [['', 'Auto (CLI default)'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high'], ['max', 'Max']];

export function AdminSettings() {
  const { toast } = useApp();
  const [s, setS] = useState<S | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ settings: S }>('GET', '/admin/settings').then((r) => setS(r.settings)).catch((e) => toast(e.message, 'error'));
  }, [toast]);

  if (!s) return <div style={{ textAlign: 'center', padding: 40 }}><Spinner /></div>;

  const setModel = (i: number, patch: Partial<ModelDef>) => setS({ ...s, models: s.models.map((m, j) => (j === i ? { ...m, ...patch } : m)) });

  async function save() {
    setBusy(true);
    try {
      const r = await api<{ settings: S }>('PUT', '/admin/settings', s);
      setS(r.settings);
      toast('Settings saved. New messages use them immediately.');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="row"><h2>Settings</h2><span className="spacer" /><button className="btn primary" disabled={busy} onClick={save}>Save changes</button></div>
      <p className="lead">Control which models people can pick and how Claude behaves for everyone.</p>

      <div className="card">
        <h3>Models</h3>
        <p className="hint" style={{ marginTop: 0 }}>
          The <strong>ID</strong> is passed to <code>claude --model</code>. Use an alias (<code>opus</code>, <code>sonnet</code>, <code>haiku</code>, <code>fable</code>) to always get the latest version, or a full model name.
        </p>
        {s.models.map((m, i) => (
          <div className="model-row" key={i}>
            <input className="input" aria-label="Label" placeholder="Label" value={m.label} onChange={(e) => setModel(i, { label: e.target.value })} />
            <input className="input" aria-label="Model ID" placeholder="ID" value={m.id} onChange={(e) => setModel(i, { id: e.target.value })} style={{ fontFamily: 'var(--mono)', fontSize: 13 }} />
            <input className="input" aria-label="Description" placeholder="Description" value={m.description} onChange={(e) => setModel(i, { description: e.target.value })} />
            <label className="row" style={{ gap: 5 }}>
              <input type="checkbox" checked={m.enabled} onChange={(e) => setModel(i, { enabled: e.target.checked })} /> On
            </label>
            <button className="icon-btn" aria-label="Remove model" onClick={() => setS({ ...s, models: s.models.filter((_, j) => j !== i) })}><Icon name="trash" size={16} /></button>
          </div>
        ))}
        <button className="btn small" onClick={() => setS({ ...s, models: [...s.models, { id: '', label: '', description: '', enabled: true }] })}>
          <Icon name="plus" size={14} /> Add model
        </button>
      </div>

      <div className="card">
        <h3>Defaults</h3>
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <div className="field" style={{ minWidth: 220 }}>
            <label>Default model</label>
            <select className="input" value={s.defaultModel} onChange={(e) => setS({ ...s, defaultModel: e.target.value })}>
              {s.models.filter((m) => m.enabled && m.id).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </div>
          <div className="field" style={{ minWidth: 220 }}>
            <label>Default effort</label>
            <select className="input" value={s.defaultEffort} onChange={(e) => setS({ ...s, defaultEffort: e.target.value })}>
              {EFFORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
        </div>
        <span className="hint">Applies to people who haven’t picked their own yet. Users’ own picks are remembered in their browser.</span>
      </div>

      <div className="card">
        <h3>System prompt</h3>
        <p className="hint" style={{ marginTop: 0 }}>Extra instructions added for every conversation (tone, company context, rules). Users cannot see or change this. Max 20,000 characters.</p>
        <textarea className="input" rows={8} value={s.systemPrompt} onChange={(e) => setS({ ...s, systemPrompt: e.target.value })} placeholder="e.g. You are the assistant for Acme Corp. Answer concisely and in British English." />
      </div>
    </>
  );
}

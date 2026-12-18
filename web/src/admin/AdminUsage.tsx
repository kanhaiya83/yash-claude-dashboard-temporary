import { useEffect, useState } from 'react';
import { api, fmtCost, fmtNum, fmtTime } from '../api';
import { useApp } from '../ctx';
import { Spinner } from '../ui';

interface Usage {
  totals: { user_messages: number; replies: number; cost_usd: number; input_tokens: number; output_tokens: number };
  perUser: { id: number; username: string; chats: number; messages: number; cost_usd: number; cost_30d: number; input_tokens: number; output_tokens: number; last_active_at: number | null }[];
  perModel: { model: string; replies: number; cost_usd: number; input_tokens: number; output_tokens: number }[];
  daily: { day: string; messages: number; cost_usd: number }[];
}

export function AdminUsage() {
  const { toast, config } = useApp();
  const [u, setU] = useState<Usage | null>(null);
  useEffect(() => {
    api<Usage>('GET', '/admin/usage').then(setU).catch((e) => toast(e.message, 'error'));
  }, [toast]);
  if (!u) return <div style={{ textAlign: 'center', padding: 40 }}><Spinner /></div>;
  const max = Math.max(1, ...u.daily.map((d) => d.messages));
  const label = (id: string) => config.models.find((m) => m.id === id)?.label ?? id;
  return (
    <>
      <h2>Usage</h2>
      <p className="lead">
        Costs are estimates at API list prices as reported by the Claude CLI. If you use a subscription login, you are not billed per token, but the figures still show relative usage.
      </p>
      <div className="stats">
        <div className="stat"><div className="v">{u.totals.user_messages}</div><div className="l">Messages sent</div></div>
        <div className="stat"><div className="v">{fmtNum(u.totals.input_tokens + u.totals.output_tokens)}</div><div className="l">Tokens ({fmtNum(u.totals.input_tokens)} in · {fmtNum(u.totals.output_tokens)} out)</div></div>
        <div className="stat"><div className="v">{fmtCost(u.totals.cost_usd)}</div><div className="l">Estimated cost, all time</div></div>
        <div className="stat"><div className="v">{u.perUser.length}</div><div className="l">Accounts</div></div>
      </div>
      <div className="card">
        <h3>Messages per day (last 30 days)</h3>
        {u.daily.length ? (
          <>
            <div className="bars">
              {u.daily.map((d) => (
                <div key={d.day} className="bar" style={{ height: `${(d.messages / max) * 100}%` }} title={`${d.day}: ${d.messages} messages · ${fmtCost(d.cost_usd)}`} />
              ))}
            </div>
            <div className="bar-axis"><span>{u.daily[0].day}</span><span>{u.daily[u.daily.length - 1].day}</span></div>
          </>
        ) : (
          <p className="hint">No activity yet.</p>
        )}
      </div>
      <div className="card table-scroll">
        <h3>By user</h3>
        <table className="table">
          <thead><tr><th>User</th><th className="num">Chats</th><th className="num">Messages</th><th className="num">Tokens</th><th className="num">Cost (30d)</th><th className="num">Cost (all)</th><th>Last active</th></tr></thead>
          <tbody>
            {u.perUser.map((r) => (
              <tr key={r.id}>
                <td><strong>{r.username}</strong></td><td className="num">{r.chats}</td><td className="num">{r.messages}</td>
                <td className="num">{fmtNum(r.input_tokens + r.output_tokens)}</td><td className="num">{fmtCost(r.cost_30d)}</td><td className="num">{fmtCost(r.cost_usd)}</td><td>{fmtTime(r.last_active_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="card table-scroll">
        <h3>By model</h3>
        <table className="table">
          <thead><tr><th>Model</th><th className="num">Replies</th><th className="num">Tokens</th><th className="num">Cost</th></tr></thead>
          <tbody>
            {u.perModel.map((r) => (
              <tr key={r.model}><td>{label(r.model)}</td><td className="num">{r.replies}</td><td className="num">{fmtNum(r.input_tokens + r.output_tokens)}</td><td className="num">{fmtCost(r.cost_usd)}</td></tr>
            ))}
            {!u.perModel.length && <tr><td colSpan={4} className="hint">No replies yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

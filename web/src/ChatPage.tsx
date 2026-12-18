import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, ApiError, streamChat, type Chat, type Msg, type StreamEvent } from './api';
import { Composer } from './Composer';
import { useApp } from './ctx';
import { Icon } from './Icons';
import { MessageView } from './Messages';
import { Logo, Spinner } from './ui';

export default function ChatPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { config, user, toast, refreshChats, setSidebarOpen } = useApp();
  const [chat, setChat] = useState<Chat | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [loading, setLoading] = useState(!!id);
  const [notFound, setNotFound] = useState(false);
  const [sending, setSending] = useState(false);
  const [model, setModel] = useState(() => localStorage.getItem('model') || config.defaultModel);
  const [effort, setEffort] = useState(() => localStorage.getItem('effort') ?? config.defaultEffort);
  const [showDown, setShowDown] = useState(false);

  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const abort = useRef<AbortController | null>(null);
  const pending = useRef('');
  const raf = useRef(0);
  const mounted = useRef(true);
  const retries = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      abort.current?.abort();
      cancelAnimationFrame(raf.current);
    };
  }, []);

  // Validate remembered model against the (possibly changed) enabled list.
  useEffect(() => {
    if (!config.models.some((m) => m.id === model)) setModel(config.defaultModel);
  }, [config, model]);

  const streaming = messages.some((m) => m.status === 'streaming' || m.status === 'queued');

  const patchLast = useCallback((fn: (m: Msg) => Msg) => {
    setMessages((cur) => {
      if (!cur.length) return cur;
      const last = cur[cur.length - 1];
      if (last.role !== 'assistant') return cur;
      return [...cur.slice(0, -1), fn(last)];
    });
  }, []);

  const flush = useCallback(() => {
    raf.current = 0;
    const t = pending.current;
    if (!t) return;
    pending.current = '';
    patchLast((m) => ({ ...m, content: m.content + t, status: 'streaming' }));
  }, [patchLast]);

  const load = useCallback(
    async (chatId: string, attach = true) => {
      try {
        const r = await api<{ chat: Chat; messages: Msg[] }>('GET', `/chats/${chatId}`);
        if (!mounted.current) return;
        setChat(r.chat);
        setMessages(r.messages);
        if (r.chat.model && config.models.some((m) => m.id === r.chat.model)) setModel(r.chat.model);
        if (r.chat.effort !== null || r.chat.model) setEffort(r.chat.effort ?? '');
        setLoading(false);
        const last = r.messages[r.messages.length - 1];
        if (attach && last && (last.status === 'streaming' || last.status === 'queued') && r.chat.running) attachStream(chatId);
      } catch (e) {
        if (!mounted.current) return;
        if (e instanceof ApiError && e.status === 404) setNotFound(true);
        else toast((e as Error).message, 'error');
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [config.models],
  );

  const attachStream = useCallback(
    (chatId: string) => {
      abort.current?.abort();
      const ac = new AbortController();
      abort.current = ac;
      let ended = false;
      const onEvent = (e: StreamEvent) => {
        if (!mounted.current) return;
        switch (e.type) {
          case 'snapshot':
            pending.current = '';
            patchLast((m) => ({ ...m, content: e.text, activity: e.activity, status: e.status === 'queued' ? 'queued' : 'streaming' }));
            break;
          case 'delta':
            pending.current += e.text;
            if (!raf.current) raf.current = requestAnimationFrame(flush);
            break;
          case 'activity':
            patchLast((m) => ({ ...m, activity: e.activity }));
            break;
          case 'status':
            patchLast((m) => ({ ...m, status: e.status === 'queued' ? 'queued' : 'streaming' }));
            break;
          case 'end':
          case 'idle':
            ended = true;
            break;
        }
      };
      streamChat(chatId, onEvent, ac.signal)
        .catch(() => {})
        .finally(async () => {
          if (ac.signal.aborted || !mounted.current) return;
          cancelAnimationFrame(raf.current);
          raf.current = 0;
          pending.current = '';
          await load(chatId, !ended && retries.current++ < 5);
          if (ended) retries.current = 0;
          void refreshChats();
        });
    },
    [flush, load, patchLast, refreshChats],
  );

  useEffect(() => {
    if (id) void load(id);
  }, [id, load]);

  // auto-scroll
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
    stick.current = near;
    setShowDown(!near);
  };

  const changeModel = (m: string) => {
    setModel(m);
    localStorage.setItem('model', m);
  };
  const changeEffort = (e: string) => {
    setEffort(e);
    localStorage.setItem('effort', e);
  };

  async function onSend(text: string, files: File[]): Promise<boolean> {
    setSending(true);
    stick.current = true;
    let cid = id;
    let created = false;
    try {
      if (!cid) {
        const r = await api<{ chat: Chat }>('POST', '/chats', { model, effort });
        cid = r.chat.id;
        created = true;
      }
      let attachmentIds: string[] = [];
      if (files.length) {
        const fd = new FormData();
        for (const f of files) fd.append('files', f, f.name);
        const up = await api<{ attachments: { id: string }[] }>('POST', `/chats/${cid}/uploads`, fd);
        attachmentIds = up.attachments.map((a) => a.id);
      }
      const r = await api<{ chat: Chat; messages: Msg[] }>('POST', `/chats/${cid}/messages`, { text, attachmentIds, model, effort });
      void refreshChats();
      if (created) nav(`/chat/${cid}`);
      else {
        setChat(r.chat);
        setMessages(r.messages);
        attachStream(cid!);
      }
      return true;
    } catch (e) {
      toast((e as Error).message, 'error');
      if (created && cid) void api('DELETE', `/chats/${cid}`).then(() => refreshChats());
      return false;
    } finally {
      setSending(false);
    }
  }

  async function resend(body: Record<string, unknown>) {
    if (!id) return;
    stick.current = true;
    try {
      const r = await api<{ chat: Chat; messages: Msg[] }>('POST', `/chats/${id}/messages`, { ...body, model, effort });
      setChat(r.chat);
      setMessages(r.messages);
      attachStream(id);
      void refreshChats();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  async function stop() {
    if (!id) return;
    try {
      await api('POST', `/chats/${id}/stop`);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  const modelLabel = (mid: string | null) => config.models.find((m) => m.id === mid)?.label ?? mid ?? '';

  if (notFound)
    return (
      <main className="main">
        <div className="empty">
          <h1>Chat not found</h1>
          <button className="btn primary" onClick={() => nav('/')}>Start a new chat</button>
        </div>
      </main>
    );

  const composer = (
    <Composer
      model={model}
      effort={effort}
      onModel={changeModel}
      onEffort={changeEffort}
      onSend={onSend}
      onStop={stop}
      streaming={streaming}
      sending={sending}
      centered={!id}
    />
  );

  return (
    <main className="main">
      <div className="topbar">
        <button className="icon-btn mobile-only" aria-label="Open sidebar" onClick={() => setSidebarOpen(true)}>
          <Icon name="menu" size={20} />
        </button>
        <span className="title">{chat?.title ?? ''}</span>
      </div>
      {!id ? (
        <div className="empty">
          <Logo size={44} />
          <h1>
            Hello, {user.username}
          </h1>
          <div style={{ width: '100%', maxWidth: 760 }}>{composer}</div>
        </div>
      ) : loading ? (
        <div className="center-screen" style={{ flex: 1 }}>
          <Spinner />
        </div>
      ) : (
        <>
          <div className="messages" ref={scroller} onScroll={onScroll}>
            <div className="messages-inner">
              {messages.map((m, i) => (
                <MessageView
                  key={m.id}
                  m={m}
                  isLast={i === messages.length - 1}
                  busy={streaming}
                  showCost={user.role === 'admin'}
                  modelLabel={modelLabel}
                  onEdit={(mid, t) => void resend({ mode: 'edit', messageId: mid, text: t })}
                  onRegenerate={() => void resend({ mode: 'regenerate' })}
                />
              ))}
            </div>
          </div>
          {showDown && (
            <button
              className="icon-btn scroll-down"
              aria-label="Scroll to latest"
              onClick={() => {
                const el = scroller.current;
                if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
              }}
            >
              <Icon name="down" size={18} />
            </button>
          )}
          {composer}
        </>
      )}
    </main>
  );
}

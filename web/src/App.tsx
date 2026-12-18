import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api, ApiError, type AppConfig, type Chat, type User } from './api';
import { AdminLayout } from './admin/AdminLayout';
import { AppContext } from './ctx';
import ChatPage from './ChatPage';
import Login from './Login';
import { Sidebar } from './Sidebar';
import { Spinner, Toasts, useToasts } from './ui';

export default function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [chats, setChats] = useState<Chat[]>([]);
  const [theme, setTheme] = useState<'light' | 'dark'>((document.documentElement.dataset.theme as 'light' | 'dark') || 'light');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { items, toast } = useToasts();
  const loc = useLocation();

  const loadSession = useCallback(async () => {
    try {
      const me = await api<{ user: User }>('GET', '/auth/me');
      const [cfg, list] = await Promise.all([api<AppConfig>('GET', '/config'), api<{ chats: Chat[] }>('GET', '/chats')]);
      setConfig(cfg);
      setChats(list.chats);
      setUser(me.user);
    } catch (e) {
      if (e instanceof ApiError && e.status !== 401) toast(e.message, 'error');
      setUser(null);
    }
  }, []);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  useEffect(() => {
    const h = () => setUser(null);
    window.addEventListener('session-expired', h);
    return () => window.removeEventListener('session-expired', h);
  }, []);

  useEffect(() => setSidebarOpen(false), [loc.pathname]);

  const refreshChats = useCallback(async (q?: string) => {
    try {
      const r = await api<{ chats: Chat[] }>('GET', '/chats' + (q ? `?q=${encodeURIComponent(q)}` : ''));
      setChats(r.chats);
    } catch {
      /* ignore transient errors */
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await api('POST', '/auth/logout');
    } finally {
      setUser(null);
      setChats([]);
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((t) => {
      const n = t === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = n;
      localStorage.setItem('theme', n);
      return n;
    });
  }, []);

  const ctx = useMemo(
    () => (user && config ? { user, config, chats, refreshChats, toast, logout, theme, toggleTheme, sidebarOpen, setSidebarOpen } : null),
    [user, config, chats, refreshChats, logout, theme, toggleTheme, sidebarOpen],
  );

  if (user === undefined)
    return (
      <div className="center-screen">
        <Spinner />
      </div>
    );
  if (!user || !ctx)
    return (
      <>
        <Login onLoggedIn={loadSession} />
        <Toasts items={items} />
      </>
    );

  return (
    <AppContext.Provider value={ctx}>
      <Routes>
        <Route path="/admin/*" element={user.role === 'admin' ? <AdminLayout /> : <Navigate to="/" replace />} />
        <Route
          path="*"
          element={
            <div className="shell">
              <Sidebar />
              <div className={`scrim ${sidebarOpen ? 'open' : ''}`} onClick={() => setSidebarOpen(false)} />
              <Routes>
                <Route path="/" element={<ChatPage key="new" />} />
                <Route path="/chat/:id" element={<ChatRoute />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </div>
          }
        />
      </Routes>
      <Toasts items={items} />
    </AppContext.Provider>
  );
}

import { useParams } from 'react-router-dom';
function ChatRoute() {
  const { id } = useParams();
  return <ChatPage key={id} />;
}

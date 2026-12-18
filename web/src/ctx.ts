import { createContext, useContext } from 'react';
import type { AppConfig, Chat, User } from './api';

export interface AppCtx {
  user: User;
  config: AppConfig;
  chats: Chat[];
  refreshChats: (q?: string) => Promise<void>;
  toast: (msg: string, kind?: 'info' | 'error') => void;
  logout: () => Promise<void>;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  sidebarOpen: boolean;
  setSidebarOpen: (v: boolean) => void;
}

export const AppContext = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const c = useContext(AppContext);
  if (!c) throw new Error('AppContext missing');
  return c;
}

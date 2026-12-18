import { Link, NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { Icon } from '../Icons';
import { Logo } from '../ui';
import { AdminChatView, AdminChats } from './AdminChats';
import { AdminClaude } from './AdminClaude';
import { AdminSettings } from './AdminSettings';
import { AdminUsage } from './AdminUsage';
import { AdminUsers } from './AdminUsers';

const tabs = [
  ['users', 'Users'],
  ['chats', 'All chats'],
  ['usage', 'Usage'],
  ['claude', 'Claude connection'],
  ['settings', 'Settings'],
];

export function AdminLayout() {
  return (
    <div className="admin">
      <header className="admin-head">
        <div className="brand">
          <Logo size={22} /> Admin
        </div>
        <nav className="tabs">
          {tabs.map(([to, label]) => (
            <NavLink key={to} to={`/admin/${to}`} className={({ isActive }) => `tab ${isActive ? 'active' : ''}`}>
              {label}
            </NavLink>
          ))}
        </nav>
        <Link to="/" className="btn small">
          <Icon name="back" size={15} /> Back to chat
        </Link>
      </header>
      <Routes>
        <Route index element={<Navigate to="users" replace />} />
        <Route path="users" element={<Body><AdminUsers /></Body>} />
        <Route path="chats" element={<Body><AdminChats /></Body>} />
        <Route path="chats/:id" element={<AdminChatView />} />
        <Route path="usage" element={<Body><AdminUsage /></Body>} />
        <Route path="claude" element={<Body><AdminClaude /></Body>} />
        <Route path="settings" element={<Body><AdminSettings /></Body>} />
        <Route path="*" element={<Navigate to="users" replace />} />
      </Routes>
    </div>
  );
}

function Body({ children }: { children: React.ReactNode }) {
  return (
    <div className="admin-body">
      <div className="admin-inner">{children}</div>
    </div>
  );
}

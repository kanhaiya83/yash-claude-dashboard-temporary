import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export const wsDir = (chatId: string) => path.join(config.workspacesDir, chatId);

export function ensureWorkspace(chatId: string): string {
  const dir = wsDir(chatId);
  fs.mkdirSync(path.join(dir, 'uploads'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'outputs'), { recursive: true });
  return dir;
}

export function removeWorkspace(chatId: string) {
  fs.rmSync(wsDir(chatId), { recursive: true, force: true });
}

/**
 * Resolve a stored relative path to an absolute path, only if it is a regular
 * (non-symlinked, non-hardlinked) file that really lives inside the chat workspace.
 */
export function resolveWorkspaceFile(chatId: string, rel: string): string | null {
  const root = wsDir(chatId);
  const abs = path.resolve(root, rel);
  if (!abs.startsWith(root + path.sep)) return null;
  try {
    const st = fs.lstatSync(abs);
    if (!st.isFile() || st.nlink > 1) return null;
    const real = fs.realpathSync(abs);
    if (!real.startsWith(fs.realpathSync(root) + path.sep)) return null;
    return abs;
  } catch {
    return null;
  }
}

export interface FileInfo {
  mtimeMs: number;
  size: number;
}

/** Recursively list regular files under outputs/ (no symlinks, no dotfiles). */
export function listOutputs(chatId: string, limit = 100): Map<string, FileInfo> {
  const root = path.join(wsDir(chatId), 'outputs');
  const out = new Map<string, FileInfo>();
  const walk = (dir: string, depth: number) => {
    if (depth > 6 || out.size >= limit) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const abs = path.join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) walk(abs, depth + 1);
      else if (e.isFile()) {
        const st = fs.statSync(abs);
        if (st.nlink > 1) continue;
        out.set(path.relative(wsDir(chatId), abs), { mtimeMs: st.mtimeMs, size: st.size });
        if (out.size >= limit) return;
      }
    }
  };
  walk(root, 0);
  return out;
}

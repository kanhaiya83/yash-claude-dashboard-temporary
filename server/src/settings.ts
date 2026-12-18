import { getSetting, setSetting } from './db.js';
import { EFFORTS } from './config.js';

export interface ModelDef {
  id: string; // value passed to `claude --model`
  label: string;
  description: string;
  enabled: boolean;
}

export const DEFAULT_MODELS: ModelDef[] = [
  { id: 'opus', label: 'Opus 5.5', description: 'Most capable for complex work', enabled: true },
  { id: 'sonnet', label: 'Sonnet 5.5', description: 'Smart, efficient for everyday use', enabled: true },
  { id: 'haiku', label: 'Haiku 5.5', description: 'Fastest for quick answers', enabled: true },
  { id: 'fable', label: 'Fable 5.2', description: 'Creative writing and long-form', enabled: true },
];

export interface AppSettings {
  models: ModelDef[];
  defaultModel: string;
  defaultEffort: string; // '' = CLI default
  systemPrompt: string;
}

export function getModels(): ModelDef[] {
  const stored = getSetting<ModelDef[] | null>('models', null);
  return stored && stored.length ? stored : DEFAULT_MODELS;
}

export function getAppSettings(): AppSettings {
  const models = getModels();
  const enabled = models.filter((m) => m.enabled);
  const defaultModel = getSetting<string>('defaultModel', 'sonnet');
  return {
    models,
    defaultModel: enabled.some((m) => m.id === defaultModel) ? defaultModel : (enabled[0]?.id ?? 'sonnet'),
    defaultEffort: getSetting<string>('defaultEffort', ''),
    systemPrompt: getSetting<string>('systemPrompt', ''),
  };
}

export function updateAppSettings(input: Partial<AppSettings>): string | null {
  if (input.models !== undefined) {
    if (!Array.isArray(input.models) || input.models.length === 0) return 'At least one model is required';
    const seen = new Set<string>();
    const cleaned: ModelDef[] = [];
    for (const m of input.models) {
      const id = String(m?.id ?? '').trim();
      const label = String(m?.label ?? '').trim();
      if (!/^[A-Za-z0-9._:\-\[\]]{1,80}$/.test(id)) return `Invalid model id: ${id || '(empty)'}`;
      if (!label || label.length > 60) return `Invalid label for ${id}`;
      if (seen.has(id)) return `Duplicate model id: ${id}`;
      seen.add(id);
      cleaned.push({ id, label, description: String(m?.description ?? '').slice(0, 120), enabled: m?.enabled !== false });
    }
    if (!cleaned.some((m) => m.enabled)) return 'Enable at least one model';
    setSetting('models', cleaned);
  }
  if (input.defaultModel !== undefined) setSetting('defaultModel', String(input.defaultModel));
  if (input.defaultEffort !== undefined) {
    const e = String(input.defaultEffort);
    if (e && !(EFFORTS as readonly string[]).includes(e)) return 'Invalid effort level';
    setSetting('defaultEffort', e);
  }
  if (input.systemPrompt !== undefined) {
    const sp = String(input.systemPrompt);
    if (sp.length > 20000) return 'System prompt is too long (max 20,000 characters)';
    setSetting('systemPrompt', sp);
  }
  return null;
}

export type AuthMode = 'oauth' | 'apikey';
export const getAuthMode = (): AuthMode => (getSetting<string>('authMode', 'oauth') === 'apikey' ? 'apikey' : 'oauth');
export const setAuthMode = (m: AuthMode) => setSetting('authMode', m);

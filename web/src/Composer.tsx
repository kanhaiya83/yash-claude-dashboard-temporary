import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { fmtSize } from './api';
import { useApp } from './ctx';
import { Icon } from './Icons';
import { useClickOutside } from './ui';

const EFFORT_LABEL: Record<string, string> = { '': 'Auto', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };
const EFFORT_DESC: Record<string, string> = {
  '': 'Let Claude decide',
  low: 'Fastest, lightest thinking',
  medium: 'Balanced',
  high: 'Deeper reasoning',
  xhigh: 'Very thorough',
  max: 'Maximum effort, slowest',
};

interface Props {
  model: string;
  effort: string;
  onModel: (m: string) => void;
  onEffort: (e: string) => void;
  onSend: (text: string, files: File[]) => Promise<boolean>;
  onStop: () => void;
  streaming: boolean;
  sending: boolean;
  centered?: boolean;
}

export function Composer({ model, effort, onModel, onEffort, onSend, onStop, streaming, sending, centered }: Props) {
  const { config, toast } = useApp();
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [drag, setDrag] = useState(false);
  const [menu, setMenu] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const menuRef = useClickOutside<HTMLDivElement>(menu, () => setMenu(false));

  const previews = useMemo(() => files.map((f) => (f.type.startsWith('image/') ? URL.createObjectURL(f) : null)), [files]);
  useEffect(() => () => previews.forEach((p) => p && URL.revokeObjectURL(p)), [previews]);

  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 240) + 'px';
  }, [text]);

  useEffect(() => {
    ta.current?.focus();
  }, []);

  const addFiles = useCallback(
    (list: File[]) => {
      if (!list.length) return;
      setFiles((cur) => {
        const next = [...cur];
        for (const f of list) {
          if (f.size > config.maxUploadBytes) {
            toast(`${f.name} is larger than ${fmtSize(config.maxUploadBytes)}`, 'error');
            continue;
          }
          if (f.size === 0) {
            toast(`${f.name} is empty`, 'error');
            continue;
          }
          if (next.length >= config.maxFiles) {
            toast(`You can attach up to ${config.maxFiles} files`, 'error');
            break;
          }
          next.push(f);
        }
        return next;
      });
    },
    [config.maxUploadBytes, config.maxFiles, toast],
  );

  // Drag & drop anywhere on the page.
  useEffect(() => {
    let depth = 0;
    const has = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => {
      if (!has(e)) return;
      depth++;
      setDrag(true);
    };
    const leave = (e: DragEvent) => {
      if (!has(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDrag(false);
    };
    const over = (e: DragEvent) => has(e) && e.preventDefault();
    const drop = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      depth = 0;
      setDrag(false);
      addFiles([...(e.dataTransfer?.files ?? [])]);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, [addFiles]);

  const canSend = !sending && !streaming && (text.trim().length > 0 || files.length > 0);

  async function submit() {
    if (!canSend) return;
    const ok = await onSend(text.trim(), files);
    if (ok) {
      setText('');
      setFiles([]);
    }
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  }

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const pasted = [...e.clipboardData.files];
    if (pasted.length) {
      e.preventDefault();
      addFiles(pasted.map((f, i) => (f.name === 'image.png' ? new File([f], `pasted-image-${Date.now()}-${i}.png`, { type: f.type }) : f)));
    }
  }

  const modelLabel = config.models.find((m) => m.id === model)?.label ?? model;

  return (
    <div className={`composer-wrap ${centered ? 'centered' : ''}`}>
      <div className={`composer ${drag ? 'drag' : ''}`}>
        {files.length > 0 && (
          <div className="pending">
            {files.map((f, i) => (
              <div className="chip" key={`${f.name}-${i}`}>
                {previews[i] ? <img src={previews[i]!} alt="" /> : <Icon name="file" size={20} />}
                <div style={{ minWidth: 0 }}>
                  <div className="nm">{f.name}</div>
                  <div className="sz">{fmtSize(f.size)}</div>
                </div>
                <button className="icon-btn small" aria-label={`Remove ${f.name}`} onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}>
                  <Icon name="x" size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
        <textarea
          ref={ta}
          rows={1}
          value={text}
          placeholder={drag ? 'Drop files to attach…' : 'How can I help you today?'}
          aria-label="Message"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          onPaste={onPaste}
        />
        <div className="composer-bar">
          <input ref={fileInput} type="file" multiple hidden onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
          <button className="icon-btn" title="Attach files or images" aria-label="Attach files" onClick={() => fileInput.current?.click()}>
            <Icon name="clip" size={19} />
          </button>
          <span className="spacer" />
          <div style={{ position: 'relative' }} ref={menuRef}>
            <button className="pill" onClick={() => setMenu((m) => !m)} aria-haspopup="menu" aria-expanded={menu}>
              {modelLabel} <span style={{ opacity: 0.6 }}>· {EFFORT_LABEL[effort] ?? effort}</span> <Icon name="down" size={14} />
            </button>
            {menu && (
              <div className="menu picker-menu">
                <div className="label" style={{ padding: '6px 10px 2px' }}>Model</div>
                {config.models.map((m) => (
                  <button key={m.id} className={m.id === model ? 'sel' : ''} onClick={() => onModel(m.id)}>
                    <span>
                      {m.label}
                      {m.description && <span className="item-desc">{m.description}</span>}
                    </span>
                    {m.id === model && <Icon name="check" size={16} className="check" />}
                  </button>
                ))}
                <hr />
                <div className="label" style={{ padding: '4px 10px 2px' }}>Effort</div>
                {['', ...config.efforts].map((e) => (
                  <button key={e || 'auto'} className={e === effort ? 'sel' : ''} onClick={() => onEffort(e)}>
                    <span>
                      {EFFORT_LABEL[e] ?? e}
                      <span className="item-desc">{EFFORT_DESC[e] ?? ''}</span>
                    </span>
                    {e === effort && <Icon name="check" size={16} className="check" />}
                  </button>
                ))}
              </div>
            )}
          </div>
          {streaming ? (
            <button className="send-btn" onClick={onStop} title="Stop response" aria-label="Stop response">
              <Icon name="stop" size={16} />
            </button>
          ) : (
            <button className="send-btn" disabled={!canSend} onClick={() => void submit()} title="Send message (Enter)" aria-label="Send message">
              <Icon name="send" size={18} />
            </button>
          )}
        </div>
      </div>
      {!centered && <div className="composer-note">Claude can make mistakes. Please double-check responses.</div>}
    </div>
  );
}

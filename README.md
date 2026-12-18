# Claude Chat

A self-hosted, multi-user clone of the Claude chat experience. The React front end talks to a Node.js
backend that answers every message by running the **Claude Code CLI** (`claude`) on the server.

- **Chat** with streaming answers, markdown + code blocks, model picker, effort picker, stop / edit / regenerate
- **Files**: upload documents, images, anything (drag-drop, paste, picker); files Claude creates (DOCX, XLSX, PDF, charts, code…) are delivered as downloads
- **Web search** and page fetching for up-to-date answers
- **Admin** (one account created at install) can: create users (username + password), disable / delete / reset passwords, read every chat (including ones users deleted), see usage and estimated cost, set the global system prompt and model list, and **sign the server into Claude from the dashboard**
- **Users** can only chat: create, rename, delete chats and upload files. They have no access to the machine or each other's data
- Dark / light theme, mobile friendly

## Install (Ubuntu 22.04 / 24.04, one script)

Requirements: a fresh VM with root access, ports 80 and 443 open, and a domain whose **A record already points at the VM**.

```bash
git clone <this repo> claude-chat && cd claude-chat
sudo ./setup.sh
```

The script asks for your **domain**, an optional Let's Encrypt email, and the **admin username / password**,
then installs and configures everything:

| Step | What it does |
| --- | --- |
| Packages | nginx, certbot, bubblewrap + socat (sandbox), Python 3, pandoc, poppler, build tools |
| Node.js | Node 22 (NodeSource) if not already ≥ 20 |
| Claude CLI | `npm i -g @anthropic-ai/claude-code` |
| App | builds into `/opt/claudechat` (root-owned, read-only for the service) |
| Python venv | `/opt/claudechat-venv` with python-docx, openpyxl, python-pptx, reportlab, pypdf, pandas, matplotlib, pillow… |
| Service | unprivileged `claudechat` user, hardened systemd unit `claudechat.service` |
| nginx + SSL | reverse proxy tuned for streaming + large uploads, free Let's Encrypt certificate, HTTP→HTTPS redirect, auto-renewal |
| Sandbox check | verifies bubblewrap works for the service user (fixes the Ubuntu 24.04 AppArmor restriction if needed) |

When it finishes:

1. Open `https://your-domain`, sign in as the admin.
2. Go to **Admin → Claude connection** → **Sign in with Claude subscription**. Open the link, approve, paste the code back. (Or save an Anthropic API key instead.)
3. Go to **Admin → Users** → **Create user**, and hand out the credentials.

Re-running `sudo ./setup.sh` (e.g. after `git pull`) upgrades the app in place and keeps all data.
Non-interactive use: `DOMAIN=chat.example.com LE_EMAIL=me@example.com ADMIN_USER=admin ADMIN_PASSWORD=… ASSUME_YES=1 sudo -E ./setup.sh`
(`SKIP_SSL=1` for plain HTTP, `INSTALL_LIBREOFFICE=1` to add LibreOffice for document conversion).

## How it works

```
Browser ──HTTPS──> nginx ──> Node/Express (127.0.0.1:3001) ──spawn──> claude -p --output-format stream-json
   React UI (SSE for live tokens)        SQLite (users, chats, messages)      cwd = /var/lib/claudechat/data/workspaces/<chat>/
```

- Each chat has its own **workspace folder** (`uploads/` for what the user attached, `outputs/` for what Claude creates). The CLI is started inside it. New or changed files in `outputs/` are attached to the reply automatically.
- Follow-up messages `--resume` the same CLI session. Editing a message or regenerating rewinds history, so a fresh session is seeded from the stored transcript.
- Answers run server-side: closing the tab does not cancel them, and reloading re-attaches to the live stream. The **Stop** button kills the CLI process.
- Model → `--model`, effort → `--effort` (`low`, `medium`, `high`, `xhigh`, `max`). The model list is editable in **Admin → Settings**.

## Security model

Users can make Claude run code and browse the web, so isolation matters. Defence in depth:

1. **Restricted CLI**: runs with `--restricted`, only the tools `Read, Write, Edit, Glob, Grep, Bash, WebSearch, WebFetch`, no MCP servers, no skills, prompts auto-denied (`--permission-mode dontAsk`). File tools are confined to the chat's folder.
2. **Sandboxed shell**: `Bash` runs inside the CLI's bubblewrap sandbox. It can read/write only the chat folder. The app, database, Claude credentials, other chats and home directories are masked. Network is limited to a short allow-list (PyPI, npm, GitHub). Unsandboxed fallback is disabled: if the sandbox can't start, code execution fails closed.
3. **Credentials stay out of reach**: the Claude login lives in `/var/lib/claudechat/claude`; an API key (if used) is read by the CLI through `apiKeyHelper` from a file the sandbox cannot see; the CLI gets a scrubbed environment.
4. **Least privilege**: unprivileged service user, `NoNewPrivileges`, `ProtectSystem`, `ProtectHome`, private `/tmp`, private file permissions (umask 077); app code is root-owned.
5. **Web app**: bcrypt passwords, httpOnly + SameSite + Secure session cookies, login throttling, Origin checks, strict CSP, per-file ownership checks, downloads served as attachments (images inline only), symlink/hardlink-safe file serving, upload size/count limits, per-user and global concurrency limits.

Things to be aware of:

- **Terms of use / limits**: every user shares one Claude login. Sharing a personal Claude subscription between people may not be permitted by Anthropic's terms and will consume that plan's usage limits quickly; for teams or public use prefer an **API key** (Admin → Claude connection). You are responsible for compliance.
- **Privacy**: admins can read all chats, and a chat a user "deletes" is hidden from them but kept for admins. Tell your users.
- **Disk**: there are no per-user storage quotas; monitor `/var/lib/claudechat`.
- Costs shown in the dashboard are estimates at API list prices as reported by the CLI.

## Configuration

`/etc/claudechat/claudechat.env` (restart with `sudo systemctl restart claudechat`; `setup.sh` rewrites it):

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` / `HOST` | `3001` / `127.0.0.1` | Where Node listens (nginx proxies to it) |
| `DATA_DIR` | `/var/lib/claudechat/data` | Database, workspaces, secrets |
| `CLAUDE_CONFIG_DIR` | `/var/lib/claudechat/claude` | Claude CLI login and transcripts |
| `MAX_UPLOAD_MB` | `50` | Per-file upload limit (nginx allows 120 MB bodies) |
| `MAX_CONCURRENT_RUNS` | `4` | Answers generated at the same time (extra requests queue) |
| `MAX_RUNS_PER_USER` | `2` | Answers one user may have running at once |
| `RUN_TIMEOUT_MIN` | `20` | Hard limit for one answer |
| `SANDBOX_ALLOWED_DOMAINS` | PyPI, npm, GitHub | Domains reachable from code Claude runs |
| `COOKIE_SECURE` | `1` after SSL | Set automatically |

## Operations

```bash
journalctl -u claudechat -f                      # logs
sudo systemctl restart claudechat                # restart
git pull && sudo ./setup.sh                      # upgrade
sudo tar czf backup.tgz /var/lib/claudechat      # backup (database, files, Claude login)

# forgot the admin password:
sudo -u claudechat env $(grep -v '^#' /etc/claudechat/claudechat.env | xargs) \
  node /opt/claudechat/server/dist/cli.js reset-password admin 'NewPassw0rd!'
```

**Admin → Claude connection → Server checks** shows whether the CLI, sandbox, and document libraries are healthy.

### Troubleshooting

- *Certificate step failed*: the domain must resolve to this server and ports 80/443 must be reachable. Fix, then re-run `./setup.sh`; the site works over HTTP meanwhile.
- *"Sandbox (bubblewrap) works" is red*: some VPS/container types block user namespaces. Claude still chats but cannot run code (fails closed). On Ubuntu 24.04 `setup.sh` already sets `kernel.apparmor_restrict_unprivileged_userns=0`; LXC/OpenVZ guests may need nesting enabled by the host.
- *Users see "Claude is not connected"*: sign in under Admin → Claude connection.
- *"hit your limit"*: the connected account's plan limits were reached; wait for reset or switch to an API key.

## Development

```bash
npm install
npm run dev        # API on :3001 (tsx watch) + Vite on :5173 with /api proxy
npm run typecheck
npm run build      # web/dist + server/dist
node server/dist/cli.js create-admin admin 'Passw0rd!'   # needs DATA_DIR (defaults to ./data)
```

For local development the CLI uses whatever login your own user has (`CLAUDE_CONFIG_DIR` defaults to `~/.claude`);
set `CLAUDE_INHERIT_ENV=1` to pass your full shell environment to the CLI.

```
server/src   Express API, SQLite, CLI runner (runner.ts), Claude login manager (claudeAuth.ts)
web/src      React app: chat (ChatPage, Composer, Messages), admin/ pages
setup.sh     one-shot Ubuntu installer
```

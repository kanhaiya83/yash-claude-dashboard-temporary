#!/usr/bin/env bash
# =============================================================================
#  Claude Chat — one-shot installer for Ubuntu 22.04 / 24.04
#
#  Usage (from the repository root, as root):
#      sudo ./setup.sh
#
#  It asks for your domain, then installs and configures everything:
#  Node.js, the Claude CLI, a sandbox (bubblewrap), Python document libraries,
#  the app (systemd service), nginx, and a free Let's Encrypt SSL certificate.
#  Re-running it later upgrades the app in place and keeps all data.
#
#  Optional non-interactive environment variables:
#    DOMAIN, LE_EMAIL, ADMIN_USER, ADMIN_PASSWORD, SKIP_SSL=1,
#    INSTALL_LIBREOFFICE=1, PORT (default 3001), ASSUME_YES=1, SKIP_CLAUDE_INSTALL=1
# =============================================================================
set -Eeuo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR=/opt/claudechat
VENV_DIR=/opt/claudechat-venv
STATE_DIR=/var/lib/claudechat
DATA_DIR="$STATE_DIR/data"
CLAUDE_CFG_DIR="$STATE_DIR/claude"
SERVICE_USER=claudechat
CONF_DIR=/etc/claudechat
ENV_FILE="$CONF_DIR/claudechat.env"
INSTALL_CONF="$CONF_DIR/install.conf"
SERVICE_NAME=claudechat
APP_PORT="${PORT:-3001}"

# ---------- pretty output ----------------------------------------------------
if [ -t 1 ]; then B=$'\033[1m'; G=$'\033[32m'; Y=$'\033[33m'; R=$'\033[31m'; C=$'\033[36m'; N=$'\033[0m'; else B=; G=; Y=; R=; C=; N=; fi
step() { echo; echo "${B}${C}==>${N} ${B}$*${N}"; }
ok()   { echo "  ${G}✓${N} $*"; }
warn() { echo "  ${Y}!${N} $*" >&2; }
die()  { echo "${R}✗ $*${N}" >&2; exit 1; }
trap 'die "Setup failed on line $LINENO. Fix the problem above and re-run ./setup.sh (it is safe to re-run)."' ERR

TTY=/dev/tty
[ -r "$TTY" ] && [ -w "$TTY" ] || TTY=/dev/stdin

ask() { # ask "Prompt" "default" -> echo answer
  local prompt="$1" def="${2:-}" ans
  if [ -n "$def" ]; then printf '%s [%s]: ' "$prompt" "$def" >"$TTY"; else printf '%s: ' "$prompt" >"$TTY"; fi
  IFS= read -r ans <"$TTY" || ans=""
  echo "${ans:-$def}"
}
ask_secret() {
  local ans; printf '%s: ' "$1" >"$TTY"; IFS= read -rs ans <"$TTY" || ans=""; echo >"$TTY"; echo "$ans"
}
confirm() { # confirm "Question" default(y/n)
  [ "${ASSUME_YES:-}" = "1" ] && return 0
  local a; a="$(ask "$1 (y/n)" "$2")"; [[ "$a" =~ ^[Yy] ]]
}
rand() { head -c 64 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c "${1:-16}"; }
have_systemd() { [ -d /run/systemd/system ]; }

# ---------- preflight --------------------------------------------------------
[ "$(id -u)" -eq 0 ] || die "Please run as root:  sudo ./setup.sh"
command -v apt-get >/dev/null || die "This installer supports Ubuntu/Debian (apt) only."
[ -f "$SRC_DIR/package.json" ] && [ -d "$SRC_DIR/server" ] && [ -d "$SRC_DIR/web" ] || die "Run setup.sh from inside the cloned repository."
. /etc/os-release 2>/dev/null || true
case "${ID:-}" in ubuntu|debian) ;; *) warn "Untested distribution '${ID:-unknown}'. Continuing anyway." ;; esac
if have_systemd; then :; else warn "systemd is not running here — the service will be installed but not started."; fi

echo "${B}"
echo "  ┌──────────────────────────────────────────┐"
echo "  │        Claude Chat — server installer     │"
echo "  └──────────────────────────────────────────┘${N}"

# ---------- configuration ----------------------------------------------------
UPGRADE=0
if [ -f "$INSTALL_CONF" ]; then
  # shellcheck disable=SC1090
  . "$INSTALL_CONF"
  UPGRADE=1
  echo
  echo "Existing installation found (domain: ${B}${DOMAIN:-?}${N}). Upgrading in place; your data is kept."
  echo "To change the domain, edit $INSTALL_CONF or remove it and re-run."
fi

DOMAIN_RE='^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'
if [ -z "${DOMAIN:-}" ]; then
  while true; do
    DOMAIN="$(ask "Domain name for this server (e.g. chat.example.com)" "")"
    DOMAIN="${DOMAIN#http://}"; DOMAIN="${DOMAIN#https://}"; DOMAIN="${DOMAIN%%/*}"; DOMAIN="$(echo "$DOMAIN" | tr '[:upper:]' '[:lower:]')"
    [[ "$DOMAIN" =~ $DOMAIN_RE ]] && break
    warn "That doesn't look like a valid domain name. Try again."
  done
fi
DOMAIN="$(echo "$DOMAIN" | tr '[:upper:]' '[:lower:]')"
[[ "$DOMAIN" =~ $DOMAIN_RE ]] || die "Invalid domain name: $DOMAIN"

SKIP_SSL="${SKIP_SSL:-0}"
if [ "$SKIP_SSL" != "1" ] && [ -z "${LE_EMAIL+x}" ]; then
  LE_EMAIL="$(ask "Email for Let's Encrypt expiry notices (optional, Enter to skip)" "")"
fi
LE_EMAIL="${LE_EMAIL:-}"

NEED_ADMIN=0
if [ "$UPGRADE" = "0" ] || [ -n "${ADMIN_USER:-}" ]; then NEED_ADMIN=1; fi
GENERATED_PW=0
if [ "$NEED_ADMIN" = "1" ]; then
  ADMIN_USER="${ADMIN_USER:-$(ask "Admin username" "admin")}"
  if [ -z "${ADMIN_PASSWORD:-}" ]; then
    ADMIN_PASSWORD="$(ask_secret "Admin password (min 8 chars, Enter to generate one)")"
    if [ -z "$ADMIN_PASSWORD" ]; then ADMIN_PASSWORD="$(rand 16)"; GENERATED_PW=1; fi
  fi
  [ "${#ADMIN_PASSWORD}" -ge 8 ] || die "Admin password must be at least 8 characters."
  [[ "$ADMIN_USER" =~ ^[A-Za-z0-9_.-]{3,32}$ ]] || die "Admin username must be 3-32 characters: letters, numbers, dot, dash, underscore."
fi

INSTALL_LIBREOFFICE="${INSTALL_LIBREOFFICE:-}"
if [ -z "$INSTALL_LIBREOFFICE" ]; then
  if [ "$UPGRADE" = "0" ] && confirm "Also install LibreOffice (~500 MB) so Claude can convert documents, e.g. DOCX to PDF?" "n"; then INSTALL_LIBREOFFICE=1; else INSTALL_LIBREOFFICE=0; fi
fi

# DNS sanity check: Let's Encrypt needs the domain to point at this server.
if [ "$SKIP_SSL" != "1" ]; then
  step "Checking DNS for $DOMAIN"
  PUBLIC_IP="$(curl -4fsS --max-time 8 https://api.ipify.org 2>/dev/null || curl -4fsS --max-time 8 https://ifconfig.me 2>/dev/null || true)"
  DNS_IP="$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk '{print $1; exit}' || true)"
  if [ -z "$DNS_IP" ]; then
    warn "$DOMAIN does not resolve yet. Create an A record pointing to ${PUBLIC_IP:-the IP of this server}."
    confirm "Continue anyway? (the SSL certificate step will likely fail)" "n" || die "Aborted. Point the domain at this server, then re-run."
  elif [ -n "$PUBLIC_IP" ] && [ "$DNS_IP" != "$PUBLIC_IP" ]; then
    warn "$DOMAIN resolves to $DNS_IP but this server's public IP looks like $PUBLIC_IP."
    confirm "Continue anyway?" "n" || die "Aborted. Fix the DNS record, then re-run."
  else
    ok "$DOMAIN → $DNS_IP"
  fi
fi

# ---------- system packages --------------------------------------------------
step "Installing system packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y -qq
PKGS=(ca-certificates curl gnupg git rsync build-essential python3 python3-venv python3-pip
      nginx certbot python3-certbot-nginx bubblewrap socat ripgrep pandoc poppler-utils
      fonts-dejavu-core unzip zip openssl)
[ "$INSTALL_LIBREOFFICE" = "1" ] && PKGS+=(libreoffice-writer libreoffice-calc libreoffice-impress)
apt-get install -y -qq "${PKGS[@]}" >/dev/null
ok "packages installed"

step "Installing Node.js"
NODE_MAJOR=0
command -v node >/dev/null && NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
ok "node $(node -v), npm $(npm -v)"

step "Installing the Claude CLI"
if [ "${SKIP_CLAUDE_INSTALL:-0}" != "1" ]; then
  npm install -g @anthropic-ai/claude-code@latest >/dev/null 2>&1 || npm install -g @anthropic-ai/claude-code@latest
fi
command -v claude >/dev/null || die "Claude CLI installation failed."
ok "$(claude --version 2>/dev/null | head -1)"

# ---------- service user & folders ------------------------------------------
step "Creating service user and folders"
if ! id "$SERVICE_USER" >/dev/null 2>&1; then
  useradd --system --home-dir "$STATE_DIR" --create-home --shell /usr/sbin/nologin "$SERVICE_USER"
fi
install -d -m 750 -o "$SERVICE_USER" -g "$SERVICE_USER" "$STATE_DIR" "$DATA_DIR"
install -d -m 700 -o "$SERVICE_USER" -g "$SERVICE_USER" "$CLAUDE_CFG_DIR"
install -d -m 755 "$CONF_DIR"
ok "user '$SERVICE_USER', data in $STATE_DIR"

# ---------- application ------------------------------------------------------
step "Installing the application"
mkdir -p "$APP_DIR"
if [ "$(realpath "$SRC_DIR")" != "$(realpath "$APP_DIR")" ]; then
  rsync -a --delete --exclude '.git' --exclude 'node_modules' --exclude 'dist' --exclude 'data' --exclude '.env' "$SRC_DIR"/ "$APP_DIR"/
fi
cd "$APP_DIR"
if [ -f package-lock.json ]; then npm ci --no-audit --no-fund >/dev/null; else npm install --no-audit --no-fund >/dev/null; fi
npm run build >/dev/null
npm prune --omit=dev --no-audit --no-fund >/dev/null 2>&1 || true
# Code is owned by root and read-only for the service account (and for anything Claude runs).
chown -R root:root "$APP_DIR"
chmod -R go-w "$APP_DIR"
ok "built into $APP_DIR"

step "Installing Python document libraries (for Claude's sandboxed code)"
[ -x "$VENV_DIR/bin/python" ] || python3 -m venv "$VENV_DIR"
"$VENV_DIR/bin/pip" install --quiet --upgrade pip
"$VENV_DIR/bin/pip" install --quiet --no-cache-dir python-docx openpyxl XlsxWriter python-pptx reportlab pypdf \
  pandas numpy matplotlib pillow requests beautifulsoup4 lxml markdown
chmod -R go+rX "$VENV_DIR"
ok "venv at $VENV_DIR"

# ---------- configuration file ----------------------------------------------
step "Writing configuration"
cat >"$INSTALL_CONF" <<CONF
DOMAIN="$DOMAIN"
LE_EMAIL="$LE_EMAIL"
SKIP_SSL="$SKIP_SSL"
CONF
chmod 644 "$INSTALL_CONF"

COOKIE_SECURE=0
[ -f "$ENV_FILE" ] && grep -q '^COOKIE_SECURE=1' "$ENV_FILE" && COOKIE_SECURE=1
write_env() {
  cat >"$ENV_FILE" <<ENVF
# Managed by setup.sh — re-running setup.sh rewrites this file.
NODE_ENV=production
HOST=127.0.0.1
PORT=$APP_PORT
DATA_DIR=$DATA_DIR
CLAUDE_CONFIG_DIR=$CLAUDE_CFG_DIR
COOKIE_SECURE=$COOKIE_SECURE
TRUST_PROXY=loopback
MAX_UPLOAD_MB=50
MAX_CONCURRENT_RUNS=4
MAX_RUNS_PER_USER=2
RUN_TIMEOUT_MIN=20
ENVF
  chmod 644 "$ENV_FILE"
}
write_env
ok "$ENV_FILE"

run_as_service() { # run_as_service cmd args...  (with the service environment)
  runuser -u "$SERVICE_USER" -- env -i PATH="$VENV_DIR/bin:/usr/local/bin:/usr/bin:/bin" HOME="$STATE_DIR" \
    $(grep -v '^#' "$ENV_FILE" | xargs) "$@"
}

# ---------- admin account ----------------------------------------------------
if [ "$NEED_ADMIN" = "1" ]; then
  step "Creating the admin account"
  run_as_service node "$APP_DIR/server/dist/cli.js" create-admin "$ADMIN_USER" "$ADMIN_PASSWORD"
elif ! run_as_service node "$APP_DIR/server/dist/cli.js" has-admin; then
  warn "No admin account exists. Create one with:"
  warn "  sudo -u $SERVICE_USER env \$(grep -v '^#' $ENV_FILE | xargs) node $APP_DIR/server/dist/cli.js create-admin <user> <password>"
fi

# ---------- sandbox check ----------------------------------------------------
step "Checking the code-execution sandbox"
sandbox_ok() { runuser -u "$SERVICE_USER" -- bwrap --ro-bind / / --dev /dev --proc /proc --unshare-user --unshare-pid -- true >/dev/null 2>&1; }
if ! sandbox_ok; then
  if [ -e /proc/sys/kernel/apparmor_restrict_unprivileged_userns ]; then
    warn "Unprivileged user namespaces are restricted (Ubuntu AppArmor). Allowing them for the sandbox."
    echo 'kernel.apparmor_restrict_unprivileged_userns = 0' >/etc/sysctl.d/60-claudechat-userns.conf
    sysctl -q -w kernel.apparmor_restrict_unprivileged_userns=0 || true
  fi
  if [ -e /proc/sys/kernel/unprivileged_userns_clone ]; then sysctl -q -w kernel.unprivileged_userns_clone=1 || true; fi
fi
if sandbox_ok; then ok "bubblewrap sandbox works"; else
  warn "The sandbox could not start on this machine (some VPS/container types block it)."
  warn "Claude will still chat, but running code is DISABLED until this is fixed (it fails closed, never unsandboxed)."
fi

# ---------- systemd ----------------------------------------------------------
step "Installing the service"
cat >/etc/systemd/system/$SERVICE_NAME.service <<UNIT
[Unit]
Description=Claude Chat server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$SERVICE_USER
Group=$SERVICE_USER
WorkingDirectory=$APP_DIR/server
EnvironmentFile=$ENV_FILE
Environment=PATH=$VENV_DIR/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=$(command -v node) $APP_DIR/server/dist/index.js
Restart=always
RestartSec=3
TimeoutStopSec=20
KillMode=control-group
LimitNOFILE=65536
TasksMax=4096
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=true
ReadWritePaths=$STATE_DIR
ProtectKernelModules=true
ProtectControlGroups=true
ProtectClock=true
LockPersonality=true

[Install]
WantedBy=multi-user.target
UNIT
if have_systemd; then
  systemctl daemon-reload
  systemctl enable "$SERVICE_NAME" >/dev/null 2>&1
  systemctl restart "$SERVICE_NAME"
  for _ in $(seq 1 40); do
    curl -fsS "http://127.0.0.1:$APP_PORT/api/health" >/dev/null 2>&1 && break
    sleep 0.5
  done
  curl -fsS "http://127.0.0.1:$APP_PORT/api/health" >/dev/null 2>&1 || { journalctl -u "$SERVICE_NAME" -n 30 --no-pager || true; die "The service did not start. See the log above."; }
  ok "service running"
else
  warn "Not started (no systemd). Start manually: sudo -u $SERVICE_USER env \$(grep -v '^#' $ENV_FILE | xargs) node $APP_DIR/server/dist/index.js"
fi

# ---------- nginx ------------------------------------------------------------
step "Configuring nginx for $DOMAIN"
LISTEN6="listen [::]:80;"
if [ ! -e /proc/net/if_inet6 ] || [ "$(cat /proc/sys/net/ipv6/conf/all/disable_ipv6 2>/dev/null || echo 0)" = "1" ] || ! ip -6 addr show 2>/dev/null | grep -q inet6; then
  LISTEN6="# (IPv6 not available on this machine)"
fi
cat >/etc/nginx/sites-available/$SERVICE_NAME <<NGINX
server {
    listen 80;
    $LISTEN6
    server_name $DOMAIN;

    client_max_body_size 120m;

    location / {
        proxy_pass http://127.0.0.1:$APP_PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        # Live streaming of answers (Server-Sent Events) and big uploads
        proxy_buffering off;
        proxy_request_buffering off;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
NGINX
ln -sf /etc/nginx/sites-available/$SERVICE_NAME /etc/nginx/sites-enabled/$SERVICE_NAME
rm -f /etc/nginx/sites-enabled/default
nginx -t >/dev/null 2>&1 || { nginx -t; die "nginx configuration test failed."; }
if have_systemd; then systemctl enable nginx >/dev/null 2>&1; systemctl reload nginx 2>/dev/null || systemctl restart nginx; fi
ok "nginx proxying $DOMAIN → 127.0.0.1:$APP_PORT"

# ---------- firewall ---------------------------------------------------------
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then
  ufw allow 'Nginx Full' >/dev/null 2>&1 || { ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; }
  ok "firewall: HTTP/HTTPS allowed"
fi

# ---------- SSL --------------------------------------------------------------
SSL_OK=0
if [ "$SKIP_SSL" = "1" ]; then
  warn "SKIP_SSL=1 — serving over plain HTTP. Do NOT use this on the internet."
else
  step "Getting an SSL certificate for $DOMAIN"
  CB_ARGS=(--nginx -d "$DOMAIN" --non-interactive --agree-tos --redirect)
  if [ -n "$LE_EMAIL" ]; then CB_ARGS+=(-m "$LE_EMAIL"); else CB_ARGS+=(--register-unsafely-without-email); fi
  if certbot "${CB_ARGS[@]}"; then
    SSL_OK=1
    ok "certificate installed; HTTP now redirects to HTTPS"
    have_systemd && systemctl enable --now certbot.timer >/dev/null 2>&1 || true
  else
    warn "Certificate request failed (is $DOMAIN pointing at this server, and are ports 80/443 open?)."
    warn "The site is reachable over HTTP meanwhile. Fix the cause, then re-run ./setup.sh to retry."
  fi
fi
if [ "$SSL_OK" = "1" ]; then
  COOKIE_SECURE=1; write_env
  have_systemd && systemctl restart "$SERVICE_NAME"
fi

# ---------- done -------------------------------------------------------------
SCHEME=http; [ "$SSL_OK" = "1" ] && SCHEME=https
echo
echo "${B}${G}Done!${N}  Claude Chat is installed."
echo
echo "  ${B}URL:${N}       $SCHEME://$DOMAIN"
if [ "$NEED_ADMIN" = "1" ]; then
  echo "  ${B}Admin:${N}     $ADMIN_USER"
  if [ "$GENERATED_PW" = "1" ]; then echo "  ${B}Password:${N}  $ADMIN_PASSWORD   ${Y}(generated — save it now, it is not stored)${N}"; fi
fi
echo
echo "  ${B}Next step:${N} sign in, open ${B}Admin → Claude connection${N}, and click"
echo "             \"Sign in with Claude subscription\" to connect the Claude CLI."
echo "             Then create users under ${B}Admin → Users${N}."
echo
echo "  Logs:      journalctl -u $SERVICE_NAME -f"
echo "  Restart:   systemctl restart $SERVICE_NAME"
echo "  Update:    git pull && sudo ./setup.sh"
echo "  Data:      $STATE_DIR (back this folder up)"

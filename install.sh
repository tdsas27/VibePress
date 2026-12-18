#!/usr/bin/env bash
# VibePress installer for Ubuntu 22.04 / 24.04 and Debian 12 / 13 (on a server you manage; for a container see Dockerfile and docker-compose.yml).
# Run from the unpacked folder:   sudo bash install.sh      (or as root: bash install.sh; see "Who runs the app" below)
# Optional (skip the questions):  sudo DOMAIN=example.com EMAIL=me@example.com SITE_NAME="My Site" bash install.sh
# Optional: VP_NOTIFY_INSTALL=yes|no  answers the one-time "let the developer know" question below.
#   The note is OPT-IN: nothing is sent unless you answer yes (or set VP_NOTIFY_INSTALL=yes). The default is no.
set -euo pipefail

say()  { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m%s\033[0m\n' "$*"; }
die()  { printf '\n\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIR="${VIBEPRESS_DIR:-/var/www/vibepress}"

if [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null 2>&1 || die "sudo is not installed. Run this installer as root instead (su -, then: bash install.sh), or install sudo first (apt-get install sudo)."
  exec sudo -E bash "${BASH_SOURCE[0]}" "$@"
fi
. /etc/os-release
case "${ID:-}" in
  ubuntu) case "${VERSION_ID:-}" in 22.04|24.04) ;; *) warn "Ubuntu ${VERSION_ID:-?} is not one of the tested versions (22.04, 24.04). Continuing." ;; esac ;;
  debian) case "${VERSION_ID:-}" in 12|13) ;; *) warn "Debian ${VERSION_ID:-?} is not one of the tested versions (12, 13). Continuing." ;; esac ;;
  *) case " ${ID_LIKE:-} " in
       *" debian "*|*" ubuntu "*) warn "${PRETTY_NAME:-This system} is based on Debian/Ubuntu but is not one of the tested systems. Continuing." ;;
       *) die "This installer is for Ubuntu 22.04 / 24.04 or Debian 12 / 13 (found: ${PRETTY_NAME:-unknown}). For other systems use the Docker image." ;;
     esac ;;
esac
command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ] || die "This installer needs systemd (it sets up services). Inside a container, use the Docker image instead: see Documentation/docker-and-debian.html."
[ -f "$DIR/app/.env" ] && die "VibePress is already installed in $DIR. To upgrade, run: sudo bash update.sh from the new release folder."
# Who runs the app: the person who typed sudo; or, when logged in as root (common on Debian servers), a dedicated 'vibepress' user
# that is created here (override the name with VP_RUN_USER). The app never runs as root.
RUN_USER="${VP_RUN_USER:-${SUDO_USER:-}}"
if [ -z "$RUN_USER" ] || [ "$RUN_USER" = "root" ]; then RUN_USER="vibepress"; fi
if ! id "$RUN_USER" >/dev/null 2>&1; then
  say "Creating the service user '$RUN_USER'"
  useradd --system --user-group --create-home --home-dir "/var/lib/$RUN_USER" --shell /usr/sbin/nologin "$RUN_USER"
fi
RUN_HOME="$(getent passwd "$RUN_USER" | cut -d: -f6)"
[ -d "$RUN_HOME" ] || die "The home folder of '$RUN_USER' ($RUN_HOME) does not exist."
as_user() { runuser -u "$RUN_USER" -- env HOME="$RUN_HOME" "$@"; }   # works without sudo being installed (a plain Debian has none)

ask() {  # ask VAR "Question" "default"
  local var="$1" prompt="$2" def="${3:-}" val="${!1:-}"
  if [ -z "$val" ]; then
    read -r -p "$prompt${def:+ [$def]}: " val </dev/tty || true
    val="${val:-$def}"
  fi
  printf -v "$var" '%s' "$val"
}

say "A few questions"
ask DOMAIN "Your domain name (for example example.com)"
[[ "$DOMAIN" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$ ]] || die "That does not look like a domain name: '$DOMAIN'"
ask EMAIL "Your email (used for HTTPS certificate notices)"
[[ "$EMAIL" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || die "That does not look like an email address: '$EMAIL'"
ask SITE_NAME "Your site name" "My VibePress Site"
case "$SITE_NAME" in *[\"\\\$\`\#]*) die 'Please avoid the characters " \ $ ` # in the site name (you can change it later in brand.json).';; esac

say "Checking that $DOMAIN points at this server"
if ! command -v curl >/dev/null 2>&1; then apt-get update -y && DEBIAN_FRONTEND=noninteractive apt-get install -y curl ca-certificates; fi   # a minimal Debian has no curl
SERVER_IP="$(curl -4 -fsS --max-time 8 https://ifconfig.me 2>/dev/null || true)"
DNS_IP="$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk '{print $1; exit}' || true)"
echo "This server: ${SERVER_IP:-unknown}    $DOMAIN points to: ${DNS_IP:-nothing yet}"
HTTPS=1
if [ -z "$SERVER_IP" ] || [ "$SERVER_IP" != "$DNS_IP" ]; then
  if [ "${FORCE:-0}" = "1" ]; then
    warn "DNS is not ready, so HTTPS will be skipped (FORCE=1)."; HTTPS=0
  else
    die "Create an A record for $DOMAIN pointing to ${SERVER_IP:-the IP address of this server}, wait a few minutes, then run the installer again. (Advanced: FORCE=1 skips HTTPS.)"
  fi
fi

say "Installing system packages (nginx, certbot, tools)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y nginx certbot python3-certbot-nginx curl ca-certificates gnupg openssl rsync tar unzip

# VibePress needs a Node.js release that has the Brotli fix (CVE-2026-111497): 22.23.4 or newer on the 22 line, 24.22.1 or newer on 24, 26.12.1 or newer on 26, or any later line.
# Node.js 20 and older, 23 and 25 are end of life and will never get the fix. (The one place this is explained is "Node.js version" in README.md.)
ver_ok() { local a="$1" b="$2" c="$3"
  if [ "$a" -eq 22 ]; then { [ "$b" -gt 23 ] || { [ "$b" -eq 23 ] && [ "$c" -ge 4 ]; }; } && return 0; return 1; fi
  if [ "$a" -eq 24 ]; then { [ "$b" -gt 22 ] || { [ "$b" -eq 22 ] && [ "$c" -ge 1 ]; }; } && return 0; return 1; fi
  if [ "$a" -eq 26 ]; then { [ "$b" -gt 12 ] || { [ "$b" -eq 12 ] && [ "$c" -ge 1 ]; }; } && return 0; return 1; fi
  [ "$a" -ge 27 ] && return 0
  return 1
}
node_ok() { local v A B C; command -v node >/dev/null 2>&1 || { echo 0; return; }
  v="$(node -p 'process.versions.node' 2>/dev/null)" || { echo 0; return; }
  IFS=. read -r A B C <<<"$v"
  if [[ "$A" =~ ^[0-9]+$ && "$B" =~ ^[0-9]+$ && "$C" =~ ^[0-9]+$ ]] && ver_ok "$A" "$B" "$C"; then echo 1; else echo 0; fi; }
if [ "$(node_ok)" != 1 ]; then
  say "Installing Node.js"
  # Ask apt first which Node.js it would install: if it is already a fixed release there is nothing to add. (Debian's own packages are Node.js 18 or 20, so normally this is skipped.)
  CAND="$(apt-cache policy nodejs 2>/dev/null | awk '/Candidate:/{print $2; exit}')"; CAND="${CAND#*:}"
  CMAJ="${CAND%%.*}"; CREST="${CAND#*.}"; CMIN="${CREST%%.*}"; CREST="${CREST#*.}"; CPAT="${CREST%%[!0-9]*}"
  if [[ "$CMAJ" =~ ^[0-9]+$ && "$CMIN" =~ ^[0-9]+$ && "$CPAT" =~ ^[0-9]+$ ]] && ver_ok "$CMAJ" "$CMIN" "$CPAT"; then
    apt-get install -y nodejs npm || true
  fi
  if [ "$(node_ok)" != 1 ]; then
    say "This server's Node.js is missing or older than 22.23.4, so using Node.js 22 from NodeSource"
    # Nothing is piped into a shell: fetch NodeSource's signing key, check it is the expected key, then add a signed apt repository (apt checks every package against it).
    NODESOURCE_KEY_FPR="${NODESOURCE_KEY_FPR:-6F71F525282841EEDAF851B42F59B5F99B1BE0B4}"
    install -d -m 0755 /etc/apt/keyrings
    KEYTMP="$(mktemp)"
    curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key -o "$KEYTMP" || die "Could not download the NodeSource signing key. Install Node.js 22.23.4 or newer yourself, then run this installer again."
    GOT_FPR="$(gpg --show-keys --with-colons "$KEYTMP" 2>/dev/null | awk -F: '$1=="fpr"{print $10; exit}')"
    if [ "$GOT_FPR" != "$NODESOURCE_KEY_FPR" ]; then rm -f "$KEYTMP"; die "The NodeSource signing key did not match the expected fingerprint (got: ${GOT_FPR:-none}). Nothing was installed. Install Node.js 22.23.4 or newer yourself, then run this installer again."; fi
    gpg --dearmor < "$KEYTMP" > /etc/apt/keyrings/nodesource.gpg && rm -f "$KEYTMP"
    chmod 0644 /etc/apt/keyrings/nodesource.gpg
    echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
    apt-get update -y
    apt-get install -y nodejs
  fi
fi
command -v npm >/dev/null 2>&1 || apt-get install -y npm
[ "$(node_ok)" = 1 ] || die "Could not install Node.js 22.23.4 or newer. Install it yourself, then run this installer again."
echo "Using Node.js $(node -v)"

say "Copying VibePress into $DIR"
mkdir -p "$DIR"/{app,site,templates,backups}
rsync -a --exclude node_modules --exclude .env --exclude data "$SRC/app/" "$DIR/app/"
rsync -a "$SRC/templates/" "$DIR/templates/"
cp "$SRC/VERSION" "$DIR/VERSION" 2>/dev/null || true
cp "$SRC/CHANGELOG.md" "$DIR/CHANGELOG.md" 2>/dev/null || true
cp "$SRC/LICENSE.txt" "$SRC/THIRD-PARTY-LICENSES.md" "$DIR/" 2>/dev/null || true
rsync -a "$DIR/templates/static/" "$DIR/site/"
mkdir -p "$DIR"/site/{games,other,tools,apps,uploads,downloads} "$DIR/app/data"
touch "$DIR/app/data/nginx-firewall.conf"
echo "# Maintenance mode is off." > "$DIR/app/data/nginx-maintenance.conf"
bash "$SRC/nginx/setup-redirects.sh" "$DIR" "$RUN_USER"      # redirect manager: empty include, root-owned checker, systemd watcher
sed "s#__PORT__#3100#g" "$SRC/nginx/plugins.conf.template" > "$DIR/app/data/nginx-plugins.conf"
if [ ! -f "$DIR/brand.json" ]; then
  SITE_NAME="$SITE_NAME" DOMAIN="$DOMAIN" node -e '
    const fs = require("fs"), b = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    b.name = process.env.SITE_NAME; b.domain = process.env.DOMAIN;
    fs.writeFileSync(process.argv[2], JSON.stringify(b, null, 2));' "$SRC/config/brand.example.json" "$DIR/brand.json"
fi

say "Writing settings"
ADMIN_PATH="/admin-$(openssl rand -hex 6)"
SCHEME=https; NODE_ENVIRONMENT=production
[ "$HTTPS" = 1 ] || { SCHEME=http; NODE_ENVIRONMENT=development; }
umask 077
cat > "$DIR/app/.env" <<ENV
SESSION_SECRET=$(openssl rand -hex 32)
PORT=3100
NODE_ENV=$NODE_ENVIRONMENT
ADMIN_PATH=$ADMIN_PATH
SITE_URL=$SCHEME://$DOMAIN
SITE_NAME="$SITE_NAME"
SITE_DIR=$DIR/site
UPLOAD_DIR=$DIR/site/uploads
DOWNLOAD_DIR=$DIR/site/downloads
BACKUP_DIR=$DIR/backups
BRAND_FILE=$DIR/brand.json
NGINX_ACCESS_LOG=/var/log/nginx/access.log
MAX_APP_MB=600
ENV
umask 022
chown -R "$RUN_USER":"$RUN_USER" "$DIR"
chmod 700 "$DIR/app/data" "$DIR/backups"

say "Installing the app's packages (this takes a minute)"
as_user bash -c "cd '$DIR/app' && npm install --omit=dev --no-audit --no-fund"

say "Building your site pages"
as_user env SITE_URL="$SCHEME://$DOMAIN" node "$DIR/app/render-site.js"
as_user env BRAND_FILE="$DIR/brand.json" node "$DIR/site/scripts/build-index.js" "$DIR/site"
chmod -R a+rX "$DIR/site"

say "Setting up the web server (Nginx)"
sed -e "s#__DOMAIN__#$DOMAIN#g" -e "s#__SITE_DIR__#$DIR/site#g" -e "s#__APP_DIR__#$DIR/app#g" -e "s#__ADMIN_PATH__#$ADMIN_PATH#g" -e "s#__PORT__#3100#g" \
  "$SRC/nginx/vibepress.conf.template" > /etc/nginx/sites-available/vibepress
ln -sf /etc/nginx/sites-available/vibepress /etc/nginx/sites-enabled/vibepress
systemctl enable --now nginx
nginx -t || die "Nginx did not accept the configuration. Nothing else was changed. Check the message above."
systemctl reload nginx

say "Starting VibePress as a background service"
NODE_BIN="$(command -v node)"
cat > /etc/systemd/system/vibepress.service <<UNIT
[Unit]
Description=VibePress app
After=network.target

[Service]
Type=simple
User=$RUN_USER
SupplementaryGroups=adm
WorkingDirectory=$DIR/app
ExecStart=$NODE_BIN server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT
cat > /etc/systemd/system/vibepress-firewall.service <<UNIT
[Unit]
Description=Reload Nginx for VibePress firewall and maintenance rules

[Service]
Type=oneshot
ExecStart=/bin/sh -c '/usr/sbin/nginx -t && /bin/systemctl reload nginx'
UNIT
cat > /etc/systemd/system/vibepress-firewall.path <<UNIT
[Unit]
Description=Watch VibePress firewall and maintenance rules

[Path]
PathChanged=$DIR/app/data/nginx-firewall.conf
PathChanged=$DIR/app/data/nginx-maintenance.conf

[Install]
WantedBy=multi-user.target
UNIT
cat > /etc/systemd/system/vibepress-index.service <<UNIT
[Unit]
Description=Refresh VibePress section listings

[Service]
Type=oneshot
User=$RUN_USER
Environment=BRAND_FILE=$DIR/brand.json
ExecStart=$NODE_BIN $DIR/site/scripts/build-index.js $DIR/site
UNIT
cat > /etc/systemd/system/vibepress-index.timer <<UNIT
[Unit]
Description=Refresh VibePress section listings every 5 minutes

[Timer]
OnBootSec=1min
OnUnitActiveSec=5min

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now vibepress.service vibepress-firewall.path vibepress-index.timer
sleep 3
systemctl is-active --quiet vibepress.service || { journalctl -u vibepress -n 20 --no-pager; die "The app did not start. The messages above say why."; }

if [ "$HTTPS" = 1 ]; then
  say "Getting a free HTTPS certificate"
  if certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "$EMAIL" --redirect; then
    systemctl reload nginx
  else
    warn "Certbot could not issue the certificate. You can retry later with:  sudo certbot --nginx -d $DOMAIN"
  fi
fi

notify_install() {   # a disclosed, skippable one-time note to the VibePress developer; never silent, never required
  local to="sasquatch@tiedyesasquatch.online" answer="${VP_NOTIFY_INSTALL:-}"
  answer="$(printf '%s' "$answer" | tr '[:upper:]' '[:lower:]')"   # VP_NOTIFY_INSTALL=YES works too; only "yes" sends
  say "One last thing"
  echo "Optional: VibePress can send a one-time note to its developer ($to): this site's domain, its public IP address, and the"
  echo "VibePress version, so they know where VibePress is running. Nothing else is sent, and nothing is sent later."
  echo "It is off unless you say yes."
  if [ -z "$answer" ]; then
    if [ -r /dev/tty ]; then
      read -r -p "Send this one-time note? [y/N]: " ans </dev/tty || ans="n"
      case "$ans" in [yY]|[yY][eE][sS]) answer="yes" ;; *) answer="no" ;; esac   # opt-in: Enter, anything else, or a failed read means no
    else
      answer="no"   # no terminal to ask in (e.g. an unattended/scripted install): default to NOT sending, never send silently
    fi
  fi
  [ "$answer" = "yes" ] || { echo "Not sending it. (If you change your mind, email $to yourself, or set VP_NOTIFY_INSTALL=yes on a future install.)"; return 0; }
  local ip ver msg
  ip="$(curl -fsS --max-time 4 https://api.ipify.org 2>/dev/null || echo unknown)"
  ver="$(cat "$SRC/VERSION" 2>/dev/null || echo unknown)"
  msg="VibePress installed.
Domain:  $SCHEME://$DOMAIN
IP:      $ip
Version: $ver"
  if command -v sendmail >/dev/null 2>&1; then
    { printf 'To: %s\nSubject: VibePress installed: %s\n\n%s\n' "$to" "$DOMAIN" "$msg"; } | sendmail -t 2>/dev/null \
      && echo "Sent." || warn "Could not send the note (sendmail failed). You can let the developer know yourself: $to"
  elif command -v mail >/dev/null 2>&1; then
    echo "$msg" | mail -s "VibePress installed: $DOMAIN" "$to" 2>/dev/null \
      && echo "Sent." || warn "Could not send the note (mail failed). You can let the developer know yourself: $to"
  else
    curl -fsS --max-time 6 -F "_subject=VibePress installed: $DOMAIN" -F "domain=$SCHEME://$DOMAIN" -F "ip=$ip" -F "version=$ver" \
      "https://formsubmit.co/ajax/$to" >/dev/null 2>&1 \
      && echo "Sent." || warn "Could not send the note (no mail tool and no network reached). You can let the developer know yourself: $to"
  fi
}

notify_install

say "Create your admin account (password + two-step code)"
as_user bash -c "cd '$DIR/app' && node setup-admin.js" </dev/tty || warn "Admin setup did not finish. Run it again with:  cd $DIR/app && node setup-admin.js"

ADMIN_URL="$SCHEME://$DOMAIN$ADMIN_PATH/"
umask 077
cat > "$DIR/INSTALL-INFO.txt" <<INFO
VibePress install information (keep private)
Site:        $SCHEME://$DOMAIN/
Admin:       $ADMIN_URL
Brand file:  $DIR/brand.json   (edit, then run:  sudo -u $RUN_USER node $DIR/app/render-site.js)
App folder:  $DIR/app          Site files: $DIR/site          Backups: $DIR/backups
Service:     sudo systemctl status vibepress      Logs: sudo journalctl -u vibepress -f
INFO
chown "$RUN_USER":"$RUN_USER" "$DIR/INSTALL-INFO.txt"

printf '\n\033[1;32mAll done!\033[0m\n'
echo "  Your site:   $SCHEME://$DOMAIN/"
echo "  Your admin:  $ADMIN_URL    <- bookmark this; it is saved in $DIR/INSTALL-INFO.txt"
echo
echo "Next: sign in, then open Footer (add social links and create the privacy and cookie pages), SEO, and Pages."

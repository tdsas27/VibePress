#!/usr/bin/env bash
# Convert an existing TieDyeSasquatch "yeti-app" install into a normal VibePress install (TieDyeSasquatch edition),
# so the site is interchangeable with any VibePress and installs the same updates (update.sh, Admin > Updates).
# Run from the unpacked release folder:   sudo bash editions/tiedyesasquatch/migrate-from-yeti.sh
# Keeps: admin login + two-step code, blog, links, feedback, apps, uploads, downloads, footer, SEO, firewall rules, pages.
# It backs everything up first, and the old install is left in place (stopped), so you can roll back.
# Overrides (only if auto-detect is wrong):  OLD_SERVICE=yeti-app OLD_APP=/path/to/yeti-app OLD_SITE=/var/www/yeti VIBEPRESS_DIR=/var/www/vibepress YES=1
set -euo pipefail
say()  { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m%s\033[0m\n' "$*"; }
die()  { printf '\n\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; SRC="$(cd "$HERE/../.." && pwd)"
DIR="${VIBEPRESS_DIR:-/var/www/vibepress}"
NGX_DIR="${NGINX_DIR:-/etc/nginx}"; UNIT_DIR="${SYSTEMD_DIR:-/etc/systemd/system}"; BK_DIR="${BACKUP_ROOT:-/var/backups}"   # the three can be redirected (the tests do)
[ "$(id -u)" -eq 0 ] || exec sudo -E bash "${BASH_SOURCE[0]}" "$@"
[ -f "$SRC/update.sh" ] && [ -d "$SRC/app" ] || die "Run this from inside the unpacked VibePress release (it needs update.sh and app/ next to editions/)."
[ -f "$DIR/app/.env" ] && die "$DIR already has a VibePress install. To apply the edition to it, run: sudo bash editions/tiedyesasquatch/apply-edition.sh"

envget() { [ -f "$1" ] && grep -E "^$2=" "$1" | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'\$//" || true; }

say "Finding the old yeti-app install"
OLD_SERVICE="${OLD_SERVICE:-yeti-app}"
OLD_APP="${OLD_APP:-$(systemctl show -p WorkingDirectory --value "$OLD_SERVICE" 2>/dev/null || true)}"
if [ -z "$OLD_APP" ] || [ ! -f "$OLD_APP/server.js" ]; then
  for c in /var/www/yeti-app /opt/yeti-app /srv/yeti-app "${SUDO_USER:+/home/$SUDO_USER/yeti-app}"; do [ -n "$c" ] && [ -f "$c/server.js" ] && { OLD_APP="$c"; break; }; done
fi
[ -n "$OLD_APP" ] && [ -f "$OLD_APP/server.js" ] && [ -f "$OLD_APP/.env" ] || die "Could not find the old app folder (the one with server.js and .env). Re-run with OLD_APP=/path/to/it (and OLD_SERVICE=name if the service is not called yeti-app)."
OLD_SITE="${OLD_SITE:-$(envget "$OLD_APP/.env" SITE_DIR)}"; OLD_SITE="${OLD_SITE:-/var/www/yeti}"
[ -d "$OLD_SITE" ] || die "The old site folder $OLD_SITE does not exist. Re-run with OLD_SITE=/path/to/it."
RUN_USER="$(stat -c %U "$OLD_APP")"
SITE_URL_OLD="$(envget "$OLD_APP/.env" SITE_URL)"; SITE_URL_OLD="${SITE_URL_OLD:-https://yeti.tiedyesasquatch.online}"
DOMAIN="$(echo "$SITE_URL_OLD" | sed -E 's#^https?://##; s#/.*##')"
PORT_OLD="$(envget "$OLD_APP/.env" PORT)"; PORT_OLD="${PORT_OLD:-3100}"
ADMIN_PATH="$(envget "$OLD_APP/.env" ADMIN_PATH)"; ADMIN_PATH="${ADMIN_PATH:-/admin}"
OLD_FW="$(envget "$OLD_APP/.env" FIREWALL_NGINX_FILE)"
OLD_NGX=""; for f in "$NGX_DIR"/sites-available/*; do [ -f "$f" ] && grep -qE "server_name[^;]*\b${DOMAIN//./\\.}\b" "$f" 2>/dev/null && { OLD_NGX="$f"; break; }; done
echo "Old app:      $OLD_APP   (service: $OLD_SERVICE, runs as $RUN_USER)"
echo "Old site:     $OLD_SITE"
echo "Domain:       $DOMAIN    Admin path: $ADMIN_PATH    Port: $PORT_OLD"
echo "Old Nginx:    ${OLD_NGX:-not found (a new site file will be written)}"
echo "New location: $DIR   (service: vibepress)"
if [ "${YES:-0}" != 1 ]; then read -r -p "Convert now? Everything is backed up first. [y/N]: " a </dev/tty || a=n; case "$a" in [yY]*) ;; *) echo "Nothing changed."; exit 0;; esac; fi

say "Backing up"
BK="$BK_DIR/yeti-before-vibepress-$(date +%Y%m%d-%H%M).tar.gz"; mkdir -p "$BK_DIR"
tar czf "$BK" --exclude=node_modules "$OLD_APP" "$OLD_SITE" ${OLD_NGX:+"$OLD_NGX"} ${OLD_FW:+"$OLD_FW"} 2>/dev/null || true
chmod 600 "$BK"; echo "Saved $BK   (restore with: sudo tar xzf $BK -C /)"

say "Stopping the old app"
systemctl stop "$OLD_SERVICE" 2>/dev/null || warn "(could not stop $OLD_SERVICE; continuing)"

say "Copying everything into $DIR"
mkdir -p "$DIR"/{app,site,templates,backups}
rsync -a "$OLD_SITE/" "$DIR/site/"                                           # pages, uploads, downloads, blog output: all kept
rsync -a --exclude node_modules --exclude .env --exclude data "$SRC/app/" "$DIR/app/"
rsync -a "$SRC/templates/" "$DIR/templates/"
cp "$SRC/VERSION" "$DIR/VERSION" 2>/dev/null || true
rsync -a --exclude 'shared/img' "$DIR/templates/static/" "$DIR/site/"       # new shared scripts, like update.sh does
mkdir -p "$DIR/app/data" "$DIR"/site/{games,other,tools,apps,uploads,downloads}
[ -d "$OLD_APP/data" ] && rsync -a "$OLD_APP/data/" "$DIR/app/data/"        # login, blog, links, feedback, apps, footer, SEO ...
if [ -n "$OLD_FW" ] && [ -f "$OLD_FW" ]; then cp "$OLD_FW" "$DIR/app/data/nginx-firewall.conf"; fi
[ -f "$DIR/app/data/nginx-firewall.conf" ] || touch "$DIR/app/data/nginx-firewall.conf"
echo "# Maintenance mode is off." > "$DIR/app/data/nginx-maintenance.conf"
bash "$SRC/nginx/setup-redirects.sh" "$DIR" "$RUN_USER"      # redirect manager: empty include, root-owned checker, systemd watcher
sed "s#__PORT__#$PORT_OLD#g" "$SRC/nginx/plugins.conf.template" > "$DIR/app/data/nginx-plugins.conf"

say "Writing settings (.env) - your secrets and admin address are kept"
cp "$OLD_APP/.env" "$DIR/app/.env"
setkv() { if grep -q "^$1=" "$DIR/app/.env"; then sed -i "s#^$1=.*#$1=$2#" "$DIR/app/.env"; else echo "$1=$2" >> "$DIR/app/.env"; fi; }
setkv SITE_DIR "$DIR/site"; setkv UPLOAD_DIR "$DIR/site/uploads"; setkv DOWNLOAD_DIR "$DIR/site/downloads"; setkv BACKUP_DIR "$DIR/backups"
setkv BRAND_FILE "$DIR/brand.json"; setkv SITE_URL "$SITE_URL_OLD"; setkv PORT "$PORT_OLD"; setkv ADMIN_PATH "$ADMIN_PATH"
grep -q '^NGINX_ACCESS_LOG=' "$DIR/app/.env" || echo "NGINX_ACCESS_LOG=/var/log/nginx/access.log" >> "$DIR/app/.env"
grep -q '^MAX_APP_MB=' "$DIR/app/.env" || echo "MAX_APP_MB=600" >> "$DIR/app/.env"
sed -i '/^FIREWALL_NGINX_FILE=/d' "$DIR/app/.env"                             # VibePress keeps this inside its own data folder
chmod 600 "$DIR/app/.env"
chown -R "$RUN_USER":"$RUN_USER" "$DIR"; chmod 700 "$DIR/app/data" "$DIR/backups"

say "Applying the TieDyeSasquatch edition (brand.json, pictures, signpost)"
# no render yet if packages are not installed: render-site.js needs none, so this is safe
VIBEPRESS_DIR="$DIR" EDITION_NO_RESTART=1 bash "$HERE/apply-edition.sh"

say "Background service"
NODE_BIN="$(command -v node)"
cat > "$UNIT_DIR/vibepress.service" <<UNIT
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
cat > "$UNIT_DIR/vibepress-firewall.service" <<UNIT
[Unit]
Description=Reload Nginx for VibePress firewall and maintenance rules

[Service]
Type=oneshot
ExecStart=/bin/sh -c '/usr/sbin/nginx -t && /bin/systemctl reload nginx'
UNIT
cat > "$UNIT_DIR/vibepress-firewall.path" <<UNIT
[Unit]
Description=Watch VibePress firewall and maintenance rules

[Path]
PathChanged=$DIR/app/data/nginx-firewall.conf
PathChanged=$DIR/app/data/nginx-maintenance.conf

[Install]
WantedBy=multi-user.target
UNIT
cat > "$UNIT_DIR/vibepress-index.service" <<UNIT
[Unit]
Description=Refresh VibePress section listings

[Service]
Type=oneshot
User=$RUN_USER
Environment=BRAND_FILE=$DIR/brand.json
ExecStart=$NODE_BIN $DIR/site/scripts/build-index.js $DIR/site
UNIT
cat > "$UNIT_DIR/vibepress-index.timer" <<UNIT
[Unit]
Description=Refresh VibePress section listings every 5 minutes

[Timer]
OnBootSec=1min
OnUnitActiveSec=5min

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload

say "Web server (Nginx)"
mkdir -p "$NGX_DIR/sites-available" "$NGX_DIR/sites-enabled"
NEW_NGX="$NGX_DIR/sites-available/vibepress"
sed -e "s#__DOMAIN__#$DOMAIN#g" -e "s#__SITE_DIR__#$DIR/site#g" -e "s#__APP_DIR__#$DIR/app#g" -e "s#__ADMIN_PATH__#$ADMIN_PATH#g" -e "s#__PORT__#$PORT_OLD#g" \
  "$SRC/nginx/vibepress.conf.template" > "$NEW_NGX"
OLD_LINKS=""
for l in "$NGX_DIR"/sites-enabled/*; do
  [ -e "$l" ] || continue; [ "$(basename "$l")" = vibepress ] && continue
  if [ "$(readlink -f "$l")" = "$(readlink -f "${OLD_NGX:-/nonexistent}")" ]; then OLD_LINKS="$OLD_LINKS $l"; fi
done
for l in $OLD_LINKS; do rm -f "$l"; done
ln -sf "$NEW_NGX" "$NGX_DIR/sites-enabled/vibepress"
if ! nginx -t >/dev/null 2>&1; then
  rm -f "$NGX_DIR/sites-enabled/vibepress"; for l in $OLD_LINKS; do ln -sf "$OLD_NGX" "$l"; done
  nginx -t >/dev/null 2>&1 && systemctl reload nginx || true; systemctl start "$OLD_SERVICE" 2>/dev/null || true
  die "Nginx did not accept the new site file, so the OLD setup was put back and restarted. Nothing is lost; backup: $BK"
fi
systemctl reload nginx

say "Installing packages, rebuilding pages and starting VibePress (update.sh)"
VIBEPRESS_DIR="$DIR" bash "$SRC/update.sh" || { warn "update.sh reported a problem (see above). Old install is untouched at $OLD_APP; backup: $BK"; exit 1; }
systemctl enable --now vibepress.service vibepress-firewall.path vibepress-index.timer 2>/dev/null || true

say "HTTPS"
if [ -n "$OLD_NGX" ] && grep -q "ssl_certificate" "$OLD_NGX" 2>/dev/null && [ -d "${LE_DIR:-/etc/letsencrypt}/live/$DOMAIN" ]; then
  certbot --nginx -d "$DOMAIN" --non-interactive --reinstall --redirect --keep-until-expiring ${CERTBOT_EMAIL:+-m "$CERTBOT_EMAIL" --agree-tos} 2>&1 | tail -3 \
    && systemctl reload nginx || warn "Could not re-attach the HTTPS certificate. Run:  sudo certbot --nginx -d $DOMAIN --reinstall"
else
  warn "No existing certificate found for $DOMAIN; if you want HTTPS run:  sudo certbot --nginx -d $DOMAIN"
fi
systemctl disable "$OLD_SERVICE" 2>/dev/null || true

printf '\n\033[1;32mDone. This site is now a VibePress (TieDyeSasquatch edition).\033[0m\n'
echo "  Site:    https://$DOMAIN/        Admin: https://$DOMAIN$ADMIN_PATH/   (same login and two-step code as before)"
echo "  Program: $DIR/app   Brand: $DIR/brand.json   Service: sudo systemctl status vibepress"
echo "  Future updates: unpack any VibePress release and run  sudo bash update.sh  (or use Admin > Updates)."
echo "  Rollback: sudo systemctl stop vibepress; restore $BK with  sudo tar xzf $BK -C /  then start $OLD_SERVICE and re-enable the old Nginx site."

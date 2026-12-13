#!/usr/bin/env bash
# VibePress updater. Run from the folder of the NEW release:   sudo bash update.sh
# Keeps your settings (.env), data, brand.json, uploads, downloads and custom images.
# Options (all optional):
#   --rollback-on-failure   after the restart, check the site; if the check fails, put the pre-update backup back.
#                           (Admin > Updates, by button or automatically, always does this.)
#   --rollback [file]       put a before-update backup back (default: the newest) without updating anything.
#   --foreground            do not hand the update to systemd-run when started from inside the app.
set -euo pipefail
say() { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }
warn() { printf '\n\033[1;33mWarning:\033[0m %s\n' "$*"; }
STOP_MSG=""
die() { printf '\n\033[1;31mError:\033[0m %s\n' "$*" >&2; STOP_MSG="$*"; exit 1; }
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SELF="$SRC/$(basename "${BASH_SOURCE[0]}")"
DIR="${VIBEPRESS_DIR:-/var/www/vibepress}"
ROLLBACK="${VP_ROLLBACK_ON_FAILURE:-}"; MODE=update; FOREGROUND=""; RB_FILE=""
for a in "$@"; do case "$a" in
  --rollback-on-failure) ROLLBACK=1 ;;
  --rollback) MODE=rollback ;;
  --foreground) FOREGROUND=1 ;;
  --*) die "Unknown option $a" ;;
  *) RB_FILE="$a" ;;
esac; done
# Admin > Updates puts these marker files next to this script when it applies an update.
AUTOMATIC=""; if [ -f "$SRC/ROLLBACK_ON_FAILURE" ]; then ROLLBACK=1; fi; if [ -f "$SRC/AUTOMATIC" ]; then AUTOMATIC=1; fi
if [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null 2>&1 || die "sudo is not installed. Run this updater as root instead (su -, then: bash $SELF), or install sudo (apt-get install sudo)."
  exec sudo -E bash "${BASH_SOURCE[0]}" "$@"
fi
[ -f "$DIR/app/.env" ] || die "VibePress is not installed in $DIR. Run: sudo bash install.sh instead."
RUN_USER="$(stat -c %U "$DIR/app")"
RUN_HOME="$(getent passwd "$RUN_USER" | cut -d: -f6)"
as_user() { runuser -u "$RUN_USER" -- env HOME="${RUN_HOME:-/tmp}" "$@"; }   # works without sudo being installed (Debian)

# Started by the app itself (Admin > Updates)? Restarting the app below would kill this script too (it is in the app's service),
# before it could check the result. So hand the whole update to a separate systemd unit and return at once.
if [ -z "${VP_UPDATE_DETACHED:-}" ] && [ -z "$FOREGROUND" ] && grep -q 'vibepress\.service' "${VP_CGROUP_FILE:-/proc/self/cgroup}" 2>/dev/null; then
  command -v systemd-run >/dev/null 2>&1 || die "This update was started from inside the app and needs systemd-run to continue on its own, but it is not installed. Run it over SSH instead: sudo bash $SELF"
  UNIT="vibepress-update-$(date +%s)"
  ENVS=(--setenv=VP_UPDATE_DETACHED=1 --setenv=VIBEPRESS_DIR="$DIR" --setenv=PATH="$PATH")
  [ -n "$ROLLBACK" ] && ENVS+=(--setenv=VP_ROLLBACK_ON_FAILURE=1)
  for v in VP_HEALTH_APP VP_HEALTH_WAIT VP_HEALTH_STEP VP_MAINT_PROBE; do [ -n "${!v:-}" ] && ENVS+=(--setenv="$v=${!v}"); done
  systemd-run --quiet --collect --unit="$UNIT" --description="VibePress update" "${ENVS[@]}" bash "$SELF" "$@"
  echo "The update was started in the background as $UNIT. The app restarts during it; the result appears in Admin > Updates (log: journalctl -u $UNIT)."
  exit 0
fi

BDIR="$DIR/backups"; mkdir -p "$BDIR"
STATUS="$BDIR/last-update.json"; LOG="$BDIR/last-update.log"; NOTE="$BDIR/last-update-note.txt"
: > "$LOG"; chown "$RUN_USER":"$RUN_USER" "$LOG"; chmod 600 "$LOG"
exec > >(tee -a "$LOG") 2>&1
FROM_VER="$(cat "$DIR/VERSION" 2>/dev/null || echo "?")"; TO_VER="$(cat "$SRC/VERSION" 2>/dev/null || echo "?")"
STARTED="$(date -u +%Y-%m-%dT%H:%M:%SZ)"; PHASE=before; FINISHED=""; NOTEKIND=""; BK=""; SAFE=""
clean() { printf '%s' "$1" | tr -d '"\\\n\r' | tr -c '[:print:]' ' ' | cut -c1-500; }
write_status() {   # state message   (the app shows this on Admin > Updates; it lives outside app/data and site so a rollback cannot erase it)
  local fin="" auto=false; [ "$1" = running ] || fin="$(date -u +%Y-%m-%dT%H:%M:%SZ)"; [ -n "$AUTOMATIC" ] && auto=true
  printf '{"state":"%s","from":"%s","to":"%s","started":"%s","finished":"%s","auto":%s,"backup":"%s","noteKind":"%s","message":"%s"}\n' \
    "$1" "$(clean "$FROM_VER")" "$(clean "$TO_VER")" "$STARTED" "$fin" "$auto" "$(clean "$BK")" "$NOTEKIND" "$(clean "$2")" > "$STATUS.tmp"
  chown "$RUN_USER":"$RUN_USER" "$STATUS.tmp"; chmod 600 "$STATUS.tmp"; mv "$STATUS.tmp" "$STATUS"
}
on_exit() {
  local rc=$?
  if [ -z "$FINISHED" ] && [ "$rc" -ne 0 ]; then
    if [ "$PHASE" = before ]; then write_status refused "${STOP_MSG:-The update stopped before anything was changed (exit code $rc).}"
    else write_status failed "${STOP_MSG:-The update stopped part-way (exit code $rc). Read the log; the backup is $BK.}"; fi
  fi
}
trap on_exit EXIT

ITEMS=(); for p in site app templates VERSION CHANGELOG.md LICENSE.txt THIRD-PARTY-LICENSES.md brand.json; do [ -e "$DIR/$p" ] && ITEMS+=("$p"); done
prune() { { ls -1t "$BDIR"/before-update-*.tar.gz 2>/dev/null | tail -n +6 | xargs -r rm -f; ls -1t "$BDIR"/failed-update-*.tar.gz 2>/dev/null | tail -n +4 | xargs -r rm -f; } || true; }   # keep the newest 5 / 3
PORT_NOW="$(grep -E '^PORT=' "$DIR/app/.env" | head -1 | cut -d= -f2 || true)"; PORT_NOW="${PORT_NOW:-3100}"
run_health() {     # the same visitor check as Admin > Maintenance, plus "is the app itself answering"; from the NEW release's copy (an old release has none)
  if [ -f "$SRC/app/healthcheck.js" ]; then
    as_user env NODE_PATH="$DIR/app/node_modules" VP_HEALTH_APP="${VP_HEALTH_APP:-http://127.0.0.1:$PORT_NOW}" node "$SRC/app/healthcheck.js" --env "$DIR/app/.env"
  else sleep 5; systemctl is-active --quiet vibepress; fi
}

# Puts the files of a before-update backup back (overwrites, never deletes), keeping what is on disk now in a failed-update-* copy first.
rollback_from() {
  local B="$1" LOCK_NOW LOCK_OLD
  SAFE="$BDIR/failed-update-$(date +%Y%m%d-%H%M%S).tar.gz"
  say "Rolling back: putting back $B"
  rc=0; tar czf "$SAFE" -C "$DIR" --exclude=app/node_modules "${ITEMS[@]}" 2>/dev/null || rc=$?
  if [ "$rc" -le 1 ]; then chmod 600 "$SAFE"; chown "$RUN_USER":"$RUN_USER" "$SAFE"; echo "What was on disk during the failed update is kept in $SAFE"; else warn "Could not keep a copy of the failed update's files; continuing with the rollback."; SAFE=""; fi
  LOCK_NOW="$(sha256sum "$DIR/app/package-lock.json" 2>/dev/null | cut -d' ' -f1 || true)"
  systemctl stop vibepress || true
  tar xzf "$B" -C "$DIR" --exclude='app/data/audit.log' --exclude='app/data/audit-*.log' || { warn "The backup could not be unpacked."; return 1; }   # the audit log keeps every entry written since the backup was made
  chown -R "$RUN_USER":"$RUN_USER" "$DIR/app" "$DIR/templates" "$DIR/site" 2>/dev/null || true
  LOCK_OLD="$(sha256sum "$DIR/app/package-lock.json" 2>/dev/null | cut -d' ' -f1 || true)"
  if [ "$LOCK_NOW" != "$LOCK_OLD" ]; then
    as_user bash -c "cd '$DIR/app' && npm install --omit=dev --no-audit --no-fund" || warn "The old packages could not be reinstalled (is the server online?). The old version may still run with the newer ones."
  fi
  as_user node "$DIR/app/render-site.js" || warn "The pages could not be rebuilt from the old templates."
  as_user env BRAND_FILE="$DIR/brand.json" node "$DIR/site/scripts/build-index.js" "$DIR/site" || warn "The site index could not be rebuilt."
  chmod -R a+rX "$DIR/site"
  if [ -f /etc/nginx/sites-available/vibepress ] && ! nginx -t >/dev/null 2>&1; then warn "Nginx does not accept its current settings. The update changed them and they were not undone: see the *.before-* copies next to /etc/nginx/sites-available/vibepress."; fi
  systemctl start vibepress; sleep 3
  systemctl is-active --quiet vibepress && run_health
}

if [ "$MODE" = rollback ]; then
  [ -n "$RB_FILE" ] || RB_FILE="$(ls -1t "$BDIR"/before-update-*.tar.gz 2>/dev/null | head -n 1 || true)"
  [ -f "$RB_FILE" ] || die "No before-update backup found in $BDIR. Name one: sudo bash $SELF --rollback <file>"
  BK="$RB_FILE"; TO_VER="$(tar xzOf "$BK" VERSION 2>/dev/null | head -n 1 || true)"; TO_VER="${TO_VER:-?}"; PHASE=after
  write_status running "Putting back $BK"
  if rollback_from "$BK"; then write_status restored "Put back the files from $BK. Before that, the files on disk were kept in ${SAFE:-(no copy was made)}."; FINISHED=1; printf '\n\033[1;32mRestored version %s.\033[0m\n' "$TO_VER"; exit 0
  else write_status rollback-failed "The restore from $BK did not complete. Read the log."; FINISHED=1; die "The restore did not complete. Your backup is untouched: $BK"; fi
fi

# What changed, in plain words: the release's RELEASE-NOTE.txt, or (if it has none) its CHANGELOG entry, marked as technical.
if [ -s "$SRC/RELEASE-NOTE.txt" ]; then head -c 3000 "$SRC/RELEASE-NOTE.txt" > "$NOTE"; NOTEKIND=plain
else awk -v v="$TO_VER" '$0 == "## " v {p=1; next} /^## /{p=0} p' "$SRC/CHANGELOG.md" 2>/dev/null | head -c 1500 > "$NOTE" || true; NOTEKIND=technical; fi
[ -s "$NOTE" ] || { rm -f "$NOTE"; NOTEKIND=""; }
[ ! -f "$NOTE" ] || chown "$RUN_USER":"$RUN_USER" "$NOTE"
write_status running "Making the safety backup"

say "Backing up first"
BK="$BDIR/before-update-$(date +%Y%m%d-%H%M%S).tar.gz"
NEED_KB="$(cd "$DIR" && du -sk --exclude=node_modules "${ITEMS[@]}" 2>/dev/null | awk '{s+=$1} END{print s+0}')"
FREE_KB="$(df -Pk "$BDIR" | awk 'NR==2{print $4}')"
if [ "${FREE_KB:-0}" -lt $((NEED_KB + 204800)) ]; then die "Not enough free disk space for the safety backup (needs about $((NEED_KB / 1024)) MB plus 200 MB spare). Nothing was changed."; fi
rc=0; tar czf "$BK" -C "$DIR" --exclude=app/node_modules "${ITEMS[@]}" 2>/dev/null || rc=$?
if [ "$rc" -le 1 ] && tar tzf "$BK" app/package.json >/dev/null 2>&1; then
  chmod 600 "$BK"; chown "$RUN_USER":"$RUN_USER" "$BK"; echo "Saved $BK (the program files, templates, site, data, .env and brand.json)"
else
  rm -f "$BK"; BK=""
  [ -z "$ROLLBACK" ] || die "The safety backup could not be made, so there would be nothing to roll back to. Nothing was changed."
  warn "The safety backup could not be made. Continuing, but an undo will not be possible."
fi
PHASE=after
write_status running "Installing version $TO_VER"

say "Copying the new version"
rsync -a --exclude node_modules --exclude .env --exclude data "$SRC/app/" "$DIR/app/"
rsync -a "$SRC/templates/" "$DIR/templates/"
cp "$SRC/VERSION" "$DIR/VERSION" 2>/dev/null || true
cp "$SRC/CHANGELOG.md" "$DIR/CHANGELOG.md" 2>/dev/null || true
cp "$SRC/LICENSE.txt" "$SRC/THIRD-PARTY-LICENSES.md" "$DIR/" 2>/dev/null || true
rsync -a --exclude 'shared/img' "$DIR/templates/static/" "$DIR/site/"
for kv in "BRAND_FILE=$DIR/brand.json" "MAX_APP_MB=600"; do grep -q "^${kv%%=*}=" "$DIR/app/.env" || echo "$kv" >> "$DIR/app/.env"; done
chown -R "$RUN_USER":"$RUN_USER" "$DIR/app" "$DIR/templates" "$DIR/site"

say "Updating packages and rebuilding pages"
as_user bash -c "cd '$DIR/app' && npm install --omit=dev --no-audit --no-fund"
as_user node "$DIR/app/render-site.js"
as_user env BRAND_FILE="$DIR/brand.json" node "$DIR/site/scripts/build-index.js" "$DIR/site"
chmod -R a+rX "$DIR/site"

say "Setting up plugin support"
command -v unzip >/dev/null 2>&1 || apt-get install -y unzip
PORT_NOW="$(grep -E '^PORT=' "$DIR/app/.env" | head -1 | cut -d= -f2 || true)"; PORT_NOW="${PORT_NOW:-3100}"
sed "s#__PORT__#$PORT_NOW#g" "$SRC/nginx/plugins.conf.template" > "$DIR/app/data/nginx-plugins.conf"
chown "$RUN_USER":"$RUN_USER" "$DIR/app/data/nginx-plugins.conf"; chmod 644 "$DIR/app/data/nginx-plugins.conf"
NGX=/etc/nginx/sites-available/vibepress
if [ -f "$NGX" ]; then
  if ! grep -q "nginx-plugins.conf" "$NGX"; then
    cp "$NGX" "$NGX.before-plugins"
    sed -i "0,/location \/downloads\//s##include $DIR/app/data/nginx-plugins.conf;\n    location /downloads/#" "$NGX"
  fi
  if nginx -t >/dev/null 2>&1; then systemctl reload nginx; else
    [ -f "$NGX.before-plugins" ] && cp "$NGX.before-plugins" "$NGX"
    printf '\n\033[1;33mWarning:\033[0m Nginx did not accept the plugin settings, so they were left out. Plugin pages will not work until this is fixed.\n'
  fi
fi

say "Setting up redirects"
bash "$SRC/nginx/setup-redirects.sh" "$DIR" "$RUN_USER"
if [ -f "$NGX" ] && ! grep -q "nginx-redirects.conf" "$NGX"; then
  cp "$NGX" "$NGX.before-redirects"
  sed -i "\#nginx-firewall.conf;#a\\    include $DIR/app/data/nginx-redirects.conf;" "$NGX"
  if grep -q "nginx-redirects.conf" "$NGX" && nginx -t >/dev/null 2>&1; then systemctl reload nginx; else
    cp "$NGX.before-redirects" "$NGX"
    printf '\n\033[1;33mWarning:\033[0m Nginx did not accept the redirect settings, so they were left out. Redirects will not work until this is fixed.\n'
  fi
fi

say "Setting up maintenance mode"
MAINT="$DIR/app/data/nginx-maintenance.conf"
[ -f "$MAINT" ] || echo "# Maintenance mode is off." > "$MAINT"
chown "$RUN_USER":"$RUN_USER" "$MAINT"; chmod 644 "$MAINT"
if [ -f "$NGX" ] && ! grep -q "nginx-maintenance.conf" "$NGX"; then
  cp "$NGX" "$NGX.before-maintenance"
  sed -i "\#nginx-firewall.conf;#a\\    include $DIR/app/data/nginx-maintenance.conf;" "$NGX"
  if grep -q "nginx-maintenance.conf" "$NGX" && nginx -t >/dev/null 2>&1; then systemctl reload nginx; else
    cp "$NGX.before-maintenance" "$NGX"
    printf '\n\033[1;33mWarning:\033[0m Nginx did not accept the maintenance-mode settings, so they were left out. Maintenance mode will only close the app pages (blog, links, forms) until this is fixed.\n'
  fi
fi
WATCH=/etc/systemd/system/vibepress-firewall.path
if [ -f "$WATCH" ] && ! grep -q "nginx-maintenance.conf" "$WATCH"; then
  sed -i "/^PathChanged=/a PathChanged=$MAINT" "$WATCH"
  systemctl daemon-reload; systemctl restart vibepress-firewall.path || true
fi

say "Restarting"
systemctl restart vibepress
sleep 3
WHY=""
if ! systemctl is-active --quiet vibepress; then journalctl -u vibepress -n 20 --no-pager || true; WHY="The app did not start after the update."
else say "Checking the site"; run_health || WHY="The site check failed after the update."; fi
if [ -z "$WHY" ]; then
  prune; write_status ok "Updated from $FROM_VER to $TO_VER. The site check passed."; FINISHED=1
  printf '\n\033[1;32mUpdated to version %s.\033[0m Hard-refresh your browser to see changes.\n' "$(cat "$SRC/VERSION")"
elif [ -n "$ROLLBACK" ] && [ -n "$BK" ]; then
  warn "$WHY Putting the old version back."
  if rollback_from "$BK"; then prune; write_status rolled-back "$WHY Version $FROM_VER was put back from the backup and passed the site check. The failed update's files are kept in ${SAFE:-(no copy was made)}."; FINISHED=1
    printf '\n\033[1;33mThe update to %s was undone; %s is running again.\033[0m\n' "$TO_VER" "$FROM_VER" >&2; exit 1
  else write_status rollback-failed "$WHY The automatic undo did not give a working site either. Your backup is $BK; the failed update's files are in ${SAFE:-(no copy)}. Restore by hand: sudo bash $SELF --rollback $BK"; FINISHED=1
    printf '\n\033[1;31mThe update failed and the automatic undo did not work. Backup: %s\033[0m\n' "$BK" >&2; exit 2; fi
else
  STOP_MSG="$WHY Nothing was undone."; [ -z "$BK" ] || STOP_MSG="$STOP_MSG To go back to $FROM_VER: sudo bash $SELF --rollback $BK"
  die "$STOP_MSG"
fi

#!/bin/bash
# VibePress: connect the redirect manager to this server. Used by install.sh, update.sh and the TieDyeSasquatch migration. Run as root.
#   bash nginx/setup-redirects.sh <install folder> <app user>
# Creates the empty include Nginx reads, installs the root-owned checker (vibepress-apply-redirects) and starts the systemd watcher for it.
# The Nginx include line itself is added by the caller (the vhost template, or update.sh for an existing site).
set -e
DIR="${1:?install folder}"; RUN_USER="${2:?app user}"; SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA="$DIR/app/data"; LIVE="$DATA/nginx-redirects.conf"
SBIN="${VP_SBIN:-/usr/local/sbin}"; UNITS="${VP_SYSTEMD_DIR:-/etc/systemd/system}"      # the two can be pointed elsewhere for tests
mkdir -p "$DATA"
[ -f "$LIVE" ] || echo "# No redirects yet." > "$LIVE"
chmod 644 "$LIVE"
install -m 0755 -o root -g root "$SRC/nginx/apply-redirects.sh" "$SBIN/vibepress-apply-redirects"
cat > "$UNITS/vibepress-redirects.service" <<UNIT
[Unit]
Description=Check and apply VibePress redirect rules
StartLimitIntervalSec=0

[Service]
Type=oneshot
Environment=VP_DATA_DIR=$DATA
ExecStart=$SBIN/vibepress-apply-redirects
UNIT
cat > "$UNITS/vibepress-redirects.path" <<UNIT
[Unit]
Description=Watch VibePress redirect rules

[Path]
PathChanged=$DATA/redirects-pending.conf

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now vibepress-redirects.path

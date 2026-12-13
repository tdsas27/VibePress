#!/bin/bash
# Container stand-in for the systemd .path units of a server install. Runs as root next to Nginx:
#  - firewall / maintenance rule files changed  -> nginx -t, then reload (a refused file leaves Nginx running on the old rules)
#  - redirects-pending.conf changed             -> the same root checker a server install uses (vibepress-apply-redirects)
#  - access.log bigger than VP_LOG_MAX_MB (50)  -> keep one old copy, reopen the log
DATA="${VP_DATA_DIR:-/var/www/vibepress/app/data}"; LOG=/var/log/nginx/access.log
MAXB=$(( ${VP_LOG_MAX_MB:-50} * 1048576 )); last=""; n=0
sig() { cat "$DATA/nginx-firewall.conf" "$DATA/nginx-maintenance.conf" 2>/dev/null | sha256sum | cut -c1-64; }
last="$(sig)"
while sleep 2; do
  cur="$(sig)"
  if [ "$cur" != "$last" ]; then
    last="$cur"
    if /usr/sbin/nginx -t >/dev/null 2>&1; then /usr/sbin/nginx -s reload && echo "vp-watch: Nginx reloaded (firewall/maintenance rules changed)"; else echo "vp-watch: Nginx refused the new rules; left running on the old ones" >&2; fi
  fi
  P="$DATA/redirects-pending.conf"
  if [ -f "$P" ] && [ ! -L "$P" ]; then
    want="$(sha256sum "$P" | cut -d' ' -f1)"; have="$(awk '{print $2; exit}' "$DATA/redirects-status.txt" 2>/dev/null)"
    [ "$want" = "$have" ] || VP_DATA_DIR="$DATA" VP_SYSTEMCTL=/usr/local/bin/vp-systemctl /usr/local/sbin/vibepress-apply-redirects
  fi
  n=$((n+1))
  if [ $((n % 30)) -eq 0 ] && [ -f "$LOG" ] && [ "$(stat -c %s "$LOG")" -gt "$MAXB" ]; then
    mv -f "$LOG" "$LOG.1" && /usr/sbin/nginx -s reopen && echo "vp-watch: access log rotated"
  fi
done

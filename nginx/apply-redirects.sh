#!/bin/sh
# VibePress: check, then apply, the redirect rules that Admin > Redirects writes.
#
# Installed as /usr/local/sbin/vibepress-apply-redirects (owned by root) by install.sh / update.sh and run as root by
# vibepress-redirects.service whenever <data>/redirects-pending.conf changes. The web server only ever reads
# <data>/nginx-redirects.conf, and ONLY this script writes that file:
#   1. every line of the pending file must be a comment, an empty line or exactly one generated rule, so nothing else can reach Nginx;
#   2. the new file is put in place and "nginx -t" is run; if Nginx refuses it, the previous file goes straight back;
#   3. only when Nginx accepts it is Nginx reloaded;
#   4. the result is written to <data>/redirects-status.txt, so the admin page can say what happened:
#        <ok|refused|error> <sha256 of the pending file> <unix time> <message>
# Files are only ever written with mktemp + mv -T (never through a link), and links are refused as input.
# For tests, VP_NGINX and VP_SYSTEMCTL can name stand-in programs.
set -u
umask 022
DATA="${VP_DATA_DIR:-}"
NGINX="${VP_NGINX:-/usr/sbin/nginx}"
SYSTEMCTL="${VP_SYSTEMCTL:-/bin/systemctl}"
[ -n "$DATA" ] && [ -d "$DATA" ] || { echo "vibepress-apply-redirects: VP_DATA_DIR must name the data folder" >&2; exit 2; }
PENDING="$DATA/redirects-pending.conf"; LIVE="$DATA/nginx-redirects.conf"; STATUS="$DATA/redirects-status.txt"
MAXBYTES=8388608
# The one shape a rule line may have (the same pattern is SHAPE_ERE in app/redirectrules.js; a test keeps them equal).
ALLOWED='^(#.*)?$|^location = "[^"\\$;{}]+" \{ return (301|302) "[^"\\$;{}]*(\$is_args\$args)?"; \}$'
ZERO=0000000000000000000000000000000000000000000000000000000000000000
NEW=""; OLD=""
cleanup() { [ -n "$NEW" ] && rm -f "$NEW"; [ -n "$OLD" ] && rm -f "$OLD"; }
trap cleanup EXIT

# note <state> <hash> <message>: writes the status line (one line, plain text, at most 400 bytes of message)
note() {
  msg=$(printf '%s' "$3" | tr '\n\r\t' '   ' | tr -d '\000-\010\013\014\016-\037' | cut -c1-400)
  echo "vibepress-apply-redirects: $1: $msg"
  T=$(mktemp "$DATA/.redirects-status.XXXXXX") || return
  printf '%s %s %s %s\n' "$1" "$2" "$(date +%s)" "$msg" > "$T" && chmod 644 "$T" && mv -fT "$T" "$STATUS" || rm -f "$T"
}

if [ -L "$PENDING" ] || [ ! -f "$PENDING" ]; then note refused "$ZERO" "The pending rules file is missing or is a link, so nothing was changed."; exit 0; fi
HASH=$(sha256sum "$PENDING" | cut -d' ' -f1)
SIZE=$(wc -c < "$PENDING")
if [ "$SIZE" -gt "$MAXBYTES" ]; then note refused "$HASH" "The rules file is larger than 8 MB, so nothing was changed."; exit 0; fi
BAD=$(LC_ALL=C grep -aEvn "$ALLOWED" "$PENDING" | head -n 1)
if [ -n "$BAD" ]; then note refused "$HASH" "A line is not a redirect rule, so nothing was changed. First one: line ${BAD%%:*}."; exit 0; fi

NEW=$(mktemp "$DATA/.redirects-new.XXXXXX") && OLD=$(mktemp "$DATA/.redirects-old.XXXXXX") || { note error "$HASH" "Could not create a temporary file in the data folder."; exit 0; }
cat "$PENDING" > "$NEW" && chmod 644 "$NEW" || { note error "$HASH" "Could not copy the rules."; exit 0; }
if [ -f "$LIVE" ] && [ ! -L "$LIVE" ]; then cat "$LIVE" > "$OLD"; else printf '# No redirects yet.\n' > "$OLD"; fi
chmod 644 "$OLD"

mv -fT "$NEW" "$LIVE" || { note error "$HASH" "Could not put the new rules in place."; exit 0; }
NEW=""
OUT=$("$NGINX" -t 2>&1); RC=$?
if [ "$RC" -ne 0 ]; then
  mv -fT "$OLD" "$LIVE"; OLD=""                      # the previous rules go straight back
  if "$NGINX" -t >/dev/null 2>&1; then
    note refused "$HASH" "Nginx refused these rules, so the previous ones are still in use. Nginx said: $OUT"
  else
    note error "$HASH" "Nginx reports a problem that is not in the redirect rules, so no change could be applied. The previous rules are still in the file. Nginx said: $OUT"
  fi
  exit 0
fi
COUNT=$(LC_ALL=C grep -ac '^location = ' "$PENDING")
if OUT=$("$SYSTEMCTL" reload nginx 2>&1); then
  note ok "$HASH" "Nginx accepted and loaded $COUNT redirect line(s)."
else
  note error "$HASH" "Nginx accepted the rules but reloading it failed, so they are not live yet: $OUT"
fi
exit 0

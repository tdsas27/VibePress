#!/usr/bin/env bash
# Apply the TieDyeSasquatch edition to an installed VibePress:   sudo bash editions/tiedyesasquatch/apply-edition.sh
# An edition is only a brand.json plus a few site files (signpost page, and pictures if it ships any). The VibePress program files are
# untouched, so the site keeps receiving ordinary VibePress updates (update.sh keeps brand.json and shared/img).
# Options:  --reset-brand   put the edition's brand.json back (default: applied once, then your edits are kept)
set -euo pipefail
say() { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIR="${VIBEPRESS_DIR:-/var/www/vibepress}"
NAME="tiedyesasquatch"
RESET=0; [ "${1:-}" = "--reset-brand" ] && RESET=1
[ "$(id -u)" -eq 0 ] || exec sudo -E bash "${BASH_SOURCE[0]}" "$@"
[ -f "$DIR/app/.env" ] || die "VibePress is not installed in $DIR. Install it first (sudo bash install.sh), or migrate an old install (editions/$NAME/migrate-from-yeti.sh)."
RUN_USER="$(stat -c %U "$DIR/app")"
FIRST=1; [ -f "$DIR/EDITION" ] && FIRST=0

say "Brand file"
if [ "$FIRST" = 1 ] || [ "$RESET" = 1 ]; then
  [ -f "$DIR/brand.json" ] && cp "$DIR/brand.json" "$DIR/brand.json.before-edition"
  cp "$HERE/brand.json" "$DIR/brand.json"
  echo "Installed the TieDyeSasquatch brand.json (the old one is saved as brand.json.before-edition)."
else
  echo "Edition already applied; keeping your brand.json. (Use --reset-brand to put the edition's back.)"
fi
DOMAIN="$(node -e 'try{process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).domain||"")}catch(e){}' "$DIR/brand.json")"
BNAME="$(node -e 'try{process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).name||"")}catch(e){}' "$DIR/brand.json")"

say "Site files (signpost page, and pictures if the edition ships any)"
mkdir -p "$DIR/site/shared/img" "$DIR/site/signpost"
# This edition ships no pictures: the site keeps whatever is in site/shared/img (the VibePress placeholders, or your own).
# An edition that does ship pictures puts them in site-overlay/shared/img/; they never overwrite pictures you changed.
if [ -d "$HERE/site-overlay/shared/img" ]; then
  if [ "$FIRST" = 1 ] || [ "$RESET" = 1 ]; then cp -a "$HERE/site-overlay/shared/img/." "$DIR/site/shared/img/"; else
    for f in "$HERE"/site-overlay/shared/img/*; do [ -e "$f" ] || continue; [ -e "$DIR/site/shared/img/$(basename "$f")" ] || cp -a "$f" "$DIR/site/shared/img/"; done
  fi
fi
if [ "$FIRST" = 1 ] || [ "$RESET" = 1 ] || [ ! -f "$DIR/site/signpost/index.html" ]; then
  cp "$HERE/site-overlay/signpost/index.html" "$DIR/site/signpost/index.html"
  [ -n "$DOMAIN" ] && sed -i "s#https://yeti\.tiedyesasquatch\.online/#https://$DOMAIN/#g" "$DIR/site/signpost/index.html"
fi

say "Settings"
setkv() { if grep -q "^$1=" "$DIR/app/.env"; then sed -i "s#^$1=.*#$1=$2#" "$DIR/app/.env"; else echo "$1=$2" >> "$DIR/app/.env"; fi; }
[ -n "$BNAME" ] && setkv SITE_NAME "\"$BNAME\""
grep -q '^SITE_URL=' "$DIR/app/.env" || { [ -z "$DOMAIN" ] || setkv SITE_URL "https://$DOMAIN"; }
chown -R "$RUN_USER":"$RUN_USER" "$DIR/site" "$DIR/brand.json" "$DIR/app/.env"

say "Rebuilding the site pages"
sudo -u "$RUN_USER" env SITE_URL="$(grep -E '^SITE_URL=' "$DIR/app/.env" | head -1 | cut -d= -f2- | tr -d '"')" node "$DIR/app/render-site.js"
sudo -u "$RUN_USER" env BRAND_FILE="$DIR/brand.json" node "$DIR/site/scripts/build-index.js" "$DIR/site"
chmod -R a+rX "$DIR/site"
echo "$NAME $(cat "$DIR/VERSION" 2>/dev/null || echo unknown)" > "$DIR/EDITION"
if [ "${EDITION_NO_RESTART:-0}" != 1 ]; then systemctl restart vibepress 2>/dev/null || true; fi
printf '\n\033[1;32mTieDyeSasquatch edition applied.\033[0m Hard-refresh your browser.\n'

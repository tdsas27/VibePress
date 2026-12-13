#!/usr/bin/env bash
# Put a copy back (a file from docker/backup.sh, or a before-upgrade-*.tar.gz from the backups volume). The site is stopped, then started again.
#   bash docker/restore.sh ./vibepress-backups/vibepress-0.25.0-all-20261210-101500.tar.gz
set -euo pipefail
F="${1:?Usage: bash docker/restore.sh <file.tar.gz>}"; [ -f "$F" ] || { echo "No such file: $F" >&2; exit 1; }
DIR="$(cd "$(dirname "$F")" && pwd)"; BASE="$(basename "$F")"
docker compose stop vibepress
docker compose run --rm --no-deps -v "$DIR:/in:ro" --entrypoint /usr/local/bin/vp vibepress restore "/in/$BASE"
docker compose up -d vibepress

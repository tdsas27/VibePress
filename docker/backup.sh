#!/usr/bin/env bash
# Complete copy of everything of yours (site, data, settings, brand, secret key) into ./vibepress-backups on this computer.
#   bash docker/backup.sh            (run from the folder with docker-compose.yml; the site may keep running)
set -euo pipefail
OUT="${1:-./vibepress-backups}"; mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"
docker compose run --rm --no-deps -v "$OUT:/out" --entrypoint /usr/local/bin/vp vibepress backup /out

# Editions

An **edition** is a ready-made look for VibePress: a `brand.json` plus a few site files (extra pages, and pictures if the edition ships any).
It never changes VibePress's program files, so a site running an edition is still an ordinary VibePress:
the same `update.sh`, the same Admin > Updates, the same plugins.

| Folder | What it holds |
|---|---|
| `editions/<name>/brand.json` | The brand (name, colours, menu, home cards, support page, 404 page ...). |
| `editions/<name>/site-overlay/` | Files copied into the site: extra pages, and pictures in `shared/img/` if the edition ships any (never over pictures you changed). |
| `editions/<name>/apply-edition.sh` | Puts the edition on an installed VibePress. |

## TieDyeSasquatch edition
The site VibePress was made from. Its brand, home page, support page, 404 page ("Lost in the woods") and signpost page. **The package contains no TieDyeSasquatch pictures**: a fresh site shows the plain VibePress placeholder pictures under the same file names (`logo`/`tools`, `games`, `3d`, `apps`, `blog`, `support`, `og.jpg` in `site/shared/img/`) until you copy your own pictures there. A server that already has its pictures (for example one converted with `migrate-from-yeti.sh`) keeps them.

**New site (fresh server):**
```
sudo bash install.sh                                     # normal VibePress install
sudo bash editions/tiedyesasquatch/apply-edition.sh      # make it TieDyeSasquatch
```

**Existing TieDyeSasquatch yeti-app server (convert in place):**
```
sudo bash editions/tiedyesasquatch/migrate-from-yeti.sh
```
It finds the old app, shows what it found, and asks before changing anything. It keeps the admin login and two-step code,
blog, links, feedback, apps, uploads, downloads, footer, SEO, firewall rules and the HTTPS certificate. Everything is backed
up first (`/var/backups/yeti-before-vibepress-*.tar.gz`), the old install is left in place (stopped), and if Nginx refuses
the new site file the old one is put back automatically. If auto-detect guesses wrong, set `OLD_APP=`, `OLD_SITE=`,
`OLD_SERVICE=` (see the top of the script).

**Updating later:** exactly as any VibePress: unpack the new release and `sudo bash update.sh`, or use Admin > Updates.
`update.sh` keeps `brand.json` and `shared/img`, then rebuilds every branded page from `brand.json`, so the edition survives.
To change the look use Admin > Theme / Menu / Site name, or edit `brand.json` and run
`sudo -u <you> node /var/www/vibepress/app/render-site.js`.

## Making your own edition
Copy `editions/tiedyesasquatch/` to `editions/<yourname>/`, edit `brand.json` and `site-overlay/` (add your own pictures in `site-overlay/shared/img/` if you want them copied), and change `NAME=` at the top
of `apply-edition.sh`. Keep program files (`app/`, `templates/`, `nginx/`) out of an edition so updates stay interchangeable.

## Editions and themes (0.21.0)

An edition is a whole-site starting point (identity, menu, sections, words) applied once. A **theme** (Admin > Themes, `docs/THEMES.md`) is only the look and can be installed, switched and removed at any time without touching content. Use an edition to start a site and a theme to restyle it.

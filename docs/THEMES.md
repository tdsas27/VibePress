# Theme packages (.vptheme), version 1

A theme is a **look** in one zip file. It is installed through a review screen (Admin > Themes) that shows what it changes before anything happens. This is the reference for people who make themes; `Documentation/themes.html` is the page for people who use them.

## What a theme can and cannot change

It can change: the 16 colours (and light or dark), the font, the layout choices, the banner, extra styling (`theme.css`), the home page template, and bring pictures and fonts. It can carry sample content.

It can **never** change: the site name, tagline, logo, menu, footer words and links, sections and categories, the 404 and support page words, any post, page, picture, link, app, comment or user, Custom CSS, settings or plugins. Switching or removing a theme never touches content.

## The package

A zip file named `<id>-<version>.vptheme` (a plain `.zip` also works). Limits: 8 MB, 120 files, 12 MB unpacked, 2 MB per file. File names use letters, digits, `.`, `-`, `_` and `/` only. One wrapping folder around everything is tolerated.

| File | Needed | What it is |
|---|---|---|
| `theme.json` | yes | The manifest (below). |
| `brand.json` | at least one of these three | The look (below). |
| `theme.css` | | Extra styling. |
| `templates/index.template.html` | | Replaces the home page template. |
| `assets/<name>` | no | Up to 40 pictures and fonts, 1.5 MB each: `.png`, `.jpg`, `.webp`, `.gif`, `.woff2`. Checked by their real bytes. **No SVG.** |
| `LICENSE.txt` | no (needed for a `LicenseRef-` licence) | The licence text, shown on the review screen. |
| `README.md` | no | Notes. |
| `preview.png` / `.jpg` / `.webp` | no | A picture up to 400 KB shown on the review screen. |
| `content/` | no | Sample content: a content bundle (`content/manifest.json` and its items), see `app/content-spec.txt`. |

Any other file is refused.

### theme.json

```json
{
  "id": "daylight",
  "name": "Daylight",
  "version": "1.0.0",
  "author": "VibePress",
  "description": "A bright, clean light theme.",
  "license": "AGPL-3.0-or-later",
  "vibepress": "0.21.0",
  "homepage": "https://example.org/daylight",
  "licenseUrl": "https://www.gnu.org/licenses/agpl-3.0.html",
  "credits": "Font: Inter, SIL Open Font License."
}
```

* `id`: 3-30 lowercase letters, digits, dashes; starts with a letter; not `admin`, `shared`, `themes`, `default`, `own`, `none`, `new`, `latest`, `vibepress`, `theme`.
* `version`: `1.0.0` form. Installing a different version of the same id replaces it (an update).
* `vibepress`: the oldest VibePress it works with (default `0.0.0`). Refused on older sites.
* `license` (**required**): an SPDX name (`AGPL-3.0-or-later`, `MIT`, `Apache-2.0`, `CC0-1.0`, `CC-BY-4.0`, `CC-BY-SA-4.0`, `CC-BY-NC-4.0`, and the others listed in `app/themepkg.js`), optionally joined with `OR` / `AND`, or `LicenseRef-<name>` for terms of your own (then ship `LICENSE.txt`). Non-commercial and `LicenseRef-` licences must be acknowledged on install. VibePress does not judge licences.
* `homepage`, `licenseUrl`: https addresses only.

### brand.json (the look)

Only these four keys. Anything else is refused.

```json
{
  "colors": { "bg": "#f7f9fc", "card": "#ffffff", "ink": "#1b2733", "scheme": "light" },
  "font": { "family": "Inter", "import": "https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap" },
  "layout": { "width": "wide", "cards": "grid", "shape": "rounded", "header": "left", "menu": "underline", "menuMode": "auto", "sticky": true, "footer": "columns" },
  "banner": { "enabled": true, "image": "assets/banner.webp", "height": "small", "overlay": true }
}
```

* `colors`: `bg card ink muted red orange yellow green blue purple line bar foot onaccent glow1 glow2` as `#rrggbb`, and `scheme` `light` or `dark`. Missing ones take the VibePress default.
* `font.import`: must start with `https://fonts.googleapis.com/` (or be empty to download nothing).
* `layout` values: width `standard|narrow|wide|full`; cards `grid|large|compact|list`; shape `circle|rounded|square|banner`; header `split|centered|left`; menu `pills|underline|plain|solid`; menuMode `auto|always|never`; sticky `true|false`; footer `columns|centered|minimal`.
* `banner.image`: `assets/<file>` inside the package; it is rewritten to `/themes/<id>/<file>` when the theme is in use.
* A theme is a complete look: a key it does not set goes back to the default. A package **without** `brand.json` (only CSS and/or a template) leaves the look alone.

### theme.css

Up to 60,000 characters, passed through the same gate as Custom CSS: no `@import`, no `\`, no `<`, no `url()` except paths on this site and small embedded pictures. Your own pictures: `url(/themes/<id>/<file>)` (your own id, a file that exists in `assets/`). It is loaded on public pages only, after the theme's colours and **before** the owner's Custom CSS, so the owner's CSS wins. The review screen shows the CSS and checks its contrast.

### templates/index.template.html

Start from `templates/index.template.html`. Required: `{{CARDS}}`, `{{NAME}}`, `<div id="tds-header">` and `<div id="tds-footer">`, `<script src="/shared/tds.js">`, the skip link (`tds-skip`) and `<main id="main">`. Placeholders: `{{TITLE}} {{NAME}} {{DESC}} {{TAGLINE}} {{URL}} {{CARDS}} {{GRIDCLASS}} {{FS_VW}} {{FS_CQI}} {{WS}}`. Refused: inline scripts, scripts other than `/shared/tds.js` and `/shared/blog-feed.js`, event handler attributes, `javascript:` addresses (also written with entities), iframe, object, embed, base, form, input, button, svg, meta refresh, stylesheets from outside `/shared/`, pictures or other files from outside this site. Support page and 404 templates are not part of themes. This is a scan, not a sandbox.

## What happens on the server

* Review: the package is read straight from the zip and checked; nothing is written except a waiting copy in `data/themes-staging/` (never in a backup, cleaned after an hour).
* Install: files go to `data/themes/<id>/` (`theme.json`, `brand.json`, `theme.css`, `templates/`, `assets/`, `LICENSE.txt`, `README.md`, `preview.*`, `package.vptheme`). The state is in `data/themes.json`.
* Switch: the current look is saved to `data/themes/looks/` (newest 20 kept); the first time, it is also kept as "before". `brand.json` gets the theme's look keys and `"themePackage": {"id", "version"}`; the site is rebuilt by `render-site.js`, which writes `site/shared/theme.css`, uses the theme's home template, and copies **only the active theme's** `assets/` to `site/themes/<id>/`. If the rebuild fails the change is undone.
* Remove: the theme folder is deleted; if it was in use the "before" look is put back first.
* Sample content: put in the Content inbox as an add-only bundle (`Admin > Content`), never published automatically.
* Backups: `data/themes/` and `data/themes.json` are in a data backup; a restore plus the site rebuild brings the theme back.

## The catalogue

A folder with `catalog.json` and `<id>/<version>.vptheme` files. Two are read: `app/catalogue/` (ships with VibePress) and, if set, the folder named by `VP_THEME_CATALOG` (for example one folder for every site on a VPHost server). `catalog.json`:

```json
{ "policy": "open", "themes": [ { "id": "daylight", "name": "Daylight", "version": "1.0.0", "author": "VibePress", "description": "...", "license": "AGPL-3.0-or-later", "hash": "<sha256 of the file>", "file": "daylight/1.0.0.vptheme", "size": 1655, "scheme": "light", "hasTemplate": false, "hasContent": false } ] }
```

`"policy": "approved-only"` in the shared catalogue switches file uploads off. A file whose SHA-256 differs from `hash` is not used. Everything listed still goes through the review screen.

## Tools

```
node plugin-kit/vp-theme.js new my-theme            # a starter folder
node plugin-kit/vp-theme.js check my-theme          # the same checks as the review screen
node plugin-kit/vp-theme.js pack my-theme           # my-theme-1.0.0.vptheme and its SHA-256
node plugin-kit/vp-theme.js publish my-theme /srv/themes   # into a catalogue folder, rebuilding catalog.json
node plugin-kit/vp-theme.js catalog /srv/themes     # rebuild catalog.json for a folder
```

Packing the same folder twice gives the same bytes, so the fingerprint is stable. Editing the bundled themes: change `plugin-kit/theme-examples/<id>/`, then `publish` it into `app/catalogue`; a test checks the shipped files are exactly what the folders pack to.

## Themes and editions

`editions/` holds whole-site starting points (identity, menu, sections, words) applied once by a script. A theme is only the look and can be switched any time. Use an edition to start a site, a theme to restyle it.

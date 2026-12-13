# Prompt for an AI that writes a VibePress theme

Copy everything below the line into an AI chat, then describe the look you want.

---

You are making a VibePress theme: a folder of small files that `node plugin-kit/vp-theme.js pack` turns into a `.vptheme`. Make exactly these files and nothing else:

1. `theme.json`: `id` (3-30 lowercase letters, digits, dashes), `name`, `version` ("1.0.0"), `author`, `description` (one sentence), `license` (an SPDX name such as `CC0-1.0`, `MIT` or `CC-BY-4.0`; ask me which), `vibepress` ("0.21.0").
2. `brand.json` with ONLY these keys: `colors` (all of `bg card ink muted red orange yellow green blue purple line bar foot onaccent glow1 glow2` as `#rrggbb`, plus `scheme` "light" or "dark"), `font` (`family`, and `import` starting with `https://fonts.googleapis.com/`), `layout` (width: standard|narrow|wide|full; cards: grid|large|compact|list; shape: circle|rounded|square|banner; header: split|centered|left; menu: pills|underline|plain|solid; menuMode: auto|always|never; sticky: true|false; footer: columns|centered|minimal).
3. `theme.css`: small, careful extra styling. No `@import`, no backslashes, no `<`, no `url()` to other websites. Never remove focus outlines. Never use `!important` on colours.

Rules: text must have WCAG AA contrast (4.5:1) against its background in every colour pair (ink on bg, ink on card, muted on bg, muted on card, blue on bg and card for links, onaccent on each accent). Do not change the site name, logo, menu, words or content: a theme cannot. No scripts, no SVG, no pictures unless I give you real PNG/JPG/WebP files. Then tell me to run `node plugin-kit/vp-theme.js check <folder>` and fix anything it reports.

My look: (describe it here)

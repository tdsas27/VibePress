# Branding with brand.json

File: `/var/www/vibepress/brand.json`. After editing, run `cd /var/www/vibepress/app && node render-site.js`, then hard-refresh your browser.

| Setting | What it does |
|---|---|
| `name` | Site name (menu, footer, titles, home page, admin sign-in code). Easiest to change in **Admin > Site name** (no restart needed); the installer's `SITE_NAME` in `app/.env` is only a fallback. |
| `tagline` | Line under the name on the home page and in search results. |
| `domain` | Used for canonical addresses and sharing tags. |
| `logo` | Round logo used in the footer and 404 page. |
| `colors` | `bg`, `card`, `ink`, `muted`, `red`, `orange`, `yellow`, `green`, `blue`, `purple` as `#rrggbb`. Leave any out to keep the default. |
| `font` | `family` (name) and `import` (a Google Fonts address, or `""` for none). |
| `nav` | Header menu: a list of `{ "label": "...", "href": "/page/" }`. |
| `footer.groups` | Footer link columns: `{ "title": "Explore", "links": [ ... ] }`. |
| `footer.cta` | Big footer button, for example `{ "label": "Support us", "href": "/support/" }`, or `null`. |
| `sections` | Titles, intro text, picture and blog tags for `games`, `other` and `tools`. |
| `home.cards` | Cards on the home page: `title`, `text`, `href`, `image`, `color`. |
| `support` | `null` for no support page, or an object: `intro`, `buttons` (`label`, `sub`, `url`, `color`) and `crypto` (`coin`, `network`, `address`). Add `"Support"` to `nav` as well. |

The footer social icons, legal links and copyright are edited in the admin **Footer** page (no file editing needed).

## Light and dark themes
VibePress has both a dark and a light theme. `colors.scheme` is `"dark"` (the default) or `"light"`; it tells browsers which kind of page this is (form controls and scroll bars follow it), and the other `colors` entries hold the actual palette for that mode. Leave `scheme` out for dark.

The easy way to switch is **Admin > Theme**: pick **Dark** or **Light** under *Mode* in the palette generator, choose a base colour, preview it live and press **Save theme**. **Reset to classic** goes back to the dark default. A light palette is a set of `colors` with a light `bg` and `card` and a dark `ink`; if you edit `brand.json` by hand for a light site, set `"scheme": "light"` and use colours like that (the generator does this for you). Run `node render-site.js` afterwards.

## Menu and Theme pages
Admin > Menu and Admin > Theme edit `brand.json` for you (`nav`, `colors`, `font`, and a `theme` note that remembers the generator settings). The previous file is kept as `brand.json.prev`, which is what the Undo button uses. New color names: `line`, `bar`, `foot`, `onaccent`, `glow1`, `glow2`, and `colors.scheme` (`dark` or `light`, see *Light and dark themes* above).

## Layout and sections in brand.json (0.6.0)
Admin > Layout writes `layout`: `width` (narrow, standard, wide, full), `cards` (grid, large, compact, list), `shape` (circle, rounded, square, banner), `header` (split, centered, left), `menu` (pills, underline, plain, solid), `menuMode` (auto, always, never), `sticky` (true/false), `footer` (columns, centered, minimal). Anything else is ignored. Admin > Sections writes `sections.<games|other|tools>.title/intro/image/layout` and updates the matching `home.cards` entry.

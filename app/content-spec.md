# VibePress content bundle: specification for AI authors (version 1)

You are asked to prepare new content for a VibePress website. Produce ONE zip file (or, for text only, a single `manifest.json`). The site owner uploads it to **Admin > Content**. It goes to an inbox, the owner ticks what to keep and chooses where each item goes. Nothing is ever replaced, so you cannot damage the existing site, but anything you get wrong has to be fixed by hand. Follow this document exactly.

## 1. What you can add

| `type` | Becomes | Always goes to |
|---|---|---|
| `post` | a blog post | Blog |
| `page` | a web page | one of: `root` (top level, like /about/), `games`, `other` (3D Things), `tools` |
| `app` | an app *listing* (text and an icon; no download files) | Apps |
| `link` | an entry in the links list | Links |
| `image` | a picture in the image library | Images |

You cannot change settings, the theme, the menu, users, plugins, backups or the firewall. Do not try. Do not include scripts, executables, or anything that is not text or a picture.

## 2. The zip

```
my-bundle.zip
  manifest.json            (required, at the top)
  items/about.md           (optional long text, see body_file)
  images/shop-front.jpg    (optional pictures)
```
Use only letters, numbers, dots, dashes and underscores in file names. No links, no folders deeper than shown, no spaces. Limits: 50 MB zip, 500 items, pictures up to 8 MB (JPG, PNG, WebP or GIF), 1 MB per text file.

## 3. manifest.json

```json
{
  "vibepress_bundle": 1,
  "bundle_id": "bakery-launch-2026-11",
  "title": "Bakery launch content",
  "created": "2026-11-23T10:00:00Z",
  "generator": "Name and version of the AI",
  "notes": "Anything the owner should know before ticking boxes.",
  "items": [ ... ]
}
```
* `vibepress_bundle` must be the number `1`. `bundle_id`: 3 to 60 characters, lowercase letters, numbers and dashes. Re-uploading a bundle with the same `bundle_id` only adds items whose `id` is new; it never duplicates or overwrites.
* `title`, `created`, `generator`, `notes` are optional but helpful.

## 4. Items

Every item has `id` (unique inside the bundle: lowercase letters, numbers, dashes, underscores, up to 60) and `type`.

Common optional fields: `title`, `slug` (the address name; made from the title if left out), `description`, `status` (`published` or `draft`: your suggestion, the owner decides), `notes` (a message to the owner), `source` (where facts or pictures came from: `{"note": "...", "urls": ["https://..."]}`).

### post
`title` (max 140), `body` or `body_file`, `format` (`markdown`, the default, or `html`), `tags` (up to 10), `published` (past date, ISO 8601; optional). Slug up to 80.

### page
`title` (max 100), `body` or `body_file`, `format` (`markdown` default or `html`), `destination` (`root`, `games`, `other`, `tools`; default `tools`), `description` (max 200, used on cards and in search), `icon` (one emoji, optional). The site header, footer and theme are added automatically: write only the page content, not `<html>`, `<head>` or `<body>`.

### app
`title` (max 60), `tagline` (max 120), `body` (the description, max 3000), `icon` (an emoji, or `{{item:ID}}` of an image item), `web_url` (optional `https://` address). No download files can be included.

### link
`title` (max 80), `url` (`http://` or `https://`, required), `description` (max 200), `category` (max 40).

### image
`file` (`images/name.png`, a real JPG/PNG/WebP/GIF), `alt` (a description of the picture; strongly recommended), `title`.

## 5. Text

* `body` holds the text inline. For anything longer than a few paragraphs, put it in a file and use `"body_file": "items/about.md"` (`.md`, `.html` or `.txt`). This avoids JSON escaping mistakes.
* Markdown is standard (headings, **bold**, lists, links, `![alt](url)`, tables). HTML is allowed with `"format": "html"`, but VibePress keeps only safe tags: headings, paragraphs, lists, links, images, tables, figures, sections, simple `class` and `style` values (colours, spacing, text alignment, width, borders, flex/grid layout). Scripts, frames, forms, event handlers, `javascript:` links and style rules that load files are **removed**.
* Do not start the text with a duplicate of the title; the page already shows it.

## 6. Linking to other items in the same bundle

Write `{{item:ID}}` anywhere in a body, `icon`, or `web_url` to mean "the final address of that item". For a picture, use it as the source: `![Shop front]({{item:shop-front}})`. VibePress fills in the real address when the target is added, and imports pictures before the pages that use them. If you refer to an id that is not in the bundle it is replaced by `#` and flagged.

Link to the rest of the site with normal addresses (`/about/`, `/blog/my-post`). Do not invent addresses of pages that do not exist; use the context pack (below).

## 7. The context pack

The owner can download `vibepress-context.json` from Admin > Content and give it to you. It lists the site name, the page destinations, and the titles and addresses that already exist. Use it to avoid duplicates, to match naming and tone, and to link to real pages. If an address you choose is already taken, VibePress imports your item as a copy with a new address name (for example `about-2`) rather than replacing anything.

## 8. Rules of good behaviour

1. Never put real passwords, keys, personal data or anything private in a bundle.
2. Do not invent facts, quotes, prices, reviews or statistics. If you are unsure, say so in `notes`, and mark the item `draft`.
3. Respect copyright: only use text and pictures you are allowed to use, and record where they came from in `source`.
4. Pictures from other websites can disappear. Add them to the bundle as `image` items instead of linking to them.
5. One idea per item. Short titles. Plain language. Check that every `body_file` and `file` exists in the zip and that ids are unique.

## 9. Checklist before you hand it over

* `manifest.json` is valid JSON with `"vibepress_bundle": 1` and a `bundle_id`.
* Every item has a unique `id`, a valid `type` and a `title` (except images).
* Every `body_file` and image `file` is in the zip, with safe names.
* Links use `http://` or `https://`.
* `notes` mentions anything the owner must check.

## 10. Minimal complete example

```json
{
  "vibepress_bundle": 1,
  "bundle_id": "example-bundle",
  "title": "Example",
  "items": [
    { "id": "shop", "type": "image", "file": "images/shop.jpg", "alt": "The shop front at sunrise" },
    { "id": "about", "type": "page", "title": "About us", "destination": "root", "description": "Who we are.",
      "format": "markdown", "body": "We bake bread.\n\n![The shop]({{item:shop}})\n\nSee [our first post]({{item:hello}})." },
    { "id": "hello", "type": "post", "title": "Hello, world", "tags": ["news"], "status": "published", "body_file": "items/hello.md" },
    { "id": "friend", "type": "link", "title": "The flour mill", "url": "https://example.com/", "category": "Friends" }
  ]
}
```
A machine-readable JSON Schema is available from the same page (`vibepress-content-bundle.schema.json`).

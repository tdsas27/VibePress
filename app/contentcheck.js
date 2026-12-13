/* Content bundles: the pure checking code (no web server, no disk). Turns a manifest.json written by an AI (or a person) into normalized,
   cleaned items, or into plain-language errors. The spec for AI authors is content-spec.txt. Nothing here writes anything. */
const sanitizeHtml = require("sanitize-html");

const LIMITS = { zip: 50 * 1048576, files: 1500, total: 150 * 1048576, one: 12 * 1048576, manifest: 5 * 1048576, items: 500, image: 8 * 1048576, bodyFile: 1048576 };
const TYPES = ["post", "page", "app", "link", "image"];
const MAXLEN = { post: { title: 140, body: 200000, slug: 80 }, page: { title: 100, body: 1000000, slug: 60, description: 200 }, app: { title: 60, body: 3000, slug: 50 }, link: { title: 80, body: 200, slug: 60 }, image: { title: 150, body: 0, slug: 0 } };
const BUNDLE_ID = /^[a-z0-9][a-z0-9-]{2,59}$/, ITEM_ID = /^[a-z0-9][a-z0-9_-]{0,59}$/;
const FIXED_DEST = { post: "blog", app: "apps", link: "links", image: "images" };
const PAGE_DESTS = ["root", "games", "other", "tools"];

const slugify = (s, n) => String(s || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, n || 60).replace(/-+$/g, "");
const clip = (s, n) => String(s == null ? "" : s).trim().slice(0, n);

// ---- HTML cleaning. Allow-list only: no scripts, frames, forms, event handlers, javascript: addresses, or style rules that can load things.
const LEN = /^(0|-?\d+(\.\d+)?(px|em|rem|%|vw|vh)?)$/, LEN4 = /^((auto|0|-?\d+(\.\d+)?(px|em|rem|%)?)\s*){1,4}$/;
const COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s,.%]+\)|[a-z]{3,20}|var\(--[a-z-]+\))$/i, BORDER = /^[\w\s#.,()%-]{1,60}$/;
const ST = { color: [COLOR], "background-color": [COLOR], "text-align": [/^(left|right|center|justify)$/], "font-size": [LEN], "font-weight": [/^(normal|bold|[1-9]00)$/], "font-style": [/^(normal|italic)$/], "line-height": [/^\d+(\.\d+)?(px|em|rem|%)?$/],
  margin: [LEN4], "margin-top": [LEN4], "margin-bottom": [LEN4], "margin-left": [LEN4], "margin-right": [LEN4], padding: [LEN4], "padding-top": [LEN4], "padding-bottom": [LEN4], "padding-left": [LEN4], "padding-right": [LEN4],
  width: [LEN], "max-width": [LEN], "min-width": [LEN], height: [LEN], "max-height": [LEN], border: [BORDER], "border-top": [BORDER], "border-bottom": [BORDER], "border-left": [BORDER], "border-right": [BORDER], "border-radius": [LEN4],
  display: [/^(block|inline|inline-block|flex|grid)$/], gap: [LEN4], "justify-content": [/^[a-z-]{3,20}$/], "align-items": [/^[a-z-]{3,20}$/], "flex-wrap": [/^(wrap|nowrap)$/], "flex-direction": [/^(row|column)$/], "text-decoration": [/^(none|underline|line-through)$/] };
const HTML_OPTS = {
  allowedTags: ["h1", "h2", "h3", "h4", "h5", "h6", "p", "br", "hr", "ul", "ol", "li", "a", "strong", "b", "em", "i", "u", "s", "code", "pre", "blockquote", "img", "figure", "figcaption", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "div", "span", "section", "article", "aside", "details", "summary", "sub", "sup", "small", "mark", "dl", "dt", "dd", "abbr", "cite", "q", "time"],
  allowedAttributes: { a: ["href", "title", "rel", "name"], img: ["src", "alt", "title", "width", "height", "loading"], td: ["colspan", "rowspan"], th: ["colspan", "rowspan", "scope"], ol: ["start"], "*": ["class", "id", "style", "lang"] },
  allowedSchemes: ["http", "https", "mailto", "tel"], allowedSchemesAppliedToAttributes: ["href", "src"], allowProtocolRelative: false, allowedStyles: { "*": ST },
  transformTags: { a: sanitizeHtml.simpleTransform("a", { rel: "noopener" }), img: sanitizeHtml.simpleTransform("img", { loading: "lazy" }) }
};
const UNSAFE = /<\s*(script|iframe|frame|object|embed|form|style|link|meta|base|svg|math)\b|\son[a-z]+\s*=|javascript\s*:|vbscript\s*:|data\s*:\s*text\/html/i;
const hasUnsafe = s => UNSAFE.test(String(s || ""));
const cleanHtml = html => sanitizeHtml(String(html || ""), HTML_OPTS).replace(/\bid="(tds-header|tds-footer)"/g, 'id="x-$1"');

const imageKind = b => {
  if (!Buffer.isBuffer(b) || b.length < 12) return null;
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return "jpg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return "png";
  if (b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP") return "webp";
  if (b.subarray(0, 4).toString() === "GIF8") return "gif";
  return null;
};
const okUrl = u => { try { return ["http:", "https:"].includes(new URL(u).protocol); } catch { return false; } };

// ---- references between items: {{item:ID}} becomes that item's address once it has been imported
const REF = /\{\{\s*item\s*:\s*([a-z0-9][a-z0-9_-]{0,59})\s*\}\}/g;
const refsIn = s => { const out = new Set(); String(s || "").replace(REF, (m, id) => out.add(id)); return [...out]; };
const resolveRefs = (s, map) => { const pending = new Set(); const text = String(s || "").replace(REF, (m, id) => id in map ? map[id] : (pending.add(id), m)); return { text, pending: [...pending] }; };
const itemRefs = it => [...new Set([].concat(refsIn(it.body), refsIn(it.icon), refsIn(it.url), refsIn(it.webUrl), refsIn(it.description)))];

/* validate(manifest, files) -> { errors: [whole-bundle problems], bundle: {id, title, created, generator, notes}, items: [...] }
   files: { has(name), text(name) -> string, image(name) -> Buffer }  (for a .json-only upload, has() is always false) */
function validate(m, files, sections, categories) {
  const errors = [];
  if (!m || typeof m !== "object" || Array.isArray(m)) return { errors: ["manifest.json must be a JSON object."], items: [] };
  if (m.vibepress_bundle !== 1) errors.push('manifest.json must contain "vibepress_bundle": 1.');
  if (!BUNDLE_ID.test(String(m.bundle_id || ""))) errors.push('"bundle_id" must be 3 to 60 characters: lowercase letters, numbers and dashes, starting with a letter or number.');
  if (!Array.isArray(m.items) || !m.items.length) errors.push('"items" must be a list with at least one item.');
  else if (m.items.length > LIMITS.items) errors.push(`A bundle may hold at most ${LIMITS.items} items (this one has ${m.items.length}). Split it into several bundles.`);
  if (errors.length) return { errors, items: [] };
  const bundle = { id: m.bundle_id, title: clip(m.title, 120) || m.bundle_id, created: clip(m.created, 40), generator: clip(m.generator, 120), notes: clip(m.notes, 2000) };
  const seen = new Set(), items = [], known = new Set(m.items.map(x => x && x.id));
  m.items.forEach((raw, i) => {
    const it = { n: i, warnings: [], errors: [], status: "pending" }, bad = msg => it.errors.push(msg), warn = msg => it.warnings.push(msg);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) { it.id = "item-" + (i + 1); it.type = "?"; it.title = "(not an item)"; bad("This entry is not an object."); items.push(it); return; }
    it.id = String(raw.id || ""); it.type = String(raw.type || "");
    if (!ITEM_ID.test(it.id)) { bad('"id" must be lowercase letters, numbers, dashes or underscores (up to 60).'); it.id = it.id ? slugify(it.id, 60) || "item-" + (i + 1) : "item-" + (i + 1); }
    if (seen.has(it.id)) { bad(`Another item already uses the id "${it.id}".`); it.id += "-dup" + i; } seen.add(it.id);
    if (!TYPES.includes(it.type)) { bad(`"type" must be one of: ${TYPES.join(", ")}.`); items.push(Object.assign(it, { title: clip(raw.title, 80) || it.id })); return; }
    const L = MAXLEN[it.type];
    it.title = clip(raw.title, 500); if (!it.title && it.type !== "image") bad('"title" is required.');
    if (it.title.length > L.title) { warn(`The title is longer than ${L.title} characters and was shortened.`); it.title = it.title.slice(0, L.title); }
    it.description = clip(raw.description, 3000); it.icon = clip(raw.icon, 200); it.tags = Array.isArray(raw.tags) ? raw.tags.map(t => clip(t, 40)).filter(Boolean).slice(0, 10) : [];
    if (it.type === "post" && Array.isArray(raw.categories)) {        // categories of a post: only ones that exist here; a bundle never creates a category
      const want = [...new Set(raw.categories.map(c => slugify(c, 40)).filter(Boolean))].slice(0, 5);
      it.categories = categories ? want.filter(c => categories.includes(c)) : want;
      if (categories && it.categories.length < want.length) warn(`Some "categories" do not exist on this site and were left out (${want.filter(c => !categories.includes(c)).join(", ")}). Add them in Admin > Categories first.`);
    }
    it.status = "pending"; it.want = raw.status === "draft" ? "draft" : "published";
    it.format = raw.format === "html" ? "html" : "markdown";
    it.source = raw.source && typeof raw.source === "object" ? { note: clip(raw.source.note, 500), urls: (Array.isArray(raw.source.urls) ? raw.source.urls : []).map(u => clip(u, 300)).filter(okUrl).slice(0, 10) } : { note: clip(raw.source, 500), urls: [] };
    it.notes = clip(raw.notes, 1000);
    if (it.type === "page") {
      const first = sections ? (Object.prototype.hasOwnProperty.call(sections, "tools") ? "tools" : Object.keys(sections).find(k => k !== "root") || "root") : "tools", d = String(raw.destination || first);   // Tools is still the suggestion when the site has it, else its first section
      if (sections ? Object.prototype.hasOwnProperty.call(sections, d) : PAGE_DESTS.includes(d)) it.destination = d;
      else { it.destination = first; warn(`"destination" ${raw.destination ? `"${clip(raw.destination, 20)}" is not a page section` : "was missing"}; ${sections && sections[first] ? sections[first] : "Tools"} was suggested. You can change it below.`); }
    }
    else { it.destination = FIXED_DEST[it.type]; if (raw.destination && raw.destination !== it.destination) warn(`A ${it.type} always goes to ${it.destination}; "destination" was ignored.`); }
    if (it.type !== "image") it.slug = slugify(raw.slug || it.title, L.slug) || "";
    // body
    let body = raw.body == null ? "" : String(raw.body);
    if (raw.body_file != null) {
      const bf = String(raw.body_file);
      if (!/^items\/[A-Za-z0-9._-]{1,100}\.(md|html|txt)$/.test(bf)) bad('"body_file" must look like items/name.md (or .html, .txt).');
      else if (!files.has(bf)) bad(`"body_file" ${bf} is not in the zip.`);
      else { try { body = files.text(bf); } catch { bad(`"body_file" ${bf} could not be read.`); } }
    }
    if (it.type === "page" || it.type === "post" || it.type === "app") {
      if (!body.trim() && it.type !== "app") bad('"body" (or "body_file") is required.');
      if (body.length > L.body) { warn(`The text is longer than ${L.body} characters and was cut.`); body = body.slice(0, L.body); }
      if (hasUnsafe(body)) warn("Unsafe parts (scripts, frames, forms, event handlers or javascript: links) were found and will be removed.");
      if (it.format === "html" || it.type === "page" && it.format === "html") body = cleanHtml(body);
      it.body = body;
    }
    if (it.type === "page") it.description = it.description.slice(0, 200);
    if (it.type === "app") { it.tagline = clip(raw.tagline, 120); it.webUrl = clip(raw.web_url, 300); if (it.webUrl && !/^\{\{.*\}\}$/.test(it.webUrl) && !okUrl(it.webUrl)) { bad('"web_url" must start with http:// or https://'); } if (!it.tagline) warn("No tagline."); it.description = it.body || it.description.slice(0, 3000); it.body = it.description; }
    if (it.type === "link") { it.url = clip(raw.url, 500); if (!okUrl(it.url)) bad('"url" must start with http:// or https://'); it.category = clip(raw.category, 40); it.description = it.description.slice(0, 200); }
    if (it.type === "image") {
      const f = String(raw.file || "");
      if (!/^images\/[A-Za-z0-9._-]{1,100}\.(jpe?g|png|webp|gif)$/i.test(f)) bad('"file" must look like images/name.png (jpg, png, webp or gif).');
      else if (!files.has(f)) bad(`"file" ${f} is not in the zip.`);
      else { let buf; try { buf = files.image(f); } catch { buf = null; } const k = buf && imageKind(buf);
        if (!k) bad(`${f} is not a real JPG, PNG, WebP or GIF picture.`); else if (buf.length > LIMITS.image) bad(`${f} is larger than 8 MB.`); else { it.imageFile = f; it.ext = k; it.size = buf.length; } }
      it.alt = clip(raw.alt || raw.title, 150); if (!it.title) it.title = it.alt || f.split("/").pop();
    }
    if (it.type === "post") { const p = Date.parse(raw.published); it.published = p && p < Date.now() + 864e5 ? new Date(p).toISOString() : null; if (raw.published && !it.published) warn('"published" was not a usable past date; the approval time will be used.'); }
    // references
    const refs = itemRefs(it); it.refs = refs;
    for (const r of refs) { if (!known.has(r)) warn(`Refers to {{item:${r}}}, which is not in this bundle. It will be replaced by # when imported.`); if (r === it.id) bad("An item cannot refer to itself."); }
    if (/!\[[^\]]*\]\(https?:\/\//.test(it.body || "") || /<img[^>]+src="https?:/i.test(it.body || "")) warn("Uses a picture hosted on another website (it can disappear). Consider adding it to the bundle as an image item.");
    items.push(it);
  });
  return { errors, bundle, items };
}
module.exports = { LIMITS, TYPES, MAXLEN, PAGE_DESTS, FIXED_DEST, BUNDLE_ID, ITEM_ID, slugify, clip, cleanHtml, hasUnsafe, imageKind, okUrl, refsIn, resolveRefs, itemRefs, validate };

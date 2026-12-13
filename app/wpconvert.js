/* Turns WordPress content into VibePress content. Pure functions: no files, no network.
   Everything that comes out of convertPost / convertPage has been through an allow-list sanitiser, whatever went in. */
const sanitizeHtml = require("sanitize-html"), cc = require("./contentcheck");

/* ---------- text helpers ---------- */
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "\u2026", mdash: "\u2014", ndash: "\u2013", lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201c", rdquo: "\u201d", laquo: "\u00ab", raquo: "\u00bb", copy: "\u00a9", reg: "\u00ae", trade: "\u2122", bull: "\u2022", middot: "\u00b7", times: "\u00d7", euro: "\u20ac", pound: "\u00a3", yen: "\u00a5", cent: "\u00a2", deg: "\u00b0", plusmn: "\u00b1", frac12: "\u00bd" };
const decodeEntities = s => String(s).replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z0-9]+);/g, (m, e) => {
  if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 31 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ""; }
  return ENT[e] !== undefined ? ENT[e] : m;
});
const plainText = s => decodeEntities(String(s || "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
const slugify = (s, n) => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, n || 80).replace(/-+$/g, "");
const decodeUri = s => { try { return decodeURIComponent(s); } catch { return s; } };

/* ---------- dates, status, address name, tags ---------- */
const ZERO = /^0000-00-00/;
// "2020-05-01 12:00:00" (GMT) -> ISO, or "" when WordPress left it empty (drafts)
const gmtIso = s => { const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(s || "")); if (!m || ZERO.test(s)) return ""; const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]); return Number.isFinite(ms) && +m[1] >= 2000 ? new Date(ms).toISOString() : ""; };
const dateOf = it => gmtIso(it.dateGmt) || (it.pubDate && Number.isFinite(Date.parse(it.pubDate)) && Date.parse(it.pubDate) > Date.UTC(2000, 0, 1) ? new Date(Date.parse(it.pubDate)).toISOString() : "") || gmtIso(it.date);

// -> { to: "published" | "scheduled" | "draft" | "skip", why, publishAt, warn }
function statusFor(it, now, opts) {
  const o = opts || {}, lax = o.importDrafts !== false, pw = !!it.password;
  switch (it.status) {
    case "publish": return pw ? (lax ? { to: "draft", warn: "It was password-protected on WordPress. VibePress cannot protect a post, so it came in as a draft." } : { to: "skip", why: "password-protected" }) : { to: "published" };
    case "future": { const d = dateOf(it); const ms = Date.parse(d); return d && ms > now ? (pw ? { to: "draft", warn: "It was password-protected on WordPress, so it came in as a draft instead of being scheduled." } : { to: "scheduled", publishAt: d }) : { to: "published", warn: d ? "" : "Its schedule had no usable date." }; }
    case "draft": case "pending": return lax ? { to: "draft" } : { to: "skip", why: it.status + " (drafts are switched off)" };
    case "private": return lax ? { to: "draft", warn: "It was private on WordPress, so it came in as a draft." } : { to: "skip", why: "private (drafts are switched off)" };
    case "trash": return { to: "skip", why: "in the trash" };
    case "auto-draft": return { to: "skip", why: "auto-draft" };
    default: return { to: "skip", why: "status \"" + String(it.status).slice(0, 20) + "\"" };
  }
}
// The address name: WordPress' own, decoded and cut down to a-z 0-9 and dashes; otherwise the title; otherwise post-<id>.
const slugFor = (it, max) => slugify(decodeUri(it.slug), max) || slugify(plainText(it.title), max) || (it.type === "page" ? "page-" : "post-") + it.id;

const SKIP_TERMS = new Set(["uncategorized", "uncategorised"]);
// Categories first, then tags, one list. VibePress allows 10 tags per post.
function tagsFor(it) {
  const seen = new Set(), tags = [], cats = it.terms.filter(t => t.d === "category"), tg = it.terms.filter(t => t.d === "post_tag");
  let dropped = 0;
  for (const t of cats.concat(tg)) {
    const name = plainText(t.t || t.n).slice(0, 50), key = slugify(name, 80); if (!name || !key || (t.d === "category" && SKIP_TERMS.has(key))) continue;
    if (seen.has(key)) continue; seen.add(key);
    if (tags.length < 10) tags.push(name); else dropped++;
  }
  return { tags, dropped };
}

/* ---------- pictures ---------- */
const IMG_EXT = /\.(jpe?g|png|gif|webp)$/i, SIZE = /-\d{2,5}x\d{2,5}(?=\.[a-z0-9]+$)/i, SCALED = /-scaled(?=\.[a-z0-9]+$)/i;
const hostKey = h => String(h || "").toLowerCase().replace(/^www\./, "");
const parseUrl = (u, base) => { try { const x = new URL(String(u).trim(), base || undefined); return x.protocol === "http:" || x.protocol === "https:" ? x : null; } catch { return null; } };
// One key for every size of the same upload: host + path without "-300x200" and "-scaled".
const mediaKey = u => { const x = parseUrl(u); if (!x) return ""; return (hostKey(x.hostname) + decodeUri(x.pathname)).toLowerCase().replace(SIZE, "").replace(SCALED, ""); };
const isImageUrl = u => { const x = parseUrl(u); return !!x && IMG_EXT.test(x.pathname); };
// The addresses worth trying for one picture, best first: the original (no size in its name), then what a sized name probably came from, then the sized one.
function candidatesFor(urls) {
  const out = [], add = u => { if (u && !out.includes(u)) out.push(u); };
  const sized = [], plain = [];
  for (const u of urls) (SIZE.test(parseUrl(u) ? parseUrl(u).pathname : "") ? sized : plain).push(u);
  plain.forEach(add);
  for (const u of sized) { const x = parseUrl(u); if (x) { x.pathname = x.pathname.replace(SIZE, ""); x.search = ""; add(x.href); } }
  sized.sort((a, b) => (+(/-(\d+)x\d+\./.exec(b) || [0, 0])[1]) - (+(/-(\d+)x\d+\./.exec(a) || [0, 0])[1])).forEach(add);
  return out.slice(0, 4);
}
const ATTR = /\b(src|href|data-lazy-src|data-src|data-orig-file)\s*=\s*("([^"]*)"|'([^']*)')/gi;
// Every picture address a piece of content mentions (before cleaning): <img src>, lazy-load attributes, links to image files. Absolute.
function scanImages(html, base) {
  const out = new Set(); let m;
  ATTR.lastIndex = 0;
  while ((m = ATTR.exec(String(html || "")))) { const v = decodeEntities(m[3] !== undefined ? m[3] : m[4]).trim(); if (!v || v.startsWith("data:")) continue; const x = parseUrl(v, base); if (x && IMG_EXT.test(x.pathname)) out.add(x.href); }
  return [...out];
}

/* ---------- cleaning and conversion ---------- */
const BLOCK = "address|article|aside|blockquote|dd|details|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul|iframe|noscript|script|style|video|audio|canvas";
const START_BLOCK = new RegExp("^</?(?:" + BLOCK + ")(?:[\\s>/]|$)", "i");
const BLOCK_NAMES = new Set("address article aside blockquote dd details div dl dt fieldset figcaption figure footer h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section summary table tbody td tfoot th thead tr ul".split(" "));
const VOID = new Set(["br", "hr", "img", "col", "wbr"]);

// A simplified wpautop: blank lines make paragraphs, single line breaks become <br>. Text that already starts with a block tag is left alone.
function autop(text) {
  const t = text.replace(/\r\n?/g, "\n").trim(); if (!t) return "";
  return t.split(/\n[ \t]*\n/).map(p => { p = p.trim(); if (!p) return ""; return START_BLOCK.test(p) ? p : "<p>" + p.replace(/\n/g, "<br>\n") + "</p>"; }).filter(Boolean).join("\n\n");
}
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const KNOWN_SC = new Set("gallery caption wp_caption embed audio video playlist contact-form-7 contact-form gravityform gravityforms ninja_form wpforms vc_row vc_column vc_column_text vc_single_image et_pb_section et_pb_row et_pb_column et_pb_text et_pb_image fusion_builder_container tabs tab accordion toggle button columns column row col nextpage more toc".split(" "));
const SC = /\[(\/?)([a-z][a-z0-9_-]{1,40})((?:\s+[^\]\[]*)?)\]/g;

// Shortcodes: [caption] becomes a figure, [gallery ids=...] becomes the pictures, [embed]url[/embed] a link; any other shortcode is removed and its inner text kept. Returns { html, found: {name: n}, kept: n }
function shortcodes(html, ctx, found) {
  html = html.replace(/\[(caption|wp_caption)\b[^\]]*\]([\s\S]*?)\[\/\1\]/gi, (m, n, inner) => {
    found.caption = (found.caption || 0) + 1;
    const mm = /^\s*((?:<a\b[^>]*>\s*)?<img\b[^>]*>(?:\s*<\/a>)?)\s*([\s\S]*)$/i.exec(inner);
    if (!mm) return inner;
    const cap = mm[2].trim(); return "<figure>" + mm[1] + (cap ? "<figcaption>" + cap + "</figcaption>" : "") + "</figure>";
  });
  html = html.replace(/\[gallery\b([^\]]*)\]/gi, (m, attrs) => {
    found.gallery = (found.gallery || 0) + 1;
    const ids = /\bids\s*=\s*["']?([\d,\s]+)/i.exec(attrs), list = ids ? ids[1].split(/[,\s]+/).filter(Boolean).map(Number) : [];
    return list.map(id => { const a = ctx.attachments && ctx.attachments.get(id); return a && a.url ? `<p><img src="${esc(a.url)}" alt="${esc(a.alt || a.title || "")}"></p>` : ""; }).join("\n");
  });
  html = html.replace(/\[embed\b[^\]]*\]\s*(https?:\/\/[^\s\[\]<"]+)\s*\[\/embed\]/gi, (m, u) => { found.embed = (found.embed || 0) + 1; return `<p><a href="${esc(u)}">${esc(u)}</a></p>`; });
  const closers = new Set(); let mm; SC.lastIndex = 0;
  while ((mm = SC.exec(html))) if (mm[1] === "/") closers.add(mm[2]);
  return html.replace(SC, (m, slash, name, attrs) => {
    const real = KNOWN_SC.has(name) || closers.has(name) || /=/.test(attrs);
    if (!real) return m;
    found[name] = (found[name] || 0) + 1; return "";
  });
}

// Lazy-loading plugins leave a placeholder in src and the real address in data-src.
const fixLazy = html => html.replace(/<img\b[^>]*>/gi, tag => {
  const real = /\b(?:data-lazy-src|data-src|data-orig-file)\s*=\s*["']([^"']+)["']/i.exec(tag);
  if (!real) return tag;
  if (/\bsrc\s*=\s*["']\s*(?:data:|about:|$)/i.test(tag) || !/\bsrc\s*=/i.test(tag)) return tag.replace(/\bsrc\s*=\s*(["'])[^"']*\1/i, "").replace(/^<img\b/i, `<img src="${esc(real[1])}"`);
  return tag;
});
// <iframe src=...> cannot be kept; the address is kept as a link (YouTube and Vimeo embeds become normal watch links).
const iframeLinks = (html, found) => html.replace(/<iframe\b[^>]*>(?:\s*<\/iframe>)?/gi, tag => {
  const m = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag); if (!m) return "";
  let u = decodeEntities(m[1]); if (u.startsWith("//")) u = "https:" + u;
  const yt = /^https?:\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/([\w-]{6,20})/i.exec(u), vm = /^https?:\/\/player\.vimeo\.com\/video\/(\d+)/i.exec(u);
  if (yt) u = "https://www.youtube.com/watch?v=" + yt[1]; else if (vm) u = "https://vimeo.com/" + vm[1];
  if (!/^https?:\/\//i.test(u)) return "";
  found.__iframes = (found.__iframes || 0) + 1; return `<p><a href="${esc(u)}">${esc(u)}</a></p>`;
});

const SCHEMES = ["http", "https", "mailto"];
const POST_OPTS = {
  allowedTags: sanitizeHtml.defaults.allowedTags.concat(["img", "h1", "h2"]),
  allowedAttributes: { a: ["href", "title", "rel"], img: ["src", "alt", "title", "width", "height", "loading"], td: ["colspan", "rowspan"], th: ["colspan", "rowspan"] },
  allowedSchemes: SCHEMES, allowedSchemesAppliedToAttributes: ["href", "src"], allowProtocolRelative: false,
  nonTextTags: ["script", "style", "textarea", "option", "noscript", "template"],
  transformTags: { a: sanitizeHtml.simpleTransform("a", { rel: "noopener" }), img: sanitizeHtml.simpleTransform("img", { loading: "lazy" }) },
  exclusiveFilter: f => f.tag === "img" && !f.attribs.src
};
const cleanPost = html => sanitizeHtml(html, POST_OPTS);

// Split sanitised HTML into its top-level blocks (loose text and inline tags between blocks become a paragraph), preserving <pre> text.
function blockify(clean) {
  const pres = [], tok = "@@vppre" + Math.random().toString(36).slice(2, 8) + "_";
  let h = clean.replace(/<pre\b[^>]*>[\s\S]*?<\/pre>/gi, m => { pres.push(m); return "<pre>" + tok + (pres.length - 1) + "@@</pre>"; });
  h = h.replace(/\s*\n\s*/g, " ");
  const segs = []; let depth = 0, start = 0, inline = ""; const re = /<(\/?)([a-z0-9]+)\b[^>]*?(\/?)>/gi; let m;
  const flushInline = txt => { const t = txt.trim(); if (t) segs.push("<p>" + t + "</p>"); };
  while ((m = re.exec(h))) {
    const name = m[2].toLowerCase(), closing = m[1] === "/", selfc = m[3] === "/" || VOID.has(name);
    if (depth === 0 && !closing && BLOCK_NAMES.has(name)) { inline += h.slice(start, m.index); flushInline(inline); inline = ""; start = m.index; }
    if (!closing && !selfc) depth++; else if (closing) depth = Math.max(0, depth - 1);
    if (depth === 0 && BLOCK_NAMES.has(name) && (closing || selfc)) { segs.push(h.slice(start, re.lastIndex).trim()); start = re.lastIndex; }
  }
  inline += h.slice(start); flushInline(inline);
  return segs.filter(x => x && !/^<p>(?:\s|<br\s*\/?>)*<\/p>$/i.test(x)).join("\n\n").replace(new RegExp(tok + "(\\d+)@@", "g"), (x, i) => pres[+i].replace(/^<pre\b[^>]*>|<\/pre>$/gi, ""));
}

const ATTR_VAL = /\b(src|href)="([^"]*)"/g;
const rewriteUrls = (html, fn) => html.replace(ATTR_VAL, (m, a, v) => { const r = fn(a, decodeEntities(v)); return r ? `${a}="${esc(r)}"` : m; });
const absolutise = (html, base) => !base ? html : html.replace(/\b(src|href)\s*=\s*("([^"]*)"|'([^']*)')/gi, (m, a, q, d, s) => { const v = (d !== undefined ? d : s).trim(); if (!v || /^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(v)) return m; const x = parseUrl(decodeEntities(v), base); return x ? `${a}="${esc(x.href)}"` : m; });

/* convert(html, kind, ctx) -> { body, stats }
   kind: "post" (Markdown-safe HTML, the same tags the blog shows) or "page" (an HTML page body, cleaned by the content-bundle sanitiser)
   ctx: { base, attachments: Map(id -> {url, alt, title}), media: (url) => "/uploads/x" | "", link: (absoluteUrl) => "/new/address" | "" , featured: { url, alt } | null } */
function convert(html, kind, ctx) {
  const c = ctx || {}, stats = { bytesIn: String(html || "").length, scripts: 0, forms: 0, styles: 0, handlers: 0, iframes: 0, shortcodes: {}, images: 0, mediaRewritten: 0, linksRewritten: 0, featured: false };
  let h = String(html || "");
  stats.scripts = (h.match(/<script\b/gi) || []).length; stats.forms = (h.match(/<form\b/gi) || []).length; stats.styles = (h.match(/<style\b/gi) || []).length;
  stats.handlers = (h.match(/\son[a-z]+\s*=/gi) || []).length + (h.match(/(?:javascript|vbscript)\s*:/gi) || []).length;
  const gut = /<!--\s*wp:/.test(h);
  h = h.replace(/<!--[\s\S]*?-->/g, "");
  const pres = [], tok = "@@vpsc" + Math.random().toString(36).slice(2, 8) + "_";
  h = h.replace(/<pre\b[\s\S]*?<\/pre>/gi, m => { pres.push(m); return tok + (pres.length - 1) + "@@"; });
  h = shortcodes(h, c, stats.shortcodes);
  h = iframeLinks(h, stats.shortcodes); stats.iframes = stats.shortcodes.__iframes || 0; delete stats.shortcodes.__iframes;
  h = fixLazy(h);
  if (!gut) h = autop(h);
  h = h.replace(new RegExp(tok + "(\\d+)@@", "g"), (x, i) => pres[+i]);
  h = absolutise(h, c.base);
  let clean = kind === "page" ? cc.cleanHtml(h) : cleanPost(h);
  stats.images = (clean.match(/<img\b/gi) || []).length;
  if (c.media || c.link) clean = rewriteUrls(clean, (attr, u) => {
    if (c.media && isImageUrl(u)) { const r = c.media(u); if (r) { stats.mediaRewritten++; return r; } }
    if (attr === "href" && c.link) { const r = c.link(u); if (r) { stats.linksRewritten++; return r; } }
    return "";
  });
  if (c.featured && c.featured.url && !clean.includes(c.featured.url)) { clean = `<p><img src="${esc(c.featured.url)}" alt="${esc(c.featured.alt || "")}" loading="lazy"></p>` + (kind === "page" ? "\n" : "\n") + clean; stats.featured = true; }
  const body = kind === "page" ? clean.trim() : blockify(clean);
  stats.bytesOut = body.length;
  return { body, stats };
}

module.exports = { decodeEntities, plainText, slugify, decodeUri, gmtIso, dateOf, statusFor, slugFor, tagsFor, mediaKey, isImageUrl, candidatesFor, scanImages, hostKey, parseUrl, autop, shortcodes, cleanPost, blockify, convert, POST_OPTS };

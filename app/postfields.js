/* Post and page fields added in 0.28.0 (the "Post template pass"). Pure functions: nothing here reads or writes a file or a request.
   - SEO fields for a post or a page: seoTitle, seoDesc, ogImage (a picture from the library), canonical, noindex. All optional; empty means what
     VibePress did before. clean() checks what a person typed (and says what is wrong); pick() re-checks what is stored, field by field, so a
     hand-edited file can never put a bad address or a script into a page head.
   - Post extras that read the published posts: reading time, contents list, related posts, previous/next, series.
   - Breadcrumbs and Article structured data.
   Everything that reaches HTML is escaped by the caller (esc) or built here with the same rules; ids in the contents list are made here, never typed. */

const SEO_FIELDS = ["seoTitle", "seoDesc", "ogImage", "canonical", "noindex"];
const POST_FIELDS = SEO_FIELDS.concat(["featured", "series", "seriesOrder", "toc"]);   // everything 0.28.0 added to a post record
const LIMITS = { seoTitle: 70, seoDesc: 200, canonical: 300, series: 60 };
const UPLOAD = /^\/uploads\/[0-9a-f]{16}\.(?:jpe?g|png|webp|gif)$/i;
const BAD_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

const txt = (v, n) => String(v === undefined || v === null ? "" : v).replace(BAD_CHARS, "").replace(/\s+/g, " ").trim().slice(0, n);
const originOf = u => { try { return new URL(u).origin; } catch { return ""; } };
const truthy = v => v === true || v === "1" || v === "on" || v === "true" || v === 1;

/* one SEO field: { value } (value undefined = empty) or { error } */
function oneSeo(field, raw, site) {
  const base = String(site || "http://localhost").replace(/\/+$/, ""), origin = originOf(base);
  if (field === "seoTitle") return { value: txt(raw, LIMITS.seoTitle) || undefined };
  if (field === "seoDesc") return { value: txt(raw, LIMITS.seoDesc) || undefined };
  if (field === "noindex") return { value: truthy(raw) ? true : undefined };
  if (field === "ogImage") {
    let v = String(raw === undefined || raw === null ? "" : raw).trim(); if (!v) return { value: undefined };
    if (origin && v.startsWith(origin + "/")) v = v.slice(origin.length);
    return UPLOAD.test(v) ? { value: v.toLowerCase() } : { error: "The sharing picture must be one from the image library (an address that starts with /uploads/)." };
  }
  if (field === "canonical") {
    let v = String(raw === undefined || raw === null ? "" : raw).trim(); if (!v) return { value: undefined };
    const bad = { error: "The canonical address must be a full https:// address, or an address on this site." };
    if (v.length > LIMITS.canonical || /[\s\u0000-\u001f\u007f<>"'\\]/.test(v)) return bad;
    if (v[0] === "/" && v[1] !== "/") v = base + v;
    let u; try { u = new URL(v); } catch { return bad; }
    if (u.username || u.password) return bad;
    if (!(u.protocol === "https:" || (u.origin === origin && /^https?:$/.test(u.protocol)))) return bad;
    u.hash = ""; return { value: u.href };
  }
  return { value: undefined };
}

/* What a form sent -> { value, error }. value holds only the fields that are set. */
function clean(src, site) {
  src = src || {}; const value = {}; let error = "";
  for (const f of SEO_FIELDS) { const r = oneSeo(f, src[f], site); if (r.error) { if (!error) error = r.error; } else if (r.value !== undefined) value[f] = r.value; }
  return { value, error };
}
/* What is stored on a record -> the SEO fields that are still valid (each field on its own; an invalid one is ignored). */
function pick(rec, site) {
  const out = {}; if (!rec || typeof rec !== "object") return out;
  for (const f of SEO_FIELDS) { const r = oneSeo(f, rec[f], site); if (r.value !== undefined && !r.error) out[f] = r.value; }
  return out;
}

/* Series and featured: { value } or { error }. ("featured" is the editors' choice, so the caller decides who may set it.) */
function cleanSeries(name, order) {
  const n = txt(name, LIMITS.series); if (!n) return { value: {} };
  const o = String(order === undefined || order === null ? "" : order).trim();
  if (o !== "" && !/^\d{1,3}$/.test(o)) return { error: "The part number must be a whole number from 0 to 999 (or empty, to use the date)." };
  const v = { series: n }; if (o !== "") v.seriesOrder = parseInt(o, 10); return { value: v };
}
const pickSeries = rec => {
  const n = txt(rec && rec.series, LIMITS.series); if (!n) return {};
  const o = rec.seriesOrder; return Number.isInteger(o) && o >= 0 && o <= 999 ? { series: n, seriesOrder: o } : { series: n };
};
const tocChoice = v => (v === "on" || v === true ? true : v === "off" || v === false ? false : undefined);   // "" = follow the site setting

/* ---------- head tags ---------- */
const escAttr = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/* The title, description, canonical, share tags and robots tag of a post or page, from its own fields with the given fallbacks.
   o: { rec, site, url (own address), title, desc, type }. Returns { title, desc, canonical, own (is the canonical this very page), image, noindex, tags }. */
function seoHead(o) {
  const site = String(o.site || "").replace(/\/+$/, ""), s = pick(o.rec, site), own = o.url;
  const title = s.seoTitle || o.title, desc = s.seoDesc || o.desc || "", canonical = s.canonical || own, image = s.ogImage ? site + s.ogImage : "";
  let tags = `<link rel="canonical" href="${escAttr(canonical)}">`;
  if (desc) tags += `<meta name="description" content="${escAttr(desc)}">`;
  tags += `<meta property="og:type" content="${escAttr(o.type || "article")}"><meta property="og:title" content="${escAttr(title)}">`;
  if (desc) tags += `<meta property="og:description" content="${escAttr(desc)}">`;
  tags += `<meta property="og:url" content="${escAttr(canonical)}">`;
  if (image) tags += `<meta property="og:image" content="${escAttr(image)}">`;
  if (s.noindex) tags += '<meta name="robots" content="noindex,follow">';
  return { title, desc, canonical, own: canonical === own, image, noindex: !!s.noindex, tags };
}

/* ---------- text helpers ---------- */
const decode = s => String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&");
const plain = html => decode(String(html).replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;
function wordCount(text) {                                          // words for spaced languages, about one word per two characters for Chinese, Japanese and Korean
  const t = String(text), cjk = (t.match(CJK) || []).length;
  return t.replace(CJK, " ").split(/\s+/).filter(Boolean).length + Math.round(cjk / 2);
}
const readingMinutes = html => Math.max(1, Math.ceil(wordCount(plain(html)) / 200));

/* Contents list: ids are put on <h2> and <h3> of the CLEANED html (the sanitizer removes ids that people type, so every id here is ours). */
const idSlug = s => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "section";
function addIds(html) {
  const seen = new Map(), items = [];
  const out = String(html).replace(/<(h[23])>([\s\S]*?)<\/\1>/gi, (m, tag, inner) => {
    const text = plain(inner); if (!text) return m;
    let id = "s-" + idSlug(text); const n = seen.get(id) || 0; seen.set(id, n + 1); if (n) id += "-" + (n + 1);
    items.push({ level: tag.toLowerCase() === "h3" ? 3 : 2, id, text });
    return `<${tag.toLowerCase()} id="${id}">${inner}</${tag.toLowerCase()}>`;
  });
  return { html: out, items };
}
const tocHtml = (items, T, esc) => `<nav class="toc" aria-label="${esc(T("In this post"))}"><strong>${esc(T("In this post"))}</strong><ol>${items.map(i => `<li class="l${i.level}"><a href="#${esc(i.id)}">${esc(i.text)}</a></li>`).join("")}</ol></nav>`;

/* ---------- related, previous/next and series (over the live posts of the shared index) ---------- */
const slugOf = s => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
const SCAN = 300;                                                   // a tag shared by thousands of posts is read only this far (newest first)

function relatedFor(idx, p, langOf, limit = 3) {
  const cache = idx.derived("related", "", () => new Map()), key = p.slug;
  if (cache.has(key)) return cache.get(key);
  const lang = langOf(p), tags = [...new Set((p.tags || []).map(slugOf).filter(Boolean))], cats = [...new Set((p.categories || []).map(slugOf).filter(Boolean))];
  const score = new Map(), order = new Map(); idx.live().forEach((r, i) => order.set(r.slug, i));
  const bump = (list, w) => { for (const r of list.slice(0, SCAN)) { if (r.slug === p.slug || langOf(r) !== lang) continue; score.set(r.slug, (score.get(r.slug) || 0) + w); } };
  for (const t of tags) bump(idx.tag(t), 10);
  for (const c of cats) bump(idx.cat(c), 1);
  const out = [...score.entries()].filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1] || order.get(a[0]) - order.get(b[0])).slice(0, limit).map(([slug]) => idx.getLive(slug)).filter(Boolean);
  cache.set(key, out); return out;
}
function neighbours(idx, p, langOf) {                                // { prev: the older post, next: the newer post } in the same language
  const lang = langOf(p), maps = idx.derived("langorder", "", () => new Map());
  let m = maps.get(lang); if (!m) { const list = idx.live().filter(r => langOf(r) === lang); m = { list, pos: new Map(list.map((r, i) => [r.slug, i])) }; maps.set(lang, m); }
  const i = m.pos.get(p.slug); if (i === undefined) return { prev: null, next: null };
  return { prev: m.list[i + 1] || null, next: i > 0 ? m.list[i - 1] : null };
}
function seriesOf(idx, p, langOf, whenMs) {                          // { name, parts, index } or null; parts are the live posts of the series (and p itself), in reading order
  const name = txt(p.series, LIMITS.series); if (!name) return null;
  const lang = langOf(p), key = slugOf(name) + "\0" + lang, maps = idx.derived("series", "", () => new Map());
  let parts = maps.get(key);
  if (!parts) {
    parts = idx.live().filter(r => r.series && slugOf(txt(r.series, LIMITS.series)) === slugOf(name) && langOf(r) === lang)
      .sort((a, b) => { const x = Number.isInteger(a.seriesOrder) ? a.seriesOrder : Infinity, y = Number.isInteger(b.seriesOrder) ? b.seriesOrder : Infinity; return x !== y ? x - y : whenMs(a) - whenMs(b) || (a.slug < b.slug ? -1 : 1); });
    maps.set(key, parts);
  }
  let list = parts; if (!parts.some(r => r.slug === p.slug)) list = parts.concat(p);   // a draft that is being previewed shows itself in its series
  return { name, parts: list, index: list.findIndex(r => r.slug === p.slug) };
}
function seriesHtml(s, o) {                                          // o: { T, esc, url (slug -> address), live (record -> is public) }
  if (!s || s.parts.length < 2) return "";
  const { T, esc } = o, cur = s.index, next = s.parts[cur + 1];
  return `<aside class="series" aria-label="${esc(T("Series"))}"><strong>${esc(T("Series"))}: ${esc(s.name)}</strong><ol>${s.parts.map((r, i) => `<li${i === cur ? ' aria-current="true"' : ""}>${i === cur ? `<span>${esc(r.title)}</span>` : `<a href="${esc(o.url(r.slug))}">${esc(r.title)}</a>`}</li>`).join("")}</ol>${next ? `<p class="meta">${esc(T("Next in the series"))}: <a href="${esc(o.url(next.slug))}">${esc(next.title)}</a></p>` : ""}</aside>`;
}
const pinned = (list, max = 3) => list.filter(r => r.featured === true).slice(0, max);   // newest featured posts (the list is newest first)
function pinFirst(list, max = 3) { const pins = pinned(list, max), set = new Set(pins.map(r => r.slug)); return pins.length ? pins.concat(list.filter(r => !set.has(r.slug))) : list; }


/* ---------- linear tag helpers for page HTML ----------
   A page is HTML written by a person, so it can be anything. Regular expressions such as <meta[^>]*> take quadratic time on a page made of thousands of unfinished tags
   (seconds for one page, on every rebuild), so these helpers walk the text once and give up on a tag longer than TAGMAX characters. */
const TAGMAX = 4000;
function findTags(html, names) {                                    // opening tags whose name is in the Set: [{ start, end (after the ">"), name, low (the tag text, lower case) }]
  const low = String(html).toLowerCase(), out = []; let i = 0, gt = -2;
  while ((i = low.indexOf("<", i)) !== -1) {
    const m = /^<([a-z][a-z0-9]*)/.exec(low.slice(i, i + 24));
    if (m && names.has(m[1])) {
      if (gt < i) { gt = low.indexOf(">", i); if (gt === -1) gt = Infinity; }
      if (gt !== Infinity && gt - i < TAGMAX) out.push({ start: i, end: gt + 1, name: m[1], low: low.slice(i, gt + 1) });
    }
    i++;
  }
  return out;
}
function cutRanges(html, ranges) {                                  // remove [start, end) ranges (they may be given in any order; overlaps are skipped)
  let out = "", pos = 0; for (const r of ranges.slice().sort((a, b) => a.start - b.start)) { if (r.start < pos) continue; out += html.slice(pos, r.start) + (r.put || ""); pos = r.end; }
  return out + html.slice(pos);
}
const closeOf = (html, tag) => {                                    // index after the closing tag of an element that opened with tag ({ name, end }), or -1
  const low = closeOf.low === html ? closeOf.lowText : (closeOf.low = html, closeOf.lowText = html.toLowerCase()), c = low.indexOf("</" + tag.name + ">", tag.end); return c === -1 ? -1 : c + tag.name.length + 3;
};

/* ---------- breadcrumbs and structured data ---------- */
const ldTag = o => '<script type="application/ld+json">' + JSON.stringify(o).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029") + "</script>";
const crumbLd = items => ({ "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: String(it.name), item: it.url })) });
const crumbHtml = (items, T, esc) => `<nav class="crumbs" aria-label="${esc(T("Breadcrumb"))}"><ol>${items.map((it, i) => i === items.length - 1 ? `<li aria-current="page">${esc(it.name)}</li>` : `<li><a href="${esc(it.path)}">${esc(it.name)}</a></li>`).join("")}</ol></nav>`;
/* Article data. o: { p, site, url, lang, excerpt, image (absolute, optional), words, author ({name,url} or null), publisher, published, modified } */
function articleLd(o) {
  const p = o.p, s = pick(p, o.site), a = { "@context": "https://schema.org", "@type": "BlogPosting", inLanguage: o.lang, headline: String(p.title).slice(0, 110),
    datePublished: o.published, dateModified: o.modified || o.published, description: s.seoDesc || o.excerpt, mainEntityOfPage: s.canonical || o.url };
  if (s.ogImage) a.image = [String(o.site).replace(/\/+$/, "") + s.ogImage]; else if (o.image) a.image = [o.image];
  const kw = (p.tags || []).map(t => txt(t, 60)).filter(Boolean); if (kw.length) a.keywords = kw.join(", ");
  if (o.words) a.wordCount = o.words;
  a.author = o.author ? { "@type": "Person", name: o.author.name, url: o.author.url } : { "@type": "Organization", name: o.publisher };
  a.publisher = { "@type": "Organization", name: o.publisher };
  return a;
}

module.exports = { SEO_FIELDS, POST_FIELDS, LIMITS, clean, pick, oneSeo, cleanSeries, pickSeries, tocChoice, seoHead, plain, wordCount, readingMinutes, addIds, tocHtml,
  findTags, cutRanges, closeOf, relatedFor, neighbours, seriesOf, seriesHtml, pinned, pinFirst, ldTag, crumbLd, crumbHtml, articleLd, txt, slugOf, truthy, escAttr };

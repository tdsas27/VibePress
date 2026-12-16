/* Blog: public pages at /blog/, editor at /admin/blog/. Posts are JSON files in data/posts (easy to back up).
   A post is Draft, Scheduled (goes live by itself at publishAt, see schedule.js and postindex.js) or Published.
   A post that is not live can be shared by a secret, expiring preview link (/blog/preview/<token>, see previewlink.js). */
const fs = require("fs"), path = require("path");
const express = require("express"), { inside } = require("./safepath");
const { marked } = require("marked");
const sanitizeHtml = require("sanitize-html");
const roles = require("./roles"), blocks = require("./blocks"), imgs = require("./imagevariants"), cats = require("./categories"), registry = require("./plugins/registry"), hist = require("./history"), postindex = require("./postindex"), { slugify, paginate } = postindex, sched = require("./schedule"), preview = require("./previewlink");
const RSS_ITEMS = 20;                                             // the RSS feed always carries the newest 20 posts

module.exports = ({ page, h1, esc, hidden, verifyCsrf, ld, onPostChange, postEntries, nameOf = () => "", trash = null }) => {
  const autosave = require("./autosave");
  const brand = require("./brand"), i18n = require("./i18n"), trn = require("./translations");
  const DIR = postindex.postsDir();
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const idx = postindex.forDir(DIR);                              // shared in-memory list of posts (see postindex.js)
  const PAGE_SIZE = postindex.pageSize();
  const SITE = process.env.SITE_URL || "http://localhost";

  const file = slug => inside(DIR, String(slug) + ".json");   // refuses "..", slashes and anything outside the posts folder
  const get = slug => /^[a-z0-9-]+$/.test(slug) ? idx.get(slug) : null;   // a shared, frozen record: never change it
  const getLive = slug => /^[a-z0-9-]+$/.test(slug) ? idx.getLive(slug) : null;   // the same, but only if visitors can see it right now
  const all = () => idx.all();
  const live = () => idx.live();
  const dloc = l => { try { return l && Intl.DateTimeFormat.supportedLocalesOf([l]).length ? l : "en-US"; } catch { return "en-US"; } };   // a post in Spanish shows its date in Spanish
  const date = (iso, tz, lang) => iso ? new Date(iso).toLocaleDateString(dloc(lang), Object.assign({ year: "numeric", month: "long", day: "numeric" }, tz && sched.validZone(tz) ? { timeZone: tz } : {})) : "";
  const dateOf = p => date(sched.when(p), p.status === "scheduled" ? p.publishTz : undefined, p.lang);   // a scheduled post shows the day in the zone its author chose

  const render = md => sanitizeHtml(blocks.markdown(md || ""), {   // reusable blocks ({{block:name}}) are put in before the text is cleaned, so a block can never bring a script into a post
   
    allowedTags: sanitizeHtml.defaults.allowedTags.concat(["img", "h1", "h2"]),
    allowedAttributes: { a: ["href", "title", "rel"], img: ["src", "alt", "title", "width", "height", "loading"] },
    allowedSchemes: ["http", "https", "mailto"],
    transformTags: { a: sanitizeHtml.simpleTransform("a", { rel: "noopener" }), img: sanitizeHtml.simpleTransform("img", { loading: "lazy" }) }
  });
  const excerpt = p => postindex.memo(p, "excerpt", () => sanitizeHtml(render(p.body), { allowedTags: [] }).replace(/\s+/g, " ").trim().slice(0, 180));
  const catLinks = p => cats.forPost(p).map(c => `<a class="tag cat" href="/blog/category/${esc(c.slug)}">${esc(c.title)}</a>`).join("");   // categories the owner defined (Admin > Categories), shown before the tags
  const tagLinks = p => (p.tags || []).map(t => `<a class="tag" href="/blog/tag/${esc(slugify(t))}">${esc(t)}</a>`).join("");

  const CSS = '<style>.post{max-width:42rem}.post h2,.post h3{margin-top:2rem}.post img{max-width:100%;height:auto;border-radius:1rem}.post pre{overflow-x:auto;background:var(--card);padding:1rem;border-radius:1rem}.post code{background:var(--card);padding:.1rem .35rem;border-radius:.4rem}.meta{color:var(--muted);font-size:.95rem}.tag.cat{border-color:var(--purple);font-weight:700}.tag{display:inline-block;margin:.2rem .3rem 0 0;padding:.1rem .7rem;border-radius:2rem;border:2px solid var(--line);color:var(--ink);text-decoration:none;font-size:.9rem}.row{display:flex;flex-wrap:wrap;gap:.5rem 1rem;align-items:center;padding:.8rem 0;border-bottom:1px solid var(--line)}.row form{display:inline;max-width:none}.badge{padding:.1rem .6rem;border-radius:2rem;font-size:.85rem;font-weight:700;color:var(--onaccent)}textarea,select{font:inherit;padding:.65rem .8rem;border-radius:.8rem;border:2px solid var(--line);background:var(--card);color:var(--ink)}textarea{font-family:ui-monospace,Consolas,monospace;font-size:1rem}form.wide{max-width:none}.danger{background:var(--red)!important}.pager{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:.5rem 1rem;margin:2rem 0}.pager a,.pager .off{padding:.4rem 1rem;border-radius:2rem;border:2px solid var(--line);text-decoration:none;color:var(--ink)}.pager .off{opacity:.45}fieldset.sched{display:grid;gap:.7rem;border:2px solid var(--line);border-radius:1rem;padding:.8rem 1rem}fieldset.sched[hidden]{display:none}</style>';

  /* ---------- public ---------- */
  const pub = express.Router();

  /* Private preview by secret link: works without signing in, for one post that is not live. Nothing is listed anywhere. Registered before
     the cache middleware below so that no public caching header is ever set on it. An unknown, expired and turned-off link all give the
     same answer, so the page does not tell anyone which links exist. */
  const SITE_BASE = SITE.replace(/\/+$/, "");
  const byToken = t => !preview.isToken(t) ? null : idx.derived("previewTokens", "", () => {   // token -> record, rebuilt when the index changes
    const m = new Map(); for (const r of idx.all()) { const k = r.preview && r.preview.token; if (preview.isToken(k) && !m.has(k)) m.set(k, r); } return m; }).get(t) || null;
  pub.get("/preview/:token", (req, res) => {
    res.set({ "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow, noarchive", "Referrer-Policy": "no-referrer" });
    const p = byToken(req.params.token);
    if (!p || preview.stateOf(p) !== "active") return res.status(404).send(page("Preview not available", "<p>This preview link has expired or was turned off. Ask the person who sent it for a new one.</p>"));
    if (sched.isLive(p)) return res.redirect(302, "/blog/" + encodeURIComponent(String(p.slug)));   // already public: no need for a private copy
    const when = sched.stateOf(p) === "scheduled" ? "Preview of a scheduled post. It goes live " + sched.utcText(sched.whenMs(p)) + "." : "Preview of a draft. It is not published.";
    res.send(postPage(p, `<p class="note">${when} This private link works until ${sched.utcText(preview.expiresMs(p))}. Please do not share it further.</p>`, true));
  });

  pub.use((req, res, next) => {                                   // cached for a minute, but never past the moment a scheduled post goes live
    const wait = Math.floor((idx.nextDue() - Date.now()) / 1000);
    res.set("Cache-Control", "public, max-age=" + Math.max(0, Math.min(60, Number.isFinite(wait) ? wait : 60))); next();
  });

  const pageUrl = (base, n) => n > 1 ? base + (base.includes("?") ? "&" : "?") + "page=" + n : base;
  const pager = (base, pg) => pg.pages < 2 ? "" : `<nav class="pager" aria-label="Pages of posts">${pg.page > 1 ? `<a rel="prev" href="${esc(pageUrl(base, pg.page - 1))}">&larr; Newer posts</a>` : '<span class="off" aria-disabled="true">&larr; Newer posts</span>'}<span class="meta">Page ${pg.page} of ${pg.pages}</span>${pg.page < pg.pages ? `<a rel="next" href="${esc(pageUrl(base, pg.page + 1))}">Older posts &rarr;</a>` : '<span class="off" aria-disabled="true">Older posts &rarr;</span>'}</nav>`;
  const notFoundPage = (res, base) => res.status(404).send(page("Not found", `<p>That page of posts was not found. <a href="${esc(base)}">Back to the first page</a></p>`));

  // base = address of page 1 (no query); pg = result of paginate(); extra = head tags for page 1 only (description)
  const langAttr = (p, pageLang) => { const l = i18n.effectiveLang(p.lang); return l !== pageLang ? ` lang="${esc(l)}" dir="${i18n.dirOf(l)}"` : ""; };   // a post in another language than the list says so (screen readers, hyphenation)
  const listPage = (title, intro, pg, base, extra = "", alt = "", lang = "") => page(pg.page > 1 ? title + " (page " + pg.page + ")" : title, `<img class="sec-img" src="/shared/img/blog.webp" alt="" width="140" height="140">${h1(esc(title))}<p class="meta">${intro}</p>${pg.items.length ? pg.items.map(p =>
    `<article class="card" data-nolang style="--c:var(--purple);margin:1.2rem 0"${langAttr(p, lang || i18n.defaultLang())}><h2><a href="/blog/${esc(p.slug)}" style="color:inherit;text-decoration:none">${esc(p.title)}</a></h2><p class="meta">${dateOf(p)}</p><p>${esc(excerpt(p))}</p><div>${catLinks(p)}${tagLinks(p)}</div></article>`).join("") : '<p class="note">No posts yet. Check back soon.</p>'}${pager(base, pg)}`,
    { index: true, lang: lang || i18n.defaultLang(), head: CSS + (alt || '<link rel="alternate" type="application/rss+xml" title="' + esc(brand.name) + ' Blog" href="/blog/rss.xml">') + (pg.page > 1 ? '<link rel="canonical" href="' + esc(SITE + pageUrl(base, pg.page)) + '">' : extra) });

  const langBar = (cur, base) => {                                  // "All languages | English | Español" above the list, only when the site has several languages
    const cfg = i18n.config(); if (cfg.list.length < 2) return ""; const T = i18n.translator(cur || cfg.default);
    return `<nav class="meta" aria-label="${esc(T("Language"))}">${[["", T("All languages")]].concat(cfg.list.map(l => [l.code, l.label])).map(([c, l], i) => (i ? " | " : "") + (c === cur ? `<strong aria-current="true">${esc(l)}</strong>` : `<a href="${esc(base + (c ? "?lang=" + c : ""))}"${c ? ` lang="${esc(c)}" hreflang="${esc(c)}"` : ""}>${esc(l)}</a>`)).join("")}</nav>`;
  };
  pub.get("/", (req, res) => {
    const want = i18n.normalize(req.query.lang), cfg = i18n.config(), only = want && cfg.list.some(l => l.code === want) ? want : "";
    const list = only ? live().filter(p => i18n.effectiveLang(p.lang) === only) : live(), base = only ? "/blog/?lang=" + only : "/blog/";
    const pg = paginate(list, req.query.page, PAGE_SIZE); if (pg.outOfRange) return notFoundPage(res, base);
    const bar = cats.list().filter(c => idx.cat(c.slug).length).map(c => `<a class="tag cat" href="/blog/category/${esc(c.slug)}">${esc(c.title)}</a>`).join("");   // categories that have a post
    res.send(listPage("Blog", "News, how-tos and behind the scenes. <a href=\"/blog/rss.xml\">RSS feed</a>" + (bar ? "<br>" + bar : ""), pg, base,
      only ? '<meta name="robots" content="noindex,follow">' : '<meta name="description" content="News, how-tos and behind the scenes from ' + esc(brand.name) + '.">', "", only).replace("<p class=\"meta\">News,", langBar(only, "/blog/") + "<p class=\"meta\">News,"));
  });
  const UPLOADS = process.env.UPLOAD_DIR || "/var/www/vibepress/site/uploads";
  const thumbOf = src => { const m = /^\/uploads\/([0-9a-f]{16})\.\w+$/.exec(src); return m && fs.existsSync(path.join(UPLOADS, m[1] + "-t.webp")) ? "/uploads/" + m[1] + "-t.webp" : src; };
  const unesc = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  pub.get("/recent.json", (req, res) => {                          // used by the home page and section pages to show latest posts
    const want = String(req.query.tags || "").split(",").map(slugify).filter(Boolean), wantC = String(req.query.categories || "").split(",").map(slugify).filter(Boolean), limit = Math.min(3, Math.max(1, parseInt(req.query.limit, 10) || 3));
    const out = [];
    for (const p of live()) {                                       // newest first, stops as soon as there are enough
      if ((want.length || wantC.length) && !(p.tags || []).some(t => want.includes(slugify(t))) && !(p.categories || []).some(c => wantC.includes(slugify(c)))) continue;   // a tag OR a category of the section matches
      const r = postindex.memo(p, "recent", () => {                 // costly part (render, strip, first picture) is done once per post version
        const html = render(p.body), img = /<img[^>]+src="([^"]+)"/.exec(html), full = unesc(sanitizeHtml(html, { allowedTags: [] })).replace(/\s+/g, " ").trim();
        return { img: img ? unesc(img[1]) : "", excerpt: full.length > 200 ? full.slice(0, 200).replace(/\s+\S*$/, "") + "…" : full };
      });
      out.push({ title: p.title, url: "/blog/" + p.slug, date: sched.when(p), thumb: r.img ? thumbOf(r.img) : "", tags: p.tags || [], excerpt: r.excerpt });
      if (out.length >= limit) break;
    }
    res.set("Cache-Control", "public, max-age=60").json(out);
  });
  const xmlEsc = v => String(v).replace(/[<>&"']/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c]));
  const feedXml = (posts, title, link, desc) => {                  // one RSS 2.0 feed: the blog's, or one category's
    const items = posts.slice(0, RSS_ITEMS).map(p => `<item><title>${xmlEsc(p.title)}</title><link>${SITE}/blog/${p.slug}</link><guid>${SITE}/blog/${p.slug}</guid><pubDate>${new Date(sched.when(p)).toUTCString()}</pubDate><description>${xmlEsc(excerpt(p))}</description>${cats.forPost(p).map(c => `<category>${xmlEsc(c.title)}</category>`).join("")}</item>`).join("");
    return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${xmlEsc(title)}</title><link>${xmlEsc(link)}</link><description>${xmlEsc(desc)}</description>${items}</channel></rss>`;
  };
  pub.get("/rss.xml", (req, res) => {
    const body = idx.derived("rss", SITE + "\0" + brand.name + "\0" + JSON.stringify(cats.list()), () => feedXml(live(), brand.name + " Blog", SITE + "/blog/", "News, how-tos and behind the scenes."));   // rebuilt only when the index (or a category name) changes
    res.type("application/rss+xml").send(body);
  });
  pub.get("/tag/:tag", (req, res) => {
    const t = slugify(req.params.tag), base = "/blog/tag/" + t, pg = paginate(idx.tag(t), req.query.page, PAGE_SIZE);
    if (pg.outOfRange) return notFoundPage(res, base);
    res.send(listPage("Tag: " + t, '<a href="/blog/">All posts</a>', pg, base));
  });
  /* Category pages and feeds: /blog/category/<key> and /blog/category/<key>/rss.xml. Only keys in Admin > Categories exist; anything else is a 404. */
  const catOf = k => /^[a-z0-9-]+$/.test(String(k)) ? cats.bySlug(String(k)) : null;
  pub.get("/category/:slug", (req, res) => {
    const c = catOf(req.params.slug); if (!c) return res.status(404).send(page("Not found", "<p>That category was not found. <a href=\"/blog/\">All posts</a></p>"));
    const base = "/blog/category/" + c.slug, pg = paginate(idx.cat(c.slug), req.query.page, PAGE_SIZE); if (pg.outOfRange) return notFoundPage(res, base);
    res.send(listPage("Category: " + c.title, (c.intro ? esc(c.intro) + " " : "") + `<a href="/blog/">All posts</a> &middot; <a href="${esc(base)}/rss.xml">RSS feed</a>`, pg, base,
      '<meta name="description" content="' + esc(c.intro || "Posts in " + c.title + " on " + brand.name + ".") + '">', `<link rel="alternate" type="application/rss+xml" title="${esc(brand.name + " Blog: " + c.title)}" href="${esc(base)}/rss.xml">`));
  });
  pub.get("/category/:slug/rss.xml", (req, res) => {
    const c = catOf(req.params.slug); if (!c) return res.status(404).type("text/plain").send("That category was not found.");
    const body = idx.derived("rss-cat", SITE + "\0" + brand.name + "\0" + JSON.stringify(c), () => feedXml(idx.cat(c.slug), brand.name + " Blog: " + c.title, SITE + "/blog/category/" + c.slug, c.intro || "Posts in " + c.title + "."));
    res.type("application/rss+xml").send(body);
  });
  /* Comments are the first-party "comments" plugin. When it is installed, turned on and allowed to see posts, a public post gets an empty
     section that /shared/comments.js fills in (the list, the form). Nothing here depends on what the plugin answers: the script shows it as plain text. */
  const commentsOn = () => { const e = registry.get("comments"); return !!(e && e.enabled && e.hasServer && (e.permissions || []).includes("posts:read")); };
  const commentsBox = p => commentsOn() ? `<section id="vp-comments" class="vp-comments" data-post="${esc(p.slug)}" data-api="/x-api/comments/r"></section><noscript><p class="meta">Comments need JavaScript.</p></noscript><script src="/shared/comments.js" defer></script>` : "";
  const postPage = (p, banner = "", priv = false) => page(p.title, `${banner}<article class="post" data-nolang lang="${esc(i18n.effectiveLang(p.lang))}" dir="${i18n.dirOf(i18n.effectiveLang(p.lang))}">${h1(esc(p.title))}<p class="meta">${dateOf(p)}</p><div>${catLinks(p)}${tagLinks(p)}</div>${imgs.enhance(render(p.body), { picture: true, dimensions: true })}</article>${priv || banner ? "" : commentsBox(p)}<p><a href="/blog/">&larr; All posts</a></p>`,
    priv ? { head: CSS, lang: i18n.effectiveLang(p.lang) } : { index: true, lang: i18n.effectiveLang(p.lang), head: CSS + trn.hreflangTags({ kind: "post", id: p.slug, tgroup: p.tgroup, lang: p.lang, url: trn.postUrl(p), title: p.title }, SITE) + `<meta name="description" content="${esc(excerpt(p))}"><meta property="og:type" content="article"><meta property="og:title" content="${esc(p.title)}"><meta property="og:description" content="${esc(excerpt(p))}"><meta property="og:url" content="${SITE}/blog/${esc(p.slug)}">` + ld({ "@context": "https://schema.org", "@type": "BlogPosting", inLanguage: i18n.effectiveLang(p.lang), headline: p.title, datePublished: sched.when(p), dateModified: p.updated, description: excerpt(p), mainEntityOfPage: SITE + "/blog/" + p.slug, publisher: { "@type": "Organization", name: process.env.SITE_NAME || "VibePress" } }) });
  pub.get("/:slug", (req, res) => {
    const p = getLive(req.params.slug);                           // drafts and scheduled posts that are not due yet look like they do not exist
    if (!p) return res.status(404).send(page("Not found", "<p>That post was not found.</p>"));
    res.send(postPage(p));
  });

  /* ---------- admin (mounted behind login at /admin/blog) ---------- */
  const admin = express.Router();
  /* Who may touch which post. A post records its writer (author = the user's id). Administrators and editors work on every post; an AUTHOR sees and
     changes only their own. A post with no author (written before users existed, or imported) belongs to nobody, so only an editor or an
     administrator can change it. Without a signed-in person (old tests, tools) nothing is restricted. */
  const seesAll = req => !req.user || roles.can(req.user.role, "all_posts");
  const mine = (req, p) => seesAll(req) || !!(p && p.author && p.author === req.user.id);
  const deny = (req, res) => { res.locals.audit = { detail: "an author may change only their own posts" }; return res.status(403).send(page("Not allowed", `${h1("Not allowed")}<p class="err">You can change only the posts you wrote.</p><p><a href="/admin/blog/">&larr; Back to your posts</a></p>`, { head: CSS })); };
  const own = field => (req, res, next) => { const p = get(String((req.body || {})[field] || "")); return p && !mine(req, p) ? deny(req, res) : next(); };
  if (typeof admin.param === "function") admin.param("slug", (req, res, next, slug) => { const p = get(slug); return p && !mine(req, p) ? deny(req, res) : next(); });   // (a bare test router has no param())
  const byLine = (req, p) => seesAll(req) ? ` <span class="meta">${p.author ? "by " + esc(nameOf(p.author) || "a removed user") : "no author"}</span>` : "";
  const ZONES = sched.zoneList();
  const zoneOptions = sel => (ZONES.includes(sel) ? ZONES : [sel].concat(ZONES)).map(n => `<option value="${esc(n)}"${n === sel ? " selected" : ""}>${esc(n)}</option>`).join("");
  // "Goes live Tue, Dec 1, 2026, 2:30 PM PST (America/Los_Angeles, UTC-08:00) = 2026-12-01 22:30 UTC (in 3 hours)": the publish time with its time zone
  const timeLine = p => {
    const st = sched.stateOf(p), ms = sched.whenMs(p); if (st === "draft" || !ms) return "";
    const tz = sched.validZone(p.publishTz) ? p.publishTz : sched.serverZone(), label = p.status === "scheduled" ? (st === "scheduled" ? "Goes live " : "Went live on schedule ") : "Published ";
    return label + sched.describe(ms, tz) + (tz !== "UTC" ? " = " + sched.utcText(ms) : "") + (st === "scheduled" ? " (" + sched.until(ms) + ")" : "");
  };
  const STATE_LABEL = { draft: "Draft", scheduled: "Scheduled", published: "Published" }, STATE_COLOUR = { draft: "var(--yellow)", scheduled: "var(--blue)", published: "var(--green)" };

  const catBox = p => {                                            // category tick boxes (Admin > Categories); nothing is shown as a box when none exist yet
    const defs = cats.list(), have = new Set((Array.isArray(p.categories) ? p.categories : []).map(slugify));
    return defs.length ? `<fieldset class="sched" style="display:grid"><legend>Categories</legend><input type="hidden" name="cats_seen" value="1">${defs.map(c => `<label style="display:flex;gap:.5rem;align-items:center"><input type="checkbox" name="cat" value="${esc(c.slug)}" style="width:auto"${have.has(c.slug) ? " checked" : ""}> ${esc(c.title)}</label>`).join("")}<span class="meta">Up to 5. <a href="/admin/categories/">Edit the list of categories</a></span></fieldset>`
      : '<p class="meta">Categories: none yet. <a href="/admin/categories/">Add some</a> to group your posts (tags above stay as they are).</p>';
  };
  // Language and "translation of" (0.22.0): shown when the site has more than one language, or the post already carries one
  const langBox = (p, f) => {
    const cfg = i18n.config(); if (cfg.list.length < 2 && !p.lang && !p.tgroup) return "";
    const cur = f && f.lang !== undefined ? f.lang : (i18n.normalize(p.lang) || cfg.default), codes = cfg.list.map(l => l.code); if (!codes.includes(cur)) codes.push(cur);
    const opts = codes.map(c => `<option value="${esc(c)}"${c === cur ? " selected" : ""}>${esc(i18n.info(c).native)} (${esc(c)})</option>`).join("");
    const others = all().filter(x => x.slug !== p.slug).slice(0, 400).map(x => `<option value="${esc(x.slug)}">${esc(x.title)} [${esc(i18n.effectiveLang(x.lang))}]</option>`).join("");
    const mine = p.tgroup ? trn.everyone(p.tgroup).filter(x => !(x.kind === "post" && x.id === p.slug)) : [];
    const linked = mine.length ? `<ul class="meta">${mine.map(x => `<li lang="${esc(x.lang)}">${esc(i18n.info(x.lang).native)}: <a href="${x.kind === "post" ? "/admin/blog/edit/" + esc(x.id) : "/admin/pages/edit/" + esc(x.id)}">${esc(x.title)}</a> (${esc(x.state)})</li>`).join("")}</ul>` : '<p class="meta">No translations linked yet.</p>';
    return `<fieldset class="sched" style="display:grid"><legend>Language</legend><input type="hidden" name="lang_seen" value="1">
<label>Language of this post<select name="lang">${opts}</select></label>
<label>This post is a translation of<select name="translation_of"><option value="">(leave as it is)</option><option value="-">Not a translation of anything (stand alone)</option>${others}</select></label>
${linked}<span class="meta">Linked translations get hreflang tags, so search engines show each reader the right language, and appear in the language switcher. <a href="/admin/languages/">Site languages</a></span></fieldset>`;
  };
  /* Autosave (0.26.0): a private recovery copy of unsaved text, offered when it is newer than the saved post and different from it. */
  const userId = req => (req.user && req.user.id) || "admin";
  const autoOf = (req, slug) => autosave.read(userId(req), "post", slug || "new");
  const autoBanner = (req, p, f) => {
    if (f) return "";                                           // the form is shown again after a mistake: what was typed is already on screen
    const a = autoOf(req, p.slug); if (!a) return "";
    const same = String(a.title || "") === String(p.title || "") && String(a.body || "") === String(p.body || "") && String(a.tags || "") === (p.tags || []).join(", ");
    if (same || (p.slug && p.updated && a.savedAt <= Date.parse(p.updated))) return "";
    const at = new Date(a.savedAt).toISOString().slice(11, 16) + " UTC";
    return `<div class="box"><p><strong>Unsaved text found.</strong> A copy saved automatically at ${esc(at)} is newer than this post.</p><form class="inline" method="get" action="${p.slug ? "/admin/blog/edit/" + esc(p.slug) : "/admin/blog/new"}"><input type="hidden" name="restore" value="1"><button>Use the unsaved text</button></form> <form class="inline" method="post" action="/admin/blog/autosave/discard">${hidden(req)}<input type="hidden" name="slug" value="${esc(p.slug || "")}"><button class="danger">Throw it away</button></form></div>`;
  };
  const withAuto = (req, p) => {                                // ?restore=1: the editor opens with the recovered text (nothing is saved until Save is pressed)
    if (req.query.restore !== "1") return p;
    const a = autoOf(req, p.slug); if (!a) return p;
    return Object.assign({}, p, { title: String(a.title || p.title || ""), body: String(a.body || ""), tags: String(a.tags || "").split(",").map(t => t.trim()).filter(Boolean).slice(0, 10) });
  };
  // f = what the author typed, when the form is shown again after a mistake
  const editor = (req, p, err, f) => {
    const t = sched.parseInstant(p.publishAt), bad = sched.hasBadTime(p);
    const cur = f ? f.status : bad ? "scheduled" : sched.stateOf(p), zone = f ? f.tz : sched.validZone(p.publishTz) ? p.publishTz : "";
    const local = f ? f.local : p.status === "scheduled" && t !== null ? sched.fromUtc(t, zone || sched.serverZone()) : "";
    const opt = (v, l) => `<option value="${v}"${cur === v ? " selected" : ""}>${l}</option>`, line = p.slug ? timeLine(p) : "";
    return page(p.slug ? "Edit post" : "New post", `${h1(p.slug ? "Edit post" : "New post")}${err ? `<p class="err">${esc(err)}</p>` : ""}${line ? `<p class="meta">${esc(line)}</p>` : ""}${bad ? '<p class="err">This post is marked Scheduled but has no usable publish time, so it is not published. Pick a date and time below, or choose Draft or Published.</p>' : ""}
${autoBanner(req, p, f)}<form class="wide" method="post" action="/admin/blog/save" data-autosave="/admin/blog/autosave">${hidden(req)}<input type="hidden" name="oldSlug" value="${esc(p.slug || "")}"><input type="hidden" name="base" value="${esc(p.slug ? (f && f.base !== undefined ? f.base : p.updated || "") : "")}">
<label>Title<input name="title" value="${esc(p.title || "")}" required maxlength="140"></label>
<label>Slug (the web address; leave blank to build it from the title)<input name="slug" value="${esc(p.slug || "")}" maxlength="80"></label>
<label>Tags (comma separated)<input name="tags" value="${esc((p.tags || []).join(", "))}"></label>
${langBox(p, f)}
${catBox(p)}
<label>Status<select name="status" id="post-status">${opt("draft", "Draft (only you can see it)")}${opt("scheduled", "Scheduled (goes live by itself at the time below)")}${opt("published", "Published (live now)")}</select></label>
<fieldset class="sched" id="post-sched"><legend>Publish time (used when Status is Scheduled)</legend>
<label>Date and time<input type="datetime-local" name="publish_local" id="publish-local" value="${esc(local)}"></label>
<label>Time zone<select name="publish_tz" id="publish-tz"${zone ? "" : ' data-tz-auto="1"'}>${zoneOptions(zone || sched.serverZone())}</select></label>
<p class="meta">The post goes live at exactly that moment, with no restart and no extra step. It is stored as a UTC time and the time zone is only for showing and editing it. The sitemap and site search follow within about 5 minutes.${p.slug && sched.stateOf(p) === "published" ? " <strong>This post is live now:</strong> choosing Scheduled with a time in the future takes it offline until then." : ""}</p></fieldset>
${commentsOn() ? `<input type="hidden" name="comments_seen" value="1"><label style="display:flex;gap:.5rem;align-items:center"><input type="checkbox" name="comments" value="1" style="width:auto"${p.comments === false ? "" : " checked"}> Allow new comments on this post <span class="meta">(comments already approved stay visible)</span></label>` : ""}
<label>Post (Markdown)<textarea name="body" rows="18" required>${esc(p.body || "")}</textarea></label>${blocks.picker(esc)}<button>Save</button></form><p class="meta" id="autosave-note" aria-live="polite"></p><script src="/shared/admin-autosave.js"></script>
<p class="meta">Markdown cheatsheet: # Heading, **bold**, *italic*, [text](https://link), ![alt](https://image-url), - lists, \`code\`. Save, then use Preview from the list (only you can see it). Every save keeps the text it replaces: see ${p.slug ? `<a href="/admin/blog/history/${esc(p.slug)}">History</a>` : "History"} to compare or restore an earlier version${p.slug && !sched.isLive(p) ? ` or <a href="/admin/blog/share/${esc(p.slug)}">Share a private link</a> for a friend or editor` : ""}. <a href="/admin/images/" target="_blank">Upload or find images</a> to paste in.</p><script src="/shared/blog-schedule.js"></script>`, { head: CSS });
  };

  /* ---------- share a draft by secret link (Admin > Blog > Share) ---------- */
  const DAY_LABEL = { 1: "1 day", 3: "3 days", 7: "7 days", 14: "14 days", 30: "30 days" };
  const linkNote = p => { if (sched.isLive(p)) return ""; const st = preview.stateOf(p);
    return st === "active" ? `<span class="meta">Preview link until ${esc(sched.utcText(preview.expiresMs(p)))}</span>` : st === "expired" ? '<span class="meta">Preview link expired</span>' : ""; };
  const readRaw = slug => { try { return JSON.parse(fs.readFileSync(file(slug), "utf8")); } catch { return null; } };   // the file as it is on disk, with its history (the shared index leaves the history out)
  const writeRecord = (slug, rec) => { const f = file(slug), tmp = f + ".tmp";
    rec = Object.assign({}, rec); delete rec.historyCount; if (rec.history === undefined) { const cur = readRaw(slug); if (cur && cur.history !== undefined) rec.history = cur.history; }   // a rewrite never loses the history   // write a whole new file, then swap it in, so a crash never leaves half a post (".tmp" files are never read as posts or backed up)
    fs.writeFileSync(tmp, JSON.stringify(rec, null, 2), { mode: 0o600 }); fs.renameSync(tmp, f); idx.touch(slug); };
  const sharePage = (req, p, msg) => {
    const live = sched.isLive(p), st = preview.stateOf(p), url = st === "active" ? SITE_BASE + "/blog/preview/" + p.preview.token : "";
    const days = `<select name="days" aria-label="How long the link works">${preview.DAYS.map(d => `<option value="${d}"${d === preview.DEFAULT_DAYS ? " selected" : ""}>${DAY_LABEL[d]}</option>`).join("")}</select>`;
    const form = (action, inner) => `<form class="inline" method="post" action="/admin/blog/${action}">${hidden(req)}<input type="hidden" name="slug" value="${esc(p.slug)}">${inner}</form>`;
    let body;
    if (live) body = `<p class="note">This post is published, so anyone can read it at <a href="/blog/${esc(p.slug)}">/blog/${esc(p.slug)}</a>. A preview link is only for a post that is not live yet. An old preview link of a post that is now live just sends the visitor to the public post.</p>`;
    else if (st === "active") body = `<p>Anyone who has this link can read this post, without signing in, until it expires. It is not in the blog list, the RSS feed, the sitemap or the search.</p>
<p><input class="snip" id="pv-url" readonly value="${esc(url)}" size="60" style="max-width:100%"> <button type="button" data-copy-target="pv-url">Copy link</button></p>
<p class="meta">Works until ${esc(sched.describe(preview.expiresMs(p), "UTC"))} (${esc(sched.until(preview.expiresMs(p)))}).</p>
<h3 style="margin-top:2rem">Change it</h3><p class="meta">A new link replaces this one at once: the old address stops working.</p>
<div class="row">${form("share", days + ' <button>Make a new link</button>')}${form("share-revoke", '<button class="danger">Turn the link off now</button>')}</div>`;
    else body = `<p>${st === "expired" ? "The last preview link has expired." : "There is no preview link for this post yet."} Make one to let a friend or an editor read the post without signing in. It works only for this post and stops by itself when it expires.</p>
<div class="row">${form("share", "<label>Works for " + days + "</label> <button>Make a preview link</button>")}</div>`;
    return page("Share a preview", `${h1("Share a preview")}${msg ? `<p class="err">${esc(msg)}</p>` : ""}<p><strong>${esc(p.title)}</strong> <span class="meta">${esc(timeLine(p) || "Draft")}</span></p>${body}
<p class="meta">The page that people see says it is a preview, tells search engines not to list it, and the link is never put in a feed or a sitemap. Anyone you give the link to can pass it on, so turn it off when the review is done. <a href="/admin/blog/">&larr; Back to the posts</a></p><script src="/shared/admin-copy.js"></script>`, { head: CSS });
  };
  admin.get("/share/:slug", (req, res) => { const p = get(req.params.slug); p ? res.send(sharePage(req, p)) : res.redirect("/admin/blog/"); });
  admin.post("/share", verifyCsrf, own("slug"), (req, res) => {
    const p = get(String(req.body.slug || "")); if (!p) return res.redirect("/admin/blog/");
    if (sched.isLive(p)) return res.status(400).send(sharePage(req, p, "That post is already published, so it needs no preview link."));
    writeRecord(p.slug, Object.assign({}, readRaw(p.slug) || p, { preview: preview.make(req.body.days) }));      // a new token every time: the old link stops working
    res.redirect("/admin/blog/share/" + p.slug);
  });
  admin.post("/share-revoke", verifyCsrf, own("slug"), (req, res) => {
    const p = get(String(req.body.slug || "")); if (!p) return res.redirect("/admin/blog/");
    if (p.preview !== undefined) { const rec = Object.assign({}, readRaw(p.slug) || p); delete rec.preview; writeRecord(p.slug, rec); }
    res.redirect("/admin/blog/share/" + p.slug);
  });

  admin.get("/", (req, res) => res.send(page("Blog admin", `${h1("Blog")}<p><a class="btn" style="--c:var(--purple)" href="/admin/blog/new">New post</a> ${roles.can((req.user || { role: "admin" }).role, "structure") ? '<a href="/admin/categories/">Categories</a> ' : ""}<a href="/admin/">&larr; Dashboard</a></p>${all().filter(p => mine(req, p)).map(p => { const st = sched.hasBadTime(p) ? "scheduled" : sched.stateOf(p), line = timeLine(p); return `<div class="row"><strong>${esc(p.title)}</strong>${byLine(req, p)}${i18n.config().list.length > 1 ? `<span class="meta" lang="${esc(i18n.effectiveLang(p.lang))}">${esc(i18n.effectiveLang(p.lang))}${p.tgroup ? " &#8596;" : ""}</span>` : ""}<span class="badge" style="background:${STATE_COLOUR[st]}">${STATE_LABEL[st]}</span>${sched.hasBadTime(p) ? '<span class="err">no usable publish time: not published</span>' : ""}<span class="meta">${line ? esc(line) : date(p.updated)}</span>${linkNote(p)}<a href="/admin/blog/edit/${esc(p.slug)}">Edit</a><a href="/admin/blog/preview/${esc(p.slug)}">Preview</a><a href="/admin/blog/history/${esc(p.slug)}">History${p.historyCount ? " (" + p.historyCount + ")" : ""}</a>${st !== "published" ? `<a href="/admin/blog/share/${esc(p.slug)}">Share</a>` : ""}${st === "published" ? `<a href="/blog/${esc(p.slug)}">View</a>` : ""}<a href="/admin/blog/delete/${esc(p.slug)}">Delete</a></div>`; }).join("") || '<p class="note">No posts yet.</p>'}`, { head: CSS })));
  admin.get("/new", (req, res) => res.send(editor(req, withAuto(req, { status: "draft" }))));
  admin.get("/edit/:slug", (req, res) => { const p = get(req.params.slug); p ? res.send(editor(req, withAuto(req, p))) : res.redirect("/admin/blog/"); });
  admin.post("/autosave", verifyCsrf, (req, res) => {          // the editor sends the text every half minute; only the person who is writing can read it back
    const b = req.body || {}, old = get(String(b.oldSlug || ""));
    if (old && !mine(req, old)) return deny(req, res);
    const ok = autosave.save(userId(req), "post", old ? old.slug : "new", { title: String(b.title || "").slice(0, 140), body: String(b.body || "").slice(0, 200000), tags: String(b.tags || "").slice(0, 400), base: String(b.base || "").slice(0, 40) });
    res.status(ok ? 200 : 413).json({ ok, at: Date.now() });
  });
  admin.post("/autosave/discard", verifyCsrf, (req, res) => { const s = String(req.body.slug || ""), old = get(s); if (old && !mine(req, old)) return deny(req, res); autosave.clear(userId(req), "post", old ? old.slug : "new"); res.redirect(old ? "/admin/blog/edit/" + old.slug : "/admin/blog/new"); });
  admin.get("/preview/:slug", (req, res) => { const p = get(req.params.slug); p ? res.send(postPage(p, '<p class="note">Preview. Only you can see this page.</p>')) : res.redirect("/admin/blog/"); });
  /* ---------- earlier versions (Admin > Blog > History) ---------- */
  const screens = hist.screens({ page, h1, esc, hidden });
  const histOf = slug => { const raw = /^[a-z0-9-]+$/.test(slug) ? readRaw(slug) : null; return raw ? { raw, versions: hist.clean("post", raw.history) } : null; };
  const histBase = raw => ({ kind: "post", name: "post", title: raw.title, back: { href: "/admin/blog/", label: "Back to the posts" }, base: "/admin/blog/history/" + raw.slug, restore: "/admin/blog/history/restore", idField: "slug", idValue: raw.slug });
  admin.get("/history/:slug", (req, res) => { const h = histOf(req.params.slug); if (!h) return res.redirect("/admin/blog/");
    res.send(screens.list(req, Object.assign(histBase(h.raw), { versions: h.versions, msg: req.query.restored ? "Restored. The text it replaced is the newest version below." : req.query.gone ? "That version is no longer in the list." : "" }))); });
  admin.get("/history/:slug/:vid", (req, res) => { const h = histOf(req.params.slug); if (!h) return res.redirect("/admin/blog/");
    const e = hist.find("post", h.raw.history, req.params.vid); if (!e) return res.redirect("/admin/blog/history/" + h.raw.slug + "?gone=1");
    res.send(screens.compare(req, Object.assign(histBase(h.raw), { entry: e, current: h.raw, full: req.query.full === "1" }))); });
  admin.post("/history/restore", verifyCsrf, own("slug"), (req, res) => {
    const h = histOf(String(req.body.slug || "")); if (!h) return res.redirect("/admin/blog/");
    const e = hist.find("post", h.raw.history, req.body.vid); if (!e) return res.redirect("/admin/blog/history/" + h.raw.slug + "?gone=1");
    const next = Object.assign({}, h.raw, hist.fieldsOf("post", e), { updated: new Date(Date.now()).toISOString() });   // title and text only: address, status, schedule and tags stay
    const versions = hist.record("post", h.raw.history, h.raw, next, Date.now()); if (versions.length) next.history = versions; else delete next.history;
    writeRecord(h.raw.slug, next); res.redirect("/admin/blog/history/" + h.raw.slug + "?restored=1");
  });
  admin.get("/delete/:slug", (req, res) => { const p = get(req.params.slug); if (!p) return res.redirect("/admin/blog/");
    const nc = postEntries ? postEntries(p.slug) : 0; res.send(page("Delete post", `${h1("Delete this post?")}<p>${esc(p.title)}</p>${trash ? `<p class="note">It goes to the <a href="/admin/trash/">Trash</a> for ${trash.days()} day${trash.days() === 1 ? "" : "s"}. ${nc ? "Its " + nc + " comment" + (nc === 1 ? " stays" : "s stay") + " with it and come back if you restore it." : "You can restore it from there."}</p>` : nc ? `<p class="err">Its ${nc} comment${nc === 1 ? "" : "s"} will be deleted too.</p>` : ""}<form method="post" action="/admin/blog/delete">${hidden(req)}<input type="hidden" name="slug" value="${esc(p.slug)}"><button class="danger">${trash ? "Move it to the Trash" : "Yes, delete it"}</button></form><p><a href="/admin/blog/">Cancel</a></p>`, { head: CSS })); });
  admin.post("/delete", verifyCsrf, own("slug"), (req, res) => {
    const s = String(req.body.slug || ""), p = get(s);
    if (p) {
      if (trash) {                                              // 0.26.0: the post is moved to the Trash with its history; its comments stay until it is deleted for good
        trash.put("post", s, p.title, { by: req.user && req.user.id, author: p.author }, dir => trash.move(file(s), path.join(dir, "post.json")));
        idx.touch(s); if (onPostChange) onPostChange({ type: "trashed", from: s });
      } else { fs.unlinkSync(file(s)); idx.touch(s); if (onPostChange) onPostChange({ type: "deleted", from: s }); }
      autosave.clear(userId(req), "post", s);
    }
    res.redirect("/admin/blog/");
  });
  if (trash) trash.register("post", {
    restore(e, dir) {
      const slug = e.ref, src = path.join(dir, "post.json");
      if (!/^[a-z0-9-]{1,80}$/.test(slug) || !fs.existsSync(src)) return { ok: false, message: "The saved copy of this post is missing, so it cannot be restored." };
      if (get(slug) || fs.existsSync(file(slug))) return { ok: false, message: `Another post already uses the address "${slug}". Rename or delete that post first, then restore this one.` };
      trash.move(src, file(slug)); idx.touch(slug); if (onPostChange) onPostChange({ type: "restored", from: slug });
      return { ok: true };
    },
    purged(e) { if (!get(e.ref) && onPostChange) onPostChange({ type: "deleted", from: e.ref }); }   // now its comments go too
  });

  admin.post("/save", verifyCsrf, own("oldSlug"), (req, res) => {
    const b = req.body, old = get(String(b.oldSlug || ""));
    const title = String(b.title || "").trim().slice(0, 140), body = String(b.body || "").slice(0, 200000);
    const form = { base: String(b.base || "").slice(0, 40), status: ["draft", "scheduled", "published"].includes(b.status) ? b.status : "draft", local: String(b.publish_local || "").trim().slice(0, 16), tz: String(b.publish_tz || "").slice(0, 64), lang: b.lang_seen === "1" ? i18n.normalize(b.lang) || "" : undefined };
    const draft = { title, slug: slugify(b.slug || title) || "post-" + Date.now(), status: form.status, body,
      tags: String(b.tags || "").split(",").map(t => t.trim()).filter(Boolean).slice(0, 10), published: old ? old.published : null };
    if (old && old.author) draft.author = old.author; else if (!old && req.user) draft.author = req.user.id;   // the writer is set once, when the post is made; later edits by an editor keep it
    if (b.cats_seen === "1") {                                      // boxes were on screen: what is ticked is the answer (keys that no longer exist are carried over untouched)
      const defined = new Set(cats.list().map(c => c.slug)), want = [...new Set([].concat(b.cat === undefined ? [] : b.cat).map(slugify))].filter(k => defined.has(k)).slice(0, 5);
      const stale = ((old && old.categories) || []).filter(k => !defined.has(slugify(k)));
      if (want.length || stale.length) draft.categories = want.concat(stale);
    } else if (old && Array.isArray(old.categories) && old.categories.length) draft.categories = old.categories.slice();
    const again = msg => res.status(400).send(editor(req, draft, msg, form));
    if (old && form.base && old.updated && String(old.updated) !== form.base) {   // 0.26.0: someone saved this post after this form was opened
      const by = old.author && old.author !== (req.user && req.user.id) ? " by " + (nameOf(old.author) || "another person") : "";
      form.base = String(old.updated);                            // pressing Save again replaces their version (it stays in History)
      res.locals.audit = { detail: "save refused: the post changed after the form was opened" };
      return res.status(409).send(editor(req, draft, `This post was saved${by} at ${new Date(old.updated).toISOString().slice(0, 16).replace("T", " ")} UTC, after you opened it. Nothing of yours has been lost: your text is below and has not been saved yet. Press Save again to replace their version (it stays in History), or copy what you need first.`, form));
    }
    if (b.lang_seen === "1") {                                      // language and translation link (0.22.0)
      const cfg = i18n.config(), want = i18n.normalize(b.lang), keep = old && i18n.normalize(old.lang);
      if (!want) return again("Choose a language for this post.");
      if (!cfg.list.some(l => l.code === want) && want !== keep) return again("That is not one of the site's languages. Add it in Admin > Languages first.");
      draft.lang = want; if (old && old.tgroup) draft.tgroup = old.tgroup;
      const of = String(b.translation_of || "");
      if (of === "-") delete draft.tgroup;
      else if (of) {
        const t = get(of); if (!t || t.slug === (old && old.slug)) return again("The post you chose to link to was not found.");
        if (i18n.effectiveLang(t.lang) === want) return again("That post is also in " + i18n.info(want).native + ". A translation must be in a different language.");
        draft.tgroup = t.tgroup || trn.newGroup(); draft._link = t;
      }
      const clash = draft.tgroup && trn.everyone(draft.tgroup).find(x => !(x.kind === "post" && (x.id === (old && old.slug) || (draft._link && x.id === draft._link.slug))) && x.lang === want);
      if (clash) return again("Another translation in this group (" + clash.title + ") is already in " + i18n.info(want).native + ".");
    } else if (old) { if (old.lang) draft.lang = old.lang; if (old.tgroup) draft.tgroup = old.tgroup; }
    const link = draft._link; delete draft._link;
    if (!title || !body.trim()) return again("A title and some text are required.");
    if (draft.slug !== (old && old.slug) && get(draft.slug)) return again("That slug is already used by another post.");
    if (draft.slug !== (old && old.slug) && trash && trash.holdsPost(draft.slug)) return again("A deleted post with that address is in the Trash. Restore it or delete it for good first, or choose another slug.");
    const now = new Date(Date.now()).toISOString();               // the same clock the schedule check uses
    draft.updated = now;
    if (form.status === "scheduled") {                              // the time is stored as an exact UTC moment; the zone is kept for showing it again
      if (!form.local) return again("Choose the date and time for a scheduled post.");
      const r = sched.toUtc(form.local, form.tz); if (!r.ok) return again(r.error);
      if (r.ms > Date.now()) { draft.publishAt = new Date(r.ms).toISOString(); draft.publishTz = form.tz; }
      else if (old && old.status === "scheduled" && sched.parseInstant(old.publishAt) === r.ms) { draft.status = "published"; draft.published = new Date(r.ms).toISOString(); }   // saved again after it went live: the schedule is done
      else return again("That time has already passed (" + sched.describe(r.ms, form.tz) + "). Pick a later time, or set Status to Published to publish now.");
    }
    if (draft.status === "published" && !draft.published) draft.published = old && old.status === "scheduled" && sched.isLive(old) ? sched.when(old) : now;
    if (b.comments_seen === "1") { if (b.comments !== "1") draft.comments = false; } else if (old && old.comments === false) draft.comments = false;   // no checkbox on screen (plugin off): keep what the post had
    if (preview.keepOnSave(old, draft.status)) draft.preview = old.preview;                  // the secret link survives edits and renames; it is dropped when the post has been public
    const raw = old ? readRaw(old.slug) : null, versions = hist.record("post", raw && raw.history, raw, draft, Date.now());   // the text this save replaces goes into the post's history (same file)
    if (versions.length) draft.history = versions;
    fs.writeFileSync(file(draft.slug), JSON.stringify(draft, null, 2), { mode: 0o600 });
    idx.touch(draft.slug);
    autosave.clear(userId(req), "post", old ? old.slug : "new");        // the text is safe now: the recovery copy is not needed
    if (link && !link.tgroup) writeRecord(link.slug, Object.assign({}, readRaw(link.slug) || link, { tgroup: draft.tgroup }));   // the post it was linked to joins the group too
    if (old && old.slug !== draft.slug) { fs.unlinkSync(file(old.slug)); idx.touch(old.slug); if (onPostChange) onPostChange({ type: "renamed", from: old.slug, to: draft.slug }); }   // comments follow the new address
    res.redirect("/admin/blog/");
  });

  // Add-only import used by Admin > Content (content bundles). Never replaces a post: the file is created with the "wx" flag, which fails if it exists.
  const sha = o => require("crypto").createHash("sha256").update(JSON.stringify(o)).digest("hex");
  const hashOf = p => sha([p.title, p.body, p.tags || [], p.status].concat(Array.isArray(p.categories) && p.categories.length ? [p.categories] : []));   // categories join the fingerprint only when there are some, so bundles imported earlier can still be undone
  const importer = {
    max: 80, exists: slug => !!get(slug) || !!(trash && trash.holdsPost(slug)), titleOf: slug => { const p = get(slug); return p ? p.title : null; }, url: ref => "/blog/" + ref,
    add(it) {
      const now = new Date().toISOString(), published = it.status === "published", at = it.status === "scheduled" ? sched.parseInstant(it.publishAt) : null, waiting = at !== null && at > Date.now();   // "scheduled" only from the WordPress import; a time that has passed becomes a draft
      const rec = { title: String(it.title).trim().slice(0, 140), slug: String(it.slug), status: published ? "published" : waiting ? "scheduled" : "draft", body: String(it.body).slice(0, 200000), tags: (it.tags || []).slice(0, 10), published: published ? (it.published || now) : null, updated: now };
      const ck = Array.isArray(it.categories) ? [...new Set(it.categories.map(slugify).filter(Boolean))].slice(0, 5) : []; if (ck.length) rec.categories = ck;
      if (waiting) { rec.publishAt = new Date(at).toISOString(); rec.publishTz = "UTC"; }
      if (!/^[a-z0-9-]{1,80}$/.test(rec.slug)) return { ok: false, error: "That is not a usable address name." };
      if (!rec.title || !rec.body.trim()) return { ok: false, error: "A title and some text are required." };
      try { fs.writeFileSync(file(rec.slug), JSON.stringify(rec, null, 2), { mode: 0o600, flag: "wx" }); }
      catch (e) { return { ok: false, error: e.code === "EEXIST" ? "That address is already used by another post." : "The post could not be written." }; }
      idx.touch(rec.slug);
      return { ok: true, ref: rec.slug, hash: hashOf(rec), url: "/blog/" + rec.slug };
    },
    remove(ref, hash) { const p = get(ref); if (!p) return "missing"; if (hashOf(p) !== hash) return "changed"; fs.unlinkSync(file(ref)); idx.touch(ref); return "removed"; }
  };
  /* What a plugin with the posts:read permission may know about a post: only a live (public) one, and only these three things. */
  const postInfo = slug => { const p = getLive(slug); return p ? { slug: p.slug, title: p.title, comments: p.comments !== false, published: sched.whenMs(p) || 0 } : null; };
  const countBy = id => all().filter(p => p.author === id).length;   // posts written by this user (Admin > Users)
  const stampLang = code => { let n = 0; for (const p of all()) { if (p.lang) continue; const raw = readRaw(p.slug); if (!raw || raw.lang) continue; raw.lang = code; writeRecord(p.slug, raw); n++; } return n; };   // Admin > Languages: "mark posts that have no language as ..."
  return { pub, admin, importer, postInfo, countBy, stampLang };
};

/* Public read-only JSON API (Admin > API).
   VibePress writes plain, versioned JSON files into site/api/v1/ and Nginx serves them like any other file: posts, pages, sections and the search index.
   There is NO write API and no request ever reaches this program: the files are rebuilt in the background when something changes.

   What is published, and what never is:
   - posts: only those that are public right now (published, or scheduled and past their time). Drafts, scheduled posts that are not due and
     posts with a preview link only are never written, and a file is deleted when its post stops being public.
   - pages: only pages made in Admin > Pages that are published, in a section that exists, and not marked noindex.
   - sections: the list from Admin > Sections with what each section's page lists (build-index.js already leaves out projects marked hidden).
   - search: a filtered copy of /search-index.json (only while Site search is on). Anything marked hidden in a project's meta.json, anything noindex
     and anything under "Left out of search" is not in it.
   Fields are ALLOW-LISTED: a post's author, preview token, comment switch, revision history and any field added later are never copied.
   Files hold clean HTML (same rules as the site: no scripts, styles, forms, frames or event handlers) with addresses made absolute.

   Layout (v1; fields are only ever added inside v1, never renamed or removed):
     index.json  posts.json  posts-2.json ...  post/<slug>.json  pages.json  pages-2.json ...  page/<section>/<slug>.json (top level: section "root")
     sections.json  section/<slug>.json  search.json (only while Site search is on)
   Off until the owner turns it on. Files are only ever replaced or removed when index.json says VibePress wrote them. */
const fs = require("fs"), path = require("path"), crypto = require("crypto"), express = require("express");
const { marked } = require("marked"), sanitizeHtml = require("sanitize-html");
const store = require("./store"), UI = require("./ui"), brand = require("./brand"), postindex = require("./postindex"), categories = require("./categories"), blocks = require("./blocks"), searchcfg = require("./searchconfig");
const { inside } = require("./safepath"), pf = require("./postfields"), authors = require("./authors");

const GEN = "VibePress JSON API", VERSION = "1", DIRNAME = "v1", PER_PAGE = 50;
const L = { posts: 20000, pages: 5000, searchDocs: 50000, filesBeforeWarn: 30000, tags: 20, tagLen: 60, excerpt: 180 };
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
const NOINDEX = /<meta[^>]+name=["']robots["'][^>]*content=["'][^"']*noindex|<meta[^>]+content=["'][^"']*noindex[^"']*["'][^>]*name=["']robots["']/i;
const NON_TEXT = ["script", "style", "textarea", "option", "noscript", "template"];
const sha1 = s => crypto.createHash("sha1").update(s).digest("hex");
const clip = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const unesc = s => String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0*39;/g, "'").replace(/&#x27;/gi, "'").replace(/&nbsp;/g, " ").replace(/&#(\d{1,6});/g, (m, n) => { try { return String.fromCodePoint(+n); } catch { return " "; } }).replace(/&amp;/g, "&");
const decode = s => { try { return decodeURIComponent(s); } catch { return s; } };

module.exports = ({ page, h1, esc, hidden, verifyCsrf, SITE_URL }) => {
  const SITE = () => process.env.SITE_DIR || "/var/www/vibepress/site";
  const API_ROOT = () => path.join(SITE(), "api"), OUT = () => path.join(API_ROOT(), DIRNAME);
  const BASE = () => SITE_URL + "/api/" + DIRNAME;
  const pidx = () => postindex.forDir(postindex.postsDir());
  const config = () => { const r = store.read("api.json", {}); return { enabled: !!r && r.enabled === true }; };
  const status = () => store.read("api-status.json", null);
  const abs = u => typeof u === "string" && u.startsWith("/") && !u.startsWith("//") ? SITE_URL + u : u;

  /* ---- cleaning HTML: the site's own allow-list, plus absolute addresses so a front end on another website can use the pictures and links ---- */
  const cleanHtml = (html, extraTags) => sanitizeHtml(String(html || ""), {
    allowedTags: sanitizeHtml.defaults.allowedTags.concat(["img", "h1", "h2"], extraTags || []),
    allowedAttributes: { a: ["href", "title", "rel"], img: ["src", "alt", "title", "width", "height", "loading"], td: ["colspan", "rowspan"], th: ["colspan", "rowspan"] },
    allowedSchemes: ["http", "https", "mailto"], allowProtocolRelative: false, nonTextTags: NON_TEXT,
    transformTags: {
      a: (tagName, attribs) => ({ tagName, attribs: Object.assign({}, attribs, attribs.href ? { href: abs(attribs.href) } : {}, { rel: "noopener" }) }),
      img: (tagName, attribs) => ({ tagName, attribs: Object.assign({}, attribs, attribs.src ? { src: abs(attribs.src) } : {}, { loading: "lazy" }) })
    } });
  const mdHtml = md => cleanHtml(blocks.markdown(String(md || "").slice(0, 2000000)));   // reusable blocks are part of the text
  const bodyOf = h => { const m = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(h); return (m ? m[1] : h.replace(/^[\s\S]*?<\/head>/i, "")).replace(/<div[^>]+id=["']tds-(header|footer)["'][^>]*>\s*<\/div>/gi, ""); };
  const pageHtml = p => p.kind === "text" ? mdHtml(p.content) : cleanHtml(bodyOf(blocks.html(String(p.content || "").slice(0, 2000000))));
  const plain = html => unesc(sanitizeHtml(String(html || "").replace(/</g, " <"), { allowedTags: [], allowedAttributes: {}, nonTextTags: NON_TEXT })).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  const firstImage = html => { const m = /<img[^>]+src="([^"]+)"/i.exec(html); return m ? unesc(m[1]) : null; };

  /* ---- what is hidden: a project folder (or loose file) whose meta.json says hidden; build-index.js leaves these out of the section lists ---- */
  const metaHidden = f => { try { const j = JSON.parse(fs.readFileSync(f, "utf8")); return !!(j && j.hidden); } catch { return false; } };
  const hiddenSet = () => {
    const exact = new Set(), prefix = [];
    for (const s of brand.sections()) {
      const base = path.join(SITE(), s.slug); let list; try { list = fs.readdirSync(base, { withFileTypes: true }); } catch { continue; }
      for (const e of list) {
        if (e.name.startsWith(".") || e.isSymbolicLink()) continue;
        if (e.isDirectory()) { if (metaHidden(path.join(base, e.name, "meta.json"))) prefix.push("/" + s.slug + "/" + e.name + "/"); }
        else if (/\.html?$/i.test(e.name) && metaHidden(path.join(base, e.name.replace(/\.html?$/i, ".meta.json")))) exact.add("/" + s.slug + "/" + e.name);
      }
    }
    return { exact, prefix };
  };
  const isHidden = (hs, u) => { const d = decode(u); return hs.exact.has(d) || hs.prefix.some(p => d.startsWith(p)); };

  /* ---- records -> JSON documents ---- */
  const secList = () => brand.sections();
  const sectionDir = p => p.section === "root" ? "" : (secList().some(x => x.slug === p.section) ? p.section : undefined);   // undefined: the section was taken out of the list
  const pageOk = p => p && typeof p === "object" && p.status === "published" && p.title && /^[a-z0-9-]{1,60}$/.test(String(p.slug)) && sectionDir(p) !== undefined
    && p.noindex !== true && !(p.kind === "html" && NOINDEX.test(String(p.content || "")));

  const postParts = p => postindex.memo(p, "jsonapi1:" + SITE_URL, () => { const html = mdHtml(p.body); return { html, text: plain(html), image: firstImage(html) }; });
  const postSummary = (p, defs) => {
    const parts = postParts(p), when = postindex.when(p);
    return Object.assign({ slug: p.slug, title: clip(p.title, 200), url: SITE_URL + "/blog/" + p.slug, api: BASE() + "/post/" + p.slug + ".json", published: when || null, updated: p.updated || null,
      excerpt: parts.text.slice(0, L.excerpt), image: parts.image,
      tags: (Array.isArray(p.tags) ? p.tags : []).map(t => clip(t, L.tagLen)).filter(Boolean).slice(0, L.tags),
      categories: categories.forPost(p, defs).map(c => ({ slug: c.slug, title: c.title, url: SITE_URL + "/blog/category/" + c.slug })) }, postExtra(p));
  };
  /* 0.28.0 additions to a post document (all optional except readingMinutes): the search and sharing fields, featured, series and a public author */
  const postExtra = p => {
    const o = { readingMinutes: pf.readingMinutes(postParts(p).html) }, s = pf.pick(p, SITE_URL), se = pf.pickSeries(p), au = p.author ? authors.publicById(p.author) : null;
    if (Object.keys(s).length) o.seo = { title: s.seoTitle || null, description: s.seoDesc || null, image: s.ogImage ? SITE_URL + s.ogImage : null, canonical: s.canonical || null, noindex: s.noindex === true };
    if (p.featured === true) o.featured = true;
    if (se.series) o.series = { name: se.series, order: se.seriesOrder === undefined ? null : se.seriesOrder };
    if (au) o.author = { name: au.name, handle: au.handle, url: SITE_URL + au.url };
    return o;
  };
  const postFull = (p, defs) => Object.assign({ apiVersion: VERSION }, postSummary(p, defs), { html: postParts(p).html, text: postParts(p).text });

  const pageUrlPath = p => "/" + (sectionDir(p) ? sectionDir(p) + "/" : "") + p.slug + "/";
  const pageSummary = p => ({ section: p.section, slug: p.slug, title: clip(p.title, 200), url: SITE_URL + pageUrlPath(p), api: BASE() + "/page/" + p.section + "/" + p.slug + ".json", description: clip(p.description, 200), updated: p.updated || null });
  const pageFull = p => { const html = pageHtml(p); return Object.assign({ apiVersion: VERSION }, pageSummary(p), { created: p.created || null, html, text: plain(html) }); };

  const readJson = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
  const sectionDoc = (s, pagesOf, hs) => {
    const pj = readJson(path.join(SITE(), s.slug, "projects.json")), items = ((pj && pj.items) || []).filter(i => i && typeof i.href === "string" && !isHidden(hs, i.href))
      .map(i => ({ title: clip(i.title, 200), description: clip(i.description, 300), icon: clip(i.icon, 16), url: abs(i.href), updated: i.updated || null }));
    return { slug: s.slug, title: s.title, intro: s.intro, image: abs(s.image), layout: (pj && pj.layout) || s.layout || "grid", url: SITE_URL + "/" + s.slug + "/", api: BASE() + "/section/" + s.slug + ".json", itemCount: items.length, items, pages: pagesOf.map(pageSummary) };
  };

  const listFiles = (name, kind, items, files) => {                  // posts.json, posts-2.json ...; each file says where the others are
    const pages = Math.max(1, Math.ceil(items.length / PER_PAGE)), file = n => name + (n === 1 ? "" : "-" + n) + ".json", url = n => BASE() + "/" + file(n);
    for (let n = 1; n <= pages; n++) {
      files.set(file(n), JSON.stringify({ apiVersion: VERSION, kind, total: items.length, page: n, pages, pageSize: PER_PAGE, first: url(1), prev: n > 1 ? url(n - 1) : null, next: n < pages ? url(n + 1) : null, last: url(pages), items: items.slice((n - 1) * PER_PAGE, n * PER_PAGE) }));
    }
    return pages;
  };

  /* ---- the search copy ---- */
  const searchDoc = (hs, st) => {
    const cfg = searchcfg.read(store.read("search.json", {}), secList().map(x => ({ slug: x.slug, title: x.title })));
    if (!cfg.enabled) return { off: "Site search is off (Admin > Search), so there is no search file." };
    const raw = readJson(path.join(SITE(), "search-index.json"));
    if (!raw || raw.generator !== "VibePress search" || !Array.isArray(raw.docs)) return { off: "The search index has not been built yet. It is added here as soon as it exists." };
    const hiddenPages = new Set(store.read("pages.json", []).filter(p => p && !pageOk(p)).map(p => "/" + (p.section === "root" ? "" : p.section + "/") + p.slug + "/"));   // a draft or noindex page is not in the site's own index either, but never trust that alone
    const docs = []; let dropped = 0;
    for (const d of raw.docs) {
      if (!d || typeof d.u !== "string" || !d.u.startsWith("/") || d.u.startsWith("//")) { dropped++; continue; }
      if (isHidden(hs, d.u) || hiddenPages.has(searchcfg.norm(d.u) + "/") || hiddenPages.has(d.u) || searchcfg.same(cfg.exclude, d.u)) { dropped++; continue; }
      if (docs.length >= L.searchDocs) { dropped++; continue; }
      const o = { url: SITE_URL + d.u, title: clip(d.t, 150), kind: ["page", "post", "app", "pdf"].includes(d.k) ? d.k : "page", description: clip(d.d, 200), text: String(d.x || "") };
      if (d.k === "pdf" && Number.isFinite(d.n)) o.pdfPages = d.n;
      docs.push(o);
    }
    return { doc: { apiVersion: VERSION, kind: "search", generator: GEN, indexBuilt: raw.built || null, count: docs.length, docs }, count: docs.length, dropped };
  };

  /* ---- one full build: everything in memory first, then only changed files are written ---- */
  const built = new Map();                                            // relative name -> hash of what this process last wrote (so an unchanged file is not rewritten)
  const makeAll = async () => {
    const files = new Map(), notes = [], defs = categories.list(), hs = hiddenSet(); let tick = 0;
    const breathe = async () => { if (++tick % 40 === 0) await new Promise(r => setImmediate(r)); };
    const secs = secList(), allPages = store.read("pages.json", []).filter(pageOk);
    // posts
    let live = pidx().live().filter(p => p && p.noindex !== true && /^[a-z0-9-]+$/.test(String(p.slug)) && SLUG.test(String(p.slug)) && p.title); const livePosts = live.length;
    if (live.length > L.posts) { notes.push(`There are ${live.length} public posts; only the newest ${L.posts} are in the API.`); live = live.slice(0, L.posts); }
    const postItems = [];
    for (const p of live) { await breathe(); postItems.push(postSummary(p, defs)); files.set("post/" + p.slug + ".json", JSON.stringify(postFull(p, defs))); }
    const postPages = listFiles("posts", "posts", postItems, files);
    // pages
    let pg = allPages.slice().sort((a, b) => String(b.updated || "").localeCompare(String(a.updated || "")) || (a.section + "/" + a.slug < b.section + "/" + b.slug ? -1 : 1));
    if (pg.length > L.pages) { notes.push(`There are ${pg.length} published pages; only the ${L.pages} most recently changed are in the API.`); pg = pg.slice(0, L.pages); }
    const pageItems = [];
    for (const p of pg) { await breathe(); pageItems.push(pageSummary(p)); files.set("page/" + p.section + "/" + p.slug + ".json", JSON.stringify(pageFull(p))); }
    const pagePages = listFiles("pages", "pages", pageItems, files);
    // sections
    const secItems = secs.map(s => { const d = sectionDoc(s, pg.filter(p => p.section === s.slug), hs); files.set("section/" + s.slug + ".json", JSON.stringify(Object.assign({ apiVersion: VERSION }, d)));
      return { slug: d.slug, title: d.title, intro: d.intro, image: d.image, layout: d.layout, url: d.url, api: d.api, itemCount: d.itemCount }; });
    files.set("sections.json", JSON.stringify({ apiVersion: VERSION, kind: "sections", total: secItems.length, items: secItems }));
    // search
    const sr = searchDoc(hs); let searchCount = null;
    if (sr.doc) { files.set("search.json", JSON.stringify(sr.doc)); searchCount = sr.count; } else notes.push(sr.off);
    // the front door
    const b = BASE();
    files.set("index.json", JSON.stringify({ apiVersion: VERSION, generator: GEN, generated: new Date().toISOString(),
      site: { name: brand.name, tagline: brand.tagline || "", url: SITE_URL },
      counts: { posts: postItems.length, pages: pageItems.length, sections: secItems.length, search: searchCount },
      endpoints: { posts: b + "/posts.json", pages: b + "/pages.json", sections: b + "/sections.json", search: sr.doc ? b + "/search.json" : null },
      templates: { post: b + "/post/{slug}.json", page: b + "/page/{section}/{slug}.json", section: b + "/section/{slug}.json" },
      pageSize: PER_PAGE, note: "Read-only. Only public content is published here. Fields are added inside this version, never renamed or removed." }, null, 0));
    return { files, notes, counts: { posts: postItems.length, pages: pageItems.length, sections: secItems.length, search: searchCount }, listPages: { posts: postPages, pages: pagePages }, livePosts };
  };

  const sweep = (dir, keep, root) => {                                // deletes the .json (and leftover .tmp) files this build did not make, then empty folders
    let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
    let removed = 0;
    for (const e of list) {
      const full = path.join(dir, e.name), rel = path.relative(root, full).split(path.sep).join("/");
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) { removed += sweep(full, keep, root); try { fs.rmdirSync(full); } catch { /* not empty: something else is in it */ } }
      else if (/\.(json|tmp)$/.test(e.name) && !keep.has(rel)) { try { fs.unlinkSync(full); removed++; built.delete(rel); } catch { /* retried next time */ } }
    }
    return removed;
  };
  const owner = () => {                                               // "ours", "empty", or "foreign": a folder somebody else made is never touched
    const f = path.join(OUT(), "index.json");
    try { const j = JSON.parse(fs.readFileSync(f, "utf8")); return j && j.generator === GEN ? "ours" : "foreign"; }
    catch (e) { if (e.code !== "ENOENT") return "foreign"; try { return fs.readdirSync(OUT()).length ? "foreign" : "empty"; } catch { return "empty"; } }
  };
  const removeOurs = () => {
    if (owner() === "ours") { try { fs.rmSync(OUT(), { recursive: true, force: true }); } catch (e) { console.error("api: " + e.message); } built.clear(); }
    try { fs.rmdirSync(API_ROOT()); } catch { /* not empty, or not there */ }
  };
  const writeAll = files => {
    fs.mkdirSync(OUT(), { recursive: true }); let wrote = 0, bytes = 0;
    const order = [...files.keys()].filter(k => k !== "index.json").concat("index.json");   // index.json last: it is the marker that the set is complete
    for (const rel of order) {
      const text = files.get(rel), h = sha1(text); bytes += Buffer.byteLength(text);
      if (built.get(rel) === h) continue;
      const f = inside(OUT(), rel); let same = false;
      if (!built.has(rel)) { try { same = fs.readFileSync(f, "utf8") === text; } catch { /* new file */ } }
      if (!same) { fs.mkdirSync(path.dirname(f), { recursive: true }); const t = f + ".tmp"; fs.writeFileSync(t, text); fs.renameSync(t, f); wrote++; }
      built.set(rel, h);
    }
    return { wrote, bytes, removed: sweep(OUT(), new Set(files.keys()), OUT()) };
  };

  /* ---- a fingerprint of everything the files are made from, so nothing is rebuilt when nothing changed ---- */
  const sig = f => { try { const s = fs.statSync(f); return s.size + ":" + s.mtimeMs; } catch { return "-"; } };
  const fingerprint = cfg => {
    const h = crypto.createHash("sha1"), put = s => h.update(String(s) + "\n"), hs = hiddenSet();
    put(JSON.stringify(cfg)); put(SITE_URL); put(brand.name + "|" + brand.tagline + "|" + JSON.stringify(secList())); put("blocks:" + blocks.version()); put("posts:" + pidx().fingerprint());
    for (const f of ["pages.json", "categories.json", "search.json"]) put(f + sig(store.file(f)));
    put("index:" + sig(path.join(SITE(), "search-index.json")));
    for (const s of secList()) put(s.slug + sig(path.join(SITE(), s.slug, "projects.json")));
    put(JSON.stringify([[...hs.exact].sort(), hs.prefix.sort()]));
    return h.digest("hex");
  };

  let busy = null, again = false, offDone = false;
  const rebuild = async force => {
    if (busy) { again = true; return busy; }
    busy = (async () => {
      const cfg = config(), st = status();
      if (!cfg.enabled) { if (!offDone || force) { removeOurs(); offDone = true; } if (st) store.write("api-status.json", null); return null; }
      offDone = false;
      const own = owner();
      if (own === "foreign") { const s = { blocked: true, built: null, notes: [], at: new Date().toISOString() }; store.write("api-status.json", s); return s; }
      const fp = fingerprint(cfg);
      if (!force && st && !st.blocked && st.fp === fp && own === "ours") return st;
      const r = await makeAll(), w = writeAll(r.files);
      const out = { built: new Date().toISOString(), counts: r.counts, files: r.files.size, bytes: w.bytes, wrote: w.wrote, removed: w.removed, notes: r.notes, fp };
      if (r.files.size > L.filesBeforeWarn) out.notes.push("There are more than " + L.filesBeforeWarn + " files in the API folder; that is a lot for a small server to keep in step.");
      store.write("api-status.json", out); return out;
    })().catch(e => { console.error("api: " + e.message); return null; }).finally(() => { busy = null; if (again) { again = false; setTimeout(() => rebuild().catch(() => {}), 50).unref(); } });
    return busy;
  };
  let timer = null;
  const soon = () => { if (!config().enabled || timer) return; timer = setTimeout(() => { timer = null; rebuild().catch(() => {}); }, 3000); timer.unref(); };   // a save in the admin reaches the files within seconds
  const start = () => { try { pidx().onTouch(soon); } catch { /* no posts folder yet */ } rebuild().catch(() => {}); setInterval(() => rebuild().catch(() => {}), 60e3).unref(); };

  /* ---- Admin > API ---- */
  const sz = n => n < 1048576 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / 1048576).toFixed(1) + " MB";
  const view = (req, msg, ok) => {
    const c = config(), st = status(), b = BASE();
    const row = (label, file, note) => `<div class="row"><strong style="min-width:8rem">${esc(label)}</strong><a href="/api/${DIRNAME}/${esc(file)}" target="_blank"><code>${esc(b + "/" + file)}</code></a><span class="meta">${esc(note)}</span></div>`;
    return page("API", `${h1("JSON API")}<p><a href="/admin/">&larr; Dashboard</a></p>
${msg ? `<p class="err">${esc(msg)}</p>` : ""}${ok ? `<p class="note" style="margin-top:0">${esc(ok)}</p>` : ""}
<p class="meta">A public, <strong>read-only</strong> copy of your posts, pages, sections and search index as JSON files, so another website or an app can use your content. There is no way to change anything through it, and nothing here asks your server a question: the files are plain files that Nginx hands out. Only content that is public on your site is in them: <strong>drafts, scheduled posts that are not due yet, pages that are not published, pages marked noindex and projects marked hidden never are</strong>. It is <strong>off</strong> until you turn it on.</p>
<form class="wide" method="post" action="/admin/api/save">${hidden(req)}
<label>Public JSON API<select name="enabled"><option value="0"${c.enabled ? "" : " selected"}>Off</option><option value="1"${c.enabled ? " selected" : ""}>On: publish the files</option></select></label>
<button>Save</button></form>
${c.enabled ? (st && st.blocked ? `<p class="err">A folder that VibePress did not make already exists at <code>site/api/${DIRNAME}/</code>, so nothing was written. Rename or remove it on the server, then press the button below.</p>`
  : st && st.built ? `<h2 class="cat">The files</h2><p>Built ${esc(new Date(st.built).toLocaleString("en-US"))}: <strong>${st.counts.posts}</strong> posts, <strong>${st.counts.pages}</strong> pages, <strong>${st.counts.sections}</strong> sections${st.counts.search === null ? ", no search file" : `, <strong>${st.counts.search}</strong> search entries`}. ${st.files} files, ${esc(sz(st.bytes))}.</p>
${(st.notes || []).map(n => `<p class="meta">${esc(n)}</p>`).join("")}
${row("Start here", "index.json", "version, counts and where everything is")}${row("Posts", "posts.json", "newest first, " + PER_PAGE + " to a page; one post: post/<slug>.json")}${row("Pages", "pages.json", "pages made in Admin > Pages")}${row("Sections", "sections.json", "Games, 3D Things, Tools and your own")}${st.counts.search === null ? "" : row("Search", "search.json", "titles and text, for searching in the browser")}`
  : '<p class="meta">Being built. Reload this page in a moment.</p>') : '<p class="meta">The API is off, so no files are kept. Turning it on builds them.</p>'}
<form class="inline" method="post" action="/admin/api/rebuild">${hidden(req)}<button${c.enabled ? "" : " disabled"}>Rebuild the files now</button></form> <span class="meta">They also refresh by themselves: within seconds of saving or deleting a post, and within a minute of other changes.</span>
<h2 class="cat">Good to know</h2>
<p class="meta">Version <code>${DIRNAME}</code>: new fields may be added, but none is renamed or removed; a breaking change would arrive as <code>v2</code> beside it. Your Nginx hands the files out with a 5-minute cache and lets other websites read them (CORS) once the update has put the VibePress Nginx include in place; without that they are still served, just with the server's default headers. Turning the API off deletes only files VibePress wrote. The full description is in the <code>Documentation/json-api.html</code> page of the VibePress package.</p>`, { head: UI });
  };
  const admin = express.Router();
  admin.get("/", (req, res) => res.send(view(req, "", req.query.done ? (config().enabled ? "Saved. The files are being built; this page shows them once they are ready." : "Saved. The API is off and its files were removed.") : req.query.rebuilt ? "The files were rebuilt." : "")));
  admin.post("/save", verifyCsrf, async (req, res) => {
    store.write("api.json", { enabled: req.body && req.body.enabled === "1" }); store.write("api-status.json", null); offDone = false;
    rebuild(true).catch(() => {}); res.redirect("/admin/api/?done=1");
  });
  admin.post("/rebuild", verifyCsrf, async (req, res) => { await rebuild(true); res.redirect("/admin/api/?rebuilt=1"); });
  return { admin, start, rebuild, soon, config, status, makeAll, cleanHtml, mdHtml, pageHtml };
};
module.exports.limits = L; module.exports.GEN = GEN; module.exports.VERSION = VERSION; module.exports.PER_PAGE = PER_PAGE;

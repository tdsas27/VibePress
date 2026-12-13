/* Link check and content health (Admin > SEO > Link check). A background job that reads your OWN published content and reports
     - internal links that lead nowhere, with the page each one is on,
     - links to other websites that are dead (checked politely: one request at a time per website, spaced out, short time limits,
       answers remembered for days, a failure must happen twice before it is called broken),
     - pages that no other page, menu or footer links to (orphans).
   The results appear in the SEO page's health list and in full on Admin > SEO > Link check (/admin/site/links).
   Off until the owner turns it on. Checking other websites is a second, separate switch (it sends requests from this server).
   Internal links are checked WITHOUT any web request: against the site folder, the post/app/link lists, the redirect rules and the blog's own routes. */
const fs = require("fs"), path = require("path"), crypto = require("crypto"), express = require("express");
const { marked } = require("marked");
const store = require("./store"), UI = require("./ui"), brand = require("./brand"), brandfile = require("./brandfile"), postindex = require("./postindex"), blocks = require("./blocks");
const U = require("./linkutil"), safefetch = require("./safefetch"), { inside } = require("./safepath");

const num = (name, d) => { const n = Number(process.env[name]); return process.env[name] !== undefined && process.env[name] !== "" && isFinite(n) && n >= 0 ? n : d; };
const L = { files: 5000, depth: 8, htmlBytes: 2 * 1048576, results: 500, sourcesPer: 10, cache: 10000 };
const SKIP_TOP = new Set(["shared", "scripts", "x", "uploads", "downloads", "search", "signpost", ".well-known", "node_modules", "api"]);
const SKIP_FILES = new Set(["404.html", "search-index.json"]);
const HOUR = 3600e3, DAY = 864e5, RETRY_MS = DAY, STRIKE_GAP = 6 * HOUR;
const VERSION = (() => { try { return require("./package.json").version; } catch { return "0"; } })();

module.exports = ({ page, h1, esc, hidden, verifyCsrf, SITE_URL, probe, probeOptions }) => {
  const SITE = () => process.env.SITE_DIR || "/var/www/vibepress/site";
  const ADMIN = () => String(process.env.ADMIN_PATH || "admin").replace(/^\/+|\/+$/g, "");
  const siteHost = (() => { try { return new URL(SITE_URL).hostname; } catch { return ""; } })();
  const UA = `VibePress-LinkCheck/${VERSION} (+${SITE_URL}; checks the links on its own website)`;
  const doProbe = probe || ((u, o) => safefetch.probe(u, Object.assign({ userAgent: UA }, probeOptions || {}, o)));
  const config = () => U.read(store.read("linkcheck.json", {}));
  const results = () => { const r = store.read("linkcheck-results.json", null); return r && r.v === 1 ? r : null; };
  let busy = null, state = null, again = false;

  /* ---------- reading the site ---------- */
  const clip = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
  const urlOfFile = rel => rel === "index.html" ? "/" : /(^|[\\/])index\.html?$/i.test(rel) ? "/" + path.dirname(rel).split(path.sep).map(encodeURIComponent).join("/") + "/" : "/" + rel.split(path.sep).map(encodeURIComponent).join("/");
  const walk = () => {
    const files = []; let count = 0, capped = false;
    const go = (dir, depth, top) => {
      let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of list) {
        if (++count > L.files * 4) { capped = true; return; }
        if (e.isSymbolicLink() || e.name.startsWith(".")) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { if (!top && SKIP_TOP.has(e.name)) continue; if (depth < L.depth) go(full, depth + 1, top || e.name); continue; }
        if (!e.isFile() || !/\.html?$/i.test(e.name) || (!top && SKIP_FILES.has(e.name))) continue;
        let st; try { st = fs.statSync(full); } catch { continue; }
        if (files.length >= L.files) { capped = true; return; }
        files.push({ full, rel: path.relative(SITE(), full), size: st.size, mtime: Math.floor(st.mtimeMs) });
      }
    };
    go(SITE(), 0, null); return { files, capped };
  };
  const fingerprint = (w, cfg) => {
    const h = crypto.createHash("sha1"), put = s => h.update(String(s) + "\n");
    put(JSON.stringify(cfg)); put(brand.name);
    for (const f of ["pages.json", "apps.json", "links.json", "redirects.json", "footer.json", "categories.json"]) { try { const s = fs.statSync(store.file(f)); put(f + s.size + ":" + s.mtimeMs); } catch { put(f + "-"); } }
    try { const s = fs.statSync(brandfile.file()); put("brand" + s.size + ":" + s.mtimeMs); } catch { put("brand-"); }
    put("blocks:" + blocks.version()); try { put("posts:" + postindex.forDir(postindex.postsDir()).fingerprint()); } catch { put("posts-"); }
    for (const x of w.files) put(x.rel + x.size + ":" + x.mtime);
    return h.digest("hex");
  };
  const readJson = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };

  /* ---------- does an internal address lead somewhere? ---------- */
  const makeResolver = () => {
    const S = SITE(), idx = postindex.forDir(postindex.postsDir());
    const live = new Set(idx.live().map(p => p.slug)), all = new Set(idx.all().map(p => p.slug));
    const cats = require("./categories"), apps = store.read("apps.json", []), linkList = store.read("links.json", []);
    const appSlugs = new Set(apps.map(a => a.slug)), goSlugs = new Set(linkList.map(l => l.slug));
    const dl = new Set(); for (const a of apps) for (const r of a.releases || []) for (const f of r.files || []) dl.add(f.id);
    const rd = new Map(); for (const r of (store.read("redirects.json", {}).rules || [])) { if (!r || typeof r.from !== "string" || typeof r.to !== "string") continue; rd.set(U.canon(r.from), r.to); }
    const tagHas = t => { try { return idx.tag(postindex.slugify(t)).length > 0; } catch { return false; } };
    const staticOk = (segs, dirOnly) => {
      let f; try { f = inside(S, ...segs); } catch { return { ok: false, why: "not a usable address" }; }
      if (segs[0] === "scripts") return { ok: false, why: "that folder is blocked, it is not public" };
      if (segs.length === 1 && segs[0] === "404.html") return { ok: false, why: "not a public page" };
      let st; try { st = fs.statSync(f); } catch { return { ok: false, why: "page not found" }; }
      if (st.isDirectory()) return fs.existsSync(path.join(f, "index.html")) ? { ok: true } : { ok: false, why: "that folder has no page in it (no index.html)" };
      return dirOnly ? { ok: false, why: "page not found" } : { ok: true };
    };
    const dyn = (segs, p) => {
      const a = segs[0], n = segs.length, no = why => ({ ok: false, why });
      if (a === ADMIN()) return { skip: true, why: "admin address" };
      if (a === "blog") {
        if (n === 1) return { ok: true };
        if (segs[1] === "preview") return { skip: true, why: "private preview link" };
        if (n === 2 && (segs[1] === "rss.xml" || segs[1] === "recent.json")) return { ok: true };
        if (segs[1] === "tag" && n === 3) return tagHas(segs[2]) ? { ok: true } : no("no post has that tag");
        if (segs[1] === "category" && (n === 3 || (n === 4 && segs[3] === "rss.xml"))) return /^[a-z0-9-]+$/.test(segs[2]) && cats.bySlug(segs[2]) ? { ok: true } : no("that category does not exist");
        if (n === 2) return live.has(segs[1]) ? { ok: true } : all.has(segs[1]) ? no("that post is not published (draft, or scheduled for later)") : no("post not found");
        return no("page not found");
      }
      if (a === "apps") return n === 1 || (n === 2 && appSlugs.has(segs[1])) ? { ok: true } : no("app not found");
      if (a === "get") return n === 2 && dl.has(segs[1]) ? { ok: true } : no("download not found");
      if (a === "links") return n === 1 ? { ok: true } : no("page not found");
      if (a === "go") return n === 2 && goSlugs.has(segs[1]) ? { ok: true } : no("that short link does not exist");
      if (a === "feedback") return n === 1 ? { ok: true } : { skip: true, why: "feedback form" };
      if (a === "x-api") return { skip: true, why: "plugin interface" };
      return null;
    };
    // resolve(path) -> { ok: true, final } | { ok: false, why } | { skip: true, why }
    const resolve = (p0, depth = 0) => {
      let p; try { p = decodeURIComponent(String(p0)); } catch { return { ok: false, why: "the address is not valid" }; }
      if (p.includes("\0") || p.includes("\\")) return { ok: false, why: "the address is not valid" };
      if (!p.startsWith("/")) p = "/" + p;
      const c = U.canon(p), to = rd.get(c);
      if (to !== undefined) {
        if (!to.startsWith("/") || to.startsWith("//")) return { ok: true, final: c };            // the rule sends visitors to another website
        if (depth >= 10) return { ok: false, circle: true, why: "redirects go round in circles" };
        const t = to.split("#")[0].split("?")[0], r = resolve(t, depth + 1);
        return r.ok ? { ok: true, final: r.final || U.canon(t) } : r.skip || r.circle ? r : { ok: false, why: "a redirect sends it to " + t + ", which does not exist" };
      }
      const segs = p.split("/").filter(Boolean); if (!segs.length) return { ok: true, final: "/" };
      const d = dyn(segs, p); if (d) return d.ok ? { ok: true, final: c } : d;
      const r = staticOk(segs, p.endsWith("/")); return r.ok ? { ok: true, final: c } : r;
    };
    return { resolve, canon: p => { const r = resolve(p); return r.ok && r.final ? r.final : U.canon(p); } };
  };

  /* ---------- the pages and lists to read ---------- */
  const collect = async (w, cfg, notes) => {
    const sources = [], targets = new Map(), secs = brand.sections().map(x => x.slug); let tick = 0;
    const breathe = async () => { if (++tick % 40 === 0) await new Promise(r => setImmediate(r)); };
    const pagesJson = store.read("pages.json", []).filter(p => p && p.status === "published");
    const pageByUrl = new Map(pagesJson.map(p => ["/" + (p.section === "root" ? "" : p.section + "/") + p.slug + "/", p]));
    const src = (o) => { sources.push(o); return o; };
    // 1. every HTML file of the site (pages made in Admin > Pages are files too)
    for (const f of w.files) {
      await breathe(); const url = urlOfFile(f.rel);
      let html = null; try { if (f.size <= L.htmlBytes) html = fs.readFileSync(f.full, "utf8"); } catch {}
      if (html === null) { notes.push(`${url} was not read (${f.size > L.htmlBytes ? "larger than 2 MB" : "cannot be read"}).`); continue; }
      const tm = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html), h1m = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html), rec = pageByUrl.get(url);
      const strip = t => U.unent(String(t).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim(), sfx = " | " + brand.name;
      let title = rec ? rec.title : strip(tm ? tm[1] : ""); if (title.endsWith(sfx)) title = title.slice(0, -sfx.length); title = clip(title || (h1m ? strip(h1m[1]) : "") || url, 100);
      const noindex = /<meta[^>]+name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(html) || /<meta[^>]+content=["'][^"']*noindex[^"']*["'][^>]*name=["']robots["']/i.test(html);
      const refresh = /<meta[^>]+http-equiv=["']refresh["']/i.test(html) && html.replace(/<[^>]*>/g, "").trim().length < 40;
      let hidden_ = false; try { hidden_ = (readJson(path.join(path.dirname(f.full), "meta.json")) || {}).hidden === true; } catch {}
      const isSecIdx = url !== "/" && secs.some(s => url === "/" + s + "/");
      const cand = url !== "/" && !noindex && !refresh && !hidden_ && !isSecIdx;
      src({ url, title, edit: rec ? "/admin/pages/edit/" + rec.id : "", kind: "page", links: U.extract(html), candidate: cand });
    }
    // 2. live blog posts
    try {
      const idx = postindex.forDir(postindex.postsDir());
      for (const p of idx.live()) {
        await breathe(); if (!/^[a-z0-9-]+$/.test(String(p.slug))) continue;
        const links = postindex.memo(p, "linkcheck", () => U.extract(blocks.markdown(String(p.body || "").slice(0, 400000))));
        src({ url: "/blog/" + p.slug, title: clip(p.title || p.slug, 100), edit: "/admin/blog/edit/" + p.slug, kind: "post", links, candidate: true });
      }
    } catch {}
    // 3. apps: the web address and every download file
    for (const a of store.read("apps.json", [])) {
      if (!a || !/^[a-z0-9-]+$/.test(String(a.slug))) continue; const links = [];
      if (a.webUrl) links.push({ href: String(a.webUrl), text: "Open in your browser" });
      for (const r of a.releases || []) for (const f of r.files || []) if (f && f.file) links.push({ href: "/downloads/" + encodeURIComponent(f.file), text: "Download " + (f.label || f.file) });
      src({ url: "/apps/" + a.slug, title: clip(a.name || a.slug, 100), edit: "/admin/apps/", kind: "app", links, candidate: true });
    }
    // 4. the Links page: each entry is a link to another website
    const ll = store.read("links.json", []).filter(l => l && l.url);
    if (ll.length) src({ url: "/links/", title: "Links page", edit: "/admin/links/", kind: "list", links: ll.map(l => ({ href: String(l.url), text: String(l.title || "") })), candidate: false });
    // 5. section lists, menu and footer
    for (const s of brand.sections()) { const items = (readJson(path.join(SITE(), s.slug, "projects.json")) || {}).items; if (Array.isArray(items) && items.length) src({ url: "/" + s.slug + "/", title: s.title + " list", edit: "/admin/sections/", kind: "list", links: items.filter(i => i && i.href).map(i => ({ href: String(i.href), text: String(i.title || "") })), candidate: false }); }
    const b = brandfile.read(), flat = (l, out = []) => { for (const x of Array.isArray(l) ? l : []) if (x) { if (x.href) out.push({ href: String(x.href), text: String(x.label || "") }); flat(x.children, out); } return out; };
    src({ url: "", title: "The menu", edit: "/admin/menu/", kind: "menu", links: flat(b.nav), candidate: false });
    const fc = store.read("footer.json", {}), fl = [];
    for (const g of ((b.footer || {}).groups || [])) flat(g.links, fl);
    for (const l of fc.links || []) if (l && l.url) fl.push({ href: String(l.url), text: String(l.label || "") });
    const legal = fc.legal || { privacy: true, cookies: true }; if (legal.privacy) fl.push({ href: "/privacy/", text: "Privacy Policy" }); if (legal.cookies) fl.push({ href: "/cookies/", text: "Cookie Policy" });
    for (const k of Object.keys(fc.social || {})) { const s = fc.social[k]; if (s && s.show && s.url && k !== "email") fl.push({ href: String(s.url), text: k }); }
    src({ url: "", title: "The footer", edit: "/admin/site/footer", kind: "footer", links: fl, candidate: false });
    // 6. automatic lists count as links unless the owner asked for the strict rule (they are right by construction, so never reported)
    if (!cfg.strict) {
      const blog = sources.filter(s => s.kind === "post").map(s => ({ href: s.url, text: s.title })); if (blog.length) src({ url: "/blog/", title: "The blog list", kind: "auto", links: blog, candidate: false, auto: true });
      const ap = sources.filter(s => s.kind === "app").map(s => ({ href: s.url, text: s.title })); if (ap.length) src({ url: "/apps/", title: "The apps list", kind: "auto", links: ap, candidate: false, auto: true });
    }
    return sources;
  };

  /* ---------- one full pass ---------- */
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const run = (opts = {}) => {
    if (busy) { again = true; return busy; }
    busy = (async () => {
      const cfg = config(), started = Date.now(), notes = []; state = { phase: "reading your pages", done: 0, total: 0 };
      const w = walk(); if (w.capped) notes.push(`The site has more than ${L.files} pages; the rest were not read.`);
      const fp = fingerprint(w, cfg), sources = await collect(w, cfg, notes), R = makeResolver();
      const brokenInt = new Map(), inbound = new Map(), ext = new Map(); let internalLinks = 0, externalLinks = 0, skipped = 0, tick = 0;
      const own = s => s.url ? U.canon(s.url) : null;
      state.phase = "checking internal links"; state.total = sources.length;
      for (const s of sources) {
        if (++tick % 40 === 0) { await sleep(0); state.done = tick; }
        const seen = new Set();
        for (const l of s.links) {
          const c = U.classify(l.href, s.url || "/", SITE_URL); if (c.kind === "skip") { skipped++; continue; }
          if (c.kind === "external") { if (U.matches(cfg.ignore, c.url) || seen.has(c.url)) continue; seen.add(c.url); externalLinks++;
            if (!ext.has(c.url)) ext.set(c.url, []); ext.get(c.url).push({ s, text: l.text }); continue; }
          const key = U.canon(c.path); if (seen.has(key)) continue; seen.add(key); internalLinks++;
          const r = R.resolve(c.path);
          if (r.skip) continue;
          if (r.ok) { const f = r.final || key; if (f !== own(s)) { if (!inbound.has(f)) inbound.set(f, new Set()); inbound.get(f).add(s.url || s.title); } continue; }
          if (s.auto || U.matches(cfg.ignore, key) || U.matches(cfg.ignore, c.path)) continue;
          if (!brokenInt.has(key)) brokenInt.set(key, { kind: "internal", url: key, why: r.why, sources: [] });
          brokenInt.get(key).sources.push({ url: s.url, title: s.title, edit: s.edit, text: l.text });
        }
      }
      // orphans: pages (files, posts, apps) that nothing links to
      const orphans = [];
      for (const s of sources) if (s.candidate) { const k = U.canon(s.url); if (!(inbound.get(k) || new Set()).size && !U.matches(cfg.ignore, k)) orphans.push({ url: s.url, title: s.title, kind: s.kind, edit: s.edit }); }
      // other websites
      let cacheInfo = { checked: 0, cached: 0, waiting: 0, off: !cfg.external };
      const broken = [...brokenInt.values()], moved = [], unsure = [], failing = [];
      if (cfg.external && ext.size) {
        state.phase = "checking links to other websites"; state.done = 0; state.total = ext.size;
        const x = await checkExternal(ext, cfg, started, opts, notes); cacheInfo = x.info;
        for (const [u, e] of x.entries) {
          const srcs = (ext.get(u) || []).map(o => ({ url: o.s.url, title: o.s.title, edit: o.s.edit, text: o.text }));
          const rec = { kind: "external", url: u, status: e.s || 0, why: e.e || "", checked: e.t, sources: srcs };
          if (e.k === "broken" || (e.k === "fail" && e.f >= 2)) broken.push(rec);
          else if (e.k === "fail") failing.push(rec); else if (e.k === "unsure") unsure.push(rec); else if (e.k === "moved") moved.push(Object.assign(rec, { to: e.to }));
        }
      } else if (!cfg.external) notes.push("Links to other websites were not checked (that switch is off).");
      const cap = (list) => { const n = list.length; return { list: list.slice(0, L.results).map(r => Object.assign({}, r, r.sources ? { sources: r.sources.slice(0, L.sourcesPer), more: Math.max(0, r.sources.length - L.sourcesPer) } : {})), n }; };
      const cb = cap(broken), co = cap(orphans), cm = cap(moved), cu = cap(unsure), cf = cap(failing);
      const out = { v: 1, started: new Date(started).toISOString(), finished: new Date().toISOString(), ms: Date.now() - started, fp, external: cfg.external, strict: cfg.strict,
        counts: { pages: sources.filter(s => s.candidate || s.kind === "page").length, internal: internalLinks, external: externalLinks, skipped, broken: cb.n, orphans: co.n, moved: cm.n, unsure: cu.n, failing: cf.n },
        broken: cb.list, orphans: co.list, moved: cm.list, unsure: cu.list, failing: cf.list, notes, waiting: cacheInfo.waiting, cache: cacheInfo };
      if (cb.n > L.results) notes.push(`Only the first ${L.results} broken links are listed (${cb.n} found).`);
      store.write("linkcheck-results.json", out); return out;
    })().catch(e => { console.error("linkcheck: " + e.message); return null; }).finally(() => { busy = null; state = null; if (again) { again = false; setTimeout(() => run().catch(() => {}), 50).unref(); } });
    return busy;
  };

  /* ---------- other websites: polite, cached ---------- */
  const readCache = () => { const c = store.read("linkcheck-cache.json", null); return c && c.v === 1 && c.items && typeof c.items === "object" ? c : { v: 1, items: {} }; };
  const interpret = (r, prev, now) => {
    const strike = () => ({ f: prev && prev.k === "fail" ? (now - prev.t >= STRIKE_GAP ? prev.f + 1 : prev.f) : 1 });
    if (!r.ok) return r.kind === "private" ? { k: "skip", e: r.error, t: now, f: 0 } : Object.assign({ k: "fail", e: r.error, t: now }, strike());
    const s = r.status;
    if (s >= 200 && s < 400) { const first = r.hops[0], perm = first && (first.status === 301 || first.status === 308) && r.finalUrl !== first.url;
      if (perm && s < 300) return { k: "moved", s, to: r.finalUrl, t: now, f: 0 }; return { k: "ok", s, t: now, f: 0 }; }
    if (s === 404 || s === 410) return { k: "broken", s, e: s === 404 ? "page not found (404)" : "page is gone (410)", t: now, f: 0 };
    if (s === 429) { const ra = parseInt(r.retryAfter, 10); return { k: "unsure", s, e: "the website asked us to slow down (429)", t: now, f: 0, retryAt: now + Math.min(Math.max(isFinite(ra) ? ra * 1000 : HOUR, 60e3), HOUR) }; }
    if (s >= 400 && s < 500) return { k: "unsure", s, e: `the website answered ${s}; it may refuse automatic checks`, t: now, f: 0 };
    return Object.assign({ k: "fail", s, e: `the website answered ${s}`, t: now }, strike());
  };
  const checkExternal = async (ext, cfg, started, opts, notes) => {
    const cache = readCache(), items = cache.items, now0 = Date.now(), ttl = cfg.cacheDays * DAY;
    const budget = num("VP_LINKCHECK_EXT_MAX", 200), hostMs = num("VP_LINKCHECK_HOST_MS", 2000), lanes = num("VP_LINKCHECK_LANES", 3) || 1, endAt = now0 + num("VP_LINKCHECK_EXT_MS", 15 * 60e3);
    const fresh = c => c && (c.retryAt ? now0 < c.retryAt : now0 - c.t < (c.k === "ok" || c.k === "moved" || c.k === "unsure" || c.k === "skip" ? ttl : RETRY_MS));
    const due = [...ext.keys()].filter(u => !fresh(items[u]) || opts.recheck).sort((a, b) => ((items[a] || {}).t || 0) - ((items[b] || {}).t || 0));
    const byHost = new Map(); for (const u of due.slice(0, budget)) { const h = U.hostKey(new URL(u).hostname); if (!byHost.has(h)) byHost.set(h, []); byHost.get(h).push(u); }
    const next = new Map(), busyH = new Set(), bad = new Map(), dead = new Set(); let used = 0, doneN = 0;
    const lane = async () => {
      for (;;) {
        if (Date.now() > endAt) return;
        let pick = null, wait = 0;
        for (const [h, q] of byHost) { if (!q.length || dead.has(h) || busyH.has(h)) continue; const t = next.get(h) || 0, d = t - Date.now(); if (d <= 0) { pick = h; break; } wait = wait ? Math.min(wait, d) : d; }
        if (!pick) { if ([...byHost].every(([h, q]) => !q.length || dead.has(h))) return; await sleep(Math.min(Math.max(wait, 20), 500)); continue; }
        const u = byHost.get(pick).shift(); busyH.add(pick); used++;
        let r; try { r = await doProbe(u, {}); } catch (e) { r = { ok: false, kind: "error", error: "The check failed." }; }
        const e = interpret(r, items[u], Date.now()); items[u] = e; doneN++; state && (state.done = doneN);
        const netFail = !r.ok && r.kind !== "private"; bad.set(pick, netFail ? (bad.get(pick) || 0) + 1 : 0); if ((bad.get(pick) || 0) >= 3) dead.add(pick);   // a website that does not answer three times in a row is left alone for this run
        const ra = e.retryAt ? e.retryAt - Date.now() : 0; if (ra > 0) dead.add(pick);                                                                     // asked to slow down: no more requests to it today
        next.set(pick, Date.now() + hostMs); busyH.delete(pick);
      }
    };
    await Promise.all(Array.from({ length: lanes }, lane));
    const waiting = due.length - used; if (waiting > 0) notes.push(`${waiting} link(s) to other websites are waiting for the next run (at most ${budget} websites' links are asked per run, one at a time per website, spaced out).`);
    if (dead.size) notes.push(`Some websites did not answer or asked to slow down, so their other links were left for the next run: ${[...dead].slice(0, 5).join(", ")}${dead.size > 5 ? "..." : ""}.`);
    const cutoff = Date.now() - 45 * DAY; for (const u of Object.keys(items)) if (!ext.has(u) && (items[u].t || 0) < cutoff) delete items[u];
    const keys = Object.keys(items); if (keys.length > L.cache) keys.sort((a, b) => (items[a].t || 0) - (items[b].t || 0)).slice(0, keys.length - L.cache).forEach(k => { if (!ext.has(k)) delete items[k]; });
    store.write("linkcheck-cache.json", cache);
    const entries = new Map(); for (const u of ext.keys()) if (items[u]) entries.set(u, items[u]);
    return { entries, info: { checked: used, cached: ext.size - due.length, waiting: Math.max(0, waiting), off: false } };
  };

  /* ---------- the timer ---------- */
  const tickJob = async () => {
    const cfg = config(); if (!cfg.enabled || busy) return;
    const st = results(), w = walk(), age = st ? Date.now() - Date.parse(st.started) : Infinity;
    if (!st || st.fp !== fingerprint(w, cfg) || age >= cfg.hours * HOUR || (st.waiting > 0 && age >= 10 * 60e3)) run().catch(() => {});
  };
  const start = () => { setTimeout(() => tickJob().catch(() => {}), num("VP_LINKCHECK_FIRST_MS", 60e3)).unref(); setInterval(() => tickJob().catch(() => {}), 5 * 60e3).unref(); };

  /* ---------- the SEO health list ---------- */
  const healthLines = (max = 30) => {
    const cfg = config(), href = "/admin/site/links";
    if (!cfg.enabled) return [{ text: "Link check is off. Turn it on to find broken links and pages nobody links to.", href }];
    const r = results(); if (!r) return [{ text: "Link check is on; its first run has not finished yet.", href }];
    const lines = [];
    for (const b of r.broken) for (const s of b.sources) lines.push({ text: `Broken link on "${s.title}"${s.url ? " (" + s.url + ")" : ""}: ${b.url} (${b.why || "not found"})`, href: s.edit || href });
    for (const o of r.orphans) lines.push({ text: `Orphan page "${o.title}" (${o.url}): no other page, menu or footer links to it`, href: o.edit || href });
    const total = lines.length + (r.counts.broken > r.broken.length ? r.counts.broken - r.broken.length : 0);
    return lines.length > max ? lines.slice(0, max).concat([{ text: `...and ${total - max} more. See the full report.`, href }]) : lines;
  };

  /* ---------- Admin > SEO > Link check ---------- */
  const when = iso => { try { return new Date(iso).toLocaleString("en-US"); } catch { return ""; } };
  const srcHtml = s => `<a href="${esc(s.edit || s.url || "#")}">${esc(s.title)}</a>${s.url ? ` <span class="meta">${esc(s.url)}</span>` : ""}${s.text ? ` <span class="meta">&ldquo;${esc(s.text)}&rdquo;</span>` : ""}`;
  const block = (title, items, render, note) => items.length ? `<h2 class="cat">${esc(title)} (${items.length})</h2>${note ? `<p class="meta">${note}</p>` : ""}${items.map(render).join("")}` : "";
  const view = (req, msg, ok, form) => {
    const c = form ? form.value : config(), r = results(), raw = (form && form.raw) || {};
    const opt = (n, cur, list, lab) => `<select name="${n}">${list.map(v => `<option value="${v}"${v === cur ? " selected" : ""}>${esc(lab(v))}</option>`).join("")}</select>`;
    const sel = (n, on, a, b) => `<select name="${n}"><option value="0"${on ? "" : " selected"}>${esc(a)}</option><option value="1"${on ? " selected" : ""}>${esc(b)}</option></select>`;
    const running = !!busy;
    const brk = r ? block("Broken links", r.broken, b => `<div class="row" style="display:block"><strong>${b.kind === "external" ? `<a href="${esc(b.url)}" rel="noopener noreferrer nofollow" target="_blank">${esc(b.url.slice(0, 120))}</a>` : `<code>${esc(b.url)}</code>`}</strong> <span class="meta">${esc(b.why || "not found")}${b.kind === "external" ? "" : ""}</span><br>${b.sources.map(s => `<div class="meta" style="margin-left:1rem">on ${srcHtml(s)}</div>`).join("")}${b.more ? `<div class="meta" style="margin-left:1rem">...and ${b.more} more pages</div>` : ""}</div>`) : "";
    const body = r ? `<p>Last run ${esc(when(r.finished))} (${Math.max(1, Math.round(r.ms / 1000))} s): <strong>${r.counts.internal}</strong> internal and <strong>${r.counts.external}</strong> external links on <strong>${r.counts.pages}</strong> pages.
 <strong>${r.counts.broken}</strong> broken, <strong>${r.counts.orphans}</strong> orphan page(s)${r.external ? "" : ""}.</p>
${(r.notes || []).map(n => `<p class="meta">${esc(n)}</p>`).join("")}
${brk || '<p class="note">No broken links found.</p>'}
${block("Orphan pages", r.orphans, o => `<div class="row"><a href="${esc(o.edit || o.url)}">${esc(o.title)}</a><span class="meta">${esc(o.url)} &middot; ${esc(o.kind)}</span></div>`, r.strict ? "Strict rule: only links written in a page or post, the menu and the footer count." : "Pages that no other page, post, menu, footer or list links to. The automatic blog and app lists count as links.") || '<p class="note">Every page is linked from somewhere.</p>'}
${block("Not answering yet (will be asked again)", r.failing, b => `<div class="row" style="display:block"><code>${esc(b.url.slice(0, 120))}</code> <span class="meta">${esc(b.why)}. Called broken only if it fails on a second check at least 6 hours later.</span></div>`)}
${block("Could not be checked", r.unsure, b => `<div class="row" style="display:block"><code>${esc(b.url.slice(0, 120))}</code> <span class="meta">${esc(b.why)}</span></div>`, "These websites answered with an error that often means they do not like automatic visitors. Open them yourself to be sure.")}
${block("Moved for good", r.moved, b => `<div class="row" style="display:block"><code>${esc(b.url.slice(0, 120))}</code> <span class="meta">now at ${esc(String(b.to || "").slice(0, 120))}. Update the link.</span></div>`)}` : '<p class="meta">No result yet.</p>';
    return page("Link check", `${h1("Link check")}<p><a href="/admin/site/seo">&larr; SEO</a></p>${msg ? `<p class="err">${esc(msg)}</p>` : ""}${ok ? `<p class="note" style="margin-top:0">${esc(ok)}</p>` : ""}
<p class="meta">Reads your own published pages, posts, apps, menu and footer in the background and reports <strong>broken internal links</strong> (with the page each is on), <strong>dead links to other websites</strong> and <strong>orphan pages</strong> (nothing links to them). Internal links are checked against your own files and lists without any web request. The results also appear in the SEO health list. <a href="/Documentation/link-check.html">How it works</a> (in the Documentation folder of the release).</p>
<form class="wide" method="post" action="/admin/site/links/save">${hidden(req)}
<label>Link check<select name="enabled"><option value="0"${c.enabled ? "" : " selected"}>Off</option><option value="1"${c.enabled ? " selected" : ""}>On</option></select></label>
<label>Also check links to other websites ${sel("external", c.external, "No: internal links and orphans only", "Yes: ask those websites politely")}</label>
<p class="meta" style="margin:0">Checking other websites sends requests from this server: one at a time per website, at least 2 seconds apart, a short time limit, never the page itself (only its headers), and an answer is remembered for days. They see an automatic visitor named <code>VibePress-LinkCheck</code> with your site address. Nothing is sent to anyone else.</p>
<label>Run again every ${opt("hours", c.hours, U.HOURS, v => v < 24 ? v + " hours" : v === 24 ? "day" : v / 24 + " days")}</label>
<label>Remember a good answer from another website for ${opt("cacheDays", c.cacheDays, U.DAYS, v => v + (v === 1 ? " day" : " days"))}</label>
<label>Orphan rule ${sel("strict", c.strict, "Reachable: the blog and apps lists count as links", "Strict: only links written in pages, posts, the menu and footer")}</label>
<label>Left out (one per line: <code>/page/</code>, <code>/folder/*</code> or <code>https://example.org/*</code>). Not reported as broken or orphan.<textarea name="ignore" rows="3" maxlength="6000" style="width:100%">${esc(raw !== undefined && form ? (raw || "") : c.ignore.join("\n"))}</textarea></label>
<button>Save</button></form>
<form class="inline" method="post" action="/admin/site/links/run">${hidden(req)}<button${c.enabled && !running ? "" : " disabled"}>Run the check now</button></form> ${running ? `<span class="meta">Running: ${esc(state ? state.phase : "")}${state && state.total ? " (" + state.done + " of " + state.total + ")" : ""}. This page refreshes by itself.</span>` : ""}
${body}`, { head: UI + (running ? '<meta http-equiv="refresh" content="8">' : "") });
  };
  const admin = express.Router();
  admin.get("/", (req, res) => res.send(view(req, "", req.query.saved ? "Saved." : req.query.started ? "The check has started. This page shows the result when it is done." : "")));
  admin.post("/save", verifyCsrf, (req, res) => {
    const f = U.fromForm(req.body); if (f.error) return res.status(400).send(view(req, f.error, "", { value: U.read(Object.assign({}, config(), { ignore: [] })), raw: f.raw }));
    store.write("linkcheck.json", f.value); if (f.value.enabled) run().catch(() => {}); res.redirect("/admin/site/links?saved=1");
  });
  admin.post("/run", verifyCsrf, (req, res) => { if (!config().enabled) return res.redirect("/admin/site/links"); run({ recheck: false }).catch(() => {}); res.redirect("/admin/site/links?started=1"); });
  return { admin, start, run, tick: tickJob, config, results, healthLines, isBusy: () => !!busy, makeResolver };
};
module.exports.limits = L;

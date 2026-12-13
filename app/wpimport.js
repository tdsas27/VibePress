/* Admin > Import / Export > WordPress import.
   A WordPress export (.xml, WXR) is read once into a work folder (data/wpimport/<job>/), then a DRY RUN does everything the import would do except writing
   to the site, and shows a report. Only after that can the real import be started. Both run as background jobs in small slices, so no web request is ever
   long, a big export (thousands of posts, tens of thousands of pictures) cannot time out, and the page just shows progress.
   Nothing is ever replaced: an address that is taken gets a new name, and a post that is already here (same address and title) is left alone.
   Every item that was added is written to the job's ledger, so the whole import can be taken back out while the items are still unchanged. */
const fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto"), readline = require("readline"), express = require("express"), multer = require("multer");
const wxr = require("./wxr"), W = require("./wpconvert"), safefetch = require("./safefetch"), R = require("./redirectrules"), { inside } = require("./safepath");

const ID = /^wp-[0-9a-f]{8}$/;
const nowMs = () => Date.now();
const yieldNow = () => new Promise(r => setImmediate(r));
const slicer = (ms = 25) => { let t = nowMs(); return async () => { if (nowMs() - t >= ms) { await yieldNow(); t = nowMs(); } }; };
async function* lines(file) { if (!fs.existsSync(file)) return; const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity }); for await (const l of rl) if (l) yield l; }
const normTitle = s => String(s || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 100);
const stopped = () => Object.assign(new Error("stopped"), { stopped: true });
const csvCell = v => { let s = String(v == null ? "" : v).replace(/\r?\n/g, " "); if (/^[=+\-@\t]/.test(s)) s = "'" + s; return /[",]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

module.exports = ({ page, h1, esc, hidden, verifyCsrf, importers, redirects, SITE_URL = "http://localhost", exportRouter, fetchImage }) => {
  const ROOT = () => path.join(process.env.VP_DATA_DIR || path.join(__dirname, "data"), "wpimport");
  const UPLOADS = () => process.env.UPLOAD_DIR || "/var/www/vibepress/site/uploads";
  const MAX_MB = () => Math.max(1, parseInt(process.env.VP_WP_MAX_MB, 10) || 300);
  const CONC = () => Math.min(8, Math.max(1, parseInt(process.env.VP_WP_MEDIA_CONCURRENCY, 10) || 3));
  const imp = { blog: importers.blog, pages: importers.pages, images: importers.images };
  const getImage = fetchImage || safefetch.get;
  const dirOf = id => { if (!ID.test(String(id))) throw new Error("Unsafe job name."); return inside(ROOT(), id); };
  const jf = (id, name) => path.join(dirOf(id), name);
  const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fb; } };
  const writeJson = (f, o) => { const t = f + ".tmp"; fs.writeFileSync(t, JSON.stringify(o), { mode: 0o600 }); fs.renameSync(t, f); };
  const live = new Map();                                         // jobs held in memory while they run (progress is shown from here)
  const loadJob = id => { if (!ID.test(String(id))) return null; return live.get(id) || readJson(jf(id, "job.json"), null); };
  const saveJob = j => { try { writeJson(jf(j.id, "job.json"), j); } catch { /* folder removed */ } };
  const allJobs = () => { try { return fs.readdirSync(ROOT()).filter(n => ID.test(n)).map(loadJob).filter(Boolean).sort((a, b) => b.created.localeCompare(a.created)); } catch { return []; } };
  let active = null;                                              // { id, stop } while a job runs

  const prog = (j, label, done, total) => { j.progress = { label, done, total }; if (nowMs() - (j._saved || 0) > 1000) { j._saved = nowMs(); saveJob(j); } };

  /* ============ 1. reading the export ============ */
  async function doParse(j, ctl) {
    const out = fs.createWriteStream(jf(j.id, "items.ndjson"), { mode: 0o600 }), attach = [], types = {}, status = {}, hostKeys = new Map(), keys = new Set();
    let base = "", comments = 0, posts = 0, pages = 0;
    const hostAdd = (u, k) => { const x = W.parseUrl(u); if (!x) return; const h = W.hostKey(x.hostname); if (!hostKeys.has(h)) hostKeys.set(h, new Set()); hostKeys.get(h).add(k); };
    await wxr.parseFile(jf(j.id, "export.xml"), {
      shouldStop: () => ctl.stop, onProgress: (b, size) => prog(j, "Reading the export", b, size),
      onHeader: h => { base = h.baseBlog || h.baseSite || h.link; j.site = { title: W.plainText(h.title), link: h.link, base, wxr: h.wxr, authors: h.authors.slice(0, 50), categories: h.terms.categories.length, tags: h.terms.tags.length }; },
      onItem: async it => {
        types[it.type] = (types[it.type] || 0) + 1;
        if (it.type === "attachment") { attach.push({ id: it.id, url: it.attachmentUrl || it.guid, title: W.plainText(it.title).slice(0, 150), alt: it.alt.slice(0, 150), parent: it.parent }); return; }
        if (it.type !== "post" && it.type !== "page") return;
        status[it.type + ":" + it.status] = (status[it.type + ":" + it.status] || 0) + 1; comments += it.comments; if (it.type === "post") posts++; else pages++;
        for (const u of W.scanImages(it.content, base)) if (W.isImageUrl(u)) hostAdd(u, W.mediaKey(u));
        if (!out.write(JSON.stringify(it) + "\n")) await new Promise(r => out.once("drain", r));
      }
    });
    await new Promise((ok, no) => { out.end(); out.on("finish", ok); out.on("error", no); });
    for (const a of attach) if (a.url && W.isImageUrl(a.url)) hostAdd(a.url, W.mediaKey(a.url));
    writeJson(jf(j.id, "attach.json"), attach);
    if (!posts && !pages) throw new Error("There are no posts or pages in this export.");
    let own = ""; try { own = W.hostKey(new URL(base).hostname); } catch { /* no site address */ }
    j.counts = { types, status, posts, pages, attachments: attach.length, comments };
    j.hosts = [...hostKeys.entries()].map(([host, s]) => ({ host, n: s.size })).sort((a, b) => b.n - a.n).slice(0, 60); j.ownHost = own; j.pictures = keys.size || [...hostKeys.values()].reduce((n, s) => n + s.size, 0);
    fs.rmSync(jf(j.id, "export.xml"), { force: true });             // the work copy in items.ndjson is all that is needed
    j.state = "parsed";
  }

  /* ============ 2. the plan: addresses, links, pictures ============ */
  const key = (t, s, slug) => t + "|" + s + "|" + slug;
  async function buildPlan(j, ctl) {
    const o = j.opts, now = nowMs(), plan = new Map(), claimed = new Set(), pathMap = new Map(), cands = new Map(), attachments = new Map(readJson(jf(j.id, "attach.json"), []).map(a => [a.id, a]));
    const hosts = new Set(o.hosts || []), sections = imp.pages.sections, section = sections[o.pageSection] ? o.pageSection : "root", base = j.site.base;
    const siteHost = j.ownHost, slice = slicer(); let n = 0;
    const exists = (t, sec, slug) => t === "post" ? imp.blog.exists(slug) : imp.pages.exists(slug, sec), titleOf = (t, sec, slug) => t === "post" ? imp.blog.titleOf(slug) : imp.pages.titleOf(slug, sec);
    for await (const line of lines(jf(j.id, "items.ndjson"))) {
      if (ctl.stop) throw stopped(); await slice();
      const it = JSON.parse(line), st = W.statusFor(it, now, o), P = { id: it.id, type: it.type, to: st.to, why: st.why, warn: st.warn, publishAt: st.publishAt };
      plan.set(it.id, P); prog(j, "Planning addresses", ++n, j.counts.posts + j.counts.pages);
      if (st.to === "skip") continue;
      const sec = it.type === "page" ? section : "", max = it.type === "post" ? 80 : 60, title = W.plainText(it.title), baseSlug = W.slugFor(it, max);
      let s = baseSlug, k = 1, found = null;
      for (; k <= 500; k++) {
        if (k > 1) { const suf = "-" + k; s = W.slugify(baseSlug, max - suf.length) + suf; }
        if (claimed.has(key(it.type, sec, s))) continue;
        if (!exists(it.type, sec, s)) { found = "create"; break; }
        const t = titleOf(it.type, sec, s); if (t !== null && normTitle(t) === normTitle(title || "Untitled")) { found = "exists"; break; }
      }
      if (!found) { P.to = "skip"; P.why = "no free address name"; continue; }
      claimed.add(key(it.type, sec, s)); P.action = found; P.slug = s; P.sec = sec; P.renamed = s !== baseSlug && found === "create"; P.url = it.type === "post" ? imp.blog.url(s) : imp.pages.url({ section: sec, slug: s });
      if (st.to !== "draft") {
        const x = W.parseUrl(it.link);
        if (x && W.hostKey(x.hostname) === siteHost) {
          const q = x.searchParams.get("p") || x.searchParams.get("page_id");
          if (q) pathMap.set("id:" + q, P.url); else if (x.pathname.replace(/\/+$/, "")) { const dp = W.decodeUri(x.pathname); P.oldPath = dp; pathMap.set("path:" + dp.replace(/\/+$/, ""), P.url); }
        }
      }
      if (o.copyPictures && found === "create") {
        const urls = W.scanImages(it.content, base), th = attachments.get(it.thumb); if (th && th.url) urls.push(th.url);
        for (const m of String(it.content).matchAll(/\[gallery\b[^\]]*\bids\s*=\s*["']?([\d,\s]+)/gi)) for (const id of m[1].split(/[,\s]+/).filter(Boolean)) { const a = attachments.get(+id); if (a && a.url) urls.push(a.url); }
        for (const u of urls) {
          if (!W.isImageUrl(u)) continue; const x = W.parseUrl(u); if (!x || !hosts.has(W.hostKey(x.hostname))) continue;
          const mk = W.mediaKey(u); let c = cands.get(mk); if (!c) cands.set(mk, c = { urls: new Set(), alt: "" }); if (c.urls.size < 6) c.urls.add(u);
        }
        if (th && th.url && W.isImageUrl(th.url)) { const c = cands.get(W.mediaKey(th.url)); if (c && !c.alt) c.alt = th.alt || th.title || ""; }
      }
    }
    return { plan, pathMap, cands, attachments };
  }

  /* ============ 3. pictures (real import only) ============ */
  const freeBytes = () => { try { const s = fs.statfsSync(UPLOADS()); return s.bavail * s.bsize; } catch { return Infinity; } };
  async function doMedia(j, ctl, cands, media) {
    const hosts = new Set(j.opts.hosts || []), todo = [...cands.keys()].filter(k => !media[k]), mf = jf(j.id, "media.ndjson"); let done = 0, i = 0;
    const total = todo.length; if (!total) return;
    const worker = async () => {
      while (i < todo.length) {
        if (ctl.stop) return; const k = todo[i++], c = cands.get(k); let rec = null, err = "";
        for (const url of W.candidatesFor([...c.urls])) {
          const r = await getImage(url, { hosts, maxBytes: 8 * 1048576 });
          if (!r.ok) { err = r.error; continue; }
          const a = await imp.images.add(r.buf, c.alt, { defer: true });
          if (a.ok) { rec = { k, to: a.url }; fs.appendFileSync(jf(j.id, "ledger.ndjson"), JSON.stringify({ t: "image", ref: a.ref, hash: a.hash, url: a.url }) + "\n"); break; }
          err = a.error;
        }
        if (!rec) rec = { k, err: String(err || "Not downloaded.").slice(0, 120), url: [...c.urls][0] };
        media[k] = rec; fs.appendFileSync(mf, JSON.stringify(rec) + "\n"); prog(j, "Copying pictures", ++done, total);
        if (done % 100 === 0 && freeBytes() < 200 * 1048576) { ctl.stop = true; ctl.lowDisk = true; }
      }
    };
    await Promise.all(Array.from({ length: CONC() }, worker));
    imp.images.flush();
    if (ctl.lowDisk) throw Object.assign(new Error("Not enough free disk space for more pictures (less than 200 MB left). Make room, then press Continue."), { pause: true });
    if (ctl.stop) throw stopped();
  }

  /* ============ 4. the items ============ */
  const newAgg = () => ({ posts: { create: 0, exists: 0, skip: 0, fail: 0 }, pages: { create: 0, exists: 0, skip: 0, fail: 0 }, status: { published: 0, scheduled: 0, draft: 0 }, skipWhy: {}, renamed: 0, renamedSamples: [], tags: new Set(), tagsDropped: 0, itemsCleaned: 0, scripts: 0, forms: 0, styles: 0, handlers: 0, iframes: 0, shortcodes: {}, linksRewritten: 0, picturesRewritten: 0, featured: 0, featuredMissing: 0, warnings: [], warnCount: 0, failures: [], failCount: 0 });
  const warn = (a, it, msg) => { a.warnCount++; if (a.warnings.length < 200) a.warnings.push({ id: it.id, title: W.plainText(it.title).slice(0, 80), msg }); };
  async function doItems(j, ctl, write, P, media, rplan) {
    const o = j.opts, a = newAgg(), slice = slicer(), base = j.site.base, resF = jf(j.id, write ? "results.ndjson" : "dry-results.ndjson"); fs.rmSync(resF, { force: true });
    const ledgerIds = new Set(); if (write) for await (const l of lines(jf(j.id, "ledger.ndjson"))) { try { const x = JSON.parse(l); if (x.wp) ledgerIds.add(x.t + ":" + x.wp); } catch { /* skip */ } }
    const att = P.attachments, mediaTo = u => { const m = media[W.mediaKey(u)]; return m && m.to ? m.to : ""; };
    const link = u => { const x = W.parseUrl(u); if (!x || W.hostKey(x.hostname) !== j.ownHost) return ""; const q = x.searchParams.get("p") || x.searchParams.get("page_id"); const t = q ? P.pathMap.get("id:" + q) : P.pathMap.get("path:" + W.decodeUri(x.pathname).replace(/\/+$/, "")); return t ? t + (x.hash || "") : ""; };
    let n = 0; const total = j.counts.posts + j.counts.pages, out = fs.createWriteStream(resF, { mode: 0o600 });
    const log = r => out.write(JSON.stringify(r) + "\n");
    for await (const line of lines(jf(j.id, "items.ndjson"))) {
      if (ctl.stop) throw stopped(); await slice(); prog(j, write ? "Importing" : "Checking (nothing is written)", ++n, total);
      const it = JSON.parse(line), p = P.plan.get(it.id), kind = it.type === "post" ? "posts" : "pages", title0 = W.plainText(it.title);
      if (!p) continue;
      if (p.to === "skip") { a[kind].skip++; a.skipWhy[p.why] = (a.skipWhy[p.why] || 0) + 1; log({ id: it.id, type: it.type, title: title0, action: "skipped", note: p.why }); continue; }
      if (p.warn) warn(a, it, p.warn);
      const fail = msg => { a[kind].fail++; a.failCount++; if (a.failures.length < 100) a.failures.push({ id: it.id, title: title0.slice(0, 80), msg }); log({ id: it.id, type: it.type, title: title0, action: "failed", note: msg }); };
      if (p.action === "exists") {                                  // already on the site: nothing to convert or write, but its redirect is still planned (a rule that is already there is recognised later)
        a[kind].exists++; log({ id: it.id, type: it.type, title: title0, action: "exists", status: p.to, url: p.url, old: p.oldPath || "" });
        if (o.redirects && p.oldPath && p.to !== "draft") rplan.push({ from: p.oldPath, to: p.url, code: 301, slash: true, keep: false, note: "WordPress import" });
        continue;
      }
      let feat = null; const th = att.get(it.thumb);
      if (th && th.url) { const to = o.copyPictures ? mediaTo(th.url) : ""; if (to) feat = { url: to, alt: th.alt || th.title }; else if (!write && o.copyPictures && P.cands.has(W.mediaKey(th.url))) feat = { url: "/uploads/(copied picture)", alt: "" }; else { a.featuredMissing++; } }
      const kindName = it.type === "post" ? "post" : "page";
      const cv = W.convert(it.content, kindName, { base, attachments: att, media: o.copyPictures ? (write ? mediaTo : u => (P.cands.has(W.mediaKey(u)) ? "/uploads/(copied picture)" : "")) : null, link, featured: feat });
      const s = cv.stats; a.scripts += s.scripts; a.forms += s.forms; a.styles += s.styles; a.handlers += s.handlers; a.iframes += s.iframes; a.linksRewritten += s.linksRewritten; a.picturesRewritten += s.mediaRewritten; if (s.featured) a.featured++;
      if (s.scripts || s.forms || s.styles || s.handlers || s.iframes) a.itemsCleaned++;
      for (const [k, v] of Object.entries(s.shortcodes)) a.shortcodes[k] = (a.shortcodes[k] || 0) + v;
      let title = title0 || W.plainText(cv.body).slice(0, 60) || "Untitled"; const max = it.type === "post" ? 140 : 100;
      if (title.length > max) { warn(a, it, "The title was shortened to " + max + " characters."); title = title.slice(0, max); }
      const body = cv.body, lim = it.type === "post" ? 200000 : 2000000;
      if (!W.plainText(body) && !/<img\b/i.test(body)) { fail("There is no text to import."); continue; }
      if (body.length > lim) { fail("The text is longer than VibePress allows (" + lim.toLocaleString("en-US") + " characters)."); continue; }
      const tg = W.tagsFor(it); if (it.type === "post") { tg.tags.forEach(t => a.tags.add(W.slugify(t))); a.tagsDropped += tg.dropped; if (tg.dropped) warn(a, it, tg.dropped + " tag" + (tg.dropped === 1 ? "" : "s") + " left out (VibePress allows 10 per post)."); }
      if (p.renamed) { a.renamed++; if (a.renamedSamples.length < 20) a.renamedSamples.push({ title: title.slice(0, 60), slug: p.slug }); }
      const status = p.to; a.status[status]++;
      let result = { id: it.id, type: it.type, title, action: p.action === "exists" ? "exists" : (write ? "created" : "would-create"), status, url: p.url, old: p.oldPath || "" };
      if (p.action === "create" && write) {
        let r;
        try {
          if (it.type === "post") r = imp.blog.add({ slug: p.slug, title, body, tags: tg.tags, status, published: W.dateOf(it) || undefined, publishAt: p.publishAt });
          else r = await imp.pages.add({ section: p.sec, slug: p.slug, title, description: W.plainText(it.excerpt || it.desc).slice(0, 200), icon: "", kind: "html", content: body, status: status === "published" ? "published" : "draft", defer: true });
        } catch (e) { r = { ok: false, error: "Unexpected error: " + String(e.message).slice(0, 100) }; }
        if (!r || !r.ok) { fail((r && r.error) || "Not added."); continue; }
        fs.appendFileSync(jf(j.id, "ledger.ndjson"), JSON.stringify({ t: it.type, ref: r.ref, hash: r.hash, url: r.url, wp: it.id }) + "\n");
      }
      a[kind][p.action === "exists" ? "exists" : "create"]++; log(result);
      if (o.redirects && p.oldPath && p.to !== "draft") rplan.push({ from: p.oldPath, to: p.url, code: 301, slash: true, keep: false, note: "WordPress import", _id: it.id, _t: title.slice(0, 60) });
    }
    await new Promise(r => { out.end(); out.on("finish", r); });
    if (write && imp.pages.refresh && a.pages.create) await imp.pages.refresh();
    return a;
  }

  /* ============ 5. redirects ============ */
  const liveAt = p => {
    const np = p.replace(/\/+$/, "") || "/";
    if (redirects._exists(np === "/" ? "/" : np + "/") || (np !== "/" && redirects._exists(np))) return true;
    const m = /^\/blog\/([a-z0-9-]+)$/.exec(np); if (m && imp.blog.exists(m[1])) return true;
    return /^\/(apps|links|go|get|feedback|search|support)(\/|$)/.test(np);
  };
  function doRedirects(j, write, rplan, a) {
    const r = { planned: rplan.length, accepted: 0, already: 0, unchanged: 0, live: 0, rejected: 0, reasons: {}, samples: [] }, inputs = [], liveSamples = [];
    for (const x of rplan) {
      const f = x.from.replace(/\/+$/, "") || "/", t = x.to.replace(/\/+$/, "") || "/";
      if (f === t) { r.unchanged++; continue; }
      if (liveAt(x.from)) { r.live++; if (liveSamples.length < 10) liveSamples.push(x.from); continue; }
      inputs.push(x);
    }
    const res = write ? redirects.addMany(inputs) : redirects.simulate(inputs);
    r.accepted = res.added.length;
    for (const rej of res.rejected) {
      if (rej.reason.endsWith(`(to ${rej.input.to}).`)) { r.already++; continue; }
      r.rejected++; const why = rej.reason.replace(/\/[^\s"]*/g, "/…").slice(0, 120); r.reasons[why] = (r.reasons[why] || 0) + 1; if (r.samples.length < 15) r.samples.push({ from: rej.input.from, reason: rej.reason.slice(0, 160) });
    }
    r.liveSamples = liveSamples;
    if (write) for (const rule of res.added) fs.appendFileSync(jf(j.id, "ledger.ndjson"), JSON.stringify({ t: "rule", ref: rule.id }) + "\n");
    return r;
  }

  /* ============ the run: dry (write = false) or real ============ */
  async function doRun(j, ctl, write) {
    const stamp = nowMs(), P = await buildPlan(j, ctl), media = {};
    for await (const l of lines(jf(j.id, "media.ndjson"))) { try { const m = JSON.parse(l); media[m.k] = m; } catch { /* skip */ } }
    if (write && j.opts.copyPictures) await doMedia(j, ctl, P.cands, media);
    const rplan = [], a = await doItems(j, ctl, write, P, media, rplan), rd = j.opts.redirects ? doRedirects(j, write, rplan, a) : { planned: 0, accepted: 0, already: 0, unchanged: 0, live: 0, rejected: 0, reasons: {}, samples: [], off: true };
    const pics = { unique: P.cands.size, ok: 0, failed: 0, failures: [] };
    if (write) for (const k of P.cands.keys()) { const m = media[k]; if (m && m.to) pics.ok++; else { pics.failed++; if (pics.failures.length < 30) pics.failures.push({ url: m ? m.url : "", err: m ? m.err : "not tried" }); } }
    const rep = { at: new Date().toISOString(), dry: !write, seconds: Math.round((nowMs() - stamp) / 1000), posts: a.posts, pages: a.pages, status: a.status, skipWhy: a.skipWhy, renamed: a.renamed, renamedSamples: a.renamedSamples, tags: a.tags.size, tagsDropped: a.tagsDropped,
      cleanup: { items: a.itemsCleaned, scripts: a.scripts, forms: a.forms, styles: a.styles, handlers: a.handlers, iframes: a.iframes }, shortcodes: a.shortcodes, linksRewritten: a.linksRewritten, pictures: pics, picturesRewritten: a.picturesRewritten, featured: a.featured, featuredMissing: a.featuredMissing, redirects: rd,
      warnings: a.warnings, warnCount: a.warnCount, failures: a.failures, failCount: a.failCount };
    writeJson(jf(j.id, write ? "report-final.json" : "report.json"), rep);
    j.state = write ? "done" : "reported"; j.finished = new Date().toISOString();
  }

  /* ============ job control ============ */
  function launch(j, mode) {
    if (active) return false;
    const ctl = active = { id: j.id, stop: false }; live.set(j.id, j); j.mode = mode; j.error = ""; j.progress = { label: "Starting", done: 0, total: 0 };
    j.state = mode === "parse" ? "parsing" : mode === "dry" ? "dryrun" : "importing"; saveJob(j);
    (async () => {
      try { if (mode === "parse") await doParse(j, ctl); else await doRun(j, ctl, mode === "real"); }
      catch (e) { if (e.stopped) { j.state = "paused"; j.error = "Stopped. Press Continue to pick up where it left off."; } else if (e.pause) { j.state = "paused"; j.error = e.message; } else { j.state = "failed"; j.error = String(e.message || e).slice(0, 300); console.error("wpimport:", e); } }
      finally { j.progress = { label: "", done: 0, total: 0 }; delete j._saved; saveJob(j); live.delete(j.id); active = null; }
    })();
    return true;
  }
  const start = () => {                                           // after a restart, a job that was running is paused, not silently continued
    for (const j of allJobs()) if (["parsing", "dryrun", "importing"].includes(j.state)) { j.state = "paused"; j.error = "The server restarted while this was running. Press Continue to pick up where it left off."; saveJob(j); }
  };

  /* ============ screens ============ */
  const HEAD = '<style>.wp{width:100%;border-collapse:collapse}.wp th,.wp td{padding:.4rem .6rem;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}.wp .n{text-align:right;white-space:nowrap}.tabs a{margin-right:1rem}.tabs .on{font-weight:700}progress{width:100%;height:1.2rem}.wp-card{border:2px solid var(--line);border-radius:1rem;padding:.2rem 1rem 1rem;margin:1rem 0}.small{font-size:.9rem}</style>';
  const P_ = (t, b, refresh) => page(t, b, { head: HEAD + (refresh ? '<meta http-equiv="refresh" content="3">' : "") });
  const tabs = on => `<p class="tabs"><a href="/admin/import/"${on === "import" ? ' class="on"' : ""}>WordPress import</a> <a href="/admin/import/export"${on === "export" ? ' class="on"' : ""}>Export everything</a></p>`;
  const n_ = v => Number(v || 0).toLocaleString("en-US");
  const STATE = { parsing: "Reading the file", parsed: "Ready for options", dryrun: "Checking (dry run)", reported: "Dry run finished", importing: "Importing", done: "Imported", paused: "Paused", failed: "Failed", undone: "Taken back out" };
  const home = (req, msg) => P_("Import / Export", `${h1("Import / Export")}${tabs("import")}${msg ? `<p class="note">${esc(msg)}</p>` : ""}
<p>Bring a WordPress site over: posts, pages, categories and tags (as tags), pictures, and redirects from the old addresses. First the file is read and a <strong>dry run</strong> shows exactly what would happen. <strong>Nothing is written to your site until you press Import.</strong></p>
<p class="meta">In WordPress: Tools &rarr; Export &rarr; All content &rarr; Download Export File. Files up to ${MAX_MB()} MB. Big exports are fine: the work runs in the background in small steps. <a href="/admin/backup/">Make a backup first</a>.</p>
<form class="wide" method="post" action="/admin/import/upload" enctype="multipart/form-data">${hidden(req)}<label>WordPress export file (.xml)<input type="file" name="wxr" accept=".xml,text/xml,application/xml" required></label><button>Upload and read it</button></form>
<h2>Earlier imports</h2>${allJobs().map(j => `<div class="row"><strong><a href="/admin/import/job/${j.id}">${esc((j.site && j.site.title) || j.file || j.id)}</a></strong><span class="meta">${esc(STATE[j.state] || j.state)} &middot; ${esc(String(j.created).slice(0, 16).replace("T", " "))}${j.counts ? " &middot; " + n_(j.counts.posts) + " posts, " + n_(j.counts.pages) + " pages" : ""}</span></div>`).join("") || '<p class="meta">None yet.</p>'}`);
  const progressView = (req, j) => P_("WordPress import", `${h1("WordPress import")}${tabs("import")}<div class="wp-card"><h3>${esc(STATE[j.state])}</h3><p>${esc(j.progress.label)}${j.progress.total ? ` &mdash; ${n_(j.progress.done)} of ${n_(j.progress.total)}${j.progress.label === "Reading the export" ? " bytes" : ""}` : ""}</p>${j.progress.total ? `<progress max="${j.progress.total}" value="${Math.min(j.progress.done, j.progress.total)}"></progress>` : "<progress></progress>"}
<p class="meta">You can leave this page: the work goes on in the background. This page refreshes itself every few seconds.</p><form method="post" action="/admin/import/job/${j.id}/stop">${hidden(req)}<button class="danger">Stop</button></form></div>`, true);
  const optionsView = (req, j, msg) => {
    const o = j.opts || {}, c = j.counts, sec = imp.pages.sections, hosts = j.hosts || [], chosen = new Set(o.hosts || [j.ownHost]);
    return P_("WordPress import", `${h1("WordPress import")}${tabs("import")}${msg ? `<p class="err">${esc(msg)}</p>` : ""}<p><a href="/admin/import/">&larr; Import / Export</a></p>
<div class="wp-card"><h3>${esc((j.site && j.site.title) || "WordPress export")}</h3><p class="meta">${esc((j.site && j.site.link) || "")} &middot; export format ${esc((j.site && j.site.wxr) || "?")}</p>
<table class="wp"><tbody><tr><td>Posts</td><td class="n">${n_(c.posts)}</td></tr><tr><td>Pages</td><td class="n">${n_(c.pages)}</td></tr><tr><td>Pictures and files in the media library</td><td class="n">${n_(c.attachments)}</td></tr><tr><td>Categories / tags</td><td class="n">${n_(j.site.categories)} / ${n_(j.site.tags)}</td></tr><tr><td>Approved comments (not imported)</td><td class="n">${n_(c.comments)}</td></tr><tr><td>Other things (menus, custom post types, revisions: not imported)</td><td class="n">${n_(Object.entries(c.types).filter(([k]) => !["post", "page", "attachment"].includes(k)).reduce((s, [, v]) => s + v, 0))}</td></tr></tbody></table></div>
<form class="wide" method="post" action="/admin/import/job/${j.id}/dryrun">${hidden(req)}<h3>Options</h3>
<label><span><input type="checkbox" name="redirects" value="1"${o.redirects === false ? "" : " checked"}> Make redirects from the old addresses to the new ones (301)</span></label>
<label><span><input type="checkbox" name="drafts" value="1"${o.importDrafts === false ? "" : " checked"}> Also bring in drafts, pending and private posts (as drafts)</span></label>
<label>Pages go to<select name="pageSection">${Object.entries(sec).map(([k, v]) => `<option value="${esc(k)}"${(o.pageSection || "root") === k ? " selected" : ""}>${esc(v.name)}</option>`).join("")}</select></label>
<label><span><input type="checkbox" name="copy" value="1"${o.copyPictures === false ? "" : " checked"}> Copy pictures into the image library (VibePress downloads them from the old site)</span></label>
<p class="meta small">${n_(j.pictures)} different pictures are used. Only hosts you tick are contacted, and never anything on a private network.</p>
${hosts.map(h => `<label><span><input type="checkbox" name="host" value="${esc(h.host)}"${chosen.has(h.host) ? " checked" : ""}> ${esc(h.host)} <span class="meta">(${n_(h.n)} pictures${h.host === j.ownHost ? ", the old site itself" : ""})</span></span></label>`).join("") || '<p class="meta">No pictures were found.</p>'}
<button>Run the dry run</button></form>
<form method="post" action="/admin/import/job/${j.id}/delete" style="margin-top:1rem">${hidden(req)}<button class="danger">Throw this file away</button></form>`);
  };
  const tbl = rows => `<table class="wp"><tbody>${rows.filter(Boolean).map(r => `<tr><td>${r[0]}</td><td class="n">${r[1]}</td></tr>`).join("")}</tbody></table>`;
  const reasons = o => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => `<li>${esc(k)}: <strong>${n_(v)}</strong></li>`).join("");
  const reportHtml = r => {
    const rd = r.redirects, w = r.dry ? "would be" : "were", sk = Object.values(r.skipWhy).reduce((s, v) => s + v, 0);
    return `<div class="wp-card"><h3>${r.dry ? "Dry run report: nothing has been written" : "Import finished"}</h3>
<p class="meta small">${esc(r.at.slice(0, 16).replace("T", " "))} UTC &middot; took ${n_(r.seconds)} s</p>
${tbl([[`Posts ${w} added`, n_(r.posts.create)], [`Pages ${w} added`, n_(r.pages.create)], [`Already here (same address and title), left alone`, n_(r.posts.exists + r.pages.exists)], [`Published / scheduled / drafts`, `${n_(r.status.published)} / ${n_(r.status.scheduled)} / ${n_(r.status.draft)}`], [`Left out`, n_(sk)], [`Could not be imported`, n_(r.posts.fail + r.pages.fail)], [`Different tags (categories and tags together)`, n_(r.tags)], [`Got a new address because theirs was taken`, n_(r.renamed)]])}
${sk ? `<h4>Left out</h4><ul>${reasons(r.skipWhy)}</ul>` : ""}
<h4>Cleaning</h4>${tbl([["Items that had scripts, frames, forms, styles or event handlers (all removed)", n_(r.cleanup.items)], ["Embedded frames turned into plain links (video players and the like)", n_(r.cleanup.iframes)], ["Shortcodes removed or turned into pictures", n_(Object.values(r.shortcodes).reduce((s, v) => s + v, 0))], ["Links between imported pages now pointing at the new address", n_(r.linksRewritten)]])}
${Object.keys(r.shortcodes).length ? `<p class="meta small">Shortcodes: ${esc(Object.entries(r.shortcodes).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => k + " ×" + v).join(", "))}</p>` : ""}
<h4>Pictures</h4>${tbl([["Different pictures to copy", n_(r.pictures.unique)], r.dry ? null : ["Copied", n_(r.pictures.ok)], r.dry ? null : ["Not copied (left pointing at the old site)", n_(r.pictures.failed)], ["Featured pictures placed at the top of a post or page", n_(r.featured)], ["Featured pictures that could not be used", n_(r.featuredMissing)]])}
${r.pictures.failures.length ? `<details><summary>Pictures that failed</summary><ul class="small">${r.pictures.failures.map(f => `<li>${esc(f.url)} &mdash; ${esc(f.err)}</li>`).join("")}</ul></details>` : ""}
<h4>Redirects</h4>${rd.off ? "<p>Switched off.</p>" : tbl([["Planned", n_(rd.planned)], [`${r.dry ? "Would be added" : "Added"}`, n_(rd.accepted)], ["Same address as before, none needed", n_(rd.unchanged)], ["Old address is a live page here, left alone", n_(rd.live)], ["Already have a redirect", n_(rd.already)], ["Refused", n_(rd.rejected)]])}
${rd.rejected ? `<ul class="small">${reasons(rd.reasons)}</ul>` : ""}${rd.liveSamples && rd.liveSamples.length ? `<p class="meta small">Live addresses kept: ${esc(rd.liveSamples.join(", "))}</p>` : ""}
${r.renamedSamples.length ? `<details><summary>New addresses (first ${r.renamedSamples.length})</summary><ul class="small">${r.renamedSamples.map(x => `<li>${esc(x.title)} &rarr; ${esc(x.slug)}</li>`).join("")}</ul></details>` : ""}
${r.failCount ? `<details open><summary>Not imported (${n_(r.failCount)})</summary><ul class="small">${r.failures.map(x => `<li>${esc(x.title)} (#${x.id}): ${esc(x.msg)}</li>`).join("")}</ul></details>` : ""}
${r.warnCount ? `<details><summary>Notes (${n_(r.warnCount)}${r.warnCount > r.warnings.length ? ", first " + r.warnings.length + " shown" : ""})</summary><ul class="small">${r.warnings.map(x => `<li>${esc(x.title)} (#${x.id}): ${esc(x.msg)}</li>`).join("")}</ul></details>` : ""}</div>`;
  };
  const jobView = (req, j, msg) => {
    if (["parsing", "dryrun", "importing"].includes(j.state)) return progressView(req, j);
    if (j.state === "parsed") return optionsView(req, j, msg);
    const head = `${h1("WordPress import")}${tabs("import")}<p><a href="/admin/import/">&larr; Import / Export</a></p>${msg ? `<p class="note">${esc(msg)}</p>` : ""}`;
    if (j.state === "failed" || j.state === "paused") return P_("WordPress import", `${head}<div class="wp-card"><h3>${esc(STATE[j.state])}</h3><p class="err">${esc(j.error)}</p><form method="post" action="/admin/import/job/${j.id}/continue" style="display:inline">${hidden(req)}<button>Continue</button></form> <form method="post" action="/admin/import/job/${j.id}/delete" style="display:inline">${hidden(req)}<button class="danger">Throw it away</button></form></div>`);
    if (j.state === "reported") {
      const r = readJson(jf(j.id, "report.json"), null); if (!r) return P_("WordPress import", `${head}<p class="err">The report is missing. Run the dry run again.</p>`);
      return P_("WordPress import", `${head}${reportHtml(r)}<p><a href="/admin/import/job/${j.id}/results.csv">Download the full list (CSV)</a> &middot; <a href="/admin/import/job/${j.id}/report.json">report.json</a></p>
<form class="wide" method="post" action="/admin/import/job/${j.id}/import">${hidden(req)}<label><span><input type="checkbox" name="confirm" value="1" required> I understand this adds the items above to my live site (I have a <a href="/admin/backup/">backup</a> if I want one).</span></label><button>Import now</button></form>
<form method="post" action="/admin/import/job/${j.id}/options">${hidden(req)}<button>Change the options</button></form>`);
    }
    const r = readJson(jf(j.id, j.state === "undone" ? "report-final.json" : "report-final.json"), null), led = [];
    return P_("WordPress import", `${head}${j.state === "undone" ? `<p class="note">This import was taken back out: ${esc(JSON.stringify(j.undone || {}))}.</p>` : ""}${r ? reportHtml(r) : ""}<p><a href="/admin/import/job/${j.id}/results.csv">Download the full list (CSV)</a>${r ? ` &middot; <a href="/admin/import/job/${j.id}/report.json">report.json</a>` : ""} &middot; <a href="/admin/redirects/">Redirects</a> &middot; <a href="/admin/blog/">Blog</a></p>
${j.state === "done" ? `<p><a href="/admin/import/job/${j.id}/undo">Take this import back out</a></p>` : ""}<form method="post" action="/admin/import/job/${j.id}/delete">${hidden(req)}<button class="danger">Delete the work files</button></form>`);
  };

  /* ============ routes ============ */
  const admin = express.Router();
  const up = multer({ dest: os.tmpdir(), limits: { fileSize: MAX_MB() * 1048576, files: 1 } });
  const withJob = (req, res, f) => { const j = loadJob(req.params.id); if (j) { try { const r = f(j); if (r && r.catch) r.catch(e => { console.error("wpimport:", e); if (!res.headersSent) res.status(500).send("Something went wrong."); else res.end(); }); } catch (e) { console.error("wpimport:", e); res.status(500).send("Something went wrong."); } return; } return res.redirect("/admin/import/?m=" + encodeURIComponent("That import no longer exists.")); };
  admin.get("/", (req, res) => res.send(home(req, String(req.query.m || "").slice(0, 300))));
  admin.post("/upload", (req, res, next) => up.single("wxr")(req, res, err => err ? res.status(400).send(home(req, err.code === "LIMIT_FILE_SIZE" ? "That file is over " + MAX_MB() + " MB." : "The upload did not finish.")) : next()), verifyCsrf, (req, res) => {
    const f = req.file; if (!f) return res.status(400).send(home(req, "Please choose a file."));
    try {
      const fd = fs.openSync(f.path, "r"), b = Buffer.alloc(65536), n = fs.readSync(fd, b, 0, 65536, 0); fs.closeSync(fd);
      const head = b.subarray(0, n).toString("utf8");
      if (!/<rss[\s>]|<channel[\s>]|wp:wxr_version/.test(head)) { fs.rmSync(f.path, { force: true }); return res.status(400).send(home(req, "That does not look like a WordPress export (.xml from Tools > Export).")); }
      if (active) { fs.rmSync(f.path, { force: true }); return res.status(409).send(home(req, "Another import is running. Wait for it to finish or stop it first.")); }
      const id = "wp-" + crypto.randomBytes(4).toString("hex"); fs.mkdirSync(dirOf(id), { recursive: true, mode: 0o700 });
      try { fs.renameSync(f.path, jf(id, "export.xml")); } catch { fs.copyFileSync(f.path, jf(id, "export.xml")); fs.rmSync(f.path, { force: true }); }
      fs.chmodSync(jf(id, "export.xml"), 0o600);
      const j = { id, created: new Date().toISOString(), file: String(f.originalname || "export.xml").replace(/[^\w.\- ]/g, "_").slice(0, 80), size: f.size, state: "parsing", opts: { copyPictures: true, redirects: true, importDrafts: true, pageSection: "root", hosts: null }, progress: { label: "", done: 0, total: 0 } };
      saveJob(j); launch(j, "parse"); res.redirect("/admin/import/job/" + id);
    } catch (e) { fs.rmSync(f.path, { force: true }); res.status(400).send(home(req, "The file could not be read.")); }
  });
  admin.get("/job/:id", (req, res) => withJob(req, res, j => res.send(jobView(req, j, String(req.query.m || "").slice(0, 300)))));
  admin.post("/job/:id/options", verifyCsrf, (req, res) => withJob(req, res, j => { if (j.state === "reported") { j.state = "parsed"; saveJob(j); } res.redirect("/admin/import/job/" + j.id); }));
  admin.post("/job/:id/dryrun", verifyCsrf, (req, res) => withJob(req, res, j => {
    if (j.state !== "parsed") return res.redirect("/admin/import/job/" + j.id);
    const b = req.body || {}, secs = imp.pages.sections, own = new Set((j.hosts || []).map(h => h.host));
    j.opts = { redirects: b.redirects === "1", importDrafts: b.drafts === "1", copyPictures: b.copy === "1", pageSection: secs[b.pageSection] ? b.pageSection : "root", hosts: [].concat(b.host || []).map(String).filter(h => own.has(h)) };
    if (!launch(j, "dry")) return res.status(409).send(optionsView(req, j, "Another import is running. Wait for it to finish or stop it first."));
    res.redirect("/admin/import/job/" + j.id);
  }));
  admin.post("/job/:id/import", verifyCsrf, (req, res) => withJob(req, res, j => {
    if (j.state !== "reported" || (req.body || {}).confirm !== "1") return res.redirect("/admin/import/job/" + j.id);
    if (!launch(j, "real")) return res.status(409).send(jobView(req, j, "Another import is running."));
    res.redirect("/admin/import/job/" + j.id);
  }));
  admin.post("/job/:id/stop", verifyCsrf, (req, res) => withJob(req, res, j => { if (active && active.id === j.id) active.stop = true; res.redirect("/admin/import/job/" + j.id); }));
  admin.post("/job/:id/continue", verifyCsrf, (req, res) => withJob(req, res, j => {
    if (j.state === "paused" || j.state === "failed") { if (!launch(j, j.mode || "dry")) return res.status(409).send(jobView(req, j, "Another import is running.")); }
    res.redirect("/admin/import/job/" + j.id);
  }));
  admin.post("/job/:id/delete", verifyCsrf, (req, res) => withJob(req, res, j => {
    if (active && active.id === j.id) return res.redirect("/admin/import/job/" + j.id + "?m=" + encodeURIComponent("Stop it first."));
    fs.rmSync(dirOf(j.id), { recursive: true, force: true }); res.redirect("/admin/import/?m=" + encodeURIComponent("Work files deleted. Anything already imported stays on the site."));
  }));
  admin.get("/job/:id/report.json", (req, res) => withJob(req, res, j => { const r = readJson(jf(j.id, j.state === "reported" ? "report.json" : "report-final.json"), null); if (!r) return res.status(404).send("No report"); res.set("Content-Disposition", 'attachment; filename="wordpress-import-report.json"').json(r); }));
  admin.get("/job/:id/results.csv", (req, res) => withJob(req, res, async j => {
    const f = jf(j.id, ["done", "undone"].includes(j.state) ? "results.ndjson" : "dry-results.ndjson");
    res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="wordpress-import-list.csv"' }); res.write("wordpress_id,type,title,result,status,new_address,old_address,note\n");
    for await (const l of lines(f)) { let x; try { x = JSON.parse(l); } catch { continue; } if (!res.write([x.id, x.type, x.title, x.action, x.status || "", x.url || "", x.old || "", x.note || ""].map(csvCell).join(",") + "\n")) await new Promise(r => res.once("drain", r)); }
    res.end();
  }));
  admin.get("/job/:id/undo", (req, res) => withJob(req, res, j => res.send(P_("Take import back out", `${h1("Take this import back out?")}<p>This removes the posts, pages, pictures and redirects this import added, but only the ones that are still exactly as they were imported. Anything you have edited since, and any picture a post or page still shows, stays and is listed.</p><form method="post" action="/admin/import/job/${j.id}/undo">${hidden(req)}<button class="danger">Yes, take it back out</button></form><p><a href="/admin/import/job/${j.id}">Cancel</a></p>`))));
  admin.post("/job/:id/undo", verifyCsrf, (req, res) => withJob(req, res, async j => {
    if (j.state !== "done" || active) return res.redirect("/admin/import/job/" + j.id);
    const led = []; for await (const l of lines(jf(j.id, "ledger.ndjson"))) { try { led.push(JSON.parse(l)); } catch { /* skip */ } }
    const sum = { removed: 0, changed: 0, missing: 0 }, add = s => { sum[s] = (sum[s] || 0) + 1; };
    for (const x of led.filter(x => x.t === "post")) add(imp.blog.remove(x.ref, x.hash));
    for (const x of led.filter(x => x.t === "page")) add(await imp.pages.remove(x.ref, x.hash));
    for (const s of imp.images.removeBatch(led.filter(x => x.t === "image"))) add(s);
    const rules = led.filter(x => x.t === "rule").map(x => x.ref); if (rules.length) sum.redirects = redirects.removeMany(rules);
    j.state = "undone"; j.undone = sum; saveJob(j); res.redirect("/admin/import/job/" + j.id);
  }));
  if (exportRouter) admin.use("/export", exportRouter);
  return { admin, start, _active: () => active, _jobs: allJobs, _launch: launch };
};

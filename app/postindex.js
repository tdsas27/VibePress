/* Post index: ONE in-memory list of the blog posts in data/posts, shared by the blog pages, the RSS feed, recent.json, the sitemap,
   social-post suggestions and site search, so none of them reads every post file again for every request.

   How it stays right:
   - Every post file is remembered with its size and modified time. A scan (readdir + one stat per file) re-reads ONLY files whose size or
     modified time changed, forgets deleted files, and rebuilds the sorted lists only if something changed.
   - Scans are throttled (default: at most one per second, VP_POSTS_CHECK_MS to change it; 0 = check on every read). Writers inside this app
     (blog admin, content bundles) call touch(slug) after writing so they never wait for a scan.
   - Search asks for a fresh scan (fingerprint(), entries()), so a post edited by hand is never missed there.
   Scheduled posts (status "scheduled" + publishAt, see schedule.js): the index remembers the earliest waiting publishAt. The first read after that
   moment rebuilds the lists (no file is read or written, no cron job), so a scheduled post turns up in the blog, tags, RSS, recent.json, the
   sitemap and search exactly when its time passes. live() holds posts that are published now, including scheduled ones whose time has passed.
   Records handed out are shared and frozen: never change them; make a copy. Work that is costly per post (rendering an excerpt) is kept
   with memo(record, key, fn); it disappears together with the record when the file changes. */
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { inside } = require("./safepath"), sched = require("./schedule");

const slugify = s => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
const postsDir = () => process.env.VP_POSTS_DIR || path.join(__dirname, "data", "posts");
const pageSize = () => { const n = parseInt(process.env.VP_BLOG_PAGE_SIZE, 10); return n >= 1 && n <= 100 ? n : 10; };
const checkMs = () => { const n = Number(process.env.VP_POSTS_CHECK_MS); return process.env.VP_POSTS_CHECK_MS !== undefined && process.env.VP_POSTS_CHECK_MS !== "" && isFinite(n) && n >= 0 ? n : 1000; };

// paginate(list, "2", 10) -> { items, page, pages, total, size, outOfRange }. Anything that is not a whole number counts as page 1.
const paginate = (list, param, size = pageSize()) => {
  const pages = Math.max(1, Math.ceil(list.length / size)), s = String(param === undefined ? "" : param);
  let n = /^\d{1,7}$/.test(s) ? parseInt(s, 10) : 1; if (n < 1) n = 1;
  if (n > pages) return { items: [], page: n, pages, total: list.length, size, outOfRange: true };
  return { items: list.slice((n - 1) * size, n * size), page: n, pages, total: list.length, size, outOfRange: false };
};

// A "stamp" says when what a memo was made from has changed in a way no post file shows (a reusable block was edited, see blocks.js):
// the memos and the derived values (feeds) start again whenever the stamp changes. With no stamp set nothing changes.
let stampFn = () => "", memos = new WeakMap(), memoStamp = "";
const setStamp = fn => { stampFn = typeof fn === "function" ? fn : () => ""; };
const memo = (rec, key, fn) => {
  const st = stampFn(); if (st !== memoStamp) { memos = new WeakMap(); memoStamp = st; }
  let m = memos.get(rec); if (!m) { m = {}; memos.set(rec, m); } return Object.prototype.hasOwnProperty.call(m, key) ? m[key] : (m[key] = fn());
};

const open = new Map();
const forDir = dir => { const key = path.resolve(String(dir)); let i = open.get(key); if (!i) { i = make(key); open.set(key, i); } return i; };

function make(dir) {
  const files = new Map();                       // file name -> { mtimeMs, size, rec | null (unreadable) }
  const stats = { scans: 0, statCalls: 0, fileReads: 0, rebuilds: 0 };
  let built = null, dirty = true, lastScan = -Infinity, builtAt = -Infinity, version = 0;
  const derivedCache = new Map();
  const listeners = [];                         // onTouch(fn): told (the slug) after a writer in this app changed, added or removed a post file

  const readOne = name => {                      // one file -> files map; returns true if the remembered state changed
    let st; try { st = fs.statSync(inside(dir, name)); stats.statCalls++; } catch { return files.delete(name); }
    if (!st.isFile()) return files.delete(name);
    const prev = files.get(name);
    if (prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size) return false;
    let rec = null; stats.fileReads++;
    try { rec = JSON.parse(fs.readFileSync(inside(dir, name), "utf8")); } catch { rec = null; }
    if (!rec || typeof rec !== "object" || Array.isArray(rec)) rec = null; else {
      // earlier versions (history.js) stay in the file: they are never held in memory or handed to the public code. Only a hidden count is kept.
      const n = Array.isArray(rec.history) ? rec.history.length : 0; delete rec.history; Object.defineProperty(rec, "historyCount", { value: n, enumerable: false });
      if (Array.isArray(rec.tags)) Object.freeze(rec.tags); if (Array.isArray(rec.categories)) Object.freeze(rec.categories); Object.freeze(rec); }
    files.set(name, { mtimeMs: st.mtimeMs, size: st.size, rec });
    return true;
  };

  const scan = () => {
    stats.scans++; lastScan = Date.now();
    let names; try { names = fs.readdirSync(dir).filter(f => f.endsWith(".json")); } catch { names = []; }
    const seen = new Set(names);
    for (const n of names) if (readOne(n)) dirty = true;
    for (const n of [...files.keys()]) if (!seen.has(n)) { files.delete(n); dirty = true; }
  };

  const rebuild = () => {
    stats.rebuilds++; version++; dirty = false; derivedCache.clear();
    const now = Date.now(), entries = []; let nextDue = Infinity; builtAt = now;
    for (const [name, f] of files) if (f.rec) {
      const rec = f.rec, state = sched.stateOf(rec, now), due = sched.dueMs(rec, now); if (due !== null && due < nextDue) nextDue = due;
      entries.push({ name, slug: name.slice(0, -5), rec, state, ms: sched.whenMs(rec) });
    }
    entries.sort((a, b) => a.ms !== b.ms ? b.ms - a.ms : a.name < b.name ? -1 : 1);       // newest first; a scheduled post is dated by its publishAt
    const liveE = entries.filter(e => e.state === "published"), tags = new Map(), cats = new Map(), bySlug = new Map(), liveBySlug = new Map();
    for (const e of entries) bySlug.set(e.slug, e.rec);
    for (const e of liveE) {
      liveBySlug.set(e.slug, e.rec);
      const mine = new Set(); for (const t of Array.isArray(e.rec.tags) ? e.rec.tags : []) { const s = slugify(t); if (s) mine.add(s); }
      for (const s of mine) { if (!tags.has(s)) tags.set(s, []); tags.get(s).push(e.rec); }
      const mc = new Set(); for (const c of Array.isArray(e.rec.categories) ? e.rec.categories : []) { const s = slugify(c); if (s) mc.add(s); }   // categories work like tags here; which keys exist is decided by categories.js
      for (const s of mc) { if (!cats.has(s)) cats.set(s, []); cats.get(s).push(e.rec); }
    }
    for (const l of tags.values()) Object.freeze(l);
    for (const l of cats.values()) Object.freeze(l);
    const h = crypto.createHash("sha1");                          // changes when a file changes AND when a scheduled post goes live
    for (const n of [...files.keys()].sort()) { const f = files.get(n); h.update(n + f.size + ":" + f.mtimeMs + ":" + (f.rec ? sched.stateOf(f.rec, now) : "-") + "\n"); }
    const lh = crypto.createHash("sha1");                         // changes only when the PUBLIC set (or what the sitemap says about it) changes
    for (const e of liveE) lh.update(e.slug + ":" + (e.rec.updated || "") + ":" + e.ms + "\n");
    built = { entries: Object.freeze(entries), records: Object.freeze(entries.map(e => e.rec)), live: Object.freeze(liveE.map(e => e.rec)), liveEntries: Object.freeze(liveE), tags, cats, bySlug, liveBySlug, nextDue, fp: h.digest("hex"), liveFp: lh.digest("hex") };
  };

  const ensure = force => {
    const n = Date.now();                                         // a clock that was set back (n < lastScan) counts as "time to look again"
    if (force || !built || n < lastScan || n - lastScan >= checkMs()) scan();
    if (built && (built.nextDue <= n || n < builtAt)) dirty = true;   // a scheduled post's time has passed (or the clock went back): rebuild the lists, no file is read
    if (dirty || !built) rebuild();
    return built;
  };

  return {
    dir, stats, version: () => { ensure(); return version; },
    all: () => ensure().records,                                      // every post, newest first (drafts too)
    live: () => ensure().live,                                        // posts that are published now (scheduled ones once their time has passed), newest first
    getLive: slug => ensure().liveBySlug.get(String(slug)) || null,   // by file name, only if it is visible to visitors right now
    nextDue: () => ensure().nextDue,                                  // when the next waiting scheduled post goes live (ms), Infinity if none
    liveFingerprint: () => ensure(true).liveFp,                       // changes only when the public list (or a public post's updated date) changes
    entries: () => ensure(true).entries,                              // { name, slug, rec, state } for every post, after a fresh scan
    get: slug => ensure().bySlug.get(String(slug)) || null,           // by file name (slug.json)
    tag: tagSlug => ensure().tags.get(String(tagSlug)) || [],         // published posts with this tag (slugified), newest first
    cat: catSlug => ensure().cats.get(String(catSlug)) || [],         // published posts in this category (key), newest first
    fingerprint: () => ensure(true).fp,                               // changes whenever any post file is added, removed or changed, or a scheduled post goes live
    touch(slug) { if (readOne(String(slug) + ".json")) { dirty = true; for (const fn of listeners) { try { fn(String(slug)); } catch { /* a listener must never break a save */ } } } },   // call after writing or deleting a post file in this app
    onTouch(fn) { if (typeof fn === "function") listeners.push(fn); },   // the JSON API (jsonapi.js) uses this to take a post that was just hidden or deleted off the public files within seconds
    invalidate() { lastScan = -Infinity; },                           // next read scans again
    // derived(name, extraKey, fn): keep one computed value per index version (feeds, for example)
    derived(name, extra, fn) { ensure(); const k = name + "\0" + stampFn() + "\0" + extra, c = derivedCache.get(k); if (c) return c.v; const v = fn(); derivedCache.set(k, { v }); return v; }
  };
}

module.exports = { forDir, slugify, postsDir, pageSize, paginate, memo, setStamp, stateOf: sched.stateOf, isLive: sched.isLive, when: sched.when };

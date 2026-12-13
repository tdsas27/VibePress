/* Where is each library picture used? Looks through everything VibePress keeps text in and reports, per picture, the places that show it.
   Sources: blog posts (current text), Pages (current text), Apps, Links, Categories, the footer file, brand.json, and the HTML/CSS/JS files that sit in
   the site folder without having been made by VibePress. Earlier versions kept by Revision history are looked at too, but only to tell
   "unused" from "only in old versions": a picture that only an old version shows is still reported (and never deleted without a warning).
   A reference is any text /uploads/<16 hex>.<ext>, also the -t / -<width> / .avif files of the same picture.
   The result says whether the look-through was complete. If it was not (too many or too large site files), nothing may be deleted in bulk. */
const fs = require("fs"), path = require("path");
const store = require("./store"), postindex = require("./postindex"), blocksMod = require("./blocks"), { inside } = require("./safepath");

const REF = /\/uploads\/([0-9a-f]{16})(?:-(?:t|\d{2,4}))?\.(?:webp|jpg|png|gif|avif)/g;
const idsIn = text => { const s = new Set(); if (typeof text !== "string" || text.indexOf("/uploads/") < 0) return s; REF.lastIndex = 0; let m; while ((m = REF.exec(text))) s.add(m[1]); return s; };

// Description (alt text) of each library picture in a piece of text: Markdown ![alt](/uploads/x.webp) and <img alt="..."> tags. id -> [alt, ...]
const MD_IMG = /!\[([^\]]*)\]\(\s*<?(\/uploads\/[^)\s>]+)/g;
const HTML_IMG = /<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
const attr = (tag, name) => { const m = new RegExp("\\s" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')", "i").exec(tag); return m ? (m[1] !== undefined ? m[1] : m[2]) : null; };
const altsIn = text => {
  const out = new Map(), add = (src, alt) => { for (const id of idsIn(src)) { if (!out.has(id)) out.set(id, []); out.get(id).push(String(alt || "").trim()); } };
  if (typeof text !== "string" || text.indexOf("/uploads/") < 0) return out;
  let m; MD_IMG.lastIndex = 0; while ((m = MD_IMG.exec(text))) add(m[2], m[1]);
  HTML_IMG.lastIndex = 0; while ((m = HTML_IMG.exec(text))) { const src = attr(m[0], "src"); if (src) add(src, attr(m[0], "alt")); }
  return out;
};

const FILES = [["links.json", "link"], ["categories.json", "category"], ["footer.json", "footer"]];
const SKIP_TOP = new Set(["uploads", "shared", "scripts", "downloads", "x", "node_modules", ".well-known", "search"]);
const MAX_FILES = 4000, MAX_BYTES = 2 * 1024 * 1024;
let cache = null;
exports.invalidate = () => { cache = null; };

const walk = (root, visit) => {                                       // site folder, bounded; returns false when it had to stop early
  let n = 0, complete = true; const stack = [""];
  while (stack.length) {
    const rel = stack.pop(); let ents; try { ents = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      if (e.name.startsWith(".") && e.name !== ".well-known") continue;
      const r = rel ? rel + "/" + e.name : e.name;
      if (e.isDirectory()) { if (!rel && SKIP_TOP.has(e.name)) continue; stack.push(r); continue; }
      if (!e.isFile() || !/\.(html?|css|js)$/i.test(e.name)) continue;
      if (++n > MAX_FILES) return false;
      if (visit(r) === false) complete = false;
    }
  }
  return complete;
};

/* scan({ fresh }) -> { at, complete, notes, byId: Map(id -> { uses: [{kind,label,title,edit,view,alts[]}], onlyOld: bool }) }
   A scan is kept for 5 seconds so a page with many questions does not repeat it; fresh: true always looks again (use it before deleting). */
exports.scan = ({ fresh = false } = {}) => {
  if (!fresh && cache && Date.now() - cache.at < 5000) return cache;
  const byId = new Map(), notes = []; let complete = true;
  const use = (id, u) => { let e = byId.get(id); if (!e) { e = { uses: [], onlyOld: false }; byId.set(id, e); } e.uses.push(u); };
  const old = new Map();                                              // id -> list of places whose OLD versions show it
  const addOld = (id, u) => { if (!old.has(id)) old.set(id, []); old.get(id).push(u); };
  const place = (text, base, alts) => {                              // one place that shows pictures
    for (const id of idsIn(text)) { const a = alts && alts.get(id); use(id, Object.assign({}, base, { alts: a ? a : null })); }
  };

  // blog posts: the index holds the current text; a post with earlier versions is read again from its file only to see what the OLD text shows
  const idx = postindex.forDir(postindex.postsDir());
  for (const p of idx.all()) {
    const base = { kind: "post", label: "Post", title: String(p.title || p.slug || "(untitled)"), edit: "/admin/blog/edit/" + encodeURIComponent(String(p.slug || "")), view: p.status === "published" ? "/blog/" + encodeURIComponent(String(p.slug || "")) : "", state: p.status || "" };
    const text = JSON.stringify(p);
    place(text, base, altsIn(typeof p.body === "string" ? p.body : ""));
    if (p.historyCount > 0) {
      try {
        const raw = fs.readFileSync(inside(postindex.postsDir(), String(p.slug) + ".json"), "utf8"), now = idsIn(text);
        for (const id of idsIn(raw)) if (!now.has(id)) addOld(id, base);
      } catch { /* a file that vanished between the index and now: nothing to add */ }
    }
  }
  // pages: current content and the old Markdown kept after a conversion; earlier versions live in the same record
  for (const p of store.read("pages.json", [])) {
    if (!p || typeof p !== "object") continue;
    const cur = JSON.stringify(p, (k, v) => (k === "history" ? undefined : v)), full = JSON.stringify(p);
    const base = { kind: "page", label: "Page", title: String(p.title || p.slug || "(untitled)"), edit: "/admin/pages/edit/" + encodeURIComponent(String(p.id || "")), view: p.status === "published" ? "/" + (p.section && p.section !== "root" ? String(p.section) + "/" : "") + String(p.slug || "") + "/" : "", state: p.status || "" };
    const a = altsIn(String(p.content || "")); for (const [id, l] of altsIn(String(p.markdown || ""))) a.set(id, (a.get(id) || []).concat(l));
    place(cur, base, a);
    if (full !== cur) { const now = idsIn(cur); for (const id of idsIn(full)) if (!now.has(id)) addOld(id, base); }
  }
  // reusable blocks: a picture inside a block is in use (by the block), whether or not a page uses the block yet; earlier versions count as "only in old versions"
  for (const b of blocksMod.readRaw()) {
    const cur = JSON.stringify(b, (k, v) => (k === "history" ? undefined : v)), full = JSON.stringify(b);
    const base = { kind: "block", label: "Block", title: String(b.title || b.name), edit: "/admin/blocks/edit/" + encodeURIComponent(String(b.name)), view: "", state: "" };
    place(cur, base, altsIn(String(b.body || "")));
    if (full !== cur) { const now = idsIn(cur); for (const id of idsIn(full)) if (!now.has(id)) addOld(id, base); }
  }
  for (const a of store.read("apps.json", [])) {
    if (!a || typeof a !== "object") continue;
    place(JSON.stringify(a), { kind: "app", label: "App", title: String(a.name || a.slug || "(unnamed app)"), edit: "/admin/apps/edit/" + encodeURIComponent(String(a.slug || "")), view: "" });
  }
  for (const [file, kind] of FILES) {
    const v = store.read(file, null); if (v === null) continue;
    for (const item of Array.isArray(v) ? v : [v]) if (item && typeof item === "object") place(JSON.stringify(item), { kind, label: kind === "link" ? "Link" : kind === "category" ? "Category" : "Footer", title: String(item.title || item.name || item.slug || file), edit: kind === "link" ? "/admin/links/edit/" + encodeURIComponent(String(item.slug || "")) : kind === "category" ? "/admin/categories/" : "/admin/site/", view: "" });
  }
  try { place(JSON.stringify(require("./brandfile").read()), { kind: "site", label: "Site settings", title: "Site settings (brand.json: banner, section pictures, share image)", edit: "/admin/theme/", view: "" }); } catch { /* no brand file */ }

  // files in the site folder that VibePress did not make (hand-made pages, scripts, styles). Pages made in Admin > Pages are skipped here: they are covered above.
  const SITE = process.env.SITE_DIR || "/var/www/vibepress/site";
  const made = new Set(store.read("pages.json", []).filter(p => p && p.slug).map(p => ((p.section && p.section !== "root" && /^[a-z0-9-]{1,40}$/.test(String(p.section)) ? p.section + "/" : "") + p.slug + "/index.html")));
  let big = 0;
  const ok = walk(SITE, rel => {
    if (made.has(rel)) return true;
    let f; try { f = inside(SITE, rel); } catch { return true; }
    let st; try { st = fs.statSync(f); } catch { return true; }
    if (st.size > MAX_BYTES) { big++; return false; }
    let text; try { text = fs.readFileSync(f, "utf8"); } catch { return true; }
    if (text.slice(0, 4096).includes("Generated by VibePress")) return true;
    place(text, { kind: "file", label: "Site file", title: "/" + rel, edit: "", view: /\.html?$/i.test(rel) ? "/" + rel.replace(/index\.html?$/i, "") : "" }, altsIn(text));
    return true;
  });
  if (!ok) { complete = false; notes.push(big ? `${big} site file(s) over 2 MB were not read.` : `The site folder holds more than ${MAX_FILES} script, style or page files; the look-through stopped early.`); }

  for (const [id, places] of old) { const e = byId.get(id); if (e) continue; byId.set(id, { uses: [], onlyOld: true, oldPlaces: places }); }
  cache = { at: Date.now(), complete, notes, byId };
  return cache;
};

// Handy for the admin pages: the uses of one picture name, with "no description here" worked out.
exports.usesOf = (scan, name, decorative) => {
  const e = scan.byId.get(String(name).slice(0, 16));
  if (!e) return { uses: [], onlyOld: false, oldPlaces: [], missingAlt: 0 };
  let missingAlt = 0;
  const uses = e.uses.map(u => { const miss = !decorative && Array.isArray(u.alts) && u.alts.some(a => !a); if (miss) missingAlt++; return Object.assign({}, u, { missingAlt: miss }); });
  return { uses, onlyOld: !!e.onlyOld, oldPlaces: e.oldPlaces || [], missingAlt };
};

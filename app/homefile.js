/* The home page choice (Admin > Home page): the built-in default page, or an HTML page the owner uploaded.
   This file holds everything that does not need a web server, so render-site.js (which runs on its own, from update.sh, install.sh and the
   container start) and the admin page read the choice the same way.
     data/home.json        { mode: "default" | "custom", wrap: true|false, file: { name, size, at, sha256 } | null }
     data/home-page.html   the uploaded page, exactly as it was uploaded (never inside the site folder, so nothing can fetch it by address)
   A zip may also be uploaded: its main page becomes home-page.html and its other files are kept in data/home-files/ (same folder layout as in the zip),
   and render-site.js copies them into the site folder at the top level, so the page's relative links (style.css, images/a.png) and root links
   (/assets/app.js) both work. data/home-published.json lists what was copied, so a later render removes exactly those files and nothing else.
   render-site.js writes site/index.html from it. If the uploaded page is missing or no longer passes check(), the default page is written
   instead: a broken upload can never leave the site without a home page. */
const fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto");
const zip = require("./zipread");

const LIMIT = 2 * 1024 * 1024;                              // 2 MB for the page itself (a single .html, or the main page inside a zip)
const ZIP = { max: 25 * 1048576, files: 500, total: 50 * 1048576, one: 10 * 1048576, lenient: true };   // a zip: 25 MB uploaded, at most 500 files, 50 MB unpacked, 10 MB per file
const EXT = new Set("html htm css js mjs json map txt xml svg png jpg jpeg gif webp avif ico bmp woff woff2 ttf otf eot mp3 m4a ogg wav mp4 webm pdf webmanifest csv md".split(" "));
const MIME = { html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", json: "application/json; charset=utf-8", map: "application/json; charset=utf-8", txt: "text/plain; charset=utf-8", xml: "application/xml; charset=utf-8", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon", bmp: "image/bmp", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", eot: "application/vnd.ms-fontobject", mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", wav: "audio/wav", mp4: "video/mp4", webm: "video/webm", pdf: "application/pdf", webmanifest: "application/manifest+json", csv: "text/csv; charset=utf-8", md: "text/plain; charset=utf-8" };
// top-level names that belong to the site (its addresses, its sections, files it generates): a zip may never use them. Existing folders and files are checked as well.
const TAKEN = new Set(["shared", "support", "games", "other", "tools", "apps", "blog", "links", "go", "feedback", "get", "uploads", "downloads", "scripts", "signpost", "admin", "backup", "search", "index", "x", "home", "items", "rest", "root", "node-modules", "privacy", "cookies", "security", "api", "tag", "tags", "category", "categories", "index.html", "404.html", "robots.txt", "sitemap.xml", "rss.xml", "search-index.json", "security.txt", ".well-known"]);
const SITE = () => process.env.SITE_DIR || path.join(__dirname, "..", "site");
const dir = () => process.env.VP_DATA_DIR || path.join(__dirname, "data");
const STATE = () => path.join(dir(), "home.json"), PAGE = () => path.join(dir(), "home-page.html"), FILES = () => path.join(dir(), "home-files"), PUBLISHED = () => path.join(dir(), "home-published.json");

const sha = b => crypto.createHash("sha256").update(b).digest("hex");
const cleanName = n => String(n || "").replace(/^.*[\\/]/, "").replace(/[\u0000-\u001f\u007f\u2028\u2029<>"'`]/g, "").trim().slice(0, 80) || "home.html";   // a label only: never used as a path

function state() {
  let s = {}; try { s = JSON.parse(fs.readFileSync(STATE(), "utf8")); } catch { /* no choice made yet: the default page */ }
  if (!s || typeof s !== "object" || Array.isArray(s)) s = {};
  const f = s.file && typeof s.file === "object" ? s.file : null;
  return { mode: s.mode === "custom" ? "custom" : "default", wrap: s.wrap === true,
    file: f ? { name: cleanName(f.name), size: Number(f.size) || 0, at: String(f.at || "").slice(0, 40), sha256: /^[0-9a-f]{64}$/.test(f.sha256 || "") ? f.sha256 : "",
      kind: f.kind === "zip" ? "zip" : "html", files: Math.max(0, Number(f.files) || 0), bytes: Math.max(0, Number(f.bytes) || 0), main: f.main ? cleanName(f.main) : "",
      left: Array.isArray(f.left) ? f.left.slice(0, 20).map(x => String(x).replace(/[\u0000-\u001f\u007f<>"'`]/g, "").slice(0, 120)) : [], leftCount: Math.max(0, Number(f.leftCount) || 0) } : null };
}
function saveState(s) {
  const f = STATE(), t = f + ".tmp";
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  fs.writeFileSync(t, JSON.stringify(s, null, 2), { mode: 0o600 }); fs.renameSync(t, f);
}
const readPage = () => { try { return fs.readFileSync(PAGE()); } catch { return null; } };
function savePage(buf) {
  const f = PAGE(), t = f + ".tmp";
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  fs.writeFileSync(t, buf, { mode: 0o600 }); fs.renameSync(t, f);
}
const removeMain = () => { try { fs.rmSync(PAGE(), { force: true }); } catch { /* nothing to remove */ } };
const removePage = () => { removeMain(); try { fs.rmSync(FILES(), { recursive: true, force: true }); } catch { /* nothing to remove */ } };

/* Is this buffer a page we will publish? errors stop it; notes are plain-language things worth knowing (they never stop it). */
function check(buf, opts) {
  const errors = [], notes = [];
  if (!Buffer.isBuffer(buf)) return { ok: false, errors: ["No file was received."], notes, text: "" };
  if (!buf.length) return { ok: false, errors: ["That file is empty."], notes, text: "" };
  if (buf.length > LIMIT) return { ok: false, errors: [`That file is ${(buf.length / 1048576).toFixed(1)} MB. A home page can be at most ${LIMIT / 1048576} MB. Put pictures in Admin > Images and point to them instead of embedding them.`], notes, text: "" };
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); }
  catch { return { ok: false, errors: ["That file is not UTF-8 text. Open it in an editor and save it as UTF-8, then upload it again."], notes, text: "" }; }
  text = text.replace(/^\uFEFF/, "");
  if (text.includes("\u0000")) return { ok: false, errors: ["That file contains binary data, so it is not a web page."], notes, text: "" };
  if (!/<!doctype\s+html|<html[\s>]|<body[\s>]/i.test(text)) return { ok: false, errors: ["That does not look like a complete web page. It should start with <!DOCTYPE html> and have <html> and <body> tags."], notes, text: "" };

  const scripts = (text.match(/<script\b/gi) || []).length;
  if (scripts) notes.push(`The page has ${scripts} script${scripts === 1 ? "" : "s"}. They run on your site exactly as written, so only upload a page you wrote or trust.`);
  const hosts = new Set(); for (const m of text.matchAll(/<(?:script|link|img|iframe|source|video|audio)\b[^>]*?\b(?:src|href)\s*=\s*["']?(https?:)?\/\/([^\/"'\s>:?#]+)/gi)) hosts.add(m[2].toLowerCase());
  if (hosts.size) notes.push(`The page loads things from other websites (${[...hosts].slice(0, 5).join(", ")}${hosts.size > 5 ? ", ..." : ""}). Visitors' browsers will contact them, and the page needs them to be online.`);
  if (!/<title[\s>]/i.test(text)) notes.push("The page has no <title>. Search engines and browser tabs will show a blank title.");
  if (!/<meta[^>]+name\s*=\s*["']viewport["']/i.test(text)) notes.push("The page has no viewport tag, so it may look tiny on a phone. Add <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"> in the <head>.");
  if (/<form\b/i.test(text)) notes.push("The page has a form. VibePress does not receive what it sends unless its action points at something that does (a plugin, or the Feedback form).");
  if (!(opts && opts.bundle) && /(?:src|href)\s*=\s*["'](?!https?:|\/|#|mailto:|tel:|data:|javascript:)[^"']+/i.test(text)) notes.push("The page uses relative links or pictures (like images/a.png). Only this one file is uploaded, so those will be missing. Upload a zip with the page and its files instead, or use full addresses, or put pictures in Admin > Images and link to /uploads/... .");
  return { ok: true, errors, notes, text };
}

/* ---- zip bundles ---- */
const isZip = b => Buffer.isBuffer(b) && b.length > 3 && b[0] === 0x50 && b[1] === 0x4b;
const walk = (base, rel) => { let out = []; let list = []; try { list = fs.readdirSync(path.join(base, rel), { withFileTypes: true }); } catch { return out; }
  for (const d of list.sort((a, b) => a.name < b.name ? -1 : 1)) { const r = rel ? rel + "/" + d.name : d.name; if (d.isDirectory()) out = out.concat(walk(base, r)); else if (d.isFile()) out.push(r); } return out; };
const listFiles = () => walk(FILES(), "").slice(0, ZIP.files + 50);
const fileAbs = rel => require("./safepath").inside(FILES(), rel);

/* Links in the main page that point at files the zip does not contain (only plain src/href/poster values; CSS url() inside style attributes and blocks too). */
function missingRefs(text, have) {
  const miss = new Set(), seen = new Set(have);
  const test = raw => {
    let u = String(raw || "").trim(); if (!u || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\{|<|\$)/i.test(u)) return;
    u = u.split("#")[0].split("?")[0]; if (!u) return;
    try { u = decodeURIComponent(u); } catch { return; }
    if (u.startsWith("/")) { const top = u.slice(1).split("/")[0].toLowerCase(); if (!top || TAKEN.has(top)) return; u = u.slice(1); }
    const parts = []; for (const seg of u.split("/")) { if (seg === "" || seg === ".") continue; if (seg === "..") { if (!parts.length) return; parts.pop(); } else parts.push(seg); }
    const n = parts.join("/"); if (!n || n.endsWith("/")) return;
    if (!seen.has(n) && !seen.has(n + "/index.html") && !/\.(?:html?|php)$/i.test(n) && /\.[a-z0-9]{2,5}$/i.test(n)) miss.add(n);
  };
  for (const m of text.matchAll(/<[^>]+?\b(?:src|href|poster|data-src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) test(m[1] !== undefined ? m[1] : m[2]);
  for (const m of text.matchAll(/url\(\s*["']?([^"')\s]+)["']?\s*\)/gi)) test(m[1]);
  return [...miss].slice(0, 8);
}

/* Read an upload: a single page, or a zip holding a page and its files. -> { ok, errors, notes, kind, text, main (Buffer), files: [{ path, data }], left: [names], name }
   The zip is never unpacked to disk (zipread.js); only a plain, safe set of file types is taken; the page may be at the top of the zip or inside its single top folder. */
function readUpload(buf, siteDir) {
  if (!isZip(buf)) { const c = check(buf); return Object.assign(c, { kind: "html", main: buf, files: [], left: [] }); }
  const bad = e => ({ ok: false, errors: [e], notes: [], kind: "zip", text: "", main: null, files: [], left: [] });
  if (buf.length > ZIP.max) return bad(`That zip is ${(buf.length / 1048576).toFixed(1)} MB. The most is ${ZIP.max / 1048576} MB.`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-home-")), zf = path.join(tmp, "up.zip");
  try {
    fs.writeFileSync(zf, buf, { mode: 0o600 });
    const L = zip.list(zf, ZIP); if (!L.ok) return bad(L.error);
    let ents = L.entries.map(e => ({ orig: e.name, size: e.size, rel: e.name })); const left = L.left.slice();
    const tops = new Set(ents.map(e => e.orig.includes("/") ? e.orig.split("/")[0] : ""));
    if (tops.size === 1 && !tops.has("")) for (const e of ents) e.rel = e.orig.slice(e.orig.indexOf("/") + 1);   // everything is inside one folder: that folder is the "same level"
    const keep = [];
    for (const e of ents) { const ext = (e.rel.split(".").pop() || "").toLowerCase(); if (!e.rel.includes(".") || !EXT.has(ext)) left.push(e.orig); else keep.push(e); }
    const htmls = keep.filter(e => !e.rel.includes("/") && /\.html?$/i.test(e.rel));
    if (!htmls.length) return bad("There is no web page at the top of that zip (or inside its one top folder). Put index.html there.");
    const mainE = htmls.find(e => e.rel.toLowerCase() === "index.html") || (htmls.length === 1 ? htmls[0] : null);
    if (!mainE) return bad("The zip has several pages at the top and none is named index.html, so it is unclear which is the home page. Rename the home page to index.html.");
    const mainBuf = zip.read(zf, mainE.orig, LIMIT + 1024);
    const c = check(mainBuf, { bundle: true }); if (!c.ok) return Object.assign(c, { kind: "zip", main: null, files: [], left });
    const files = []; let total = 0;
    for (const e of keep) { if (e === mainE) continue; const d = zip.read(zf, e.orig, ZIP.one); total += d.length; files.push({ path: e.rel, data: d }); }
    const errors = [];
    const ours = new Set(); try { for (const f of JSON.parse(fs.readFileSync(PUBLISHED(), "utf8")).files || []) ours.add(String(f.path).split("/")[0]); } catch { /* nothing published before */ }
    const clash = new Set();
    for (const f of files) { const top = f.path.split("/")[0]; if (TAKEN.has(top.toLowerCase()) || (!ours.has(top) && siteDir && fs.existsSync(path.join(siteDir, top)))) clash.add(top); }
    if (clash.size) errors.push(`The zip uses names the site already uses at its top level: ${[...clash].slice(0, 6).join(", ")}. Rename those files or folders inside the zip (for example "uploads" to "pics") and update the page's links.`);
    const notes = c.notes.slice();
    if (left.length) notes.unshift(`${left.length} file${left.length === 1 ? " was" : "s were"} left out because the type is not allowed on a home page or the name uses characters other than letters, numbers, dot, dash and underscore (${left.slice(0, 5).join(", ")}${left.length > 5 ? ", ..." : ""}).`);
    const miss = missingRefs(c.text, files.map(f => f.path));
    if (miss.length) notes.push(`The page refers to files that are not in the zip: ${miss.join(", ")}. Those will show as missing.`);
    return { ok: !errors.length, errors, notes, kind: "zip", text: c.text, main: mainBuf, mainName: mainE.rel, files, left, bytes: total + mainBuf.length };
  } catch (e) { return bad("That zip could not be read (" + String(e.message).slice(0, 80) + ")."); }
  finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp folder: the system cleans it */ } }
}

/* Put the zip's other files in data/home-files/ (replacing what was there; none = remove it). Returns { undo(), done() }: undo puts the old set back, done drops it. */
function swapIn(files) {
  const base = FILES(), next = base + ".new", prev = base + ".prev", rm = d => fs.rmSync(d, { recursive: true, force: true });
  rm(next); rm(prev);
  if (files && files.length) {
    for (const f of files) { const abs = require("./safepath").inside(next, f.path); fs.mkdirSync(path.dirname(abs), { recursive: true, mode: 0o700 }); fs.writeFileSync(abs, f.data, { mode: 0o600 }); }
  }
  if (fs.existsSync(base)) fs.renameSync(base, prev);
  if (files && files.length) fs.renameSync(next, base);
  return { undo() { rm(base); if (fs.existsSync(prev)) fs.renameSync(prev, base); }, done() { rm(prev); } };
}

/* render-site.js: copy the zip's files into the site folder (top level), after removing exactly what the last render copied. */
function publish(site, active) {
  const res = { published: 0, removed: 0, skipped: [] }, safe = require("./safepath");
  let prev = []; try { prev = JSON.parse(fs.readFileSync(PUBLISHED(), "utf8")).files || []; } catch { /* nothing published before */ }
  for (const f of prev) {
    try { const abs = safe.inside(site, f.path); if (sha(fs.readFileSync(abs)) === f.sha) { fs.unlinkSync(abs); res.removed++; } else continue;
      for (let d = path.dirname(abs); d !== path.resolve(site) && d.startsWith(path.resolve(site)); d = path.dirname(d)) { if (fs.readdirSync(d).length) break; fs.rmdirSync(d); } } catch { /* already gone or not ours any more */ }
  }
  const now = [], mine = new Set();
  if (active) for (const rel of listFiles()) {
    const top = rel.split("/")[0];
    if (TAKEN.has(top.toLowerCase()) || (!mine.has(top) && fs.existsSync(path.join(site, top)))) { res.skipped.push(rel); continue; }
    try { const data = fs.readFileSync(fileAbs(rel)), abs = safe.inside(site, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, data); mine.add(top); now.push({ path: rel, sha: sha(data) }); res.published++; } catch { res.skipped.push(rel); }
  }
  if (now.length || prev.length || res.skipped.length) { const f = PUBLISHED(), t = f + ".tmp"; fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 }); fs.writeFileSync(t, JSON.stringify({ at: new Date().toISOString(), files: now, skipped: res.skipped.slice(0, 50) }), { mode: 0o600 }); fs.renameSync(t, f); }
  return res;
}
const publishedInfo = () => { try { const j = JSON.parse(fs.readFileSync(PUBLISHED(), "utf8")); return { count: (j.files || []).length, skipped: Array.isArray(j.skipped) ? j.skipped.slice(0, 50).map(String) : [] }; } catch { return { count: 0, skipped: [] }; } };

/* "Add the site's header, footer and theme": the same rule Admin > Pages uses for a pasted page. Nothing is added twice. */
function wrap(h) {
  const LINK = '<link rel="stylesheet" href="/shared/tds.css">';
  if (!/<body\b[^>]*\sdata-home\b/i.test(h)) h = h.replace(/<body\b/i, "<body data-home");           // the header script treats this as the home page
  if (!/tds\.css/.test(h)) h = /<\/head>/i.test(h) ? h.replace(/<\/head>/i, () => LINK + "\n</head>") : LINK + "\n" + h;
  if (!/id=["']tds-header["']/.test(h)) h = /<body[^>]*>/i.test(h) ? h.replace(/<body[^>]*>/i, m => m + '\n<div id="tds-header"></div>') : '<div id="tds-header"></div>\n' + h;
  if (!/tds\.js/.test(h)) { const tail = '<div id="tds-footer"></div>\n<script src="/shared/tds.js"></script>\n'; h = /<\/body>/i.test(h) ? h.replace(/<\/body>/i, () => tail + "</body>") : h + tail; }
  return h;
}

/* What render-site.js should write as site/index.html: { custom: true, html } or { custom: false, reason? } (reason: the choice is "custom" but it cannot be used) */
function resolve() {
  const st = state(); if (st.mode !== "custom") return { custom: false };
  const buf = readPage(); if (!buf) return { custom: false, reason: "the uploaded home page file is missing" };
  const c = check(buf); if (!c.ok) return { custom: false, reason: c.errors[0] };
  return { custom: true, html: st.wrap ? wrap(c.text) : c.text };
}

module.exports = { removeMain, LIMIT, ZIP, EXT, MIME, TAKEN, isZip, readUpload, swapIn, listFiles, fileAbs, publish, publishedInfo, missingRefs, dir, state, saveState, readPage, savePage, removePage, check, wrap, resolve, cleanName, sha };

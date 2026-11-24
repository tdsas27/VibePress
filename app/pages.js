/* Page creator: build pages in the visual page editor (Admin > Pages) and publish them into Games, 3D Things, Tools, or the top level of the site.
   Older Markdown ("text") pages still render; opening one in the editor turns it into an HTML page (the Markdown is kept in the record).
   Pages are saved as real files (SITE_DIR/<section>/<slug>/index.html) so Nginx serves them fast; the source stays in data/pages.json. */
const fs = require("fs"), path = require("path"), crypto = require("crypto"), express = require("express"), multer = require("multer");
const { spawn } = require("child_process");
const { marked } = require("marked"), sanitizeHtml = require("sanitize-html");
const store = require("./store"), UI = require("./ui"), brand = require("./brand");

module.exports = ({ page, h1, esc, hidden, verifyCsrf, imagesApi }) => {
  const FILE = "pages.json", SITE = process.env.SITE_DIR || "/var/www/vibepress/site", SITE_URL = (process.env.SITE_URL || "http://localhost").replace(/\/+$/, "");
  const SECTIONS = { games: { name: brand.section("games", "Games"), dir: "games" }, other: { name: brand.section("other", "3D Things"), dir: "other" }, tools: { name: brand.section("tools", "Tools"), dir: "tools" }, root: { name: "Site (top level, like /about/)", dir: "" } };
  const RESERVED = ["shared", "support", "games", "other", "tools", "apps", "blog", "links", "go", "feedback", "get", "uploads", "downloads", "scripts", "signpost", "admin", "backup", "search", "index"];
  const all = () => store.read(FILE), clip = (s, n) => String(s || "").trim().slice(0, n);
  const slugify = s => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  const dirOf = p => path.join(SITE, SECTIONS[p.section].dir, p.slug);
  const urlOf = p => "/" + (SECTIONS[p.section].dir ? SECTIONS[p.section].dir + "/" : "") + p.slug + "/";

  const render = md => sanitizeHtml(marked.parse(md || "", { gfm: true }), {
    allowedTags: sanitizeHtml.defaults.allowedTags.concat(["img", "h1", "h2"]),
    allowedAttributes: { a: ["href", "title", "rel"], img: ["src", "alt", "title", "width", "height", "loading"] }, allowedSchemes: ["http", "https", "mailto"],
    transformTags: { a: sanitizeHtml.simpleTransform("a", { rel: "noopener" }), img: sanitizeHtml.simpleTransform("img", { loading: "lazy" }) } });
  const shell = (p, inner) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)} | ${esc(brand.name)}</title>
<meta name="description" content="${esc(p.description || p.title)}">
<link rel="canonical" href="${esc(SITE_URL + urlOf(p))}">
<meta property="og:type" content="website"><meta property="og:site_name" content="${esc(brand.name)}"><meta property="og:title" content="${esc(p.title)}"><meta property="og:description" content="${esc(p.description || p.title)}"><meta property="og:url" content="${esc(SITE_URL + urlOf(p))}"><meta property="og:image" content="${esc(SITE_URL)}/shared/img/og.jpg"><meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="/shared/tds.css">
<style>.post{max-width:44rem}.post img{max-width:100%;height:auto;border-radius:1rem}.post pre{overflow-x:auto;background:var(--card);padding:1rem;border-radius:1rem}.post code{background:var(--card);padding:.1rem .35rem;border-radius:.4rem}</style>
</head>
<body>
<div id="tds-header"></div>
<main>
${inner}
</main>
<div id="tds-footer"></div>
<script src="/shared/tds.js"></script>
</body>
</html>
`;
  const inject = h => {                                        // adds the site header, footer and theme to a pasted page
    if (!/tds\.css/.test(h)) h = /<\/head>/i.test(h) ? h.replace(/<\/head>/i, () => '<link rel="stylesheet" href="/shared/tds.css">\n</head>') : '<link rel="stylesheet" href="/shared/tds.css">\n' + h;
    if (!/id=["']tds-header["']/.test(h)) h = /<body[^>]*>/i.test(h) ? h.replace(/<body[^>]*>/i, m => m + '\n<div id="tds-header"></div>') : '<div id="tds-header"></div>\n' + h;
    if (!/tds\.js/.test(h)) { const tail = '<div id="tds-footer"></div>\n<script src="/shared/tds.js"></script>\n'; h = /<\/body>/i.test(h) ? h.replace(/<\/body>/i, () => tail + "</body>") : h + tail; }
    return h;
  };
  const htmlOf = p => {
    if (p.kind === "text") return shell(p, `<article class="post"><h1 class="bubble" style="font-size:clamp(2.2rem,8vw,4rem);margin:.5rem 0">${esc(p.title)}</h1>${render(p.content)}</article>`);
    const full = /<html[\s>]|<body[\s>]/i.test(p.content);
    if (!full) return p.wrap ? shell(p, p.content) : p.content;
    return p.wrap ? inject(p.content) : p.content;
  };
  const writeFiles = p => {
    const d = dirOf(p); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "index.html"), htmlOf(p));
    fs.writeFileSync(path.join(d, "meta.json"), JSON.stringify({ icon: p.icon || "", description: p.description || "" }));
  };
  const removeFiles = p => fs.rmSync(dirOf(p), { recursive: true, force: true });
  const rebuild = () => new Promise(ok => {                     // refresh the Games / 3D Things / Tools listings
    const s = path.join(SITE, "scripts", "build-index.js"); if (!fs.existsSync(s)) return ok();
    const c = spawn(process.execPath, [s, SITE], { stdio: "ignore" }); c.on("close", ok); c.on("error", ok);
  });

  const admin = express.Router();
  const STARTER = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>New page</title>
<link rel="stylesheet" href="/shared/tds.css">
</head>
<body>
<div id="tds-header"></div>
<main>
<h1>Page title</h1>
<p>Start typing here. Use the toolbar above for headings, lists, links, images and tables.</p>
</main>
<div id="tds-footer"></div>
<script src="/shared/tds.js"></script>
</body>
</html>
`;
  const titleOf = html => { const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html); return m ? m[1].trim() : null; };
  const syncTitle = (html, p, old) => {                        // keeps the browser-tab title in step with the Title box, but only when the person has not written their own
    const cur = titleOf(html); if (cur === null) return html;
    const mine = [ "", "New page", old && old.title, old && old.title + " | " + brand.name ].filter(x => x !== null && x !== undefined);
    return mine.includes(cur) ? html.replace(/<title[^>]*>[\s\S]*?<\/title>/i, () => "<title>" + esc(p.title) + " | " + esc(brand.name) + "</title>") : html;
  };
  const editorShell = (req, id) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="robots" content="noindex,nofollow">
<title>${id ? "Edit page" : "New page"} | ${esc(brand.name)}</title><link rel="stylesheet" href="/shared/page-editor.css"></head>
<body><form id="pe-csrf" hidden>${hidden(req)}</form>
<div id="pe-app" data-api="/admin/pages/api" data-id="${esc(id || "")}" data-back="/admin/pages/"></div>
<noscript><p style="padding:1rem">The page editor needs JavaScript. <a href="/admin/pages/">Back to Pages</a></p></noscript>
<script src="/shared/page-editor.js"></script><script src="/shared/page-editor-boot.js"></script></body></html>`;
  const metaOf = p => ({ id: p.id || "", section: p.section, title: p.title || "", slug: p.slug || "", description: p.description || "", icon: p.icon || "", status: p.status === "draft" ? "draft" : "published", wrap: p.wrap !== false, kind: p.kind || "html", path: p.id ? urlOf(p) : "" });
  const sectionList = () => Object.entries(SECTIONS).map(([k, x]) => ({ key: k, name: x.name }));

  admin.get("/", (req, res) => res.send(page("Pages", `${h1("Pages")}<p><a class="btn" style="--c:var(--blue)" href="/admin/pages/new">New page</a> <a href="/admin/">&larr; Dashboard</a></p>${all().map(p =>
    `<div class="row"><strong>${esc(p.title)}</strong><span class="meta">${esc(SECTIONS[p.section].name)} | ${p.kind === "html" ? "HTML" : "Text (Markdown)"} | ${p.status}</span>${p.status === "published" ? `<a href="${esc(urlOf(p))}">View</a>` : ""}<a href="/admin/pages/edit/${p.id}">Edit</a><a href="/admin/pages/delete/${p.id}">Delete</a></div>`).join("") || '<p class="note">No pages yet.</p>'}
<form class="inline" method="post" action="/admin/pages/rebuild">${hidden(req)}<button>Rebuild all pages</button></form> <span class="meta">Use this after restoring a data backup.</span>`, { head: UI })));
  admin.get("/new", (req, res) => res.send(editorShell(req, "")));
  admin.get("/edit/:id", (req, res) => { const p = all().find(x => x.id === req.params.id); p ? res.send(editorShell(req, p.id)) : res.redirect("/admin/pages/"); });
  admin.get("/delete/:id", (req, res) => { const p = all().find(x => x.id === req.params.id); if (!p) return res.redirect("/admin/pages/");
    res.send(page("Delete page", `${h1("Delete this page?")}<p>${esc(p.title)} (${esc(urlOf(p))})</p><form method="post" action="/admin/pages/delete">${hidden(req)}<input type="hidden" name="id" value="${p.id}"><button class="danger">Yes, delete it</button></form><p><a href="/admin/pages/">Cancel</a></p>`, { head: UI })); });
  admin.post("/delete", verifyCsrf, async (req, res) => {
    const list = all(), p = list.find(x => x.id === String(req.body.id || ""));
    if (p) { removeFiles(p); store.write(FILE, list.filter(x => x !== p)); await rebuild(); }
    res.redirect("/admin/pages/");
  });
  admin.post("/rebuild", verifyCsrf, async (req, res) => { all().filter(p => p.status === "published").forEach(writeFiles); await rebuild(); res.redirect("/admin/pages/"); });
  // ---- JSON routes used by the visual editor (signed-in admin only; the token travels in the request body like every other admin form)
  const jerr = (res, code, msg) => res.status(code).json({ ok: false, error: msg });
  admin.get("/api/new", (req, res) => res.json({ ok: true, page: { ...metaOf({ section: "tools", status: "published", wrap: true, kind: "html" }), html: STARTER }, sections: sectionList(), uploads: !!imagesApi }));
  admin.get("/api/page/:id", (req, res) => {
    const p = all().find(x => x.id === req.params.id); if (!p) return jerr(res, 404, "That page no longer exists.");
    res.json({ ok: true, page: { ...metaOf(p), html: htmlOf(p) }, sections: sectionList(), uploads: !!imagesApi });
  });
  admin.post("/api/save", express.json({ limit: "6mb" }), verifyCsrf, async (req, res) => {
    const b = req.body || {}, list = all(), old = list.find(x => x.id === String(b.id || "")), now = new Date().toISOString();
    if (b.id && !old) return jerr(res, 404, "That page no longer exists. Copy your work, then reload.");
    const p = { id: old ? old.id : crypto.randomBytes(5).toString("hex"), section: SECTIONS[b.section] ? b.section : "tools", title: clip(b.title, 100), slug: slugify(b.slug || b.title),
      description: clip(b.description, 200), icon: clip(b.icon, 8), kind: "html", wrap: b.wrap !== false && b.wrap !== "0", status: b.status === "draft" ? "draft" : "published",
      content: String(b.html || "").slice(0, 2000000), created: old ? old.created : now, updated: now };
    if (old && old.kind === "text") p.markdown = old.content;        // keep the original Markdown when a text page becomes an HTML page
    else if (old && old.markdown) p.markdown = old.markdown;
    if (!p.title || !p.content.trim()) return jerr(res, 400, "A title and some content are required.");
    if (!p.slug) return jerr(res, 400, "Please use letters or numbers in the title or web address name.");
    p.content = syncTitle(p.content, p, old);
    if (p.section === "root" && RESERVED.includes(p.slug)) return jerr(res, 400, "That top-level name is reserved by the site. Choose another.");
    if (list.some(x => x.id !== p.id && x.section === p.section && x.slug === p.slug)) return jerr(res, 400, "Another page already uses that address.");
    if (fs.existsSync(dirOf(p)) && !(old && dirOf(old) === dirOf(p))) return jerr(res, 400, "Something already exists at that address on the site. Choose another name.");
    if (old && fs.existsSync(dirOf(old))) removeFiles(old);
    if (p.status === "published") writeFiles(p);
    store.write(FILE, old ? list.map(x => x === old ? p : x) : list.concat(p));
    await rebuild();
    res.json({ ok: true, id: p.id, path: urlOf(p), title: p.title, published: p.status === "published" });
  });
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1048576, files: 1 } });
  admin.post("/api/upload", (req, res, next) => upload.single("image")(req, res, err => err ? jerr(res, 400, err.code === "LIMIT_FILE_SIZE" ? "That image is over 8 MB." : "Upload failed.") : next()), verifyCsrf, async (req, res) => {
    if (!imagesApi) return jerr(res, 501, "Image upload is not available here.");
    try { const r = await imagesApi.saveImage(req.file && req.file.buffer, ""); res.json({ ok: true, url: r.url }); }
    catch (e) { jerr(res, 400, e.code === "read" ? "That image could not be read." : "Please choose a JPG, PNG, WebP or GIF image."); }
  });
  const ensure = async p => {                                   // used by the footer builder to create the policy pages
    const list = all(), now = new Date().toISOString();
    if (list.some(x => x.section === p.section && x.slug === p.slug)) return "exists";
    const rec = { id: crypto.randomBytes(5).toString("hex"), section: p.section, title: p.title, slug: p.slug, description: p.description || "", icon: "", kind: "text", wrap: true, status: "published", content: p.content, created: now, updated: now };
    if (fs.existsSync(dirOf(rec))) return "blocked";
    writeFiles(rec); store.write(FILE, list.concat(rec)); await rebuild(); return "created";
  };
  const rebuildAll = async () => { all().filter(p => p.status === "published").forEach(writeFiles); await rebuild(); };   // after a rename, so page titles carry the new site name
  // Add-only import used by Admin > Content (content bundles). Never replaces a page, and never writes over a folder that already exists on the site.
  const sha = o => require("crypto").createHash("sha256").update(JSON.stringify(o)).digest("hex");
  const hashOf = p => sha([p.title, p.content, p.kind, p.status, p.section, p.slug]);
  const importer = {
    max: 60, sections: SECTIONS, url: p => urlOf(p),
    exists: (slug, section) => all().some(x => x.section === section && x.slug === slug) || (SECTIONS[section] && RESERVED.includes(slug) && section === "root") || (SECTIONS[section] && fs.existsSync(dirOf({ section, slug }))),
    async add(it) {
      const now = new Date().toISOString(), list = all();
      if (!SECTIONS[it.section]) return { ok: false, error: "That section does not exist." };
      const rec = { id: crypto.randomBytes(5).toString("hex"), section: it.section, title: clip(it.title, 100), slug: String(it.slug), description: clip(it.description, 200), icon: clip(it.icon, 8), kind: it.kind === "text" ? "text" : "html", wrap: true, status: it.status === "published" ? "published" : "draft", content: String(it.content || "").slice(0, 2000000), created: now, updated: now };
      if (!rec.title || !rec.content.trim()) return { ok: false, error: "A title and some content are required." };
      if (!/^[a-z0-9-]{1,60}$/.test(rec.slug)) return { ok: false, error: "That is not a usable address name." };
      if (rec.section === "root" && RESERVED.includes(rec.slug)) return { ok: false, error: "That top-level name is reserved by the site." };
      if (list.some(x => x.section === rec.section && x.slug === rec.slug)) return { ok: false, error: "Another page already uses that address." };
      if (fs.existsSync(dirOf(rec))) return { ok: false, error: "Something already exists at that address on the site." };
      if (rec.status === "published") writeFiles(rec);
      store.write(FILE, list.concat(rec)); await rebuild();
      return { ok: true, ref: rec.id, hash: hashOf(rec), url: urlOf(rec) };
    },
    async remove(ref, hash) {
      const list = all(), p = list.find(x => x.id === ref); if (!p) return "missing"; if (hashOf(p) !== hash) return "changed";
      for (const f of ["index.html", "meta.json"]) { try { fs.unlinkSync(path.join(dirOf(p), f)); } catch { /* not there */ } }
      try { fs.rmdirSync(dirOf(p)); } catch { /* something else is in the folder: leave it */ }
      store.write(FILE, list.filter(x => x !== p)); await rebuild(); return "removed";
    }
  };
  return { admin, ensure, rebuildAll, importer };
};

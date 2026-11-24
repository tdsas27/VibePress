// Static test server for the site search browser test. It builds a small real site (render-site.js for the header script and theme, the real
// search module for /search-index.json and /search/, the real site.js for /site.json) and serves it the way Nginx would.
const http = require("http"), fs = require("fs"), os = require("os"), path = require("path"), { execFileSync } = require("child_process");
const ROOT = path.join(__dirname, "..", "..", ".."), APP = path.join(ROOT, "app"), FIX = path.join(__dirname, "..", "fixtures");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-search-")), SITE = tmp + "/site", port = parseInt(process.env.PORT, 10) || 8399;
fs.mkdirSync(SITE, { recursive: true }); fs.mkdirSync(tmp + "/data", { recursive: true }); fs.mkdirSync(tmp + "/posts", { recursive: true });
const brand = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "brand.example.json"), "utf8")); brand.name = "Test Site"; brand.domain = "localhost";
fs.writeFileSync(tmp + "/brand.json", JSON.stringify(brand));
Object.assign(process.env, { BRAND_FILE: tmp + "/brand.json", SITE_DIR: SITE, TEMPLATES_DIR: path.join(ROOT, "templates"), SITE_URL: "http://localhost:" + port, VP_DATA_DIR: tmp + "/data", VP_POSTS_DIR: tmp + "/posts", SESSION_SECRET: "x".repeat(40), VP_ROOT: ROOT });
execFileSync(process.execPath, [path.join(APP, "render-site.js")], { env: process.env, stdio: "ignore" });
fs.mkdirSync(SITE + "/shared", { recursive: true }); fs.copyFileSync(path.join(ROOT, "templates/static/shared/search.js"), SITE + "/shared/search.js");
const shell = (title, body, attrs) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${title} | Test Site</title><link rel="stylesheet" href="/shared/tds.css"></head><body${attrs || ""}><div id="tds-header"></div><main><h1>${title}</h1>${body}</main><div id="tds-footer"></div><script src="/shared/tds.js"></script></body></html>`;
const W = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
W(SITE + "/games/index.html", shell("Games", "<p>The games section</p>"));
W(SITE + "/games/foo/index.html", shell("Foo Game", "<p>A game about foxes</p>"));
W(SITE + "/about/index.html", shell("About", "<p>About this site</p>"));
W(SITE + "/blog/index.html", shell("Blog", "<p>All posts</p>"));
W(SITE + "/docs/guide/index.html", shell("Guide", "<p>The guide: guideword</p>"));
W(SITE + "/docs/quiet/index.html", shell("Quiet", "<p>No box here</p>", " data-nosearch"));
W(SITE + "/x/hello-world/index.html", shell("Plugin", "<p>plugin</p>"));
W(SITE + "/recipes/index.html", shell("Recipes", "<p>Rhubarb and ginger jam, plus a bowl of crumble.</p>"));
W(SITE + "/handmade/index.html", `<title>Handmade Kite Shop | Test Site</title><meta name="description" content="Kites made by hand"><main><h1>Kites</h1><p>Ripstop nylon and bamboo.</p></main>`);
for (const f of ["garden", "dessert", "scan-only"]) { fs.mkdirSync(SITE + "/files", { recursive: true }); fs.copyFileSync(path.join(FIX, f + ".pdf"), SITE + "/files/" + f + ".pdf"); }
const NOW = new Date().toISOString(), pg = (slug, title, content, section) => ({ id: slug, section: section || "root", slug, title, description: "", icon: "", kind: "text", wrap: true, status: "published", content, created: NOW, updated: NOW });
const pages = [pg("recipes", "Recipes", "Rhubarb and ginger jam, plus a bowl of **crumble**."), pg("hostile", "Odd page", "Text with &lt;img src=x onerror=window.__pwned=1&gt; inside, and the word onerrorword.")];
for (let i = 1; i <= 45; i++) pages.push(pg("bulk-" + i, "Bulk page " + i, "This page holds bulkword number " + i + "."));
fs.writeFileSync(tmp + "/data/pages.json", JSON.stringify(pages));
fs.writeFileSync(tmp + "/data/apps.json", JSON.stringify([{ name: "Moodlog", slug: "moodlog", tagline: "Log your mood", description: "A simple mood logger", releases: [] }]));
fs.writeFileSync(tmp + "/posts/rhubarb.json", JSON.stringify({ title: "Rhubarb season", slug: "rhubarb", status: "published", body: "Pull it in spring.", tags: [], published: NOW, updated: NOW }));
fs.writeFileSync(tmp + "/posts/starter.json", JSON.stringify({ title: "Sourdough starter", slug: "starter", status: "published", body: "Feed the starter daily.", tags: [], published: NOW, updated: NOW }));
fs.writeFileSync(tmp + "/data/search.json", JSON.stringify({ enabled: true, all: false, show: { home: true, games: true, blog: true, other: false, tools: false, apps: false, links: false, feedback: false, items: false, rest: false }, extra: ["/docs/*"], exclude: [], pdf: true }));

const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const site = require(path.join(APP, "site.js"))({ page: (t, b) => b, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, s, n) => n(), pagesApi: { ensure: async () => "created", rebuildAll: async () => {} }, SITE_URL: process.env.SITE_URL });
const search = require(path.join(APP, "search.js"))({ page: (t, b) => b, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, s, n) => n(), SITE_URL: process.env.SITE_URL, publish: () => site.publishFooter() });
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webp": "image/webp", ".pdf": "application/pdf" };
search.rebuild(true).then(() => {
  http.createServer((req, res) => {
    const u = new URL(req.url, "http://x"); let file = path.join(SITE, decodeURIComponent(u.pathname));
    if (!file.startsWith(SITE)) { res.statusCode = 400; return res.end(); }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) { if (!u.pathname.endsWith("/")) { res.statusCode = 301; res.setHeader("Location", u.pathname + "/"); return res.end(); } file = path.join(file, "index.html"); }
    if (!fs.existsSync(file)) { res.statusCode = 404; return res.end("404 not found"); }
    res.setHeader("Content-Type", MIME[path.extname(file)] || "application/octet-stream"); res.end(fs.readFileSync(file));
  }).listen(port, "127.0.0.1", () => console.log("READY " + port));
}).catch(e => { console.error("BUILD FAILED " + e.stack); process.exit(1); });
process.on("SIGTERM", () => { fs.rmSync(tmp, { recursive: true, force: true }); process.exit(0); });

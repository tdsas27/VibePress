// Test server for the WordPress import and the export: the REAL blog, pages, images, redirects, wpimport and exporter modules behind real Express. Sign-in is faked.
// Pictures come from a stand-in (no network): the real downloader has its own tests (wpimport.unit.js).
const fs = require("fs"), os = require("os"), path = require("path"), { execFileSync } = require("child_process");
const ROOT = path.join(__dirname, "..", "..", ".."), APP = path.join(ROOT, "app"), FIX = path.join(__dirname, "..", "fixtures");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-wp-")), SITE = tmp + "/site", port = parseInt(process.env.PORT, 10) || 8431;
for (const d of ["site", "data", "posts", "downloads"]) fs.mkdirSync(path.join(tmp, d), { recursive: true });
const brand = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "brand.example.json"), "utf8")); brand.name = "Test Site"; brand.domain = "localhost";
fs.writeFileSync(tmp + "/brand.json", JSON.stringify(brand));
Object.assign(process.env, { BRAND_FILE: tmp + "/brand.json", SITE_DIR: SITE, TEMPLATES_DIR: path.join(ROOT, "templates"), SITE_URL: "https://new.example", VP_DATA_DIR: tmp + "/data", VP_POSTS_DIR: tmp + "/posts", UPLOAD_DIR: SITE + "/uploads", DOWNLOAD_DIR: tmp + "/downloads", VP_POSTS_CHECK_MS: "0" });
execFileSync(process.execPath, [path.join(APP, "render-site.js")], { env: process.env, stdio: "ignore" });
const NOW = new Date().toISOString();
fs.writeFileSync(tmp + "/data/pages.json", JSON.stringify([{ id: "keep1", section: "root", slug: "contact", title: "Contact (mine)", kind: "html", content: "<p>MY CONTACT</p>", wrap: true, status: "published", description: "", icon: "", created: NOW, updated: NOW }]));
fs.mkdirSync(SITE + "/contact", { recursive: true }); fs.writeFileSync(SITE + "/contact/index.html", "MY CONTACT FILE");
fs.writeFileSync(tmp + "/posts/mine.json", JSON.stringify({ title: "My own post", slug: "mine", status: "published", body: "MINE", tags: [], published: NOW, updated: NOW }));
const express = require(path.join(APP, "node_modules", "express"));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const TOKEN = "TESTTOKEN123", hidden = () => `<input type="hidden" name="_csrf" value="${TOKEN}">`;
const verifyCsrf = (req, res, next) => (req.body && req.body._csrf === TOKEN) ? next() : res.status(403).send("<p>Form expired</p>");
const page = (t, b, o) => `<!DOCTYPE html><html><head><title>${esc(t)}</title>${(o && o.head) || ""}</head><body>${b}</body></html>`, h1 = t => `<h1>${t}</h1>`, ld = () => "";
const m = f => require(path.join(APP, f));
const images = m("images.js")({ page, h1, esc, hidden, verifyCsrf }), blog = m("blog.js")({ page, h1, esc, hidden, verifyCsrf, ld }), pages = m("pages.js")({ page, h1, esc, hidden, verifyCsrf, imagesApi: images });
const redirects = m("redirects.js")({ page, h1, esc, hidden, verifyCsrf, A: "/admin", SITE_URL: process.env.SITE_URL });
const exporter = m("exporter.js")({ page, h1, esc, hidden, verifyCsrf });
const PNG = fs.readFileSync(FIX + "/tiny.png"), JPG = fs.readFileSync(FIX + "/tiny.jpg"), fetched = [];
const fetchImage = async (url, o) => {                         // stand-in for the real downloader: same host rule, no network
  fetched.push(url); const x = new URL(url);
  if (!o.hosts.has(x.hostname.replace(/^www\./, ""))) return { ok: false, error: "host not allowed" };
  if (/missing|gone/.test(url)) return { ok: false, error: "The server answered 404." };
  if (/notimage/.test(url)) return { ok: true, buf: Buffer.from("<html>nope</html>".repeat(5)), url };
  return { ok: true, buf: /\.png/.test(url) ? PNG : JPG, url };
};
const wp = m("wpimport.js")({ page, h1, esc, hidden, verifyCsrf, SITE_URL: process.env.SITE_URL, redirects, importers: { blog: blog.importer, pages: pages.importer, images: images.importer }, exportRouter: exporter.admin, fetchImage });
const app = express();
app.use(express.urlencoded({ extended: false, limit: "300kb" }));
let maxGap = 0, last = Date.now(); setInterval(() => { const n = Date.now(); maxGap = Math.max(maxGap, n - last - 20); last = n; }, 20).unref();   // how long the event loop was blocked
app.use("/admin/import", wp.admin);
app.use(express.static(SITE));
const rd = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
app.get("/__state", (req, res) => res.json({ tmp, posts: fs.readdirSync(tmp + "/posts").map(f => rd(tmp + "/posts/" + f)), pages: rd(tmp + "/data/pages.json") || [], uploadsJson: rd(tmp + "/data/uploads.json") || [], uploads: fs.existsSync(SITE + "/uploads") ? fs.readdirSync(SITE + "/uploads") : [],
  redirects: rd(tmp + "/data/redirects.json") || { rules: [] }, pending: fs.existsSync(tmp + "/data/redirects-pending.conf") ? fs.readFileSync(tmp + "/data/redirects-pending.conf", "utf8") : "", fetched, maxGap }));
app.post("/__reset-gap", (req, res) => { maxGap = 0; res.json({ ok: true }); });
app.listen(port, "127.0.0.1", () => console.log("READY " + port));
process.on("SIGTERM", () => { fs.rmSync(tmp, { recursive: true, force: true }); process.exit(0); });

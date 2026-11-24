// Test server for the visual page editor: the REAL pages.js and images.js behind real Express with the same Content-Security-Policy as app/server.js
// (a unit check in pageeditor.e2e.js makes sure that policy has not changed), serving /shared the way Nginx would. Sign-in is faked (the test is about the editor).
const http = require("http"), fs = require("fs"), os = require("os"), path = require("path"), { execFileSync } = require("child_process");
const ROOT = path.join(__dirname, "..", "..", ".."), APP = path.join(ROOT, "app");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-pe-")), SITE = tmp + "/site", port = parseInt(process.env.PORT, 10) || 8411;
fs.mkdirSync(SITE, { recursive: true }); fs.mkdirSync(tmp + "/data", { recursive: true });
const brand = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "brand.example.json"), "utf8")); brand.name = "Test Site"; brand.domain = "localhost";
fs.writeFileSync(tmp + "/brand.json", JSON.stringify(brand));
Object.assign(process.env, { BRAND_FILE: tmp + "/brand.json", SITE_DIR: SITE, TEMPLATES_DIR: path.join(ROOT, "templates"), SITE_URL: "http://localhost:" + port, VP_DATA_DIR: tmp + "/data", UPLOAD_DIR: SITE + "/uploads" });
execFileSync(process.execPath, [path.join(APP, "render-site.js")], { env: process.env, stdio: "ignore" });
fs.mkdirSync(SITE + "/shared", { recursive: true });
for (const f of ["page-editor.js", "page-editor-boot.js", "page-editor.css"]) fs.copyFileSync(path.join(ROOT, "templates/static/shared", f), SITE + "/shared/" + f);
const NOW = new Date().toISOString(), rec = o => Object.assign({ description: "", icon: "", wrap: true, status: "published", created: NOW, updated: NOW }, o);
fs.writeFileSync(tmp + "/data/pages.json", JSON.stringify([
  rec({ id: "md1", section: "root", slug: "about-us", title: "About us", kind: "text", content: "# About\n\nWe bake **bread**." }),
  rec({ id: "html1", section: "tools", slug: "frag", title: "Fragment", kind: "html", content: "<h1>Fragment page</h1><p>Plain fragment.</p>" }),
  rec({ id: "evil1", section: "tools", slug: "evil", title: "Evil", kind: "html", content: "<!DOCTYPE html><html><head><title>Evil</title></head><body><h1>Hostile</h1><img src=x onerror=\"window.parent.__pwned=1\"><script>window.parent.__pwned=2</script></body></html>", wrap: false }),
  rec({ id: "dup1", section: "tools", slug: "taken", title: "Taken", kind: "html", content: "<p>x</p>" }),
]));
const express = require(path.join(APP, "node_modules", "express")), helmet = require(path.join(APP, "node_modules", "helmet"));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const TOKEN = "TESTTOKEN123";
const hidden = () => `<input type="hidden" name="_csrf" value="${TOKEN}">`;
const verifyCsrf = (req, res, next) => (req.body && req.body._csrf === TOKEN) ? next() : res.status(403).send("<p>Form expired</p>");
const page = (t, b) => `<!DOCTYPE html><html><head><title>${esc(t)}</title></head><body>${b}</body></html>`, h1 = t => `<h1>${t}</h1>`;
const images = require(path.join(APP, "images.js"))({ page, h1, esc, hidden, verifyCsrf });
const pages = require(path.join(APP, "pages.js"))({ page, h1, esc, hidden, verifyCsrf, imagesApi: images });
const app = express();
app.use(helmet({ contentSecurityPolicy: { directives: {
  defaultSrc: ["'self'"], scriptSrc: ["'self'", "https://challenges.cloudflare.com"], frameSrc: ["https://challenges.cloudflare.com"], styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
  fontSrc: ["https://fonts.gstatic.com"], imgSrc: ["'self'", "data:", "https:"], formAction: ["'self'"], frameAncestors: ["'none'"] } } }));
app.use(express.urlencoded({ extended: false, limit: "300kb" }));
app.use("/admin/pages", (req, res, next) => { res.set("Cache-Control", "no-store"); next(); }, pages.admin);
app.use(express.static(SITE));
app.get("/__state", (req, res) => res.json({ pages: JSON.parse(fs.readFileSync(tmp + "/data/pages.json", "utf8")), uploads: fs.existsSync(SITE + "/uploads") ? fs.readdirSync(SITE + "/uploads") : [], site: SITE }));
app.listen(port, "127.0.0.1", () => console.log("READY " + port));
process.on("SIGTERM", () => { fs.rmSync(tmp, { recursive: true, force: true }); process.exit(0); });

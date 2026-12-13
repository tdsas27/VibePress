// Test server for Admin > Images: the REAL images.js and blog.js behind real Express and real multer, with the same Content-Security-Policy as app/server.js,
// serving /shared and /uploads the way Nginx would. Sign-in is faked (the test is about the pictures).
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.join(__dirname, "..", "..", ".."), APP = path.join(ROOT, "app");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-img-")), SITE = tmp + "/site", port = parseInt(process.env.PORT, 10) || 8412;
fs.mkdirSync(SITE + "/shared", { recursive: true }); fs.mkdirSync(tmp + "/data/posts", { recursive: true });
const brand = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "brand.example.json"), "utf8")); brand.name = "Test Site"; brand.domain = "localhost";
fs.writeFileSync(tmp + "/brand.json", JSON.stringify(brand));
Object.assign(process.env, { BRAND_FILE: tmp + "/brand.json", SITE_DIR: SITE, TEMPLATES_DIR: path.join(ROOT, "templates"), SITE_URL: "http://localhost:" + port, VP_DATA_DIR: tmp + "/data", VP_POSTS_DIR: tmp + "/data/posts", UPLOAD_DIR: SITE + "/uploads", VP_POSTS_CHECK_MS: "0" });
for (const f of ["admin-copy.js", "admin-images.js"]) fs.copyFileSync(path.join(ROOT, "templates/static/shared", f), SITE + "/shared/" + f);
const express = require(path.join(APP, "node_modules", "express")), helmet = require(path.join(APP, "node_modules", "helmet"));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const TOKEN = "TESTTOKEN123", hidden = () => `<input type="hidden" name="_csrf" value="${TOKEN}">`;
const verifyCsrf = (req, res, next) => (req.body && req.body._csrf === TOKEN) ? next() : res.status(403).send("<p>Form expired</p>");
const page = (t, b, o) => `<!DOCTYPE html><html><head><title>${esc(t)}</title>${(o && o.head) || ""}</head><body>${b}</body></html>`, h1 = t => `<h1>${t}</h1>`;
const images = require(path.join(APP, "images.js"))({ page, h1, esc, hidden, verifyCsrf });
const blog = require(path.join(APP, "blog.js"))({ page, h1, esc, hidden, verifyCsrf, ld: () => "" });
const app = express();
app.use(helmet({ contentSecurityPolicy: { directives: {
  defaultSrc: ["'self'"], scriptSrc: ["'self'", "https://challenges.cloudflare.com"], frameSrc: ["https://challenges.cloudflare.com"], styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
  fontSrc: ["https://fonts.gstatic.com"], imgSrc: ["'self'", "data:", "https:", "blob:"], formAction: ["'self'"], frameAncestors: ["'none'"] } } }));
app.use(express.urlencoded({ extended: false, limit: "300kb" }));
app.use("/admin/images", images.admin);
app.use("/blog", blog.pub);
app.use(express.static(SITE));
app.get("/__state", (req, res) => res.json({ records: JSON.parse(fs.existsSync(tmp + "/data/uploads.json") ? fs.readFileSync(tmp + "/data/uploads.json", "utf8") : "[]"), files: fs.existsSync(SITE + "/uploads") ? fs.readdirSync(SITE + "/uploads") : [] }));
app.get("/__post", (req, res) => {                                   // makes a published post that shows the given picture
  fs.writeFileSync(tmp + "/data/posts/hero.json", JSON.stringify({ slug: "hero", title: "Hero", status: "published", published: "2026-02-01T00:00:00Z", body: `Hello\n\n![${String(req.query.alt || "")}](/uploads/${String(req.query.img)})` }));
  res.json({ ok: true });
});
app.listen(port, "127.0.0.1", () => console.log("READY " + port));
process.on("SIGTERM", () => { fs.rmSync(tmp, { recursive: true, force: true }); process.exit(0); });

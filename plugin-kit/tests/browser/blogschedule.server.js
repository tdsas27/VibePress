// Server for the blog-schedule browser test: the real blog admin and public routes (real Express), the real editor script served from templates/static/shared.
// No login (the test is about the editor form and the script, not about sessions). Prints READY <port>, and DATA <posts folder> so the test can read saved posts.
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.join(__dirname, "..", "..", ".."), APP = path.join(ROOT, "app"), port = parseInt(process.env.PORT, 10) || 8399;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-bsched-"));
for (const d of ["data", "site", "posts"]) fs.mkdirSync(tmp + "/" + d, { recursive: true });
fs.copyFileSync(path.join(ROOT, "config", "brand.example.json"), tmp + "/brand.json");
Object.assign(process.env, { VP_DATA_DIR: tmp + "/data", SITE_DIR: tmp + "/site", VP_POSTS_DIR: tmp + "/posts", SITE_URL: "http://localhost:" + port, SESSION_SECRET: "x".repeat(40), BRAND_FILE: tmp + "/brand.json", VP_ROOT: ROOT, TEMPLATES_DIR: path.join(ROOT, "templates"), UPLOAD_DIR: tmp + "/uploads", VP_POSTS_CHECK_MS: "0" });
const express = require(path.join(APP, "node_modules", "express"));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const page = (t, b, o) => `<!DOCTYPE html><html><head><meta charset="utf-8">${(o && o.head) || ""}<title>${t}</title></head><body><main>${b}</main></body></html>`;
const blog = require(path.join(APP, "blog.js"))({ page, h1: t => `<h1>${t}</h1>`, esc, hidden: () => "", verifyCsrf: (q, s, n) => n(), ld: () => "" });
const app = express(); app.use(express.urlencoded({ extended: false }));
app.use("/shared", express.static(path.join(ROOT, "templates", "static", "shared")));
app.use("/blog", blog.pub); app.use("/admin/blog", blog.admin);
app.listen(port, "127.0.0.1", () => { console.log("DATA " + tmp + "/posts"); console.log("READY " + port); });
process.on("SIGTERM", () => { fs.rmSync(tmp, { recursive: true, force: true }); process.exit(0); });

// Server for the comments browser test: the REAL blog (public pages and editor), the REAL plugin layer with the Comments plugin installed (real sandbox),
// and the real script from templates/static/shared. Prints DATA <folder> and READY <port>. No login (the test is about comments, not sessions).
const fs = require("fs"), os = require("os"), path = require("path"), { execFileSync } = require("child_process");
const ROOT = path.join(__dirname, "..", "..", ".."), APP = path.join(ROOT, "app"), port = parseInt(process.env.PORT, 10) || 8499;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-comments-"));
for (const d of ["data", "site", "posts"]) fs.mkdirSync(tmp + "/" + d, { recursive: true });
fs.copyFileSync(path.join(ROOT, "config", "brand.example.json"), tmp + "/brand.json");
Object.assign(process.env, { VP_DATA_DIR: tmp + "/data", SITE_DIR: tmp + "/site", VP_POSTS_DIR: tmp + "/posts", SITE_URL: "http://localhost:" + port, SESSION_SECRET: "x".repeat(40), BRAND_FILE: tmp + "/brand.json", VP_ROOT: ROOT, TEMPLATES_DIR: path.join(ROOT, "templates") });
const express = require(path.join(APP, "node_modules", "express"));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const page = (t, b, o) => `<!DOCTYPE html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/shared/tds.base.css">${(o && o.head) || ""}<title>${t}</title></head><body><main>${b}</main></body></html>`;
const common = { page, h1: t => `<h1>${t}</h1>`, esc, hidden: () => "", verifyCsrf: (q, s, n) => n() };
const mkPost = (slug, extra) => fs.writeFileSync(tmp + "/posts/" + slug + ".json", JSON.stringify(Object.assign({ title: slug, slug, status: "published", body: "Body of " + slug, tags: [], published: new Date(Date.now() - 86400000).toISOString(), updated: new Date().toISOString() }, extra)));
mkPost("hello", { title: "Hello" }); mkPost("shut", { title: "Shut", comments: false }); mkPost("sketch", { title: "Sketch", status: "draft", published: null });
let plugins; const blog = require(path.join(APP, "blog.js"))(Object.assign({ ld: () => "", onPostChange: ev => plugins.postChanged(ev), postEntries: s => plugins.postEntries(s) }, common));
plugins = require(path.join(APP, "plugins"))(Object.assign({ getPost: s => blog.postInfo(s), listPages: () => [], siteInfo: () => ({ name: "T", url: "http://x" }) }, common));
const H = require(path.join(ROOT, "plugin-kit", "tests", "harness.js")); void H;     // not used for routing; only the examples' package check below
const KIT = path.join(ROOT, "plugin-kit", "examples", "comments"), pkg = require(path.join(APP, "plugins", "package.js")), man = pkg.inspectDir(KIT, require(path.join(APP, "plugins", "manifest.js")).current());
require(path.join(APP, "plugins", "registry.js")).install({ base: KIT, manifest: man.manifest, hash: "t", zipPath: path.join(KIT, "plugin.json"), granted: man.manifest.permissions });
const app = express(); app.set("trust proxy", 1); app.use(express.urlencoded({ extended: false }));
app.use("/shared", express.static(path.join(ROOT, "templates", "static", "shared")), express.static(path.join(ROOT, "templates", "shared")));
app.use("/x-api", plugins.pub); app.use("/blog", blog.pub); app.use("/admin/blog", blog.admin); app.use("/admin/plugins", plugins.admin);
app.get("/__seed", (req, res) => {                                          // test only: n approved comments on the post "hello"
  const pdata = require(path.join(APP, "plugins", "pdata.js")), reg = require(path.join(APP, "plugins", "registry.js")).get("comments"), sp = reg.collections.comments;
  for (let i = 0; i < 60; i++) pdata.srv.add("comments", "comments", sp, { post: "hello", name: "Seed" + i, message: "seeded comment number " + String(i).padStart(2, "0") }, { approved: true });
  res.send("ok");
});
app.listen(port, "127.0.0.1", () => { console.log("DATA " + tmp); console.log("READY " + port); });
process.on("SIGTERM", () => { require(path.join(APP, "plugins", "host.js")).stopAll(); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(0); });

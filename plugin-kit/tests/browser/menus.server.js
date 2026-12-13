// Static test servers for the drop-down menus. One site per menu look, each on its own port (PORT, PORT+1, ...), all built by the REAL render-site.js
// from config/brand.example.json with a nested menu.  Also serves the real Admin > Menu editor script on a page with the same markup the admin writes.
const http = require("http"), fs = require("fs"), os = require("os"), path = require("path"), { execFileSync } = require("child_process");
const ROOT = path.join(__dirname, "..", "..", ".."), APP = path.join(ROOT, "app"), base = parseInt(process.env.PORT, 10) || 8400;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-menus-"));
const L = (label, href, children) => Object.assign({ label }, href ? { href } : {}, children ? { children } : {});
const NESTED = [L("Home", "/"), L("Games", "/games/", [L("Cards", "/games/cards/", [L("Poker", "/games/cards/poker/", [L("Texas", "/games/cards/poker/texas/")])]), L("Board", "", [L("Chess", "/games/chess/")])]),
  L("Tools", "", [L("Calculator", "/tools/calc/"), L("Converter", "/tools/convert/")]), L("Blog", "/blog/"),
  L("A rather long last label", "/far/", [L("A long sub-menu link that has quite a lot of words in it", "/far/a/"), L("Second", "/far/b/")])];
const FLAT = [L("Home", "/"), L("Games", "/games/"), L("Blog", "/blog/")];
const VARIANTS = [["pills", { menu: "pills" }, NESTED], ["underline", { menu: "underline" }, NESTED], ["plain", { menu: "plain" }, NESTED], ["solid", { menu: "solid" }, NESTED],
  ["always", { menuMode: "always", menu: "solid" }, NESTED], ["never", { menuMode: "never", menu: "plain" }, NESTED], ["flat", {}, FLAT]];
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webp": "image/webp" };
const servers = [];
VARIANTS.forEach(([name, layout, nav], i) => {
  const dir = path.join(tmp, name), SITE = dir + "/site", port = base + i; fs.mkdirSync(SITE, { recursive: true });
  const brand = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "brand.example.json"), "utf8")); brand.name = "Menu Test"; brand.domain = "localhost"; brand.nav = nav; brand.layout = layout;
  fs.writeFileSync(dir + "/brand.json", JSON.stringify(brand));
  execFileSync(process.execPath, [path.join(APP, "render-site.js")], { env: Object.assign({}, process.env, { BRAND_FILE: dir + "/brand.json", SITE_DIR: SITE, TEMPLATES_DIR: path.join(ROOT, "templates"), SITE_URL: "http://localhost:" + port }), stdio: "ignore" });
  fs.writeFileSync(SITE + "/site.json", JSON.stringify({ name: brand.name, tagline: "", social: [], legal: [] }));
  const home = fs.readFileSync(SITE + "/index.html", "utf8"), inner = home.replace(" data-home", "");
  http.createServer((req, res) => {
    const u = new URL(req.url, "http://x"); let file = path.join(SITE, decodeURIComponent(u.pathname));
    if (u.pathname === "/admin-menu-test.html") { res.setHeader("Content-Type", MIME[".html"]); return res.end(fs.readFileSync(path.join(__dirname, "menus.editor.html"), "utf8")); }
    if (u.pathname === "/admin-menu.js") { res.setHeader("Content-Type", MIME[".js"]); return res.end(fs.readFileSync(path.join(ROOT, "templates", "static", "shared", "admin-menu.js"))); }
    if (file.startsWith(SITE) && fs.existsSync(file) && fs.statSync(file).isFile()) { res.setHeader("Content-Type", MIME[path.extname(file)] || "application/octet-stream"); if (u.pathname === "/site.json") res.setHeader("Access-Control-Allow-Origin", "*"); return res.end(fs.readFileSync(file)); }
    if (u.pathname.endsWith("/")) { res.setHeader("Content-Type", MIME[".html"]); return res.end(inner); }   // every page of the test site is the home page without data-home
    res.statusCode = 404; res.end("404");
  }).listen(port, "127.0.0.1", () => { servers.push(port); if (servers.length === VARIANTS.length) console.log("READY " + base); });
});
process.on("SIGTERM", () => { fs.rmSync(tmp, { recursive: true, force: true }); process.exit(0); });

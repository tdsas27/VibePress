#!/usr/bin/env node
// Accessibility checks in real Chromium against the REAL server (app/server.js): the default public pages (home, support, 404, blog, a post, links, feedback)
// and EVERY admin screen are loaded and audited (language, title, landmarks, skip link first in the tab order, labelled fields, names of buttons and links,
// alt text, duplicate ids, heading order, contrast of the text really drawn), then the keyboard is used: skip link, focus rings, the admin accordion, 320 px
// width, reduced motion and high-contrast mode, and the Theme page's live custom-CSS warning.
//   node plugin-kit/tests/a11y.e2e.js
// Requires Python 3 with the "playwright" package and its Chromium; skips cleanly where that is not available.
const fs = require("fs"), path = require("path"), os = require("os"), http = require("http"), { spawn, spawnSync } = require("child_process");
const ROOT = path.join(__dirname, "..", ".."), NM = path.join(ROOT, "app", "node_modules");
if (spawnSync("python3", ["-c", "import playwright.sync_api"], { stdio: "ignore" }).status !== 0) { console.log("Skipped: this environment has no Python Playwright install, so the real-browser accessibility test cannot run here.\n0 passed, 0 failed.\n"); process.exit(0); }
if (!fs.existsSync(NM)) { console.log("Skipped: app/node_modules is not installed here (run npm ci in app/).\n0 passed, 0 failed.\n"); process.exit(0); }
const bcrypt = require(NM + "/bcryptjs"), { authenticator } = require(NM + "/otplib");
const W = fs.mkdtempSync(path.join(os.tmpdir(), "vp-a11y-e2e-")), INST = path.join(W, "inst");
fs.mkdirSync(INST + "/app", { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, "app"))) if (f !== "node_modules" && f !== "data") fs.cpSync(path.join(ROOT, "app", f), INST + "/app/" + f, { recursive: true });
fs.symlinkSync(NM, INST + "/app/node_modules"); fs.mkdirSync(INST + "/app/data/posts", { recursive: true });
for (const d of ["templates", "config"]) fs.cpSync(path.join(ROOT, d), INST + "/" + d, { recursive: true });
fs.copyFileSync(path.join(ROOT, "VERSION"), INST + "/VERSION"); fs.mkdirSync(INST + "/site", { recursive: true });
const brand = JSON.parse(fs.readFileSync(INST + "/config/brand.example.json", "utf8")); brand.name = "Access Test"; brand.domain = "example.test"; brand.support = { heading: "Support us", description: "Ways to help.", buttons: [{ label: "Tip jar", url: "https://example.org/tip", color: "green" }], crypto: [] };
fs.writeFileSync(INST + "/brand.json", JSON.stringify(brand));
const SECRET = authenticator.generateSecret(), PASS = "correct horse battery staple";
fs.writeFileSync(INST + "/app/data/admin.json", JSON.stringify({ username: "owner", hash: bcrypt.hashSync(PASS, 4), totp: SECRET, recovery: [bcrypt.hashSync("abcdef0123", 4)], lastCode: "" }));
fs.writeFileSync(INST + "/app/data/posts/hello-a11y.json", JSON.stringify({ title: "Hello accessibility", slug: "hello-a11y", status: "published", body: "## A heading\n\nSome **bold** words and a [link](/links/).\n\n![A small test picture](/shared/img/logo.webp)", tags: ["test"], published: "2026-01-01T00:00:00.000Z", updated: "2026-01-01T00:00:00.000Z" }));
const env = Object.assign({}, process.env, { SESSION_SECRET: "s".repeat(48), SITE_DIR: INST + "/site", BRAND_FILE: INST + "/brand.json", SITE_URL: "http://127.0.0.1", BACKUP_DIR: INST + "/backups", NODE_ENV: "test", VP_BCRYPT_ROUNDS: "4" });
fs.cpSync(INST + "/templates/static", INST + "/site", { recursive: true });   // what the install step does: shipped static files first, rendered files on top
const rs = () => spawnSync(process.execPath, [INST + "/app/render-site.js"], { env, cwd: INST + "/app", stdio: "ignore" }); rs(); if (!fs.existsSync(INST + "/site/404.html")) fs.copyFileSync(INST + "/templates/static/404.html", INST + "/site/404.html");   // the install step copies the shipped 404 page

const APP = 9100 + Math.floor(Math.random() * 400), FRONT = APP + 500;
let proc, out = "", front;
const stop = () => new Promise(res => { try { front && front.close(); } catch {} if (!proc || proc.exitCode !== null) return res(); proc.once("exit", res); proc.kill("SIGTERM"); });
const boot = () => new Promise((res, rej) => {
  proc = spawn(process.execPath, [INST + "/app/server.js"], { cwd: INST + "/app", env: Object.assign({}, env, { PORT: String(APP) }), stdio: ["ignore", "pipe", "pipe"] });
  proc.stdout.on("data", d => out += d); proc.stderr.on("data", d => out += d);
  const t0 = Date.now(), tick = () => out.includes("listening") ? res() : Date.now() - t0 > 30000 || proc.exitCode !== null ? rej(new Error("server did not start: " + out.slice(0, 600))) : setTimeout(tick, 100); tick();
});
// Nginx stand-in: the app's own addresses go to the app, everything else is read from the built site folder
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "application/javascript", ".json": "application/json", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml" };
const APPY = /^\/(admin|blog|links|go|feedback|apps|get|x-api)(\/|$|\?)/;
const startFront = () => new Promise(res => {
  front = http.createServer((req, rsp) => {
    if (APPY.test(req.url)) {
      const p = http.request({ host: "127.0.0.1", port: APP, path: req.url, method: req.method, headers: Object.assign({}, req.headers, { "x-forwarded-for": "10.7.7.7" }) }, r => { rsp.writeHead(r.statusCode, r.headers); r.pipe(rsp); });
      p.on("error", () => { rsp.statusCode = 502; rsp.end("bad gateway"); }); req.pipe(p); return;
    }
    let f = path.join(INST, "site", decodeURIComponent(req.url.split("?")[0])); if (!f.startsWith(path.join(INST, "site"))) { rsp.statusCode = 403; return rsp.end(); }
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
    if (!fs.existsSync(f)) { rsp.statusCode = 404; return rsp.end("not found"); }
    if (f.endsWith("404.html")) { rsp.writeHead(404, { "content-type": "text/html" }); return rsp.end(fs.readFileSync(f)); }
    rsp.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" }); rsp.end(fs.readFileSync(f));
  }).listen(FRONT, "127.0.0.1", res);
});
const jar = {};
const req = async (method, p, body) => {
  const h = { "x-forwarded-for": "10.7.7.7", cookie: Object.values(jar).map(c => c.name + "=" + c.value).join("; ") }; if (body) h["content-type"] = "application/x-www-form-urlencoded";
  const r = await fetch("http://127.0.0.1:" + APP + p, { method, redirect: "manual", headers: h, body: body ? new URLSearchParams(body).toString() : undefined });
  for (const c of r.headers.getSetCookie()) { const parts = c.split(";").map(s => s.trim()), i = parts[0].indexOf("="), name = parts[0].slice(0, i), value = parts[0].slice(i + 1), pa = (parts.find(x => /^path=/i.test(x)) || "path=/").slice(5); if (/expires=Thu, 01 Jan 1970/i.test(c) || value === "") delete jar[name + "|" + pa]; else jar[name + "|" + pa] = { name, value, path: pa }; }
  return { status: r.status, loc: r.headers.get("location"), text: await r.text() };
};
const csrf = html => (/name="_csrf" value="([0-9a-f]+)"/.exec(html) || [])[1] || "";

(async () => {
  let failed = 0, passed = 0; const say = (ok, name, why) => { if (ok) passed++; else { failed++; console.log("  FAIL  " + name + (why ? "  -> " + why : "")); } };
  try {
    await boot(); await startFront();
    let g = await req("GET", "/admin/login"); await req("POST", "/admin/login", { username: "owner", password: PASS, _csrf: csrf(g.text) });
    g = await req("GET", "/admin/verify"); const v = await req("POST", "/admin/verify", { code: authenticator.generate(SECRET), _csrf: csrf(g.text) });
    say(v.status === 302, "sign in with password and authenticator", "status " + v.status);
    const dash = await req("GET", "/admin/"); say(dash.status === 200 && /adm-side/.test(dash.text), "the dashboard has the left-hand accordion", "status " + dash.status);

    // the Themes screens as they look once themes are installed: one in use (with a saved look), one installed, one waiting on its review
    const stageTheme = async id => { const l = await req("GET", "/admin/themes/"), r = await req("POST", "/admin/themes/catalog/review", { id, version: "1.0.0", _csrf: csrf(l.text) }); return (/t=([0-9a-f]{16})/.exec(r.loc || "") || [])[1]; };
    const putTheme = async (id, use) => { const t = await stageTheme(id), rv = await req("GET", "/admin/themes/review?t=" + t); const b = { t, _csrf: csrf(rv.text) }; if (use) b.use = "1"; await req("POST", "/admin/themes/install", b); };
    await putTheme("daylight", false); await putTheme("midnight-ink", true);
    const waiting = await stageTheme("paper-notes");
    const themePages = ["/admin/themes/review?t=" + waiting, "/admin/themes/switch?id=daylight", "/admin/themes/remove?id=midnight-ink", "/admin/themes/mine"];
    const nav = require(INST + "/app/adminnav.js");
    const admin = Array.from(new Set(nav.flat().map(it => it[3]).concat(["/admin/", "/admin/blog/new", "/admin/pages/new", "/admin/users/", "/admin/settings/"]).concat(themePages)));
    const publicPages = ["/", "/support/", "/404.html", "/blog/", "/blog/hello-a11y", "/links/", "/feedback/"];
    const cfg = path.join(W, "cfg.json");
    fs.writeFileSync(cfg, JSON.stringify({ port: FRONT, cookies: Object.values(jar), public: publicPages, admin }));
    const r = await new Promise(res => { const c = spawn("python3", [path.join(__dirname, "browser", "a11y.browser.py"), cfg]); let o = "", e = "";   // async: the stand-in web server lives in this process
      c.stdout.on("data", d => o += d); c.stderr.on("data", d => e += d); const t = setTimeout(() => c.kill("SIGKILL"), 280000); c.on("close", st => { clearTimeout(t); res({ status: st, stdout: o, stderr: e }); }); });
    if (process.env.A11Y_DEBUG) console.log("status", r.status, r.stdout.slice(-1500), r.stderr.slice(-1500));
    let s = null; try { s = JSON.parse(r.stdout.trim().split("\n").pop()); } catch { console.log((r.stdout || "").slice(-800), (r.stderr || "").slice(-800)); }
    if (s) { passed += s.passed; failed += s.failed; for (const d of s.detail) console.log("  " + d); } else failed++;
  } catch (e) { failed++; console.log("  CRASH  " + e.message); }
  await stop(); try { fs.rmSync(W, { recursive: true, force: true }); } catch {}
  console.log(`\n${passed} passed, ${failed} failed.\n`); process.exit(failed ? 1 : 0);
})();

#!/usr/bin/env node
// Admin > Home page against the REAL server (app/server.js): sign in, upload a page with a real multipart form (real multer, real CSRF check), see it as the
// public home page, switch back, and open the locked preview in real Chromium to prove the page cannot reach the admin session.
//   node plugin-kit/tests/homepage.e2e.js        (needs app/node_modules and Python Playwright; skips cleanly without them)
const fs = require("fs"), path = require("path"), os = require("os"), http = require("http"), { spawn, spawnSync } = require("child_process");
const ROOT = path.join(__dirname, "..", ".."), NM = path.join(ROOT, "app", "node_modules");
if (!fs.existsSync(NM)) { console.log("Skipped: app/node_modules is not installed here (run npm ci in app/).\n0 passed, 0 failed.\n"); process.exit(0); }
const HAVE_BROWSER = spawnSync("python3", ["-c", "import playwright.sync_api"], { stdio: "ignore" }).status === 0;
const { ZipWriter } = require(path.join(ROOT, "app", "zipwrite.js"));
const bcrypt = require(NM + "/bcryptjs"), { authenticator } = require(NM + "/otplib");
const W = fs.mkdtempSync(path.join(os.tmpdir(), "vp-home-e2e-")), INST = path.join(W, "inst");
fs.mkdirSync(INST + "/app", { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, "app"))) if (f !== "node_modules" && f !== "data") fs.cpSync(path.join(ROOT, "app", f), INST + "/app/" + f, { recursive: true });
fs.symlinkSync(NM, INST + "/app/node_modules"); fs.mkdirSync(INST + "/app/data/posts", { recursive: true });
for (const d of ["templates", "config"]) fs.cpSync(path.join(ROOT, d), INST + "/" + d, { recursive: true });
fs.copyFileSync(path.join(ROOT, "VERSION"), INST + "/VERSION"); fs.mkdirSync(INST + "/site", { recursive: true });
const brand = JSON.parse(fs.readFileSync(INST + "/config/brand.example.json", "utf8")); brand.name = "Home Test"; brand.domain = "example.test";
fs.writeFileSync(INST + "/brand.json", JSON.stringify(brand));
const SECRET = authenticator.generateSecret(), PASS = "correct horse battery staple";
fs.writeFileSync(INST + "/app/data/admin.json", JSON.stringify({ username: "owner", hash: bcrypt.hashSync(PASS, 4), totp: SECRET, recovery: [bcrypt.hashSync("abcdef0123", 4)], lastCode: "" }));
const env = Object.assign({}, process.env, { SESSION_SECRET: "s".repeat(48), SITE_DIR: INST + "/site", BRAND_FILE: INST + "/brand.json", SITE_URL: "http://127.0.0.1", BACKUP_DIR: INST + "/backups", NODE_ENV: "test", VP_BCRYPT_ROUNDS: "4" });
fs.cpSync(INST + "/templates/static", INST + "/site", { recursive: true });
const render = () => spawnSync(process.execPath, [INST + "/app/render-site.js"], { env, cwd: INST + "/app", encoding: "utf8" }); render();

const APP = 9100 + Math.floor(Math.random() * 400), FRONT = APP + 500;
let proc, out = "", front;
const stop = () => new Promise(res => { try { front && front.close(); } catch {} if (!proc || proc.exitCode !== null) return res(); proc.once("exit", res); proc.kill("SIGTERM"); });
const boot = () => new Promise((res, rej) => {
  out = ""; proc = spawn(process.execPath, [INST + "/app/server.js"], { cwd: INST + "/app", env: Object.assign({}, env, { PORT: String(APP) }), stdio: ["ignore", "pipe", "pipe"] });
  proc.stdout.on("data", d => out += d); proc.stderr.on("data", d => out += d);
  const t0 = Date.now(), tick = () => out.includes("listening") ? res() : Date.now() - t0 > 30000 || proc.exitCode !== null ? rej(new Error("server did not start: " + out.slice(0, 600))) : setTimeout(tick, 100); tick();
});
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "application/javascript", ".json": "application/json", ".webp": "image/webp", ".png": "image/png" };
const startFront = () => new Promise(res => {   // Nginx stand-in: the site folder as it is on disk
  front = http.createServer((rq, rsp) => {
    let f = path.join(INST, "site", decodeURIComponent(rq.url.split("?")[0])); if (!f.startsWith(path.join(INST, "site"))) { rsp.statusCode = 403; return rsp.end(); }
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
    if (!fs.existsSync(f)) { rsp.statusCode = 404; return rsp.end("not found"); }
    rsp.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" }); rsp.end(fs.readFileSync(f));
  }).listen(FRONT, "127.0.0.1", res);
});
const jar = {};
const send = async (method, p, body, form) => {
  const h = { "x-forwarded-for": "10.7.7.7", cookie: Object.values(jar).map(c => c.name + "=" + c.value).join("; ") };
  let b; if (form) b = form; else if (body) { h["content-type"] = "application/x-www-form-urlencoded"; b = new URLSearchParams(body).toString(); }
  const r = await fetch("http://127.0.0.1:" + APP + p, { method, redirect: "manual", headers: h, body: b });
  for (const c of r.headers.getSetCookie()) { const parts = c.split(";").map(s => s.trim()), i = parts[0].indexOf("="); jar[parts[0].slice(0, i)] = { name: parts[0].slice(0, i), value: parts[0].slice(i + 1), path: (parts.find(x => /^path=/i.test(x)) || "path=/").slice(5) }; }
  return { status: r.status, loc: r.headers.get("location"), headers: r.headers, text: await r.text() };
};
const csrf = html => (/name="_csrf" value="([0-9a-f]+)"/.exec(html) || [])[1] || "";
const pub = async p => (await fetch("http://127.0.0.1:" + FRONT + p)).text();
const MARK = "VP-E2E-UPLOADED-HOME", PAGE = `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>E2E home</title></head><body><h1 id="h">${MARK}</h1><script>document.getElementById("h").setAttribute("data-ran","yes");</script></body></html>\n`;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const mkzip = async entries => { const parts = [], z = new ZipWriter(async b => { parts.push(Buffer.from(b)); }); for (const [n, d] of entries) await z.add(n, d); await z.finish(); return Buffer.concat(parts); };
const ZMARK = "VP-E2E-ZIP-HOME", ZPAGE = `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Zip e2e</title><link rel="stylesheet" href="css/site.css"></head><body><h1 id="h">${ZMARK}</h1><img id="pic" src="img/p.png" alt=""><script src="js/app.js"></script><script src="/assets/root.js"></script></body></html>\n`;
const upload = async (fields, file) => { const g = await send("GET", "/admin/home/"), f = new FormData(); f.append("_csrf", csrf(g.text)); for (const [k, v] of Object.entries(fields)) f.append(k, v); if (file) f.append("page", new Blob([file.data], { type: "text/html" }), file.name); return send("POST", "/admin/home/save", null, f); };

(async () => {
  let failed = 0, passed = 0; const say = (ok, name, why) => { if (ok) { passed++; console.log("  PASS  " + name); } else { failed++; console.log("  FAIL  " + name + (why ? "  -> " + String(why).slice(0, 240) : "")); } };
  try {
    await boot(); await startFront();
    let g = await send("GET", "/admin/login"); await send("POST", "/admin/login", { username: "owner", password: PASS, _csrf: csrf(g.text) });
    g = await send("GET", "/admin/verify"); const v = await send("POST", "/admin/verify", { code: authenticator.generate(SECRET), _csrf: csrf(g.text) });
    say(v.status === 302, "sign in with password and authenticator", v.status);

    g = await send("GET", "/admin/home/");
    say(g.status === 200 && /uses the default home page/.test(g.text) && /Home page/.test(g.text), "the screen opens and says the default page is in use", g.status);
    say(/<a href="\/admin\/home\/"/.test((await send("GET", "/admin/")).text), "it is on the Dashboard and in the left-hand menu");
    say((await pub("/")).includes('id="home-cards"') && !(await pub("/")).includes(MARK), "the public home page starts as the default one");

    let r = await upload({ mode: "custom" }, null);
    say(r.status === 400 && /Choose an HTML file/.test(r.text), "your own page with no file is refused by the real server", r.status);
    r = await upload({ mode: "custom" }, { data: "<h1>not a page</h1>", name: "bad.html" });
    say(r.status === 400 && /complete web page/.test(r.text) && !(await pub("/")).includes("not a page"), "a file that is not a page is refused", r.status);
    const noCsrf = new FormData(); noCsrf.append("mode", "custom"); noCsrf.append("page", new Blob([PAGE], { type: "text/html" }), "x.html");
    r = await send("POST", "/admin/home/save", null, noCsrf);
    say(r.status === 403 && !(await pub("/")).includes(MARK), "a multipart post without the CSRF token is refused and changes nothing", r.status);

    r = await upload({ mode: "custom" }, { data: PAGE, name: "e2e-home.html" });
    say(r.status === 302 && r.loc === "/admin/home/?saved=1", "a real multipart upload is accepted", r.status + " " + r.text.slice(0, 150));
    const home = await pub("/");
    say(home.replace(/\?v=[0-9a-f]{8}/g, "") === PAGE, "the public home page is the uploaded file, byte for byte", home.slice(0, 200));
    say(!fs.existsSync(INST + "/site/home-page.html") && fs.readFileSync(INST + "/app/data/home-page.html", "utf8") === PAGE, "the upload is stored in data/, not in the public folder");
    g = await send("GET", "/admin/home/"); say(/uses your uploaded page/.test(g.text) && /e2e-home\.html/.test(g.text), "the screen says your page is in use, with the file name");

    r = await send("GET", "/admin/home/preview");
    say(r.status === 302 && /^\/admin\/home\/p\/[0-9a-f]{32}\/$/.test(r.loc || ""), "opening the preview sends you to a private address", r.status + " " + r.loc);
    const pr = await fetch("http://127.0.0.1:" + APP + r.loc);       // no cookie at all, as the browser's sandboxed page requests are
    say(pr.status === 200 && pr.headers.get("content-security-policy") === "sandbox allow-scripts" && /no-store/.test(pr.headers.get("cache-control") || "") && pr.headers.get("x-content-type-options") === "nosniff" && (await pr.text()).includes(MARK), "that address works without any sign-in cookie and carries exactly the sandbox policy (nothing in the app overrides it)", pr.status + " " + pr.headers.get("content-security-policy"));

    const browse = (url, expect) => {
      const py = `
import os, json
from playwright.sync_api import sync_playwright
cookies = json.loads(os.environ["COOKIES"]); url = os.environ["URL"]; app = os.environ["APP"]
res = {}
with sync_playwright() as p:
    b = p.chromium.launch(); c = b.new_context()
    c.add_cookies([{"name": k["name"], "value": k["value"], "url": app} for k in cookies])
    pg = c.new_page(); pg.goto(url); pg.wait_for_timeout(400)
    res["text"] = pg.inner_text("#h")
    res["ran"] = pg.get_attribute("#h", "data-ran")
    res["origin"] = pg.evaluate("window.origin")
    res["cookie"] = pg.evaluate("(() => { try { return document.cookie === '' ? 'empty' : 'readable'; } catch (e) { return 'blocked'; } })()")
    res["bg"] = pg.evaluate("getComputedStyle(document.body).backgroundColor")
    res["pic"] = pg.evaluate("(() => { const i = document.getElementById('pic'); return i ? i.naturalWidth : -1; })()")
    res["rel"] = pg.get_attribute("#h", "data-rel")
    res["root"] = pg.get_attribute("#h", "data-root")
    res["fetch"] = pg.evaluate("""() => fetch('/admin/', {credentials: 'include'}).then(r => r.text()).then(t => /Dashboard/.test(t) ? 'read-admin' : 'no-admin', () => 'blocked')""")
    b.close()
print(json.dumps(res))`;
      return new Promise(done => {   // asynchronous: the site stand-in lives in this process and must keep answering the browser
        const cp = spawn("python3", ["-c", py], { env: Object.assign({}, process.env, { COOKIES: JSON.stringify(Object.values(jar)), URL: url, APP: "http://127.0.0.1:" + APP }) });
        let so = "", se = ""; cp.stdout.on("data", d => so += d); cp.stderr.on("data", d => se += d);
        const t = setTimeout(() => cp.kill("SIGKILL"), 60000);
        cp.on("close", () => { clearTimeout(t); let o = {}; try { o = JSON.parse(so.trim().split("\n").pop()); } catch { /* reported by the caller */ } done({ o, raw: so + se.slice(-400) }); });
      });
    };
    if (HAVE_BROWSER) {
      const prv = (await send("GET", "/admin/home/preview")).loc;
      const { o, raw } = await browse("http://127.0.0.1:" + APP + prv, MARK);
      say(o.text === MARK && o.ran === "yes", "in real Chromium the previewed page is shown and its script runs", raw);
      say(o.origin === "null", "...but in an empty origin, not the admin's", JSON.stringify(o));
      say(o.cookie === "blocked" || o.cookie === "empty", "...so it cannot read the admin cookies", JSON.stringify(o));
      say(o.fetch !== "read-admin", "...and its requests to the admin do not carry the sign-in", JSON.stringify(o));
    } else console.log("  SKIP  real-browser checks of the preview (no Python Playwright here)");

    // ---- a zip: the page plus its files, in folders ----
    const ZIP = await mkzip([["mysite/index.html", ZPAGE], ["mysite/css/site.css", "body{background:#010203}"], ["mysite/img/p.png", PNG], ["mysite/js/app.js", "document.getElementById('h').setAttribute('data-rel','yes');"], ["mysite/assets/root.js", "document.getElementById('h').setAttribute('data-root','yes');"], ["mysite/.DS_Store", "x"]]);
    r = await upload({ mode: "custom" }, { data: ZIP, name: "mysite.zip" });
    say(r.status === 302 && r.loc === "/admin/home/?saved=1", "a real multipart zip upload is accepted", r.status + " " + r.text.slice(0, 200));
    const zhome = await pub("/");
    say(zhome.includes(ZMARK) && !zhome.includes(MARK), "the public home page is the zip's index.html");
    const asset = async p => { const x = await fetch("http://127.0.0.1:" + FRONT + p); return { status: x.status, type: x.headers.get("content-type") || "", len: (await x.arrayBuffer()).byteLength }; };
    const a1 = await asset("/css/site.css"), a2 = await asset("/img/p.png"), a3 = await asset("/js/app.js"), a4 = await asset("/assets/root.js");
    say(a1.status === 200 && a2.status === 200 && a2.len === PNG.length && a3.status === 200 && a4.status === 200, "the zip's files are served from the site at the top level, folders kept", JSON.stringify([a1, a2, a3, a4]));
    say(!fs.existsSync(INST + "/site/.DS_Store") && !fs.existsSync(INST + "/site/mysite"), "junk files are left out and the zip's top folder is not part of the address");
    g = await send("GET", "/admin/home/"); say(/zip with 5 files/.test(g.text) && /mysite\.zip/.test(g.text), "the screen says it is a zip, with the file count", g.text.slice(0, 200));
    if (HAVE_BROWSER) {
      const front = await browse("http://127.0.0.1:" + FRONT + "/", ZMARK);
      say(front.o.text === ZMARK && front.o.bg === "rgb(1, 2, 3)" && front.o.pic === 1 && front.o.rel === "yes" && front.o.root === "yes", "in real Chromium the public home page is styled by the zip's CSS, shows its picture and runs its relative and root scripts", front.raw.slice(-500));
      const prv2 = (await send("GET", "/admin/home/preview")).loc;
      const pv = await browse("http://127.0.0.1:" + APP + prv2, ZMARK);
      say(pv.o.text === ZMARK && pv.o.bg === "rgb(1, 2, 3)" && pv.o.pic === 1 && pv.o.rel === "yes", "the preview of the zip also loads its CSS, picture and script (no sign-in cookie needed for them)", pv.raw);
      say(pv.o.origin === "null" && pv.o.fetch !== "read-admin", "...still in the locked box", JSON.stringify(pv.o));
    }
    const expired = await fetch("http://127.0.0.1:" + APP + "/admin/home/p/" + "0".repeat(32) + "/css/site.css");
    say(expired.status === 404, "a preview address that is made up shows nothing");
    r = await send("POST", "/admin/home/save", null, (() => { const f = new FormData(); f.append("mode", "custom"); return f; })());
    say(r.status === 403, "saving without the CSRF token is refused");
    const clash = await mkzip([["index.html", ZPAGE], ["uploads/x.png", PNG]]);
    r = await upload({ mode: "custom" }, { data: clash, name: "clash.zip" });
    say(r.status === 400 && /uploads/.test(r.text) && (await pub("/")).includes(ZMARK), "a zip using a name the site already uses is refused and the live page is unchanged", r.status);
    // back to a single page for the steps below (replaces the zip: its files leave the site)
    r = await upload({ mode: "custom" }, { data: PAGE, name: "e2e-home.html" });
    say(r.status === 302 && (await asset("/css/site.css")).status === 404 && (await pub("/")).includes(MARK), "uploading a single page again replaces the zip: its files are gone from the site");

    r = await upload({ mode: "custom", wrap: "1" }, null);
    const w = await pub("/");
    say(r.status === 302 && /id="tds-header"/.test(w) && /id="tds-footer"/.test(w) && w.includes(MARK), "with the header and footer option the real home page has both and the page's own text");

    await stop(); await boot(); await startFront();     // restart the whole app
    g = await send("GET", "/admin/home/");
    say(g.status === 200 && /uses your uploaded page/.test(g.text), "after a restart the choice is still there (sign-in survives or is asked again)", g.status);
    const rr = render();
    say(rr.status === 0 && (await pub("/")).includes(MARK), "a rebuild with render-site.js (as update.sh and the container do) keeps the page", rr.stderr);

    r = await upload({ mode: "default" }, null);
    say(r.status === 302 && (await pub("/")).includes('id="home-cards"') && fs.existsSync(INST + "/app/data/home-page.html"), "choosing the default brings it back and keeps the upload");
    g = await send("GET", "/admin/home/"); const rm = await send("POST", "/admin/home/remove", { _csrf: csrf(g.text) });
    say(rm.status === 302 && !fs.existsSync(INST + "/app/data/home-page.html") && !fs.existsSync(INST + "/app/data/home-files") && !(await pub("/")).includes(MARK), "deleting the upload removes the file");
    const audit = fs.existsSync(INST + "/app/data/audit.log") ? fs.readFileSync(INST + "/app/data/audit.log", "utf8") : "";
    say(/"action":"home\.save"/.test(audit) && /"action":"home\.remove"/.test(audit), "the changes are in the audit log as home.save and home.remove", audit.slice(-300));
  } catch (e) { failed++; console.log("  FAIL  crashed -> " + e.stack + "\n" + out.slice(-600)); }
  await stop(); fs.rmSync(W, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed.\n`); process.exit(failed ? 1 : 0);
})();

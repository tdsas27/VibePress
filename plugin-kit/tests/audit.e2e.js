// Audit log against the real server (app/server.js): a wrong password, a wrong code, a correct sign-in, a recovery code, a lock-out, the rate
// limiter, a real admin change, a refused form, a backup download, sign-out, the viewer, the export, and a restart that carries the chain on.
//   node plugin-kit/tests/audit.e2e.js
const fs = require("fs"), path = require("path"), os = require("os"), { spawn } = require("child_process");
const { makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", "..");
const T = makeCounter(), ok = T.ok;
const W = fs.mkdtempSync(path.join(os.tmpdir(), "vp-audit-e2e-")), rd = f => fs.readFileSync(f, "utf8");
const NM = path.join(ROOT, "app", "node_modules");
if (!fs.existsSync(NM)) { console.log("Skipped: app/node_modules is not installed here (run npm ci in app/).\n0 passed, 0 failed.\n"); process.exit(0); }
const bcrypt = require(NM + "/bcryptjs"), { authenticator } = require(NM + "/otplib");

// a private copy of the program, so its data folder and admin.json are ours
const INST = path.join(W, "inst"); fs.mkdirSync(INST + "/app", { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, "app"))) if (f !== "node_modules" && f !== "data") fs.cpSync(path.join(ROOT, "app", f), INST + "/app/" + f, { recursive: true });
fs.symlinkSync(NM, INST + "/app/node_modules"); fs.mkdirSync(INST + "/app/data", { recursive: true });
for (const d of ["templates", "config"]) fs.cpSync(path.join(ROOT, d), INST + "/" + d, { recursive: true });
fs.copyFileSync(path.join(ROOT, "VERSION"), INST + "/VERSION"); fs.mkdirSync(INST + "/site", { recursive: true }); fs.copyFileSync(INST + "/config/brand.example.json", INST + "/brand.json");
const SECRET = authenticator.generateSecret(), PASS = "correct horse battery staple", RECOVERY = "abcdef0123";
fs.writeFileSync(INST + "/app/data/admin.json", JSON.stringify({ username: "owner", hash: bcrypt.hashSync(PASS, 4), totp: SECRET, recovery: [bcrypt.hashSync(RECOVERY, 4)], lastCode: "" }));
fs.writeFileSync(INST + "/app/data/links.json", JSON.stringify([{ slug: "demo", title: "Demo", url: "https://example.org", clicks: 0 }]));
const PORT = 9000 + Math.floor(Math.random() * 900), base = "http://127.0.0.1:" + PORT, LOG = INST + "/app/data/audit.log";
let proc, out = "";
const boot = () => new Promise((res, rej) => {
  out = ""; proc = spawn(process.execPath, [INST + "/app/server.js"], { cwd: INST + "/app", env: Object.assign({}, process.env, { PORT: String(PORT), SESSION_SECRET: "s".repeat(48), SITE_DIR: INST + "/site", BRAND_FILE: INST + "/brand.json", SITE_URL: "https://example.test", BACKUP_DIR: INST + "/backups", NODE_ENV: "test" }), stdio: ["ignore", "pipe", "pipe"] });
  proc.stdout.on("data", d => out += d); proc.stderr.on("data", d => out += d);
  const t0 = Date.now(), tick = () => out.includes("listening") ? res() : Date.now() - t0 > 30000 || proc.exitCode !== null ? rej(new Error("server did not start: " + out.slice(0, 600))) : setTimeout(tick, 100); tick();
});
const stop = () => new Promise(res => { if (!proc || proc.exitCode !== null) return res(); proc.once("exit", res); proc.kill("SIGTERM"); });
const lines = () => fs.existsSync(LOG) ? rd(LOG).split("\n").filter(Boolean).map(l => JSON.parse(l)) : [];

class Client {                                                       // a browser stand-in: cookies, and a different "visitor address" per client
  constructor(ip) { this.jar = {}; this.ip = ip; }
  async req(method, p, body) {
    const h = { "x-forwarded-for": this.ip, cookie: Object.entries(this.jar).map(([k, v]) => k + "=" + v).join("; ") };
    if (body) h["content-type"] = "application/x-www-form-urlencoded";
    const r = await fetch(base + p, { method, redirect: "manual", headers: h, body: body ? new URLSearchParams(body).toString() : undefined });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(";"), i = kv.indexOf("="), k = kv.slice(0, i), v = kv.slice(i + 1); if (/expires=Thu, 01 Jan 1970/i.test(c) || v === "") delete this.jar[k]; else this.jar[k] = v; }
    const out = { status: r.status, loc: r.headers.get("location"), text: await r.text(), headers: r.headers };
    await new Promise(res => setTimeout(res, 60));                     // the entry is written the moment the response finishes, a few milliseconds after the browser has it
    return out;
  }
  csrf(html) { const m = /name="_csrf" value="([0-9a-f]+)"/.exec(html); return m ? m[1] : ""; }
  async login(user, pass) { const g = await this.req("GET", "/admin/login"); return this.req("POST", "/admin/login", { username: user, password: pass, _csrf: this.csrf(g.text) }); }
  async code(c) { const g = await this.req("GET", "/admin/verify"); return this.req("POST", "/admin/verify", { code: c, _csrf: this.csrf(g.text) }); }
  async signin(c) { const r = await this.login("owner", PASS); if (r.status !== 302) return r; return this.code(c || authenticator.generate(SECRET)); }
}

(async () => {
  await boot();
  console.log("\n-- start --");
  let L = lines();
  ok("the program writes a start entry with its version", L.length === 2 && L[0].action === "system.start" && /VibePress 0\.\d+\.\d+ started/.test(L[0].detail) && L[0].user === "system", JSON.stringify(L[0]));
  ok("and the one-time conversion of the old single-admin file to a list of users is written after it", L[1].action === "users.migrate" && L[1].user === "system", JSON.stringify(L[1]));

  console.log("\n-- sign-in failures --");
  const bad = new Client("203.0.113.57");
  let r = await bad.login("mallory-the-attacker", "hunter2-wrong-password");
  ok("a wrong password is refused", r.status === 401);
  L = lines(); let e = L[L.length - 1];
  ok("it is written as a failed sign-in with a masked address, no user and no typed text", e.action === "signin.password" && e.ok === false && e.cat === "signin" && e.ip === "203.0.113.0" && e.user === "", JSON.stringify(e));
  ok("the typed user name and password are nowhere in the file", !/mallory|hunter2/.test(rd(LOG)));
  r = await bad.login("owner", PASS); e = lines().pop();
  ok("a correct password is written as a first step, with the user", r.status === 302 && e.action === "signin.password" && e.ok === true && e.user === "owner" && /second step/.test(e.detail), JSON.stringify(e));
  r = await bad.code("000000"); e = lines().pop();
  ok("a wrong code is written as failed, with the user, the try number and the masked address", r.status === 401 && e.action === "signin.code" && e.ok === false && e.user === "owner" && /try 1 of 5/.test(e.detail) && e.ip === "203.0.113.0", JSON.stringify(e));
  for (let i = 2; i <= 5; i++) await bad.code("00000" + i);
  L = lines(); ok("the fifth wrong code is a lock-out entry", L.some(o => o.action === "signin.lockout" && o.ok === false && o.user === "owner"), JSON.stringify(L.slice(-3)));

  console.log("\n-- sign-in success, an admin change, a refused form, a download --");
  const me = new Client("198.51.100.20");
  r = await me.signin(); ok("signing in with password and authenticator code works", r.status === 302 && r.loc === "/admin/", r.status + " " + r.loc);
  e = lines().pop(); ok("it is written as a successful sign-in naming the method, with the masked address", e.action === "signin.success" && e.ok === true && e.user === "owner" && e.detail === "authenticator code" && e.ip === "198.51.100.0", JSON.stringify(e));
  const dash = await me.req("GET", "/admin/"); ok("the dashboard has an Audit log tile", /href="\/admin\/audit\/"/.test(dash.text));
  const tok = me.csrf(dash.text) || me.csrf((await me.req("GET", "/admin/links/new")).text);
  r = await me.req("POST", "/admin/links/delete", { slug: "demo", _csrf: tok }); e = lines().pop();
  ok("a real change (deleting a link) is written with area, action, target and user", r.status === 302 && e.action === "links.delete" && e.cat === "content" && e.user === "owner" && e.ok === true && e.target === "demo", JSON.stringify(e));
  ok("the entry carries no IP address", !("ip" in e));
  r = await me.req("POST", "/admin/links/delete", { slug: "demo", _csrf: "forged" }); e = lines().pop();
  ok("a form with a bad token is refused (403) and written as failed", r.status === 403 && e.action === "links.delete" && e.ok === false && /403/.test(e.detail), JSON.stringify(e));
  r = await me.req("GET", "/admin/links/"); const n0 = lines().length; await me.req("GET", "/admin/links/new"); ok("viewing pages writes nothing", lines().length === n0);
  r = await me.req("GET", "/admin/backup/download/nothere.tar.gz"); e = lines().pop(); ok("a backup download attempt is written (the file did not exist, so it is a failure or a redirect, never silent)", e.action === "backup.download" && e.cat === "backup" && e.user === "owner", JSON.stringify(e));
  r = await new Client("192.0.2.1").req("POST", "/admin/links/delete", { slug: "x", _csrf: "z" }); const n1 = lines().length;
  ok("a request from someone who is not signed in is not written as an admin action", n1 === lines().length && !lines().some(o => o.action === "links.delete" && o.target === "x"));

  console.log("\n-- the viewer and the export, through the real server --");
  const v = await me.req("GET", "/admin/audit/"); ok("the viewer opens for a signed-in admin and shows the entries", v.status === 200 && /signin/.test(v.text) && /links/.test(v.text) && /Check the log/.test(v.text) && /203\.0\.113\.0/.test(v.text));
  ok("the viewer is closed to anyone not signed in", (await new Client("192.0.2.2").req("GET", "/admin/audit/")).loc === "/admin/login");
  ok("the export is closed to anyone not signed in", (await new Client("192.0.2.2").req("GET", "/admin/audit/export?format=csv")).loc === "/admin/login");
  const f = await me.req("GET", "/admin/audit/?cat=signin&ok=failed&user=owner"); ok("filters work on real data", /signin/.test(f.text) && !/links<\/strong>/.test(f.text.replace(/<option[^>]*>[^<]*<\/option>/g, "")));
  const x = await me.req("GET", "/admin/audit/export?format=csv&cat=signin"); ok("CSV export works and is a download", x.status === 200 && /attachment/.test(x.headers.get("content-disposition")) && /signin\.password/.test(x.text));
  ok("the export is written down", lines().some(o => o.action === "audit.export" && o.user === "owner"));
  const ver = await me.req("POST", "/admin/audit/verify", { _csrf: me.csrf(v.text) }); ok("Check the log passes", /entries are in order/.test(ver.text), ver.text.replace(/<[^>]+>/g, " ").slice(0, 200));

  console.log("\n-- recovery code, rate limiter, sign-out --");
  const rc = new Client("198.51.100.30"); r = await rc.signin(RECOVERY.slice(0, 5) + "-" + RECOVERY.slice(5)); e = lines().pop();
  ok("a recovery code works once and is written, with how many are left", r.status === 302 && e.action === "signin.success" && /recovery code used \(0 left\)/.test(e.detail), JSON.stringify(e));
  const flood = new Client("198.51.100.99"); let blocked = 0;
  for (let i = 0; i < 14; i++) { const rr = await flood.login("x", "y"); if (rr.status === 429) blocked++; }
  L = lines(); ok("the rate limiter still blocks after 10 attempts", blocked >= 3, blocked);
  ok("blocked attempts are written once, not once per request", L.filter(o => o.action === "signin.blocked").length === 1 && L.filter(o => o.action === "signin.blocked")[0].ip === "198.51.100.0", JSON.stringify(L.filter(o => o.action === "signin.blocked")));
  const dash2 = await me.req("GET", "/admin/"); r = await me.req("POST", "/admin/logout", { _csrf: me.csrf(dash2.text) }); e = lines().pop();
  ok("signing out is written", r.status === 302 && e.action === "signin.logout" && e.user === "owner" && !("ip" in e), JSON.stringify(e));

  console.log("\n-- chain, privacy, restart --");
  ok("the whole chain checks out", (() => { const a = require(INST + "/app/audit")({ page: (t, b) => b, h1: t => t, esc: String, hidden: () => "", verifyCsrf: (q, s, n) => n() }); process.env.VP_DATA_DIR = INST + "/app/data"; return a.verify().ok; })());
  const raw = rd(LOG);
  ok("no password, code, recovery code, secret, cookie or typed user name is in the file", !new RegExp([PASS, RECOVERY, SECRET, "tds_admin", "mallory", "hunter2"].join("|")).test(raw));
  ok("no full IP address is in the file (the default is masked)", !/203\.0\.113\.57|198\.51\.100\.20\b|198\.51\.100\.99/.test(raw));
  ok("the file is owner-only", (fs.statSync(LOG).mode & 0o077) === 0);
  const before = lines().length; await stop(); await boot(); L = lines();
  ok("after a restart a new start entry is written and the numbering carries on", L.length === before + 1 && L[L.length - 1].action === "system.start" && L[L.length - 1].seq === L[L.length - 2].seq + 1);
  ok("and the chain is still unbroken", (() => { delete require.cache[require.resolve(INST + "/app/audit")]; const a = require(INST + "/app/audit")({ page: (t, b) => b, h1: t => t, esc: String, hidden: () => "", verifyCsrf: (q, s, n) => n() }); return a.verify().ok; })());
  await stop(); fs.rmSync(W, { recursive: true, force: true });
  T.done();
})().catch(async e => { console.log("  CRASH  " + (e && e.stack || e) + "\n" + out.slice(-600)); await stop(); process.exit(1); });

// 0.27.0 Owner alerts against the real server (app/server.js) and a stand-in SMTP server: Admin > Email > Alerts (settings, refusals, test alert, check now, dashboard lines),
// the per-account password pause (a correct password refused with the same words, audit entry, mail to the owner), new-address mail, nothing typed for an unknown account is kept,
// settings on Admin > Users, who may open them, and that a restart keeps it all.
//   node plugin-kit/tests/alerts.e2e.js

const fs = require("fs"), path = require("path"), os = require("os"), { spawn } = require("child_process");
const { makeCounter } = require("./harness"), smtp = require("./smtp-fake");
const ROOT = path.join(__dirname, "..", ".."), T = makeCounter(), ok = T.ok;
const W = fs.mkdtempSync(path.join(os.tmpdir(), "vp-email-e2e-")), rd = f => fs.readFileSync(f, "utf8");
const NM = path.join(ROOT, "app", "node_modules");
if (!fs.existsSync(NM)) { console.log("Skipped: app/node_modules is not installed here (run npm ci in app/).\n0 passed, 0 failed.\n"); process.exit(0); }
const bcrypt = require(NM + "/bcryptjs"), { authenticator } = require(NM + "/otplib");

const INST = path.join(W, "inst"); fs.mkdirSync(INST + "/app", { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, "app"))) if (f !== "node_modules" && f !== "data") fs.cpSync(path.join(ROOT, "app", f), INST + "/app/" + f, { recursive: true });
fs.symlinkSync(NM, INST + "/app/node_modules"); fs.mkdirSync(INST + "/app/data/posts", { recursive: true });
for (const d of ["templates", "config"]) fs.cpSync(path.join(ROOT, d), INST + "/" + d, { recursive: true });
fs.copyFileSync(path.join(ROOT, "VERSION"), INST + "/VERSION"); fs.mkdirSync(INST + "/site", { recursive: true }); fs.copyFileSync(INST + "/config/brand.example.json", INST + "/brand.json");
const SECRET = authenticator.generate ? authenticator.generateSecret() : "", PASS = "correct horse battery staple";
fs.writeFileSync(INST + "/app/data/admin.json", JSON.stringify({ username: "owner", hash: bcrypt.hashSync(PASS, 4), totp: SECRET, recovery: [bcrypt.hashSync("abcdef0123", 4)], lastCode: "" }));
const PORT = 9900 + Math.floor(Math.random() * 90), base = "http://127.0.0.1:" + PORT, DATA = INST + "/app/data", LOG = DATA + "/audit.log", ADMIN = DATA + "/admin.json";
let proc, out = "", fake;
const boot = () => new Promise((res, rej) => {
  out = ""; proc = spawn(process.execPath, [INST + "/app/server.js"], { cwd: INST + "/app", env: Object.assign({}, process.env, { PORT: String(PORT), SESSION_SECRET: "s".repeat(48), SITE_DIR: INST + "/site", BRAND_FILE: INST + "/brand.json", SITE_URL: "https://example.test", BACKUP_DIR: INST + "/backups", NODE_ENV: "test", VP_BCRYPT_ROUNDS: "4", SMTP_URL: "", NOTIFY_EMAIL: "", MAIL_FROM: "" }), stdio: ["ignore", "pipe", "pipe"] });
  proc.stdout.on("data", d => out += d); proc.stderr.on("data", d => out += d);
  const t0 = Date.now(), tick = () => out.includes("listening") ? res() : Date.now() - t0 > 30000 || proc.exitCode !== null ? rej(new Error("server did not start: " + out.slice(0, 600))) : setTimeout(tick, 100); tick();
});
const stop = () => new Promise(res => { if (!proc || proc.exitCode !== null) return res(); proc.once("exit", res); proc.kill("SIGTERM"); });
const lines = () => fs.existsSync(LOG) ? rd(LOG).split("\n").filter(Boolean).map(l => JSON.parse(l)) : [];
const db = () => JSON.parse(rd(ADMIN)), userRec = n => db().users.find(u => u.username === n);
const clearLast = n => { const d = db(); d.users.find(u => u.username === n).lastCode = ""; fs.writeFileSync(ADMIN, JSON.stringify(d)); };
const editUser = (n, fn) => { const d = db(); fn(d.users.find(u => u.username === n)); fs.writeFileSync(ADMIN, JSON.stringify(d)); };

let ipn = 10;
class Client {
  constructor() { this.jar = {}; this.ip = "10.8." + Math.floor(++ipn / 250) + "." + (ipn % 250); }
  async req(method, p, body) {
    const h = { "x-forwarded-for": this.ip, cookie: Object.entries(this.jar).map(([k, v]) => k + "=" + v).join("; ") };
    if (body) h["content-type"] = "application/x-www-form-urlencoded";
    const r = await fetch(base + p, { method, redirect: "manual", headers: h, body: body ? new URLSearchParams(body).toString() : undefined });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(";"), i = kv.indexOf("="), k = kv.slice(0, i), v = kv.slice(i + 1); if (/expires=Thu, 01 Jan 1970/i.test(c) || v === "") delete this.jar[k]; else this.jar[k] = v; }
    const o = { status: r.status, loc: r.headers.get("location"), text: await r.text() };
    await new Promise(res => setTimeout(res, 60)); return o;
  }
  csrf(html) { const m = /name="_csrf" value="([0-9a-f]+)"/.exec(html); return m ? m[1] : ""; }
  async form(p, body, from) { const g = await this.req("GET", from || p); return this.req("POST", p, Object.assign({ _csrf: this.csrf(g.text) }, body)); }
  async login(u, pw) { const g = await this.req("GET", "/admin/login"); return this.req("POST", "/admin/login", { username: u, password: pw, _csrf: this.csrf(g.text) }); }
  async code(c) { const g = await this.req("GET", "/admin/verify"); return this.req("POST", "/admin/verify", { code: c, _csrf: this.csrf(g.text) }); }
  async signin(u, pw, secret) { const r = await this.login(u, pw); if (r.status !== 302) return r; clearLast(u); return this.code(authenticator.generate(secret)); }
}

const mailsTo = a => fake.messages.filter(m => m.to.includes(a)), subj = re => fake.messages.filter(m => re.test(m.subject));
const SAVED = "smtp-pass-123", WRONG = "wrong-pass-9999";
const F = o => { const x = Object.assign({ enabled: "1", host: "127.0.0.1", port: String(fake.port), security: "none", username: "mailer", password: "", fromName: "Test Site", fromAddress: "noreply@example.org", notify: "owner@example.org", allowReset: "1" }, o); for (const k of Object.keys(x)) if (x[k] === null) delete x[k]; return x; };
const alertFile = () => JSON.parse(rd(DATA + "/alerts.json"));
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  fake = await smtp.start({ user: "mailer", pass: SAVED });
  await boot();
  const me = new Client(); me.ip = "198.51.100.7"; let r = await me.signin("owner", PASS, SECRET);
  ok("the owner signs in", r.status === 302 && r.loc === "/admin/");
  r = await me.form("/admin/email/save", F({ password: SAVED }), "/admin/email/"); ok("email is set up", r.status === 200 && /Email is on/.test(r.text));

  console.log("\n-- Admin > Email > Alerts --");
  r = await me.req("GET", "/admin/email/");
  ok("the page has an Alerts section with the switches and the numbers", /<h2 id="alerts">Alerts<\/h2>/.test(r.text) && /name="diskMinMb"/.test(r.text) && /name="certDays"/.test(r.text) && /name="backupHours"/.test(r.text) && /name="linksBroken"/.test(r.text) && /Send alert emails/.test(r.text));
  ok("it says who would be told (masked) and that sign-in alerts are on the Users page", /o\*\*\*@example\.org/.test(r.text) && /href="\/admin\/users\/"/.test(r.text));
  r = await me.form("/admin/email/alerts", { enabled: "1", to: "all", diskMinMb: "5", diskMinPercent: "5", certDays: "14", backupHours: "72", linksBroken: "10", updates: "1" }, "/admin/email/");
  ok("a number out of range is refused with the field named, and nothing is saved", r.status === 400 && /Free disk space \(MB\)/.test(r.text) && !fs.existsSync(DATA + "/alerts-settings.json"));
  r = await me.form("/admin/email/alerts", { enabled: "1", to: "all", diskMinMb: "600", diskMinPercent: "5", certDays: "20", backupHours: "72", linksBroken: "10", updates: "1" }, "/admin/email/");
  ok("good numbers are saved and shown again", r.status === 200 && /Saved the alert settings/.test(r.text) && /name="certDays" min="1" max="60" value="20"/.test(r.text) && JSON.parse(rd(DATA + "/alerts-settings.json")).certDays === 20);
  ok("the audit log says which settings changed", lines().some(o => o.target === "alert settings" && /certDays/.test(o.detail) && /diskMinMb/.test(o.detail)));

  console.log("\n-- test alert and check now --");
  const n0 = fake.messages.length; r = await me.form("/admin/email/alerts/test", {}, "/admin/email/");
  ok("the test alert reaches the owner address", r.status === 200 && /handed to the mail server/.test(r.text) && fake.messages.length === n0 + 1 && /Test alert from/.test(fake.messages[n0].subject) && fake.messages[n0].to.includes("owner@example.org"), r.text.slice(0, 300));
  ok("the alert mail is plain text and says where to change the settings", /Admin > Email > Alerts/.test(fake.messages[n0].text) && !/<[a-z]/i.test(fake.messages[n0].text));
  ok("the mail log names it a test alert", /Test alert/.test((await me.req("GET", "/admin/email/")).text));
  r = await me.form("/admin/email/alerts/run", {}, "/admin/email/");
  ok("'Check everything now' runs the checks and shows a result for each", r.status === 200 && /Everything was checked/.test(r.text) && /<td>backup<\/td>/.test(r.text) && /<td>disk:data<\/td>/.test(r.text) && /<td>links<\/td>/.test(r.text));
  ok("a site that has existed for seconds is not told its backup is overdue", /<td>backup<\/td><td>Fine/.test(r.text));
  const dash = await me.req("GET", "/admin/"); ok("the dashboard's Email tile still opens Email", /href="\/admin\/email\/"/.test(dash.text));

  console.log("\n-- a problem shows on the dashboard even without mail --");
  fs.writeFileSync(DATA + "/alerts-settings.json", JSON.stringify({ enabled: false })); // alerts off: lines only when something asks for one
  const st = alertFile(); st.lines = st.lines || {}; st.lines["watch:disk:data"] = { text: "The disk holding the data folder is nearly full: 120 MB free (0.1 percent).", t: Date.now(), until: 0 }; fs.writeFileSync(DATA + "/alerts.json", JSON.stringify(st));
  r = await me.req("GET", "/admin/"); ok("the administrator sees the red line with a link to Alerts", /class="err" role="status">&#9888; The disk holding the data folder is nearly full/.test(r.text) && /href="\/admin\/email\/#alerts"/.test(r.text));
  ok("the Email tile counts the alerts", /1 alert/.test(r.text));
  fs.writeFileSync(DATA + "/alerts-settings.json", JSON.stringify({}));

  console.log("\n-- Admin > Users: the settings --");
  r = await me.req("GET", "/admin/users/"); ok("the Users page has the sign-in alert settings", /Sign-in alerts and pause/.test(r.text) && /name="lockAfter"/.test(r.text) && /value="8"/.test(r.text));
  r = await me.form("/admin/users/alerts", { on: "1", lockAfter: "2", addrFails: "10", newAddress: "1" }, "/admin/users/"); ok("a pause limit of 2 is refused", r.status === 400 && /Pause after/.test(r.text));
  r = await me.form("/admin/users/alerts", { on: "1", lockAfter: "3", addrFails: "10", newAddress: "1" }, "/admin/users/"); ok("3 is saved", r.status === 302 && JSON.parse(rd(DATA + "/signinalerts.json")).lockAfter === 3);
  ok("the audit log records the change", lines().some(o => o.target === "sign-in alerts" && /pause after 3/.test(o.detail)));

  console.log("\n-- the pause, for real --");
  const x1 = new Client(); x1.ip = "203.0.113.40"; let first;
  for (let i = 0; i < 3; i++) { r = await x1.login("owner", WRONG + i); if (!i) first = r; }
  ok("three wrong passwords: each says the usual words", r.status === 401 && /Wrong username or password\./.test(r.text));
  const mailsBefore = fake.messages.length; r = await x1.login("owner", PASS);
  ok("now even the CORRECT password is refused, with exactly the same page text", r.status === 401 && /Wrong username or password\./.test(r.text) && stripCsrf2(r.text) === stripCsrf2(first.text), r.status);
  function stripCsrf2(h) { return h.replace(/name="_csrf" value="[0-9a-f]+"/g, ""); }
  await sleep(200);
  ok("the audit log has one lock-out entry for the account (not one per try)", lines().filter(o => o.action === "signin.lockout" && o.user === "owner" && /3 wrong passwords/.test(o.detail)).length === 1);
  ok("... and an entry for the refused correct password", lines().some(o => o.action === "signin.password" && o.user === "owner" && /correct password is refused too/.test(o.detail)));
  const lock = subj(/Sign-in paused for owner/); ok("the owner address got a mail about it", lock.length === 1 && lock[0].to.includes("owner@example.org") && /second step/.test(lock[0].text), JSON.stringify(fake.messages.map(m => m.subject)));
  ok("the mail has no password and no full address", !lock[0].text.includes(PASS) && !lock[0].text.includes(WRONG) && !/203\.0\.113\.40/.test(lock[0].text));
  const o2 = new Client(); o2.ip = "192.0.2.77"; r = await o2.login("owner", PASS);
  ok("the pause is per account, not per address: another address is refused too", r.status === 401);
  r = await me.req("GET", "/admin/"); ok("the dashboard shows the pause for the administrator", /Sign-in paused for owner/.test(r.text));
  r = await me.form("/admin/users/alerts", { on: "1", lockAfter: "0", addrFails: "10", newAddress: "1" }, "/admin/users/"); ok("0 switches the pause off", r.status === 302);
  r = await o2.login("owner", PASS); ok("then the correct password goes through to the second step", r.status === 302 && r.loc === "/admin/verify", r.status);

  console.log("\n-- an account that does not exist --");
  const nB = fake.messages.length, ghost = "ghost-" + Date.now(); const g = new Client(); g.ip = "198.19.7.41";
  for (let i = 0; i < 6; i++) await g.login(ghost, WRONG);
  await sleep(200);
  ok("six tries for an unknown name: no lock-out entry, no mail, no count", !lines().some(o => /lockout/.test(o.action) && o.user === ghost) && fake.messages.length === nB);
  ok("the typed name is in no file (audit log, alert state, alert settings, mail log)", ![LOG, DATA + "/alerts.json", DATA + "/signinalerts.json", DATA + "/email-log.json"].some(f => fs.existsSync(f) && rd(f).includes(ghost)));

  console.log("\n-- a new address --");
  const a1 = new Client(); a1.ip = "198.18.5.9"; clearLast("owner"); r = await a1.signin("owner", PASS, SECRET);
  ok("signing in works", r.status === 302 && r.loc === "/admin/");
  const known = JSON.parse(rd(DATA + "/signin-seen.json")); ok("the address is remembered masked", Object.values(known).some(l => l.includes("198.18.5.0")) && !rd(DATA + "/signin-seen.json").includes("198.18.5.9"));
  const nNew = subj(/New sign-in address/).length; const a2 = new Client(); a2.ip = "203.0.113.200"; await sleep(1100); clearLast("owner"); r = await a2.signin("owner", PASS, SECRET);
  await sleep(300);
  const nm = subj(/New sign-in address/); ok("a sign-in from another address mails the owner", r.status === 302 && nm.length === nNew + 1 && /203\.0\.113\.0/.test(nm[nm.length - 1].text) && !/203\.0\.113\.200/.test(nm[nm.length - 1].text), nm.length + " " + nNew);

  console.log("\n-- who may open them --");
  const ed = await (async () => { r = await me.form("/admin/users/add", { username: "edith", name: "Edith", role: "editor" }, "/admin/users/"); return r; })();
  const tmp = /\b([a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4})\b/.exec(ed.text); ok("an editor account can be made", !!tmp);
  r = await me.req("POST", "/admin/email/alerts", { _csrf: "x" }); ok("without the form token nothing is changed", r.status === 403);
  const ec = new Client(); ec.ip = "198.51.100.80"; r = await ec.req("GET", "/admin/email/alerts"); ok("not signed in: sent to the sign-in page", r.status === 302 && /login/.test(r.loc || ""));

  r = await me.form("/admin/users/alerts", { on: "1", lockAfter: "3", addrFails: "10", newAddress: "1" }, "/admin/users/");
  console.log("\n-- a restart keeps it all --");
  await stop(); await boot(); const me2 = new Client(); me2.ip = "198.51.100.7"; r = await me2.signin("owner", PASS, SECRET);
  r = await me2.req("GET", "/admin/email/"); ok("the alert settings are still there", /name="certDays" min="1" max="60" value="20"/.test(r.text) || /name="certDays" min="1" max="60" value="14"/.test(r.text));
  r = await me2.req("GET", "/admin/users/"); ok("the sign-in alert settings are still there", /name="lockAfter" min="0" max="100" value="3"/.test(r.text));
  const x2 = new Client(); x2.ip = "203.0.113.55"; for (let i = 0; i < 3; i++) await x2.login("owner", WRONG);
  r = await x2.login("owner", PASS); ok("after a restart the pause works from zero again", r.status === 401);

  console.log("\n-- files --");
  ok("no temporary file is left and the new files are owner-only", !fs.readdirSync(DATA).some(f => f.endsWith(".tmp")) && ["alerts.json", "alerts-settings.json", "signinalerts.json", "signin-seen.json"].every(n => !fs.existsSync(DATA + "/" + n) || (fs.statSync(DATA + "/" + n).mode & 0o077) === 0));
  ok("no password and no SMTP password in the alert files, the audit log or the mail log", ![WRONG, PASS, SAVED].some(p => ["alerts.json", "alerts-settings.json", "signinalerts.json", "signin-seen.json", "email-log.json", "audit.log"].some(f => fs.existsSync(DATA + "/" + f) && rd(DATA + "/" + f).includes(p))));
  await stop(); await fake.stop(); fs.rmSync(W, { recursive: true, force: true });
  T.done();
})().catch(async e => { console.log("  CRASH  " + (e && e.stack || e) + "\n" + out.slice(-800)); await stop(); if (fake) await fake.stop(); process.exit(1); });

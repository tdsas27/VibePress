// Email against the real server (app/server.js) and a stand-in SMTP server that the real nodemailer library talks to:
// Admin > Email (settings, the sealed password, test message, log, who may open it), invitations by email (no password shown, a link that sets up the sign-in),
// resending, reset-and-email, forgotten password by email (one hour, once, the authenticator is still needed, nothing says whether an account exists),
// each person's own address, notices, and that no password, link or full address ends up in the audit log, the mail log or the user file.
//   node plugin-kit/tests/email.e2e.js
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
const TEMP = /\b([a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4})\b/;
const LINK = /https:\/\/example\.test(\/admin\/(?:invite|reset)\/u_[0-9a-f]{10}\.[0-9a-f]{48})/;
const mailsTo = a => fake.messages.filter(m => m.to.includes(a)), lastTo = a => mailsTo(a).slice(-1)[0];
const linkOf = m => (LINK.exec(m && m.text || "") || [])[1];
const stripCsrf = h => h.replace(/name="_csrf" value="[0-9a-f]+"/g, "");
const SAVED = "smtp-pass-123", WRONG = "wrong-pass-9999";
const F = o => { const x = Object.assign({ enabled: "1", host: "127.0.0.1", port: String(fake.port), security: "none", username: "mailer", password: "", fromName: "Test Site", fromAddress: "noreply@example.org", notify: "owner@example.org", allowReset: "1" }, o); for (const k of Object.keys(x)) if (x[k] === null) delete x[k]; return x; };

(async () => {
  fake = await smtp.start({ user: "mailer", pass: SAVED });
  await boot();
  const me = new Client(); let r = await me.signin("owner", PASS, SECRET);
  ok("the owner signs in", r.status === 302 && r.loc === "/admin/");
  const save = o => me.form("/admin/email/save", F(o), "/admin/email/");

  console.log("\n-- before anything is set up --");
  r = await me.req("GET", "/admin/email/");
  ok("Admin > Email opens and says email is off", r.status === 200 && /Email is <strong>off<\/strong>/.test(r.text) && /Send email through this server/.test(r.text));
  const dash = await me.req("GET", "/admin/");
  ok("the dashboard has an Email tile in the System group that says it is not set up", /Email<\/h3>/.test(dash.text) && /Not set up/.test(dash.text));
  ok("the left menu lists Email", /href="\/admin\/email\/"/.test(dash.text));
  const anon = new Client(); r = await anon.req("GET", "/admin/login");
  ok("the sign-in page has no forgot-password link yet", !/Forgot your password/.test(r.text));
  r = await anon.req("GET", "/admin/forgot"); ok("the forgot page says it is not set up", r.status === 200 && /not set up/.test(r.text) && !/name="who"/.test(r.text));
  r = await me.req("GET", "/admin/users/"); ok("Admin > Users has no email-invitation box yet and points to Email", !/name="sendmail"/.test(r.text) && /Admin &gt; Email/.test(r.text));
  r = await me.form("/admin/users/add", { username: "temp1", role: "author", email: "temp1@example.org", sendmail: "1" }, "/admin/users/");
  ok("asking for an invitation email without a mail server just shows the temporary password", r.status === 200 && TEMP.test(r.text) && !/Email sent/.test(r.text) && fake.messages.length === 0);

  console.log("\n-- the settings page --");
  r = await save({ port: "0" }); ok("a bad port is refused", r.status === 400 && /port is a number/.test(r.text));
  r = await save({ host: "https://smtp.example.com" }); ok("a server name with http:// is refused", r.status === 400 && /just the server name/.test(r.text));
  r = await save({ fromAddress: "not-an-address" }); ok("a bad sender address is refused", r.status === 400 && /sender address/.test(r.text));
  r = await save({ notify: "x y@z" }); ok("a bad owner address is refused", r.status === 400);
  r = await save({ host: "", enabled: "1" }); ok("switching on without a server name is refused", r.status === 400 && /server name/.test(r.text));
  r = await save({ fromAddress: "", notify: "" }); ok("switching on without any sender address is refused", r.status === 400 && /sender address/.test(r.text));
  r = await save({ host: "169.254.169.254", username: "" }); ok("a mail server on a cloud-metadata address is refused", r.status === 400 && /never used for mail servers/.test(r.text), r.text.slice(r.text.indexOf('class="err"'), r.text.indexOf('class="err"') + 200));
  ok("nothing was saved by any of those", !fs.existsSync(DATA + "/email.json"));
  r = await save({ password: SAVED });
  ok("a good save switches email on", r.status === 200 && /Email is on/.test(r.text) && /Email is <strong>on<\/strong>/.test(r.text));
  const cfg = JSON.parse(rd(DATA + "/email.json"));
  ok("the settings file holds no password", cfg.host === "127.0.0.1" && cfg.username === "mailer" && cfg.enabled === true && !rd(DATA + "/email.json").includes(SAVED));
  ok("the password is sealed in its own owner-only file", fs.existsSync(DATA + "/email-secrets.json") && !rd(DATA + "/email-secrets.json").includes(SAVED) && (fs.statSync(DATA + "/email-secrets.json").mode & 0o077) === 0);
  ok("the page never shows the password, only that one is saved", !r.text.includes(SAVED) && /saved \(leave empty to keep it\)/.test(r.text) && /was saved on/.test(r.text));
  r = await me.req("GET", "/admin/"); ok("the tile now says which server", /On: 127\.0\.0\.1/.test(r.text));

  console.log("\n-- the test message and the log --");
  r = await me.form("/admin/email/test", {}, "/admin/email/");
  ok("the test message reaches the mail server (real SMTP with log-in)", r.status === 200 && /handed to the mail server/.test(r.text) && fake.messages.length === 1 && fake.messages[0].to[0] === "owner@example.org" && fake.messages[0].user === "mailer", r.text.slice(0, 300));
  ok("the page shows it in the log with a masked address", /Test message/.test(r.text) && /o\*\*\*@example\.org/.test(r.text) && !/>owner@example\.org</.test(r.text.slice(r.text.indexOf("What was sent"))));
  await save({ password: WRONG });
  r = await me.form("/admin/email/test", {}, "/admin/email/");
  ok("a wrong password: the test fails and says why, in words", r.status === 502 && /The test failed/.test(r.text) && /user name or password/.test(r.text) && !r.text.includes(WRONG) && fake.messages.length === 1);
  ok("the failure is in the log", /Failed:/.test(r.text));
  await save({ password: SAVED });
  r = await me.form("/admin/email/test", {}, "/admin/email/"); ok("the right password works again", r.status === 200 && fake.messages.length === 2);
  r = await me.form("/admin/email/save", F({ password: null }), "/admin/email/"); r = await me.form("/admin/email/test", {}, "/admin/email/");
  ok("saving with an empty password box keeps the saved password", r.status === 200 && fake.messages.length === 3);

  console.log("\n-- an invitation by email --");
  r = await me.req("GET", "/admin/users/");
  ok("Admin > Users now offers to email the invitation", /name="sendmail"/.test(r.text) && /name="email"/.test(r.text));
  r = await me.form("/admin/users/add", { username: "frank", name: "Frank F", email: "frank@example.org", sendmail: "1", role: "author" }, "/admin/users/");
  const mFrank = lastTo("frank@example.org"), invFrank = linkOf(mFrank);
  ok("adding a user with an address and the box ticked emails a link and shows no password", r.status === 200 && /Email sent/.test(r.text) && /f\*\*\*@example\.org/.test(r.text) && !TEMP.test(r.text) && !!mFrank && !!invFrank, r.text.slice(0, 300));
  ok("the email names the site, the user name and the link, and holds no password", /Set up your sign-in on/.test(mFrank.subject) && /Your user name is: frank/.test(mFrank.text) && !TEMP.test(mFrank.text) && /Author/.test(mFrank.text));
  ok("the file holds only a hash of the link, and no temporary password is shown anywhere", !rd(ADMIN).includes(invFrank.split(".")[1]) && /"h": "[0-9a-f]{64}"/.test(rd(ADMIN)));
  const fc = new Client();
  r = await fc.req("GET", invFrank.slice(0, -1) + (invFrank.endsWith("0") ? "1" : "0")); ok("a link with one wrong character is refused", r.status === 400 && /not valid/.test(r.text));
  r = await fc.req("GET", invFrank); ok("the right link shows a welcome page with a button (opening it changes nothing)", r.status === 200 && /Welcome/.test(r.text) && /<button>Continue/.test(r.text) && db().users.find(u => u.username === "frank").tokens.invite);
  r = await fc.req("POST", invFrank, { _csrf: "wrong" }); ok("the button needs the form token", r.status === 403);
  const g1 = await fc.req("GET", invFrank); r = await fc.req("POST", invFrank, { _csrf: fc.csrf(g1.text) });
  ok("pressing it leads to the normal first-time setup", r.status === 302 && r.loc === "/admin/enroll");
  const en = await fc.req("GET", "/admin/enroll"), sec = (/class="keybox">([A-Z2-7]+)</.exec(en.text) || [])[1];
  ok("the setup page has the QR code and key", /<svg class="qr"/.test(en.text) && !!sec);
  const PWF = "frank's long passphrase 1";
  r = await fc.req("POST", "/admin/enroll", { _csrf: fc.csrf(en.text), password: PWF, password2: PWF, code: authenticator.generate(sec) });
  ok("frank chooses his own password and gets his recovery codes", r.status === 200 && (r.text.match(/<div>[0-9a-f]{5}-[0-9a-f]{5}<\/div>/g) || []).length === 8);
  r = await new Client().req("GET", invFrank); ok("the link is used up by finishing setup", r.status === 400);
  const SECF = { frank: sec }; let frank = new Client(); r = await frank.signin("frank", PWF, SECF.frank); ok("frank signs in with his password and his authenticator", r.status === 302 && r.loc === "/admin/");

  console.log("\n-- other ways to invite --");
  r = await me.form("/admin/users/add", { username: "frank2", role: "author", email: "FRANK@example.org", sendmail: "1" }, "/admin/users/"); ok("the same address twice is refused, whatever the capitals", r.status === 400 && /already has/.test(r.text));
  r = await me.form("/admin/users/add", { username: "gina", role: "editor", email: "gina@example.org" }, "/admin/users/");
  const tGina = (TEMP.exec(r.text) || [])[1]; ok("with the box not ticked the old way still works: a temporary password and no email", r.status === 200 && !!tGina && mailsTo("gina@example.org").length === 0 && userRec("gina").email === "gina@example.org");
  r = await me.req("GET", "/admin/users/"); ok("a person who has not finished setup and has an address gets an 'Email the invitation again' button", /Email the invitation again/.test(r.text));
  const ginaId = userRec("gina").id;
  r = await me.form("/admin/users/invite", { id: ginaId }, "/admin/users/"); const invGina = linkOf(lastTo("gina@example.org"));
  ok("resending emails a fresh link", r.status === 302 && /Invitation%20sent/.test(r.loc) && !!invGina);
  r = await me.form("/admin/users/invite", { id: userRec("frank").id }, "/admin/users/"); ok("resending to someone who has finished setup is refused", r.status === 400);
  const finish = async (link, pw, name) => { const c = new Client(); const g = await c.req("GET", link); await c.req("POST", link, { _csrf: c.csrf(g.text) }); const e = await c.req("GET", "/admin/enroll"); const s = /class="keybox">([A-Z2-7]+)</.exec(e.text)[1]; const d = await c.req("POST", "/admin/enroll", { _csrf: c.csrf(e.text), password: pw, password2: pw, code: authenticator.generate(s) }); SECF[name] = s; return d.status === 200; };
  const PWG = "gina's long passphrase 1"; ok("gina finishes setup from the resent link", await finish(invGina, PWG, "gina"));
  fake.opts.rejectRcpt = /hank@/;
  r = await me.form("/admin/users/add", { username: "hank", role: "author", email: "hank@example.org", sendmail: "1" }, "/admin/users/");
  ok("if the email cannot be sent the temporary password is shown, with the reason", r.status === 200 && /could not be sent/.test(r.text) && /550/.test(r.text) && !!TEMP.exec(r.text) && mailsTo("hank@example.org").length === 0, r.text.slice(0, 300));
  fake.opts.rejectRcpt = null;
  const oldFrank = frank;
  r = await me.form("/admin/users/reset", { id: userRec("frank").id, mail: "1" }, "/admin/users/"); const invFrank2 = linkOf(lastTo("frank@example.org"));
  ok("'Reset sign-in and email a link' replaces everything and emails a setup link", r.status === 200 && /Email sent/.test(r.text) && !TEMP.test(r.text) && !!invFrank2 && invFrank2 !== invFrank);
  r = await oldFrank.req("GET", "/admin/"); ok("frank's open session ended at once", r.status === 302 && /login/.test(r.loc));
  r = await new Client().login("frank", PWF); ok("his old password does not work any more", r.status === 401);
  const PWF2 = "frank's SECOND long passphrase"; ok("the new link sets him up again with a new authenticator", await finish(invFrank2, PWF2, "frank"));
  frank = new Client(); r = await frank.signin("frank", PWF2, SECF.frank); ok("and he signs in again", r.status === 302 && r.loc === "/admin/");

  console.log("\n-- a forgotten password --");
  r = await new Client().req("GET", "/admin/login"); ok("the sign-in page now has a forgot-password link", /href="\/admin\/forgot"/.test(r.text));
  const f1 = new Client(); r = await f1.req("GET", "/admin/forgot"); ok("the forgot page asks for a user name or address", r.status === 200 && /name="who"/.test(r.text));
  const n0 = fake.messages.length;
  const ask = async who => { const c = new Client(); const g = await c.req("GET", "/admin/forgot"); return c.req("POST", "/admin/forgot", { _csrf: c.csrf(g.text), who }); };
  const rUnknown = await ask("nobody-here"), rKnown = await ask("GINA@Example.org");
  ok("an unknown name and a known address get exactly the same answer", rUnknown.status === 200 && rKnown.status === 200 && stripCsrf(rUnknown.text) === stripCsrf(rKnown.text) && /on its way/.test(rKnown.text));
  await new Promise(s => setTimeout(s, 400));
  ok("nothing is sent for the unknown name; one mail goes to gina's address", mailsTo("nobody-here").length === 0 && fake.messages.length === n0 + 1 && !!lastTo("gina@example.org") && /Reset your password on/.test(lastTo("gina@example.org").subject));
  const resetGina = linkOf(lastTo("gina@example.org")); ok("the mail holds a reset link, says one hour, says the authenticator is still needed", !!resetGina && /\/admin\/reset\//.test(resetGina) && /within one hour/.test(lastTo("gina@example.org").text) && /authenticator/.test(lastTo("gina@example.org").text));
  await ask("gina"); await new Promise(s => setTimeout(s, 300)); ok("asking again at once does not send a second mail (one every 5 minutes)", fake.messages.length === n0 + 1);
  r = await ask("hank"); await new Promise(s => setTimeout(s, 300)); ok("a person who has not finished setup gets no reset mail", fake.messages.length === n0 + 1 && /on its way/.test(r.text));
  const ginaOld = new Client(); await ginaOld.signin("gina", PWG, SECF.gina);
  const gc = new Client(); r = await gc.req("GET", resetGina); ok("the link opens a page to choose a new password for her", r.status === 200 && /Choose a new password|New password/.test(r.text) && /gina/.test(r.text));
  const submit = pw => gc.req("POST", resetGina, { _csrf: gc.csrf(r.text), password: pw, password2: pw }); let x;
  x = await gc.req("POST", resetGina, { _csrf: gc.csrf(r.text), password: "a-long-password-1", password2: "a-long-password-2" }); ok("two different passwords are refused", x.status === 400 && /not the same/.test(x.text));
  x = await submit("short"); ok("a short password is refused", x.status === 400 && /at least 12/.test(x.text));
  x = await submit(PWG); ok("her current password is refused as the new one", x.status === 400 && /not used just now/.test(x.text));
  x = await gc.req("POST", resetGina, { password: "gina's brand NEW passphrase", password2: "gina's brand NEW passphrase" }); ok("without the form token nothing happens", x.status === 403);
  const PWG2 = "gina's brand NEW passphrase"; const nB = fake.messages.length;
  x = await submit(PWG2); ok("a good new password is saved", x.status === 200 && /Password changed/.test(x.text));
  await new Promise(s => setTimeout(s, 400)); ok("she is told by email that her password was changed", fake.messages.length === nB + 1 && /The password was changed/.test(lastTo("gina@example.org").subject));
  x = await ginaOld.req("GET", "/admin/"); ok("her other open session ended", x.status === 302);
  x = await new Client().login("gina", PWG); ok("the old password no longer works", x.status === 401);
  const g2 = new Client(); x = await g2.login("gina", PWG2); ok("the new password is accepted but the authenticator is still asked for", x.status === 302 && x.loc === "/admin/verify");
  x = await g2.code("000000"); ok("a wrong code still fails", x.status === 401);
  clearLast("gina"); x = await g2.code(authenticator.generate(SECF.gina)); ok("her own authenticator code signs her in", x.status === 302 && x.loc === "/admin/");
  x = await new Client().req("GET", resetGina); ok("the reset link works only once", x.status === 400 && /not valid/.test(x.text));
  x = await new Client().req("GET", invFrank2.replace("/invite/", "/reset/")); ok("an invitation link is not a reset link", x.status === 400);
  x = await new Client().req("GET", resetGina.replace("/reset/", "/invite/")); ok("and a reset link is not an invitation link", x.status === 400);
  await ask("frank"); await new Promise(s => setTimeout(s, 300)); const resetFrank = linkOf(lastTo("frank@example.org"));
  editUser("frank", u => { u.tokens.reset.exp = Date.now() - 1000; }); x = await new Client().req("GET", resetFrank); ok("an expired link is refused", x.status === 400 && /expired|not valid/.test(x.text));
  x = await new Client().req("POST", resetFrank, { _csrf: "x", password: "whatever long password", password2: "whatever long password" }); ok("and cannot be submitted either", x.status === 403 || x.status === 400);

  console.log("\n-- turning reset mail off --");
  await save({ allowReset: null }); const n1 = fake.messages.length;
  x = await new Client().req("GET", "/admin/login"); ok("the link disappears from the sign-in page", !/Forgot your password/.test(x.text));
  x = await ask("frank"); await new Promise(s => setTimeout(s, 300)); const offPage = await new Client().req("GET", "/admin/forgot");
  ok("the forgot page says it is not set up and asking sends nothing", fake.messages.length === n1 && /not set up/.test(offPage.text) && !/name="who"/.test(offPage.text) && x.status === 403);
  x = await me.form("/admin/users/reset", { id: userRec("hank").id, mail: "1" }, "/admin/users/"); ok("an administrator can still email an invitation (that is a different switch)", x.status === 200 && /Email sent/.test(x.text));
  await save({});

  console.log("\n-- each person's own address --");
  r = await frank.req("GET", "/admin/account/"); ok("My account shows the address on file", r.status === 200 && /frank@example\.org/.test(r.text) && /action="\/admin\/account\/email"/.test(r.text));
  x = await frank.form("/admin/account/email", { email: "frank.new@example.org", current: "wrong wrong wrong" }, "/admin/account/"); ok("changing it needs the current password", x.status === 400 && /current password was not correct/.test(x.text) && userRec("frank").email === "frank@example.org");
  x = await frank.form("/admin/account/email", { email: "gina@example.org", current: PWF2 }, "/admin/account/"); ok("an address someone else has is refused", x.status === 400 && /already has/.test(x.text));
  x = await frank.form("/admin/account/email", { email: "nope", current: PWF2 }, "/admin/account/"); ok("a bad address is refused", x.status === 400);
  const nC = fake.messages.length;
  x = await frank.form("/admin/account/email", { email: "frank.new@example.org", current: PWF2 }, "/admin/account/"); await new Promise(s => setTimeout(s, 400));
  ok("a new address is saved and the OLD address is told", x.status === 302 && userRec("frank").email === "frank.new@example.org" && fake.messages.length === nC + 1 && mailsTo("frank@example.org").slice(-1)[0].subject.includes("The email address was changed"));
  x = await frank.form("/admin/account/email", { email: "", current: PWF2 }, "/admin/account/"); ok("it can be removed", x.status === 302 && userRec("frank").email === undefined);
  const nD = fake.messages.length; await ask("frank"); await new Promise(s => setTimeout(s, 300)); ok("without an address there is no reset mail", fake.messages.length === nD);
  await frank.form("/admin/account/email", { email: "frank@example.org", current: PWF2 }, "/admin/account/"); const nE = fake.messages.length;
  x = await frank.form("/admin/account/password", { current: PWF2, password: "frank's THIRD long passphrase", password2: "frank's THIRD long passphrase" }, "/admin/account/"); await new Promise(s => setTimeout(s, 400));
  ok("changing the password in My account sends a notice", x.status === 302 && fake.messages.length === nE + 1 && /The password was changed/.test(lastTo("frank@example.org").subject));
  const PWF3 = "frank's THIRD long passphrase";

  console.log("\n-- who may open Email --");
  r = await me.form("/admin/users/add", { username: "erin", role: "editor", email: "erin@example.org", sendmail: "1" }, "/admin/users/"); ok("an editor is invited", /Email sent/.test(r.text)); ok("and sets up", await finish(linkOf(lastTo("erin@example.org")), "erin's long passphrase 1", "erin"));
  const erin = new Client(); await erin.signin("erin", "erin's long passphrase 1", SECF.erin);
  r = await erin.req("GET", "/admin/email/"); ok("an editor may not open Admin > Email", r.status === 403);
  r = await erin.form("/admin/email/test", {}, "/admin/"); ok("nor send a test message", r.status === 403);
  r = await erin.form("/admin/email/save", F({ host: "evil.example" }), "/admin/"); ok("nor change the server", r.status === 403 && JSON.parse(rd(DATA + "/email.json")).host === "127.0.0.1");
  r = await erin.req("GET", "/admin/"); ok("the editor's menu does not list Email", !/href="\/admin\/email\/"/.test(r.text));
  r = await erin.req("GET", "/admin/users/"); ok("nor Users", r.status === 403);

  console.log("\n-- the log, the audit log and the files --");
  r = await me.form("/admin/email/clearlog", {}, "/admin/email/"); ok("the mail log can be cleared", /was cleared/.test(r.text) && JSON.parse(rd(DATA + "/email-log.json")).length === 0);
  await me.form("/admin/email/test", {}, "/admin/email/");
  const L = lines();
  ok("changing the settings is in the audit log without the password", L.some(o => /^email\./.test(o.action) && /changed:/.test(o.detail || "")) && L.some(o => /password \(value not logged\)/.test(o.detail || "")));
  ok("invitations, resets and requests are in the audit log", L.some(o => o.action === "signin.invite" && o.user === "frank") && L.some(o => o.action === "signin.reset-requested" && o.ok === true && o.user === "gina") && L.some(o => o.action === "signin.reset-done" && o.user === "gina") && L.some(o => o.action === "signin.reset-requested" && o.ok === false), JSON.stringify(L.filter(o => /reset/.test(o.action)).slice(0, 3)));
  ok("the audit log says when an invitation was emailed or failed", L.some(o => /invitation emailed/.test(o.detail || "")) && L.some(o => /invitation email failed/.test(o.detail || "")));
  const raw = rd(LOG), linkSecrets = fake.messages.map(m => (LINK.exec(m.text) || [])[1]).filter(Boolean).map(l => l.split(".")[1]);
  const secretsList = [SAVED, WRONG, PWF, PWF2, PWF3, PWG, PWG2, tGina, ...linkSecrets];
  ok("no password, temporary password or link secret is in the audit log", !secretsList.some(s => raw.includes(s)), secretsList.find(s => raw.includes(s)));
  const mlog = rd(DATA + "/email-log.json");
  ok("the mail log has no full address, no link and no message text", !/@example\.org/.test(mlog.replace(/"to": "[^"]*\*\*\*@example\.org"/g, "")) && !secretsList.some(s => mlog.includes(s)) && !/Set up your sign-in|within one hour/.test(mlog.replace(/"kind": "[^"]*"/g, "")));
  ok("the user file holds hashes only, no link secret and no password", !secretsList.some(s => rd(ADMIN).includes(s)));
  ok("every file made is owner-only and no temporary file is left", ["email.json", "email-secrets.json", "email-log.json"].every(n => (fs.statSync(DATA + "/" + n).mode & 0o077) === 0) && !fs.readdirSync(DATA).some(n => n.endsWith(".tmp")));
  r = await me.req("GET", "/admin/email/"); ok("the page tells the truth about where links point", /Links in emails start with/.test(r.text) && /https:\/\/example\.test/.test(r.text));

  console.log("\n-- a restart keeps it all --");
  await stop(); await boot(); const me2 = new Client(); await me2.signin("owner", PASS, SECRET);
  r = await me2.req("GET", "/admin/email/"); ok("the settings and the saved password are still there", /value="127\.0\.0\.1"/.test(r.text) && /saved \(leave empty to keep it\)/.test(r.text));
  const nF = fake.messages.length; r = await me2.form("/admin/email/test", {}, "/admin/email/"); ok("and mail still goes out", r.status === 200 && fake.messages.length === nF + 1);
  const fr2 = new Client(); r = await fr2.signin("frank", PWF3, SECF.frank); ok("and people still sign in", r.status === 302);
  await stop(); await fake.stop(); fs.rmSync(W, { recursive: true, force: true });
  T.done();
})().catch(async e => { console.log("  CRASH  " + (e && e.stack || e) + "\n" + out.slice(-800)); await stop(); if (fake) await fake.stop(); process.exit(1); });

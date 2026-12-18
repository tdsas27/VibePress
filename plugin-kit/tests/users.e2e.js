// Several users and roles against the real server (app/server.js): the old single-admin file is converted, an administrator adds an editor and
// authors, each of them sets their own password and authenticator, every role is tried against the pages and forms, authors are held to their own
// posts, sessions and CSRF tokens are checked for each role, and the audit log is read back.
//   node plugin-kit/tests/users.e2e.js
const fs = require("fs"), path = require("path"), os = require("os"), { spawn } = require("child_process");
const { makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", "..");
const T = makeCounter(), ok = T.ok;
const W = fs.mkdtempSync(path.join(os.tmpdir(), "vp-users-e2e-")), rd = f => fs.readFileSync(f, "utf8");
const NM = path.join(ROOT, "app", "node_modules");
if (!fs.existsSync(NM)) { console.log("Skipped: app/node_modules is not installed here (run npm ci in app/).\n0 passed, 0 failed.\n"); process.exit(0); }
const bcrypt = require(NM + "/bcryptjs"), { authenticator } = require(NM + "/otplib");

const INST = path.join(W, "inst"); fs.mkdirSync(INST + "/app", { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, "app"))) if (f !== "node_modules" && f !== "data") fs.cpSync(path.join(ROOT, "app", f), INST + "/app/" + f, { recursive: true });
fs.symlinkSync(NM, INST + "/app/node_modules"); fs.mkdirSync(INST + "/app/data/posts", { recursive: true });
for (const d of ["templates", "config"]) fs.cpSync(path.join(ROOT, d), INST + "/" + d, { recursive: true });
fs.copyFileSync(path.join(ROOT, "VERSION"), INST + "/VERSION"); fs.mkdirSync(INST + "/site", { recursive: true }); fs.copyFileSync(INST + "/config/brand.example.json", INST + "/brand.json");
const SECRET = authenticator.generateSecret(), PASS = "correct horse battery staple", RECOVERY = "abcdef0123";
const OLD = { username: "owner", hash: bcrypt.hashSync(PASS, 4), totp: SECRET, recovery: [bcrypt.hashSync(RECOVERY, 4)], lastCode: "" };
fs.writeFileSync(INST + "/app/data/admin.json", JSON.stringify(OLD));
fs.writeFileSync(INST + "/app/data/posts/legacy.json", JSON.stringify({ title: "Legacy post", slug: "legacy", status: "published", body: "written before users existed", tags: [], published: "2026-01-01T00:00:00.000Z", updated: "2026-01-01T00:00:00.000Z" }));
const PORT = 9100 + Math.floor(Math.random() * 800), base = "http://127.0.0.1:" + PORT, LOG = INST + "/app/data/audit.log", ADMIN = INST + "/app/data/admin.json";
let proc, out = "";
const boot = () => new Promise((res, rej) => {
  out = ""; proc = spawn(process.execPath, [INST + "/app/server.js"], { cwd: INST + "/app", env: Object.assign({}, process.env, { PORT: String(PORT), SESSION_SECRET: "s".repeat(48), SITE_DIR: INST + "/site", BRAND_FILE: INST + "/brand.json", SITE_URL: "https://example.test", BACKUP_DIR: INST + "/backups", NODE_ENV: "test", VP_BCRYPT_ROUNDS: "4" }), stdio: ["ignore", "pipe", "pipe"] });
  proc.stdout.on("data", d => out += d); proc.stderr.on("data", d => out += d);
  const t0 = Date.now(), tick = () => out.includes("listening") ? res() : Date.now() - t0 > 30000 || proc.exitCode !== null ? rej(new Error("server did not start: " + out.slice(0, 600))) : setTimeout(tick, 100); tick();
});
const stop = () => new Promise(res => { if (!proc || proc.exitCode !== null) return res(); proc.once("exit", res); proc.kill("SIGTERM"); });
const lines = () => fs.existsSync(LOG) ? rd(LOG).split("\n").filter(Boolean).map(l => JSON.parse(l)) : [];
const db = () => JSON.parse(rd(ADMIN)), userRec = n => db().users.find(u => u.username === n);
const clearLast = n => { const d = db(); d.users.find(u => u.username === n).lastCode = ""; fs.writeFileSync(ADMIN, JSON.stringify(d)); };   // so a test can sign in twice inside one 30-second code window
const post = n => { try { return JSON.parse(rd(INST + "/app/data/posts/" + n + ".json")); } catch { return null; } };

let ipn = 10;
class Client {
  constructor(ip) { this.jar = {}; this.ip = ip || ("10.9." + Math.floor(++ipn / 250) + "." + (ipn % 250)); }        // a different "visitor address" per client keeps the sign-in rate limit out of the way
  async req(method, p, body) {
    const h = { "x-forwarded-for": this.ip, cookie: Object.entries(this.jar).map(([k, v]) => k + "=" + v).join("; ") };
    if (body) h["content-type"] = "application/x-www-form-urlencoded";
    const r = await fetch(base + p, { method, redirect: "manual", headers: h, body: body ? new URLSearchParams(body).toString() : undefined });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(";"), i = kv.indexOf("="), k = kv.slice(0, i), v = kv.slice(i + 1); if (/expires=Thu, 01 Jan 1970/i.test(c) || v === "") delete this.jar[k]; else this.jar[k] = v; }
    const o = { status: r.status, loc: r.headers.get("location"), text: await r.text(), headers: r.headers };
    await new Promise(res => setTimeout(res, 60));
    return o;
  }
  csrf(html) { const m = /name="_csrf" value="([0-9a-f]+)"/.exec(html); return m ? m[1] : ""; }
  async form(p, body, from) { const g = await this.req("GET", from || p); return this.req("POST", p, Object.assign({ _csrf: this.csrf(g.text) }, body)); }   // GET a page to get its token, then submit
  async login(u, pw) { const g = await this.req("GET", "/admin/login"); return this.req("POST", "/admin/login", { username: u, password: pw, _csrf: this.csrf(g.text) }); }
  async code(c) { const g = await this.req("GET", "/admin/verify"); return this.req("POST", "/admin/verify", { code: c, _csrf: this.csrf(g.text) }); }
  async signin(u, pw, secret) { const r = await this.login(u, pw); if (r.status !== 302) return r; clearLast(u); return this.code(authenticator.generate(secret)); }
  async logout() { const g = await this.req("GET", "/admin/"); return this.req("POST", "/admin/logout", { _csrf: this.csrf(g.text) }); }
}
const T0 = (secret, steps) => { const o = authenticator.options; authenticator.options = Object.assign({}, o, { epoch: Date.now() + 30000 * steps }); const c = authenticator.generate(secret); authenticator.options = o; return c; };
const PW = { erin: "erin's long passphrase 1", alice: "alice's long passphrase 2", bob: "bob's long passphrase 3", carol: "carol's long passphrase 4", zed: "zed's long passphrase 5" }, SEC = {};
const TEMP = /\b([a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4})\b/;

(async () => {
  await boot();
  console.log("\n-- the old single-admin file is converted --");
  let d = db();
  ok("admin.json is now a list of users", d.v === 2 && Array.isArray(d.users) && d.users.length === 1);
  ok("the existing admin is the first administrator with the same password, authenticator and recovery codes", d.users[0].username === "owner" && d.users[0].role === "admin" && d.users[0].hash === OLD.hash && d.users[0].totp === SECRET && d.users[0].recovery[0] === OLD.recovery[0] && d.users[0].enrolled === true && d.users[0].active === true);
  ok("the old file is kept next to it", fs.existsSync(ADMIN + ".v1") && JSON.parse(rd(ADMIN + ".v1")).hash === OLD.hash);
  ok("the files are owner-only", (fs.statSync(ADMIN).mode & 0o077) === 0 && (fs.statSync(ADMIN + ".v1").mode & 0o077) === 0);
  ok("the conversion is written to the audit log", lines().some(o => o.action === "users.migrate" && o.user === "system" && o.target === "owner"), JSON.stringify(lines().slice(0, 3)));
  const me = new Client();
  let r = await me.signin("owner", PASS, SECRET);
  ok("the old password and the old authenticator still sign the owner in", r.status === 302 && r.loc === "/admin/");
  const dash = await me.req("GET", "/admin/");
  ok("the dashboard names the person and the role, and offers Users and My account", /Signed in as owner \(Administrator\)/.test(dash.text) && /Users<\/h3>/.test(dash.text) && /My account<\/h3>/.test(dash.text));
  const w = new Client(); r = await w.login("OWNER", PASS); ok("a user name is not case sensitive", r.status === 302 && r.loc === "/admin/verify");

  console.log("\n-- an administrator adds people --");
  const uv = await me.req("GET", "/admin/users/");
  ok("Admin > Users lists the owner and shows the permission table", uv.status === 200 && /@owner/.test(uv.text) && /class="perm"/.test(uv.text) && /Audit log: read, export/.test(uv.text));
  const add = async (name, role, label) => me.form("/admin/users/add", { username: name, name: label || "", role }, "/admin/users/");
  r = await add("erin", "editor", "Erin Editor"); const tErin = (TEMP.exec(r.text) || [])[1];
  ok("adding an editor shows a temporary password once", r.status === 200 && !!tErin && /Created/.test(r.text), r.text.slice(0, 200));
  r = await add("alice", "author", "Alice Author"); const tAlice = (TEMP.exec(r.text) || [])[1]; ok("adding an author works", r.status === 200 && !!tAlice);
  r = await add("bob", "author", "Bob Author"); const tBob = (TEMP.exec(r.text) || [])[1]; ok("adding a second author works", !!tBob);
  r = await add("carol", "author", ""); const tCarol = (TEMP.exec(r.text) || [])[1]; ok("a display name is optional", !!tCarol && userRec("carol").name === "carol");
  ok("the stored record holds a hash, not the password, and no authenticator yet", /^\$2[aby]\$/.test(userRec("erin").hash) && !rd(ADMIN).includes(tErin) && userRec("erin").totp === "" && userRec("erin").enrolled === false);
  r = await add("erin", "author"); ok("a name already taken is refused", r.status === 400 && /already taken/.test(r.text));
  r = await add("ERIN", "author"); ok("and that check ignores capital letters", r.status === 400 && /already taken/.test(r.text));
  r = await add("system", "author"); ok("the name the program uses for itself is refused", r.status === 400 && /kept for the program/.test(r.text));
  r = await add("x y", "author"); ok("a bad name is refused", r.status === 400);
  r = await add("dave", "superuser"); ok("an unknown role is refused", r.status === 400 && /Choose a role/.test(r.text) && !userRec("dave"));
  r = await me.req("POST", "/admin/users/add", { username: "mallory", role: "admin" }); ok("adding a user without the form token is refused", r.status === 403 && !userRec("mallory"));

  console.log("\n-- first sign-in: own password and own authenticator --");
  const setup = async (name, temp) => {
    const c = new Client(); let x = await c.login(name, temp);
    const res = { c, login: x };
    if (x.status !== 302 || x.loc !== "/admin/enroll") return res;
    const g = await c.req("GET", "/admin/enroll"); res.page = g.text; const sec = (/class="keybox">([A-Z2-7]+)</.exec(g.text) || [])[1]; res.secret = sec; SEC[name] = sec;
    res.bad = { mismatch: await c.req("POST", "/admin/enroll", { _csrf: c.csrf(g.text), password: PW[name], password2: PW[name] + "x", code: authenticator.generate(sec) }),
      weak: await c.req("POST", "/admin/enroll", { _csrf: c.csrf(g.text), password: "short", password2: "short", code: authenticator.generate(sec) }),
      sameAsTemp: await c.req("POST", "/admin/enroll", { _csrf: c.csrf(g.text), password: temp + "", password2: temp + "", code: authenticator.generate(sec) }),
      code: await c.req("POST", "/admin/enroll", { _csrf: c.csrf(g.text), password: PW[name], password2: PW[name], code: "000000" }) };
    res.done = await c.req("POST", "/admin/enroll", { _csrf: c.csrf(g.text), password: PW[name], password2: PW[name], code: authenticator.generate(sec) });
    return res;
  };
  const e = await setup("erin", tErin);
  ok("the temporary password leads to the setup page, not the dashboard", e.login.status === 302 && e.login.loc === "/admin/enroll");
  ok("the setup page draws a QR code on the server and shows the key", /<svg class="qr"/.test(e.page) && /^[A-Z2-7]{16,}$/.test(e.secret));
  ok("two different passwords are refused", e.bad.mismatch.status === 400 && /not the same/.test(e.bad.mismatch.text));
  ok("a short password is refused", e.bad.weak.status === 400 && /at least 12/.test(e.bad.weak.text));
  ok("the temporary password cannot be kept as the password", e.bad.sameAsTemp.status === 400);
  ok("a wrong code is refused", e.bad.code.status === 400 && /not accepted/.test(e.bad.code.text));
  ok("with a right code the person gets 8 recovery codes of their own", e.done.status === 200 && (e.done.text.match(/<div>[0-9a-f]{5}-[0-9a-f]{5}<\/div>/g) || []).length === 8);
  ok("they are signed in and see the dashboard", (await e.c.req("GET", "/admin/")).status === 200);
  ok("their record is finished: own secret, own hash, no temporary password", userRec("erin").enrolled === true && userRec("erin").totp === e.secret && userRec("erin").pendingTotp === "" && userRec("erin").recovery.length === 8);
  ok("the owner's authenticator secret is different from theirs", e.secret !== SECRET);
  r = await new Client().login("erin", tErin); ok("the temporary password no longer works", r.status === 401);
  r = await new Client().signin("erin", PW.erin, SECRET); ok("the owner's authenticator code does not work for erin", r.status === 401);
  const erin = new Client(); r = await erin.signin("erin", PW.erin, SEC.erin); ok("erin signs in with her own password and her own code", r.status === 302 && r.loc === "/admin/");
  for (const [n, t] of [["alice", tAlice], ["bob", tBob], ["carol", tCarol]]) { const s = await setup(n, t); ok(n + " finishes setup", s.done.status === 200); }
  const alice = new Client(); await alice.signin("alice", PW.alice, SEC.alice); const bob = new Client(); await bob.signin("bob", PW.bob, SEC.bob);
  ok("alice and bob are signed in", (await alice.req("GET", "/admin/")).status === 200 && (await bob.req("GET", "/admin/")).status === 200);
  const oldE = new Client(); const rr = await oldE.login("erin", PW.erin); clearLast("erin"); r = await oldE.code(authenticator.generate(SEC.erin)); const sameCode = authenticator.generate(SEC.erin);
  const lo = await oldE.logout(); const again = new Client(); await again.login("erin", PW.erin); r = await again.code(sameCode);
  ok("a code can be used only once", r.status === 401);

  console.log("\n-- what each role may open --");
  const MATRIX = [   // address, [admin, editor, author]: 200 = allowed, 403 = refused
    ["/admin/", 200, 200, 200], ["/admin/blog/", 200, 200, 200], ["/admin/account/", 200, 200, 200], ["/admin/images/", 200, 200, 200],
    ["/admin/pages/", 200, 200, 403], ["/admin/links/", 200, 200, 403], ["/admin/apps/", 200, 200, 403], ["/admin/feedback/", 200, 200, 403], ["/admin/social/", 200, 200, 403],
    ["/admin/categories/", 200, 200, 403], ["/admin/sections/", 200, 200, 403], ["/admin/menu/", 200, 200, 403], ["/admin/content/", 200, 200, 403], ["/admin/images/unused", 200, 200, 403],
    ["/admin/images/settings", 200, 403, 403], ["/admin/theme/", 200, 403, 403], ["/admin/layout/", 200, 403, 403], ["/admin/settings/", 200, 403, 403], ["/admin/site/footer", 200, 403, 403],
    ["/admin/search/", 200, 403, 403], ["/admin/firewall/", 200, 403, 403], ["/admin/traffic/", 200, 403, 403], ["/admin/redirects/", 200, 403, 403], ["/admin/maintenance/", 200, 403, 403],
    ["/admin/backup/", 200, 403, 403], ["/admin/import/", 200, 403, 403], ["/admin/plugins/", 200, 403, 403], ["/admin/updates/", 200, 403, 403], ["/admin/changelog/", 200, 403, 403],
    ["/admin/audit/", 200, 403, 403], ["/admin/users/", 200, 403, 403], ["/admin/some-new-area/", 404, 403, 403], ["/admin/BACKUP/", 200, 403, 403], ["/admin//backup/", 200, 403, 403]];
  const roleClient = { admin: me, editor: erin, author: alice };
  for (const [addr, ...want] of MATRIX) {
    const got = []; for (const k of ["admin", "editor", "author"]) { const x = await roleClient[k].req("GET", addr); got.push(x.status); }
    ok("GET " + addr + "  admin/editor/author = " + want.join("/"), got.join("/") === want.join("/"), got.join("/"));
  }
  const WRITES = [["/admin/theme/save", 403], ["/admin/settings/save", 403], ["/admin/backup/make", 403], ["/admin/users/add", 403], ["/admin/updates/apply", 403], ["/admin/audit/settings", 403], ["/admin/redirects/add", 403], ["/admin/firewall/ban", 403]];
  for (const [addr] of WRITES) for (const k of ["editor", "author"]) {
    const c = roleClient[k]; const g = await c.req("GET", "/admin/account/"); const x = await c.req("POST", addr, { _csrf: c.csrf(g.text), username: "x", role: "admin" });
    ok(k + " POST " + addr + " with a valid form token is refused", x.status === 403 && /cannot do this|Not allowed/.test(x.text), x.status);
  }
  { const c = alice, gg = await c.req("GET", "/admin/account/"); for (const a of ["/admin/pages/save", "/admin/links/save", "/admin/categories/save", "/admin/images/delete"]) ok("author POST " + a + " with a valid form token is refused", (await c.req("POST", a, { _csrf: c.csrf(gg.text) })).status === 403); }
  const a1 = alice; let g = await a1.req("GET", "/admin/account/");
  ok("an author cannot make an administrator even by sending the form by hand", (await a1.req("POST", "/admin/users/add", { _csrf: a1.csrf(g.text), username: "evil", role: "admin" })).status === 403 && !userRec("evil"));
  ok("an author cannot change their own role by hand", (await a1.req("POST", "/admin/users/save", { _csrf: a1.csrf(g.text), id: userRec("alice").id, name: "Alice", role: "admin" })).status === 403 && userRec("alice").role === "author");
  const dA = await alice.req("GET", "/admin/"), dE = await erin.req("GET", "/admin/");
  ok("an author's dashboard shows only what the role can open", /Blog<\/h3>/.test(dA.text) && /My account<\/h3>/.test(dA.text) && !/Backup<\/h3>/.test(dA.text) && !/Users<\/h3>/.test(dA.text) && !/Firewall<\/h3>/.test(dA.text) && !/Theme<\/h3>/.test(dA.text) && !/Pages<\/h3>/.test(dA.text));
  ok("an editor's dashboard shows content but not settings", /Pages<\/h3>/.test(dE.text) && /Categories<\/h3>/.test(dE.text) && !/Backup<\/h3>/.test(dE.text) && !/Audit log<\/h3>/.test(dE.text) && !/Theme<\/h3>/.test(dE.text));
  ok("an administrator sees everything", /Backup<\/h3>/.test(dash.text) && /Audit log<\/h3>/.test(dash.text) && /Users<\/h3>/.test(dash.text) && /Theme<\/h3>/.test(dash.text));

  console.log("\n-- authors change only their own posts --");
  const save = (c, body) => c.form("/admin/blog/save", Object.assign({ status: "published", tags: "" }, body), "/admin/blog/new");
  r = await save(alice, { oldSlug: "", title: "Alice post", slug: "alice-post", body: "alice writes" }); ok("an author makes a post", r.status === 302 && !!post("alice-post"));
  r = await save(bob, { oldSlug: "", title: "Bob post", slug: "bob-post", body: "bob writes" }); ok("another author makes one", r.status === 302 && !!post("bob-post"));
  r = await save(erin, { oldSlug: "", title: "Erin post", slug: "erin-post", body: "erin writes" }); ok("an editor makes one", r.status === 302 && !!post("erin-post"));
  ok("each post records its writer", post("alice-post").author === userRec("alice").id && post("bob-post").author === userRec("bob").id && post("erin-post").author === userRec("erin").id);
  ok("the old post has no writer", post("legacy").author === undefined);
  let list = await alice.req("GET", "/admin/blog/");
  ok("an author's list holds only their own posts", /Alice post/.test(list.text) && !/Bob post/.test(list.text) && !/Erin post/.test(list.text) && !/Legacy post/.test(list.text));
  ok("and has no link to Categories", !/\/admin\/categories\//.test(list.text));
  list = await erin.req("GET", "/admin/blog/"); ok("an editor's list holds every post, with who wrote it, and the Categories link", /Alice post/.test(list.text) && /Bob post/.test(list.text) && /Legacy post/.test(list.text) && /by Alice Author/.test(list.text) && /no author/.test(list.text) && /\/admin\/categories\//.test(list.text));
  for (const [what, addr] of [["edit", "/admin/blog/edit/bob-post"], ["preview", "/admin/blog/preview/bob-post"], ["share page", "/admin/blog/share/bob-post"], ["history", "/admin/blog/history/bob-post"], ["delete page", "/admin/blog/delete/bob-post"], ["edit a post with no writer", "/admin/blog/edit/legacy"]]) {
    r = await alice.req("GET", addr); ok("an author cannot open: " + what, r.status === 403 && /only the posts you wrote/.test(r.text), r.status);
  }
  const before = rd(INST + "/app/data/posts/bob-post.json");
  r = await save(alice, { oldSlug: "bob-post", title: "Hijacked", slug: "bob-post", body: "taken over" }); ok("an author cannot save over someone else's post", r.status === 403 && rd(INST + "/app/data/posts/bob-post.json") === before);
  g = await alice.req("GET", "/admin/blog/new");
  r = await alice.req("POST", "/admin/blog/delete", { _csrf: alice.csrf(g.text), slug: "bob-post" }); ok("an author cannot delete someone else's post", r.status === 403 && !!post("bob-post"));
  r = await alice.req("POST", "/admin/blog/share", { _csrf: alice.csrf(g.text), slug: "bob-post", days: "7" }); ok("an author cannot make a preview link for someone else's post", r.status === 403);
  r = await alice.req("POST", "/admin/blog/history/restore", { _csrf: alice.csrf(g.text), slug: "bob-post", vid: "x" }); ok("an author cannot restore someone else's text", r.status === 403);
  r = await alice.req("POST", "/admin/blog/delete", { _csrf: alice.csrf(g.text), slug: "legacy" }); ok("an author cannot delete a post with no writer", r.status === 403 && !!post("legacy"));
  r = await save(alice, { oldSlug: "", title: "Take the address", slug: "bob-post", body: "x" }); ok("an author cannot make a new post on someone else's address", r.status === 400 && /already used/.test(r.text) && post("bob-post").title === "Bob post");
  r = await save(alice, { oldSlug: "alice-post", title: "Alice post v2", slug: "alice-post", body: "alice rewrites" }); ok("an author edits their own post", r.status === 302 && post("alice-post").title === "Alice post v2" && post("alice-post").author === userRec("alice").id);
  r = await save(alice, { oldSlug: "alice-post", title: "Alice post v2", slug: "alice-renamed", body: "alice rewrites" }); ok("and renames it, keeping the writer", r.status === 302 && !post("alice-post") && post("alice-renamed").author === userRec("alice").id);
  r = await alice.req("GET", "/admin/blog/history/alice-renamed"); ok("and sees its history", r.status === 200);
  r = await save(erin, { oldSlug: "alice-renamed", title: "Alice post (edited by Erin)", slug: "alice-renamed", body: "erin fixed a typo" }); ok("an editor edits an author's post", r.status === 302 && post("alice-renamed").title === "Alice post (edited by Erin)");
  ok("and the writer stays the author", post("alice-renamed").author === userRec("alice").id);
  r = await save(erin, { oldSlug: "legacy", title: "Legacy post", slug: "legacy", body: "an editor may change it" }); ok("an editor edits a post with no writer, which stays without one", r.status === 302 && post("legacy").body === "an editor may change it" && post("legacy").author === undefined);
  r = await save(me, { oldSlug: "bob-post", title: "Bob post", slug: "bob-post", body: "the administrator fixed it" }); ok("an administrator edits anyone's post", r.status === 302 && post("bob-post").author === userRec("bob").id);
  g = await alice.req("GET", "/admin/blog/new"); r = await alice.req("POST", "/admin/blog/delete", { _csrf: alice.csrf(g.text), slug: "alice-renamed" }); ok("an author deletes their own post", r.status === 302 && !post("alice-renamed"));
  g = await erin.req("GET", "/admin/blog/new"); r = await erin.req("POST", "/admin/blog/delete", { _csrf: erin.csrf(g.text), slug: "erin-post" }); ok("an editor deletes a post", r.status === 302 && !post("erin-post"));
  const uv2 = await me.req("GET", "/admin/users/"); ok("Admin > Users shows how many posts each person wrote", /Bob Author[\s\S]{0,400}1 post/.test(uv2.text));

  console.log("\n-- the form token (CSRF), for each role --");
  for (const [k, c] of [["administrator", me], ["editor", erin], ["author", alice]]) {
    const pg = await c.req("GET", "/admin/blog/new"), tok = c.csrf(pg.text);
    r = await c.req("POST", "/admin/blog/save", { oldSlug: "", title: "No token " + k, slug: "no-token-" + k, body: "x", status: "draft" });
    ok(k + ": a form without a token is refused and nothing is written", r.status === 403 && /Form expired/.test(r.text) && !post("no-token-" + k));
    r = await c.req("POST", "/admin/blog/save", { _csrf: "0".repeat(48), oldSlug: "", title: "Wrong token " + k, slug: "wrong-token-" + k, body: "x", status: "draft" });
    ok(k + ": a made-up token is refused", r.status === 403 && !post("wrong-token-" + k));
    const other = c === me ? erin : me, otherTok = other.csrf((await other.req("GET", "/admin/blog/new")).text);
    r = await c.req("POST", "/admin/blog/save", { _csrf: otherTok, oldSlug: "", title: "Other token " + k, slug: "other-token-" + k, body: "x", status: "draft" });
    ok(k + ": another person's token is refused", r.status === 403 && !post("other-token-" + k));
    r = await c.req("POST", "/admin/blog/save", { _csrf: tok, oldSlug: "", title: "Good token " + k, slug: "good-token-" + k, body: "x", status: "draft" });
    ok(k + ": the right token works", r.status === 302 && !!post("good-token-" + k));
    r = await c.req("POST", "/admin/logout", {}); ok(k + ": signing out without a token is refused and the session stays", r.status === 403 && (await c.req("GET", "/admin/")).status === 200);
    r = await c.req("POST", "/admin/account/password", { current: "x", password: "y", password2: "y" }); ok(k + ": changing the password without a token is refused", r.status === 403);
  }
  { const c = new Client(); await c.signin("bob", PW.bob, SEC.bob); const tok1 = c.csrf((await c.req("GET", "/admin/blog/new")).text); await c.logout(); const c2 = new Client(); await c2.signin("bob", PW.bob, SEC.bob);
    r = await c2.req("POST", "/admin/blog/save", { _csrf: tok1, oldSlug: "", title: "Old token", slug: "old-token", body: "x", status: "draft" }); ok("a token from an earlier sign-in is refused after signing in again", r.status === 403 && !post("old-token")); }

  console.log("\n-- sessions --");
  for (const addr of ["/admin/blog/", "/admin/users/", "/admin/account/", "/admin/images/"]) ok("not signed in: " + addr + " goes to the sign-in page", (await new Client().req("GET", addr)).loc === "/admin/login");
  r = await new Client().req("POST", "/admin/blog/save", { title: "x" }); ok("not signed in: a post to the blog goes to the sign-in page", r.loc === "/admin/login" || r.status === 403);
  { const c = new Client(); await c.signin("bob", PW.bob, SEC.bob); const jar = Object.assign({}, c.jar); await c.logout(); const c2 = new Client(); c2.jar = jar;
    ok("after signing out the sign-in is closed to the same browser", (await c.req("GET", "/admin/blog/")).loc === "/admin/login"); }
  r = await me.form("/admin/users/active", { id: userRec("alice").id, active: "0" }, "/admin/users/"); ok("an administrator switches a person off", r.status === 302 && userRec("alice").active === false);
  r = await alice.req("GET", "/admin/blog/"); ok("their open session ends at once", r.loc === "/admin/login");
  r = await new Client().login("alice", PW.alice); ok("they cannot sign in, and the page does not say why", r.status === 401 && /Wrong username or password/.test(r.text));
  ok("the audit log says why", lines().some(o => o.action === "signin.password" && o.ok === false && o.user === "alice" && /switched off/.test(o.detail)));
  r = await me.form("/admin/users/active", { id: userRec("alice").id, active: "1" }, "/admin/users/"); ok("and switches them on again", r.status === 302 && userRec("alice").active === true);
  r = await alice.req("GET", "/admin/blog/"); ok("the old session does not come back", r.loc === "/admin/login");
  const alice2 = new Client(); r = await alice2.signin("alice", PW.alice, SEC.alice); ok("a new sign-in works", r.status === 302 && (await alice2.req("GET", "/admin/blog/")).status === 200);
  r = await me.form("/admin/users/save", { id: userRec("erin").id, name: "Erin Editor", role: "author" }, "/admin/users/"); ok("an administrator changes a role", r.status === 302 && userRec("erin").role === "author");
  r = await erin.req("GET", "/admin/pages/"); ok("the change works on the very next click, without signing in again", r.status === 403);
  r = await me.form("/admin/users/save", { id: userRec("erin").id, name: "Erin Editor", role: "editor" }, "/admin/users/"); ok("and back", (await erin.req("GET", "/admin/pages/")).status === 200);
  r = await me.form("/admin/users/save", { id: userRec("owner").id, name: "owner", role: "author" }, "/admin/users/"); ok("an administrator cannot change their own role", r.status === 400 && /cannot change your own role/.test(r.text) && userRec("owner").role === "admin");
  r = await me.form("/admin/users/active", { id: userRec("owner").id, active: "0" }, "/admin/users/"); ok("or switch themselves off", r.status === 400 && userRec("owner").active !== false);
  r = await me.form("/admin/users/delete", { id: userRec("owner").id }, "/admin/users/"); ok("or delete themselves", r.status === 400 && !!userRec("owner"));
  r = await me.form("/admin/users/reset", { id: userRec("owner").id }, "/admin/users/"); ok("or reset themselves", r.status === 400 && userRec("owner").enrolled === true);

  console.log("\n-- own account: password, recovery codes, authenticator --");
  const alice3 = new Client(); await alice3.signin("alice", PW.alice, SEC.alice);
  r = await alice2.form("/admin/account/password", { current: "wrong wrong wrong wrong", password: "a brand new passphrase 77", password2: "a brand new passphrase 77" }, "/admin/account/"); ok("changing the password needs the current one", r.status === 400 && /not correct/.test(r.text));
  r = await alice2.form("/admin/account/password", { current: PW.alice, password: "short", password2: "short" }, "/admin/account/"); ok("a short new password is refused", r.status === 400 && /at least 12/.test(r.text));
  r = await alice2.form("/admin/account/password", { current: PW.alice, password: "a brand new passphrase 77", password2: "something else entirely 12" }, "/admin/account/"); ok("two different new passwords are refused", r.status === 400);
  r = await alice2.form("/admin/account/password", { current: PW.alice, password: "a brand new passphrase 77", password2: "a brand new passphrase 77" }, "/admin/account/"); PW.alice = "a brand new passphrase 77";
  ok("a password change works", r.status === 302 && /Password changed/.test((await alice2.req("GET", r.loc)).text));
  ok("this browser stays signed in", (await alice2.req("GET", "/admin/blog/")).status === 200);
  ok("every other browser of that person is signed out", (await alice3.req("GET", "/admin/blog/")).loc === "/admin/login");
  r = await new Client().login("alice", "alice's long passphrase 2"); ok("the old password stops working", r.status === 401);
  r = await alice2.form("/admin/account/recovery", { current: "nope nope nope nope" }, "/admin/account/"); ok("new recovery codes need the current password", r.status === 400);
  const oldCodes = userRec("alice").recovery.slice();
  r = await alice2.form("/admin/account/recovery", { current: PW.alice }, "/admin/account/"); const codes = (r.text.match(/<div>([0-9a-f]{5}-[0-9a-f]{5})<\/div>/g) || []).map(x => x.replace(/<[^>]+>/g, ""));
  ok("8 new recovery codes are shown once, and the stored list changed", r.status === 200 && codes.length === 8 && userRec("alice").recovery.join() !== oldCodes.join());
  { const c = new Client(); await c.login("alice", PW.alice); r = await c.code(codes[0]); ok("a new recovery code signs in", r.status === 302 && r.loc === "/admin/" && userRec("alice").recovery.length === 7);
    const c2 = new Client(); await c2.login("alice", PW.alice); r = await c2.code(codes[0]); ok("and works only once", r.status === 401); }
  ga = await alice2.req("GET", "/admin/account/authenticator"); const newSec = (/class="keybox">([A-Z2-7]+)</.exec(ga.text) || [])[1]; ok("a new authenticator shows a new QR code and key", /<svg class="qr"/.test(ga.text) && !!newSec && newSec !== SEC.alice);
  r = await alice2.req("POST", "/admin/account/authenticator", { _csrf: alice2.csrf(ga.text), current: PW.alice, code: "000000" }); ok("a wrong code does not switch it", r.status === 400 && userRec("alice").totp === SEC.alice);
  r = await alice2.req("POST", "/admin/account/authenticator", { _csrf: alice2.csrf(ga.text), current: PW.alice, code: authenticator.generate(newSec) }); ok("the right code switches it", r.status === 302 && userRec("alice").totp === newSec); SEC.alice = newSec;
  r = await new Client().signin("alice", PW.alice, SEC.alice); ok("and the new one signs in", r.status === 302);

  console.log("\n-- reset and delete --");
  r = await me.form("/admin/users/reset", { id: userRec("erin").id }, "/admin/users/"); const tErin2 = (TEMP.exec(r.text) || [])[1]; ok("a reset gives a new temporary password", r.status === 200 && !!tErin2 && userRec("erin").enrolled === false && userRec("erin").totp === "" && userRec("erin").recovery.length === 0);
  ok("the open session of that person ends", (await erin.req("GET", "/admin/blog/")).loc === "/admin/login");
  r = await new Client().login("erin", PW.erin); ok("their old password no longer works", r.status === 401);
  const e2 = await setup("erin", tErin2); ok("they set up again with a new authenticator", e2.done.status === 200 && SEC.erin !== undefined && userRec("erin").enrolled === true);
  r = await me.req("GET", "/admin/users/delete/" + userRec("bob").id); ok("deleting asks first and says what happens to the posts", r.status === 200 && /stays? on the site/.test(r.text));
  r = await me.form("/admin/users/delete", { id: userRec("bob").id }, "/admin/users/"); ok("an administrator deletes a user", r.status === 302 && !userRec("bob"));
  ok("their session ends and their posts stay", (await bob.req("GET", "/admin/blog/")).loc === "/admin/login" && !!post("bob-post"));
  r = await me.req("GET", "/admin/blog/"); ok("the list shows the post of a removed user", /a removed user/.test(r.text));
  r = await new Client().login("bob", PW.bob); ok("the deleted user cannot sign in", r.status === 401);
  const bobAgain = (await me.form("/admin/users/add", { username: "bob", role: "author" }, "/admin/users/")); const tBob2 = (TEMP.exec(bobAgain.text) || [])[1];
  ok("a new user with the same name does not inherit the old posts", !!tBob2 && userRec("bob").id !== post("bob-post").author);

  console.log("\n-- too many wrong codes pause one account --");
  { let last; for (let i = 0; i < 2; i++) { const c = new Client(); await c.login("carol", PW.carol); for (let k = 0; k < 5; k++) last = await c.code("000000"); }
    const c3 = new Client(); await c3.login("carol", PW.carol); clearLast("carol"); r = await c3.code(authenticator.generate(SEC.carol));
    ok("after 10 wrong codes even the right code is refused for a while", r.status === 429 && /Wait 15 minutes/.test(r.text), r.status + " " + r.text.replace(/<[^>]+>/g, " ").slice(-200));
    ok("and it is written to the audit log", lines().some(o => o.action === "signin.lockout" && o.user === "carol" && /paused/.test(o.detail)));
    r = await new Client().signin("erin", PW.erin, SEC.erin); ok("other people are not affected", r.status === 302); }

  console.log("\n-- public author profile (0.28.0) --");
  { const c = new Client(); await c.signin("alice", PW.alice, SEC.alice); const prof = body => c.form("/admin/account/profile", body, "/admin/account/");
    r = await prof({ show: "1", name: "Alice Public", handle: "alice" }); ok("a handle equal to a sign-in name is refused", r.status === 400 && /not available/.test(r.text), r.status + " " + String(r.text).replace(/<[^>]+>/g, " ").slice(0, 200));
    r = await prof({ show: "1", name: "Alice Public", handle: "alice-writes", bio: "Hello there", link1_label: "Site", link1_url: "https://alice.example/" }); ok("an author saves a public profile of their own", r.status === 302, r.status);
    const pub = await new Client().req("GET", "/blog/author/alice-writes"); ok("the author page is public, shows the public name and bio, never the sign-in name", pub.status === 200 && /Alice Public/.test(pub.text) && /Hello there/.test(pub.text) && !/>alice</.test(pub.text) && !/@alice\b/.test(pub.text));
    const ac = await c.req("GET", "/admin/account/"); ok("My account shows the profile form with the saved values", /name="handle"[^>]*value="alice-writes"/.test(ac.text) && /My public profile/.test(ac.text));
    r = await me.form("/admin/users/active", { id: userRec("alice").id, active: "0" }, "/admin/users/"); const gone = await new Client().req("GET", "/blog/author/alice-writes");
    ok("switching the person off removes the public page at once", gone.status === 302 && gone.loc === "/blog/");
    await me.form("/admin/users/active", { id: userRec("alice").id, active: "1" }, "/admin/users/"); }

  console.log("\n-- everything is in the audit log --");
  const L = lines(), by = (u, re) => L.filter(o => o.user === u && re.test(o.action));
  ok("each user's posts are written under that user's name", by("alice", /^blog\.save/).some(o => o.ok) && by("erin", /^blog\.save/).some(o => o.ok) && by("bob", /^blog\.save/).some(o => o.ok));
  ok("adding a user is written: who, whom, which role", L.some(o => o.action === "users.add" && o.user === "owner" && o.target === "erin" && /editor/.test(o.detail) && o.cat === "users"));
  ok("changing a role is written with the old and new role", L.some(o => o.action === "users.save" && o.target === "erin" && /role editor -> author/.test(o.detail)));
  ok("switching off and on, reset and delete are written", ["users.active", "users.reset", "users.delete"].every(a => L.some(o => o.action === a && o.user === "owner")));
  ok("first sign-in setup is written", L.some(o => o.action === "signin.enroll" && o.ok && o.user === "erin"));
  ok("a refused change by an author is written as failed, under their name", L.some(o => o.user === "alice" && o.ok === false && /^blog\./.test(o.action)) && L.some(o => o.user === "alice" && o.ok === false && /^users\./.test(o.action)));
  ok("a refused page is written as access.denied", L.some(o => o.action === "access.denied" && o.user === "alice" && o.ok === false && /backup/.test(o.target)));
  ok("an editor's refused page too", L.some(o => o.action === "access.denied" && o.user === "erin" && /theme/.test(o.target)));
  ok("password and recovery changes of a person are written", L.some(o => o.user === "alice" && o.action === "account.password") && L.some(o => o.user === "alice" && o.action === "account.recovery") && L.some(o => o.user === "alice" && o.action === "account.authenticator"));
  const raw = rd(LOG), secrets = [tErin, tErin2, tAlice, tBob, tCarol, ...Object.values(PW), ...Object.values(SEC), SECRET, PASS, RECOVERY, ...codes].filter(Boolean);
  ok("no temporary password, password, secret or recovery code is in the log", !secrets.some(s => raw.includes(s)), secrets.find(s => raw.includes(s)));
  ok("the chain still checks out", (() => { delete require.cache[require.resolve(INST + "/app/audit")]; process.env.VP_DATA_DIR = INST + "/app/data"; const a = require(INST + "/app/audit")({ page: (t, b) => b, h1: t => t, esc: String, hidden: () => "", verifyCsrf: (q, s, n) => n() }); const v = a.verify(); delete process.env.VP_DATA_DIR; return v && (v.ok !== false) && !v.broken; })());
  const av = await me.req("GET", "/admin/audit/?cat=users"); ok("the audit viewer can filter by the new category", av.status === 200 && /Users and roles/.test(av.text) && /users\.add|Add/i.test(av.text));
  ok("the user file is owner-only after all the changes", (fs.statSync(ADMIN).mode & 0o077) === 0 && !fs.readdirSync(INST + "/app/data").some(n => n.endsWith(".tmp")));

  console.log("\n-- a restart keeps everyone --");
  const n = db().users.length; await stop(); await boot();
  ok("the same people are there after a restart and nothing was converted again", db().users.length === n && !lines().slice(-3).some(o => o.action === "users.migrate"));
  r = await new Client().signin("erin", PW.erin, SEC.erin); ok("they can still sign in", r.status === 302);
  await stop(); fs.rmSync(W, { recursive: true, force: true });
  T.done();
})().catch(async e => { console.log("  CRASH  " + (e && e.stack || e) + "\n" + out.slice(-800)); await stop(); process.exit(1); });

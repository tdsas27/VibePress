// The user file (app/userstore.js): conversion of the old single-admin file, the rules for names and passwords, the "last administrator" rule,
// temporary passwords and first-time setup, session lookup (expiry, switch-off, password change), and the QR code drawing.
//   node plugin-kit/tests/users.unit.js
const fs = require("fs"), path = require("path"), os = require("os");
const { makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", ".."), APP = path.join(ROOT, "app"), T = makeCounter(), ok = T.ok;
const NM = path.join(APP, "node_modules");
if (!fs.existsSync(NM)) { console.log("Skipped: app/node_modules is not installed here (run npm ci in app/).\n0 passed, 0 failed.\n"); process.exit(0); }
const bcrypt = require(NM + "/bcryptjs"), { authenticator } = require(NM + "/otplib");
process.env.VP_BCRYPT_ROUNDS = "4";
const W = fs.mkdtempSync(path.join(os.tmpdir(), "vp-users-unit-")); process.env.VP_DATA_DIR = W;
const S = require(APP + "/userstore.js"), FILE = path.join(W, "admin.json");
const reset = () => { for (const f of fs.readdirSync(W)) fs.rmSync(path.join(W, f), { recursive: true, force: true }); };
const put = o => fs.writeFileSync(FILE, typeof o === "string" ? o : JSON.stringify(o));

console.log("\n-- reading the file --");
ok("no file: nobody is set up", S.load() === null);
put("{ not json"); ok("a damaged file is treated as nobody set up, not a crash", S.load() === null);
put({ hello: 1 }); ok("a file of some other shape too", S.load() === null);
reset();
const SECRET = authenticator.generateSecret(), OLD = { username: "owner", hash: bcrypt.hashSync("an old passphrase 1", 4), totp: SECRET, recovery: [bcrypt.hashSync("abcdef0123", 4)], lastCode: "123456" };
put(OLD);
let db = S.load();
ok("the old file becomes a list with one active administrator", db.v === 2 && db.users.length === 1 && db.users[0].role === "admin" && db.users[0].active === true && db.users[0].enrolled === true);
ok("password, authenticator, recovery codes and last code are carried over unchanged", db.users[0].hash === OLD.hash && db.users[0].totp === SECRET && db.users[0].recovery[0] === OLD.recovery[0] && db.users[0].lastCode === "123456");
ok("the user name and a display name are kept", db.users[0].username === "owner" && db.users[0].name === "owner");
ok("the old file is kept as admin.json.v1, byte for byte", fs.readFileSync(FILE + ".v1", "utf8") === JSON.stringify(OLD));
ok("the new file is written (format 2) and owner-only", JSON.parse(fs.readFileSync(FILE, "utf8")).v === 2 && (fs.statSync(FILE).mode & 0o077) === 0);
const id0 = db.users[0].id, mig = S.takeMigration();
ok("the conversion is reported once, so the program can write it to the audit log", mig && mig.username === "owner" && mig.id === id0 && S.takeMigration() === null);
db = S.load(); ok("reading again changes nothing and converts nothing twice", db.users[0].id === id0 && S.takeMigration() === null);
fs.writeFileSync(FILE + ".v1", "KEEP"); put(OLD); S.load(); ok("an existing admin.json.v1 is never overwritten", fs.readFileSync(FILE + ".v1", "utf8") === "KEEP");
ok("the converted person can still be checked with the old password", bcrypt.compareSync("an old passphrase 1", S.load().users[0].hash) && authenticator.check(authenticator.generate(SECRET), S.load().users[0].totp));
ok("a file with a user list but no old fields is read as it is", (() => { S.takeMigration(); reset(); put({ v: 2, users: [{ id: "u_1", username: "a", role: "admin" }] }); return S.load().users[0].id === "u_1" && S.takeMigration() === null; })());
ok("an old file missing its secret is not turned into an administrator", (() => { reset(); put({ username: "x", hash: "h" }); return S.load() === null; })());
reset();

console.log("\n-- names and passwords --");
const empty = { users: [] }, withA = { users: [{ id: "u_a", username: "Alice", role: "author" }] };
ok("good names", ["bob", "Bob.Smith", "b_o-b9", "a1b", "x".repeat(32)].every(n => S.checkUsername(n, empty) === ""));
ok("bad names: short, long, spaces, symbols, leading dot, empty", ["ab", "x".repeat(33), "a b c", "a@b.c", ".abc", "-abc", "", "   ", null, undefined, "é-user"].every(n => S.checkUsername(n, empty) !== ""));
ok("a name already used is refused whatever the capitals; the same person may keep it", S.checkUsername("alice", withA) !== "" && S.checkUsername("ALICE", withA) !== "" && S.checkUsername("alice", withA, "u_a") === "");
ok("'system' is kept for the program (any capitals)", S.checkUsername("system", empty) !== "" && S.checkUsername("System", empty) !== "");
ok("display names: 1 to 60 characters, no angle brackets", S.checkName("Alice A") === "" && S.checkName("") !== "" && S.checkName("x".repeat(61)) !== "" && S.checkName("<b>") !== "" && S.checkName("x".repeat(60)) === "");
ok("passwords: 12 characters is the least", S.checkPassword("a".repeat(11)) !== "" && S.checkPassword("a".repeat(12) ) === "");
ok("passwords: 72 bytes is the most (bcrypt would cut more), counted in bytes", S.checkPassword("a".repeat(72)) === "" && S.checkPassword("a".repeat(73)) !== "" && S.checkPassword("é".repeat(40)) !== "" && S.checkPassword("é".repeat(36)) === "");
ok("passwords: not only spaces, not the user name", S.checkPassword(" ".repeat(20)) !== "" && S.checkPassword("alicealicealice", "alicealicealice") !== "" && S.checkPassword("ALICEALICEALICE", "aliceAliceAlice") !== "");
ok("passwords: numbers or nothing are handled", S.checkPassword(123456789012345) === "" && S.checkPassword(undefined) !== "" && S.checkPassword(null) !== "");
const temps = new Set(Array.from({ length: 200 }, () => S.makeTemp()));
ok("temporary passwords look like xxxx-xxxx-xxxx-xxxx, avoid look-alike letters and do not repeat", temps.size === 200 && [...temps].every(t => /^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/.test(t) && !/[01lo]/.test(t.replace(/-/g, "")) && S.checkPassword(t) === ""));
const rc = S.newRecovery();
ok("recovery codes: 8, shown as xxxxx-xxxxx, stored only as hashes that match the code without the dash", rc.codes.length === 8 && rc.hashes.length === 8 && rc.codes.every((c, i) => /^[0-9a-f]{5}-[0-9a-f]{5}$/.test(c) && bcrypt.compareSync(c.replace("-", ""), rc.hashes[i])) && new Set(rc.codes).size === 8);

console.log("\n-- adding, resetting, finishing setup --");
put({ v: 2, users: [] });
let a = S.addUser({ username: "root", name: "Root", role: "admin", by: "setup" });
ok("a user is added with a temporary password; only a hash is stored; no authenticator yet", !a.error && a.user.enrolled === false && a.user.totp === "" && bcrypt.compareSync(a.temp, a.user.hash) && !fs.readFileSync(FILE, "utf8").includes(a.temp));
ok("the temporary password works for a week", a.user.invite > Date.now() + 6.9 * 864e5 && a.user.invite < Date.now() + 7.1 * 864e5);
ok("adding the same name again fails and writes nothing", S.addUser({ username: "ROOT", role: "author" }).error && S.load().users.length === 1);
ok("an unknown role fails", S.addUser({ username: "zed", role: "boss" }).error && S.load().users.length === 1);
let e = S.finishEnroll(a.user.id, { password: "my own long passphrase", code: "123456" }); ok("setup cannot finish before the setup page made a secret", e.error && /Start again/.test(e.error));
let u = S.load().users[0]; S.edit(d => { S.secretFor(S.byId(d, u.id)); }); u = S.load().users[0];
ok("the secret is made once and kept until setup finishes", !!u.pendingTotp && S.edit(d => { const before = S.byId(d, u.id).pendingTotp; S.secretFor(S.byId(d, u.id)); return S.byId(d, u.id).pendingTotp === before ? "same" : null; }) === "same");
ok("the QR text names the user and the site", /^otpauth:\/\/totp\/.*root.*secret=/.test(S.otpauth(u, "My Site")) && /My%20Site/.test(S.otpauth(u, "My Site")));
e = S.finishEnroll(u.id, { password: "short", code: authenticator.generate(u.pendingTotp) }); ok("a short password stops setup", /at least 12/.test(e.error));
e = S.finishEnroll(u.id, { password: a.temp, code: authenticator.generate(u.pendingTotp) }); ok("keeping the temporary password stops setup", /not the temporary one/.test(e.error));
e = S.finishEnroll(u.id, { password: "my own long passphrase", code: "000000" }); ok("a wrong code stops setup", /not accepted/.test(e.error) && S.load().users[0].enrolled === false);
e = S.finishEnroll(u.id, { password: "my own long passphrase", code: authenticator.generate(u.pendingTotp) });
ok("a right code finishes it: own password, own secret, 8 new recovery codes, temporary password gone", !e.error && e.codes.length === 8 && S.load().users[0].enrolled === true && bcrypt.compareSync("my own long passphrase", S.load().users[0].hash) && !bcrypt.compareSync(a.temp, S.load().users[0].hash) && S.load().users[0].totp === u.pendingTotp && S.load().users[0].pendingTotp === "" && S.load().users[0].invite === 0);
ok("the code used to finish setup cannot be used again at once", /^\d{6}$/.test(S.load().users[0].lastCode));
const sv1 = S.load().users[0].sv;
let b = S.addUser({ username: "eddy", role: "editor" });
ok("session numbers start at 0 and go up when a password is set", sv1 >= 1 && b.user.sv === 0);
let rs = S.resetUser(b.user.id, "root"); ok("a reset gives a new temporary password and removes password, secret and recovery codes", !rs.error && rs.temp !== b.temp && rs.user.enrolled === false && rs.user.totp === "" && rs.user.recovery.length === 0 && rs.user.sv === 1 && !bcrypt.compareSync(b.temp, S.byId(S.load(), b.user.id).hash));
ok("resetting an unknown person fails", S.resetUser("u_nobody").error === "No such user.");
ok("resetting the only administrator who is set up is refused", S.resetUser(S.load().users[0].id).error && S.load().users[0].enrolled === true);

console.log("\n-- the last administrator --");
reset(); put({ v: 2, users: [] });
const mk = (name, role, extra) => { const o = S.addUser({ username: name, role }); S.edit(d => { Object.assign(S.byId(d, o.user.id), { enrolled: true }, extra || {}); }); return o.user.id; };
const A1 = mk("adm1", "admin"), E1 = mk("edi1", "editor");
let d = S.load(); const G = (id, next) => S.lastAdminGuard(S.load(), id, next);
ok("the only administrator cannot be demoted, switched off or deleted", G(A1, { role: "editor" }) !== "" && G(A1, { active: false }) !== "" && G(A1, { deleted: true }) !== "");
ok("changing nothing, or their name only, is fine", G(A1, {}) === "" && G(A1, { role: "admin" }) === "" && G(A1, { active: true }) === "");
ok("an editor can be changed and removed freely", G(E1, { role: "author" }) === "" && G(E1, { active: false }) === "" && G(E1, { deleted: true }) === "");
const A2 = mk("adm2", "admin");
ok("with two administrators either may be demoted, switched off or deleted", G(A1, { role: "editor" }) === "" && G(A2, { active: false }) === "" && G(A1, { deleted: true }) === "");
S.edit(x => { S.byId(x, A2).active = false; });
ok("a switched-off administrator does not count", G(A1, { deleted: true }) !== "" && G(A2, { deleted: true }) === "");
S.edit(x => { S.byId(x, A2).active = true; S.byId(x, A2).enrolled = false; });
ok("an administrator who has not finished setup does not count", G(A1, { role: "editor" }) !== "");
ok("an unknown id is not blocked", S.lastAdminGuard(S.load(), "u_none", { deleted: true }) === "");
ok("the same rule is applied by resetUser", S.resetUser(A1).error && !S.resetUser(E1).error);

console.log("\n-- which person a session belongs to --");
reset(); put({ v: 2, users: [] });
const P = mk("pat", "author", { sv: 3 }), MS = 2 * 3600e3, realNow = Date.now, t0 = Date.now();
const sess = (o) => Object.assign({ ok: true, at: t0, uid: P, sv: 3 }, o || {});
ok("a good session finds the person", S.sessionUser(sess(), MS) && S.sessionUser(sess(), MS).username === "pat");
ok("no session, not signed in, no person number: nobody", S.sessionUser(null, MS) === null && S.sessionUser({}, MS) === null && S.sessionUser(sess({ ok: false }), MS) === null && S.sessionUser(sess({ uid: undefined }), MS) === null && S.sessionUser(sess({ uid: "u_none" }), MS) === null);
ok("a session from before users existed (no person number) is refused", S.sessionUser({ ok: true, at: t0 }, MS) === null);
Date.now = () => t0 + MS - 1000; ok("just before two hours the session still works", S.sessionUser(sess(), MS) !== null);
Date.now = () => t0 + MS + 1000; ok("after two hours it does not", S.sessionUser(sess(), MS) === null); Date.now = realNow;
ok("a changed session number (password changed, reset, switched off) ends the session", S.sessionUser(sess({ sv: 2 }), MS) === null && S.sessionUser(sess({ sv: undefined }), MS) === null);
S.edit(x => { S.byId(x, P).active = false; }); ok("a person who is switched off has no session", S.sessionUser(sess(), MS) === null);
S.edit(x => { S.byId(x, P).active = true; S.byId(x, P).enrolled = false; }); ok("nor a person who has not finished setup", S.sessionUser(sess(), MS) === null);
S.edit(x => { S.byId(x, P).enrolled = true; S.byId(x, P).role = "editor"; }); ok("a role change is seen at once", S.sessionUser(sess(), MS).role === "editor");
S.edit(x => { x.users = x.users.filter(y => y.id !== P); }); ok("a deleted person has no session", S.sessionUser(sess(), MS) === null);
ok("pub() hands out no secret", (() => { const x = Object.keys(S.pub({ id: "u_x", username: "u", name: "n", role: "author", hash: "h", totp: "t", recovery: ["r"] })).sort().join(); return x === "email,id,lang,name,role,username"; })() && S.pub({ id: "u_x", username: "u", role: "author", hash: "h", tokens: { reset: { h: "z" } } }).tokens === undefined && S.pub(null) === null);   // the email address is not a secret; link hashes are never handed out
ok("nameOf gives the display name, nothing for an unknown id", (() => { const q = mk("quinn", "author"); return S.nameOf(q) === "quinn"; })() && S.nameOf("u_none") === "");

console.log("\n-- writing is safe --");
ok("a write leaves no temporary file behind", !fs.readdirSync(W).some(n => n.endsWith(".tmp")));
ok("every edit leaves the file owner-only", (fs.statSync(FILE).mode & 0o077) === 0);
ok("an edit that returns a message changes nothing", (() => { const before = fs.readFileSync(FILE, "utf8"); const r = S.edit(() => "no"); return r === "no" && fs.readFileSync(FILE, "utf8") === before; })());

console.log("\n-- the QR code is drawn on the server --");
const { qrSvg } = require(APP + "/users.js");
const svg = qrSvg("otpauth://totp/Site:alice?secret=JBSWY3DPEHPK3PXP&issuer=Site");
ok("an SVG with modules, a quiet border and a text label, no script and no outside address", /^<svg /.test(svg) && /<path d="M/.test(svg) && /aria-label="QR code/.test(svg) && !/<script|http:\/\/(?!www\.w3\.org)|https:\/\/|href=/.test(svg));
ok("different text gives a different drawing", qrSvg("a") !== qrSvg("b"));
fs.rmSync(W, { recursive: true, force: true });
T.done();

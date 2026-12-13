/* The people who may sign in to the admin (data/admin.json).
   Format 2:  { "v": 2, "users": [ { id, username, name, role, hash, totp, recovery[], lastCode, enrolled, active, sv, created, ... } ] }
   Format 1 (VibePress up to 0.13): one object { username, hash, totp, recovery, lastCode }. It is converted the first time the file is read:
   the person becomes the FIRST administrator with the same password, authenticator and recovery codes, and the old file is kept as admin.json.v1.
   Passwords and recovery codes are bcrypt hashes. A person's authenticator secret is stored only in their own record and is never shown to an administrator.
   Optional per person: email (used only for the sign-in links and notices in users.js; unique), and tokens { invite, reset } = { h: sha256 of the link secret, exp }.
   A link looks like  <user id>.<48 hex>;  only its hash is stored, it is single purpose, it expires, and finishing setup or a reset removes it.
   This module only reads and writes the file and checks the rules; the screens are in users.js. */
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { authenticator } = require("otplib");
authenticator.options = { window: 1 };
const roles = require("./roles");

const DIR = () => process.env.VP_DATA_DIR || path.join(__dirname, "data");
const FILE = () => path.join(DIR(), "admin.json");
const INVITE_MS = 7 * 24 * 3600e3;                      // a temporary password works for a week
const RESERVED = new Set(["system"]);                   // the audit log uses this name for the program itself
const BCRYPT_ROUNDS = () => +process.env.VP_BCRYPT_ROUNDS || 12;     // tests lower it; the real program uses 12

const nowIso = () => new Date(Date.now()).toISOString();
const newId = () => "u_" + crypto.randomBytes(5).toString("hex");
const lower = s => String(s || "").trim().toLowerCase();

/* ---------- file ---------- */
function write(db) {                                                     // atomic: write beside it, then rename
  fs.mkdirSync(DIR(), { recursive: true, mode: 0o700 });
  const tmp = FILE() + "." + process.pid + "." + crypto.randomBytes(3).toString("hex") + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE());
}
function migrate(raw, mtime) {                                           // format 1 -> 2 (pure)
  const t = mtime || nowIso();
  return { v: 2, users: [{ id: newId(), username: String(raw.username), name: String(raw.username), role: "admin", hash: raw.hash, totp: raw.totp,
    recovery: Array.isArray(raw.recovery) ? raw.recovery : [], lastCode: raw.lastCode || "", enrolled: true, active: true, sv: 0, created: t, createdBy: "migration" }] };
}
let lastMigration = null;                                                // { id, username } once, for the program to write an audit entry
const takeMigration = () => { const m = lastMigration; lastMigration = null; return m; };
function load() {                                                        // the whole file, or null when nobody has been set up yet
  let txt; try { txt = fs.readFileSync(FILE(), "utf8"); } catch { return null; }
  let raw; try { raw = JSON.parse(txt); } catch { return null; }
  if (!raw || typeof raw !== "object") return null;
  if (Array.isArray(raw.users)) return raw;
  if (typeof raw.username === "string" && raw.hash && raw.totp) {
    let mt; try { mt = fs.statSync(FILE()).mtime.toISOString(); } catch { /* now */ }
    const db = migrate(raw, mt);
    try {
      const keep = FILE() + ".v1";
      if (!fs.existsSync(keep)) fs.writeFileSync(keep, txt, { mode: 0o600 });
      write(db);
    } catch { /* read-only folder: the converted copy is used in memory and the conversion is tried again next time */ }
    lastMigration = { id: db.users[0].id, username: db.users[0].username };
    return db;
  }
  return null;
}
const save = db => write(db);
/* Change the file safely: read it fresh, let fn change it, write it. fn may return an error text to cancel. Single process, synchronous: no two edits interleave. */
function edit(fn) { const db = load() || { v: 2, users: [] }; const err = fn(db); if (err) return err; write(db); return null; }

/* ---------- lookups ---------- */
const byId = (db, id) => (db && db.users || []).find(u => u.id === id) || null;
const byName = (db, name) => (db && db.users || []).find(u => lower(u.username) === lower(name)) || null;
const isActive = u => !!u && u.active !== false;
const activeAdmins = db => (db.users || []).filter(u => u.role === "admin" && isActive(u) && u.enrolled !== false);
const nameOf = id => { const u = byId(load(), id); return u ? (u.name || u.username) : ""; };
function sessionUser(sess, sessionMs) {                                 // the person a session belongs to, or null (expired, switched off, deleted, password reset, role page not finished)
  if (!sess || !sess.ok || !sess.uid || !(Date.now() - sess.at < sessionMs)) return null;
  const u = byId(load(), sess.uid);
  return isActive(u) && u.enrolled !== false && (u.sv || 0) === (sess.sv || 0) ? u : null;
}
const pub = u => u ? { id: u.id, username: u.username, name: u.name || u.username, role: u.role, email: u.email || "", lang: u.lang || "" } : null;   // what request handlers may see: never a secret

/* ---------- rules ---------- */
const checkUsername = (name, db, exceptId) => {
  name = String(name || "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,31}$/.test(name)) return "A user name is 3 to 32 letters, digits, dots, dashes or underscores, and starts with a letter or digit.";
  if (RESERVED.has(lower(name))) return "That user name is kept for the program itself.";
  const o = byName(db, name); if (o && o.id !== exceptId) return "That user name is already taken.";
  return "";
};
const checkName = n => { n = String(n || "").trim(); return n.length >= 1 && n.length <= 60 && !/[\u0000-\u001f<>]/.test(n) ? "" : "A display name is 1 to 60 characters, without < or >."; };
const checkPassword = (pw, username) => {
  pw = String(pw == null ? "" : pw);
  if (pw.length < 12) return "A password needs at least 12 characters.";
  if (Buffer.byteLength(pw) > 72) return "A password can be at most 72 bytes (about 72 letters).";   // bcrypt reads only the first 72 bytes: say so instead of silently cutting
  if (!pw.trim()) return "A password cannot be only spaces.";
  if (username && lower(pw) === lower(username)) return "The password cannot be the same as the user name.";
  return "";
};
const makeTemp = () => { const A = "abcdefghjkmnpqrstuvwxyz23456789", b = crypto.randomBytes(16); let s = ""; for (let i = 0; i < 16; i++) s += (i && i % 4 === 0 ? "-" : "") + A[b[i] % A.length]; return s; };   // xxxx-xxxx-xxxx-xxxx
const hashPw = pw => bcrypt.hashSync(String(pw), BCRYPT_ROUNDS());
const newRecovery = () => { const codes = Array.from({ length: 8 }, () => crypto.randomBytes(5).toString("hex")); return { codes: codes.map(c => c.slice(0, 5) + "-" + c.slice(5)), hashes: codes.map(c => bcrypt.hashSync(c, 10)) }; };

/* ---------- email address (optional) ---------- */
const EMAIL_RE = /^[^\s<>"',;()\[\]\\]+@[^\s<>"',;()\[\]\\@]+\.[^\s<>"',;()\[\]\\@]+$/;
const byEmail = (db, email) => { const e = lower(email); return e ? (db && db.users || []).find(u => lower(u.email) === e) || null : null; };
const checkEmail = (email, db, exceptId) => {                         // "" = fine (an empty address means "none")
  email = String(email == null ? "" : email).trim(); if (!email) return "";
  if (email.length > 254 || !EMAIL_RE.test(email)) return "That does not look like an email address.";
  const o = byEmail(db, email); if (o && o.id !== exceptId) return "Another user already has that email address.";
  return "";
};

/* ---------- one-time links (invitation, password reset) ----------
   The link carries the person's id and a random secret; the file keeps only a SHA-256 of the secret and an expiry. peek() looks without using it up. */
const RESET_MS = 3600e3;
const sha = s => crypto.createHash("sha256").update(String(s)).digest("hex");
function issueToken(id, kind) {                                            // -> the link secret (shown once, put in an email), or "" if the person cannot have one
  let out = "";
  edit(db => {
    const u = byId(db, id); if (!u || !isActive(u)) return "no";
    if (kind === "invite" ? u.enrolled !== false : u.enrolled === false) return "no";
    const secret = crypto.randomBytes(24).toString("hex");
    u.tokens = u.tokens || {}; u.tokens[kind] = { h: sha(secret), exp: kind === "invite" ? Math.max(u.invite || 0, Date.now() + 3600e3) : Date.now() + RESET_MS };
    out = u.id + "." + secret;
  });
  return out;
}
function peekToken(raw, kind, db) {                                        // -> the person, or null (unknown, wrong, expired, wrong kind, switched off)
  const m = /^(u_[0-9a-f]{10})\.([0-9a-f]{48})$/.exec(String(raw || "")); if (!m) return null;
  const u = byId(db || load(), m[1]), t = u && u.tokens && u.tokens[kind];
  if (!u || !t || !isActive(u) || !(Date.now() < t.exp)) return null;
  if (kind === "invite" ? u.enrolled !== false : u.enrolled === false) return null;
  const a = Buffer.from(sha(m[2])), b = Buffer.from(String(t.h)); return a.length === b.length && crypto.timingSafeEqual(a, b) ? u : null;
}
function resetPasswordByToken(raw, password) {                              // the person chose a new password from an emailed link; the authenticator stays
  let out = null;
  const err = edit(db => {
    const u = peekToken(raw, "reset", db); if (!u) return "This link is not valid any more. Ask for a new one.";
    const pe = checkPassword(password, u.username); if (pe) return pe;
    if (bcrypt.compareSync(String(password), u.hash)) return "Choose a password you have not used just now.";
    Object.assign(u, { hash: hashPw(password), sv: (u.sv || 0) + 1, passwordChanged: nowIso() });   // every open session of theirs ends
    if (u.tokens) delete u.tokens.reset; out = { user: u };
  });
  return err ? { error: err } : out;
}

/* The last administrator can never be removed, switched off or demoted: nobody could sign in to repair it. */
function lastAdminGuard(db, id, next) {                                  // next: { role?, active?, deleted? } the change about to be made
  const u = byId(db, id); if (!u) return "";
  const wasAdmin = u.role === "admin" && isActive(u) && u.enrolled !== false;
  const stays = !next.deleted && (next.role || u.role) === "admin" && (next.active === undefined ? isActive(u) : next.active);
  if (wasAdmin && !stays && activeAdmins(db).filter(x => x.id !== id).length === 0) return "There must always be at least one active administrator who has finished setting up.";
  return "";
}

/* ---------- creating and enrolling ---------- */
function addUser({ username, name, role, by, email }) {                         // returns { error } or { user, temp }
  let out = null;
  const err = edit(db => {
    const e = checkUsername(username, db) || checkName(name || username) || (roles.isRole(role) ? "" : "Choose a role.") || checkEmail(email, db);
    if (e) return e;
    const temp = makeTemp();
    const u = { id: newId(), username: String(username).trim(), name: String(name || username).trim(), role, hash: hashPw(temp), totp: "", recovery: [], lastCode: "", enrolled: false,
      active: true, sv: 0, created: nowIso(), createdBy: by || "", invite: Date.now() + INVITE_MS };
    if (String(email || "").trim()) u.email = String(email).trim();
    db.users.push(u); out = { user: u, temp };
  });
  return err ? { error: err } : out;
}
function resetUser(id, by) {                                             // new temporary password; the old password, authenticator and recovery codes stop working
  let out = null;
  const err = edit(db => {
    const u = byId(db, id); if (!u) return "No such user.";
    const g = lastAdminGuard(db, id, { active: false }); if (g) return g;
    const temp = makeTemp();
    Object.assign(u, { hash: hashPw(temp), totp: "", pendingTotp: "", recovery: [], lastCode: "", enrolled: false, invite: Date.now() + INVITE_MS, sv: (u.sv || 0) + 1, resetBy: by || "", tokens: {} });   // old links stop working
    out = { user: u, temp };
  });
  return err ? { error: err } : out;
}
const secretFor = u => { if (!u.pendingTotp) u.pendingTotp = authenticator.generateSecret(); return u.pendingTotp; };
const otpauth = (u, site) => authenticator.keyuri(u.username, site || "VibePress", u.pendingTotp);
function finishEnroll(id, { password, code }) {                 // the person chose a password and proved they hold the authenticator
  let out = null;
  const err = edit(db => {
    const u = byId(db, id); if (!u || !isActive(u)) return "This account is not available.";
    if (!u.pendingTotp) return "Start again from the sign-in page.";
    const pe = checkPassword(password, u.username); if (pe) return pe;
    if (u.enrolled === false && bcrypt.compareSync(String(password), u.hash)) return "Choose a new password, not the temporary one.";
    const c = String(code || "").replace(/\s/g, "");
    if (!/^\d{6}$/.test(c) || !authenticator.check(c, u.pendingTotp)) return "That code was not accepted. Check the clock on your phone and try the next code.";
    const rc = newRecovery();
    Object.assign(u, { hash: hashPw(password), totp: u.pendingTotp, pendingTotp: "", recovery: rc.hashes, lastCode: c, enrolled: true, invite: 0, sv: (u.sv || 0) + 1, passwordChanged: nowIso(), tokens: {} });
    out = { user: u, codes: rc.codes };
  });
  return err ? { error: err } : out;
}

module.exports = { sessionUser, FILE, INVITE_MS, load, save, edit, migrate, takeMigration, byId, byName, isActive, activeAdmins, nameOf, pub, checkUsername, checkName, checkPassword, makeTemp,
  hashPw, newRecovery, lastAdminGuard, addUser, resetUser, secretFor, otpauth, finishEnroll, newId, lower, nowIso,
  byEmail, checkEmail, issueToken, peekToken, resetPasswordByToken, RESET_MS };

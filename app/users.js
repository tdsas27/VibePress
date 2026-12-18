/* Sign-in, users and roles.
   - Sign-in: user name + password, then the person's OWN authenticator code (or one of their recovery codes).
   - A new user is created by an administrator with a temporary password. At the first sign-in the person chooses their own password and links
     their own authenticator (QR code), then gets their own recovery codes. The administrator never sees any of that.
   - Every admin request goes through gate(): it finds the signed-in person afresh in data/admin.json (a role change, switching off, deleting
     or a password reset takes effect on the very next click) and asks roles.js whether that role may open that address. Default deny.
   - Admin > Users (administrators) and Admin > Account (everyone) are the two screens.
   - Email (only when Admin > Email is set up; mailer.js): an administrator can email a new user a link to set up their sign-in (no password travels by email), resend it,
     and people with an email address on their account can reset a forgotten PASSWORD from a link (valid 1 hour, once). The authenticator is never reset by email:
     a person who lost it uses a recovery code or asks an administrator. Nothing here tells a stranger whether a user name or address exists. */
const bcrypt = require("bcryptjs"), { authenticator } = require("otplib");
const S = require("./userstore"), roles = require("./roles"), mailer = require("./mailer"), SA = require("./signinalerts");
const i18n = require("./i18n"), authors = require("./authors"), store = require("./store");
const QRCode = require("qrcode-terminal/vendor/QRCode"), QRLevel = require("qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel");

const ENROLL_MS = 15 * 60 * 1000, FAIL_MAX = 10, FAIL_WINDOW = 15 * 60 * 1000;
const CSS = '<style>.perm{border-collapse:collapse;width:100%;margin:1rem 0}.perm th,.perm td{border:1px solid rgba(128,128,128,.4);padding:.4rem .6rem;text-align:left}.urow{border:1px solid rgba(128,128,128,.35);border-radius:1rem;padding:.8rem 1rem;margin:.8rem 0}.urow form{display:inline-flex;gap:.5rem;flex-wrap:wrap;align-items:center;margin:.3rem .5rem .3rem 0}.codes{font-family:monospace;font-size:1.2rem;line-height:1.9;columns:2}.keybox{font-family:monospace;word-break:break-all;padding:.6rem;border:1px dashed rgba(128,128,128,.6);border-radius:.6rem}.qr{background:#fff;padding:.5rem;border-radius:.6rem;display:inline-block}</style>';

function qrSvg(text) {                                                   // an inline SVG QR code (drawn on the server: no script, no image file, no outside service)
  const q = new QRCode(-1, QRLevel.M); q.addData(String(text)); q.make();
  const n = q.getModuleCount(), m = 3; let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
  const t = n + 2 * m;
  return `<svg class="qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${t} ${t}" width="240" height="240" shape-rendering="crispEdges" role="img" aria-label="QR code for your authenticator app"><rect width="${t}" height="${t}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

module.exports = ({ page, h1, esc, hidden, verifyCsrf, limiter, token, safeEq, A = "/admin", SESSION_MS, PENDING_MS, audit, siteName = () => "VibePress", postCount = () => 0, loginUrl = () => A + "/login", express = require("express") }) => {
  const DUMMY = bcrypt.hashSync("not-a-real-password", +process.env.VP_BCRYPT_ROUNDS || 12);
  const fails = new Map();                                               // user id -> { n, first }: wrong second-step codes across sessions
  const failState = id => { const f = fails.get(id), now = Date.now(); if (f && now - f.first > FAIL_WINDOW) { fails.delete(id); return { n: 0 }; } return f || { n: 0 }; };
  const addFail = id => { const f = failState(id); const o = { n: f.n + 1, first: f.first || Date.now() }; fails.set(id, o); return o.n; };

  /* ---------- email texts (plain text; the link is the only thing a person needs) ---------- */
  const linkBase = () => String(loginUrl()).replace(/\/login\/?$/, "");
  const utc = ms => new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const who = u => String(u.name || u.username).replace(/[\u0000-\u001f<>]/g, " ").slice(0, 60);
  const mailInvite = (u, secret) => mailer.toUser("invite", u.email, `Set up your sign-in on ${siteName()}`,
    `Hello ${who(u)},\n\nAn account was made for you on ${siteName()} (${roles.ROLE_NAMES[u.role] || u.role}). Your user name is: ${u.username}\n\nTo finish, open this link, choose your own password and link your authenticator app:\n\n${linkBase()}/invite/${secret}\n\nThe link works until ${utc(u.invite)} and stops working as soon as your setup is finished. Nobody else knows your password: it is not sent by email.\n\nIf you were not expecting this, ignore this email. Nothing happens until the link is opened.\n`);
  const mailReset = (u, secret) => mailer.toUser("reset", u.email, `Reset your password on ${siteName()}`,
    `Hello ${who(u)},\n\nSomeone asked to reset the password of the account "${u.username}" on ${siteName()}.\n\nTo choose a new password, open this link within one hour (it works once):\n\n${linkBase()}/reset/${secret}\n\nYour authenticator app is still needed to sign in. If you did not ask for this, ignore this email: your password has not changed.\n`);
  const mailNotice = (u, what, to) => { if (!(to || u.email) || !mailer.canSend()) return; mailer.toUser("notice", to || u.email, `${what} on ${siteName()}`,
    `Hello ${who(u)},\n\n${what} for the account "${u.username}" on ${siteName()} at ${utc(Date.now())}.\n\nIf this was you, nothing more is needed. If it was not, tell an administrator right away.\n`).catch(() => {}); };
  const cooldown = new Map();                                              // user id -> when a reset link was last sent (one every 5 minutes)

  /* ---------- pages ---------- */
  const loginPage = (req, err) => page("Admin login", `${h1("Admin")}${err ? `<p class="err">${esc(err)}</p>` : ""}<form method="post" action="/admin/login">${hidden(req)}<label>Username<input name="username" autocomplete="username" required></label><label>Password<input type="password" name="password" autocomplete="current-password" required></label><button>Continue</button></form>${mailer.resetEnabled() ? '<p><a href="/admin/forgot">Forgot your password?</a></p>' : ""}`);
  const verifyPage = (req, err) => page("Two-step check", `${h1("Two-step check")}<p style="color:var(--muted)">Enter the 6-digit code from your authenticator app, or one of your one-time recovery codes.</p>${err ? `<p class="err">${esc(err)}</p>` : ""}<form method="post" action="/admin/verify">${hidden(req)}<label>Code<input name="code" autocomplete="one-time-code" required></label><button>Sign in</button></form>`);
  const codesPage = (req, codes, why) => page("Recovery codes", `${h1("Recovery codes")}<p>${esc(why)}</p><p class="err">Save these now. They are shown only once. Each works one time if you lose your phone.</p><div class="codes">${codes.map(c => `<div>${esc(c)}</div>`).join("")}</div><p><a class="btn" style="--c:var(--green)" href="/admin/">Continue to the dashboard</a></p>`, { head: CSS });
  const enrollPage = (req, u, info, err, intro) => page("Set up your sign-in", `${h1("Set up your sign-in")}<p>${esc(intro || `Welcome, ${u.name || u.username}. Choose your own password and link your own authenticator app (Authy, Google Authenticator, 1Password and similar).`)}</p>${err ? `<p class="err">${esc(err)}</p>` : ""}<p>1. Scan this code in the app:</p>${qrSvg(info.uri)}<p class="meta">Cannot scan? Type this key into the app:</p><p class="keybox">${esc(info.secret)}</p><p>2. Choose your password and type the 6-digit code now showing in the app:</p><form method="post" action="/admin/enroll">${hidden(req)}<label>New password (12 or more characters)<input type="password" name="password" autocomplete="new-password" required minlength="12"></label><label>Repeat the password<input type="password" name="password2" autocomplete="new-password" required minlength="12"></label><label>Code from the app<input name="code" inputmode="numeric" autocomplete="one-time-code" required></label><button>Finish setup</button></form>`, { head: CSS });

  const note = t => t ? `<p class="note">${esc(t)}</p>` : "";
  const forgotPage = (req, err, sent) => page("Forgot your password", `${h1("Forgot your password")}${!mailer.resetEnabled() ? '<p>Resetting a password by email is not set up on this site. Ask an administrator to reset your sign-in.</p>' : sent ? '<p class="note">If that user name or email address belongs to an account that has an email address, a link to choose a new password is on its way. It works for one hour.</p><p class="meta">Nothing arrived after a few minutes? Check the spam folder, or ask an administrator.</p>' : `<p style="color:var(--muted)">Type your user name or the email address on your account. We email a link to choose a new password. You still need your authenticator app (or a recovery code) to sign in afterwards.</p>${err ? `<p class="err">${esc(err)}</p>` : ""}<form method="post" action="/admin/forgot">${hidden(req)}<label>User name or email<input name="who" autocomplete="username" required maxlength="254"></label><button>Email me a link</button></form>`}<p><a href="/admin/login">Back to sign-in</a></p>`);
  const resetPage = (req, tok, u, err) => page("Choose a new password", `${h1("New password")}<p>Choose a new password for <strong>${esc(u.username)}</strong>. Every browser where you are signed in is signed out. Your authenticator app stays the same.</p>${err ? `<p class="err">${esc(err)}</p>` : ""}<form method="post" action="/admin/reset/${esc(tok)}">${hidden(req)}<label>New password (12 or more characters)<input type="password" name="password" autocomplete="new-password" required minlength="12"></label><label>Repeat the password<input type="password" name="password2" autocomplete="new-password" required minlength="12"></label><button>Save the new password</button></form>`);
  const linkBad = (what) => page("Link not valid", `${h1("Link not valid")}<p class="err">This link is not valid any more: it was already used, it has expired, or it was replaced by a newer one.</p><p>${what === "invite" ? "Ask an administrator to send your invitation again." : '<a href="/admin/forgot">Ask for a new link</a>, or ask an administrator.'}</p><p><a href="/admin/login">Back to sign-in</a></p>`);
  const invitePage = (req, tok, u) => page("Set up your sign-in", `${h1("Welcome")}<p>${esc(u.name || u.username)}, your account (${esc(roles.ROLE_NAMES[u.role] || u.role)}) is ready to set up. Next you choose your own password and link your authenticator app.</p><form method="post" action="/admin/invite/${esc(tok)}">${hidden(req)}<button>Continue</button></form>`);

  const marker = res => res.cookie("tds_admin", A, { maxAge: SESSION_MS, path: "/", sameSite: "lax", secure: process.env.NODE_ENV === "production", httpOnly: false });   // NOT a login cookie (the session is the separate httpOnly "tds_admin" session); it only holds the dashboard address so the shared header script can show a Dashboard link. It cannot sign anyone in.
  const startSession = (req, res, u) => { req.session = { ok: true, at: Date.now(), csrf: token(), uid: u.id, u: u.username, sv: u.sv || 0 }; marker(res); };

  /* ---------- sign-in ---------- */
  function mountAuth(r) {
    r.get("/login", (req, res) => res.send(loginPage(req)));
    r.post("/login", limiter, verifyCsrf, async (req, res) => {
      const db = S.load(), u = db ? S.byName(db, String(req.body.username || "").slice(0, 80)) : null;
      const good = await bcrypt.compare(String(req.body.password || "").slice(0, 200), u ? u.hash : DUMMY);
      const bad = (detail, who) => { audit.signin(req, "password", false, detail, who); return res.status(401).send(loginPage(req, "Wrong username or password.")); };
      if (u && S.isActive(u) && SA.paused(u.id)) return bad("this account is paused for 15 minutes after too many wrong passwords (a correct password is refused too)", u.username);   // same words on screen as a wrong password
      if (!u || !good) {                                                                // the typed username is never written
        if (u && S.isActive(u)) { const n = SA.pwFail(u.id), lim = SA.settings().lockAfter; if (lim > 0 && n === lim) audit.signin(req, "lockout", false, `this account is paused for 15 minutes after ${lim} wrong passwords`, u.username); }
        return bad("wrong username or password");
      }
      if (!S.isActive(u)) return bad("this account is switched off", u.username);
      if (u.enrolled === false) {
        if (u.invite && Date.now() > u.invite) return bad("the temporary password has expired; an administrator must reset it", u.username);
        req.session = { enroll: Date.now(), uid: u.id, csrf: token() };
        audit.signin(req, "password", true, "temporary password accepted; the person must now choose a password and link an authenticator", u.username);
        return res.redirect("/admin/enroll");
      }
      req.session = { pending: Date.now(), uid: u.id, csrf: token() };
      audit.signin(req, "password", true, "password accepted; waiting for the second step", u.username);
      res.redirect("/admin/verify");
    });
    r.get("/verify", (req, res) => (req.session.pending && Date.now() - req.session.pending < PENDING_MS) ? res.send(verifyPage(req)) : res.redirect("/admin/login"));
    r.post("/verify", limiter, verifyCsrf, (req, res) => {
      const s = req.session, u = s && s.uid ? S.byId(S.load(), s.uid) : null;
      if (!u || !s.pending || Date.now() - s.pending > PENDING_MS || !S.isActive(u) || u.enrolled === false) { req.session = null; return res.redirect("/admin/login"); }
      if (failState(u.id).n >= FAIL_MAX) { audit.signin(req, "lockout", false, "this account is paused for 15 minutes after too many wrong codes", u.username); req.session = { csrf: token() }; return res.status(429).send(loginPage(req, "Too many wrong codes for this account. Wait 15 minutes.")); }
      const code = String(req.body.code || "").replace(/[\s-]/g, "").toLowerCase();
      let ok = false, how = "";
      S.edit(db => {
        const x = S.byId(db, u.id); if (!x) return "gone";
        if (/^\d{6}$/.test(code)) { if (x.totp && authenticator.check(code, x.totp) && x.lastCode !== code) { x.lastCode = code; ok = true; how = "authenticator code"; } }   // a code can only be used once
        else if (/^[0-9a-f]{10}$/.test(code)) { const i = (x.recovery || []).findIndex(h => bcrypt.compareSync(code, h)); if (i >= 0) { x.recovery.splice(i, 1); ok = true; how = `recovery code used (${x.recovery.length} left)`; } }
        if (!ok) return "unchanged"; x.lastLogin = S.nowIso();
      });
      if (ok) {
        fails.delete(u.id); SA.pwClear(u.id); audit.signin(req, "success", true, how, u.username);
        startSession(req, res, u); return res.redirect("/admin/");
      }
      s.tries = (s.tries || 0) + 1; addFail(u.id);
      audit.signin(req, "code", false, "code not accepted (try " + s.tries + " of 5)", u.username);
      if (s.tries >= 5) { audit.signin(req, "lockout", false, "five wrong codes: this sign-in was cancelled", u.username); req.session = null; return res.redirect("/admin/login"); }
      res.status(401).send(verifyPage(req, "That code was not accepted."));
    });

    /* first sign-in of a new user (or after a reset): own password + own authenticator */
    const enrolling = req => { const s = req.session; if (!s || !s.enroll || Date.now() - s.enroll > ENROLL_MS) return null; const u = S.byId(S.load(), s.uid); return S.isActive(u) && u.enrolled === false && (!u.invite || Date.now() < u.invite) ? u : null; };
    const prepare = id => { let out = null; S.edit(db => { const x = S.byId(db, id); if (!x) return "gone"; const had = !!x.pendingTotp; S.secretFor(x); out = { secret: x.pendingTotp, uri: S.otpauth(x, siteName()) }; return had ? "unchanged" : null; }); return out; };
    r.get("/enroll", (req, res) => { const u = enrolling(req); if (!u) return res.redirect("/admin/login"); res.send(enrollPage(req, u, prepare(u.id))); });
    r.post("/enroll", limiter, verifyCsrf, (req, res) => {
      const u = enrolling(req); if (!u) { req.session = null; return res.redirect("/admin/login"); }
      const again = (msg, st) => res.status(st || 400).send(enrollPage(req, u, prepare(u.id), msg));
      req.session.etries = (req.session.etries || 0) + 1;
      if (req.session.etries > 10) { audit.signin(req, "enroll", false, "too many tries; setup cancelled", u.username); req.session = null; return res.redirect("/admin/login"); }
      if (String(req.body.password || "") !== String(req.body.password2 || "")) return again("The two passwords are not the same.");
      const out = S.finishEnroll(u.id, { password: String(req.body.password || ""), code: req.body.code });
      if (out.error) { audit.signin(req, "enroll", false, "setup not finished: " + out.error.slice(0, 80), u.username); return again(out.error); }
      audit.signin(req, "enroll", true, "password chosen and authenticator linked; recovery codes issued", u.username);
      startSession(req, res, out.user);
      res.send(codesPage(req, out.codes, "Your sign-in is ready."));
    });

    /* forgotten password: an emailed link (only when Admin > Email is set up and the person has an address). The reply never says whether an account matched. */
    r.get("/forgot", (req, res) => res.send(forgotPage(req)));
    r.post("/forgot", limiter, verifyCsrf, (req, res) => {
      if (!mailer.resetEnabled()) return res.send(forgotPage(req));
      const ident = String(req.body.who || "").trim().slice(0, 254), db = S.load();
      const u = db && ident ? (ident.includes("@") ? S.byEmail(db, ident) : S.byName(db, ident)) : null;
      if (u && S.isActive(u) && u.enrolled !== false && u.email && !(Date.now() - (cooldown.get(u.id) || 0) < 5 * 60 * 1000)) {
        cooldown.set(u.id, Date.now());
        const secret = S.issueToken(u.id, "reset");
        mailReset(u, secret).then(m => audit.signin(req, "reset-requested", m.ok, m.ok ? "password reset link emailed" : "the reset email could not be sent: " + String(m.error || "").slice(0, 100), u.username), () => {});
      } else if (!u) audit.signin(req, "reset-requested", false, "no account matched (nothing was sent)");
      res.send(forgotPage(req, "", true));
    });
    r.get("/reset/:token", (req, res) => { const u = S.peekToken(req.params.token, "reset"); res.status(u ? 200 : 400).send(u ? resetPage(req, req.params.token, u) : linkBad("reset")); });
    r.post("/reset/:token", limiter, verifyCsrf, (req, res) => {
      const tok = req.params.token, u = S.peekToken(tok, "reset"); if (!u) return res.status(400).send(linkBad("reset"));
      if (String(req.body.password || "") !== String(req.body.password2 || "")) return res.status(400).send(resetPage(req, tok, u, "The two passwords are not the same."));
      const out = S.resetPasswordByToken(tok, String(req.body.password || ""));
      if (out.error) return res.status(400).send(resetPage(req, tok, u, out.error));
      audit.signin(req, "reset-done", true, "new password chosen from an emailed link; other sessions ended; the authenticator was not changed", out.user.username);
      mailNotice(out.user, "The password was changed");
      req.session = { csrf: token() };
      res.send(page("Password changed", `${h1("Password changed")}<p class="note">Your new password is saved. Sign in with it and your authenticator app.</p><p><a class="btn" style="--c:var(--green)" href="/admin/login">Go to sign-in</a></p>`));
    });
    /* the invitation link: opening it starts the normal first-time setup (own password, own authenticator) */
    r.get("/invite/:token", (req, res) => { const u = S.peekToken(req.params.token, "invite"); res.status(u ? 200 : 400).send(u ? invitePage(req, req.params.token, u) : linkBad("invite")); });
    r.post("/invite/:token", limiter, verifyCsrf, (req, res) => {
      const u = S.peekToken(req.params.token, "invite"); if (!u) return res.status(400).send(linkBad("invite"));
      req.session = { enroll: Date.now(), uid: u.id, csrf: token() };
      audit.signin(req, "invite", true, "invitation link opened; the person must now choose a password and link an authenticator", u.username);
      res.redirect("/admin/enroll");
    });

    r.post("/logout", verifyCsrf, (req, res) => {
      const u = S.sessionUser(req.session, SESSION_MS);
      if (u) audit.log({ user: u.username, cat: "signin", action: "signin.logout", ok: true });
      req.session = null; res.clearCookie("tds_admin", { path: "/" }); res.redirect("/admin/login");
    });
  }

  /* ---------- the check every admin request passes ---------- */
  const requireAuth = (req, res, next) => {
    const u = S.sessionUser(req.session, SESSION_MS);
    if (!u) { if (req.session && req.session.ok) req.session = null; return res.redirect("/admin/login"); }
    req.user = S.pub(u); next();
  };
  const gate = (req, res, next) => requireAuth(req, res, () => {
    if (roles.canDo(req.user.role, req.method, req.path)) return next();
    const cap = roles.capFor(req.method, req.path), shown = String(req.originalUrl || "").split("?")[0].replace(A, "").slice(0, 80);
    const detail = `role ${req.user.role} may not do this (needs ${cap === "admin_only" ? "administrator" : cap})`;
    res.locals.audit = { target: shown, detail };                          // a refused change is logged by the audit capture (it only sees changes)
    if (req.method === "GET" || req.method === "HEAD") audit.log({ user: req.user.username, cat: "users", action: "access.denied", ok: false, target: shown, detail });
    res.status(403).send(page("Not allowed", `${h1("Not allowed")}<p class="err">Your role (${esc(roles.ROLE_NAMES[req.user.role] || req.user.role)}) cannot do this. Ask an administrator if you need it.</p><p><a href="/admin/">Back to the dashboard</a></p>`));
  });

  /* ---------- Admin > Users (administrators) ---------- */
  const admin = express.Router();
  const when = iso => iso ? String(iso).slice(0, 16).replace("T", " ") + " UTC" : "never";
  const statusOf = u => !S.isActive(u) ? "Switched off" : u.enrolled === false ? (u.invite && Date.now() > u.invite ? "Temporary password expired" : "Waiting for first sign-in") : "Active";
  const roleSel = (name, cur, dis) => `<select name="${name}" aria-label="Role"${dis ? " disabled" : ""}>${roles.ROLES.map(r => `<option value="${r}"${r === cur ? " selected" : ""}>${esc(roles.ROLE_NAMES[r])}</option>`).join("")}</select>`;
  const alertsForm = req => { const a = SA.settings(), m = mailer.canSend();
    return `<h2>Sign-in alerts and pause</h2><form method="post" action="/admin/users/alerts">${hidden(req)}
<label style="display:flex;gap:.5rem;align-items:center;font-weight:600"><input type="checkbox" name="on" value="1"${a.on ? " checked" : ""} style="width:auto"> Tell administrators (and the person) about sign-in problems</label>
<label>Pause an account after this many wrong passwords in 15 minutes (3 to 100, or 0 for never)<input type="number" name="lockAfter" min="0" max="100" value="${esc(a.lockAfter)}"></label>
<label>Alert when this many wrong passwords come from one address in 15 minutes (3 to 1000)<input type="number" name="addrFails" min="3" max="1000" value="${esc(a.addrFails)}"></label>
<label style="display:flex;gap:.5rem;align-items:center;font-weight:400"><input type="checkbox" name="newAddress" value="1"${a.newAddress ? " checked" : ""} style="width:auto"> Alert when someone signs in from an address that account has not used before</label>
<button>Save</button></form>
<p class="meta">${m ? "Alerts are emailed to the person's own address (if they have one) and to the administrators." : 'Email is not set up, so alerts only go to the <a href="/admin/audit/">audit log</a> and the dashboard. <a href="/admin/email/">Set up email</a> to get them by mail.'} A pause lasts 15 minutes and also refuses a correct password, with the same message as a wrong one. It stops a guessing attack; it also means someone can keep a real person out for 15 minutes at a time, never longer. Addresses are the masked ones of the audit log.</p>`; };
  const listView = (req, msg, kind) => {
    const db = S.load() || { users: [] }, canMail = mailer.canSend();
    const rows = db.users.map(u => { const me = u.id === req.user.id, n = postCount(u.id);
      return `<div class="urow"><strong>${esc(u.name || u.username)}</strong> <span class="meta">@${esc(u.username)}${me ? " (you)" : ""}</span> <span class="badge" style="background:${S.isActive(u) ? (u.enrolled === false ? "var(--orange)" : "var(--green)") : "var(--red)"}">${esc(statusOf(u))}</span>
<div class="meta">${esc(roles.ROLE_NAMES[u.role] || u.role)}${u.email ? " · " + esc(u.email) : " · no email address"} · last sign-in ${esc(when(u.lastLogin))} · ${n} post${n === 1 ? "" : "s"}${u.enrolled === false && u.invite ? " · temporary password works until " + esc(when(new Date(u.invite).toISOString())) : ""}</div>
<form method="post" action="/admin/users/save">${hidden(req)}<input type="hidden" name="id" value="${esc(u.id)}"><input name="name" value="${esc(u.name || u.username)}" maxlength="60" aria-label="Display name"><input type="email" name="email" value="${esc(u.email || "")}" maxlength="254" placeholder="Email (optional)" aria-label="Email address">${roleSel("role", u.role, me)}<button>Save</button></form>
${me ? "" : `<form method="post" action="/admin/users/active">${hidden(req)}<input type="hidden" name="id" value="${esc(u.id)}"><input type="hidden" name="active" value="${S.isActive(u) ? "0" : "1"}"><button>${S.isActive(u) ? "Switch off" : "Switch on"}</button></form><form method="post" action="/admin/users/reset">${hidden(req)}<input type="hidden" name="id" value="${esc(u.id)}"><button>Reset sign-in</button></form>${u.email && canMail ? `${u.enrolled === false ? `<form method="post" action="/admin/users/invite">${hidden(req)}<input type="hidden" name="id" value="${esc(u.id)}"><button>Email the invitation again</button></form>` : ""}<form method="post" action="/admin/users/reset">${hidden(req)}<input type="hidden" name="id" value="${esc(u.id)}"><input type="hidden" name="mail" value="1"><button>Reset sign-in and email a link</button></form>` : ""}<a href="/admin/users/delete/${esc(u.id)}">Delete</a>`}</div>`; }).join("");
    return page("Users", `${h1("Users")}${msg ? `<p class="${kind === "ok" ? "note" : "err"}">${esc(msg)}</p>` : ""}<p><a href="/admin/">&larr; Dashboard</a></p>${rows}
${alertsForm(req)}<h2>Add a user</h2><form method="post" action="/admin/users/add">${hidden(req)}<label>User name<input name="username" required minlength="3" maxlength="32" autocomplete="off"></label><label>Display name (optional)<input name="name" maxlength="60" autocomplete="off"></label><label>Email address (optional)<input type="email" name="email" maxlength="254" autocomplete="off"></label>${canMail ? '<label style="display:flex;gap:.5rem;align-items:center;font-weight:400"><input type="checkbox" name="sendmail" value="1" checked style="width:auto"> Email them a link to set up their sign-in (needs the email address)</label>' : ""}<label>Role ${roleSel("role", "author")}</label><button>Create user</button></form>
<p class="meta">${canMail ? "With an email address and the box ticked, the person gets a link by email and no password is shown. Otherwise" : "A temporary password is made and shown once (to send invitations by email, set up <a href=\"/admin/email/\">Admin &gt; Email</a>). Otherwise"} a temporary password is made and shown once. At the first sign-in the person chooses their own password and links their own authenticator, so nobody else ever knows them. The temporary password and the emailed link stop working after 7 days.</p>
<h2>What each role may do</h2>${roles.ROLES.map(x => `<p><strong>${esc(roles.ROLE_NAMES[x])}:</strong> ${esc(roles.ROLE_NOTES[x])}</p>`).join("")}${roles.tableHtml(esc)}`, { head: CSS });
  };
  const sentView = (req, out, what) => page("Invitation sent", `${h1("Email sent")}<p>${esc(what)} <strong>${esc(out.user.name || out.user.username)}</strong> (@${esc(out.user.username)}, ${esc(roles.ROLE_NAMES[out.user.role])}).</p><p class="note">A link was emailed to ${esc(mailer.mask(out.user.email))}. It works until ${esc(when(new Date(out.user.invite).toISOString()))}. No password was made visible to anyone: at the first sign-in the person chooses their own and links their own authenticator.</p><p><a href="/admin/users/">&larr; Back to the users</a></p>`, { head: CSS });
  const tempView = (req, out, what, extra) => page("Temporary password", `${h1("Temporary password")}${extra ? `<p class="err">${esc(extra)}</p>` : ""}<p>${esc(what)} <strong>${esc(out.user.name || out.user.username)}</strong> (@${esc(out.user.username)}, ${esc(roles.ROLE_NAMES[out.user.role])}).</p><p class="err">Give the person this password and the sign-in address. It is shown only once and is not stored anywhere you can read it again.</p><p class="keybox">${esc(out.temp)}</p><p>Sign-in address: <code>${esc(loginUrl())}</code></p><p class="meta">It works until ${esc(when(new Date(out.user.invite).toISOString()))}. At the first sign-in they choose their own password and link their own authenticator.</p><p><a href="/admin/users/">&larr; Back to the users</a></p>`, { head: CSS });
  const self = (req, id) => id === req.user.id;
  admin.get("/", (req, res) => res.send(listView(req, req.query.m ? String(req.query.m).slice(0, 120) : "", "ok")));
  /* send the invitation link of a person who has not finished setup; { ok } or { ok:false, error } */
  const emailInvite = async u => { const secret = S.issueToken(u.id, "invite"); if (!secret) return { ok: false, error: "This person cannot be invited." }; return mailInvite(S.byId(S.load(), u.id), secret); };
  admin.post("/add", verifyCsrf, async (req, res) => {
    try {
      const out = S.addUser({ username: req.body.username, name: req.body.name, role: String(req.body.role || ""), by: req.user.username, email: req.body.email });
      if (out.error) return res.status(400).send(listView(req, out.error));
      if (req.body.sendmail === "1" && out.user.email && mailer.canSend()) {
        const m = await emailInvite(out.user);
        if (m.ok) { res.locals.audit = { target: out.user.username, detail: `new ${out.user.role}; invitation emailed (no password shown)` }; return res.send(sentView(req, { user: S.byId(S.load(), out.user.id) }, "Created")); }
        res.locals.audit = { target: out.user.username, detail: `new ${out.user.role}; the invitation email failed, temporary password shown once` };
        return res.send(tempView(req, out, "Created", "The invitation email could not be sent (" + (m.error || "unknown error") + "). Give the person this password instead, or use \"Email the invitation again\" later."));
      }
      res.locals.audit = { target: out.user.username, detail: `new ${out.user.role}; temporary password shown once` };
      res.send(tempView(req, out, "Created"));
    } catch { res.status(500).send(listView(req, "Something went wrong. The user list shows what was saved.")); }
  });
  admin.post("/invite", verifyCsrf, async (req, res) => {
    try {
      const u = S.byId(S.load(), String(req.body.id || ""));
      if (!u || u.enrolled !== false || !u.email) return res.status(400).send(listView(req, "That person has finished setup or has no email address."));
      if (!mailer.canSend()) return res.status(400).send(listView(req, "Email is not set up (Admin > Email)."));
      S.edit(db => { const x = S.byId(db, u.id); x.invite = Date.now() + S.INVITE_MS; });         // a fresh week
      const m = await emailInvite(u);
      res.locals.audit = { target: u.username, detail: m.ok ? "invitation emailed again" : "the invitation email failed" };
      if (!m.ok) return res.status(502).send(listView(req, "The email could not be sent: " + (m.error || "unknown error") + (m.hint ? " " + m.hint : "")));
      res.redirect("/admin/users/?m=" + encodeURIComponent("Invitation sent to " + mailer.mask(u.email) + "."));
    } catch { res.status(500).send(listView(req, "Something went wrong.")); }
  });
  admin.post("/save", verifyCsrf, (req, res) => {
    const id = String(req.body.id || ""), name = String(req.body.name || "").trim(), role = String(req.body.role || ""); let who = "", note = "";
    const err = S.edit(db => {
      const u = S.byId(db, id); if (!u) return "No such user.";
      const ne = S.checkName(name); if (ne) return ne;
      if (!roles.isRole(role)) return "Choose a role.";
      if (role !== u.role) { if (self(req, id)) return "You cannot change your own role. Ask another administrator."; const g = S.lastAdminGuard(db, id, { role }); if (g) return g; note = `role ${u.role} -> ${role}`; u.role = role; }
      if (name !== (u.name || u.username)) { note += (note ? "; " : "") + "display name changed"; u.name = name; }
      if (Object.prototype.hasOwnProperty.call(req.body, "email")) {            // a form without the field (an older page) leaves the address alone
        const em = String(req.body.email || "").trim(), ee = S.checkEmail(em, db, id); if (ee) return ee;
        if (em !== (u.email || "")) { note += (note ? "; " : "") + (em ? "email address changed" : "email address removed"); if (em) u.email = em; else delete u.email; if (u.tokens) u.tokens = {}; }
      }
      who = u.username;
    });
    if (err) return res.status(400).send(listView(req, err));
    res.locals.audit = { target: who, detail: note || "nothing changed" };
    res.redirect("/admin/users/?m=" + encodeURIComponent("Saved."));
  });
  admin.post("/alerts", verifyCsrf, (req, res) => {
    const c = SA.check(req.body); if (c.error) return res.status(400).send(listView(req, c.error));
    const was = SA.settings(); SA.save(c.value);
    res.locals.audit = { target: "sign-in alerts", detail: `on=${c.value.on}, pause after ${c.value.lockAfter}, address limit ${c.value.addrFails}, new address ${c.value.newAddress}; was on=${was.on}, pause ${was.lockAfter}`.slice(0, 230) };
    res.redirect("/admin/users/?m=" + encodeURIComponent("Saved."));
  });
  admin.post("/active", verifyCsrf, (req, res) => {
    const id = String(req.body.id || ""), on = req.body.active === "1"; let who = "";
    const err = S.edit(db => {
      const u = S.byId(db, id); if (!u) return "No such user.";
      if (self(req, id)) return "You cannot switch yourself off.";
      const g = S.lastAdminGuard(db, id, { active: on }); if (g) return g;
      u.active = on; u.sv = (u.sv || 0) + 1; who = u.username;           // switching off ends every sign-in of theirs at once
    });
    if (err) return res.status(400).send(listView(req, err));
    res.locals.audit = { target: who, detail: on ? "switched on" : "switched off; sessions ended" };
    res.redirect("/admin/users/?m=" + encodeURIComponent(on ? "Switched on." : "Switched off. Their sessions have ended."));
  });
  admin.post("/reset", verifyCsrf, async (req, res) => {
    try {
      const id = String(req.body.id || "");
      if (self(req, id)) return res.status(400).send(listView(req, "You cannot reset your own sign-in here. Use My account."));
      const out = S.resetUser(id, req.user.username);
      if (out.error) return res.status(400).send(listView(req, out.error));
      const base = "sign-in reset: password, authenticator and recovery codes replaced; sessions ended";
      if (req.body.mail === "1" && out.user.email && mailer.canSend()) {
        const m = await emailInvite(out.user);
        if (m.ok) { res.locals.audit = { target: out.user.username, detail: base + "; setup link emailed (no password shown)" }; return res.send(sentView(req, { user: S.byId(S.load(), out.user.id) }, "Sign-in reset for")); }
        res.locals.audit = { target: out.user.username, detail: base + "; the email failed, temporary password shown once" };
        return res.send(tempView(req, out, "Sign-in reset for", "The email could not be sent (" + (m.error || "unknown error") + "). Give the person this password instead."));
      }
      res.locals.audit = { target: out.user.username, detail: base };
      res.send(tempView(req, out, "Sign-in reset for"));
    } catch { res.status(500).send(listView(req, "Something went wrong.")); }
  });
  admin.get("/delete/:id", (req, res) => {
    const u = S.byId(S.load(), req.params.id); if (!u || self(req, u.id)) return res.redirect("/admin/users/");
    const n = postCount(u.id);
    res.send(page("Delete user", `${h1("Delete this user?")}<p><strong>${esc(u.name || u.username)}</strong> (@${esc(u.username)}, ${esc(roles.ROLE_NAMES[u.role])})</p><p>They can no longer sign in. ${n ? `Their ${n} post${n === 1 ? "" : "s"} stay${n === 1 ? "s" : ""} on the site; only an editor or administrator can edit ${n === 1 ? "it" : "them"} afterwards.` : ""} You can switch a person off instead and keep the account.</p><form method="post" action="/admin/users/delete">${hidden(req)}<input type="hidden" name="id" value="${esc(u.id)}"><button class="danger">Yes, delete the user</button></form><p><a href="/admin/users/">Cancel</a></p>`, { head: CSS }));
  });
  admin.post("/delete", verifyCsrf, (req, res) => {
    const id = String(req.body.id || ""); let who = "";
    const err = S.edit(db => {
      const u = S.byId(db, id); if (!u) return "No such user.";
      if (self(req, id)) return "You cannot delete yourself.";
      const g = S.lastAdminGuard(db, id, { deleted: true }); if (g) return g;
      who = u.username; db.users = db.users.filter(x => x.id !== id);
    });
    if (err) return res.status(400).send(listView(req, err));
    res.locals.audit = { target: who, detail: "user deleted; their posts stay" };
    res.redirect("/admin/users/?m=" + encodeURIComponent("User deleted."));
  });

  /* ---------- Admin > My account (everyone) ---------- */
  const account = express.Router();
  /* 0.28.0: a public author profile (its own name and address, never the sign-in name); shown on the site only when ticked */
  const profileForm = (req, u) => {
    if (!u || !u.id) return '<p class="meta">This sign-in has no personal account, so it has no profile.</p>';
    const a = authors.own(u.id), ups = store.read("uploads.json", []).filter(x => x && /^[0-9a-f]{16}\.(jpg|png|webp|gif)$/.test(String(x.name))).slice(-300).reverse(), have = new Set(ups.map(x => "/uploads/" + x.name));
    const photo = `<option value="">(no picture)</option>` + (a.photo && !have.has(a.photo) ? `<option value="${esc(a.photo)}" selected>${esc(a.photo)}</option>` : "") + ups.map(x => `<option value="/uploads/${esc(x.name)}"${"/uploads/" + x.name === a.photo ? " selected" : ""}>${esc(x.alt || x.name)}</option>`).join("");
    const L = [0, 1, 2, 3].map(i => { const l = a.links[i] || { label: "", url: "" }; return `<div style="display:flex;gap:.5rem;flex-wrap:wrap"><input name="link${i + 1}_label" aria-label="Link ${i + 1} label" maxlength="30" placeholder="Link ${i + 1} label" value="${esc(l.label)}" style="flex:1 1 9rem"><input name="link${i + 1}_url" aria-label="Link ${i + 1} address" maxlength="200" placeholder="https://..." value="${esc(l.url)}" style="flex:3 1 14rem"></div>`; }).join("");
    return `<p class="meta">Your profile is public only if you tick the box below. Your sign-in name is never shown. Your posts then say "By ${esc(a.name || "your public name")}" and link to your author page${a.handle ? ` (<a href="${esc(a.url)}">${esc(a.url)}</a>)` : ""}.</p>
<form method="post" action="/admin/account/profile">${hidden(req)}
<label style="display:flex;gap:.5rem;align-items:center;font-weight:400"><input type="checkbox" name="show" value="1" style="width:auto"${a.show ? " checked" : ""}> Show my profile on the site</label>
<label>Public name<input name="name" maxlength="60" value="${esc(a.name)}"></label>
<label>Public address name <span class="meta">(3 to 30 letters, numbers or dashes; becomes /blog/author/&hellip;; cannot be a sign-in user name)</span><input name="handle" maxlength="30" value="${esc(a.handle)}" autocapitalize="none" spellcheck="false"></label>
<label>Short bio <span class="meta">(plain text, up to 400 characters)</span><textarea name="bio" rows="3" maxlength="400">${esc(a.bio)}</textarea></label>
<label>Picture<select name="photo">${photo}</select></label>
<fieldset style="border:0;padding:0;display:grid;gap:.4rem"><legend class="meta">Links (up to 4, https:// only)</legend>${L}</fieldset>
<button>Save my profile</button></form>`;
  };
  const accountView = (req, msg, kind) => {
    const u = S.byId(S.load(), req.user.id) || {}, left = (u.recovery || []).length;
    return page("My account", `${h1("My account")}${msg ? `<p class="${kind === "ok" ? "note" : "err"}">${esc(msg)}</p>` : ""}<p><a href="/admin/">&larr; Dashboard</a></p>
<p><strong>${esc(u.name || u.username)}</strong> (@${esc(u.username)}) · ${esc(roles.ROLE_NAMES[u.role] || u.role)}<br><span class="meta">Password last changed ${esc(when(u.passwordChanged))} · ${left} recovery code${left === 1 ? "" : "s"} left</span></p>
<h2>My language</h2>${langForm(req, u)}
<h2>My public profile</h2>${profileForm(req, u)}
<h2>My email address</h2><p class="meta">${u.email ? "On file: " + esc(u.email) : "None on file."} Used only to send you a password reset link and notices about your account${mailer.canSend() ? "" : " (the site has no email set up yet, so nothing is sent now)"}.</p><form method="post" action="/admin/account/email">${hidden(req)}<label>Email address (leave empty to remove)<input type="email" name="email" value="${esc(u.email || "")}" maxlength="254" autocomplete="email"></label><label>Current password<input type="password" name="current" autocomplete="current-password" required></label><button>Save email address</button></form>
<h2>Change my password</h2><form method="post" action="/admin/account/password">${hidden(req)}<label>Current password<input type="password" name="current" autocomplete="current-password" required></label><label>New password (12 or more characters)<input type="password" name="password" autocomplete="new-password" required minlength="12"></label><label>Repeat the new password<input type="password" name="password2" autocomplete="new-password" required minlength="12"></label><button>Change password</button></form><p class="meta">Every other browser you are signed in on is signed out.</p>
<h2>New recovery codes</h2><form method="post" action="/admin/account/recovery">${hidden(req)}<label>Current password<input type="password" name="current" autocomplete="current-password" required></label><button>Make 8 new codes</button></form><p class="meta">The old codes stop working.</p>
<h2>New authenticator</h2><p>Got a new phone? <a href="/admin/account/authenticator">Link a new authenticator</a>.</p>`, { head: CSS });
  };
  const langForm = (req, u) => {                                       // the language this person sees the admin in (0.22.0)
    const have = i18n.available(), cur = i18n.normalize(u.lang) || "", opt = (v, l) => `<option value="${esc(v)}"${cur === v ? " selected" : ""}>${esc(l)}</option>`;
    return `<form method="post" action="/admin/account/language">${hidden(req)}<label>Admin language<select name="lang">${opt("", "Use the site's default (" + i18n.info(i18n.config().adminDefault).native + ")")}${opt("en", "English")}${have.map(c => opt(c, i18n.info(c).native + (i18n.stats(c).pct < 100 ? " (" + i18n.stats(c).pct + "% translated)" : ""))).join("")}</select></label><button>Save language</button></form><p class="meta">Only the admin screens change. Text that has no translation yet stays in English. Your posts and pages keep the language you gave them.</p>`;
  };
  const passOk = (u, pw) => !!u && bcrypt.compareSync(String(pw || "").slice(0, 200), u.hash);
  const reauth = (req, res, why) => { audit.log({ user: req.user.username, cat: "users", action: "account." + why, ok: false, detail: "current password not correct" }); return res.status(400).send(accountView(req, "The current password was not correct.")); };
  account.get("/", (req, res) => res.send(accountView(req, req.query.m ? String(req.query.m).slice(0, 120) : "", "ok")));
  account.post("/password", limiter, verifyCsrf, (req, res) => {
    const me = S.byId(S.load(), req.user.id);
    if (!passOk(me, req.body.current)) return reauth(req, res, "password");
    if (String(req.body.password || "") !== String(req.body.password2 || "")) return res.status(400).send(accountView(req, "The two new passwords are not the same."));
    const pe = S.checkPassword(req.body.password, me.username); if (pe) return res.status(400).send(accountView(req, pe));
    if (passOk(me, req.body.password)) return res.status(400).send(accountView(req, "Choose a password you have not used just now."));
    let sv = 0; S.edit(db => { const u = S.byId(db, me.id); u.hash = S.hashPw(req.body.password); u.sv = (u.sv || 0) + 1; u.passwordChanged = S.nowIso(); sv = u.sv; });
    req.session.sv = sv;                                                  // this browser stays signed in; every other session of this person ends
    res.locals.audit = { target: me.username, detail: "own password changed; other sessions ended" };
    mailNotice(me, "The password was changed");
    res.redirect("/admin/account/?m=" + encodeURIComponent("Password changed. Other browsers were signed out."));
  });
  account.post("/language", verifyCsrf, (req, res) => {
    const me = S.byId(S.load(), req.user.id), want = String(req.body.lang || "").trim(), c = want ? i18n.normalize(want) : "";
    if (want && (!c || (c !== "en" && !i18n.available().includes(c)))) return res.status(400).send(accountView(req, "That language is not installed."));
    S.edit(db => { const u = S.byId(db, me.id); if (c) u.lang = c; else delete u.lang; });
    res.locals.audit = { target: me.username, detail: c ? "own admin language set to " + c : "own admin language reset to the site default" };
    res.redirect("/admin/account/?m=" + encodeURIComponent(c ? "Language saved." : "Language reset."));
  });
  account.post("/profile", limiter, verifyCsrf, (req, res) => {
    const r = authors.save(req.user.id, req.body || {});
    if (!r.ok) return res.status(400).send(accountView(req, r.error));
    res.locals.audit = { target: req.user.username || String(req.user.id), detail: "own public profile saved" };
    res.redirect("/admin/account/?m=" + encodeURIComponent("Profile saved."));
  });
  account.post("/email", limiter, verifyCsrf, (req, res) => {
    const me = S.byId(S.load(), req.user.id);
    if (!passOk(me, req.body.current)) return reauth(req, res, "email");
    const em = String(req.body.email || "").trim(), old = me.email || ""; let bad = "";
    S.edit(db => { const u = S.byId(db, me.id); bad = S.checkEmail(em, db, me.id); if (bad) return bad; if (em) u.email = em; else delete u.email; u.tokens = {}; });
    if (bad) return res.status(400).send(accountView(req, bad));
    if (old && old.toLowerCase() !== em.toLowerCase()) mailNotice(me, "The email address was changed", old);       // the previous address is told, in case the account was taken over
    res.locals.audit = { target: me.username, detail: em ? (old ? "own email address changed" : "own email address added") : "own email address removed" };
    res.redirect("/admin/account/?m=" + encodeURIComponent(em ? "Email address saved." : "Email address removed."));
  });
  account.post("/recovery", limiter, verifyCsrf, (req, res) => {
    const me = S.byId(S.load(), req.user.id);
    if (!passOk(me, req.body.current)) return reauth(req, res, "recovery");
    const rc = S.newRecovery(); S.edit(db => { S.byId(db, me.id).recovery = rc.hashes; });
    res.locals.audit = { target: me.username, detail: "new recovery codes made; the old ones stopped working" };
    res.send(codesPage(req, rc.codes, "Your new recovery codes."));
  });
  const authPage = (req, u, info, err) => page("New authenticator", `${h1("New authenticator")}${err ? `<p class="err">${esc(err)}</p>` : ""}<p>1. Scan this code in the app:</p>${qrSvg(info.uri)}<p class="meta">Cannot scan? Type this key into the app:</p><p class="keybox">${esc(info.secret)}</p><p>2. Type your current password and the 6-digit code now showing in the app:</p><form method="post" action="/admin/account/authenticator">${hidden(req)}<label>Current password<input type="password" name="current" autocomplete="current-password" required></label><label>Code from the new app<input name="code" inputmode="numeric" autocomplete="one-time-code" required></label><button>Switch to this authenticator</button></form><p class="meta">Until you finish this, your old authenticator keeps working. Other browsers you are signed in on are signed out when you finish.</p><p><a href="/admin/account/">Cancel</a></p>`, { head: CSS });
  const freshSecret = id => { let out = null; S.edit(db => { const x = S.byId(db, id); x.pendingTotp = authenticator.generateSecret(); out = { secret: x.pendingTotp, uri: S.otpauth(x, siteName()) }; }); return out; };
  account.get("/authenticator", (req, res) => res.send(authPage(req, null, freshSecret(req.user.id))));
  account.post("/authenticator", limiter, verifyCsrf, (req, res) => {
    const me = S.byId(S.load(), req.user.id), code = String(req.body.code || "").replace(/\s/g, "");
    if (!passOk(me, req.body.current)) return reauth(req, res, "authenticator");
    if (!me.pendingTotp) return res.redirect("/admin/account/authenticator");
    if (!/^\d{6}$/.test(code) || !authenticator.check(code, me.pendingTotp)) return res.status(400).send(authPage(req, null, { secret: me.pendingTotp, uri: S.otpauth(me, siteName()) }, "That code was not accepted. Check the clock on your phone and try the next code."));
    let sv = 0; S.edit(db => { const u = S.byId(db, me.id); u.totp = u.pendingTotp; u.pendingTotp = ""; u.lastCode = code; u.sv = (u.sv || 0) + 1; sv = u.sv; });
    req.session.sv = sv;
    res.locals.audit = { target: me.username, detail: "own authenticator replaced; other sessions ended" };
    res.redirect("/admin/account/?m=" + encodeURIComponent("Authenticator replaced. Other browsers were signed out."));
  });

  /* ---------- start-up ---------- */
  function start() {                                                     // reading the file converts an old single-admin file; say so in the audit log
    S.load();
    const m = S.takeMigration();
    if (m) audit.log({ user: "system", cat: "users", action: "users.migrate", ok: true, target: m.username, detail: "admin.json converted: this person is the first administrator (old file kept as admin.json.v1)" });
  }
  return { mountAuth, requireAuth, gate, admin, account, start, qrSvg };
};
module.exports.qrSvg = qrSvg;

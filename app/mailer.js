/* Outgoing email. Three kinds, all through one SMTP connection that the owner sets up:
     1. to the site owner only, for plugins that have the mail:owner permission ("a comment is waiting") and for VibePress itself (a failed off-site backup)  -> toOwner()
     2. to one person who has an account, for the sign-in links (invitation, password reset) and notices (password changed)                           -> toUser()
     3. the test message on Admin > Email                                                                                                              -> test()
   Where the settings come from (first match wins):
     a. Admin > Email, when it is switched on: data/email.json (host, port, security, user name, sender, owner address; no secret) and the password,
        sealed in data/email-secrets.json (email-secrets.js). Neither the password nor the log is ever in a backup.
     b. .env, as before:  SMTP_URL=smtps://user:password@mail.example.com:465 (or smtp://... for port 587), NOTIFY_EMAIL=you@example.com, MAIL_FROM="My site <noreply@example.com>"
   Rules: a plugin cannot choose the address, add headers or attach anything; subject and text are cleaned; each plugin may send 6 an hour at most; one address
   receives at most 5 sign-in mails an hour and the whole site 60; a mail address is never written to the log in full; the log never holds a message body. */
const store = require("./store"), onet = require("./offsite-net"), net = require("net");

const SETTINGS = "email.json", LOG = "email-log.json", LOG_MAX = 100;
const DEFAULTS = { enabled: false, host: "", port: 587, security: "starttls", username: "", fromName: "", fromAddress: "", notify: "", selfSigned: false, allowReset: true };
const SECURITY = { starttls: "STARTTLS (usually port 587)", tls: "SSL/TLS from the start (usually port 465)", none: "None (only for a mail server on this machine or your own network)" };
const TIMEOUTS = { connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 12000 };

const okAddress = a => typeof a === "string" && a.length <= 254 && /^[^\s<>"',;()\[\]\\]+@[^\s<>"',;()\[\]\\@]+\.[^\s<>"',;()\[\]\\@]+$/.test(a);
const clip = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const cleanText = (s, n) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").slice(0, n);
const mask = a => { a = String(a || ""); const i = a.lastIndexOf("@"); return i < 1 ? "" : a[0] + "***" + a.slice(i); };

const settings = () => Object.assign({}, DEFAULTS, store.read(SETTINGS, {}));
let secretsMod = null; const secrets = () => secretsMod || (secretsMod = require("./email-secrets"));

/* The sender line: a display name (letters, no quotes or angle brackets) and the address. */
const fromLine = (name, addr) => { name = clip(name, 60).replace(/["<>\\]/g, ""); return name ? `"${name}" <${addr}>` : addr; };
const addrOf = line => { const m = /<([^<>]+)>\s*$/.exec(String(line || "")); return (m ? m[1] : String(line || "")).trim(); };

/* effective(): what would be used right now. */
function effective() {
  const s = settings();
  if (s.enabled && s.host) {
    const pw = secrets().read(), addr = s.fromAddress || s.notify;
    return { source: "admin", s, password: pw.ok ? (pw.values.smtpPassword || "") : "", passwordProblem: pw.ok ? "" : pw.problem, to: String(s.notify || "").trim(), fromAddress: addr, from: addr ? fromLine(s.fromName, addr) : "" };
  }
  const url = process.env.SMTP_URL || "", to = String(process.env.NOTIFY_EMAIL || "").trim(), line = process.env.MAIL_FROM || to;
  if (url) return { source: "env", url, to, fromAddress: addrOf(line), from: line };
  return { source: "none", to, fromAddress: "", from: "" };
}
const canSendWith = e => e.source !== "none" && okAddress(e.fromAddress || e.to);
exports.canSend = () => canSendWith(effective());                          // a mail server is set up and there is a sender address
exports.configured = () => { const e = effective(); return e.source !== "none" && okAddress(e.to); };   // ... and the owner's own address is known (mail to the owner)
exports.resetEnabled = () => { const e = effective(); return canSendWith(e) && (e.source === "env" || e.s.allowReset !== false); };
exports.settings = settings; exports.DEFAULTS = DEFAULTS; exports.SECURITY = SECURITY; exports.okAddress = okAddress; exports.mask = mask; exports.fromLine = fromLine;
exports.source = () => effective().source;
exports.summary = () => { const e = effective(); return e.source === "admin" ? "On: " + e.s.host : e.source === "env" ? "On (from .env)" : "Not set up"; };
exports.describe = () => { const e = effective(); return { source: e.source, host: e.source === "admin" ? e.s.host : e.source === "env" ? (() => { try { return new URL(e.url).host; } catch { return "(SMTP_URL)"; } })() : "", from: e.from, to: e.to, passwordProblem: e.passwordProblem || "" }; };

/* ---- plain-language failure text; a password never appears in it ---- */
function explain(err, e) {
  const code = (err && err.code) || "", raw = String((err && (err.response || err.message)) || err || "failed");
  let msg = raw.replace(/[\u0000-\u001f]+/g, " ");
  if (e && e.password) msg = msg.split(e.password).join("***");
  msg = msg.replace(/(smtps?:\/\/)[^@\s]*@/gi, "$1***@").slice(0, 240);
  let hint = "";
  const all = code + " " + msg;
  if (code === "EAUTH" || /535|534|authentication/i.test(msg)) hint = "The server did not accept the user name or password. Many providers need an app password, not your normal one.";
  else if (/ECONNREFUSED/.test(all)) hint = "Nothing is listening there. Check the server name and the port.";
  else if (/ETIMEDOUT|timeout|timed out|ECONNECTION|EHOSTUNREACH|ENETUNREACH/i.test(all)) hint = "The server did not answer in time. Check the name and port, and that this machine may connect out on that port (many hosts block port 25).";
  else if (/ENOTFOUND|EAI_AGAIN|could not be found/i.test(all)) hint = "That server name could not be found.";
  else if (/self.signed|certificate|CERT_|UNABLE_TO_VERIFY|altnames/i.test(msg)) hint = "The server's certificate was not accepted. Use the server's real name, or (own network only) tick the box that skips the certificate check.";
  else if (/wrong version number|ssl routines|SSL/i.test(msg)) hint = "The security setting does not match the port. Port 465 uses \"SSL/TLS from the start\"; port 587 uses STARTTLS.";
  else if (/5\d\d.*(relay|not permitted|denied|sender|rejected)/i.test(msg)) hint = "The server refused the sender or recipient. The sender address usually has to belong to the mail account you log in with.";
  return { message: msg, hint };
}
exports.explain = explain;

/* ---- the connection ---- */
let fake = null; exports._setTransport = t => { fake = t; };                // for tests
let tr = null, trKey = "";
async function transport(e) {
  if (fake) return fake;
  const nm = require("nodemailer");
  if (e.source === "env") { if (!tr || trKey !== e.url) { trKey = e.url; tr = nm.createTransport(e.url, TIMEOUTS); } return tr; }
  const s = e.s, r = await onet.resolveChecked(s.host, true).catch(x => { throw new Error(String(x.message).replace("for backups", "for mail servers")); });   // the address is checked (link-local and reserved ranges are never used) and the connection uses that checked answer
  const key = JSON.stringify([r.address, s.host, s.port, s.security, s.username, e.password, s.selfSigned]);
  if (!tr || trKey !== key) {
    trKey = key;
    tr = nm.createTransport(Object.assign({ host: r.address, port: s.port, secure: s.security === "tls", requireTLS: s.security === "starttls", ignoreTLS: s.security === "none",
      auth: s.username ? { user: s.username, pass: e.password } : undefined, tls: Object.assign({ rejectUnauthorized: !s.selfSigned }, net.isIP(s.host) ? {} : { servername: s.host }) }, TIMEOUTS));
  }
  return tr;
}

/* ---- the log (data/email-log.json, newest first; kind, masked address, result; never a body; never in a backup) ---- */
function logAdd(kind, to, ok, err) {
  const noAddr = t => String(t).replace(/[^\s<>"',;()\[\]]+@[^\s<>"',;()\[\]]+/g, a => mask(a) || "***");     // a server often repeats the address in its answer: the log keeps only the masked form
  try { const l = store.read(LOG, []); l.unshift({ t: Date.now(), kind: clip(kind, 40), to: mask(to), ok: !!ok, err: ok ? "" : noAddr(clip(err, 200)) }); store.write(LOG, l.slice(0, LOG_MAX)); } catch { /* the log is a convenience */ }
}
exports.log = () => { const l = store.read(LOG, []); return Array.isArray(l) ? l : []; };
exports.clearLog = () => store.write(LOG, []);

/* ---- limits (memory only) ---- */
const sentBy = new Map(), perAddr = new Map(); let siteTimes = [];
const recent = (list, now, ms) => list.filter(t => now - t < ms);
let testTimes = [];
exports._reset = () => { sentBy.clear(); perAddr.clear(); siteTimes = []; testTimes = []; tr = null; trKey = ""; fake = null; };

async function deliver(kind, e, to, subject, text) {
  try {
    await (await transport(e)).sendMail({ from: e.from || e.to, to, subject: cleanText(subject, 120).replace(/[\r\n]+/g, " "), text: cleanText(text, 4000) });
    logAdd(kind, to, true); return { ok: true };
  } catch (err) { const x = explain(err, e); logAdd(kind, to, false, x.message); return { ok: false, error: x.message, hint: x.hint }; }
}

/* to the site owner (plugins and VibePress itself). Returns true when handed over. */
exports.toOwner = async (pluginId, subject, text) => {
  const e = effective(); if (!(e.source !== "none" && okAddress(e.to))) return false;
  const now = Date.now(), list = recent(sentBy.get(pluginId) || [], now, 3600000);
  if (list.length >= 6) return false; list.push(now); sentBy.set(pluginId, list);
  return (await deliver("owner:" + clip(pluginId, 30), e, e.to, subject, text)).ok;
};

/* to one person with an account: { ok, error, hint }. The caller decides what the text says; the address is the one on the person's own record. */
exports.toUser = async (kind, address, subject, text) => {
  const e = effective(); if (!canSendWith(e)) return { ok: false, error: "Email is not set up." };
  address = String(address || "").trim(); if (!okAddress(address)) return { ok: false, error: "That is not a valid email address." };
  const now = Date.now(), key = address.toLowerCase(), a = recent(perAddr.get(key) || [], now, 3600000); siteTimes = recent(siteTimes, now, 3600000);
  if (a.length >= 5 || siteTimes.length >= 60) return { ok: false, error: "Too many emails were sent recently. Try again in an hour." };
  a.push(now); perAddr.set(key, a); siteTimes.push(now);
  return deliver(clip(kind, 30), e, address, subject, text);
};

/* the test message: to the owner address, or to the one given (the signed-in person's own). */
exports.test = async (to, siteName) => {
  const e = effective(); if (e.source === "none") return { ok: false, error: "Email is not switched on yet." };
  if (e.source === "admin" && e.passwordProblem) return { ok: false, error: e.passwordProblem };
  to = String(to || e.to || "").trim(); if (!okAddress(to)) return { ok: false, error: "Enter the address that should receive the test message (the owner address field) and save first." };
  const now = Date.now(); testTimes = recent(testTimes, now, 3600000); if (testTimes.length >= 10) return { ok: false, error: "Ten test messages an hour is the most. Wait a while." };
  testTimes.push(now);
  return deliver("test", e, to, "Test message from " + clip(siteName || "VibePress", 40), "This is a test message from " + clip(siteName || "VibePress", 40) + ".\n\nIf you can read it, the mail server settings work. Nothing else was done.\n");
};

/* settings checks used by Admin > Email (pure) */
exports.hostProblem = onet.hostProblem;

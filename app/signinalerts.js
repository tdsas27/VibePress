/* Sign-in alerts and the per-account password pause (0.27.0).
   What it does
     - Pause: after `lockAfter` wrong passwords for one existing account within 15 minutes, that account's password step refuses for the rest of the 15 minutes,
       and a CORRECT password is refused too, with the same words as a wrong one ("Wrong username or password."), so nobody can tell an account exists.
       The pause is short on purpose: someone else can use it to keep a real person out for 15 minutes, never longer. Only accounts that exist are counted;
       a user name typed for an account that does not exist is never written down. (The second step keeps its own pause for wrong codes.)
     - Alerts, from one place: audit.signin() calls onSignin() after it writes the entry, so no sign-in route needs its own code.
         * a pause (account lock-out)                  -> mail to the account's own address and to the administrators
         * a sign-in from an address not seen before    -> same people. "Address" = the masked address the audit log uses (IPv4 last number zeroed, IPv6 first three groups).
                                                          The first sign-in after switching on only records the address, it does not alert.
         * many wrong passwords from one address        -> administrators (any accounts, any user names)
     - Mail goes through notify.js (one mail per key per hour). No mail server set up: the audit log and a line on the dashboard are all there is.
   Settings: data/signinalerts.json (Admin > Users): on/off, pause after N wrong passwords (0 = no pause), N failures from one address, new-address alerts on/off.
   The known addresses per account: data/signin-seen.json (masked addresses only, at most 8 per account, never in a backup). */
const store = require("./store"), notify = require("./notify"), S = require("./userstore");
const { maskIp } = require("./audit");

const FILE = "signinalerts.json", SEEN = "signin-seen.json", WINDOW = 15 * 60e3, HOUR = 3600e3;
const DEFAULTS = { on: true, lockAfter: 8, addrFails: 10, newAddress: true };
const int = (v, lo, hi, d) => { const n = parseInt(v, 10); return Number.isInteger(n) && n >= lo && n <= hi ? n : d; };

const settings = () => { const s = store.read(FILE, {}) || {}; return { on: s.on !== false, lockAfter: s.lockAfter === 0 ? 0 : int(s.lockAfter, 3, 100, DEFAULTS.lockAfter), addrFails: int(s.addrFails, 3, 1000, DEFAULTS.addrFails), newAddress: s.newAddress !== false }; };
function check(b) {
  b = b || {}; const lock = parseInt(b.lockAfter, 10), af = parseInt(b.addrFails, 10);
  if (!(lock === 0 || (lock >= 3 && lock <= 100))) return { error: "Pause after: 0 (never pause) or a whole number from 3 to 100." };
  if (!(af >= 3 && af <= 1000)) return { error: "Failures from one address: a whole number from 3 to 1000." };
  return { value: { on: b.on === "1", lockAfter: lock, addrFails: af, newAddress: b.newAddress === "1" } };
}
const save = v => store.write(FILE, v);

/* ---- the pause (per account id, memory only: a restart clears it, as the code pause does) ---- */
const pw = new Map();
const pwState = id => { const f = pw.get(id), now = Date.now(); if (f && now - f.first > WINDOW) { pw.delete(id); return { n: 0 }; } return f || { n: 0 }; };
const pwFail = id => { const f = pwState(id), o = { n: f.n + 1, first: f.first || Date.now() }; pw.set(id, o); return o.n; };
const pwClear = id => pw.delete(id);
const paused = id => { const lim = settings().lockAfter; return lim > 0 && pwState(id).n >= lim; };

/* ---- alerts ---- */
/* A flood of failures from many addresses must not use up the site's hourly mail allowance (password-reset and invitation mail share it):
   at most MAIL_CAP sign-in alert mails per hour in all; past that the dashboard line and the audit entry are still made, the mail is not. */
const MAIL_CAP = 12; let mailTimes = [];
const mailOk = () => { const now = Date.now(); mailTimes = mailTimes.filter(t => now - t < HOUR); if (mailTimes.length >= MAIL_CAP) return false; mailTimes.push(now); return true; };
const tell = (subject, text, o) => notify.owner("signin", subject, text, mailOk() ? o : Object.assign({}, o, { to: "none" }));
const addrFails = new Map();                                              // masked address -> times of wrong passwords
const seen = () => { const s = store.read(SEEN, {}); return s && typeof s === "object" && !Array.isArray(s) ? s : {}; };
const when = () => new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";

async function onSignin(e) {
  const set = settings(); if (!set.on || !e) return;
  const masked = maskIp(e.ip || ""), db = S.load(), u = e.user && db ? S.byName(db, e.user) : null;
  if (e.action === "password" && e.ok === false) {
    if (!masked) return;
    const now = Date.now(), l = (addrFails.get(masked) || []).filter(t => now - t < WINDOW); l.push(now); addrFails.set(masked, l);
    if (addrFails.size > 5000) for (const k of [...addrFails.keys()].slice(0, 1000)) addrFails.delete(k);
    if (l.length >= set.addrFails) return tell("Many wrong passwords from one address", `${l.length} wrong passwords were tried within 15 minutes from the address ${masked} (shown with its last number hidden).\n\nThe attempts were for any accounts or user names; none got in. If this keeps up, you can block the address on Admin > Firewall.`, { key: "signin:addr:" + masked, minGapMs: HOUR, banner: `Many wrong passwords from ${masked} (${when()})`, bannerMs: 24 * HOUR });
    return;
  }
  if (e.action === "lockout" && e.ok === false && u) {
    return tell(`Sign-in paused for ${u.username}`, `The account "${u.username}" was paused for 15 minutes after too many wrong passwords or codes (${when()}).\n\nIf this was you, wait 15 minutes. If it was not, someone is trying to get in: nobody has, because the second step (authenticator or recovery code) is still needed. Consider resetting the sign-in on Admin > Users.`, { key: "signin:lock:" + u.id, minGapMs: HOUR, also: u.email, banner: `Sign-in paused for ${u.username} (${when()})`, bannerMs: 24 * HOUR });
  }
  if (e.action === "success" && e.ok && u && set.newAddress && masked) {
    const all = seen(), list = all[u.id] || [];
    if (list.includes(masked)) return;
    all[u.id] = [masked].concat(list).slice(0, 8); store.write(SEEN, all);
    if (!list.length) return;                                              // the first address on record: nothing to compare with yet
    return tell(`New sign-in address for ${u.username}`, `The account "${u.username}" signed in from an address not seen before: ${masked} (last number hidden), at ${when()}.\n\nIf this was you (a new phone, a trip, a new network), nothing more is needed. If it was not, reset the sign-in on Admin > Users right away.`, { key: "signin:new:" + u.id + ":" + masked, minGapMs: HOUR, also: u.email });
  }
}
const _reset = () => { pw.clear(); addrFails.clear(); mailTimes = []; };

module.exports = { settings, check, save, DEFAULTS, onSignin, pwFail, pwClear, paused, pwState, _reset };

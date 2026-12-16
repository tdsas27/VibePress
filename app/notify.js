/* Owner alerts (0.27.0). One helper that everything which has to tell the owner something calls: health checks (watch.js), sign-in alerts (signinalerts.js),
   and, later, review requests, update results and the status page.
     owner(kind, subject, text, { key, minGapMs, banner, bannerMs, to, also })   email the people who run the site (also: more addresses, e.g. the person an alert is about), at most once per key per minGapMs (default one week)
     problem(key, text, opts)                                              a standing problem: a red line on the dashboard now, one email per week while it lasts
     resolve(key)                                                          the problem is gone: the line is removed and a later return is mailed again
   Who gets mail: the owner address on Admin > Email, and every active administrator who has an email address on their account (to = "owner" sends to the owner address only).
   No mail server set up => nothing is sent; the dashboard line and the audit log entry are still made, so people without mail still see the problem.
   Files: data/alerts-settings.json (the owner's choices, in backups) and data/alerts.json (what was sent when, the lines now showing: temporary, never in a backup).
   Rules: never a password, code or full address in a message; a mail is plain text; the mailer's own limits (per address, per site) still apply. */
const store = require("./store"), mailer = require("./mailer");

const SETTINGS = "alerts-settings.json", STATE = "alerts.json";
const WEEK = 7 * 86400e3, HOUR = 3600e3, KEEP_LINES = 40;
const DEFAULTS = { enabled: true, to: "all", diskMinMb: 500, diskMinPercent: 5, certDays: 14, backupHours: 72, linksBroken: 10, updates: true };
const RECIPIENTS = { all: "The address on Admin > Email and every administrator who has an email address", owner: "Only the address on Admin > Email" };

const clip = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const int = (v, lo, hi, d) => { const n = parseInt(v, 10); return Number.isInteger(n) && n >= lo && n <= hi ? n : d; };

/* the owner's choices; anything out of range falls back to the default */
function settings() {
  const s = store.read(SETTINGS, {}) || {};
  return {
    enabled: s.enabled !== false, to: s.to === "owner" ? "owner" : "all", updates: s.updates !== false,
    diskMinMb: int(s.diskMinMb, 50, 1000000, DEFAULTS.diskMinMb), diskMinPercent: int(s.diskMinPercent, 1, 50, DEFAULTS.diskMinPercent),
    certDays: int(s.certDays, 1, 60, DEFAULTS.certDays), backupHours: int(s.backupHours, 25, 24 * 60, DEFAULTS.backupHours), linksBroken: int(s.linksBroken, 1, 5000, DEFAULTS.linksBroken)
  };
}
/* check(body) -> { error } or { value }: the form on Admin > Email. A bad number is refused, not quietly replaced. */
function check(b) {
  b = b || {};
  const need = (name, label, lo, hi) => { const n = parseInt(b[name], 10); return Number.isInteger(n) && n >= lo && n <= hi ? { n } : { err: `${label}: a whole number from ${lo} to ${hi}.` }; };
  const out = { enabled: b.enabled === "1", updates: b.updates === "1", to: b.to === "owner" ? "owner" : "all" }, errs = [];
  for (const [k, l, lo, hi] of [["diskMinMb", "Free disk space (MB)", 50, 1000000], ["diskMinPercent", "Free disk space (percent)", 1, 50], ["certDays", "Certificate warning (days)", 1, 60], ["backupHours", "Backup age (hours)", 25, 1440], ["linksBroken", "Broken links", 1, 5000]]) {
    const r = need(k, l, lo, hi); if (r.err) errs.push(r.err); else out[k] = r.n;
  }
  return errs.length ? { error: errs.join(" ") } : { value: out };
}
const saveSettings = v => store.write(SETTINGS, v);

/* ---- the state file ---- */
const state = () => { const s = store.read(STATE, {}) || {}; return { since: +s.since || 0, last: s.last && typeof s.last === "object" ? s.last : {}, lines: s.lines && typeof s.lines === "object" ? s.lines : {}, results: Array.isArray(s.results) ? s.results : [] }; };
const saveState = s => store.write(STATE, s);
/* since: when alerts first ran on this site. A check that needs history (no backup yet) waits until the site has existed long enough. */
function firstRun(now = Date.now()) { const s = state(); if (!s.since) { s.since = now; saveState(s); } return s.since; }

/* ---- who gets mail ---- */
let usersMod = null; const U = () => usersMod || (usersMod = require("./userstore"));
function recipients(to, also) {
  const out = [], seen = new Set(), add = a => { a = String(a || "").trim(); const k = a.toLowerCase(); if (a && mailer.okAddress(a) && !seen.has(k)) { seen.add(k); out.push(a); } };
  for (const a of [].concat(also || [])) add(a);
  add(mailer.settings().notify || (process.env.NOTIFY_EMAIL || ""));
  if ((to || settings().to) === "all") { try { const db = U().load(); for (const u of (db && db.users) || []) if (u.role === "admin" && U().isActive(u) && u.enrolled !== false) add(u.email); } catch { /* no user file yet */ } }
  return out;
}

/* ---- sending (tests replace the sender) ---- */
let sender = null; const _setSender = f => { sender = f; };
const send = (kind, address, subject, text) => sender ? sender(kind, address, subject, text) : mailer.toUser(kind, address, subject, text);
let logger = null; const setLog = f => { logger = f; };               // server.js hands over the audit log's system()
const note = (action, ok, detail) => { try { if (logger) logger(action, detail, { ok }); } catch { /* the log is not allowed to stop an alert */ } };

const tail = "\n\nThis message comes from the alerts of your own VibePress site. You can change what is watched, and who is told, on Admin > Email > Alerts.\n";

/* owner(): returns { sent, failed, skipped } */
async function owner(kind, subject, text, o = {}) {
  const set = settings(); kind = clip(kind || "alert", 30);
  const key = clip(o.key || kind, 80), gap = o.minGapMs == null ? WEEK : +o.minGapMs, now = Date.now(), st = state();
  if (o.banner) addLine(key, o.banner, o.bannerMs);
  if (!set.enabled && !o.force) return { sent: 0, failed: 0, skipped: "alerts are switched off" };
  if (gap > 0 && st.last[key] && now - st.last[key] < gap) return { sent: 0, failed: 0, skipped: "already told recently" };
  const to = o.to === "none" ? [] : recipients(o.to, o.also), can = !!sender || mailer.canSend();
  if (!to.length || !can) { const why = o.to === "none" ? "too many alert mails this hour" : !can ? "email is not set up" : "no address to send to"; note("alert." + kind, false, clip(`${subject}: not emailed (${why}); shown on the dashboard`, 230)); return { sent: 0, failed: 0, skipped: why }; }
  let sent = 0, failed = 0;
  for (const a of to) { try { const r = await send(kind, a, clip(subject, 120), String(text).slice(0, 3500) + tail); if (r && r.ok === false) failed++; else sent++; } catch { failed++; } }
  const st2 = state(); if (sent && gap > 0) st2.last[key] = now; st2.results = [{ t: now, kind, subject: clip(subject, 120), sent, failed }].concat(st2.results).slice(0, 20); saveState(st2);
  note("alert." + kind, sent > 0, clip(`${subject}: ${sent} sent${failed ? ", " + failed + " failed" : ""}`, 230));
  return { sent, failed };
}

/* ---- the lines on the dashboard ---- */
function addLine(key, text, ms) {
  const st = state(), now = Date.now(); st.lines[key] = { text: clip(text, 300), t: now, until: ms ? now + ms : 0 };
  const keys = Object.keys(st.lines); if (keys.length > KEEP_LINES) for (const k of keys.sort((a, b) => st.lines[a].t - st.lines[b].t).slice(0, keys.length - KEEP_LINES)) delete st.lines[k];
  saveState(st);
}
function banners() {
  const st = state(), now = Date.now(); let dirty = false, out = [];
  for (const [k, l] of Object.entries(st.lines)) { if (l.until && l.until < now) { delete st.lines[k]; dirty = true; } else out.push({ key: k, text: l.text, t: l.t }); }
  if (dirty) saveState(st);
  return out.sort((a, b) => b.t - a.t);
}
/* a standing problem: the line stays until resolve(); the mail goes once per week while it lasts */
async function problem(key, text, o = {}) {
  key = clip(key, 80); const had = !!state().lines[key];
  addLine(key, text, o.bannerMs);
  return owner(o.kind || key.split(":")[0], o.subject || clip(text, 100), o.body || text, { key, minGapMs: o.minGapMs, to: o.to });
}
function resolve(key) {
  key = clip(key, 80); const st = state(); if (!st.lines[key] && !st.last[key]) return false;
  delete st.lines[key]; delete st.last[key]; saveState(st); return true;
}
const lastResults = () => state().results;
const _reset = () => { sender = null; logger = null; };

module.exports = { owner, problem, resolve, banners, recipients, settings, check, saveSettings, firstRun, lastResults, setLog, DEFAULTS, RECIPIENTS, WEEK, HOUR, _setSender, _reset };

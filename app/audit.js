/* Audit log (Admin > Audit log): who did what, and when.
   - One append-only file, data/audit.log, one JSON object per line. Nothing in VibePress edits or deletes a line.
   - Each line carries the hash of the line before it (a chain), so a changed, removed or inserted line is found by "Check the log".
   - The file is closed and renamed (audit-<UTC stamp>.log, read-only) when it passes the size cap or is about a month old; old files are
     deleted only by the retention rule below. The cap, the count and the age are all documented in Documentation/audit-log.html.
   - What is written: sign-ins and failures, every admin request that changes something (by area and action, with a short target such as a
     post address), downloads and exports, automatic updates, and program starts. What is NEVER written: passwords, codes, the text typed into
     a form, post or page text, the username typed on a failed sign-in, browser details.
   - IP addresses: only on sign-in events (success, failure, lock-out, blocked). Default is a masked address (IPv4 last number zeroed, IPv6 cut to
     /48); the owner may choose the full address or none. Actions by a signed-in admin carry no address at all. */
const fs = require("fs"), path = require("path"), crypto = require("crypto"), net = require("net");
const store = require("./store");

const CATS = ["signin", "users", "content", "settings", "plugins", "updates", "backup", "system", "audit"];
const CAT_NAMES = { signin: "Sign-ins", users: "Users and roles", content: "Content", settings: "Settings", plugins: "Plugins", updates: "Updates", backup: "Backups", system: "System", audit: "Audit log" };
const AREAS = {                                  // first part of the admin address -> category and a readable name
  blog: ["content", "Blog"], pages: ["content", "Pages"], blocks: ["content", "Reusable blocks"], links: ["content", "Links"], apps: ["content", "Apps"], images: ["content", "Images"],
  categories: ["content", "Categories"], content: ["content", "Content bundles"], import: ["content", "Import / export"], feedback: ["content", "Feedback"],
  social: ["content", "Social posts"], sections: ["settings", "Sections"], menu: ["settings", "Menu"], theme: ["settings", "Theme"], themes: ["settings", "Themes"], languages: ["settings", "Languages"], layout: ["settings", "Layout"], home: ["settings", "Home page"],
  settings: ["settings", "Settings"], site: ["settings", "Site"], search: ["settings", "Search"], api: ["settings", "JSON API"], firewall: ["settings", "Firewall"],
  maintenance: ["settings", "Maintenance"], redirects: ["settings", "Redirects"], traffic: ["settings", "Traffic"], plugins: ["plugins", "Plugins"],
  updates: ["updates", "Updates"], backup: ["backup", "Backup"], offsite: ["backup", "Off-site backups"], email: ["settings", "Email"], audit: ["audit", "Audit log"], users: ["users", "Users"], account: ["users", "My account"] };
const TARGET_FIELDS = ["slug", "id", "name", "title", "plugin", "section", "file", "kind", "label", "n", "repo", "username"];   // the only form fields that are ever copied, and only as a short label
const LIM = { action: 60, target: 120, detail: 240, user: 60 };
const PER = 50, EXPORT_MAX = 50000, DAY = 86400e3;

const clean = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const stamp = d => d.toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");          // 20261130-120000
const sha = s => crypto.createHash("sha256").update(s).digest("hex");

/* ---------- IP rule ---------- */
const MODES = ["mask", "full", "none"];
const plainIp = s => { s = String(s || "").trim().split("%")[0]; const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(s); return m ? m[1] : s; };
function maskIp(raw) {                           // IPv4: last number to 0. IPv6: keep the first three groups (a /48), the rest is dropped.
  const a = plainIp(raw), t = net.isIP(a);
  if (t === 4) return a.split(".").slice(0, 3).concat("0").join(".");
  if (t === 6) { const full = expandV6(a); return full ? full.slice(0, 3).map(x => x.replace(/^0+(?=.)/, "")).join(":") + "::" : ""; }
  return "";
}
function expandV6(a) {
  const [h, tl] = a.split("::"), head = h ? h.split(":") : [], rest = tl ? tl.split(":") : [];
  if (head.concat(rest).some(x => x.includes("."))) return null;                   // embedded IPv4 forms other than ::ffff: are not worth special code
  const parts = a.includes("::") ? [...head, ...Array(8 - head.length - rest.length).fill("0"), ...rest] : head;
  return parts.length === 8 ? parts.map(x => x.toLowerCase().padStart(4, "0")) : null;
}
const ipFor = (mode, raw) => { const a = plainIp(raw); if (!net.isIP(a) || mode === "none") return ""; return mode === "full" ? a : maskIp(a); };

module.exports = ({ page, h1, esc, hidden, verifyCsrf, express = require("express"), A = "/admin", userOf = () => "admin", isAuthed = () => true, version = "" } = {}) => {
  const DIR = () => process.env.VP_DATA_DIR || path.join(__dirname, "data");
  const ACTIVE = () => path.join(DIR(), "audit.log");
  const CAP = () => Math.max(1024, Math.round((+process.env.AUDIT_MAX_MB || 5) * 1048576));      // bytes per file
  const KEEP = () => Math.max(1, +process.env.AUDIT_KEEP || 24);                                   // archives kept
  const ROT_DAYS = () => Math.max(0.000001, +process.env.AUDIT_ROTATE_DAYS || 31);                  // a file older than this is closed even if small
  const ANON_PER_HOUR = () => +process.env.AUDIT_ANON_PER_HOUR || 200;                             // cap on events from visitors who are not signed in

  /* ---------- settings (data/audit.json) ---------- */
  const settings = () => { const s = store.read("audit.json", {}); return { ip: MODES.includes(s.ip) ? s.ip : "mask", days: Number.isInteger(s.days) && s.days >= 30 && s.days <= 1095 ? s.days : 365 }; };

  /* ---------- the chain ---------- */
  let seq = 0, last = "0".repeat(64), activeSince = 0, ready = false, failures = 0, lastError = "", suppressed = 0, anon = [], blockedSeen = new Map();
  const archives = () => { try { return fs.readdirSync(DIR()).filter(n => /^audit-\d{8}-\d{6}\.log$/.test(n)).sort(); } catch { return []; } };   // oldest first
  const parseLine = l => { try { const o = JSON.parse(l); return o && typeof o === "object" && typeof o.h === "string" ? o : null; } catch { return null; } };
  const readLines = f => { try { return fs.readFileSync(f, "utf8").split("\n").filter(Boolean); } catch { return []; } };
  const lastEntry = f => { const ls = readLines(f); for (let i = ls.length - 1; i >= 0; i--) { const o = parseLine(ls[i]); if (o) return o; } return null; };
  const firstEntry = f => { const ls = readLines(f); for (const l of ls) { const o = parseLine(l); if (o) return o; } return null; };
  function init() {                                                // find where the chain stands: the last line of the active file, else of the newest archive
    if (ready) return; ready = true;
    const a = lastEntry(ACTIVE()) || (archives().length ? lastEntry(path.join(DIR(), archives().pop())) : null);
    if (a) { seq = +a.seq || 0; last = a.h; }
    const f = firstEntry(ACTIVE()); activeSince = f ? Date.parse(f.t) || Date.now() : 0;
  }
  const hashOf = (prev, o) => sha(prev + "\n" + JSON.stringify(o));

  const nameTime = n => { const m = /^audit-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)\.log$/.exec(n); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : 0; };
  function rotate(now) {
    const f = ACTIVE(); if (!fs.existsSync(f)) return;
    const newest = archives().pop(), nt = newest ? nameTime(newest) : 0;
    let t = Math.max(now, nt + 1000), to = path.join(DIR(), "audit-" + stamp(new Date(t)) + ".log");           // never earlier than the newest closed file, so names always sort in the order the files were closed
    while (fs.existsSync(to)) { t += 1000; to = path.join(DIR(), "audit-" + stamp(new Date(t)) + ".log"); }
    fs.renameSync(f, to); try { fs.chmodSync(to, 0o400); } catch { /* read-only is a hint, not a promise */ }
    activeSince = 0;
  }
  function prune(now) {                                            // retention: files older than `days`, then anything beyond the count
    const days = settings().days, gone = [];
    let list = archives();
    for (const n of list.slice()) { const t = nameTime(n); if (now - t > days * DAY) { gone.push(n); list = list.filter(x => x !== n); } }
    while (list.length > KEEP()) gone.push(list.shift());
    for (const n of gone) { try { fs.rmSync(path.join(DIR(), n), { force: true }); } catch { /* reported by the count below */ } }
    return gone.length;
  }

  /* log(): never throws. ev = { user, cat, action, ok, target, detail, ip(raw address, only used for sign-in events), anon } */
  function log(ev) {
    try {
      init();
      const now = Date.now();
      if (ev.anon) {                                               // visitors who are not signed in cannot flood the log: a fixed number an hour, then one summary line
        anon = anon.filter(t => now - t < 3600e3);
        if (anon.length >= ANON_PER_HOUR()) { suppressed++; return; }
        anon.push(now);
      }
      let rotated = false, removed = 0;
      if (fs.existsSync(ACTIVE()) && (fs.statSync(ACTIVE()).size >= CAP() || (activeSince && now - activeSince > ROT_DAYS() * DAY))) { rotate(now); rotated = !fs.existsSync(ACTIVE()); if (rotated) removed = prune(now); }
      const o = { v: 1, seq: ++seq, t: new Date(now).toISOString(), user: clean(ev.user, LIM.user), cat: CATS.includes(ev.cat) ? ev.cat : "system", action: clean(ev.action, LIM.action),
        ok: ev.ok !== false, target: clean(ev.target, LIM.target), detail: clean(ev.detail, LIM.detail) };
      const ip = ev.ip ? ipFor(settings().ip, ev.ip) : ""; if (ip) o.ip = ip;
      write(o, now);
      if (rotated) write({ v: 1, seq: ++seq, t: new Date(now).toISOString(), user: "system", cat: "audit", action: "audit.rotate", ok: true, target: "", detail: `file closed; ${removed} old file${removed === 1 ? "" : "s"} removed by the retention rule` }, now);
      if (suppressed && anon.length < ANON_PER_HOUR()) { const n = suppressed; suppressed = 0; write({ v: 1, seq: ++seq, t: new Date(now).toISOString(), user: "system", cat: "signin", action: "signin.suppressed", ok: false, target: "", detail: `${n} more sign-in events from visitors were not written (limit ${ANON_PER_HOUR()} an hour)` }, now); }
    } catch (e) { failures++; lastError = String(e && e.message || e).slice(0, 200); try { console.error("[audit] could not write: " + lastError); } catch { /* nothing more to do */ } }
  }
  function write(o, now) {
    o.prev = last; const h = hashOf(last, o); o.h = h;
    fs.appendFileSync(ACTIVE(), JSON.stringify(o) + "\n", { mode: 0o600 });
    last = h; if (!activeSince) activeSince = now;
  }

  /* ---------- request capture ---------- */
  const LOGGED_GET = /\/(download|export)\b|\.csv$/;
  const looksLikeId = s => /^(wp-)?[0-9a-f]{6,}$/i.test(s) || /^\d+$/.test(s) || /^[0-9a-f]{8}-[0-9a-f-]+$/i.test(s);
  function describe(req) {
    let p = String(req.originalUrl || "").split("?")[0]; try { p = decodeURIComponent(p); } catch { /* keep it raw */ }
    if (p === A || p.startsWith(A + "/")) p = p.slice(A.length);
    const segs = p.split("/").filter(Boolean), area = segs.shift() || "";
    if (!segs.length && !area) return null;
    const [cat, name] = AREAS[area] || ["settings", area || "admin"], ids = [], verbs = [];
    for (const s of segs) (looksLikeId(s) ? ids : verbs).push(clean(s, 40));
    return { cat, area: AREAS[area] ? area : clean(area, 30) || "admin", name, verb: verbs.join(".") || "open", verbs, ids };
  }
  function targetOf(req, ids) {                                    // short label of what was touched; copies only whitelisted, non-secret fields
    const b = (req.body && typeof req.body === "object") ? req.body : {}, q = req.query || {}, out = ids.slice();
    for (const k of TARGET_FIELDS) { const v = b[k] != null ? b[k] : q[k]; if (typeof v === "string" || typeof v === "number") { const c = clean(v, 80); if (c && !out.includes(c)) out.push(c); } }
    if (req.file && req.file.originalname) out.push(clean(req.file.originalname, 80));
    return out.join(" / ");
  }
  const capture = (req, res, next) => {
    const get = req.method === "GET" || req.method === "HEAD";
    if (get && !LOGGED_GET.test(String(req.originalUrl || "").split("?")[0].toLowerCase())) return next();
    if (req.method === "OPTIONS") return next();
    if (req.method === "POST" && /\/autosave\/?$/i.test(String(req.originalUrl || "").split("?")[0])) return next();   // the editors save a recovery copy every half minute: that is not a change worth a log line
    res.on("finish", () => {
      try {
        if (!isAuthed(req)) return;                                // a request without a valid session changed nothing
        const d = describe(req); if (!d) return;
        const extra = (res.locals && res.locals.audit) || {};
        const kind = get ? (d.verbs.find(v => /^(download|export)$/.test(v)) || "download") : "";         // a download of a backup or an export of data
        const rest = get ? d.ids.concat(d.verbs.filter(v => v !== kind)) : d.ids;                          // e.g. the file name that was downloaded
        log({ user: userOf(req), cat: d.cat, action: d.area + "." + (get ? kind : d.verb), ok: res.statusCode < 400,
          target: extra.target != null ? extra.target : (get ? rest.join(" / ") : targetOf(req, d.ids)), detail: extra.detail || (res.statusCode >= 400 ? "refused with HTTP " + res.statusCode : "") });
      } catch { failures++; }
    });
    next();
  };

  /* ---------- reading ---------- */
  function* entriesNewestFirst({ from, to } = {}) {                // active file, then archives; an archive whose end is before `from` is never opened
    const files = [ACTIVE()].concat(archives().reverse().map(n => path.join(DIR(), n)));
    for (const f of files) {
      if (from && f !== ACTIVE() && nameTime(path.basename(f)) < from) continue;
      const ls = readLines(f);
      for (let i = ls.length - 1; i >= 0; i--) { const o = parseLine(ls[i]); if (o) yield o; else yield { bad: true, file: path.basename(f), line: i + 1 }; }
    }
  }
  const dayStart = s => /^\d{4}-\d\d-\d\d$/.test(s || "") ? Date.parse(s + "T00:00:00Z") : NaN;
  function filterOf(q) {
    q = q || {};
    const f = { from: dayStart(q.from), to: dayStart(q.to), cat: CATS.includes(q.cat) ? q.cat : "", ok: q.ok === "ok" || q.ok === "failed" ? q.ok : "", user: clean(q.user, 60).toLowerCase(), q: clean(q.q, 80).toLowerCase() };
    if (!isNaN(f.to)) f.to += DAY;                                 // "to" is a whole day, inclusive
    return f;
  }
  const matches = (o, f) => {
    if (o.bad) return false;
    const t = Date.parse(o.t);
    if (!isNaN(f.from) && t < f.from) return false; if (!isNaN(f.to) && t >= f.to) return false;
    if (f.cat && o.cat !== f.cat) return false; if (f.ok && (f.ok === "ok") !== !!o.ok) return false;
    if (f.user && !String(o.user).toLowerCase().includes(f.user)) return false;
    if (f.q && !(o.action + " " + o.target + " " + o.detail + " " + o.user).toLowerCase().includes(f.q)) return false;
    return true;
  };
  function page_(f, p) {                                           // one page of matches, newest first; no total (a scan to the end is not made for a page view)
    const skip = (p - 1) * PER, rows = []; let seen = 0, more = false, bad = 0;
    for (const o of entriesNewestFirst({ from: isNaN(f.from) ? 0 : f.from })) {
      if (o.bad) { bad++; continue; }
      if (!isNaN(f.from) && Date.parse(o.t) < f.from && !o.bad) break;      // newest first: everything after this is older still
      if (!matches(o, f)) continue;
      if (seen++ < skip) continue;
      if (rows.length < PER) rows.push(o); else { more = true; break; }
    }
    return { rows, more, bad };
  }
  function verify() {                                              // walk every file oldest first: each line's hash and its link to the line before
    const files = archives().map(n => path.join(DIR(), n)).concat(fs.existsSync(ACTIVE()) ? [ACTIVE()] : []);
    let n = 0, prevHash = null, prevSeq = null, firstFile = files.length ? path.basename(files[0]) : "";
    for (const f of files) {
      const ls = readLines(f);
      for (let i = 0; i < ls.length; i++) {
        const o = parseLine(ls[i]); const where = `${path.basename(f)} line ${i + 1}`;
        if (!o) return { ok: false, n, message: `${where} cannot be read (it is damaged or was edited).` };
        const { h, ...rest } = o;
        if (hashOf(rest.prev, rest) !== h) return { ok: false, n, message: `${where} (entry ${o.seq}) does not match its own hash: it was changed after it was written.` };
        if (prevHash !== null && rest.prev !== prevHash) return { ok: false, n, message: `${where} (entry ${o.seq}) does not follow the line before it: a line was removed, added or moved.` };
        if (prevSeq !== null && o.seq !== prevSeq + 1) return { ok: false, n, message: `${where}: entry numbers jump from ${prevSeq} to ${o.seq}.` };
        prevHash = h; prevSeq = o.seq; n++;
      }
    }
    return { ok: true, n, message: n ? `All ${n} entries are in order.${firstFile && /^audit-/.test(firstFile) ? " The chain starts at " + firstFile + " (older files were removed by the retention rule; they cannot be checked)." : ""}` : "The log is empty." };
  }
  const sizes = () => { let total = 0, act = 0; try { act = fs.statSync(ACTIVE()).size; } catch { /* none yet */ } total = act; for (const n of archives()) { try { total += fs.statSync(path.join(DIR(), n)).size; } catch { /* gone */ } } return { act, total, files: archives().length + (act ? 1 : 0) }; };
  const mb = n => (n / 1048576 >= 0.1 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");

  /* ---------- export ---------- */
  const csvCell = v => { let s = String(v == null ? "" : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };   // a spreadsheet must not run a cell as a formula
  const COLS = ["seq", "t", "user", "cat", "action", "ok", "target", "detail", "ip", "h"];
  function collect(f) { const out = []; let cut = false; for (const o of entriesNewestFirst({ from: isNaN(f.from) ? 0 : f.from })) { if (o.bad) continue; if (!isNaN(f.from) && Date.parse(o.t) < f.from) break; if (!matches(o, f)) continue; if (out.length >= EXPORT_MAX) { cut = true; break; } out.push(o); } return { rows: out, cut }; }

  /* ---------- admin pages ---------- */
  const UI = require("./ui"), router = express.Router();
  const date = t => new Date(t).toISOString().replace("T", " ").replace(/\..*/, "");
  const qs = (f, extra) => { const p = new URLSearchParams(); for (const k of ["from", "to", "cat", "ok", "user", "q"]) if (f.raw[k]) p.set(k, f.raw[k]); for (const [k, v] of Object.entries(extra || {})) p.set(k, v); const s = p.toString(); return s ? "?" + s : ""; };
  const withRaw = q => { const f = filterOf(q); f.raw = {}; for (const k of ["from", "to", "cat", "ok", "user", "q"]) { const v = String((q || {})[k] || ""); if (v) f.raw[k] = v.slice(0, 80); } if (isNaN(f.from)) delete f.raw.from; if (isNaN(f.to)) delete f.raw.to; return f; };
  const nice = o => { const [a, ...r] = String(o.action).split("."); return `<strong>${esc(a)}</strong>${r.length ? " &middot; " + esc(r.join(" ")) : ""}`; };
  const view = (req, { msg, ok, check } = {}) => {
    init();
    const f = withRaw(req.query), p = Math.min(2000, Math.max(1, parseInt(req.query && req.query.p, 10) || 1)), { rows, more, bad } = page_(f, p), s = settings(), z = sizes();
    const rowHtml = o => `<tr><td style="white-space:nowrap">${esc(date(o.t))}</td><td>${esc(o.user || "-")}</td><td>${nice(o)}<br><span class="meta">${esc(CAT_NAMES[o.cat] || o.cat)}</span></td><td style="word-break:break-word">${esc(o.target || "")}${o.detail ? `<br><span class="meta">${esc(o.detail)}</span>` : ""}</td><td>${o.ok ? "ok" : '<span class="err">failed</span>'}</td><td>${esc(o.ip || "")}</td></tr>`;
    const sel = (name, opts, cur) => `<select name="${name}">${opts.map(([v, l]) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
    return page("Audit log", `${h1("Audit log")}<p><a href="/admin/">&larr; Dashboard</a></p>
${msg ? `<p class="${ok ? "note" : "err"}" style="margin-top:0">${esc(msg)}</p>` : ""}${check ? `<p class="${check.ok ? "note" : "err"}">${esc(check.message)}</p>` : ""}
${failures ? `<p class="err">${failures} entr${failures === 1 ? "y" : "ies"} could not be written since the program started (${esc(lastError)}). Check the disk space and the permissions of the data folder.</p>` : ""}
${bad ? `<p class="err">${bad} unreadable line${bad === 1 ? "" : "s"} found while reading. Press &ldquo;Check the log&rdquo; to see where.</p>` : ""}
<p class="meta">Every sign-in, failed sign-in and change made in the admin is written to one append-only file. Times are UTC. Nothing here can edit or delete an entry.</p>
<form class="wide" method="get" action="/admin/audit/"><div class="row" style="border:0;padding:0">
<label>From<input type="date" name="from" value="${esc(f.raw.from || "")}"></label><label>To<input type="date" name="to" value="${esc(f.raw.to || "")}"></label>
<label>Area${sel("cat", [["", "All"]].concat(CATS.map(c => [c, CAT_NAMES[c]])), f.cat)}</label><label>Result${sel("ok", [["", "All"], ["ok", "ok"], ["failed", "failed"]], f.ok)}</label>
<label>User<input name="user" value="${esc(f.raw.user || "")}" maxlength="60"></label><label>Contains<input name="q" value="${esc(f.raw.q || "")}" maxlength="80" placeholder="action or target"></label>
<button>Filter</button><a href="/admin/audit/">Clear</a></div></form>
<p class="meta">Export what the filter shows (up to ${EXPORT_MAX.toLocaleString("en-US")} entries): <a href="/admin/audit/export${qs(f, { format: "csv" })}">CSV</a> &middot; <a href="/admin/audit/export${qs(f, { format: "json" })}">JSON</a>. Exporting is itself logged.</p>
<table class="wide" style="border-collapse:collapse;width:100%"><thead><tr><th align="left">Time (UTC)</th><th align="left">User</th><th align="left">Action</th><th align="left">What</th><th align="left">Result</th><th align="left">Address</th></tr></thead><tbody>${rows.map(rowHtml).join("") || '<tr><td colspan="6" class="meta">No entries match.</td></tr>'}</tbody></table>
<p class="meta">Page ${p}: ${p > 1 ? `<a href="/admin/audit/${qs(f, { p: p - 1 })}">Newer</a>` : ""} ${more ? `<a href="/admin/audit/${qs(f, { p: p + 1 })}">Older</a>` : ""}</p>
<h2 class="cat">Check the log</h2>
<p class="meta">Each entry holds a fingerprint of the one before it. This reads every file and tells you if a line was changed, removed or added. It finds edits made by accident or by someone without the server's full control; it cannot prove anything against someone who can rewrite the whole chain.</p>
<form method="post" action="/admin/audit/verify">${hidden(req)}<button>Check the log</button></form>
<h2 class="cat">Size, rotation and addresses</h2>
<p class="meta">${seq ? `Newest entry: no. ${seq}, fingerprint <code>${esc(last.slice(0, 16))}</code> (write it down somewhere else now and then: it is what a later check can be compared with). ` : ""}Now: ${z.files} file${z.files === 1 ? "" : "s"}, ${mb(z.total)} in all (current file ${mb(z.act)}). A file is closed at <strong>${mb(CAP())}</strong> or after about <strong>${Math.round(ROT_DAYS())} days</strong>; at most <strong>${KEEP()}</strong> closed files are kept, and closed files older than the retention below are deleted. The log is not part of backups and a restore never changes it.</p>
<form class="wide" method="post" action="/admin/audit/settings">${hidden(req)}
<label>IP addresses on sign-in entries${sel("ip", [["mask", "Masked (default): 203.0.113.0, IPv6 cut to the first three groups"], ["full", "Full address"], ["none", "None"]], s.ip)}</label>
<label>Keep closed files for (days, 30 to 1095)<input type="number" name="days" min="30" max="1095" value="${s.days}"></label>
<button>Save</button></form>
<p class="meta">Only sign-in entries (success, failure, lock-out, blocked) can carry an address. Entries for what a signed-in admin changed never do. The username typed on a failed sign-in and the passwords and codes are never written.</p>`, { head: UI });
  };
  router.get("/", (req, res) => res.send(view(req)));
  router.post("/verify", verifyCsrf, (req, res) => { const c = verify(); (res.locals = res.locals || {}).audit = { detail: c.ok ? "chain ok" : "chain BROKEN" }; res.send(view(req, { check: c })); });
  router.post("/settings", verifyCsrf, (req, res) => {
    const ip = String(req.body.ip || ""), days = parseInt(req.body.days, 10);
    if (!MODES.includes(ip) || !(days >= 30 && days <= 1095)) return res.status(400).send(view(req, { msg: "Pick one of the address choices and a number of days from 30 to 1095." }));
    const was = settings(); store.write("audit.json", { ip, days }); (res.locals = res.locals || {}).audit = { target: `ip=${ip}, days=${days}`, detail: `was ip=${was.ip}, days=${was.days}` };
    res.send(view(req, { ok: true, msg: "Saved. The address rule applies to entries written from now on; entries already written are not changed." }));
  });
  router.get("/export", (req, res) => {
    const f = withRaw(req.query), fmt = req.query.format === "json" ? "json" : "csv", { rows, cut } = collect(f), name = `vibepress-audit-${stamp(new Date())}.${fmt}`;
    (res.locals = res.locals || {}).audit = { target: fmt + ", " + rows.length + " entries", detail: Object.keys(f.raw).length ? "filtered" : "unfiltered" };
    res.set("Content-Disposition", `attachment; filename="${name}"`).set("Cache-Control", "no-store");
    if (fmt === "json") return res.type("application/json; charset=utf-8").send(JSON.stringify({ exported: new Date().toISOString(), truncated: cut, entries: rows }, null, 1));
    res.type("text/csv; charset=utf-8").send("\ufeff" + COLS.join(",") + "\r\n" + rows.map(o => COLS.map(c => csvCell(o[c])).join(",")).join("\r\n") + (rows.length ? "\r\n" : "") + (cut ? `# truncated at ${EXPORT_MAX} entries: narrow the filter\r\n` : ""));
  });

  /* ---------- sign-in helpers for server.js ---------- */
  const blockedOnce = ip => { const now = Date.now(); for (const [k, t] of blockedSeen) if (now - t > 900e3) blockedSeen.delete(k); if (blockedSeen.has(ip)) return false; if (blockedSeen.size > 5000) return false; blockedSeen.set(ip, now); return true; };
  let hook = null; const setSigninHook = f => { hook = f; };                  // 0.27.0: sign-in alerts (signinalerts.js) hear every sign-in event from this one place
  const signin = (req, action, ok, detail, user) => {
    log({ user: user || "", cat: "signin", action: "signin." + action, ok, detail, ip: req && req.ip, anon: !user || !ok });
    if (hook) { try { const p = hook({ action, ok, detail, user: user || "", ip: req && req.ip }); if (p && p.catch) p.catch(() => {}); } catch { /* an alert never stops a sign-in */ } }
  };
  const blocked = req => { if (blockedOnce(plainIp(req && req.ip))) signin(req, "blocked", false, "too many attempts from one address; it must wait 15 minutes"); };
  const system = (action, detail, extra = {}) => log(Object.assign({ user: "system", cat: "system", action, ok: true, detail }, extra));
  const start = () => { init(); system("system.start", "VibePress " + version + " started"); };

  return { admin: router, capture, log, signin, setSigninHook, blocked, system, start, verify, _maskIp: maskIp, _ipFor: ipFor, _entries: entriesNewestFirst, _archives: archives, _settings: settings, _reset: () => { ready = false; seq = 0; last = "0".repeat(64); activeSince = 0; anon = []; suppressed = 0; blockedSeen = new Map(); failures = 0; lastError = ""; }, _failures: () => failures, CATS, EXPORT_MAX };
};
module.exports.maskIp = maskIp;
module.exports.ipFor = ipFor;

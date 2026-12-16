/* Off-site scheduled backups (Admin > Off-site backups).
   After the daily backup, an optionally encrypted copy goes to an SFTP server or an S3-compatible bucket. See Documentation/off-site-backups.html.
   Files:  data/offsite.json         settings, no secrets (in backups; credentials are not)
           data/offsite-secrets.json credentials and the encryption key, sealed (offsite-secrets.js); NEVER in a backup
           data/offsite-state.json   what was sent, last result, last test restore; NEVER in a backup
   Rules: the local backup is never touched by a failure here; old copies are only deleted when they are this site's own (name starts with vp-<site id>-),
   beyond the keep rules, after a good upload and while the last test restore is not failing; a saved credential is never shown again. */
const fs = require("fs"), path = require("path"), crypto = require("crypto"), express = require("express");
const store = require("./store"), secrets = require("./offsite-secrets"), ocrypto = require("./offsite-crypto"), s3 = require("./offsite-s3"), sftp = require("./offsite-sftp"), onet = require("./offsite-net"), mailer = require("./mailer");

const HOUR = 3600e3, DAY = 24 * HOUR;
const EVERY = { 24: "every day", 48: "every 2 days", 168: "every week" }, TESTS = { 0: "never (not recommended)", 7: "every week", 14: "every 2 weeks", 30: "every month" };
const KINDS = { data: "Data only: posts, pages, settings, the saved look (small; the daily backup)", full: "Entire site + data: also uploaded pictures and built pages", everything: "Everything, including app download files (can be large)" };
const DEFAULTS = { enabled: false, type: "sftp", kind: "data", everyHours: 24, encrypt: false, keepCount: 14, keepDays: 0, testEveryDays: 7, allowPrivate: false, siteId: "",
  sftp: { host: "", port: 22, username: "", path: "vibepress-backups", hostKey: "", auth: "password" }, s3: { endpoint: "", region: "", bucket: "", prefix: "vibepress-backups", pathStyle: true } };
const clip = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n);
const int = (v, lo, hi, d) => { const n = parseInt(v, 10); return Number.isInteger(n) && n >= lo && n <= hi ? n : d; };
const mb = b => b >= 1073741824 ? (b / 1073741824).toFixed(2) + " GB" : (b / 1048576).toFixed(1) + " MB";
const when = t => t ? new Date(t).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "never";
const ago = t => { const m = Math.max(0, Math.round((Date.now() - t) / 60000)); return m < 90 ? m + " min ago" : m < 2880 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " days ago"; };
const rid = () => crypto.randomBytes(6).toString("hex");

/* ---- retention: a pure function, so it can be checked on its own ----
   entries: this site's own copies [{ name, mtimeMs }]. The newest `keepCount` are always kept; a copy beyond that is kept while it is younger than `keepDays`
   (0 = ignore age); `protect` names are never deleted. Returns { keep: [names], remove: [names] }. */
const stampOf = (name, mtimeMs) => { const m = /(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})\.tar\.gz/.exec(name); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : mtimeMs || 0; };
function plan(entries, o) {
  const now = o.now || Date.now(), protect = new Set(o.protect || []), sorted = entries.slice().sort((a, b) => stampOf(b.name, b.mtimeMs) - stampOf(a.name, a.mtimeMs) || (a.name < b.name ? 1 : -1)), keep = [], remove = [];
  sorted.forEach((e, i) => {
    if (i < o.keepCount || protect.has(e.name) || (o.keepDays > 0 && now - stampOf(e.name, e.mtimeMs) < o.keepDays * DAY)) keep.push(e.name); else remove.push(e.name);
  });
  return { keep, remove };
}

module.exports = ({ page, h1, esc, hidden, verifyCsrf, backup, audit }) => {
  const bk = backup, ui = require("./ui");
  let running = null, hostKeyOffer = null;                       // running: { what, since } while a copy is being sent or tested

  /* ---- settings ---- */
  const cfg = () => {
    const raw = store.read("offsite.json", {}), c = Object.assign({}, DEFAULTS, raw, { sftp: Object.assign({}, DEFAULTS.sftp, raw.sftp), s3: Object.assign({}, DEFAULTS.s3, raw.s3) });
    c.enabled = c.enabled === true; c.type = c.type === "s3" ? "s3" : "sftp"; c.kind = KINDS[c.kind] ? c.kind : "data"; c.everyHours = EVERY[c.everyHours] ? +c.everyHours : 24;
    c.keepCount = int(c.keepCount, 1, 365, 14); c.keepDays = int(c.keepDays, 0, 3650, 0); c.testEveryDays = TESTS[c.testEveryDays] !== undefined ? +c.testEveryDays : 7;
    c.encrypt = c.encrypt === true; c.allowPrivate = c.allowPrivate === true; return c;
  };
  const saveCfg = c => store.write("offsite.json", c);
  const siteId = () => { const c = cfg(); if (!/^[0-9a-f]{8}$/.test(c.siteId)) { c.siteId = crypto.randomBytes(4).toString("hex"); saveCfg(c); } return c.siteId; };
  const state = () => Object.assign({ sent: [], failures: 0, nextTry: 0, nextTestTry: 0, lastAttempt: null, lastSuccess: null, lastTest: null, lastPrune: null, kv: 0 }, store.read("offsite-state.json", {}));
  const saveState = st => { st.sent = (st.sent || []).slice(0, 60); store.write("offsite-state.json", st); };
  const sec = () => secrets.read();

  /* what is still missing before it can be switched on */
  const missing = (c, s) => {
    const v = (s && s.values) || {}, out = [];
    if (c.type === "s3") { if (!c.s3.endpoint) out.push("the endpoint"); if (!c.s3.region) out.push("the region"); if (!c.s3.bucket) out.push("the bucket"); if (!v.s3Key || !v.s3Secret) out.push("the access key and secret"); }
    else { if (!c.sftp.host) out.push("the server"); if (!c.sftp.username) out.push("the user name"); if (!c.sftp.hostKey) out.push("the trusted host key"); if (c.sftp.auth === "key" ? !v.sftpKey : !v.sftpPassword) out.push(c.sftp.auth === "key" ? "the private key" : "the password"); }
    if (c.encrypt && !v.encKey) out.push("an encryption key");
    return out;
  };
  const clientFor = (c, s) => {
    const v = s.values;
    if (c.type === "s3") return s3.create({ endpoint: c.s3.endpoint, region: c.s3.region, bucket: c.s3.bucket, prefix: c.s3.prefix, pathStyle: c.s3.pathStyle !== false, allowPrivate: c.allowPrivate, accessKeyId: v.s3Key, secret: v.s3Secret });
    return sftp.create({ host: c.sftp.host, port: c.sftp.port, username: c.sftp.username, path: c.sftp.path, hostKey: c.sftp.hostKey, allowPrivate: c.allowPrivate, password: c.sftp.auth === "key" ? undefined : v.sftpPassword, privateKey: c.sftp.auth === "key" ? v.sftpKey : undefined, passphrase: v.sftpKeyPass });
  };
  const ownRe = () => new RegExp("^vp-" + siteId() + "-(?:auto|tds|offsite)-(?:data|full|everything)-\\d{8}-\\d{4}\\.tar\\.gz(?:\\.vpenc)?$");
  const partRe = () => new RegExp("^vp-" + siteId() + "-(?:auto|tds|offsite)-(?:data|full|everything)-\\d{8}-\\d{4}\\.tar\\.gz(?:\\.vpenc)?\\.part$");
  const own = async client => (await client.list()).filter(e => ownRe().test(e.name));

  /* ---- reporting: audit log and the owner's email ---- */
  const note = (action, ok, target, detail) => { try { if (audit) audit.log({ user: "system", cat: "backup", action, ok, target: clip(target, 120), detail: clip(detail, 240) }); } catch { /* the audit log never stops a backup */ } };
  const tell = (subject, text) => { try { mailer.toOwner("offsite-backup", subject, text).catch(() => {}); } catch { /* no mail set up */ } };

  const hashFile = f => new Promise((ok, no) => { const h = crypto.createHash("sha256"), r = fs.createReadStream(f); r.on("data", d => h.update(d)); r.on("error", no); r.on("end", () => ok(h.digest("hex"))); });
  const rm = f => { try { fs.rmSync(f, { force: true }); } catch { /* already gone */ } };

  /* ---- retention ---- */
  async function prune(client, c, st, keepName) {
    if (st.lastTest && st.lastTest.ok === false) return { ok: true, skipped: "Old copies were kept because the last test restore failed: fix that first, then old copies are cleaned up again.", removed: 0 };
    let all; try { all = await client.list(); } catch (e) { return { ok: false, message: "Could not list the copies to apply the retention rule: " + e.message, removed: 0 }; }
    const mine = all.filter(e => ownRe().test(e.name)), p = plan(mine, { keepCount: c.keepCount, keepDays: c.keepDays, protect: [keepName] });
    let removed = 0; const errors = [];
    for (const name of p.remove) { try { await client.remove(name); removed++; } catch (e) { errors.push(name + ": " + e.message); if (errors.length >= 3) break; } }
    for (const e of all) if (partRe().test(e.name) && Date.now() - e.mtimeMs > DAY) { try { await client.remove(e.name); } catch { /* left for next time */ } }   // an upload that was cut off long ago
    return errors.length ? { ok: false, message: "Some old copies could not be deleted (" + errors[0].slice(0, 140) + ").", removed } : { ok: true, removed, kept: p.keep.length };
  }

  /* ---- sending ---- */
  async function send(reason) {
    if (running) return { ok: false, message: "Another off-site job is running (" + running.what + ")." };
    const c = cfg(), s = sec(), need = missing(c, s);
    if (!s.ok) return { ok: false, message: s.problem };
    if (need.length) return { ok: false, message: "Not ready: " + need.join(", ") + " still needed." };
    running = { what: "sending a copy", since: Date.now() }; const t0 = Date.now(), temp = []; let st = state(), src = "";
    try {
      const auto = bk.list().filter(b => /^auto-data-/.test(b.n))[0];
      let file, label, srcT = Date.now();
      if (c.kind === "data" && auto && Date.now() - auto.t < 36 * HOUR && !(st.lastSuccess && st.lastSuccess.srcT >= auto.t)) { file = bk.bfile(auto.n); label = auto.n; srcT = auto.t; }      // the daily backup that was just made
      else { label = await bk.make(c.kind, false, "offsite"); file = bk.bfile(label); temp.push(file); }
      src = label; if (!file) throw new Error("The backup file to send could not be found.");
      const size0 = fs.statSync(file).size, free = bk.freeSpace();
      if (c.encrypt && free !== null && free < size0 * 1.05 + 64 * 1048576) throw new Error("Not enough free disk space to make the encrypted copy (" + mb(size0) + " needed, " + mb(free) + " free in the backup folder).");
      let outFile = file, info;
      if (c.encrypt) { outFile = path.join(bk.dir, "offsite-" + rid() + ".part"); temp.push(outFile); info = await ocrypto.encryptFile(file, outFile, s.values.encKey); info.size = info.bytes; }
      else info = { size: fs.statSync(file).size, sha256: await hashFile(file) };
      const remote = "vp-" + siteId() + "-" + label.replace(/\.tar\.gz$/, "") + ".tar.gz" + (c.encrypt ? ".vpenc" : "");
      const client = clientFor(c, s);
      await client.put(outFile, remote, { size: info.size, sha256: info.sha256 });
      st = state(); st.sent.unshift({ name: remote, size: info.size, sha256: info.sha256, t: Date.now(), encrypted: c.encrypt, kv: c.encrypt ? st.kv : 0, kind: c.kind });
      st.lastSuccess = { t: Date.now(), name: remote, size: info.size, ms: Date.now() - t0, srcT, encrypted: c.encrypt, where: client.where() }; st.lastAttempt = { t: Date.now(), ok: true, message: "Sent " + remote }; st.failures = 0; st.nextTry = 0;
      const pr = await prune(client, c, st, remote); st.lastPrune = Object.assign({ t: Date.now() }, pr);
      saveState(st); note("offsite.send", true, remote, `${mb(info.size)} to ${client.where()}${c.encrypt ? ", encrypted" : ""}${pr.removed ? "; " + pr.removed + " old removed" : ""} (${reason})`);
      if (!st.lastTest || (c.encrypt && st.lastTest.kv !== st.kv)) setImmediate(() => testRestore("first copy").catch(() => {}));   // the first copy (or the first with a new key) is proven right away
      return { ok: true, message: "Sent " + remote + " (" + mb(info.size) + ")." };
    } catch (e) {
      st = state(); st.failures = (st.failures || 0) + 1; const msg = clip(e.message, 300) || "Unknown error";
      st.lastAttempt = { t: Date.now(), ok: false, message: msg, source: src }; st.nextTry = Date.now() + (st.failures >= 4 ? 0 : Math.min(6, 2 ** (st.failures - 1)) * HOUR);   // retry after 1, 2, 4 hours; then wait for the next scheduled time
      saveState(st); note("offsite.send", false, src, msg + " (attempt " + st.failures + ")");
      if (st.failures === 3) tell("Off-site backup is failing", `The last 3 attempts to send a backup copy off-site failed.\nLast message: ${msg}\n\nOpen Admin > Off-site backups to see the details. Your local backups are unaffected.`);
      return { ok: false, message: msg };
    } finally { temp.forEach(rm); running = null; }
  }

  /* ---- test restore ---- */
  async function testRestore(reason) {
    if (running) return { ok: false, message: "Another off-site job is running (" + running.what + ")." };
    const c = cfg(), s = sec(); if (!s.ok) return { ok: false, message: s.problem };
    const need = missing(c, s); if (need.length) return { ok: false, message: "Not ready: " + need.join(", ") + " still needed." };
    running = { what: "testing a restore", since: Date.now() }; const t0 = Date.now(), temp = []; let name = "";
    try {
      const client = clientFor(c, s), copies = (await own(client)).sort((a, b) => stampOf(b.name, b.mtimeMs) - stampOf(a.name, a.mtimeMs));
      if (!copies.length) throw new Error("There are no copies of this site on the server yet, so there is nothing to test.");
      name = copies[0].name; const st0 = state(), rec = st0.sent.find(x => x.name === name), enc = /\.vpenc$/.test(name);
      const dl = path.join(bk.dir, "offsite-test-" + rid() + ".part"); temp.push(dl);
      const got = await client.get(name, dl);
      if (rec && rec.size !== got.bytes) throw new Error("The copy on the server is " + got.bytes + " bytes but " + rec.size + " bytes were sent: it was cut short or changed.");
      if (rec && rec.sha256 && rec.sha256 !== got.sha256) throw new Error("The copy on the server is not the copy that was sent (its checksum differs): it was changed or damaged after the upload.");
      let archive = dl;
      if (enc) {
        if (!s.values.encKey) throw new Error("The newest copy is encrypted, but no key is saved here to open it.");
        if (rec && rec.kv && rec.kv !== st0.kv) throw new Error("The newest copy was encrypted with an earlier key than the one saved now. Send a new copy, then test again.");
        archive = path.join(bk.dir, "offsite-test-" + rid() + ".tar.gz.part"); temp.push(archive);
        try { await ocrypto.decryptFile(dl, archive, s.values.encKey); } catch (e) { throw new Error("The copy could not be decrypted: " + e.message); }
      } else if (ocrypto.isEncrypted(dl)) throw new Error("The newest copy on the server is encrypted, but encryption is not set up here.");
      const v = await bk.verify(archive);
      if (!v.ok) throw new Error("The copy opens, but " + v.badJson.length + " data file" + (v.badJson.length === 1 ? " is" : "s are") + " damaged (" + v.badJson.slice(0, 3).join(", ") + ").");
      const st = state(); st.lastTest = { t: Date.now(), ok: true, name, bytes: got.bytes, files: v.files, brand: v.brand, encrypted: enc, ms: Date.now() - t0, kv: st.kv, reason }; st.nextTestTry = 0; saveState(st);
      note("offsite.test", true, name, `restore test passed: ${v.files} files, ${mb(v.bytes)} unpacked (${reason})`);
      return { ok: true, message: `Test restore passed: ${name} was downloaded${enc ? ", decrypted" : ""} and unpacked with ${v.files} files, and every check a real restore runs came out clean. Nothing on this site was changed.` };
    } catch (e) {
      const msg = clip(e.message, 300) || "Unknown error", st = state(); st.lastTest = { t: Date.now(), ok: false, name, message: msg, ms: Date.now() - t0, kv: st.kv, reason }; st.nextTestTry = Date.now() + 6 * HOUR; saveState(st);
      note("offsite.test", false, name, msg); tell("Off-site backup test restore FAILED", `A copy of your site on the off-site server could not be restored in a test.\n${name ? "Copy: " + name + "\n" : ""}Problem: ${msg}\n\nNo old copies are deleted while this is failing. Open Admin > Off-site backups for details.`);
      return { ok: false, message: msg };
    } finally { temp.forEach(rm); running = null; }
  }

  /* ---- the schedule: checked every 10 minutes; also right after the daily backup ---- */
  async function tick(reason) {
    const c = cfg(); if (!c.enabled || running) return;
    const st = state(), now = Date.now();
    if ((!st.lastSuccess || now - st.lastSuccess.t >= c.everyHours * HOUR - HOUR) && now >= (st.nextTry || 0)) { await send(reason || "schedule"); return; }
    if (c.testEveryDays > 0 && st.lastSuccess && (!st.lastTest || now - st.lastTest.t >= c.testEveryDays * DAY - HOUR) && now >= (st.nextTestTry || 0)) await testRestore("schedule");
  }
  const start = () => {
    try { for (const f of fs.readdirSync(bk.dir)) if (/^offsite-.*\.part$/.test(f)) rm(path.join(bk.dir, f)); } catch { /* no folder yet */ }     // left over from a stop in the middle of a job
    bk.setHooks({ afterDaily: () => { tick("daily backup").catch(() => {}); } });
    setTimeout(() => tick("start").catch(() => {}), 2 * 60000).unref(); setInterval(() => tick("timer").catch(() => {}), 10 * 60000).unref();
  };
  // one line for the Dashboard tile
  const summary = () => {
    const c = cfg(), st = state(); if (!c.enabled) return "Off";
    if (running) return "Working: " + running.what;
    if (st.lastTest && st.lastTest.ok === false) return "Test restore FAILED";
    if (st.failures) return "Last copy FAILED";
    if (!st.lastSuccess) return "On: no copy sent yet";
    if (Date.now() - st.lastSuccess.t > c.everyHours * HOUR * 2 + 6 * HOUR) return "Overdue: last copy " + ago(st.lastSuccess.t);
    return "On: last copy " + ago(st.lastSuccess.t);
  };

  /* ---- the page ---- */
  const input = (name, label, v, o = {}) => `<label>${label}<input name="${name}" value="${esc(v == null ? "" : v)}"${o.type ? ` type="${o.type}"` : ""}${o.max ? ` maxlength="${o.max}"` : ""}${o.ph ? ` placeholder="${esc(o.ph)}"` : ""}${o.ac ? ` autocomplete="${o.ac}"` : ' autocomplete="off"'}${o.req ? " required" : ""}${o.small ? ` style="max-width:8rem"` : ""}>${o.help ? `<span class="meta" style="font-weight:400">${o.help}</span>` : ""}</label>`;
  const check = (name, text, on, help) => `<label style="display:flex;gap:.5rem;align-items:center"><input type="checkbox" name="${name}" value="1" style="width:auto"${on ? " checked" : ""}> ${text}</label>${help ? `<p class="meta">${help}</p>` : ""}`;
  const select = (name, label, opts, cur) => `<label>${label}<select name="${name}">${Object.entries(opts).map(([k, t]) => `<option value="${esc(k)}"${String(k) === String(cur) ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
  const savedLine = (s, key, what) => s.saved[key] ? `<span class="meta" style="font-weight:400">${what} saved ${esc(when(Date.parse(s.saved[key])))}. It is never shown again; leave this empty to keep it, or type a new one to replace it.</span>` : `<span class="meta" style="font-weight:400">Not saved yet.</span>`;
  const secret = (name, label, s, key, what, o = {}) => `<label>${label}<${o.area ? `textarea name="${name}" rows="5" autocomplete="off" spellcheck="false" placeholder="${s.saved[key] ? "Saved: leave empty to keep it" : "-----BEGIN OPENSSH PRIVATE KEY-----"}"></textarea>` : `input name="${name}" type="password" autocomplete="new-password" maxlength="${o.max || 200}" placeholder="${s.saved[key] ? "Saved: leave empty to keep it" : ""}">`}${savedLine(s, key, what)}</label>`;

  const view = (req, r = {}) => {
    const c = cfg(), s = sec(), st = state(), need = missing(c, s), lt = st.lastTest, ls = st.lastSuccess, la = st.lastAttempt;
    const status = [];
    if (!s.ok) status.push(`<p class="err">${esc(s.problem)}</p>`);
    status.push(`<p><strong>${c.enabled ? "On" : "Off"}.</strong> ${c.enabled ? `A copy is sent ${EVERY[c.everyHours]}${c.kind === "data" ? ", right after the daily backup" : ""}, to ${c.type === "s3" ? "an S3-compatible bucket" : "an SFTP server"}${c.encrypt ? ", encrypted" : ", <strong>not encrypted</strong>"}.` : "Nothing is sent off this server until you switch it on below."}</p>`);
    if (running) status.push(`<p class="meta">Working: ${esc(running.what)} (started ${esc(ago(running.since))}). This page reloads by itself.</p>`);
    status.push(ls ? `<p>Last copy sent: <strong>${esc(when(ls.t))}</strong> (${esc(ago(ls.t))}), ${mb(ls.size)}, ${esc(ls.name)}${ls.encrypted ? ", encrypted" : ""}, in ${Math.max(1, Math.round(ls.ms / 1000))} s.</p>` : '<p class="meta">No copy has been sent yet.</p>');
    if (st.failures && la && !la.ok) status.push(`<p class="err">The last attempt failed (${esc(st.failures)} in a row): ${esc(la.message)}${st.nextTry > Date.now() ? ` Next try: ${esc(when(st.nextTry))}.` : ""}</p>`);
    if (c.enabled && ls && Date.now() - ls.t > c.everyHours * HOUR * 2 + 6 * HOUR && !running) status.push(`<p class="err">No copy has been sent for ${esc(ago(ls.t).replace(" ago", ""))}, which is longer than planned.</p>`);
    status.push(lt ? (lt.ok ? `<p>Last test restore: <strong>passed</strong> ${esc(when(lt.t))} (${esc(lt.name)}, ${lt.files} files).</p>` : `<p class="err">Last test restore: <strong>FAILED</strong> ${esc(when(lt.t))}: ${esc(lt.message)} Old copies are not deleted while this fails.</p>`) : '<p class="meta">No test restore has run yet. The first one runs right after the first copy is sent.</p>');
    if (st.lastPrune && st.lastPrune.message) status.push(`<p class="err">Retention: ${esc(st.lastPrune.message)}</p>`); else if (st.lastPrune && st.lastPrune.skipped) status.push(`<p class="meta">Retention: ${esc(st.lastPrune.skipped)}</p>`); else if (st.lastPrune && st.lastPrune.removed) status.push(`<p class="meta">Retention: removed ${st.lastPrune.removed} old cop${st.lastPrune.removed === 1 ? "y" : "ies"} on the last run.</p>`);
    const result = r.message ? `<p class="${r.ok ? "note" : "err"}" role="${r.ok ? "status" : "alert"}">${esc(r.message)}</p>${(r.warnings || []).map(w => `<p class="err">${esc(w)}</p>`).join("")}` : "";
    const keyBox = r.newKey ? `<div class="card" role="alert" style="padding:1rem;border:3px solid var(--orange);border-radius:1rem"><h2>Write down your backup key now</h2><p>This is the only time it is shown. Without it the encrypted copies cannot be opened, and this server will not show it again.</p><p><code style="font-size:1.3rem;user-select:all">${esc(r.newKey)}</code></p><p class="meta">Keep it somewhere that is not this server: a password manager, or on paper in a safe place.</p></div>` : "";
    const hk = hostKeyOffer ? `<div class="card" role="status" style="padding:1rem;border:3px solid var(--blue);border-radius:1rem"><h2>Is this your server's key?</h2><p>${esc(hostKeyOffer.host)}:${esc(hostKeyOffer.port)} presented:</p><p><code>${esc(hostKeyOffer.fp)}</code></p><p>Compare it with the fingerprint your provider shows (or run <code>ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</code> on the server). Only trust it if they match.</p><form method="post" action="/admin/offsite/trust" style="max-width:none">${hidden(req)}<input type="hidden" name="fp" value="${esc(hostKeyOffer.fp)}"><input type="hidden" name="host" value="${esc(hostKeyOffer.host)}"><input type="hidden" name="port" value="${esc(hostKeyOffer.port)}"><button>They match: trust this key</button></form></div>` : "";
    const hasKey = !!s.values.encKey;
    const body = `${h1("Off-site backups")}<p><a href="/admin/backup/">&larr; Backup</a></p>${result}${keyBox}
<h2 class="cat">Status</h2>${status.join("")}
<form method="post" action="/admin/offsite/save" class="wide" autocomplete="off">${hidden(req)}
<h2 class="cat">Switch on</h2>${check("enabled", "Send a copy of my backups off this server", c.enabled, need.length ? `Still needed before it can be switched on: ${esc(need.join(", "))}.` : "")}
<h2 class="cat">Where to send it</h2>
${select("type", "Kind of target", { sftp: "SFTP server (any server you can sign in to over SSH)", s3: "S3-compatible bucket (Amazon S3, Backblaze B2, Cloudflare R2, Wasabi, MinIO, ...)" }, c.type)}
<fieldset><legend>SFTP</legend>
${input("sftp_host", "Server name", c.sftp.host, { max: 253, ph: "backup.example.com" })}${input("sftp_port", "Port", c.sftp.port, { max: 5, small: true })}${input("sftp_user", "User name", c.sftp.username, { max: 64 })}${input("sftp_path", "Folder on the server", c.sftp.path, { max: 300, help: "Made if it is missing. Only files named <code>vp-" + esc(siteId()) + "-...</code> in it are ever deleted." })}
${select("sftp_auth", "Sign in with", { password: "Password", key: "Private key" }, c.sftp.auth)}
${secret("sftp_password", "Password", s, "sftpPassword", "A password is")}${secret("sftp_key", "Private key (paste the whole key)", s, "sftpKey", "A private key is", { area: true })}${secret("sftp_keypass", "Private key passphrase (only if the key has one)", s, "sftpKeyPass", "A passphrase is")}
<p>Trusted host key: ${c.sftp.hostKey ? `<code>${esc(c.sftp.hostKey)}</code>` : "<strong>none yet</strong>"}. <span class="meta">Use "Look up the host key" further down; nothing connects without one.</span></p></fieldset>
<fieldset><legend>S3-compatible bucket</legend>
${input("s3_endpoint", "Endpoint", c.s3.endpoint, { max: 200, ph: "https://s3.us-west-004.backblazeb2.com", help: "The service's S3 address, from its documentation. Amazon S3: https://s3.REGION.amazonaws.com" })}${input("s3_region", "Region", c.s3.region, { max: 41, ph: "us-west-004" })}${input("s3_bucket", "Bucket", c.s3.bucket, { max: 63 })}${input("s3_prefix", "Folder inside the bucket (optional)", c.s3.prefix, { max: 200 })}
${check("s3_pathstyle", "Use path-style addresses (right for most services; untick only if yours asks for bucket.endpoint names)", c.s3.pathStyle !== false)}
${secret("s3_key", "Access key ID", s, "s3Key", "An access key ID is", { max: 128 })}${secret("s3_secret", "Secret access key", s, "s3Secret", "A secret key is", { max: 128 })}
<p class="meta">Give these keys only the rights to list, read, write and delete in this one bucket.</p></fieldset>
${check("allow_private", "This target is on my own network (allows private addresses such as 192.168.x.x, and http:// for S3)", c.allowPrivate, "Leave this off for any service on the internet.")}
<h2 class="cat">What to send, and when</h2>
${select("kind", "What to send", KINDS, c.kind)}${select("every", "How often", EVERY, c.everyHours)}
<h2 class="cat">Encryption</h2>${check("encrypt", "Encrypt copies before they leave this server (AES-256-GCM)", c.encrypt, hasKey ? `A key is saved (${esc(when(Date.parse(s.saved.encKey)))}). Without encryption, whoever can read the storage can read your site's data.` : "Set a key with one of the forms below first. Without encryption, whoever can read the storage can read your site's data.")}
<h2 class="cat">Keep how many copies</h2>
${input("keep_count", "Always keep the newest", c.keepCount, { max: 3, small: true, help: "copies (1 to 365)" })}${input("keep_days", "Also keep any copy younger than (days)", c.keepDays, { max: 4, small: true, help: "0 = ignore age. Copies are only deleted when they are beyond the newest copies above AND older than this." })}
<h2 class="cat">Test restore</h2>${select("test_every", "Prove the newest copy can be restored", TESTS, c.testEveryDays)}<p class="meta">Each test downloads the newest copy, opens it with your key and unpacks it in a scratch folder with the same checks a real restore makes. Nothing on this site is changed. Some providers charge for the download.</p>
<div style="display:flex;gap:1rem;flex-wrap:wrap"><button name="go" value="save">Save settings</button><button name="go" value="test">Save and test the connection</button></div></form>
<h2 class="cat">Actions</h2>
<div class="row"><form method="post" action="/admin/offsite/send" class="inline">${hidden(req)}<button${running || !c.enabled ? " disabled" : ""}>Send a copy now</button></form><form method="post" action="/admin/offsite/test" class="inline">${hidden(req)}<button${running || !c.enabled ? " disabled" : ""}>Run a test restore now</button></form><span class="meta">${c.enabled ? "These run in the background." : "Switch it on and save first."}</span></div>
<div class="row"><form method="post" action="/admin/offsite/hostkey" class="inline">${hidden(req)}<button>Look up the SFTP host key</button></form><span class="meta">Connects to the saved server and shows its key to compare. Save the server name first.</span></div>${hk}
<h2 class="cat">Backup key</h2><p class="meta">${hasKey ? "A key is saved on this server (sealed, never in a backup, never shown again). Keep your own copy elsewhere: if this server is lost, the key on it is lost too." : "No key yet."} <strong>Changing the key does not change copies already sent:</strong> they still need the key they were made with.</p>
<div class="row"><form method="post" action="/admin/offsite/newkey" class="inline">${hidden(req)}<button>Make me a key</button>${hasKey ? ` <label style="display:inline-flex;gap:.4rem;align-items:center"><input type="checkbox" name="replace" value="1" style="width:auto"> I understand the old key stays needed</label>` : ""}</form></div>
<form method="post" action="/admin/offsite/setkey" class="wide" style="max-width:30rem">${hidden(req)}<label>Or use my own key (12 or more characters)<input name="key" type="password" autocomplete="new-password" maxlength="256"></label><label>Type it again<input name="key2" type="password" autocomplete="new-password" maxlength="256"></label>${hasKey ? check("replace", "I understand the old key stays needed for older copies", false) : ""}<button>Save my key</button></form>
<h2 class="cat">Forget the target's credentials</h2><form method="post" action="/admin/offsite/forget" class="inline">${hidden(req)}<label style="display:flex;gap:.5rem;align-items:center"><input type="checkbox" name="sure" value="1" style="width:auto"> Remove the saved password, private key and S3 keys (not the backup key)</label><button class="danger">Forget them</button></form>
<h2 class="cat">Opening a copy yourself</h2><p class="meta">An encrypted copy ends in <code>.vpenc</code>. On any machine with Node.js: <code>VP_BACKUP_KEY="your key" node app/offsite-decrypt.js copy.tar.gz.vpenc</code> makes the normal <code>.tar.gz</code>, which Admin &gt; Backup can restore. <a href="/admin/backup/">Backup page</a></p>`;
    return page("Off-site backups", body, { head: ui + (running ? '<meta http-equiv="refresh" content="8">' : "") });
  };

  /* ---- reading the form ---- */
  function readForm(b, c, s) {
    const errors = [], n = JSON.parse(JSON.stringify(c)), patch = {};
    n.type = b.type === "s3" ? "s3" : "sftp"; n.kind = KINDS[b.kind] ? b.kind : c.kind; n.everyHours = EVERY[b.every] ? +b.every : c.everyHours;
    n.enabled = b.enabled === "1"; n.encrypt = b.encrypt === "1"; n.allowPrivate = b.allow_private === "1";
    n.keepCount = int(b.keep_count, 1, 365, null); if (n.keepCount === null) { errors.push("Keep a number of copies from 1 to 365."); n.keepCount = c.keepCount; }
    n.keepDays = int(b.keep_days === "" ? "0" : b.keep_days, 0, 3650, null); if (n.keepDays === null) { errors.push("The number of days is from 0 to 3650."); n.keepDays = c.keepDays; }
    n.testEveryDays = TESTS[b.test_every] !== undefined ? +b.test_every : c.testEveryDays;
    n.sftp.host = clip(b.sftp_host, 253); n.sftp.port = clip(b.sftp_port, 5) || "22"; n.sftp.username = clip(b.sftp_user, 64); n.sftp.path = sftp.pathClean(clip(b.sftp_path, 300)); n.sftp.auth = b.sftp_auth === "key" ? "key" : "password";
    n.s3.endpoint = clip(b.s3_endpoint, 200); n.s3.region = clip(b.s3_region, 41); n.s3.bucket = clip(b.s3_bucket, 63); n.s3.prefix = s3.prefixClean(clip(b.s3_prefix, 200)); n.s3.pathStyle = b.s3_pathstyle === "1";
    if (n.type === "sftp") {
      const h = onet.hostProblem(n.sftp.host); if (h) errors.push("SFTP: " + h); const p = sftp.portProblem(n.sftp.port); if (p) errors.push("SFTP: " + p); else n.sftp.port = +n.sftp.port;
      if (!n.sftp.username || /[\s\u0000:@\/\\]/.test(n.sftp.username)) errors.push("SFTP: enter the user name (no spaces, colons or slashes)."); const pp = sftp.pathProblem(n.sftp.path); if (pp) errors.push("SFTP: " + pp);
      if (n.sftp.host !== c.sftp.host || +n.sftp.port !== +c.sftp.port) n.sftp.hostKey = "";           // another server: its key must be looked up and trusted again
    } else { n.sftp.port = int(n.sftp.port, 1, 65535, 22); if (n.sftp.host !== c.sftp.host || n.sftp.port !== c.sftp.port) n.sftp.hostKey = ""; }
    if (n.type === "s3") {
      try { s3.endpoint(n.s3.endpoint, n.allowPrivate); } catch (e) { errors.push(e.message); }
      const rp = s3.regionProblem(n.s3.region), bp = s3.bucketProblem(n.s3.bucket), fp = s3.prefixProblem(n.s3.prefix); if (rp) errors.push(rp); if (bp) errors.push(bp); if (fp) errors.push(fp);
    }
    if (b.sftp_password) patch.sftpPassword = String(b.sftp_password).slice(0, 200);
    if (b.sftp_keypass) patch.sftpKeyPass = String(b.sftp_keypass).slice(0, 200);
    if (b.sftp_key) { const k = String(b.sftp_key).replace(/\r\n?/g, "\n").trim() + "\n", pe = sftp.keyProblem(k, patch.sftpKeyPass || s.values.sftpKeyPass); if (pe) errors.push("SFTP: " + pe); else patch.sftpKey = k; }
    if (b.s3_key) patch.s3Key = clip(b.s3_key, 128); if (b.s3_secret) patch.s3Secret = String(b.s3_secret).trim().slice(0, 128);
    return { errors, n, patch };
  }
  const apply = (n, patch, errors) => {
    n.siteId = siteId(); if (Object.keys(patch).length) secrets.update(patch);
    const s = sec(), need = missing(n, s); let msg = "";
    if (n.enabled && need.length) { n.enabled = false; msg = "Saved, but not switched on yet: still needed: " + need.join(", ") + "."; }
    saveCfg(n); return msg;
  };

  const admin = express.Router();
  admin.get("/", (req, res) => res.send(view(req)));
  admin.post("/save", verifyCsrf, async (req, res) => {
    const c = cfg(), s = sec(), { errors, n, patch } = readForm(req.body || {}, c, s);
    if (errors.length) return res.status(400).send(view(req, { ok: false, message: "Nothing was saved: " + errors.join(" ") }));
    const msg = apply(n, patch, errors); hostKeyOffer = null;
    if (req.body.go !== "test") return res.send(view(req, { ok: !msg, message: msg || "Settings saved." }));
    const s2 = sec(), need = missing(Object.assign({}, n, { encrypt: false }), s2); if (need.length) return res.send(view(req, { ok: false, message: (msg ? msg + " " : "") + "The connection was not tested: still needed: " + need.join(", ") + "." }));
    try { const r = await clientFor(n, s2).test("vp-" + siteId() + "-connection-test.txt"); res.send(view(req, { ok: true, message: "Settings saved. The connection works: this site can sign in, write and " + (r.warnings.length ? "(see below)" : "delete") + " in the folder.", warnings: r.warnings })); }
    catch (e) { res.send(view(req, { ok: false, message: "Settings saved, but the connection test failed: " + e.message })); }
  });
  admin.post("/hostkey", verifyCsrf, async (req, res) => {
    const c = cfg(); const h = onet.hostProblem(c.sftp.host) || sftp.portProblem(c.sftp.port);
    if (h) return res.status(400).send(view(req, { ok: false, message: "Save the SFTP server name and port first. " + h }));
    try { hostKeyOffer = { fp: await sftp.lookupHostKey({ host: c.sftp.host, port: c.sftp.port, allowPrivate: c.allowPrivate }), host: c.sftp.host, port: c.sftp.port }; res.send(view(req, { ok: true, message: "The server answered. Compare the key below with the one your provider publishes." })); }
    catch (e) { hostKeyOffer = null; res.status(502).send(view(req, { ok: false, message: "Could not look up the host key: " + e.message })); }
  });
  admin.post("/trust", verifyCsrf, (req, res) => {
    const c = cfg(), fp = String(req.body.fp || "").trim();
    if (!sftp.fingerprintOk(fp) || String(req.body.host) !== c.sftp.host || String(req.body.port) !== String(c.sftp.port)) return res.status(400).send(view(req, { ok: false, message: "That key does not belong to the saved server any more. Look it up again." }));
    c.sftp.hostKey = fp; saveCfg(c); hostKeyOffer = null; note("offsite.hostkey", true, c.sftp.host, "host key trusted " + fp); res.send(view(req, { ok: true, message: "Host key trusted. Every connection must now present exactly this key." }));
  });
  const keyChange = (req, res, pass) => {
    const s = sec(), had = !!s.values.encKey;
    if (had && req.body.replace !== "1") return res.status(400).send(view(req, { ok: false, message: "A key is already saved. Tick \"I understand the old key stays needed\" to replace it." }));
    secrets.update({ encKey: pass }); const st = state(); st.kv = (st.kv || 0) + 1; saveState(st);
    note("offsite.key", true, "", had ? "backup key replaced" : "backup key set"); return true;
  };
  admin.post("/newkey", verifyCsrf, (req, res) => { const k = ocrypto.generatePassphrase(); if (keyChange(req, res, k) === true) res.send(view(req, { ok: true, message: "A new backup key was made and saved on this server.", newKey: k })); });
  admin.post("/setkey", verifyCsrf, (req, res) => {
    const k = String((req.body || {}).key || ""), pe = ocrypto.passphraseProblem(k);
    if (pe) return res.status(400).send(view(req, { ok: false, message: pe })); if (k !== String(req.body.key2 || "")) return res.status(400).send(view(req, { ok: false, message: "The two keys are not the same." }));
    if (keyChange(req, res, k) === true) res.send(view(req, { ok: true, message: "Your backup key was saved on this server. It is never shown again, so keep your own copy." }));
  });
  admin.post("/forget", verifyCsrf, (req, res) => {
    if (req.body.sure !== "1") return res.status(400).send(view(req, { ok: false, message: "Tick the box to confirm." }));
    secrets.update({ sftpPassword: null, sftpKey: null, sftpKeyPass: null, s3Key: null, s3Secret: null }); const c = cfg(); c.enabled = false; saveCfg(c); note("offsite.forget", true, "", "saved credentials removed; off-site backups switched off");
    res.send(view(req, { ok: true, message: "The saved credentials were removed and off-site backups were switched off." }));
  });
  admin.post("/send", verifyCsrf, (req, res) => { const c = cfg(); if (!c.enabled) return res.status(400).send(view(req, { ok: false, message: "Switch it on and save first." })); if (running) return res.send(view(req, { ok: false, message: "A job is already running." })); send("manual").catch(() => {}); res.send(view(req, { ok: true, message: "Sending a copy now. This page reloads by itself; the result appears under Status." })); });
  admin.post("/test", verifyCsrf, (req, res) => { const c = cfg(); if (!c.enabled) return res.status(400).send(view(req, { ok: false, message: "Switch it on and save first." })); if (running) return res.send(view(req, { ok: false, message: "A job is already running." })); testRestore("manual").catch(() => {}); res.send(view(req, { ok: true, message: "Testing a restore now. This page reloads by itself; the result appears under Status." })); });

  /* status(): what watch.js needs to know (0.27.0) */
  const status = () => { const c = cfg(), st = state(); return { enabled: !!c.enabled, everyHours: c.everyHours, lastSuccess: st.lastSuccess ? st.lastSuccess.t : 0, failures: st.failures || 0 }; };
  return { admin, start, tick, send, testRestore, summary, status, _plan: plan, _cfg: cfg, _state: state, _prune: prune, _missing: missing, _running: () => running };
};
module.exports.plan = plan;

/* Admin > Email: the outgoing mail server (SMTP), a test message, and a short log of what was sent.
   Settings: data/email.json (no secret; in data backups). The password: sealed in data/email-secrets.json (email-secrets.js), never in a backup, never shown again.
   The log: data/email-log.json (what kind, to whom (masked), worked or not; never a message). What mail is for: see mailer.js and Documentation/email.html. */
const express = require("express"), store = require("./store"), mailer = require("./mailer"), secrets = require("./email-secrets"), onet = require("./offsite-net"), notify = require("./notify");

const clip = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n);
const when = t => t ? new Date(t).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "";
const KIND = { signin: "Sign-in alert", watch: "Health alert", alert: "Alert", "alert-test": "Test alert", test: "Test message", invite: "Invitation link", reset: "Password reset link", notice: "Account notice" };
const kindName = k => KIND[k] || (/^owner:/.test(k) ? "To you: " + k.slice(6) : k);

module.exports = ({ page, h1, esc, hidden, verifyCsrf, SITE_URL = "", siteName = () => "VibePress", watch = null }) => {
  const ui = require("./ui");

  const alertsSection = req => {
    const n = notify.settings(), res = watch ? watch.results() : [], sent = notify.lastResults().slice(0, 8), who = notify.recipients().map(a => mailer.mask(a)), lines = notify.banners();
    const num = (name, label, v, lo, hi) => `<label>${label}<input type="number" name="${name}" min="${lo}" max="${hi}" value="${esc(v)}"></label>`;
    const rows = res.length ? `<table class="perm"><thead><tr><th>Check</th><th>Result</th></tr></thead><tbody>${res.map(x => `<tr><td>${esc(x.key)}</td><td>${x.ok ? "Fine" : "<strong>Problem:</strong> " + esc(x.text)}</td></tr>`).join("")}</tbody></table><p class="meta">Last run ${esc(when(res[0].at))}.</p>` : '<p class="meta">The checks have not run yet. The first run is 2 minutes after the program starts; then every 30 minutes.</p>';
    return `<h2 id="alerts">Alerts</h2>
<p class="meta">VibePress watches the things that quietly go wrong (disk space, the HTTPS certificate, backups, waiting updates, broken links) and emails you once a week while a problem lasts. A problem also shows as a red line on the dashboard, with or without email. Sign-in alerts are set on <a href="/admin/users/">Admin &gt; Users</a>.</p>
<form method="post" action="/admin/email/alerts">${hidden(req)}
<label style="display:flex;gap:.5rem;align-items:center;font-weight:600"><input type="checkbox" name="enabled" value="1"${n.enabled ? " checked" : ""} style="width:auto"> Send alert emails</label>
<label>Who gets them<select name="to">${Object.entries(notify.RECIPIENTS).map(([k, v]) => `<option value="${k}"${k === n.to ? " selected" : ""}>${esc(v)}</option>`).join("")}</select></label>
${num("diskMinMb", "Warn when free disk space is below (MB)", n.diskMinMb, 50, 1000000)}${num("diskMinPercent", "... or below this percent of the disk", n.diskMinPercent, 1, 50)}
${num("certDays", "Warn when the HTTPS certificate has fewer days left than", n.certDays, 1, 60)}${num("backupHours", "Warn when the newest local backup is older than (hours)", n.backupHours, 25, 1440)}
${num("linksBroken", "Warn when the link check finds this many broken links", n.linksBroken, 1, 5000)}
<label style="display:flex;gap:.5rem;align-items:center;font-weight:400"><input type="checkbox" name="updates" value="1"${n.updates ? " checked" : ""} style="width:auto"> Tell me when a newer VibePress is waiting (known only while Admin &gt; Updates automatic checking is on)</label>
<button>Save alert settings</button></form>
<p class="meta">Alerts would go to: ${who.length ? esc(who.join(", ")) : "nobody yet (put your address in the field above, or give an administrator an email address)"}. ${mailer.canSend() ? "" : "Email is not set up, so nothing can be mailed yet."}</p>
${lines.length ? `<p><strong>Showing on the dashboard now:</strong></p><ul>${lines.map(l => `<li>${esc(l.text)}</li>`).join("")}</ul>` : ""}
<form method="post" action="/admin/email/alerts/test" style="display:inline">${hidden(req)}<button>Send a test alert</button></form> <form method="post" action="/admin/email/alerts/run" style="display:inline">${hidden(req)}<button>Check everything now</button></form>
<h3>Last results</h3>${rows}${sent.length ? `<h3>Alerts sent</h3><ul>${sent.map(x => `<li>${esc(when(x.t))}: ${esc(x.subject)} (${x.sent} sent${x.failed ? ", " + x.failed + " failed" : ""})</li>`).join("")}</ul>` : ""}`;
  };

  const view = (req, flash) => {
    const s = mailer.settings(), d = mailer.describe(), sec = secrets.read(), saved = sec.ok && sec.saved && sec.saved.smtpPassword, log = mailer.log().slice(0, 25);
    const local = /^https?:\/\/(localhost|127\.|0\.0\.0\.0)/i.test(SITE_URL) || !SITE_URL;
    const state = d.source === "admin" ? `<p class="note">Email is <strong>on</strong>, using the server <code>${esc(d.host)}</code> set here.</p>`
      : d.source === "env" ? `<p class="note">Email is <strong>on</strong>, using <code>SMTP_URL</code> from the <code>.env</code> file (<code>${esc(d.host)}</code>). Switching on the form below replaces it.</p>`
      : '<p class="err">Email is <strong>off</strong>. Comment alerts, backup failure alerts, invitation emails and password reset emails are not sent.</p>';
    const f = flash ? `<p class="${flash.ok ? "note" : "err"}" role="${flash.ok ? "status" : "alert"}">${esc(flash.message)}${flash.hint ? " " + esc(flash.hint) : ""}</p>` : "";
    const rows = log.length ? `<table class="perm"><thead><tr><th>When</th><th>What</th><th>To</th><th>Result</th></tr></thead><tbody>${log.map(e => `<tr><td>${esc(when(e.t))}</td><td>${esc(kindName(e.kind))}</td><td>${esc(e.to || "")}</td><td>${e.ok ? "Handed to the mail server" : "Failed: " + esc(e.err || "")}</td></tr>`).join("")}</tbody></table>
<form method="post" action="/admin/email/clearlog">${hidden(req)}<button>Clear the log</button></form>` : '<p class="meta">Nothing sent yet.</p>';
    const sel = Object.entries(mailer.SECURITY).map(([k, v]) => `<option value="${k}"${k === s.security ? " selected" : ""}>${esc(v)}</option>`).join("");
    return page("Email", `${h1("Email")}${f}<p><a href="/admin/">&larr; Dashboard</a></p>${state}${d.passwordProblem ? `<p class="err">${esc(d.passwordProblem)}</p>` : ""}
<p class="meta">VibePress sends plain-text email in four situations: a plugin or VibePress itself tells <em>you</em> something (a comment is waiting, an off-site backup failed); a new user's invitation link; a password reset link; and a notice that a password or email address changed. It never emails visitors. Details: <code>Documentation/email.html</code>.</p>
${local ? `<p class="err">The site address in <code>.env</code> (<code>SITE_URL</code>) is <code>${esc(SITE_URL || "not set")}</code>. Links in invitation and reset emails are built from it, so set it to the real address (https://yourdomain) before using them.</p>` : `<p class="meta">Links in emails start with <code>${esc(SITE_URL)}</code> (from <code>SITE_URL</code> in <code>.env</code>).</p>`}
<h2>Mail server</h2>
<form method="post" action="/admin/email/save">${hidden(req)}
<label style="display:flex;gap:.5rem;align-items:center;font-weight:600"><input type="checkbox" name="enabled" value="1"${s.enabled ? " checked" : ""} style="width:auto"> Send email through this server</label>
<label>Server name<input name="host" value="${esc(s.host)}" placeholder="smtp.example.com" maxlength="253" autocomplete="off"></label>
<label>Port<input name="port" type="number" min="1" max="65535" value="${esc(s.port)}"></label>
<label>Security<select name="security">${sel}</select></label>
<label>User name (empty if the server needs none)<input name="username" value="${esc(s.username)}" maxlength="254" autocomplete="off"></label>
<label>Password<input type="password" name="password" autocomplete="new-password" maxlength="500" placeholder="${saved ? "saved (leave empty to keep it)" : "none saved"}"></label>
<p class="meta">${saved ? "A password was saved on " + esc(when(Date.parse(saved))) + ". It is kept sealed, outside backups, and is never shown again." : "The password is kept sealed on this server, outside backups, and is never shown again."}</p>
<label>Sender name (optional)<input name="fromName" value="${esc(s.fromName)}" maxlength="60" placeholder="${esc(siteName())}" autocomplete="off"></label>
<label>Sender address<input type="email" name="fromAddress" value="${esc(s.fromAddress)}" maxlength="254" placeholder="noreply@example.com" autocomplete="off"></label>
<label>Your address (where alerts to you go)<input type="email" name="notify" value="${esc(s.notify)}" maxlength="254" placeholder="you@example.com" autocomplete="off"></label>
<label style="display:flex;gap:.5rem;align-items:center;font-weight:400"><input type="checkbox" name="allowReset" value="1"${s.allowReset !== false ? " checked" : ""} style="width:auto"> Let people with an email address on their account reset a forgotten password by email (they still need their authenticator or a recovery code to sign in)</label>
<label style="display:flex;gap:.5rem;align-items:center;font-weight:400"><input type="checkbox" name="selfSigned" value="1"${s.selfSigned ? " checked" : ""} style="width:auto"> Do not check the server's certificate (only for a mail server on this machine or your own network)</label>
<button>Save</button></form>
<p class="meta">The sender address usually has to be one your mail account may send from. If you leave it empty, your own address above is used. Your address may be the same as the sender.</p>
<h2>Try it</h2>
<form method="post" action="/admin/email/test">${hidden(req)}<button>Send a test email</button></form>
<p class="meta">It goes to your address above${req.user && req.user.email ? ", or to the address on your account if that is empty" : ""}, and shows the mail server's own error if it fails.</p>
${saved ? `<form method="post" action="/admin/email/forget">${hidden(req)}<button class="danger">Forget the saved password</button></form>` : ""}
${alertsSection(req)}
<h2>What was sent</h2>${rows}`, { head: ui });
  };

  const admin = express.Router();
  admin.get("/", (req, res) => res.send(view(req)));

  admin.post("/save", verifyCsrf, async (req, res) => {
    const b = req.body || {}, old = mailer.settings(), bad = m => res.status(400).send(view(req, { ok: false, message: m }));
    const enabled = b.enabled === "1", host = clip(b.host, 253), port = parseInt(b.port, 10), security = String(b.security || ""), username = clip(b.username, 254);
    const fromName = clip(b.fromName, 60).replace(/["<>\\]/g, ""), fromAddress = clip(b.fromAddress, 254), notify = clip(b.notify, 254);
    const pw = String(b.password || "");
    if (host) { const hp = onet.hostProblem(host); if (hp) return bad(hp); }
    if (!Number.isInteger(port) || port < 1 || port > 65535) return bad("The port is a number from 1 to 65535.");
    if (!mailer.SECURITY[security]) return bad("Choose a security setting.");
    if (fromAddress && !mailer.okAddress(fromAddress)) return bad("The sender address does not look like an email address.");
    if (notify && !mailer.okAddress(notify)) return bad("Your address does not look like an email address.");
    if (pw.length > 500 || /[\u0000\r\n]/.test(pw)) return bad("That password cannot be used (too long or has a line break).");
    if (enabled) {
      if (!host) return bad("Enter the server name before switching email on.");
      if (!fromAddress && !notify) return bad("Enter a sender address (or your own address) before switching email on.");
      try { await onet.resolveChecked(host, true); } catch (e) { return bad(String(e.message).replace("for backups", "for mail servers")); }
    }
    const next = { enabled, host, port, security, username, fromName, fromAddress, notify, selfSigned: b.selfSigned === "1", allowReset: b.allowReset === "1" };
    store.write("email.json", next);
    if (pw) secrets.update({ smtpPassword: pw });
    const changed = Object.keys(next).filter(k => String(next[k]) !== String(old[k])).concat(pw ? ["password (value not logged)"] : []);
    res.locals.audit = { target: "email settings", detail: (changed.length ? "changed: " + changed.join(", ") : "saved, nothing changed").slice(0, 230) };
    res.send(view(req, { ok: true, message: enabled ? "Saved. Email is on. Send a test email to check it." : "Saved. Email through this server is off." }));
  });

  admin.post("/test", verifyCsrf, async (req, res) => {
    const to = mailer.settings().notify || (req.user && req.user.email) || "";
    const r = await mailer.test(to, siteName());
    res.locals.audit = { target: "test email", detail: r.ok ? "sent to the mail server" : "failed: " + String(r.error || "").slice(0, 150) };
    res.status(r.ok ? 200 : 502).send(view(req, r.ok ? { ok: true, message: "The test message was handed to the mail server for " + mailer.mask(to) + ". Check that mailbox (and its spam folder)." } : { ok: false, message: "The test failed: " + r.error, hint: r.hint }));
  });

  admin.post("/alerts", verifyCsrf, (req, res) => {
    const c = notify.check(req.body); if (c.error) return res.status(400).send(view(req, { ok: false, message: c.error }));
    const was = notify.settings(); notify.saveSettings(c.value);
    const changed = Object.keys(c.value).filter(k => String(c.value[k]) !== String(was[k]));
    res.locals.audit = { target: "alert settings", detail: (changed.length ? "changed: " + changed.join(", ") : "saved, nothing changed").slice(0, 230) };
    res.send(view(req, { ok: true, message: "Saved the alert settings." }));
  });
  admin.post("/alerts/test", verifyCsrf, async (req, res) => {
    const r = await notify.owner("alert-test", "Test alert from " + siteName(), "This is a test alert. If you can read it, real alerts will reach you at this address.", { key: "alert-test:" + Date.now(), minGapMs: 0, force: true });
    res.locals.audit = { target: "test alert", detail: r.skipped ? "not sent: " + r.skipped : `${r.sent} sent, ${r.failed} failed` };
    if (r.skipped) return res.status(400).send(view(req, { ok: false, message: "No test alert was sent: " + r.skipped + "." }));
    res.status(r.sent ? 200 : 502).send(view(req, r.sent ? { ok: true, message: `The test alert was handed to the mail server for ${r.sent} address${r.sent === 1 ? "" : "es"}${r.failed ? " (" + r.failed + " failed)" : ""}.` } : { ok: false, message: "The test alert could not be sent. See the mail log below." }));
  });
  admin.post("/alerts/run", verifyCsrf, async (req, res) => {
    if (!watch) return res.status(400).send(view(req, { ok: false, message: "The checks are not available." }));
    await watch.run(); res.locals.audit = { target: "alert checks", detail: "run now" };
    res.send(view(req, { ok: true, message: "Everything was checked just now." }));
  });

  admin.post("/forget", verifyCsrf, (req, res) => {
    secrets.update({ smtpPassword: null });
    res.locals.audit = { target: "email password", detail: "saved mail password removed" };
    res.send(view(req, { ok: true, message: "The saved password was removed." }));
  });

  admin.post("/clearlog", verifyCsrf, (req, res) => {
    mailer.clearLog();
    res.locals.audit = { target: "email log", detail: "log cleared" };
    res.send(view(req, { ok: true, message: "The log was cleared." }));
  });

  return { admin };
};

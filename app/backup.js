/* Backup and restore. Every backup holds brand.json (the saved look: name, colours, menu, section names, layout) plus the app's data folder.
   "data" = just that; "full" adds the public site folder incl. uploads; "everything" also adds the app download files. Plugin private files
   (data/plugin-files) are an explicit extra for any kind. After a restore the pages are re-rendered from the restored brand.json.
   Backups are .tar.gz files kept outside the web folder; restore never deletes files, it only overwrites matching ones. */
const fs = require("fs"), path = require("path"), os = require("os"), express = require("express"), multer = require("multer");
const untar = require("./untar"), pack = require("./targz"), { inside } = require("./safepath"), brandfile = require("./brandfile"), brandcheck = require("./brandcheck");   // backups are written and read by VibePress itself, not by the server's tar program

// Files made from the redirect rules (redirects.json is backed up): rebuilt at start, so a restore on a new server makes the web server check and load them again.
const GENERATED = /^(linkcheck-results\.json|linkcheck-cache\.json|nginx-redirects\.conf|redirects-pending\.conf|redirects-status\.txt|\.redirects-.*|offsite-secrets\.json|offsite-state\.json|email-secrets\.json|email-log\.json|alerts\.json|signin-seen\.json)$/;   // the off-site credentials and log, and the mail password and mail log, are never put in a backup (offsite.js, email.js); offsite.json and email.json (the settings, no secret) are
const AUDIT_LOG = /^audit(-\d{8}-\d{6})?\.log$/;                // the audit log is never put in a backup and a restore never touches it (a restore would otherwise bring back an older log and lose newer entries)

module.exports = ({ page, h1, esc, hidden, verifyCsrf }) => {
  const APP = __dirname, DATA = path.join(APP, "data"), SITE = process.env.SITE_DIR || "/var/www/vibepress/site";
  const BDIR = process.env.BACKUP_DIR || path.join(APP, "backups");
  fs.mkdirSync(BDIR, { recursive: true, mode: 0o700 });
  const NAME = /^[A-Za-z0-9._-]+\.tar\.gz$/;
  const PF_WARN = (parseFloat(process.env.BACKUP_PFILES_WARN_MB) || 200) * 1048576, UPLOAD_MAX = (parseFloat(process.env.BACKUP_UPLOAD_MAX_MB) || 1024) * 1048576;   // warn about plugin files above 200 MB; the upload form takes files up to 1 GB
  const up = multer({ dest: os.tmpdir(), limits: { fileSize: UPLOAD_MAX, files: 1 } });
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
  const mb = b => (b / 1048576).toFixed(1) + " MB";
  const dirSize = d => { let n = 0; try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) n += dirSize(f); else if (e.isFile()) n += fs.statSync(f).size; } } catch { /* missing folder */ } return n; };
  const pfilesSize = () => dirSize(path.join(DATA, "plugin-files"));
  const freeSpace = () => { try { const s = fs.statfsSync(BDIR); return s.bavail * s.bsize; } catch { return null; } };
  const lock = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) { fs.chmodSync(f, 0o700); lock(f); } else if (e.isFile()) fs.chmodSync(f, 0o600); } };   // plugin private files stay owner-only
  // looksLike(file) -> true when the archive starts with brand.json (backups made by 0.7.4 and later do). Reads only the first 64 KB.
  const hasBrand = f => { try { const fd = fs.openSync(f, "r"), b = Buffer.alloc(65536), n = fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd); const raw = require("zlib").gunzipSync(b.subarray(0, n), { finishFlush: require("zlib").constants.Z_SYNC_FLUSH }); return raw.subarray(0, 100).toString("utf8").replace(/\0.*$/s, "") === "brand.json"; } catch { return false; } };
  const date = t => new Date(t).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
  // bfile(name) -> absolute path of an existing backup file inside the backup folder, or null. The name must match the backup pattern, stay inside BDIR and be a real file (not a link).
  const bfile = n => { try { if (!NAME.test(String(n))) return null; const f = inside(BDIR, String(n)); return fs.lstatSync(f).isFile() ? f : null; } catch { return null; } };
  const list = () => fs.readdirSync(BDIR).filter(n => NAME.test(n)).map(n => { const f = bfile(n); if (!f) return null; const s = fs.statSync(f); return { n, size: s.size, t: s.mtimeMs }; }).filter(Boolean).sort((a, b) => b.t - a.t);

  const make = async (kind, withLogin, prefix = "tds", opts = {}) => {
    const pfiles = !!opts.pfiles;
    const name = `${prefix}-${kind}${withLogin ? "-login" : ""}${pfiles ? "-pfiles" : ""}-${stamp()}.tar.gz`, out = inside(BDIR, name);
    const entries = fs.readdirSync(DATA).filter(n => !n.endsWith(".tmp") && !GENERATED.test(n) && !AUDIT_LOG.test(n) && n !== "plugin-staging" && n !== "themes-staging" && n !== "wpimport" && n !== "trash" && n !== "autosave" && (pfiles || n !== "plugin-files") && (withLogin || n !== "admin.json"));   // login file only when asked; plugin private files only when asked
    const bf = brandfile.file(), haveBrand = (() => { try { return fs.lstatSync(bf).isFile(); } catch { return false; } })();
    if (!entries.length && !haveBrand && kind === "data") throw new Error("There is no data to back up yet.");
    if (pfiles) { const need = pfilesSize(), free = freeSpace(); if (free !== null && free < need * 1.1 + 50 * 1048576) throw new Error(`Not enough free disk space for the plugin private files (${mb(need)} to copy, ${mb(free)} free in the backup folder). Delete old backups or leave the plugin files out.`); }
    const items = [];
    if (haveBrand) items.push({ file: bf, name: "brand.json" });                // first in the archive, so the Backup page can tell it is there
    if (kind !== "data") items.push({ dir: SITE, prefix: "site", exclude: kind === "full" ? ["downloads"] : [] });
    for (const n of entries) { const f = path.join(DATA, n); if (fs.statSync(f).isDirectory()) items.push({ dir: f, prefix: "data/" + n }); else items.push({ file: f, name: "data/" + n }); }
    const n = await pack(out, items);
    if (!n) { fs.rmSync(out, { force: true }); throw new Error("Nothing was found to back up."); }
    fs.chmodSync(out, 0o600); return name;
  };
  const PARTS = ["site", "data", "brand.json"];
  // unpack(file) -> { tmp, root, top, brandText, warnings }: extracts into a scratch folder and runs every safety check that a restore runs BEFORE it changes anything.
  // The caller removes `tmp`. Used by restore (below) and by verify (the off-site test restore), so both judge a backup the same way.
  const unpack = async file => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tds-restore-"));
    try {
      await untar(file, tmp);   // built-in extractor: does not depend on the server's tar (which failed with "Function not implemented" on some servers)
      let root = tmp, top = fs.readdirSync(tmp).filter(t => !/^(\.DS_Store|__MACOSX|\._.*|PaxHeader)$/.test(t));
      if (top.length === 1 && !PARTS.includes(top[0]) && fs.statSync(path.join(tmp, top[0])).isDirectory() && fs.readdirSync(path.join(tmp, top[0])).some(t => PARTS.includes(t))) { root = path.join(tmp, top[0]); top = fs.readdirSync(root).filter(t => PARTS.includes(t)); }   // the backup was repacked inside one extra folder
      if (!top.length) throw new Error("This backup file is empty: it contains no files. It was most likely made while the server's tar program was failing. Make a new backup (this version makes them without tar) and use that.");
      if (top.some(t => !PARTS.includes(t))) throw new Error("This does not look like a VibePress backup. It contains: " + top.slice(0, 6).join(", ") + (top.length > 6 ? ", ..." : "") + " (a backup from this page contains only brand.json and the folders site and data).");
      const hasLink = d => fs.readdirSync(d, { withFileTypes: true }).some(e => e.isSymbolicLink() || (e.isDirectory() && hasLink(path.join(d, e.name))));
      if (hasLink(root)) throw new Error("The backup contains links, so it was refused.");
      // The saved look is checked BEFORE anything is changed: a damaged or unsafe brand.json stops the whole restore, so nothing is left half done.
      let brandText = null, warnings = [];
      if (top.includes("brand.json")) {
        const bp = path.join(root, "brand.json");
        if (!fs.lstatSync(bp).isFile()) throw new Error("brand.json in this backup is not a file, so it was refused. Nothing was changed.");
        if (fs.statSync(bp).size > brandcheck.MAX_BYTES) throw new Error("brand.json in this backup is too large (over " + brandcheck.MAX_BYTES / 1024 + " KB), so it was refused. Nothing was changed.");
        brandText = fs.readFileSync(bp, "utf8"); let obj;
        try { obj = JSON.parse(brandText); } catch (e) { throw new Error("brand.json in this backup is damaged (" + e.message + "), so it was refused. Nothing was changed."); }
        const v = brandcheck.validate(obj, Buffer.byteLength(brandText));
        if (v.errors.length) throw new Error("brand.json in this backup was refused, so nothing was changed: " + v.errors.slice(0, 5).join("; ") + (v.errors.length > 5 ? "; and " + (v.errors.length - 5) + " more" : "") + ".");
        warnings = v.warnings;
      }
      return { tmp, root, top, brandText, warnings };
    } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
  };
  // verify(file) -> what a restore would find, without changing anything: { ok, files, bytes, brand, parts, badJson }
  const verify = async file => {
    const u = await unpack(file);
    try {
      let files = 0, bytes = 0; const badJson = [];
      const walk = (d, inData) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f, inData || e.name === "data" && d === u.root); else if (e.isFile()) { const st = fs.statSync(f); files++; bytes += st.size; if (inData && /\.json$/i.test(e.name) && st.size <= 50 * 1048576) { try { JSON.parse(fs.readFileSync(f, "utf8")); } catch { badJson.push(path.relative(u.root, f).slice(0, 80)); } } } } };
      walk(u.root, false);
      return { ok: !badJson.length, files, bytes, brand: u.brandText !== null, parts: u.top, badJson: badJson.slice(0, 10), warnings: u.warnings };
    } finally { fs.rmSync(u.tmp, { recursive: true, force: true }); }
  };
  const restore = async file => {
    const { tmp, root, top, brandText, warnings } = await unpack(file);
    try {
      await make(top.includes("site") ? "full" : "data", true, "prerestore");                  // undo copy of the current state (it holds the current brand.json too)
      if (top.includes("site")) fs.cpSync(path.join(root, "site"), SITE, { recursive: true, force: true, preserveTimestamps: true });
      if (top.includes("data")) fs.cpSync(path.join(root, "data"), DATA, { recursive: true, force: true, preserveTimestamps: true, filter: src => !(path.dirname(src) === path.join(root, "data") && AUDIT_LOG.test(path.basename(src))) });
      const pf = top.includes("data") && fs.existsSync(path.join(root, "data", "plugin-files")); if (pf) lock(path.join(DATA, "plugin-files"));
      if (brandText !== null) brandfile.writeText(brandText);
      // Re-render the branded pages and the section lists from the restored brand.json (a failure here never undoes the restore; it is reported).
      const info = { brand: brandText !== null ? "restored" : "kept", pfiles: pf, site: top.includes("site"), warnings, render: { ok: false, message: "" }, index: { ok: false, message: "" } };
      if (!fs.existsSync(brandfile.file())) info.render.message = "there is no brand.json on this server";
      else { info.render = await brandfile.render(); info.index = await brandfile.buildIndex(); }
      return info;
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  };

  const admin = express.Router();
  const what = b => {                                                    // a short "what is inside" line for a saved backup, from its name and its first entry
    const k = /^(?:tds|auto|prerestore|offsite)-(data|full|everything)/.exec(b.n), kind = k ? k[1] : "data";
    const parts = [hasBrand(bfile(b.n)) ? "look (brand.json)" : "no brand.json (made before 0.7.4)", "data"];
    if (kind !== "data") parts.push("site files" + (kind === "everything" ? " + app downloads" : ""));
    if (/-login-/.test(b.n)) parts.push("admin login file");
    if (/-pfiles-/.test(b.n)) parts.push("plugin private files");
    return parts.join(" + ");
  };
  const view = (req, msg) => { const pf = pfilesSize(); return page("Backup", `${h1("Backup")}<p><a href="/admin/">&larr; Dashboard</a></p>${msg ? `<p class="err">${esc(msg)}</p>` : ""}
<p>Want a copy that survives losing this server? <a href="/admin/offsite/">Off-site backups</a> send an encrypted copy to an SFTP server or an S3-compatible bucket after the daily backup.</p>
<h2 class="cat">What is inside each kind</h2>
<table class="wide" style="border-collapse:collapse"><thead><tr><th align="left">&nbsp;</th><th>Data only</th><th>Entire site</th><th>Everything</th></tr></thead><tbody>
<tr><td>Your saved look: <code>brand.json</code> (name, colours, font, menu, section names, layout, footer, home cards, support page)</td><td align="center">yes</td><td align="center">yes</td><td align="center">yes</td></tr>
<tr><td>Everything the admin saves in the app's data folder: blog posts, links, feedback, apps list, pages, the saved earlier versions (history) of posts and pages, SEO and footer settings, firewall rules, redirect rules, image list, installed plugins and their data</td><td align="center">yes</td><td align="center">yes</td><td align="center">yes</td></tr>
<tr><td>Uploaded pictures (blog images, section pictures), your games, 3D things and tools pages, the built pages and plugin pages</td><td align="center"><strong>no</strong></td><td align="center">yes</td><td align="center">yes</td></tr>
<tr><td>App download files (can be large)</td><td align="center"><strong>no</strong></td><td align="center"><strong>no</strong></td><td align="center">yes</td></tr>
<tr><td>Your admin login file (password hashes and 2FA secrets of every user)</td><td align="center" colspan="3">only if you choose it below</td></tr>
<tr><td>Plugin private files (what you uploaded under Plugins &gt; Files, such as shop downloads)</td><td align="center" colspan="3">only if you choose it below</td></tr>
</tbody></table>
<p class="meta"><strong>Never inside any backup:</strong> the <code>.env</code> settings file (secrets and addresses), the saved off-site backup credentials and key, HTTPS certificates, the Nginx configuration, the VibePress program itself, and the backup files. On a new server, install VibePress first, then restore. A <strong>data only</strong> backup keeps the look and the content but not the pictures that the look points at: restore an <strong>Entire site</strong> backup (or copy your pictures back) to get those. A data backup also runs by itself every day (the last 7 are kept, always without plugin private files).</p>
<form class="wide" method="post" action="/admin/backup/create">${hidden(req)}
<label>What to back up<select name="kind"><option value="data">Data only (small and quick)</option><option value="full">Entire site + data (without app download files)</option><option value="everything">Everything, including app download files (can be large)</option></select></label>
<label><select name="login" aria-label="Admin login file"><option value="">Leave out my admin login file (recommended)</option><option value="1">Include my admin login file (contains my 2FA secret; keep the download private)</option></select></label>
<label>Plugin private files<select name="pfiles"><option value="">Leave them out (recommended)</option><option value="1">Include plugin private files${pf ? " (" + mb(pf) + " right now)" : ""}</option></select></label>
<p class="${pf >= PF_WARN ? "err" : "meta"}">${pf ? `Plugin private files use <strong>${mb(pf)}</strong> on this server.${pf >= PF_WARN ? " That is large: the backup will be about that big, it needs that much free disk space in the backup folder, and it takes a while." : ""}${pf >= UPLOAD_MAX * 0.9 ? " A backup this big is too large for the upload form further down, so restoring it later has to start from the saved backups list on this page." : ""} Without them, a restored site has the file records but the files themselves are gone, so paid or protected downloads stop working until you upload them again.` : "No plugin private files are stored on this server."}</p>
<button>Create backup now</button></form>
<h2 class="cat">Saved backups</h2>${list().map(b => `<div class="row"><strong>${esc(b.n)}</strong><span class="meta">${mb(b.size)} | ${date(b.t)} | ${esc(what(b))}</span><a href="/admin/backup/download/${esc(b.n)}">Download</a><a href="/admin/backup/restore/${esc(b.n)}">Restore</a><a href="/admin/backup/delete/${esc(b.n)}">Delete</a></div>`).join("") || '<p class="note">No backups yet.</p>'}
<h2 class="cat">Restore from a file on your computer</h2>
<form class="wide" method="post" action="/admin/backup/upload" enctype="multipart/form-data">${hidden(req)}
<label>Backup file (.tar.gz made by this page, up to 1 GB)<input type="file" name="backup" accept=".gz,.tar.gz" required></label>
<label>Type RESTORE to confirm<input name="confirm" autocomplete="off" required></label><button class="danger">Restore from this file</button></form>
<p class="meta">Restoring overwrites files that are in the backup and leaves other files alone. The saved look (<code>brand.json</code>) is checked first: if it is damaged or unsafe, nothing is changed. A safety copy of the current state (without plugin private files) is saved first, the pages are rebuilt from the restored look, and the app restarts afterward.</p>`, { head: require("./ui") }); };
  const done = (req, res, info) => {
    info = info || {};
    const li = [];
    li.push(info.brand === "restored" ? "Your saved look (<code>brand.json</code>) was restored." : "This backup has no <code>brand.json</code> (it was made by an older version), so your current look was kept.");
    if (info.pfiles) li.push("Plugin private files were restored.");
    li.push(info.render && info.render.ok ? "The pages were rebuilt from the restored look." : "The pages could <strong>not</strong> be rebuilt automatically" + (info.render && info.render.message ? " (" + esc(info.render.message) + ")" : "") + ". On the server run <code>cd /var/www/vibepress/app &amp;&amp; node render-site.js</code>.");
    if (info.render && info.render.ok && info.index && !info.index.ok) li.push("The section lists will refresh within 5 minutes (" + esc(info.index.message || "not refreshed now") + ").");
    if (info.warnings && info.warnings.length) li.push("Some look settings are ignored by the site: " + esc(info.warnings.slice(0, 5).join("; ")) + ".");
    res.send(page("Restored", `${h1("Restored")}<p>The backup was restored. The app is restarting, so give it a few seconds, then <a href="/admin/backup/">reload this page</a>. A safety copy of the previous state was saved as a "prerestore" backup.</p><ul>${li.map(x => `<li>${x}</li>`).join("")}</ul><p class="meta">Hard-refresh your browser to see the restored look.</p>`));
    res.on("finish", () => setTimeout(() => process.exit(0), 500));
  };
  const okName = n => !!bfile(n);

  admin.get("/", (req, res) => res.send(view(req)));
  admin.post("/create", verifyCsrf, async (req, res) => {
    try { await make(["full", "everything"].includes(req.body.kind) ? req.body.kind : "data", req.body.login === "1", "tds", { pfiles: req.body.pfiles === "1" }); res.redirect("/admin/backup/"); }
    catch (e) { res.status(500).send(view(req, "Backup failed: " + e.message)); }
  });
  admin.get("/download/:n", (req, res) => { const f = bfile(req.params.n); return f ? res.download(f) : res.redirect("/admin/backup/"); });
  admin.get("/delete/:n", (req, res) => okName(req.params.n) ? res.send(page("Delete backup", `${h1("Delete this backup?")}<p>${esc(req.params.n)}</p><form method="post" action="/admin/backup/delete">${hidden(req)}<input type="hidden" name="n" value="${esc(req.params.n)}"><button class="danger">Yes, delete it</button></form><p><a href="/admin/backup/">Cancel</a></p>`, { head: require("./ui") })) : res.redirect("/admin/backup/"));
  admin.post("/delete", verifyCsrf, (req, res) => { const f = bfile(req.body.n); if (f) fs.unlinkSync(f); res.redirect("/admin/backup/"); });
  admin.get("/restore/:n", (req, res) => okName(req.params.n) ? res.send(page("Restore", `${h1("Restore this backup?")}<p>${esc(req.params.n)}</p><p class="meta">Files in the backup overwrite the current ones, including your saved look (<code>brand.json</code>) if the backup has one; the pages are then rebuilt from it. A safety copy of the current state is saved first.</p><form method="post" action="/admin/backup/restore">${hidden(req)}<input type="hidden" name="n" value="${esc(req.params.n)}"><label>Type RESTORE to confirm<input name="confirm" autocomplete="off" required></label><button class="danger">Restore</button></form><p><a href="/admin/backup/">Cancel</a></p>`, { head: require("./ui") })) : res.redirect("/admin/backup/"));
  admin.post("/restore", verifyCsrf, async (req, res) => {
    if (req.body.confirm !== "RESTORE" || !okName(req.body.n)) return res.status(400).send(view(req, "Type RESTORE exactly to confirm."));
    try { done(req, res, await restore(bfile(req.body.n))); } catch (e) { res.status(500).send(view(req, "Restore failed: " + e.message)); }
  });
  admin.post("/upload", up.single("backup"), verifyCsrf, async (req, res) => {
    const f = req.file;
    try {
      if (!f) return res.status(400).send(view(req, "Please choose a backup file."));
      if (req.body.confirm !== "RESTORE" || !/\.tar\.gz$/i.test(f.originalname)) return res.status(400).send(view(req, "Choose a .tar.gz backup and type RESTORE exactly."));
      done(req, res, await restore(f.path));
    } catch (e) { res.status(500).send(view(req, "Restore failed: " + e.message)); }
    finally { if (f) fs.rm(f.path, { force: true }, () => {}); }
  });

  const hooks = {};                                           // setHooks({ afterDaily(name) }): the off-site sender (offsite.js) is told when the daily backup is made
  const start = () => {                                           // daily automatic data backup, keeping the newest 7
    const tick = async () => {
      const auto = () => list().filter(b => b.n.startsWith("auto-"));
      if (auto()[0] && Date.now() - auto()[0].t < 23 * 3600e3) return;
      try { const made = await make("data", false, "auto"); try { if (hooks.afterDaily) hooks.afterDaily(made); } catch { /* the off-site copy never stops the local backup */ } } catch (e) { console.error("backup: " + e.message); }
      auto().slice(7).forEach(b => { const f = bfile(b.n); if (f) fs.unlinkSync(f); });
    };
    setTimeout(tick, 60000).unref(); setInterval(tick, 6 * 3600e3).unref();
  };
  return { admin, start, _make: make, _restore: restore, _done: done, verify, dir: BDIR, bfile, list, freeSpace, make, setHooks: h => Object.assign(hooks, h) };
};

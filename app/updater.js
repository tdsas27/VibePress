/* Admin > Updates: check a GitHub repo for a newer release, or accept a release file uploaded by hand, then apply it.
   VibePress's own update.sh already does the real work (backup, copy files, npm install, rebuild, Nginx). This page only gets a
   verified copy of update.sh onto the server at one fixed path and, if the server owner has explicitly allowed it, runs it.

   No new privilege is granted by this code. The Node app runs as an ordinary user and still does. Running update.sh needs root
   (it edits Nginx and installs packages), so it can only be applied automatically if the owner has, in their own terminal, added a
   narrow sudoers rule naming this exact path and nothing else. Until they do, the page says precisely what to add and, for a
   manual release file, exactly what to run over SSH — nothing is run on the owner's behalf without that explicit, visible step. */
const express = require("express"), multer = require("multer"), fs = require("fs"), path = require("path"), https = require("https"), crypto = require("crypto");
const { execFileSync, spawnSync } = require("child_process");
const { cmp, current: currentVersion } = require("./plugins/manifest"), cfg = require("./updateconfig"), UI = require("./ui");

module.exports = ({ page, h1, esc, hidden, verifyCsrf, run, maintenanceOn, net, audit = null }) => {
  const note = ev => { try { if (audit) audit.log(ev); } catch { /* the audit log never stops an update */ } };
  maintenanceOn = maintenanceOn || (() => false);
  run = run || ((cmd, args, opts) => spawnSync(cmd, args, Object.assign({ encoding: "utf8", timeout: 8000 }, opts)));
  const VP_DIR = () => process.env.VIBEPRESS_DIR || "/var/www/vibepress";
  const STAGE = () => path.join(VP_DIR(), "update-staging"), INCOMING = () => path.join(STAGE(), "incoming");
  const TARGET = () => path.join(INCOMING(), "update.sh");                 // the one fixed path a sudoers rule can safely name
  const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
  const MAX_DOWNLOAD = 200 * 1048576;

  const BASH = "/usr/bin/bash";
  // The app runs `sudo -n bash <path>`, so the rule must name bash AND the path (a rule naming only the script never matches that command).
  const sudoLine = () => `${process.env.USER || "www-data"} ALL=(root) NOPASSWD: ${BASH} ${TARGET()}`;
  const sudoReady = () => run("sudo", ["-n", "-l", "bash", TARGET()], { timeout: 5000 }).status === 0;

  /* ---------- GitHub: find the latest release and its VibePress asset ---------- */
  const httpsGetJson = (url, redirects = 5) => new Promise((resolve, reject) => {
    const u = new URL(url); if (u.protocol !== "https:") return reject(new Error("Only https addresses are used."));
    https.get(u, { headers: { "user-agent": "VibePress-updater", accept: "application/vnd.github+json" }, timeout: 10000 }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) { res.resume(); return resolve(httpsGetJson(new URL(res.headers.location, u).href, redirects - 1)); }
      const parts = []; let n = 0;
      res.on("data", c => { n += c.length; if (n > 2 * 1048576) { res.destroy(); reject(new Error("The answer was too large.")); } else parts.push(c); });
      res.on("end", () => { if (res.statusCode !== 200) return reject(new Error(`GitHub answered ${res.statusCode}${res.statusCode === 404 ? " (check the repository name)" : res.statusCode === 403 ? " (rate limited; try again in a while)" : ""}.`)); try { resolve(JSON.parse(Buffer.concat(parts).toString("utf8"))); } catch { reject(new Error("GitHub's answer could not be read.")); } });
    }).on("timeout", function () { this.destroy(new Error("GitHub did not answer in time.")); }).on("error", reject);
  });
  const httpsGetText = (url, redirects = 5) => new Promise((resolve, reject) => {
    const u = new URL(url); if (u.protocol !== "https:") return reject(new Error("Only https addresses are used."));
    https.get(u, { headers: { "user-agent": "VibePress-updater" }, timeout: 10000 }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) { res.resume(); return resolve(httpsGetText(new URL(res.headers.location, u).href, redirects - 1)); }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`The checksum file answered ${res.statusCode}.`)); }
      const parts = []; let n = 0;
      res.on("data", c => { n += c.length; if (n > 8192) { res.destroy(); reject(new Error("The checksum file is too large.")); } else parts.push(c); });
      res.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    }).on("timeout", function () { this.destroy(new Error("The checksum file did not arrive in time.")); }).on("error", reject);
  });
  /* A published checksum is `sha256sum` output (`<64 hex>  <file name>`) or a bare hash in a file named after the zip. */
  const parseSha = (text, zipName, bareOk) => {
    for (const ln of String(text).split(/\r?\n/)) {
      const m = /^([0-9a-f]{64})(?:\s+\*?(.+?))?\s*$/i.exec(ln.trim()); if (!m) continue;
      if (m[2] ? path.basename(m[2]) === zipName : bareOk) return m[1].toLowerCase();
    }
    return "";
  };
  const shaAssetOf = (assets, zip) => { const l = Array.isArray(assets) ? assets : [];
    const own = l.find(a => a.name === zip.name + ".sha256"); if (own) return { url: own.browser_download_url, bare: true };
    const sums = l.find(a => /^sha256sums?(\.txt)?$/i.test(a.name)); return sums ? { url: sums.browser_download_url, bare: false } : null; };
  const chooseAsset = assets => (Array.isArray(assets) ? assets : []).find(a => /^vibepress-[\d.]+\.zip$/.test(a.name)) || (Array.isArray(assets) ? assets : []).find(a => /\.zip$/.test(a.name));
  async function latestRelease(repo) {
    const data = await net.json(`https://api.github.com/repos/${repo}/releases/latest`);
    if (!data || !data.tag_name) throw new Error("That repository has no releases yet.");
    const version = String(data.tag_name).replace(/^v/i, ""), asset = chooseAsset(data.assets);
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`The release tag "${data.tag_name}" is not a plain version number.`);
    if (!asset) throw new Error("That release has no .zip file attached.");
    const sha = shaAssetOf(data.assets, asset);
    return { version, url: asset.browser_download_url, zipName: asset.name, shaUrl: sha && sha.url, shaBare: !!(sha && sha.bare), size: asset.size, name: data.name || data.tag_name, notes: String(data.body || "").slice(0, 2000), page: data.html_url };
  }
  /* Downloads to `dest` and resolves with the file's SHA-256 (hex), computed while it streams. */
  const download = (url, dest, redirects = 5) => new Promise((resolve, reject) => {
    let u; try { u = new URL(url); } catch { return reject(new Error("Bad address.")); }
    if (u.protocol !== "https:") return reject(new Error("Only https addresses are used."));
    https.get(u, { headers: { "user-agent": "VibePress-updater" }, timeout: 15000 }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) { res.resume(); return resolve(download(new URL(res.headers.location, u).href, dest, redirects - 1)); }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`Download answered ${res.statusCode}.`)); }
      const out = fs.createWriteStream(dest, { mode: 0o600 }), hash = crypto.createHash("sha256"); let n = 0;
      res.on("data", c => { hash.update(c); n += c.length; if (n > MAX_DOWNLOAD) { res.destroy(); out.destroy(); fs.rmSync(dest, { force: true }); reject(new Error(`The file is larger than ${MAX_DOWNLOAD / 1048576} MB.`)); } });
      res.pipe(out); out.on("finish", () => resolve(hash.digest("hex"))); out.on("error", reject);
    }).on("timeout", function () { this.destroy(new Error("The download timed out.")); }).on("error", reject);
  });

  net = Object.assign({ json: httpsGetJson, text: httpsGetText, download }, net || {});          // replaceable in tests

  /* ---------- opening a release zip safely into the one fixed INCOMING path ---------- */
  function stageZip(zipPath) {
    const dest = INCOMING();
    let names; try { names = execFileSync("unzip", ["-Z1", zipPath], { encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean); }
    catch { throw new Error("That file is not a valid zip."); }
    if (names.length > 20000) throw new Error("That zip has far too many files to be a VibePress release.");
    for (const n of names) if (n.startsWith("/") || n.includes("\\") || n.split("/").includes("..") || n.includes("\0")) throw new Error(`The zip contains an unsafe path ("${n.slice(0, 60)}").`);
    fs.mkdirSync(STAGE(), { recursive: true, mode: 0o700 });
    for (const e of fs.readdirSync(STAGE())) if (path.join(STAGE(), e) !== path.resolve(zipPath)) fs.rmSync(path.join(STAGE(), e), { recursive: true, force: true });   // clear old staging, but not the zip being opened (downloads and uploads land in this folder)
    const unpackTo = path.join(STAGE(), "unpack");
    try { execFileSync("unzip", ["-qq", zipPath, "-d", unpackTo], { timeout: 60000, stdio: "ignore" }); } catch { throw new Error("The zip could not be opened (is the \"unzip\" program installed?)."); }
    let base = unpackTo;
    const top = fs.readdirSync(unpackTo).filter(n => fs.statSync(path.join(unpackTo, n)).isDirectory());
    if (!fs.existsSync(path.join(base, "update.sh")) && top.length === 1) base = path.join(unpackTo, top[0]);   // allow one wrapping folder, as GitHub's zips always add
    for (const must of ["update.sh", "VERSION", path.join("app", "package.json")]) if (!fs.existsSync(path.join(base, must))) throw new Error(`This does not look like a VibePress release (missing ${must}).`);
    let version = ""; try { version = JSON.parse(fs.readFileSync(path.join(base, "app", "package.json"), "utf8")).version; } catch {}
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("The release's own version number could not be read.");
    fs.rmSync(dest, { recursive: true, force: true }); fs.renameSync(base, dest); fs.rmSync(unpackTo, { recursive: true, force: true });
    fs.chmodSync(path.join(dest, "update.sh"), 0o700);
    return version;
  }
  /* ---------- version rules ---------- */
  const vparts = v => { const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v)); return m && m.slice(1).map(Number); };
  const isPatch = (from, to) => { const a = vparts(from), b = vparts(to); return !!(a && b && a[0] === b[0] && a[1] === b[1] && b[2] > a[2]); };   // same major.minor, higher patch: nothing else

  /* ---------- what update.sh left behind (kept outside app/data and site, so a rollback cannot wipe it) ---------- */
  const BDIR = () => process.env.BACKUP_DIR || path.join(VP_DIR(), "backups");
  const readText = (f, n) => { try { return fs.readFileSync(f, "utf8").slice(-n); } catch { return ""; } };
  const lastUpdate = () => { try { const j = JSON.parse(fs.readFileSync(path.join(BDIR(), "last-update.json"), "utf8")); return j && typeof j === "object" ? j : null; } catch { return null; } };
  const lastNote = () => readText(path.join(BDIR(), "last-update-note.txt"), 3000).trim();
  const isRunning = st => !!st && st.state === "running" && Date.now() - Date.parse(st.started) < 30 * 60000;
  const BAD = ["rolled-back", "failed", "rollback-failed", "refused"];
  const fmt = t => { const d = new Date(t); return isNaN(d) ? "" : d.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }); };
  /* The plain-language note ships in the release as RELEASE-NOTE.txt; without it, fall back to the technical CHANGELOG entry and say so. */
  const noteOf = (dir, version) => {
    const n = readText(path.join(dir, "RELEASE-NOTE.txt"), 3000).trim(); if (n) return { text: n, plain: true };
    const log = "\n" + readText(path.join(dir, "CHANGELOG.md"), 400000), i = log.indexOf("\n## " + version + "\n"); if (i < 0) return { text: "", plain: false };
    const j = log.indexOf("\n## ", i + 4); return { text: log.slice(i + 1, j < 0 ? undefined : j).slice(0, 1500).trim(), plain: false };
  };

  /* ---------- fetch + verify + stage (shared by the Fetch button and the automatic check) ---------- */
  const fileSha = f => { const h = crypto.createHash("sha256"), fd = fs.openSync(f, "r"), buf = Buffer.alloc(1 << 20); try { for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) h.update(buf.subarray(0, n)); } finally { fs.closeSync(fd); } return h.digest("hex"); };
  async function fetchAndStage(rel, { needSha }) {
    let want = "";
    if (rel.shaUrl) { try { want = parseSha(await net.text(rel.shaUrl), rel.zipName, rel.shaBare); } catch (e) { if (needSha) throw e; } }
    if (!want && needSha) throw new Error(rel.shaUrl ? `the published checksum file has no SHA-256 for ${rel.zipName}.` : "this release publishes no SHA-256 checksum.");
    fs.mkdirSync(STAGE(), { recursive: true, mode: 0o700 }); const zip = path.join(STAGE(), "download.zip");
    try {
      const got = await net.download(rel.url, zip);                     // hashed while it streams; nothing is unzipped before the comparison below
      if (want && got !== want) throw new Error(`the download's SHA-256 (${got.slice(0, 12)}...) does not match the published one (${want.slice(0, 12)}...). Nothing was staged.`);
      const version = stageZip(zip);
      if (version !== rel.version) { fs.rmSync(STAGE(), { recursive: true, force: true }); throw new Error(`the release is tagged ${rel.version} but the file inside is version ${version}. Nothing was staged.`); }
      return { version, verified: !!want, sha: got };
    } finally { fs.rmSync(zip, { force: true }); }
  }
  /* The update.sh the app runs is the staged one, as root. The two marker files tell it to undo the update if the site check fails (and that nobody pressed the button). */
  const applyStaged = ({ auto } = {}) => {
    try { fs.writeFileSync(path.join(INCOMING(), "ROLLBACK_ON_FAILURE"), "1\n"); if (auto) fs.writeFileSync(path.join(INCOMING(), "AUTOMATIC"), "1\n"); } catch { /* update.sh then just checks and reports */ }
    return run("sudo", ["-n", "bash", TARGET()], { timeout: 20 * 60000 });
  };

  /* ---------- opt-in automatic patch updates ---------- */
  const EVERY = () => +process.env.VP_AUTO_UPDATE_MS || 6 * 3600e3, TICK = () => +process.env.VP_AUTO_TICK_MS || 15 * 60e3;
  const autoCfg = () => Object.assign({ on: false, maint: false, lastCheck: 0, result: "", at: 0, available: "" }, cfg.read().auto || {});
  const saveAuto = patch => cfg.write(Object.assign({}, cfg.read(), { auto: Object.assign(autoCfg(), patch) }));
  const record = (result, extra) => { if (autoCfg().result !== result || extra) saveAuto(Object.assign({ result, at: Date.now() }, extra || {})); };
  const prerequisites = () => { const m = [], c = cfg.read(); if (!REPO_RE.test(String(c.repo || "").trim())) m.push("a GitHub repository (set it above)"); if (!sudoReady()) m.push("the one-click setup (the sudoers line at the bottom of this page)"); return m; };
  let busy = false;
  async function autoTick(force) {
    const a = autoCfg(); if (!a.on || busy) return; busy = true;
    try {
      const st = lastUpdate(); if (isRunning(st)) return;
      if (maintenanceOn() && !a.maint) return record("Skipped: Maintenance mode is on. It will look again once the site is open.");
      if (!force && a.lastCheck && Date.now() - a.lastCheck < EVERY()) return;
      const missing = prerequisites(); if (missing.length) return record("Not checked: this server still needs " + missing.join(" and ") + ".");
      saveAuto({ lastCheck: Date.now() });
      let rel; try { rel = await latestRelease(String(cfg.read().repo).trim()); } catch (e) { return record("Could not check for updates: " + e.message); }
      if (cmp(current, rel.version) >= 0) return record(`Up to date (${current}).`, { available: "" });
      if (!isPatch(current, rel.version)) return record(`Version ${rel.version} is available, but it is not a patch release, so it is left for you to read and apply yourself.`, { available: rel.version });
      if (st && BAD.includes(st.state) && st.to === rel.version) return record(`Version ${rel.version} was tried on ${fmt(st.finished || st.started)} and undone. It will not be tried again automatically; a newer patch release will be.`, { available: rel.version });
      if (!rel.shaUrl) return record(`Version ${rel.version} publishes no SHA-256 checksum, so it was not installed automatically. You can still stage it by hand.`, { available: rel.version });
      let got; try { got = await fetchAndStage(rel, { needSha: true }); } catch (e) { return record(`Version ${rel.version} was not installed: ${e.message}`, { available: rel.version }); }
      if (!isPatch(current, got.version)) { fs.rmSync(STAGE(), { recursive: true, force: true }); return record(`Version ${got.version} was not installed: it is not a patch release.`); }
      if (maintenanceOn() && !a.maint) return record("Skipped: Maintenance mode was turned on while the update was downloading.");   // look again right before applying
      const r = applyStaged({ auto: true });
      if (r.status !== 0) { note({ user: "system", cat: "updates", action: "updates.auto-apply", ok: false, target: `${current} -> ${got.version}`, detail: "did not start" }); return record("The update did not start: " + String((r.stderr || r.stdout || "").trim()).slice(-300)); }
      note({ user: "system", cat: "updates", action: "updates.auto-apply", ok: true, target: `${current} -> ${got.version}`, detail: "automatic patch update started; SHA-256 verified" });
      record(`Update to ${rel.version} started on ${fmt(Date.now())}: SHA-256 verified. The site is checked afterwards and the old version is put back if the check fails.`, { available: "" });
    } catch (e) { record("The automatic check stopped: " + e.message); } finally { busy = false; }
  }
  /* A staged release that a finished run already used is dead weight (and would show as "staged and ready"): clear it. */
  const reconcile = () => { try { const st = lastUpdate(); if (st && st.state !== "running" && fs.existsSync(TARGET()) && fs.statSync(INCOMING()).mtimeMs <= Date.parse(st.started) + 5000) fs.rmSync(STAGE(), { recursive: true, force: true }); } catch { /* nothing to clear */ } };
  /* The result of an update (it ran while this program was stopped) is written to the audit log once, the first time the new program starts. */
  const auditResult = () => { try {
    const st = lastUpdate(); if (!st || !audit || st.state === "running") return;
    const key = String(st.finished || st.started || ""); if (!key || cfg.read().auditLogged === key) return;
    cfg.write(Object.assign({}, cfg.read(), { auditLogged: key }));
    note({ user: "system", cat: "updates", action: "updates.result", ok: st.state === "ok" || st.state === "restored", target: `${st.from || "?"} -> ${st.to || "?"}`, detail: `${st.auto ? "automatic update, " : ""}outcome: ${st.state}` });
  } catch { /* nothing to record */ } };
  const CONTAINER = () => process.env.VP_CONTAINER === "1";   // running from the Docker image: the image is the update, never this page
  const start = () => { if (CONTAINER()) return; reconcile(); auditResult(); setInterval(() => autoTick(false).catch(() => {}), TICK()).unref(); };
  const banner = () => { if (CONTAINER()) return ""; const st = lastUpdate(); if (!st || st.state === "running" || Date.now() - Date.parse(st.finished || st.started) > 7 * 86400e3) return "";
    const by = st.auto ? "automatic " : "";
    if (st.state === "ok") return `<p class="note">&#10003; VibePress ${esc(by)}update to ${esc(st.to)} finished (${esc(fmt(st.finished))}). <a href="/admin/updates/">What changed</a></p>`;
    if (st.state === "restored") return `<p class="note">The backup was put back by hand: VibePress is running ${esc(st.to)}. <a href="/admin/updates/">Details</a></p>`;
    if (st.state === "rolled-back") return `<p class="err">&#9888; The ${esc(by)}update to ${esc(st.to)} failed its site check and was undone. Your site is running ${esc(st.from)} again. <a href="/admin/updates/">Details</a></p>`;
    return `<p class="err">&#9888; The ${esc(by)}update to ${esc(st.to)} did not finish (${esc(st.state)}). <a href="/admin/updates/">Details</a></p>`; };

  /* ---------- the page ---------- */
  const current = currentVersion();
  const sha12 = h => h ? h.slice(0, 16) + "..." : "";
  const view = (req, { msg, ok, release, applyResult } = {}) => {
    const c = cfg.read(), repo = c.repo || "", ready = fs.existsSync(TARGET()), canSudo = ready && sudoReady(), a = autoCfg();
    return page("Updates", `${h1("Updates")}<p><a href="/admin/">&larr; Dashboard</a></p>
<p class="meta">This checks a GitHub repository's releases, or accepts a release file you upload yourself. Either way, you review what was found before anything is applied, and applying it runs the same update.sh you would run over SSH &mdash; nothing more.</p>
${msg ? `<p class="${ok ? "note" : "err"}" style="margin-top:0">${esc(msg)}</p>` : ""}
<p>Running version: <strong>${esc(current)}</strong></p>
${lastBox(lastUpdate())}
<h2 class="cat">Check GitHub for a new release</h2>
<form method="post" action="/admin/updates/repo" class="row" style="border:0">${hidden(req)}<input name="repo" aria-label="GitHub repository" placeholder="owner/repository" value="${esc(repo)}" style="max-width:20rem"><button>Save</button></form>
${repo ? `<form method="post" action="/admin/updates/check">${hidden(req)}<button>Check ${esc(repo)} for updates</button></form>` : '<p class="meta">Enter the GitHub repository above (for example <code>your-name/vibepress</code>) and press Save.</p>'}
${release ? releaseBox(req, release, canSudo, ready) : ""}
${applyResult ? applyBox(applyResult) : ""}
<h2 class="cat">Or upload a release file</h2>
<form method="post" action="/admin/updates/upload" enctype="multipart/form-data"><label>Release .zip (from a GitHub release, or one I gave you)<input type="file" name="file" accept=".zip" required></label>${hidden(req)}<button>Upload</button></form>
${ready && !release ? stagedBox(req, canSudo) : ""}
<h2 class="cat">Automatic updates (optional, off by default)</h2>
<p class="meta">When this is on, VibePress looks at your repository every 6 hours and installs <strong>patch releases only</strong> (for example 0.9.0 to 0.9.1; never a new minor or major version). A release is only installed if it publishes a SHA-256 checksum and the downloaded file matches it. A safety backup is made first; after the restart the site is checked the way visitors see it, and if the check fails the backup is put back. You get a plain-language note of what changed here and on the dashboard. It does not run while Maintenance mode is on unless you tick the second box.</p>
<form method="post" action="/admin/updates/auto" class="wide">${hidden(req)}
<label style="display:flex;gap:.5rem;align-items:center"><input type="checkbox" name="on" value="1" style="width:auto"${a.on ? " checked" : ""}> Install patch releases automatically</label>
<label style="display:flex;gap:.5rem;align-items:center"><input type="checkbox" name="maint" value="1" style="width:auto"${a.maint ? " checked" : ""}> Also run while Maintenance mode is on</label>
<button>Save</button></form>
${a.on && prerequisites().length ? `<p class="err">Not working yet: this still needs ${esc(prerequisites().join(" and "))}.</p>` : ""}
${a.on ? `<form method="post" action="/admin/updates/auto/run">${hidden(req)}<button>Check now</button></form>` : ""}
${a.result ? `<p class="meta">Last automatic check${a.at ? " (" + esc(fmt(a.at)) + ")" : ""}: ${esc(a.result)}</p>` : ""}
<h2 class="cat">One-click apply (optional)</h2>
<p class="meta">${canSudo ? "&#10003; This server is set up for one-click updates." : "By default nothing is run for you automatically. To allow the button above, and automatic updates, to apply a staged update by itself, run <code>sudo visudo</code> on the server and add exactly this line, which permits only this one fixed script and nothing else:"}</p>
${canSudo ? "" : `<pre style="white-space:pre-wrap;word-break:break-word">${esc(sudoLine())}</pre><p class="meta">Without that line, a staged update is never applied automatically: the page tells you the exact command to run over SSH instead.</p>`}`, { head: UI });
  };
  const lastBox = st => { if (!st) return ""; const note = lastNote(), good = st.state === "ok", run_ = isRunning(st);
    const title = run_ ? "An update is running" : good ? `&#10003; Last update: ${esc(st.from)} to ${esc(st.to)}${st.auto ? " (automatic)" : ""}` : st.state === "restored" ? `Backup put back: running ${esc(st.to)}` : st.state === "rolled-back" ? `&#9888; Last update undone: ${esc(st.to)} failed its site check, ${esc(st.from)} is running again` : `&#9888; Last update did not finish (${esc(st.state)})`;
    return `<div class="pl" style="border-color:var(--${run_ || good || st.state === "restored" ? "green" : "red"})"><h4>${title}</h4>${st.finished ? `<p class="meta">${esc(fmt(st.finished))}</p>` : ""}${st.message ? `<p>${esc(st.message)}</p>` : ""}
${note ? `<p><strong>${st.noteKind === "technical" ? "What changed (technical notes: this release came without a plain-language note)" : "What changed"}</strong></p><p class="meta" style="white-space:pre-wrap">${esc(note)}</p>` : ""}
${st.state !== "ok" && st.state !== "running" ? `<details><summary>Log</summary><pre style="white-space:pre-wrap;word-break:break-word;max-height:20rem;overflow:auto">${esc(readText(path.join(BDIR(), "last-update.log"), 4000))}</pre></details>` : ""}</div>`; };
  const releaseBox = (req, r, canSudo, ready) => `<div class="pl"><h4>${r.behind ? "An update is available: " : "You already have the latest: "}${esc(r.version)}</h4>
${r.notes ? `<p class="meta" style="white-space:pre-wrap">${esc(r.notes.slice(0, 500))}</p>` : ""}
${r.behind ? `<p class="meta">${r.shaUrl ? "This release publishes a SHA-256 checksum; the download is checked against it before anything is unpacked." : "This release publishes no SHA-256 checksum, so the download cannot be verified (and it will not be installed automatically)."} ${isPatch(current, r.version) ? "It is a patch release." : "It is not a patch release (new minor or major version): read the changelog before applying."}</p><form method="post" action="/admin/updates/fetch">${hidden(req)}<input type="hidden" name="token" value="${esc(r.token)}"><button>Download and stage ${esc(r.version)}</button></form>` : ""}</div>`;
  const stagedBox = (req, canSudo) => { let v = ""; try { v = JSON.parse(fs.readFileSync(path.join(INCOMING(), "app", "package.json"), "utf8")).version; } catch {}
    const n = noteOf(INCOMING(), v);
    return `<div class="pl"><h4>Staged and ready: version ${esc(v || "?")}</h4>${n.text ? `<p><strong>${n.plain ? "What changed" : "What changed (technical notes: no plain-language note came with this release)"}</strong></p><p class="meta" style="white-space:pre-wrap">${esc(n.text)}</p>` : ""}${canSudo ? `<form method="post" action="/admin/updates/apply">${hidden(req)}<button>Apply this update now</button></form><p class="meta">The site is checked after the restart; if the check fails the backup made just before is put back.</p>` : `<p>Run this over SSH to apply it:</p><pre>sudo bash ${esc(TARGET())}</pre>`}</div>`; };
  const applyBox = r => `<div class="pl" style="border-color:var(--${r.status === 0 ? "green" : "red"})"><h4>${r.status === 0 ? "&#10003; Update started" : "&#9888; The update did not finish"}</h4>${r.status === 0 ? '<p class="meta">The update runs in the background and restarts the app, so this page may stop answering for a minute. Reload it: the result and what changed appear at the top.</p>' : ""}<pre style="white-space:pre-wrap;word-break:break-word;max-height:20rem;overflow:auto">${esc(String((r.stdout || "") + (r.stderr || "")).slice(-4000))}</pre></div>`;

  const admin = express.Router();
  admin.use((req, res, next) => {                                          // container: nothing on this page can run, stage or download anything
    if (!CONTAINER()) return next();
    const body = `${h1("Updates")}<p><a href="/admin/">&larr; Dashboard</a></p>
<p>Running version: <strong>${esc(current)}</strong></p>
<p class="note">This VibePress runs from a container image, so it is updated by replacing the image, not from this page. Nothing here can change the running program.</p>
<p>On the server that runs Docker, from the folder with <code>docker-compose.yml</code>:</p>
<pre>docker compose pull
docker compose up -d</pre>
<p class="meta">The new container makes a safety copy of your data (<code>backups/before-upgrade-*.tar.gz</code>) before it changes anything, and the previous image tag keeps working if you need to go back. Details: <code>Documentation/docker-and-debian.html</code>.</p>`;
    res.status(req.method === "GET" ? 200 : 405).send(page("Updates", body, { head: UI }));
  });
  const tokens = new Map();                                              // short-lived: ties a Check result to the Fetch button so the browser can't invent a download URL
  admin.get("/", (req, res) => res.send(view(req, {})));
  admin.post("/repo", verifyCsrf, (req, res) => {
    const repo = String(req.body.repo || "").trim();
    if (repo && !REPO_RE.test(repo)) return res.status(400).send(view(req, { msg: 'That should look like "owner/repository".' }));
    cfg.write(Object.assign({}, cfg.read(), { repo })); res.redirect("/admin/updates/");     // keep the other settings (automatic updates)
  });
  admin.post("/auto", verifyCsrf, (req, res) => {
    const on = req.body.on === "1", maint = req.body.maint === "1", missing = prerequisites();
    if (on && missing.length) { saveAuto({ on: false, maint }); return res.status(400).send(view(req, { msg: "Automatic updates stay off: this server still needs " + missing.join(" and ") + "." })); }
    saveAuto({ on, maint, lastCheck: 0, result: on ? "Turned on. The first check happens within 15 minutes." : "" }); res.redirect("/admin/updates/");
  });
  admin.post("/auto/run", verifyCsrf, async (req, res) => { if (!autoCfg().on) return res.status(400).send(view(req, { msg: "Turn automatic updates on first." })); await autoTick(true); res.redirect("/admin/updates/"); });
  admin.post("/check", verifyCsrf, async (req, res) => {
    const repo = (cfg.read().repo || "").trim();
    if (!REPO_RE.test(repo)) return res.status(400).send(view(req, { msg: "Set a repository first." }));
    try {
      const r = await latestRelease(repo), behind = cmp(current, r.version) < 0;
      const token = crypto.randomBytes(8).toString("hex"); tokens.set(token, r); setTimeout(() => tokens.delete(token), 15 * 60000).unref();
      res.send(view(req, { release: Object.assign({ behind, token }, r) }));
    } catch (e) { res.status(502).send(view(req, { msg: "Could not check for updates: " + e.message })); }
  });
  admin.post("/fetch", verifyCsrf, async (req, res) => {
    const t = tokens.get(String(req.body.token)); if (!t) return res.status(400).send(view(req, { msg: "That check has expired. Press Check again." }));
    try { const g = await fetchAndStage(t, { needSha: false }); res.send(view(req, { ok: true, msg: `Staged version ${g.version}. ${g.verified ? "Its SHA-256 matches the published checksum (" + sha12(g.sha) + ")." : "No checksum was published for this release, so the file was NOT verified (its SHA-256 is " + g.sha + ")."} Review it below.` })); }
    catch (e) { res.status(502).send(view(req, { msg: "Could not stage that update: " + e.message })); }
  });
  const up = multer({ storage: multer.diskStorage({ destination: (q, f, cb) => { fs.mkdirSync(STAGE(), { recursive: true, mode: 0o700 }); cb(null, STAGE()); }, filename: (q, f, cb) => cb(null, "upload-" + crypto.randomBytes(6).toString("hex") + ".zip") }), limits: { fileSize: MAX_DOWNLOAD, files: 1 } });
  admin.post("/upload", (req, res, next) => up.single("file")(req, res, err => err ? res.status(400).send(view(req, { msg: "That upload failed (up to " + (MAX_DOWNLOAD / 1048576) + " MB)." })) : next()), verifyCsrf, (req, res) => {
    if (!req.file) return res.status(400).send(view(req, { msg: "Choose a file first." }));
    try { const sha = fileSha(req.file.path), got = stageZip(req.file.path); res.send(view(req, { ok: true, msg: `Staged version ${got}. The file's SHA-256 is ${sha}: compare it with the one the release publishes. Review it below.` })); }
    catch (e) { res.status(400).send(view(req, { msg: e.message })); }
    finally { fs.rmSync(req.file.path, { force: true }); }
  });
  admin.post("/apply", verifyCsrf, (req, res) => {
    if (!fs.existsSync(TARGET())) return res.status(400).send(view(req, { msg: "Nothing is staged yet." }));
    if (!sudoReady()) return res.status(400).send(view(req, { msg: "This server is not set up for one-click updates yet (see the line to add below)." }));
    let to = ""; try { to = JSON.parse(fs.readFileSync(path.join(INCOMING(), "app", "package.json"), "utf8")).version; } catch { /* the version is only a label */ }
    const r = applyStaged(); (res.locals = res.locals || {}).audit = { target: `${current} -> ${to || "staged release"}`, detail: r.status === 0 ? "update started" : "update did not start" }; res.send(view(req, { applyResult: r }));
  });
  return { admin, start, banner, pending: () => autoCfg().available || "", _tick: autoTick, _latestRelease: latestRelease, _stageZip: stageZip, _sudoReady: sudoReady, _sudoLine: sudoLine, _target: TARGET, _parseSha: parseSha, _isPatch: isPatch, _fetchAndStage: fetchAndStage, _noteOf: noteOf };
};

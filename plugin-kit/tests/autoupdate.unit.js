// Opt-in automatic updates in Admin > Updates: off by default, patch releases only, SHA-256 published and verified before anything is
// unpacked or applied, not while Maintenance mode is on (unless chosen), no retry loop after a failed version, a plain-language note.
// Network and sudo are faked; real unzip, real files.
//   node plugin-kit/tests/autoupdate.unit.js
const fs = require("fs"), os = require("os"), path = require("path"), crypto = require("crypto"), { spawnSync } = require("child_process");
const { load, zip, makeCounter } = require("./harness");
const APP = path.join(__dirname, "..", "..", "app"), T = makeCounter(), ok = T.ok;
const H = load();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-auto-"));
Object.assign(process.env, { VIBEPRESS_DIR: tmp, VP_DATA_DIR: tmp + "/app/data", BACKUP_DIR: tmp + "/backups", USER: "linuxuser" }); fs.mkdirSync(tmp + "/backups", { recursive: true });
const { current: currentVersion } = require(APP + "/plugins/manifest");
const [MA, MI, PA] = currentVersion().split(".").map(Number), V = { patch: `${MA}.${MI}.${PA + 1}`, patch2: `${MA}.${MI}.${PA + 2}`, minor: `${MA}.${MI + 1}.0`, major: `${MA + 1}.0.0`, same: currentVersion() };
const sha = b => crypto.createHash("sha256").update(b).digest("hex");
const mkzip = (version, extra) => zip(Object.entries(Object.assign({ "update.sh": "#!/bin/bash\necho hi", "VERSION": version + "\n", "app/package.json": JSON.stringify({ name: "vibepress", version }), "RELEASE-NOTE.txt": `Plain note for ${version}: nothing for you to do.`, "CHANGELOG.md": `# Changes\n\n## ${version}\n* technical entry for ${version}\n\n## 0.0.1\n* old\n` }, extra || {})).map(([name, data]) => ({ name, data: Buffer.from(data) })));

/* ---- the fake GitHub ---- */
let net, calls, release, sudoStatus = 0, applyResult = { status: 0, stdout: "Started as vibepress-update-1", stderr: "" }, maint = false;
const world = (version, o = {}) => {   // o: sha: "good"|"bad"|"none"|"othername", zipVersion, shaText
  const bytes = mkzip(o.zipVersion || version), good = sha(bytes);
  release = { tag_name: "v" + version, name: version, body: "notes", html_url: "https://example.test/r", assets: [{ name: `vibepress-${version}.zip`, browser_download_url: "https://example.test/z.zip", size: bytes.length }] };
  const shaName = `vibepress-${version}.zip.sha256`;
  if (o.sha !== "none") release.assets.push({ name: shaName, browser_download_url: "https://example.test/z.sha256" });
  const text = o.shaText != null ? o.shaText : o.sha === "bad" ? `${"0".repeat(64)}  vibepress-${version}.zip\n` : o.sha === "othername" ? `${good}  something-else.zip\n` : `${good}  vibepress-${version}.zip\n`;
  net = { json: async u => { calls.push("json"); return release; }, text: async u => { calls.push("text"); return text; }, download: async (u, d) => { calls.push("download"); fs.writeFileSync(d, bytes); return sha(bytes); } };
  return { bytes, good };
};
const fakeRun = (cmd, args) => { calls.push([cmd, ...args].join(" ")); if (cmd === "sudo" && args[1] === "-l") return { status: sudoStatus }; if (cmd === "sudo") return applyResult; return { status: 1 }; };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const mod = require(APP + "/updater.js")({ page: (t, b) => b, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, s, n) => n(), run: fakeRun, maintenanceOn: () => maint, net: { json: (...a) => net.json(...a), text: (...a) => net.text(...a), download: (...a) => net.download(...a) } });
const call = (m, p, body) => H.call(mod.admin, m, p, { body: body || {} });
const cfg = require(APP + "/updateconfig"), auto = () => cfg.read().auto || {};
const STAGE = tmp + "/update-staging", INC = STAGE + "/incoming";
const reset = () => { calls = []; fs.rmSync(STAGE, { recursive: true, force: true }); for (const f of ["last-update.json", "last-update-note.txt"]) fs.rmSync(tmp + "/backups/" + f, { force: true }); };
const status = o => fs.writeFileSync(tmp + "/backups/last-update.json", JSON.stringify(Object.assign({ state: "ok", from: currentVersion(), to: V.patch, started: new Date(Date.now() - 600e3).toISOString(), finished: new Date().toISOString(), auto: true }, o)));
const netCalls = () => calls.filter(c => ["json", "text", "download"].includes(c)).length;

(async () => {
  console.log("\n-- off by default --");
  reset(); world(V.patch);
  ok("a fresh install has no automatic setting on", auto().on !== true && auto().maint !== true);
  await mod._tick(true); ok("with it off, the check does nothing at all (no network, no sudo)", calls.length === 0, calls.join("|"));
  let r = await call("GET", "/"); ok("the page offers it, unticked, and says patch releases only", /Automatic updates \(optional, off by default\)/.test(r.body) && !/name="on" value="1" style="width:auto" checked/.test(r.body) && /patch releases only/.test(r.body));

  console.log("\n-- turning it on needs the prerequisites --");
  r = await call("POST", "/auto", { on: "1" }); ok("without a repository it stays off and says what is missing", r.code === 400 && /repository/.test(r.body) && auto().on === false, r.body.slice(0, 200));
  await call("POST", "/repo", { repo: "owner/vibepress" }); sudoStatus = 1;
  r = await call("POST", "/auto", { on: "1" }); ok("without the one-click (sudo) setup it stays off and says so", r.code === 400 && /one-click setup/.test(r.body) && auto().on === false);
  sudoStatus = 0; r = await call("POST", "/auto", { on: "1" }); ok("with both in place it turns on", r.code === 200 && auto().on === true && auto().maint === false);
  await call("POST", "/repo", { repo: "owner/other" }); ok("saving the repository keeps the automatic settings (the config file is merged, not replaced)", auto().on === true && cfg.read().repo === "owner/other");
  await call("POST", "/repo", { repo: "owner/vibepress" });
  ok("the sudoers line names bash and the staged script (a rule naming only the script never matches `sudo bash script`)", mod._sudoLine().includes("/usr/bin/bash " + mod._target()));

  console.log("\n-- a good patch release --");
  reset(); world(V.patch); r = await call("GET", "/");
  await mod._tick(true);
  ok("it fetched the release, its checksum, then the zip, in that order", calls.filter(c => ["json", "text", "download"].includes(c)).join() === "json,text,download", calls.join("|"));
  ok("the staged update is the patch release", JSON.parse(fs.readFileSync(INC + "/app/package.json", "utf8")).version === V.patch);
  ok("markers tell update.sh to undo on failure and that it was automatic", fs.existsSync(INC + "/ROLLBACK_ON_FAILURE") && fs.existsSync(INC + "/AUTOMATIC"));
  ok("the staged script is run once, through sudo -n, nothing else", calls.filter(c => /^sudo -n bash /.test(c)).join() === "sudo -n bash " + mod._target(), calls.join("|"));
  ok("the result says it started and that the checksum was verified", /started/.test(auto().result) && /SHA-256 verified/.test(auto().result), auto().result);
  const n0 = calls.length; await mod._tick(false); ok("a second check inside the interval does nothing", calls.length === n0);
  await mod._tick(true); ok("\"Check now\" (forced) checks again", calls.length > n0);

  console.log("\n-- only patch releases --");
  for (const k of ["minor", "major"]) { reset(); world(V[k]); await mod._tick(true); ok(`a ${k} release is never downloaded or applied; the owner is told`, !calls.includes("download") && !calls.some(c => /^sudo -n bash/.test(c)) && /not a patch release/.test(auto().result) && auto().available === V[k], auto().result); }
  ok("the isPatch rule: same major.minor and a higher patch only", mod._isPatch("0.8.9", "0.8.10") && !mod._isPatch("0.8.9", "0.9.0") && !mod._isPatch("0.8.9", "1.8.10") && !mod._isPatch("0.8.9", "0.8.9") && !mod._isPatch("0.8.9", "0.8.8") && !mod._isPatch("0.8.9", "0.7.99") && !mod._isPatch("0.8.9", "0.8.x"));
  reset(); world(V.same); await mod._tick(true); ok("the same version: up to date, nothing downloaded", !calls.includes("download") && /Up to date/.test(auto().result));

  console.log("\n-- SHA-256 published and verified --");
  reset(); world(V.patch, { sha: "none" }); await mod._tick(true); ok("a release with no checksum is not installed automatically", !calls.includes("download") && !calls.some(c => /^sudo -n bash/.test(c)) && /no SHA-256/.test(auto().result), auto().result);
  reset(); world(V.patch, { sha: "bad" }); await mod._tick(true); ok("a download that does not match the published checksum is refused before anything is unpacked", !fs.existsSync(INC) && !calls.some(c => /^sudo -n bash/.test(c)) && /does not match/.test(auto().result), auto().result);
  ok("...and the downloaded file is deleted", !fs.existsSync(STAGE + "/download.zip"));
  reset(); world(V.patch, { sha: "othername" }); await mod._tick(true); ok("a checksum file that lists a different file name does not count", !fs.existsSync(INC) && /no SHA-256 for/.test(auto().result), auto().result);
  reset(); world(V.patch, { shaText: "<html>404</html>" }); await mod._tick(true); ok("a checksum 'file' that is not a checksum does not count", !fs.existsSync(INC) && !calls.includes("download"));
  reset(); world(V.patch, { zipVersion: V.minor }); await mod._tick(true); ok("a release tagged as a patch whose zip really holds a minor version is refused (checksum matches, tag lies)", !calls.some(c => /^sudo -n bash/.test(c)) && /tagged .* but the file inside/.test(auto().result) && !fs.existsSync(INC), auto().result);
  const P = mod._parseSha, z = "vibepress-1.0.0.zip", h = "ab".repeat(32);
  ok("parseSha reads sha256sum output, binary-mode stars, upper case, several lines, and a bare hash only when the file is named after the zip", P(`${h}  ${z}\n`, z) === h && P(`${h} *${z}`, z) === h && P(`${h.toUpperCase()}  ${z}`, z) === h && P(`${"cd".repeat(32)}  other.zip\n${h}  dist/${z}\n`, z) === h && P(h, z, true) === h && P(h, z, false) === "" && P("nonsense", z, true) === "" && P(`${h}  other.zip`, z, true) === "");
  const rc = path.join(__dirname, "..", "release-checksum.js"), zf = tmp + "/vibepress-1.0.0.zip"; fs.writeFileSync(zf, mkzip("1.0.0"));
  const mk = spawnSync(process.execPath, [rc, zf], { encoding: "utf8" }), mkc = spawnSync(process.execPath, [rc, "--check", zf], { encoding: "utf8" });
  ok("the release-checksum tool writes a file the updater reads, and --check agrees", mk.status === 0 && P(fs.readFileSync(zf + ".sha256", "utf8"), "vibepress-1.0.0.zip", true) === sha(fs.readFileSync(zf)) && mkc.status === 0, mk.stderr + mkc.stderr);
  fs.appendFileSync(zf, "x"); ok("...and --check fails once the zip changes", spawnSync(process.execPath, [rc, "--check", zf], { encoding: "utf8" }).status === 1);

  console.log("\n-- Maintenance mode --");
  reset(); world(V.patch); maint = true; await mod._tick(true);
  ok("while Maintenance is on, nothing is fetched or applied", calls.length === 0 && /Maintenance mode is on/.test(auto().result), calls.join("|") + auto().result);
  r = await call("POST", "/auto", { on: "1", maint: "1" }); maint = true; calls = []; await mod._tick(true);
  ok("with \"also run while Maintenance mode is on\" ticked, it goes ahead", auto().maint === true && calls.some(c => /^sudo -n bash/.test(c)), calls.join("|"));
  await call("POST", "/auto", { on: "1" }); reset(); world(V.patch); maint = false;
  let flip = false; const was = net.download; net.download = async (...a) => { const x = await was(...a); maint = true; return x; };
  await mod._tick(true); ok("Maintenance turned on while the download ran: re-checked right before applying, so not applied", !calls.some(c => /^sudo -n bash/.test(c)) && /turned on while/.test(auto().result), auto().result); maint = false;

  console.log("\n-- no retry loop --");
  reset(); world(V.patch); status({ state: "rolled-back", to: V.patch }); await mod._tick(true);
  ok("a version that was tried and undone is not tried again", !calls.includes("download") && /undone/.test(auto().result) && /not be tried again/.test(auto().result), auto().result);
  reset(); world(V.patch); status({ state: "refused", to: V.patch }); await mod._tick(true); ok("...same for one update.sh refused to start", !calls.includes("download"));
  reset(); world(V.patch2); status({ state: "rolled-back", to: V.patch }); await mod._tick(true); ok("a NEWER patch release after a failed one is tried", calls.some(c => /^sudo -n bash/.test(c)), auto().result);
  reset(); world(V.patch); status({ state: "running", to: V.patch, started: new Date().toISOString(), finished: "" }); await mod._tick(true); ok("while an update is running nothing else starts", calls.length === 0);
  reset(); world(V.patch); status({ state: "running", to: V.patch, started: new Date(Date.now() - 3 * 3600e3).toISOString(), finished: "" }); await mod._tick(true); ok("a 'running' record hours old (the update died) does not block for ever", calls.some(c => /^sudo -n bash/.test(c)));
  reset(); world(V.patch); applyResult = { status: 1, stdout: "", stderr: "sudo: a password is required" }; await mod._tick(true); ok("if sudo refuses, the result says so, plainly", /did not start/.test(auto().result) && /password is required/.test(auto().result), auto().result); applyResult = { status: 0, stdout: "Started", stderr: "" };
  reset(); world(V.patch); sudoStatus = 1; await mod._tick(true); ok("if the sudo setup disappears later, it says what is missing instead of failing", !calls.includes("download") && /one-click setup/.test(auto().result), auto().result); sudoStatus = 0;
  reset(); world(V.patch); net.json = async () => { throw new Error("GitHub did not answer in time."); }; await mod._tick(true); ok("a GitHub outage is reported and changes nothing", /Could not check for updates: GitHub did not answer/.test(auto().result) && !fs.existsSync(INC));

  console.log("\n-- plain-language note --");
  reset(); world(V.patch); const n = mod._noteOf; fs.mkdirSync(INC, { recursive: true }); fs.writeFileSync(INC + "/RELEASE-NOTE.txt", "Fixes the login page.\nNothing to do."); fs.writeFileSync(INC + "/CHANGELOG.md", `## ${V.patch}\n* tech`); fs.writeFileSync(INC + "/update.sh", "x"); fs.mkdirSync(INC + "/app", { recursive: true }); fs.writeFileSync(INC + "/app/package.json", JSON.stringify({ version: V.patch }));
  ok("the release's own RELEASE-NOTE.txt is the note", n(INC, V.patch).text === "Fixes the login page.\nNothing to do." && n(INC, V.patch).plain === true);
  fs.rmSync(INC + "/RELEASE-NOTE.txt"); ok("without one, the CHANGELOG entry is shown and marked technical", n(INC, V.patch).text.includes("tech") && n(INC, V.patch).plain === false);
  r = await call("GET", "/"); ok("the staged update shows the note before you apply it", /What changed \(technical notes: no plain-language note came with this release\)/.test(r.body) && /\* tech/.test(r.body));
  fs.writeFileSync(tmp + "/backups/last-update-note.txt", "Fixes the login page."); status({ state: "ok" }); r = await call("GET", "/");
  ok("after an update the note and result are at the top of the page", /Last update: .* to .*\(automatic\)/.test(r.body) && /Fixes the login page\./.test(r.body));
  ok("the dashboard banner says it finished and links to the page", /update to .* finished/.test(mod.banner()) && /href="\/admin\/updates\/"/.test(mod.banner()));
  status({ state: "rolled-back", from: V.same, to: V.patch }); ok("...or that it was undone, in plain words", /failed its site check and was undone/.test(mod.banner()) && new RegExp("running " + V.same.replace(/\./g, "\\.") + " again").test(mod.banner()));
  status({ state: "ok", finished: new Date(Date.now() - 9 * 86400e3).toISOString() }); ok("the banner goes away after a week", mod.banner() === "");
  status({ state: "running", finished: "" }); ok("no banner while it is running", mod.banner() === "");

  console.log("\n-- manual flow now checks too --");
  reset(); world(V.patch); r = await call("POST", "/check"); const tok = /name="token" value="([0-9a-f]+)"/.exec(r.body)[1];
  ok("Check shows that the release publishes a checksum and that it is a patch release", /publishes a SHA-256 checksum/.test(r.body) && /It is a patch release/.test(r.body), r.body.slice(0, 400));
  r = await call("POST", "/fetch", { token: tok }); ok("Fetch verifies and says so", r.code === 200 && /matches the published checksum/.test(r.body) && fs.existsSync(INC + "/update.sh"), r.body.slice(0, 300));
  ok("a manual Apply asks for the undo-on-failure marker but is not marked automatic", (await call("POST", "/apply")).code === 200 && fs.existsSync(INC + "/ROLLBACK_ON_FAILURE") && !fs.existsSync(INC + "/AUTOMATIC"));
  reset(); world(V.patch, { sha: "bad" }); r = await call("POST", "/check"); const tok2 = /name="token" value="([0-9a-f]+)"/.exec(r.body)[1]; r = await call("POST", "/fetch", { token: tok2 }); ok("Fetch refuses a download that does not match", r.code === 502 && /does not match/.test(r.body) && !fs.existsSync(INC));
  reset(); world(V.patch, { sha: "none" }); r = await call("POST", "/check"); const tok3 = /name="token" value="([0-9a-f]+)"/.exec(r.body)[1]; ok("a release without a checksum says it cannot be verified and will not be automatic", /publishes no SHA-256/.test(r.body)); r = await call("POST", "/fetch", { token: tok3 });
  ok("by hand it can still be staged, and the page says it was NOT verified", r.code === 200 && /NOT verified/.test(r.body));

  console.log("\n-- staging a zip that sits inside the staging folder (every download and upload does) --");
  reset(); fs.mkdirSync(STAGE, { recursive: true }); fs.writeFileSync(STAGE + "/stale.txt", "old"); const inside = STAGE + "/upload-abc.zip"; fs.writeFileSync(inside, mkzip(V.patch));
  let ver; try { ver = mod._stageZip(inside); } catch (e) { ver = e.message; } ok("the zip is not deleted before it is opened, and old staging is cleared", ver === V.patch && !fs.existsSync(STAGE + "/stale.txt"), ver);

  console.log("\n-- a staged release a finished run already used is cleared at start --");
  reset(); world(V.patch); fs.mkdirSync(INC, { recursive: true }); fs.writeFileSync(INC + "/update.sh", "x"); const old = new Date(Date.now() - 3600e3); fs.utimesSync(INC, old, old); status({ state: "ok", started: new Date(Date.now() - 60e3).toISOString() });
  mod.start(); ok("start() removes it", !fs.existsSync(INC));
  fs.mkdirSync(INC, { recursive: true }); fs.writeFileSync(INC + "/update.sh", "x"); mod.start(); ok("...but keeps one staged AFTER the last run", fs.existsSync(INC + "/update.sh"));

  console.log("\n-- the documentation page matches the code --");
  const ROOT = path.join(__dirname, "..", ".."), doc = fs.readFileSync(ROOT + "/Documentation/automatic-updates.html", "utf8"), dt = doc.replace(/<[^>]+>/g, " "), upd = fs.readFileSync(APP + "/updater.js", "utf8"), sh = fs.readFileSync(ROOT + "/update.sh", "utf8"), hc = fs.readFileSync(APP + "/healthcheck.js", "utf8");
  ok("it is listed in the index, links back, and names the files the feature really uses", fs.readFileSync(ROOT + "/Documentation/index.html", "utf8").includes('href="automatic-updates.html"') && ["last-update.json", "release-checksum.js", "RELEASE-NOTE.txt", "failed-update-", "--rollback-on-failure", "--rollback"].every(w => dt.includes(w)) && ["last-update.json", "failed-update-", "--rollback-on-failure", "RELEASE-NOTE.txt"].every(w => sh.includes(w)));
  ok("the numbers on the page are the real ones (6 hours, 90 seconds, newest 5 and 3 kept, 200 MB spare, 7 days, twice in a row)", /6 \* 3600e3/.test(upd) && /every 6 hours/.test(dt) && /\|\| 90\)/.test(hc) && /within 90 seconds/.test(dt) && /tail -n \+6/.test(sh) && /tail -n \+4/.test(sh) && /newest 5 before-update backups and 3/.test(dt) && /204800/.test(sh) && /7 \* 86400e3/.test(upd) && /for a week/.test(dt) && /passes \|\| 2/.test(fs.readFileSync(APP + "/sitecheck.js", "utf8")) && /twice in a row/.test(dt));
  ok("the messages the page explains exist in the code", ["Skipped: Maintenance mode is on.", "is not a patch release", "publishes no SHA-256 checksum", "does not match the published one", "was tried on", "failed its site check and was undone", "Automatic updates stay off: this server still needs"].every(m => (upd + fs.readFileSync(ROOT + "/app/updater.js", "utf8")).includes(m)) && sh.includes("Not enough free disk space for the safety backup") && sh.includes("the automatic undo did not give a working site either".replace("the automatic", "The automatic")));
  ok("CHANGELOG has the 0.9.0 entry and mentions the Documentation page", /^## 0\.9\.0$/m.test(fs.readFileSync(ROOT + "/CHANGELOG.md", "utf8")) && /automatic-updates\.html/.test(fs.readFileSync(ROOT + "/CHANGELOG.md", "utf8")));

  fs.rmSync(tmp, { recursive: true, force: true }); H.cleanup(); process.exit(T.done());
})().catch(e => { console.error("CRASH", e); process.exit(1); });

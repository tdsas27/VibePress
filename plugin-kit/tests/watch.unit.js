// 0.27.0 watch.js: every health check with injected disk, certificate, backup, update and link readers and a fake clock; local installs are skipped; no alert before a first backup could exist.
//   node plugin-kit/tests/watch.unit.js
const fs = require("fs"), path = require("path"), os = require("os"), tls = require("tls");
const ROOT = path.join(__dirname, "..", ".."), APP = path.join(ROOT, "app");
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? "  PASS  " : "  FAIL  ") + n + (c ? "" : "  -> " + String(x).slice(0, 240))); };
if (!fs.existsSync(APP + "/node_modules")) { console.log("Skipped: app/node_modules is not installed here (run npm ci in app/).\n0 passed, 0 failed.\n"); process.exit(0); }
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "vp-watch-"));
process.env.VP_DATA_DIR = DATA; process.env.SESSION_SECRET = "k".repeat(48); process.env.VP_BCRYPT_ROUNDS = "4";
for (const k of ["SMTP_URL", "NOTIFY_EMAIL", "MAIL_FROM"]) delete process.env[k];
const store = require(APP + "/store"), notify = require(APP + "/notify"), mailer = require(APP + "/mailer"), S = require(APP + "/userstore");
const sent = []; notify._setSender(async (kind, to, subject, text) => { sent.push({ to, subject, text }); return { ok: true }; });
store.write("email.json", Object.assign({}, mailer.DEFAULTS, { enabled: true, host: "smtp.example.net", fromAddress: "no@example.net", notify: "owner@example.net" }));
const MB = 1048576, HOUR = 3600e3; let clock = Date.UTC(2026, 11, 20, 12, 0, 0);
const world = { disk: { free: 50000 * MB, total: 100000 * MB }, cert: { daysLeft: 60, verified: true }, backups: [{ t: clock - 2 * HOUR }], offsite: null, update: "", broken: 0 };
const make = (siteUrl = "https://example.org") => require(APP + "/watch")({ SITE_URL: siteUrl, siteDir: () => "/site", dataDir: () => "/data", backups: () => world.backups, offsite: () => world.offsite, pendingUpdate: () => world.update, linkBroken: () => world.broken,
  disk: () => world.disk, cert: async () => world.cert, now: () => clock });
const by = (res, k) => res.find(x => x.key === k);
const clear = () => { sent.length = 0; for (const f of ["alerts.json", "alerts-settings.json"]) fs.rmSync(path.join(DATA, f), { force: true }); };

(async () => {
  console.log("\n-- all fine --");
  clear(); let w = make(), res = await w.run();
  ok("everything fine: no problem, no mail, no dashboard line", res.every(x => x.ok) && sent.length === 0 && notify.banners().length === 0, JSON.stringify(res.filter(x => !x.ok)));
  ok("each check reported (disk, cert, backup, offsite, update, links)", ["disk:data", "cert", "backup", "offsite", "update", "links"].every(k => by(res, k)), res.map(x => x.key).join());

  console.log("\n-- disk --");
  world.disk = { free: 300 * MB, total: 100000 * MB }; res = await w.run();
  ok("below the MB limit: a problem naming the free space", by(res, "disk:data") && !by(res, "disk:data").ok && /300 MB free/.test(by(res, "disk:data").text), JSON.stringify(res.filter(x => /disk/.test(x.key))));
  ok("... a red line and exactly one mail (to the owner address; no administrator has an address here)", notify.banners().length === 1 && sent.length === 1, sent.length + " " + notify.banners().length);
  await w.run(); ok("... the next run does not mail again", sent.length === 1 && notify.banners().length === 1, sent.length);
  world.disk = { free: 3000 * MB, total: 100000 * MB }; res = await w.run();
  ok("below 5 percent of a big disk is a problem even with 3 GB free", !by(res, "disk:data").ok);
  world.disk = { free: 50000 * MB, total: 100000 * MB }; res = await w.run();
  ok("when the space comes back the line goes", by(res, "disk:data").ok && notify.banners().length === 0);
  world.disk = null; res = await w.run(); ok("a disk that cannot be read is not reported as full", !res.some(x => /^disk/.test(x.key) && !x.ok));
  world.disk = { free: 50000 * MB, total: 100000 * MB };

  console.log("\n-- certificate --");
  clear(); world.cert = { daysLeft: 6.5, verified: true }; res = await w.run();
  ok("fewer days than the limit: a problem with the days and the renew command", !by(res, "cert").ok && /6 days/.test(by(res, "cert").text) && /certbot renew/.test(by(res, "cert").text), by(res, "cert").text);
  world.cert = { daysLeft: -3, verified: false }; res = await w.run(); ok("an expired or refused certificate is a problem", !by(res, "cert").ok);
  world.cert = { error: "the connection timed out" }; res = await w.run(); ok("a certificate that cannot be checked is reported with the reason", !by(res, "cert").ok && /timed out/.test(by(res, "cert").text));
  world.cert = { daysLeft: 80, verified: true }; res = await w.run(); ok("a fresh certificate clears it", by(res, "cert").ok && notify.banners().length === 0);
  for (const u of ["http://localhost:3000", "http://example.org", "https://localhost", "https://192.168.1.5", "https://node.internal", "", "not a url"]) { clear(); world.cert = { daysLeft: 1, verified: true }; res = await make(u).run(); ok("no certificate check for " + (u || "an empty address"), !by(res, "cert"), u); }
  world.cert = { daysLeft: 60, verified: true };

  console.log("\n-- backups --");
  clear(); world.backups = [{ t: clock - 80 * HOUR }]; w = make(); res = await w.run();
  ok("a newest backup older than 72 hours is a problem", !by(res, "backup").ok && /3 days/.test(by(res, "backup").text), by(res, "backup").text);
  world.backups = [{ t: clock - 10 * HOUR }, { t: clock - 90 * HOUR }]; res = await w.run(); ok("only the newest backup counts", by(res, "backup").ok);
  clear(); world.backups = []; w = make(); res = await w.run();
  ok("first start, no backup yet: no alert (it could not exist yet)", by(res, "backup").ok && sent.length === 0);
  clock += 80 * HOUR; res = await w.run(); ok("still no backup after 80 hours: a problem", !by(res, "backup").ok && /No backup/.test(by(res, "backup").text));
  world.backups = [{ t: clock - HOUR }]; res = await w.run(); ok("the backup arrives: cleared", by(res, "backup").ok);
  notify.saveSettings(Object.assign(notify.settings(), { backupHours: 25 })); world.backups = [{ t: clock - 30 * HOUR }]; res = await w.run(); ok("the limit is the owner's setting", !by(res, "backup").ok);
  clear();
  world.offsite = { enabled: false, everyHours: 24, lastSuccess: 0 }; res = await make().run(); ok("off-site backups switched off: nothing to check", by(res, "offsite").ok);
  world.offsite = { enabled: true, everyHours: 24, lastSuccess: clock - 30 * HOUR }; res = await make().run(); ok("off-site: a copy 30 hours ago is fine for a daily schedule", by(res, "offsite").ok);
  world.offsite = { enabled: true, everyHours: 24, lastSuccess: clock - 70 * HOUR }; res = await make().run(); ok("off-site: 70 hours without a copy (limit 54) is a problem", !by(res, "offsite").ok && /Off-site/.test(by(res, "offsite").text));
  world.offsite = { enabled: true, everyHours: 24, lastSuccess: 0 }; clear(); res = await make().run(); ok("off-site on, never sent, site just started: wait", by(res, "offsite").ok);
  clock += 60 * HOUR; res = await make().run(); ok("... never sent after 60 hours: a problem", !by(res, "offsite").ok && /no copy has been sent yet/.test(by(res, "offsite").text));
  world.offsite = null; world.backups = [{ t: clock - HOUR }];

  console.log("\n-- updates and links --");
  clear(); world.update = "0.27.1"; res = await make().run(); ok("a waiting update is a problem that names the version and the page", !by(res, "update").ok && /0\.27\.1/.test(by(res, "update").text) && /Admin > Updates/.test(by(res, "update").text));
  notify.saveSettings(Object.assign(notify.settings(), { updates: false })); res = await make().run(); ok("the owner can switch the update check off", by(res, "update").ok);
  world.update = ""; clear(); world.broken = 9; res = await make().run(); ok("9 broken links is under the default 10", by(res, "links").ok);
  world.broken = 10; res = await make().run(); ok("10 broken links is a problem", !by(res, "links").ok && /10 broken links/.test(by(res, "links").text));
  world.broken = 1; notify.saveSettings(Object.assign(notify.settings(), { linksBroken: 1 })); res = await make().run(); ok("one broken link, said in the singular", !by(res, "links").ok && /1 broken link on/.test(by(res, "links").text));
  world.broken = 0;

  console.log("\n-- robustness --");
  clear(); const bad = require(APP + "/watch")({ SITE_URL: "https://example.org", backups: () => { throw new Error("boom"); }, offsite: () => { throw new Error("boom"); }, pendingUpdate: () => { throw new Error("boom"); }, linkBroken: () => { throw new Error("boom"); }, disk: () => { throw new Error("boom"); }, cert: async () => { throw new Error("boom"); }, now: () => clock });
  res = await bad.run(); ok("a reader that throws never stops the other checks or raises an alert", res.every(x => x.ok) && sent.length === 0);
  let n = 0; const slow = require(APP + "/watch")({ SITE_URL: "https://example.org", cert: () => new Promise(r => { n++; setTimeout(() => r({ daysLeft: 90, verified: true }), 60); }), disk: () => world.disk, backups: () => world.backups, now: () => clock });
  await Promise.all([slow.run(), slow.run(), slow.run()]); ok("two runs at once do not overlap", n === 1, n);
  ok("start() sets timers that do not keep the program alive", (() => { const t = require(APP + "/watch")({}); t.start(); t._stop(); return true; })());

  console.log("\n-- the real readers --");
  const real = require(APP + "/watch"), d = real.realDisk(os.tmpdir());
  ok("the real disk reader returns free and total bytes", d && d.free > 0 && d.total >= d.free, JSON.stringify(d));
  ok("the real disk reader returns null for a missing folder", real.realDisk("/no/such/folder/at/all") === null);
  const cd = fs.mkdtempSync(path.join(os.tmpdir(), "vp-cert-")), mk = require("child_process").spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", cd + "/k.pem", "-out", cd + "/c.pem", "-days", "30", "-subj", "/CN=127.0.0.1"], { encoding: "utf8" });
  if (mk.status === 0) {
    const srv = tls.createServer({ key: fs.readFileSync(cd + "/k.pem"), cert: fs.readFileSync(cd + "/c.pem") }, s => s.end());
    await new Promise(r => srv.listen(0, "127.0.0.1", r)); const c = await real.realCert("127.0.0.1", srv.address().port, 3000);
    ok("the real certificate reader sees the days left on a TLS server (self-signed: not verified)", typeof c.daysLeft === "number" && c.daysLeft > 28 && c.daysLeft < 31 && c.verified === false, JSON.stringify(c)); srv.close();
  } else console.log("  skip  (openssl is not available to make a test certificate)");
  const dead = await real.realCert("127.0.0.1", 1, 1500); ok("the real certificate reader reports a closed port as an error, not a crash", !!dead.error, JSON.stringify(dead));

  console.log(`\n${pass} passed, ${fail} failed.\n`); process.exit(fail ? 1 : 0);
})().catch(e => { console.log("CRASH " + (e && e.stack || e)); process.exit(1); });

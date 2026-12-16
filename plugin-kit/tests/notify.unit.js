// 0.27.0 notify.js: who is told, once per week per problem, the dashboard lines, no mail server, settings, and that the alert files stay out of backups.
//   node plugin-kit/tests/notify.unit.js
const fs = require("fs"), path = require("path"), os = require("os");
const ROOT = path.join(__dirname, "..", ".."), APP = path.join(ROOT, "app");
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? "  PASS  " : "  FAIL  ") + n + (c ? "" : "  -> " + String(x).slice(0, 240))); };
if (!fs.existsSync(APP + "/node_modules")) { console.log("Skipped: app/node_modules is not installed here (run npm ci in app/).\n0 passed, 0 failed.\n"); process.exit(0); }
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "vp-notify-"));
process.env.VP_DATA_DIR = DATA; process.env.SESSION_SECRET = "k".repeat(48); process.env.VP_BCRYPT_ROUNDS = "4";
for (const k of ["SMTP_URL", "NOTIFY_EMAIL", "MAIL_FROM"]) delete process.env[k];
const store = require(APP + "/store"), notify = require(APP + "/notify"), S = require(APP + "/userstore"), mailer = require(APP + "/mailer");
const sent = [], logs = [];
notify._setSender(async (kind, to, subject, text) => { sent.push({ kind, to, subject, text }); return { ok: true }; });
notify.setLog((a, d, x) => logs.push({ a, d, x }));
const users = list => S.save({ v: 2, users: list.map((u, i) => Object.assign({ id: "u" + i, username: "n" + i, hash: "x", enrolled: true, active: true, role: "admin" }, u)) });
const reset = () => { sent.length = 0; logs.length = 0; for (const f of ["alerts.json", "alerts-settings.json", "email.json"]) fs.rmSync(path.join(DATA, f), { force: true }); };

(async () => {
  console.log("\n-- settings --");
  let s = notify.settings();
  ok("defaults: on, to everybody, 500 MB, 5 percent, 14 days, 72 hours, 10 links", s.enabled && s.to === "all" && s.diskMinMb === 500 && s.diskMinPercent === 5 && s.certDays === 14 && s.backupHours === 72 && s.linksBroken === 10 && s.updates);
  ok("a bad number is refused with a message (not replaced quietly)", /Free disk space/.test(notify.check({ diskMinMb: "5", diskMinPercent: "5", certDays: "14", backupHours: "72", linksBroken: "10" }).error || ""));
  ok("backup age below 25 hours is refused (a daily backup would always look late)", !!notify.check({ diskMinMb: "500", diskMinPercent: "5", certDays: "14", backupHours: "24", linksBroken: "10" }).error);
  const good = notify.check({ enabled: "1", to: "owner", diskMinMb: "800", diskMinPercent: "7", certDays: "10", backupHours: "48", linksBroken: "3", updates: "" });
  ok("a good form is accepted", good.value && good.value.to === "owner" && good.value.diskMinMb === 800 && good.value.updates === false, JSON.stringify(good));
  notify.saveSettings(good.value); s = notify.settings();
  ok("saved settings are read back", s.to === "owner" && s.diskMinMb === 800 && s.certDays === 10 && s.updates === false && s.enabled);
  fs.writeFileSync(path.join(DATA, "alerts-settings.json"), JSON.stringify({ diskMinMb: -4, certDays: "x", to: "evil" }));
  s = notify.settings(); ok("a damaged settings file falls back to the defaults", s.diskMinMb === 500 && s.certDays === 14 && s.to === "all");

  console.log("\n-- who is told --");
  reset(); store.write("email.json", Object.assign({}, mailer.DEFAULTS, { enabled: true, host: "smtp.example.net", fromAddress: "no@example.net", notify: "owner@example.net" }));
  users([{ email: "a@example.net" }, { email: "OWNER@example.net" }, { role: "editor", email: "ed@example.net" }, { active: false, email: "off@example.net" }, { enrolled: false, email: "new@example.net" }, { email: "" }, { email: "not an address" }]);
  let r = notify.recipients();
  ok("the owner address and active, finished administrators with an address", JSON.stringify(r) === JSON.stringify(["owner@example.net", "a@example.net"]), JSON.stringify(r));
  ok("editors, switched-off, unfinished accounts and bad addresses are left out", !r.some(a => /ed@|off@|new@|not an/.test(a)));
  ok("the same address in a different case is told once", r.filter(a => a.toLowerCase() === "owner@example.net").length === 1);
  ok("to = owner: only the owner address", JSON.stringify(notify.recipients("owner")) === JSON.stringify(["owner@example.net"]));
  const alsoR = notify.recipients("all", ["me@example.net", "a@example.net"]);
  ok("'also' adds the person an alert is about, first, and nobody twice", JSON.stringify(alsoR) === JSON.stringify(["me@example.net", "a@example.net", "owner@example.net"]), JSON.stringify(alsoR));

  console.log("\n-- sending and the weekly rule --");
  r = await notify.owner("watch", "Disk is low", "The disk is nearly full.", { key: "k1" });
  ok("one mail to each person", r.sent === 2 && sent.length === 2 && sent.every(m => m.subject === "Disk is low" && m.kind === "watch"), JSON.stringify(r));
  ok("the mail says where to change the settings, and is plain text", /Admin > Email > Alerts/.test(sent[0].text) && !/<[a-z]/i.test(sent[0].text));
  r = await notify.owner("watch", "Disk is low", "again", { key: "k1" });
  ok("the same problem a second time is not mailed (one a week)", r.skipped && sent.length === 2, JSON.stringify(r));
  r = await notify.owner("watch", "Other", "other", { key: "k2" }); ok("a different problem is mailed", r.sent === 2 && sent.length === 4);
  r = await notify.owner("watch", "Disk is low", "again", { key: "k1", minGapMs: 0 }); ok("minGapMs 0 always sends", r.sent === 2);
  const st = JSON.parse(fs.readFileSync(path.join(DATA, "alerts.json"), "utf8"));
  st.last.k1 = Date.now() - 8 * 86400e3; fs.writeFileSync(path.join(DATA, "alerts.json"), JSON.stringify(st));
  sent.length = 0; r = await notify.owner("watch", "Disk is low", "a week later", { key: "k1" }); ok("after a week the same problem is mailed again", r.sent === 2);
  ok("each send leaves a line in the audit log", logs.some(l => l.a === "alert.watch" && /2 sent/.test(l.d)));
  sent.length = 0; r = await notify.owner("watch", "S", "x".repeat(9000), { key: "big" }); ok("a very long text is cut", sent[0].text.length < 3700);
  sent.length = 0; r = await notify.owner("watch", "bad\r\nBcc: evil@example.org", "t", { key: "inj" }); ok("a subject cannot carry a line break (header injection)", !/[\r\n]/.test(sent[0].subject));
  notify._setSender(async (kind, to) => { if (/owner@/.test(to)) throw new Error("refused"); return { ok: true }; });
  r = await notify.owner("watch", "One fails", "t", { key: "partial" }); ok("one failed address does not stop the others", r.sent === 1 && r.failed === 1, JSON.stringify(r));
  notify._setSender(async () => ({ ok: false, error: "down" }));
  r = await notify.owner("watch", "All fail", "t", { key: "allfail" }); ok("when nothing could be sent the problem is not marked as told", r.sent === 0 && !JSON.parse(fs.readFileSync(path.join(DATA, "alerts.json"), "utf8")).last.allfail);
  notify._setSender(async (kind, to, subject, text) => { sent.push({ kind, to, subject, text }); return { ok: true }; });

  console.log("\n-- switched off, no mail server --");
  notify.saveSettings(Object.assign(notify.settings(), { enabled: false })); sent.length = 0;
  r = await notify.owner("watch", "Quiet", "t", { key: "q1", banner: "A line" });
  ok("alerts off: no mail, but a requested dashboard line is still made", r.skipped && sent.length === 0 && notify.banners().some(b => b.text === "A line"));
  r = await notify.owner("alert-test", "Test", "t", { key: "q2", force: true }); ok("force (the test button) sends even when alerts are off", r.sent === 2);
  reset(); notify._setSender(null); users([{ email: "a@example.net" }]);
  r = await notify.owner("watch", "No server", "t", { key: "n1", banner: "Shown anyway" });
  ok("no mail server: nothing is sent, nothing throws, the reason is given", r.sent === 0 && /not set up/.test(r.skipped), JSON.stringify(r));
  ok("... and the audit log gets a line saying it was only shown", logs.some(l => /not emailed/.test(l.d) && l.x && l.x.ok === false));
  ok("... and the dashboard line is there", notify.banners().length === 1 && notify.banners()[0].text === "Shown anyway");
  notify._setSender(async (kind, to, subject, text) => { sent.push({ kind, to, subject, text }); return { ok: true }; });

  console.log("\n-- problems and their dashboard lines --");
  reset(); users([{ email: "a@example.net" }]); sent.length = 0;
  await notify.problem("watch:disk", "Disk is nearly full", { kind: "watch", subject: "Disk" });
  ok("a problem shows a line and sends one mail", notify.banners().length === 1 && sent.length === 1);
  await notify.problem("watch:disk", "Disk is nearly full", { kind: "watch", subject: "Disk" });
  ok("the next check (30 minutes later) does not mail again, the line stays", sent.length === 1 && notify.banners().length === 1);
  ok("resolve removes the line", notify.resolve("watch:disk") === true && notify.banners().length === 0);
  await notify.problem("watch:disk", "Disk is nearly full again", { kind: "watch", subject: "Disk" });
  ok("a problem that comes back after it was fixed is mailed again at once", sent.length === 2);
  ok("resolving something unknown is harmless", notify.resolve("nothing") === false);
  await notify.owner("signin", "S", "t", { key: "ttl", banner: "short", bannerMs: 1 });
  await new Promise(r => setTimeout(r, 15));
  ok("a line with a lifetime disappears by itself", !notify.banners().some(b => b.text === "short"));
  for (let i = 0; i < 60; i++) await notify.owner("signin", "S", "t", { key: "many" + i, banner: "line " + i, to: "owner" });
  ok("the number of lines is capped", notify.banners().length <= 40);
  ok("line text is plain text with no control characters", notify.banners().every(b => !/[\u0000-\u001f]/.test(b.text)));

  console.log("\n-- files --");
  const bk = fs.readFileSync(APP + "/backup.js", "utf8"), gen = new RegExp(/const GENERATED = (\/.*\/);/.exec(bk)[1].slice(1, -1));
  ok("the alert state (alerts.json) and the known addresses are never put in a backup", gen.test("alerts.json") && gen.test("signin-seen.json"));
  ok("the owner's choices (alerts-settings.json, signinalerts.json) are in backups", !gen.test("alerts-settings.json") && !gen.test("signinalerts.json"));
  ok("first run is remembered once", (() => { const a = notify.firstRun(1000), b = notify.firstRun(99999); return a === b; })());

  console.log(`\n${pass} passed, ${fail} failed.\n`); process.exit(fail ? 1 : 0);
})().catch(e => { console.log("CRASH " + (e && e.stack || e)); process.exit(1); });

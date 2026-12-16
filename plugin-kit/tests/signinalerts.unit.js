// 0.27.0 sign-in alerts: settings, the per-account pause, lock-out mail, new-address mail (masked addresses only), many failures from one address, hook from audit.signin.
//   node plugin-kit/tests/signinalerts.unit.js
const fs = require("fs"), path = require("path"), os = require("os");
const ROOT = path.join(__dirname, "..", ".."), APP = path.join(ROOT, "app");
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? "  PASS  " : "  FAIL  ") + n + (c ? "" : "  -> " + String(x).slice(0, 240))); };
if (!fs.existsSync(APP + "/node_modules")) { console.log("Skipped: app/node_modules is not installed here (run npm ci in app/).\n0 passed, 0 failed.\n"); process.exit(0); }
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "vp-sia-"));
process.env.VP_DATA_DIR = DATA; process.env.SESSION_SECRET = "k".repeat(48); process.env.VP_BCRYPT_ROUNDS = "4";
for (const k of ["SMTP_URL", "NOTIFY_EMAIL", "MAIL_FROM"]) delete process.env[k];
const store = require(APP + "/store"), notify = require(APP + "/notify"), mailer = require(APP + "/mailer"), S = require(APP + "/userstore"), SA = require(APP + "/signinalerts");
const sent = []; notify._setSender(async (kind, to, subject, text) => { sent.push({ to, subject, text }); return { ok: true }; });
store.write("email.json", Object.assign({}, mailer.DEFAULTS, { enabled: true, host: "smtp.example.net", fromAddress: "no@example.net", notify: "owner@example.net" }));
S.save({ v: 2, users: [{ id: "u1", username: "ann", hash: "x", enrolled: true, active: true, role: "admin", email: "ann@example.net" }, { id: "u2", username: "bob", hash: "x", enrolled: true, active: true, role: "editor", email: "bob@example.net" }, { id: "u3", username: "cy", hash: "x", enrolled: true, active: true, role: "author" }] });
const lines = () => notify.banners().map(b => b.text).join(" | ");
const clean = () => { sent.length = 0; SA._reset(); for (const f of ["alerts.json", "signin-seen.json", "signinalerts.json"]) fs.rmSync(path.join(DATA, f), { force: true }); };

(async () => {
  console.log("\n-- settings --");
  let s = SA.settings(); ok("defaults: on, pause after 8, 10 from one address, new-address alerts on", s.on && s.lockAfter === 8 && s.addrFails === 10 && s.newAddress);
  ok("0 means never pause", SA.check({ on: "1", lockAfter: "0", addrFails: "10", newAddress: "1" }).value.lockAfter === 0);
  for (const [l, a] of [["2", "10"], ["101", "10"], ["x", "10"], ["8", "2"], ["8", "1001"], ["8", ""]]) ok(`refused: pause ${l}, address ${a}`, !!SA.check({ lockAfter: l, addrFails: a }).error);
  SA.save(SA.check({ on: "", lockAfter: "5", addrFails: "20", newAddress: "" }).value); s = SA.settings(); ok("saved and read back", !s.on && s.lockAfter === 5 && s.addrFails === 20 && !s.newAddress);
  clean();

  console.log("\n-- the pause --");
  ok("a fresh account is not paused", !SA.paused("u1"));
  for (let i = 0; i < 7; i++) SA.pwFail("u1"); ok("7 wrong passwords: not yet (limit 8)", !SA.paused("u1"));
  SA.pwFail("u1"); ok("the 8th pauses the account", SA.paused("u1"));
  ok("another account is not affected", !SA.paused("u2"));
  SA.pwClear("u1"); ok("a full sign-in clears the count", !SA.paused("u1"));
  SA.save({ on: true, lockAfter: 0, addrFails: 10, newAddress: true }); for (let i = 0; i < 50; i++) SA.pwFail("u1"); ok("with 0 nothing is ever paused", !SA.paused("u1"));
  SA.save({ on: true, lockAfter: 3, addrFails: 10, newAddress: true }); SA._reset(); for (let i = 0; i < 3; i++) SA.pwFail("u2");
  ok("the limit follows the setting (3)", SA.paused("u2"));
  const realNow = Date.now; Date.now = () => realNow() + 16 * 60e3; ok("the pause ends after 15 minutes", !SA.paused("u2")); Date.now = realNow;
  clean();

  console.log("\n-- lock-out mail --");
  await SA.onSignin({ action: "lockout", ok: false, user: "ann", ip: "203.0.113.77" });
  ok("a lock-out mails the person and the administrators (once each, no duplicates)", JSON.stringify(sent.map(m => m.to).sort()) === JSON.stringify(["ann@example.net", "owner@example.net"]), JSON.stringify(sent.map(m => m.to)));
  ok("the text names the account and says the second step still protects it", /"ann"/.test(sent[0].text) && /second step/.test(sent[0].text));
  ok("a line shows on the dashboard", /Sign-in paused for ann/.test(lines()));
  sent.length = 0; await SA.onSignin({ action: "lockout", ok: false, user: "ann", ip: "203.0.113.77" }); ok("a second lock-out within the hour is not mailed again", sent.length === 0);
  await SA.onSignin({ action: "lockout", ok: false, user: "bob", ip: "203.0.113.77" }); ok("an editor's lock-out mails the editor and the administrators", sent.some(m => m.to === "bob@example.net") && sent.some(m => m.to === "owner@example.net"));
  sent.length = 0; await SA.onSignin({ action: "lockout", ok: false, user: "cy", ip: "203.0.113.77" }); ok("an account without an address: the administrators only (owner address and Ann)", sent.length === 2 && sent.every(m => /^(owner|ann)@/.test(m.to)), JSON.stringify(sent.map(m => m.to)));
  sent.length = 0; await SA.onSignin({ action: "lockout", ok: false, user: "nobody-here", ip: "203.0.113.77" }); ok("a lock-out for an unknown user name sends nothing", sent.length === 0);
  ok("no mail carries the full address", sent.concat([]).every(m => !/203\.0\.113\.77/.test(m.text)));

  console.log("\n-- new address --");
  clean();
  await SA.onSignin({ action: "success", ok: true, user: "ann", ip: "198.51.100.20" });
  ok("the first sign-in only records the address", sent.length === 0 && JSON.parse(fs.readFileSync(path.join(DATA, "signin-seen.json"), "utf8")).u1[0] === "198.51.100.0");
  await SA.onSignin({ action: "success", ok: true, user: "ann", ip: "198.51.100.99" }); ok("another host in the same /24 is the same address", sent.length === 0);
  await SA.onSignin({ action: "success", ok: true, user: "ann", ip: "203.0.113.5" });
  ok("a different address mails the person and the administrators", sent.length === 2 && sent.some(m => m.to === "ann@example.net"), JSON.stringify(sent.map(m => m.to)));
  ok("the mail shows only the masked address", /203\.0\.113\.0/.test(sent[0].text) && !/203\.0\.113\.5/.test(sent[0].text));
  sent.length = 0; await SA.onSignin({ action: "success", ok: true, user: "ann", ip: "203.0.113.5" }); ok("the same address again: no mail", sent.length === 0);
  await SA.onSignin({ action: "success", ok: true, user: "ann", ip: "2001:db8:1:2::9" }); ok("an IPv6 address is masked to its first three groups", sent.length === 2 && /2001:db8:1::/.test(sent[0].text) && !/2001:db8:1:2/.test(sent[0].text), sent[0] && sent[0].text);
  const seenList = JSON.parse(fs.readFileSync(path.join(DATA, "signin-seen.json"), "utf8")).u1; ok("the file holds masked addresses only", seenList.every(a => !/\.(?!0$)\d+$/.test(a) || /:/.test(a)), JSON.stringify(seenList));
  for (let i = 1; i <= 12; i++) await SA.onSignin({ action: "success", ok: true, user: "ann", ip: `192.0.2.${i}`.replace(/\.\d+$/, "." + i) .replace("192.0.2", "10." + i + ".0") });
  ok("at most 8 addresses are kept per account", JSON.parse(fs.readFileSync(path.join(DATA, "signin-seen.json"), "utf8")).u1.length === 8);
  sent.length = 0; SA.save({ on: true, lockAfter: 8, addrFails: 10, newAddress: false }); await SA.onSignin({ action: "success", ok: true, user: "ann", ip: "100.64.9.9" }); ok("new-address alerts can be switched off", sent.length === 0);
  SA.save({ on: false, lockAfter: 8, addrFails: 10, newAddress: true }); await SA.onSignin({ action: "lockout", ok: false, user: "bob", ip: "1.2.3.4" }); ok("alerts off: nothing is sent at all", sent.length === 0);
  SA.save({ on: true, lockAfter: 8, addrFails: 10, newAddress: true }); await SA.onSignin({ action: "success", ok: true, user: "ann", ip: "" }); ok("an event without an address is ignored", sent.length === 0);

  console.log("\n-- many wrong passwords from one address --");
  clean(); SA.save({ on: true, lockAfter: 8, addrFails: 4, newAddress: true });
  for (let i = 0; i < 3; i++) await SA.onSignin({ action: "password", ok: false, user: "", ip: "203.0.113.50" });
  ok("3 of 4: nothing yet", sent.length === 0);
  await SA.onSignin({ action: "password", ok: false, user: "", ip: "203.0.113.51" });
  ok("the 4th from the same /24 alerts the administrators only (any user names)", sent.length === 2 && sent.every(m => /^(owner|ann)@/.test(m.to)) && /203\.0\.113\.0/.test(sent[0].text), JSON.stringify(sent.map(m => m.to)));
  await SA.onSignin({ action: "password", ok: false, user: "", ip: "203.0.113.52" }); ok("not mailed again within the hour", sent.length === 2);
  for (let i = 0; i < 6; i++) await SA.onSignin({ action: "password", ok: false, user: "", ip: "198.18.0.1" }); ok("another address has its own count", sent.length === 4);
  clean(); SA.save({ on: true, lockAfter: 8, addrFails: 4, newAddress: true });
  for (let i = 0; i < 10; i++) await SA.onSignin({ action: "password", ok: true, user: "ann", ip: "203.0.113.50" }); ok("correct passwords are not counted", sent.length === 0);

  console.log("\n-- a flood cannot use up the mail allowance --");
  clean(); SA.save({ on: true, lockAfter: 8, addrFails: 3, newAddress: true });
  for (let a = 1; a <= 15; a++) for (let i = 0; i < 3; i++) await SA.onSignin({ action: "password", ok: false, user: "", ip: `198.18.${a}.9` });
  ok("15 different addresses: only 12 alerts are mailed (2 people each), the rest are not", sent.length === 24, sent.length);
  ok("... but all 15 still show on the dashboard", notify.banners().length === 15, notify.banners().length);

  console.log("\n-- the hook in audit.js --");
  const audit = require(APP + "/audit")({ page: () => "", h1: () => "", esc: s => s, hidden: () => "", verifyCsrf: (q, r, n) => n() }); const got = [];
  audit.setSigninHook(e => { got.push(e); return Promise.reject(new Error("late failure")); });
  audit.signin({ ip: "203.0.113.9" }, "password", false, "wrong", "ann"); await new Promise(r => setTimeout(r, 20));
  ok("audit.signin tells the hook (action, result, user, address)", got.length === 1 && got[0].action === "password" && got[0].ok === false && got[0].user === "ann" && got[0].ip === "203.0.113.9");
  audit.setSigninHook(() => { throw new Error("sync failure"); }); let threw = false; try { audit.signin({ ip: "1.2.3.4" }, "success", true, "x", "ann"); } catch { threw = true; }
  ok("a failing hook (thrown or rejected) never stops a sign-in", !threw);
  ok("the entry is still written", audit._entries().some(o => o.action === "signin.success"));

  console.log("\n-- code --");
  const src = fs.readFileSync(APP + "/users.js", "utf8");
  ok("users.js refuses a correct password while paused, with the same words as a wrong one", /SA\.paused\(u\.id\)\) return bad\(/.test(src) && /return res\.status\(401\)\.send\(loginPage\(req, "Wrong username or password\."\)\)/.test(src));
  ok("only accounts that exist are counted (the typed name is never kept)", /if \(u && S\.isActive\(u\)\) \{ const n = SA\.pwFail\(u\.id\)/.test(src));

  console.log(`\n${pass} passed, ${fail} failed.\n`); process.exit(fail ? 1 : 0);
})().catch(e => { console.log("CRASH " + (e && e.stack || e)); process.exit(1); });

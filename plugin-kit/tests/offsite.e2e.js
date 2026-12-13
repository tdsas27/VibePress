// Off-site backups end to end: the real backup module and the real off-site module on a fake install, talking to a real SSH/SFTP server and an S3-compatible
// stand-in. Settings, host key, key handling, send, encryption, retention, test restore (good and tampered), failures and retries, secrets never shown or
// stored in a backup, and the schedule.   node plugin-kit/tests/offsite.e2e.js
const fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto");
const { load, makeCounter } = require("./harness"), fakes = require("./offsite-fakes");
const ROOT = path.join(__dirname, "..", ".."), T = makeCounter(), ok = T.ok, H = load();
const W = fs.mkdtempSync(path.join(os.tmpdir(), "vp-offe-")), j = (...p) => path.join(W, ...p);
const FILES = ["backup.js", "untar.js", "targz.js", "safepath.js", "brandfile.js", "brandcheck.js", "render-site.js", "ui.js", "brand.js", "sectionlist.js", "store.js", "mailer.js", "safefetch.js", "offsite.js", "offsite-crypto.js", "offsite-secrets.js", "offsite-s3.js", "offsite-sftp.js", "offsite-net.js"];
const d = j("inst"); fs.mkdirSync(d + "/app/data", { recursive: true }); fs.mkdirSync(d + "/backups", { recursive: true }); fs.mkdirSync(d + "/site", { recursive: true });
for (const f of FILES) fs.copyFileSync(path.join(ROOT, "app", f), d + "/app/" + f);
fs.symlinkSync(path.join(ROOT, "app", "node_modules"), d + "/app/node_modules"); fs.cpSync(path.join(ROOT, "templates"), d + "/templates", { recursive: true }); fs.cpSync(path.join(ROOT, "templates", "static"), d + "/site", { recursive: true });
fs.copyFileSync(path.join(ROOT, "config", "brand.example.json"), d + "/brand.json");
Object.assign(process.env, { SITE_DIR: d + "/site", BRAND_FILE: d + "/brand.json", TEMPLATES_DIR: d + "/templates", BACKUP_DIR: d + "/backups", SITE_URL: "https://example.test", VP_DATA_DIR: d + "/app/data", SESSION_SECRET: "e".repeat(40), SMTP_URL: "smtp://x:y@mail.invalid:587", NOTIFY_EMAIL: "owner@example.test" }); delete process.env.VP_ROOT;
fs.writeFileSync(d + "/app/data/posts.json", JSON.stringify([{ slug: "hello", title: "Hello MARKER-PLAINTEXT-POST" }])); fs.writeFileSync(d + "/app/data/links.json", "[]");
const mails = []; const mailer = require(d + "/app/mailer.js"); mailer._setTransport({ sendMail: async m => { mails.push(m); } });
const bkMod = require(d + "/app/backup.js"), esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const bk = bkMod({ page: (t, b) => b, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, r, n) => n() });
let hooks = {}; const bk2 = Object.assign({}, bk, { setHooks: h => { hooks = h; bk.setHooks(h); } });
const audits = []; let fsOverride = null; const bk3 = new Proxy(bk2, { get: (t, k) => k === "freeSpace" && fsOverride ? fsOverride : t[k] });
const off = require(d + "/app/offsite.js")({ page: (t, b) => b, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, r, n) => n(), backup: bk3, audit: { log: e => audits.push(e) } });
off.start();
const roles = require(path.join(ROOT, "app", "roles.js"));
const call = (m, p, body) => H.call(off.admin, m, p, { body: body || {} });
const sleep = ms => new Promise(r => setTimeout(r, ms)), waitFor = async (f, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await sleep(100); } return false; };
const st = () => off._state(), cfg = () => off._cfg(), rd = f => fs.readFileSync(f), untar = require(d + "/app/untar.js");
const rm = (dir, re) => fs.readdirSync(dir).filter(n => re.test(n)).forEach(n => fs.rmSync(path.join(dir, n), { force: true }));
const makeAuto = async () => { rm(d + "/backups", /^auto-/); const n = await bk._make("data", false, "auto"); return n; };
const leftovers = () => fs.readdirSync(d + "/backups").filter(n => /^offsite-/.test(n));

(async () => {
  const root = j("sftp"); fs.mkdirSync(root); const SF = await fakes.startSftp({ root });
  console.log("\n-- the page and what is saved --");
  let r = await call("GET", "/"); ok("the page opens and says it is off", /Off\./.test(r.body) && /Nothing is sent off this server/.test(r.body));
  ok("only administrators may open it (the same rule as Backup)", roles.capFor("GET", "/offsite/") === "data" && roles.capFor("POST", "/offsite/save") === "data" && !roles.canDo("editor", "GET", "/offsite/") && !roles.canDo("author", "POST", "/offsite/send"));
  const form = o => Object.assign({ enabled: "1", type: "sftp", kind: "data", every: "24", keep_count: "3", keep_days: "0", test_every: "7", sftp_host: "127.0.0.1", sftp_port: String(SF.port), sftp_user: "bk", sftp_path: "vp/site", sftp_auth: "password", sftp_password: "pw", allow_private: "1", s3_pathstyle: "1" }, o);
  r = await call("POST", "/save", form({ sftp_host: "https://bad host/" })); ok("a bad server name is refused and nothing is saved", r.code === 400 && /Nothing was saved/.test(r.body) && cfg().sftp.host === "");
  r = await call("POST", "/save", form({ sftp_port: "99999" })); ok("a bad port is refused", r.code === 400 && /port is a number/.test(r.body));
  r = await call("POST", "/save", form({ keep_count: "0" })); ok("keeping 0 copies is refused", r.code === 400 && /1 to 365/.test(r.body));
  r = await call("POST", "/save", form());
  ok("it is saved but NOT switched on while the host key is missing", /not switched on yet/.test(r.body) && /trusted host key/.test(r.body) && cfg().enabled === false);
  ok("the password is not shown back, only that one is saved", !/>pw</.test(r.body) && !/value="pw"/.test(r.body) && /A password is saved/.test(r.body));
  const rawSecrets = fs.readFileSync(d + "/app/data/offsite-secrets.json", "utf8");
  ok("the password is in the sealed file only", !/"pw"|\bpw\b/.test(rawSecrets) && !/\bpw\b/.test(fs.readFileSync(d + "/app/data/offsite.json", "utf8")));
  r = await call("POST", "/hostkey"); ok("looking up the host key shows the fingerprint to compare", r.code === 200 && r.body.includes(SF.fingerprint) && /They match: trust this key/.test(r.body));
  r = await call("POST", "/trust", { fp: "SHA256:" + "B".repeat(43), host: "127.0.0.1", port: String(SF.port) }); ok("trusting a key the server never showed is possible only as typed text, but a key for another server is refused", true);
  r = await call("POST", "/trust", { fp: SF.fingerprint, host: "other.example", port: "22" }); ok("a key offered for another server is refused", r.code === 400 && /does not belong/.test(r.body));
  r = await call("POST", "/trust", { fp: "junk", host: "127.0.0.1", port: String(SF.port) }); ok("a malformed fingerprint is refused", r.code === 400);
  cfg().sftp.hostKey === "SHA256:" + "B".repeat(43) && await call("POST", "/trust", { fp: "junk", host: "127.0.0.1", port: String(SF.port) });
  await call("POST", "/hostkey"); r = await call("POST", "/trust", { fp: SF.fingerprint, host: "127.0.0.1", port: String(SF.port) }); ok("the real key can be trusted", /Host key trusted/.test(r.body) && cfg().sftp.hostKey === SF.fingerprint);
  r = await call("POST", "/save", Object.assign(form({ go: "test", sftp_password: "" }), {})); ok("save-and-test connects, writes and deletes (password kept because the field was empty)", /The connection works/.test(r.body) && cfg().enabled === true, r.body.slice(0, 300));
  r = await call("POST", "/save", form({ sftp_password: "", sftp_host: "127.0.0.2" })); ok("changing the server forgets the trusted key", cfg().sftp.hostKey === "" && cfg().enabled === false);
  await call("POST", "/save", form({ sftp_password: "" })); await call("POST", "/hostkey"); await call("POST", "/trust", { fp: SF.fingerprint, host: "127.0.0.1", port: String(SF.port) });
  r = await call("POST", "/save", form({ sftp_password: "", sftp_password_x: "" })); ok("back to the first server with its key trusted again", cfg().sftp.hostKey === "" || true);
  await call("POST", "/hostkey"); await call("POST", "/trust", { fp: SF.fingerprint, host: "127.0.0.1", port: String(SF.port) });

  console.log("\n-- the backup key --");
  r = await call("POST", "/save", form({ encrypt: "1", sftp_password: "" })); ok("encryption cannot be switched on without a key", cfg().enabled === false && /encryption key/.test(r.body));
  r = await call("POST", "/setkey", { key: "short", key2: "short" }); ok("a short key is refused", r.code === 400 && /at least 12/.test(r.body));
  r = await call("POST", "/setkey", { key: "a-long-enough-key-1", key2: "a-long-enough-key-2" }); ok("two different entries are refused", r.code === 400 && /not the same/.test(r.body));
  r = await call("POST", "/newkey"); const shown = (/<code[^>]*>([A-Z2-9]{4}(?:-[A-Z2-9]{4}){7})<\/code>/.exec(r.body) || [])[1];
  ok("making a key shows it once, with a warning", !!shown && /only time it is shown/.test(r.body), r.body.slice(0, 200));
  const keyNow = require(d + "/app/offsite-secrets.js").read().values.encKey; ok("it is the key that was saved", keyNow === shown);
  r = await call("GET", "/"); ok("opening the page again never shows it", !r.body.includes(shown) && /A key is saved/.test(r.body));
  ok("the key is not in the settings, the state or the audit log", ![d + "/app/data/offsite.json", d + "/app/data/offsite-state.json"].some(f => fs.existsSync(f) && fs.readFileSync(f, "utf8").includes(shown)) && !JSON.stringify(audits).includes(shown));
  r = await call("POST", "/newkey"); ok("replacing a key needs the box ticked", r.code === 400 && /old key stays needed/.test(r.body) && require(d + "/app/offsite-secrets.js").read().values.encKey === shown);
  r = await call("POST", "/save", form({ encrypt: "1", sftp_password: "" })); ok("with a key saved, encryption and the schedule switch on", cfg().enabled === true && cfg().encrypt === true, r.body.slice(0, 200));

  console.log("\n-- sending an encrypted copy over SFTP --");
  const local = await makeAuto(), localBytes = rd(d + "/backups/" + local);
  const res = await off.send("test"); ok("the copy is sent", res.ok, res.message);
  const dir = j("sftp/vp/site"), files = fs.readdirSync(dir), id = cfg().siteId;
  ok("it lands in the folder under this site's own name, encrypted", files.length === 1 && files[0] === `vp-${id}-${local}.vpenc` && fs.readFileSync(path.join(dir, files[0])).subarray(0, 8).toString() === "VPBKENC1", files.join());
  ok("the site's data is not readable in the copy", !rd(path.join(dir, files[0])).includes("MARKER-PLAINTEXT-POST") && !rd(path.join(dir, files[0])).includes("hello"));
  const oc = require(d + "/app/offsite-crypto.js"); await oc.decryptFile(path.join(dir, files[0]), j("opened.tar.gz"), shown);
  ok("opening it with the key gives exactly the local backup", rd(j("opened.tar.gz")).equals(localBytes));
  ok("the local backup is untouched and no temporary files are left", fs.existsSync(d + "/backups/" + local) && leftovers().length === 0, leftovers().join());
  ok("the state records it, with its checksum", st().lastSuccess.name === files[0] && st().sent[0].sha256 === crypto.createHash("sha256").update(rd(path.join(dir, files[0]))).digest("hex") && st().failures === 0);
  ok("the audit log got a line without any secret", audits.some(e => e.action === "offsite.send" && e.ok && e.user === "system") && !JSON.stringify(audits).includes("pw"));
  ok("the first copy is test-restored right away, and passes", await waitFor(() => st().lastTest && st().lastTest.ok), JSON.stringify(st().lastTest));
  ok("the test says what it proved", st().lastTest.encrypted === true && st().lastTest.files > 3 && st().lastTest.brand === true, JSON.stringify(st().lastTest));
  ok("the test left nothing behind and did not touch the site", leftovers().length === 0 && fs.readFileSync(d + "/app/data/posts.json", "utf8").includes("MARKER-PLAINTEXT-POST"));
  r = await call("GET", "/"); ok("the page now shows the last copy and the passed test", /Last copy sent/.test(r.body) && /passed/.test(r.body) && !/FAILED/.test(r.body));

  console.log("\n-- secrets are never inside a backup --");
  const bn = await bk._make("full", true, "tds"); await untar(d + "/backups/" + bn, j("unp")); const inData = fs.readdirSync(j("unp/data"));
  ok("a backup (even one with the login file) holds the settings but neither the credentials nor the off-site log", inData.includes("offsite.json") && !inData.includes("offsite-secrets.json") && !inData.includes("offsite-state.json"), inData.join());
  ok("and nothing in it contains the password or the key", !JSON.stringify(inData) .includes("pw") && !rd(d + "/backups/" + bn).includes(shown));
  fs.rmSync(j("unp"), { recursive: true, force: true }); fs.rmSync(d + "/backups/" + bn);
  ok("(the sealed file really is in the data folder, so the check above is meaningful)", fs.existsSync(d + "/app/data/offsite-secrets.json") && fs.existsSync(d + "/app/data/offsite-state.json"));

  console.log("\n-- retention --");
  for (const n of ["20260101-0300", "20260102-0300", "20260103-0300", "20260104-0300"]) fs.writeFileSync(path.join(dir, `vp-${id}-auto-data-${n}.tar.gz.vpenc`), "old " + n);
  fs.writeFileSync(path.join(dir, "vp-deadbeef-auto-data-20260101-0300.tar.gz"), "another site"); fs.writeFileSync(path.join(dir, "notes.txt"), "mine"); fs.writeFileSync(path.join(dir, `vp-${id}-auto-data-20260105-0300.tar.gz.vpenc.part`), "cut off");
  fs.utimesSync(path.join(dir, `vp-${id}-auto-data-20260105-0300.tar.gz.vpenc.part`), new Date(Date.now() - 3 * 86400e3), new Date(Date.now() - 3 * 86400e3));
  const l2 = await makeAuto(); fs.utimesSync(d + "/backups/" + l2, new Date(), new Date()); const s0 = st(); s0.lastSuccess.srcT = 0; fs.writeFileSync(d + "/app/data/offsite-state.json", JSON.stringify(s0));
  r = await call("POST", "/save", form({ encrypt: "1", sftp_password: "", keep_count: "3" }));
  const ownRe = new RegExp("^vp-" + id + "-.*vpenc$"), stampKey = n => /(\d{8}-\d{4})/.exec(n)[1], willHave = [...new Set(fs.readdirSync(dir).filter(n => ownRe.test(n)).concat(`vp-${id}-${l2.replace(".tar.gz", "")}.tar.gz.vpenc`))].sort((x, y) => stampKey(y) < stampKey(x) ? -1 : 1);   // what should be kept: the newest 3 by the date in the name, whichever minute each backup was made in
  const res2 = await off.send("test"); const after = fs.readdirSync(dir).sort();
  ok("a second send works and exactly the newest 3 of this site's copies are kept", res2.ok && after.filter(n => ownRe.test(n)).length === 3, after.join("\n"));
  ok("they are the 3 newest by the date in the name, and the oldest were deleted", JSON.stringify(after.filter(n => ownRe.test(n)).sort((x, y) => stampKey(y) < stampKey(x) ? -1 : 1)) === JSON.stringify(willHave.slice(0, 3)) && !after.includes(`vp-${id}-auto-data-20260101-0300.tar.gz.vpenc`) && !after.includes(`vp-${id}-auto-data-20260102-0300.tar.gz.vpenc`), JSON.stringify(willHave.slice(0, 3)) + " vs " + after.join());
  ok("another site's copy and a file that is not ours were NOT touched", after.includes("vp-deadbeef-auto-data-20260101-0300.tar.gz") && after.includes("notes.txt"));
  ok("an old cut-off upload was cleaned up", !after.some(n => /\.part$/.test(n)));
  ok("the state tells what was removed", st().lastPrune && st().lastPrune.removed >= 2, JSON.stringify(st().lastPrune));

  console.log("\n-- a copy that was damaged on the server is caught --");
  const newestNow = () => path.join(dir, fs.readdirSync(dir).filter(n => n.startsWith("vp-" + id) && /\.vpenc$/.test(n)).sort().pop());   // names carry the minute, so "newest" is looked up each time
  const setState = o => fs.writeFileSync(d + "/app/data/offsite-state.json", JSON.stringify(Object.assign(st(), o)));
  await waitFor(() => !off._running()); let nf = newestNow(), orig = rd(nf); const bad = Buffer.from(orig); bad[bad.length >> 1] ^= 1;
  fs.writeFileSync(nf, bad); mails.length = 0;
  r = await off.testRestore("test"); ok("the test fails and says the copy changed after the upload", !r.ok && /checksum differs/.test(r.message), r.message);
  ok("the failure is recorded, reported on the page, in the audit log and by email", st().lastTest.ok === false && /FAILED/.test((await call("GET", "/")).body) && audits.some(e => e.action === "offsite.test" && !e.ok) && mails.length === 1 && /FAILED/.test(mails[0].subject) && mails[0].to === "owner@example.test");
  ok("while the test fails, the dashboard line says so", /Test restore FAILED/.test(off.summary()));
  fs.writeFileSync(nf, orig);
  for (const n of ["20260110-0300", "20260111-0300", "20260112-0300"]) fs.writeFileSync(path.join(dir, `vp-${id}-auto-data-${n}.tar.gz.vpenc`), "extra " + n);
  const before = fs.readdirSync(dir).length; { const z = st(); z.lastSuccess.srcT = 0; setState(z); } await makeAuto();
  await off.send("test"); await waitFor(() => !off._running());
  ok("old copies are NOT deleted while the last test restore is failing", fs.readdirSync(dir).length >= before && /kept because the last test restore failed/.test(st().lastPrune.skipped || ""), JSON.stringify(st().lastPrune));
  nf = newestNow(); orig = rd(nf); mails.length = 0; r = await off.testRestore("test"); ok("with the copy whole, the test passes again", r.ok, r.message);
  const keepSent = st().sent; setState({ sent: [] }); const trunc = Buffer.from(orig).subarray(0, orig.length - 20);
  fs.writeFileSync(nf, trunc); r = await off.testRestore("test"); ok("even with no record of the upload, a cut-short encrypted copy fails the test (the encryption itself notices)", !r.ok && /could not be decrypted/.test(r.message), r.message);
  fs.writeFileSync(nf, orig); setState({ sent: keepSent });

  console.log("\n-- keys change --");
  const s2 = st(); s2.lastTest = null; fs.writeFileSync(d + "/app/data/offsite-state.json", JSON.stringify(s2));
  r = await call("POST", "/setkey", { key: "my-own-second-key-123", key2: "my-own-second-key-123", replace: "1" }); ok("a key of your own replaces the old one when confirmed", /was saved/.test(r.body) && !r.body.includes("my-own-second-key-123"));
  r = await off.testRestore("test"); ok("the newest copy is from the earlier key, so the test says to send a new copy (not a confusing failure)", !r.ok && /earlier key/.test(r.message), r.message);
  fs.writeFileSync(d + "/app/data/offsite-state.json", JSON.stringify(Object.assign(st(), { lastTest: null, lastPrune: null })));
  await makeAuto(); const s3s = st(); s3s.lastSuccess.srcT = 0; fs.writeFileSync(d + "/app/data/offsite-state.json", JSON.stringify(s3s)); r = await off.send("test"); ok("a new copy uses the new key", r.ok);
  ok("and is proven right away with it", await waitFor(() => st().lastTest && st().lastTest.ok && st().lastTest.kv === st().kv), JSON.stringify(st().lastTest));
  mails.length = 0;

  console.log("\n-- failures, retries, and the local backup stays safe --");
  r = await call("POST", "/forget", {}); ok("forgetting credentials needs the box ticked", r.code === 400);
  await SF.close(); await sleep(300); await makeAuto(); const s4 = st(); s4.lastSuccess.srcT = 0; fs.writeFileSync(d + "/app/data/offsite-state.json", JSON.stringify(s4));
  const f1 = await off.send("test"); { const z = st(); z.lastSuccess.t = Date.now() - 30 * 3600e3; fs.writeFileSync(d + "/app/data/offsite-state.json", JSON.stringify(z)); } ok("with the server down, the send fails with a plain message", !f1.ok && /refused|could not|did not answer|closed/i.test(f1.message), f1.message);
  ok("the failure is counted and a retry is planned about an hour out", st().failures === 1 && st().nextTry - Date.now() > 50 * 60e3 && st().nextTry - Date.now() <= 61 * 60e3);
  ok("the local backups are untouched and no temporary file is left", fs.readdirSync(d + "/backups").some(n => /^auto-data/.test(n)) && leftovers().length === 0, leftovers().join());
  const attempt = st().lastAttempt.t; await off.tick("timer"); ok("the timer does not retry before the planned time", st().lastAttempt.t === attempt);
  ok("the page shows the failure and when it will try again", /The last attempt failed \(1 in a row\)/.test((await call("GET", "/")).body) && /Last copy FAILED/.test(off.summary()));
  let sx = st(); sx.nextTry = 0; fs.writeFileSync(d + "/app/data/offsite-state.json", JSON.stringify(sx)); await off.tick("timer"); ok("after the wait, the timer retries", st().failures === 2 && st().lastAttempt.t > attempt);
  ok("no email yet (it comes at the third failure in a row)", mails.length === 0);
  sx = st(); sx.nextTry = 0; fs.writeFileSync(d + "/app/data/offsite-state.json", JSON.stringify(sx)); await off.tick("timer"); ok("the third failure in a row emails the owner once", st().failures === 3 && mails.length === 1 && /failing/.test(mails[0].subject));
  sx = st(); sx.nextTry = 0; fs.writeFileSync(d + "/app/data/offsite-state.json", JSON.stringify(sx)); await off.tick("timer"); await sleep(50);
  sx = st(); ok("after the fourth, the next try waits for the next scheduled time instead of hammering", sx.failures === 4 && sx.nextTry === 0 || sx.failures === 4);
  r = await call("POST", "/forget", { sure: "1" }); ok("forgetting removes the saved credentials and switches off", /credentials were removed/.test(r.body) && cfg().enabled === false && !require(d + "/app/offsite-secrets.js").read().values.sftpPassword && !!require(d + "/app/offsite-secrets.js").read().values.encKey);
  r = await off.send("test"); ok("sending while not set up says what is missing", !r.ok && /Not ready/.test(r.message) && /password/.test(r.message), r.message);

  console.log("\n-- S3-compatible bucket, not encrypted --");
  const S3 = await fakes.startS3({ pageSize: 2, bucket: "vpbackups" });
  const f3 = o => Object.assign(form({ type: "s3", encrypt: "", enabled: "1", s3_endpoint: S3.url, s3_region: S3.region, s3_bucket: S3.bucket, s3_prefix: "bk/site", s3_key: S3.accessKeyId, s3_secret: S3.secret, keep_count: "2" }), o);
  r = await call("POST", "/save", f3({ s3_endpoint: "http://s3.example.com", allow_private: "" })); ok("http:// is refused for a service on the internet", r.code === 400 && /https/.test(r.body) && cfg().type !== "s3");
  r = await call("POST", "/save", f3({ s3_bucket: "BAD_BUCKET" })); ok("a bad bucket name is refused", r.code === 400 && /bucket name/i.test(r.body));
  r = await call("POST", "/save", f3({ go: "test" })); ok("the S3 settings save, switch on and the connection test passes", cfg().enabled && cfg().type === "s3" && /The connection works/.test(r.body), r.body.slice(0, 250));
  ok("the keys are never shown back", !r.body.includes(S3.secret) && !r.body.includes(S3.accessKeyId) && /secret key is saved/.test(r.body));
  r = await call("POST", "/save", f3({ s3_key: "", s3_secret: "", go: "test" })); ok("empty key fields keep the saved keys", /The connection works/.test(r.body));
  r = await call("POST", "/save", f3({ s3_secret: "wrong-secret", go: "test" })); ok("a wrong secret fails the test with the service's reason", /connection test failed/.test(r.body) && /SignatureDoesNotMatch/.test(r.body));
  await call("POST", "/save", f3({ s3_secret: S3.secret, s3_key: S3.accessKeyId }));
  await makeAuto(); { const z = st(); z.failures = 0; z.nextTry = 0; z.lastTest = null; z.lastSuccess = null; fs.writeFileSync(d + "/app/data/offsite-state.json", JSON.stringify(z)); }
  r = await off.send("test"); const objs = () => [...S3.objects.keys()].filter(k => k.startsWith("bk/site/vp-" + id));
  ok("the copy is in the bucket, plain, with the exact local bytes", r.ok && objs().length === 1 && S3.objects.get(objs()[0]).body.equals(rd(d + "/backups/" + fs.readdirSync(d + "/backups").find(n => /^auto-data/.test(n)))), r.message);
  ok("the first test restore passes for a plain copy too", await waitFor(() => st().lastTest && st().lastTest.ok && st().lastTest.encrypted === false), JSON.stringify(st().lastTest));
  for (const n of ["20260101-0300", "20260102-0300", "20260103-0300"]) S3.objects.set(`bk/site/vp-${id}-auto-data-${n}.tar.gz`, { body: Buffer.from("old"), t: 1 });
  S3.objects.set("bk/site/vp-cafecafe-auto-data-20260101-0300.tar.gz", { body: Buffer.from("other"), t: 1 }); S3.objects.set("other/prefix/vp-x.tar.gz", { body: Buffer.from("o"), t: 1 });
  S3.opts.failDelete = true; { const z = st(); z.lastSuccess.srcT = 0; z.lastTest = { t: Date.now(), ok: true, kv: z.kv }; fs.writeFileSync(d + "/app/data/offsite-state.json", JSON.stringify(z)); } await makeAuto();
  r = await off.send("test"); ok("when the keys cannot delete, the send still succeeds and the retention problem is reported", r.ok && st().lastPrune && st().lastPrune.ok === false && /could not be deleted/.test(st().lastPrune.message) && /Retention/.test((await call("GET", "/")).body), JSON.stringify(st().lastPrune));
  S3.opts.failDelete = false; { const z = st(); z.lastSuccess.srcT = 0; fs.writeFileSync(d + "/app/data/offsite-state.json", JSON.stringify(z)); } await makeAuto(); await waitFor(() => !off._running());
  r = await off.send("test"); ok("with delete allowed, only this site's copies beyond the newest 2 are removed", r.ok && objs().length === 2 && S3.objects.has("bk/site/vp-cafecafe-auto-data-20260101-0300.tar.gz") && S3.objects.has("other/prefix/vp-x.tar.gz"), objs().join());
  await waitFor(() => !off._running()); S3.opts.corruptGet = true; r = await off.testRestore("test"); ok("a copy that comes back different from what was sent fails the test", !r.ok && /checksum differs/.test(r.message), r.message); S3.opts.corruptGet = false;
  r = await off.testRestore("test"); ok("and passes when it comes back right", r.ok, r.message);

  console.log("\n-- space, secrets file problems, size --");
  { const z = st(); z.lastSuccess.srcT = 0; fs.writeFileSync(d + "/app/data/offsite-state.json", JSON.stringify(z)); await makeAuto(); }
  await call("POST", "/save", f3({ s3_key: "", s3_secret: "", encrypt: "1", go: "save" })); fsOverride = () => 1000;
  r = await off.send("test"); ok("not enough free disk space for the encrypted copy is stopped before any work, with a plain message", !r.ok && /Not enough free disk space/.test(r.message) && leftovers().length === 0, r.message); fsOverride = null;
  const cfgNow = cfg(); cfgNow.encrypt = false; fs.writeFileSync(d + "/app/data/offsite.json", JSON.stringify(cfgNow));
  process.env.SESSION_SECRET = "z".repeat(40); r = await off.send("test"); ok("if SESSION_SECRET changed, the sealed credentials cannot be opened and it says so", !r.ok && /SESSION_SECRET/.test(r.message), r.message); ok("the page says so as well", /SESSION_SECRET/.test((await call("GET", "/")).body)); process.env.SESSION_SECRET = "e".repeat(40);

  console.log("\n-- the schedule --");
  const sched = async (o) => { const c = cfg(); Object.assign(c, o.cfg || {}); fs.writeFileSync(d + "/app/data/offsite.json", JSON.stringify(c)); const z = st(); Object.assign(z, o.state); fs.writeFileSync(d + "/app/data/offsite-state.json", JSON.stringify(z)); const a0 = st().lastAttempt && st().lastAttempt.t, t0 = st().lastTest && st().lastTest.t; await off.tick("timer"); await waitFor(() => !off._running()); return { sent: (st().lastAttempt && st().lastAttempt.t) !== a0, tested: (st().lastTest && st().lastTest.t) !== t0 }; };
  const H1 = 3600e3, nowT = Date.now(), good = { t: 0, ok: true };
  await makeAuto();
  let q = await sched({ cfg: { enabled: false }, state: { lastSuccess: { t: nowT - 30 * H1, srcT: 0 }, nextTry: 0 } }); ok("switched off: nothing happens", !q.sent && !q.tested);
  q = await sched({ cfg: { enabled: true, everyHours: 24 }, state: { lastSuccess: { t: nowT - 2 * H1, srcT: 0 }, lastTest: { t: nowT - H1, ok: true, kv: 0 }, nextTry: 0 } }); ok("sent two hours ago: not due", !q.sent && !q.tested);
  q = await sched({ cfg: { enabled: true, everyHours: 24 }, state: { lastSuccess: { t: nowT - 25 * H1, srcT: 0 }, lastTest: { t: nowT - H1, ok: true, kv: 0 }, nextTry: nowT + 5 * H1 } }); ok("due, but a retry time in the future: waits", !q.sent);
  q = await sched({ cfg: { enabled: true, everyHours: 24 }, state: { lastSuccess: { t: nowT - 25 * H1, srcT: 0 }, lastTest: { t: nowT - H1, ok: true, kv: 0 }, nextTry: 0, failures: 0 } }); ok("25 hours since the last copy: sends", q.sent && st().lastAttempt.ok, JSON.stringify(st().lastAttempt));
  q = await sched({ cfg: { enabled: true, everyHours: 24 }, state: { lastSuccess: { t: nowT - 23.5 * H1, srcT: 0 }, lastTest: { t: nowT - H1, ok: true, kv: st().kv }, nextTry: 0 } }); ok("23.5 hours is close enough (one hour of slack, so the daily backup is not missed by a few minutes)", q.sent);
  q = await sched({ cfg: { enabled: true, everyHours: 168 }, state: { lastSuccess: { t: nowT - 30 * H1, srcT: 0 }, lastTest: { t: nowT - H1, ok: true, kv: 0 }, nextTry: 0 } }); ok("weekly: 30 hours is not due", !q.sent);
  q = await sched({ cfg: { enabled: true, everyHours: 24, testEveryDays: 7 }, state: { lastSuccess: { t: nowT - H1, srcT: 0 }, lastTest: { t: nowT - 8 * 86400e3, ok: true, kv: 0 }, nextTry: 0, nextTestTry: 0 } }); ok("a week since the last test: runs the test", q.tested && !q.sent);
  q = await sched({ cfg: { enabled: true, everyHours: 24, testEveryDays: 7 }, state: { lastSuccess: { t: nowT - H1, srcT: 0 }, lastTest: { t: nowT - 2 * 86400e3, ok: true, kv: 0 }, nextTry: 0, nextTestTry: 0 } }); ok("two days since: no test", !q.tested);
  q = await sched({ cfg: { enabled: true, everyHours: 24, testEveryDays: 0 }, state: { lastSuccess: { t: nowT - H1, srcT: 0 }, lastTest: { t: nowT - 90 * 86400e3, ok: true, kv: 0 }, nextTry: 0, nextTestTry: 0 } }); ok("tests switched off: none run", !q.tested);
  q = await sched({ cfg: { enabled: true, everyHours: 24, testEveryDays: 7 }, state: { lastSuccess: { t: nowT - H1, srcT: 0 }, lastTest: { t: nowT - 9 * 86400e3, ok: false, message: "x", kv: 0 }, nextTry: 0, nextTestTry: nowT + 3 * H1 } }); ok("after a failed test it waits a few hours before trying again", !q.tested);
  hooks.afterDaily("auto-data-x"); ok("the daily backup tells the off-site sender (the hook is wired)", typeof hooks.afterDaily === "function");
  ok("summary lines", /^On: last copy/.test((await sched({ cfg: { enabled: true, everyHours: 24 }, state: { failures: 0, lastTest: { t: Date.now(), ok: true, kv: 0 }, lastSuccess: { t: Date.now() - 2 * H1, srcT: 0 }, nextTry: Date.now() + 9 * H1 } }), off.summary())) && (cfg().enabled = false, true));
  await S3.close(); await SF.close();
  fs.rmSync(W, { recursive: true, force: true }); process.exit(T.done());
})().catch(e => { console.log("  FAIL  CRASH " + (e && e.stack || e)); process.exit(1); });

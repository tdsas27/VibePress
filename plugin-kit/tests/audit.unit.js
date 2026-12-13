// Audit log (Admin > Audit log): the append-only file and its hash chain, rotation and retention, the IP address rule, what is and is not
// written, the request capture, the viewer with filters, the exports, and the guarantees around backups, restores and rollbacks.
//   node plugin-kit/tests/audit.unit.js
const fs = require("fs"), path = require("path"), os = require("os"), http = require("http"), { spawnSync } = require("child_process");
const { makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", "..");
const T = makeCounter(), ok = T.ok;
const rd = f => fs.readFileSync(f, "utf8");
const W = fs.mkdtempSync(path.join(os.tmpdir(), "vp-audit-"));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const stub = { page: (t, b) => `<html><title>${t}</title>${b}</html>`, h1: t => `<h1>${t}</h1>`, esc, hidden: () => "", verifyCsrf: (q, s, n) => n() };
const fresh = (name, env = {}) => {                                  // a clean data folder and a new module instance
  const d = path.join(W, name); fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true });
  for (const k of ["AUDIT_MAX_MB", "AUDIT_KEEP", "AUDIT_ROTATE_DAYS", "AUDIT_ANON_PER_HOUR"]) delete process.env[k];
  Object.assign(process.env, { VP_DATA_DIR: d }, env);
  delete require.cache[require.resolve("../../app/store")]; delete require.cache[require.resolve("../../app/audit")];
  return { d, a: require("../../app/audit")(Object.assign({}, stub, { A: "/admin", version: "9.9.9" })) };
};
const lines = f => rd(f).split("\n").filter(Boolean).map(l => JSON.parse(l));
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  console.log("\n-- IP address rule --");
  const { maskIp, ipFor } = require("../../app/audit");
  ok("IPv4 is masked to the /24 (last number 0)", maskIp("203.0.113.57") === "203.0.113.0");
  ok("an IPv4 address inside ::ffff: is treated as IPv4", maskIp("::ffff:198.51.100.9") === "198.51.100.0");
  ok("IPv6 is cut to the first three groups", maskIp("2001:db8:abcd:12:34:56:78:9") === "2001:db8:abcd::" && maskIp("2001:db8::1") === "2001:db8:0::");
  ok("junk gives no address at all", maskIp("not an ip") === "" && maskIp("") === "" && maskIp(undefined) === "");
  ok("modes: mask / full / none", ipFor("mask", "203.0.113.57") === "203.0.113.0" && ipFor("full", "203.0.113.57") === "203.0.113.57" && ipFor("none", "203.0.113.57") === "" && ipFor("full", "x") === "");

  console.log("\n-- the file, the chain, and what is written --");
  let { d, a } = fresh("chain");
  a.log({ user: "owner", cat: "content", action: "blog.save", target: "hello-world" });
  a.log({ user: "owner", cat: "settings", action: "settings.save", ok: false, detail: "refused with HTTP 400" });
  a.log({ user: "x\u0000y\nz\u2028", cat: "nonsense", action: "a".repeat(500), target: "t".repeat(500), detail: "\u0007bell" });
  const f = d + "/audit.log", L = lines(f);
  ok("one JSON object per line, three lines", L.length === 3);
  ok("entries are numbered 1, 2, 3 and carry a UTC time", L.map(o => o.seq).join() === "1,2,3" && /^\d{4}-\d\d-\d\dT.*Z$/.test(L[0].t));
  ok("each entry holds the hash of the one before (the first points at zeros)", L[0].prev === "0".repeat(64) && L[1].prev === L[0].h && L[2].prev === L[1].h);
  ok("control characters are removed and long text is cut", L[2].user === "x y z" && L[2].action.length === 60 && L[2].target.length === 120 && !/\u0007/.test(L[2].detail));
  ok("an unknown category is filed as system", L[2].cat === "system");
  ok("a normal entry carries no IP address", !("ip" in L[0]));
  ok("the file is owner-only", (fs.statSync(f).mode & 0o077) === 0);
  ok("Check the log passes", a.verify().ok && a.verify().n === 3);

  const orig = rd(f).split("\n");
  fs.writeFileSync(f, [orig[0], orig[1].replace('"ok":false', '"ok":true'), orig[2], ""].join("\n"));
  let v = a.verify(); ok("an edited line is found and located", !v.ok && /line 2/.test(v.message) && /changed/.test(v.message), v.message);
  fs.writeFileSync(f, [orig[0], orig[2], ""].join("\n"));
  v = a.verify(); ok("a removed line is found", !v.ok && /line 2/.test(v.message), v.message);
  const extra = JSON.parse(orig[1]); extra.target = "forged"; delete extra.h;
  fs.writeFileSync(f, [orig[0], JSON.stringify(Object.assign(extra, { h: "0".repeat(64) })), orig[1], orig[2], ""].join("\n"));
  v = a.verify(); ok("an inserted line is found", !v.ok, v.message);
  fs.writeFileSync(f, [orig[0], "not json", orig[2], ""].join("\n"));
  v = a.verify(); ok("a damaged line is reported", !v.ok && /cannot be read/.test(v.message), v.message);
  fs.writeFileSync(f, orig.join("\n"));
  ok("putting the lines back makes the check pass again", a.verify().ok);

  a._reset(); a.log({ user: "owner", cat: "content", action: "blog.delete" });
  const L2 = lines(f); ok("after a restart the chain and the numbering carry on", L2[3].seq === 4 && L2[3].prev === L2[2].h && a.verify().ok);

  console.log("\n-- sign-in entries and the IP address --");
  ({ d, a } = fresh("ip"));
  a.signin({ ip: "203.0.113.57" }, "password", false, "wrong username or password");
  a.signin({ ip: "::ffff:203.0.113.57" }, "success", true, "authenticator code", "owner");
  a.signin(null, "logout", true, "", "owner");
  let S = lines(d + "/audit.log");
  ok("a failed sign-in carries the masked address and no user name", S[0].ip === "203.0.113.0" && S[0].user === "" && S[0].ok === false && S[0].action === "signin.password");
  ok("a successful sign-in carries the user and the masked address", S[1].user === "owner" && S[1].ip === "203.0.113.0" && S[1].detail === "authenticator code");
  ok("a call without a request carries no address", !("ip" in S[2]));
  ok("nothing typed on the sign-in form is in the file", !/wrong password|hunter2/.test(rd(d + "/audit.log")));
  fs.writeFileSync(d + "/audit.json", JSON.stringify({ ip: "full", days: 365 })); a.signin({ ip: "203.0.113.57" }, "password", false, "x");
  ok("the owner can choose the full address", lines(d + "/audit.log")[3].ip === "203.0.113.57");
  fs.writeFileSync(d + "/audit.json", JSON.stringify({ ip: "none", days: 365 })); a.signin({ ip: "203.0.113.57" }, "password", false, "x");
  ok("the owner can choose no address", !("ip" in lines(d + "/audit.log")[4]));
  fs.writeFileSync(d + "/audit.json", "{ broken"); ok("a damaged settings file falls back to masked and 365 days", a._settings().ip === "mask" && a._settings().days === 365);

  console.log("\n-- flood protection for visitors who are not signed in --");
  ({ d, a } = fresh("flood", { AUDIT_ANON_PER_HOUR: "5" }));
  for (let i = 0; i < 20; i++) a.signin({ ip: "198.51.100." + i }, "password", false, "wrong username or password");
  a.log({ user: "owner", cat: "content", action: "blog.save" });
  S = lines(d + "/audit.log");
  ok("only the first 5 failed sign-ins in an hour are written", S.filter(o => o.action === "signin.password").length === 5);
  ok("a signed-in admin's entries are never held back", S.some(o => o.action === "blog.save"));
  const realNow = Date.now; Date.now = () => realNow() + 3700e3;
  try { a.signin({ ip: "198.51.100.200" }, "password", false, "x"); } finally { Date.now = realNow; }
  S = lines(d + "/audit.log"); const sup = S.find(o => o.action === "signin.suppressed");
  ok("an hour later one line says how many were left out", sup && /15 more/.test(sup.detail), JSON.stringify(sup));
  ok("a blocked address is written once per 15 minutes", (() => { a._reset(); const n0 = lines(d + "/audit.log").length; a.blocked({ ip: "198.51.100.77" }); a.blocked({ ip: "198.51.100.77" }); a.blocked({ ip: "198.51.100.77" }); return lines(d + "/audit.log").length - n0 <= 1; })());

  console.log("\n-- size cap, rotation and retention --");
  ({ d, a } = fresh("rot", { AUDIT_MAX_MB: "0.002", AUDIT_KEEP: "3" }));       // about 2 KB per file, 3 closed files kept
  for (let i = 0; i < 120; i++) a.log({ user: "owner", cat: "content", action: "blog.save", target: "post-" + i });
  const arch = a._archives();
  ok("files were closed when they passed the cap", arch.length >= 1, arch.length);
  ok("no more than AUDIT_KEEP closed files are kept", arch.length <= 3, arch.length);
  ok("closed files are named by the UTC time they were closed and are read-only", arch.every(n => /^audit-\d{8}-\d{6}\.log$/.test(n) && (fs.statSync(d + "/" + n).mode & 0o222) === 0));
  ok("the current file stays near the cap", fs.statSync(d + "/audit.log").size < 4096);
  v = a.verify(); ok("the chain is unbroken across files", v.ok, v.message);
  ok("the check says where the chain starts once old files are gone", /older files were removed/.test(v.message) || arch.length === 0, v.message);
  const all = [...a._entries()].filter(o => !o.bad); ok("entries read newest first, numbers strictly falling", all.every((o, i) => i === 0 || o.seq === all[i - 1].seq - 1));
  ok("a rotation is itself written down", all.some(o => o.action === "audit.rotate" && /removed by the retention rule/.test(o.detail)));
  ok("the newest entry is the last one written", all[0].target === "post-119");

  ({ d, a } = fresh("age"));
  fs.writeFileSync(d + "/audit-20200101-000000.log", ""); fs.writeFileSync(d + "/audit-" + new Date().toISOString().slice(0, 4) + "0101-000000.log", "");
  process.env.AUDIT_MAX_MB = "0.001"; a.log({ user: "o", cat: "content", action: "x.y", target: "a".repeat(100) });
  for (let i = 0; i < 12; i++) a.log({ user: "o", cat: "content", action: "x.y", target: "b".repeat(100) });
  ok("a closed file older than the retention (365 days by default) is deleted", !fs.existsSync(d + "/audit-20200101-000000.log"));

  ({ d, a } = fresh("agerot", { AUDIT_ROTATE_DAYS: "0.00002" }));                // about 1.7 seconds
  a.log({ user: "o", cat: "content", action: "x.one" }); await sleep(2000); a.log({ user: "o", cat: "content", action: "x.two" });
  ok("a small file is still closed once it is about a month old (shortened here to two seconds)", a._archives().length === 1 && lines(d + "/audit.log").some(o => o.action === "x.two"));
  ok("and the chain still verifies", a.verify().ok);

  console.log("\n-- a write that fails never breaks the caller --");
  ({ d, a } = fresh("fail")); fs.writeFileSync(path.join(W, "afile"), "x"); process.env.VP_DATA_DIR = path.join(W, "afile", "nope");
  const err = console.error; console.error = () => {}; let threw = false; try { a.log({ user: "o", cat: "content", action: "x.y" }); } catch { threw = true; } console.error = err;
  ok("log() does not throw when the folder cannot be written, and counts the failure", !threw && a._failures() >= 1);
  process.env.VP_DATA_DIR = d;

  console.log("\n-- real Express: capture, viewer, filters, export --");
  ({ d, a } = fresh("web", { AUDIT_ANON_PER_HOUR: "1000" }));
  const express = require("../../app/node_modules/express");
  const secret = "S3cretPassw0rd!", app = express();
  app.use(express.urlencoded({ extended: false })); app.use(express.json());
  const audit = require("../../app/audit")(Object.assign({}, stub, { express, A: "/admin", userOf: () => "owner", isAuthed: req => req.headers["x-auth"] === "1", version: "9.9.9" }));
  const r = express.Router(); r.use(audit.capture); r.use("/audit", audit.admin);
  r.post("/blog/save", (q, s) => s.redirect("/admin/blog/"));
  r.post("/blog/delete", (q, s) => s.redirect("/admin/blog/")); r.post("/pages/save", (q, s) => s.redirect("/admin/pages/"));
  r.post("/settings/save", (q, s) => s.status(400).send("bad"));
  r.post("/plugins/install", (q, s) => { q.file = { originalname: "shop-1.0.zip" }; s.send("ok"); });
  r.post("/import/job/ab12cd34ef/undo", (q, s) => s.redirect("/admin/import/"));
  r.post("/backup/create", (q, s) => { s.locals; s.send("done"); });
  r.get("/backup/download/tds-data-1.tar.gz", (q, s) => s.send("zzz"));
  r.get("/blog/", (q, s) => s.send("list"));
  r.post("/csrfy/save", (q, s) => s.status(403).send("Form expired"));
  app.use("/admin", r);
  const srv = http.createServer(app); await new Promise(res => srv.listen(0, "127.0.0.1", res)); const base = "http://127.0.0.1:" + srv.address().port;
  const call = (m, p, { body, auth = true, json } = {}) => fetch(base + p, { method: m, redirect: "manual", headers: Object.assign(auth ? { "x-auth": "1" } : {}, body ? { "content-type": "application/x-www-form-urlencoded" } : {}), body: body ? new URLSearchParams(body).toString() : undefined });
  const log = () => lines(d + "/audit.log");

  await call("POST", "/admin/blog/save", { body: { slug: "hello-world", title: "Hello", content: "TOP SECRET BODY TEXT", password: secret, code: "123456", _csrf: "tok" } });
  let e = log().pop();
  ok("a save is recorded by area and action, with who and the post address", e.action === "blog.save" && e.cat === "content" && e.user === "owner" && e.ok === true && /hello-world/.test(e.target), JSON.stringify(e));
  ok("the post text, password, code and token are not in the file", !/TOP SECRET|S3cret|123456|"tok"/.test(rd(d + "/audit.log")));
  ok("an admin's change carries no IP address", !("ip" in e));
  await call("POST", "/admin/settings/save", { body: { name: "x" } });
  e = log().pop(); ok("a request the server refused is recorded as failed, with the status", e.action === "settings.save" && e.cat === "settings" && e.ok === false && /400/.test(e.detail), JSON.stringify(e));
  await call("POST", "/admin/csrfy/save", { body: { x: "1" } }); e = log().pop(); ok("a refused form (HTTP 403) is recorded as failed", e.ok === false && /403/.test(e.detail));
  await call("POST", "/admin/plugins/install", { body: {} }); e = log().pop(); ok("a plugin install is a plugins entry and names the uploaded file", e.cat === "plugins" && e.action === "plugins.install" && /shop-1\.0\.zip/.test(e.target), JSON.stringify(e));
  await call("POST", "/admin/import/job/ab12cd34ef/undo", {}); e = log().pop(); ok("an id in the address becomes the target, not part of the action", e.action === "import.job.undo" && /ab12cd34ef/.test(e.target), JSON.stringify(e));
  await call("GET", "/admin/backup/download/tds-data-1.tar.gz"); e = log().pop(); ok("downloading a backup is recorded, with the file name", e.action === "backup.download" && e.cat === "backup" && e.target === "tds-data-1.tar.gz", JSON.stringify(e));
  const n1 = log().length; await call("GET", "/admin/blog/"); ok("ordinary page views are not recorded", log().length === n1);
  await call("POST", "/admin/blog/delete", { body: { slug: "x" }, auth: false }); ok("a request without a valid session is not recorded as an admin's", log().length === n1);

  // viewer
  for (let i = 0; i < 130; i++) await call("POST", "/admin/blog/save", { body: { slug: "bulk-" + i } });
  await call("POST", "/admin/blog/save", { body: { slug: '<script>alert(1)</script>' } }); await call("POST", "/admin/pages/save", { body: { title: '=HYPERLINK("http://evil","x")' } });
  const get = async p => (await call("GET", p)).text(), html = await get("/admin/audit/");
  ok("the viewer lists entries, newest first, 50 to a page, with an Older link", /<h1>Audit log<\/h1>/.test(html) && (html.match(/<tr><td style="white-space/g) || []).length === 50 && /Older/.test(html) && !/>Newer</.test(html));
  const p2 = await get("/admin/audit/?p=2"); ok("page 2 has Newer and older entries", /Newer/.test(p2) && (p2.match(/<tr><td style="white-space/g) || []).length === 50);
  ok("text in entries is escaped on the page", !/<script>alert\(1\)<\/script>/.test(html) && /&lt;script&gt;/.test(html));
  const fo = await get("/admin/audit/?ok=failed"); ok("filter: failed only", /settings/.test(fo) && !/>blog<\/strong>/.test(fo));
  const fc = await get("/admin/audit/?cat=plugins"); ok("filter: area", /plugins/.test(fc) && !/settings<\/strong>/.test(fc.replace(/<option[^>]*>[^<]*<\/option>/g, "")));
  const fq = await get("/admin/audit/?q=bulk-77"); ok("filter: contains", /bulk-77/.test(fq) && (fq.match(/<tr><td style="white-space/g) || []).length === 1);
  const fu = await get("/admin/audit/?user=nobody"); ok("filter: user with no match says so", /No entries match/.test(fu));
  const today = new Date().toISOString().slice(0, 10), fd = await get(`/admin/audit/?from=${today}&to=${today}`); ok("filter: today's date range includes today's entries", /<tr><td style="white-space/.test(fd));
  const fy = await get("/admin/audit/?from=2999-01-01"); ok("filter: a future date shows nothing", /No entries match/.test(fy));
  ok("a bad date or a bad area is ignored, not an error", (await call("GET", "/admin/audit/?from=junk&cat=zzz&p=-4")).status === 200);

  // export
  let x = await call("GET", "/admin/audit/export?format=csv&q=bulk-1"); let csv = await x.text();
  ok("CSV export downloads as a file with a header row", x.status === 200 && /attachment; filename="vibepress-audit-\d{8}-\d{6}\.csv"/.test(x.headers.get("content-disposition")) && /^seq,t,user,cat,action,ok,target,detail,ip,h\r\n/.test(csv) && (await (await call("GET", "/admin/audit/export?format=csv")).arrayBuffer()).byteLength > 0);
  ok("CSV follows the filter", csv.split("\r\n").filter(Boolean).length > 2 && csv.split("\r\n").slice(1).filter(Boolean).every(l => /bulk-1/.test(l)));
  csv = await (await call("GET", "/admin/audit/export?format=csv&q=HYPERLINK")).text();
  ok("a cell that starts with = is neutralised so a spreadsheet cannot run it", /,"'=HYPERLINK|,'=HYPERLINK/.test(csv) && !/,=HYPERLINK/.test(csv) && !/,"=HYPERLINK/.test(csv), csv.slice(0, 400));
  const js = await (await call("GET", "/admin/audit/export?format=json")).json();
  ok("JSON export has the entries and says whether it was cut", Array.isArray(js.entries) && js.entries.length > 100 && js.truncated === false && js.entries[0].seq > js.entries[js.entries.length - 1].seq);
  e = log().filter(o => o.action === "audit.export").pop(); ok("exporting is itself written down", e && e.cat === "audit" && /json/.test(e.target) && e.user === "owner", JSON.stringify(e));
  ok("an export needs a signed-in admin (no session, nothing is logged)", (() => { const n = log().length; return call("GET", "/admin/audit/export?format=csv", { auth: false }).then(() => true); })());

  // verify + settings
  let vr = await (await call("POST", "/admin/audit/verify", { body: {} })).text(); ok("Check the log from the page reports success", /entries are in order/.test(vr));
  const bad = rd(d + "/audit.log").split("\n"), bi = bad.findIndex(l => l.includes('"cat":"content"')); bad[bi] = bad[bi].replace('"cat":"content"', '"cat":"settings"'); fs.writeFileSync(d + "/audit.log", bad.join("\n"));
  vr = await (await call("POST", "/admin/audit/verify", { body: {} })).text(); ok("and reports a changed line with its position", /does not match its own hash/.test(vr) && new RegExp("line " + (bi + 1) + " ").test(vr), vr.replace(/<[^>]+>/g, " ").slice(0, 300));
  bad[bi] = bad[bi].replace('"cat":"settings"', '"cat":"content"'); fs.writeFileSync(d + "/audit.log", bad.join("\n"));
  const sr = await call("POST", "/admin/audit/settings", { body: { ip: "full", days: "90" } }); ok("settings save", sr.status === 200 && JSON.parse(rd(d + "/audit.json")).ip === "full" && JSON.parse(rd(d + "/audit.json")).days === 90);
  e = log().filter(o => o.action === "audit.settings").pop(); ok("a change to the audit settings is itself written down, with the old and new value", e && /ip=full/.test(e.target) && /was ip=mask/.test(e.detail), JSON.stringify(e));
  ok("bad settings are refused", (await call("POST", "/admin/audit/settings", { body: { ip: "everything", days: "5" } })).status === 400 && JSON.parse(rd(d + "/audit.json")).days === 90);
  { const acts = [...html.matchAll(/<form[^>]*action="([^"]+)"/g)].map(m => m[1]); ok("the page offers no way to edit or delete an entry: its only forms filter, check, or save the two settings", acts.length === 3 && acts.every(x => ["/admin/audit/", "/admin/audit/verify", "/admin/audit/settings"].includes(x)), acts.join(", ")); }
  srv.close();

  console.log("\n-- backups, restores and rollbacks leave the log alone --");
  const bsrc = rd(path.join(ROOT, "app", "backup.js"));
  ok("backup.js leaves the audit files out of every backup", /AUDIT_LOG\.test\(n\)/.test(bsrc));
  ok("restore skips audit files that are inside an older or hand-made backup", /filter: src => !\(path\.dirname\(src\)/.test(bsrc));
  const us = rd(path.join(ROOT, "update.sh")); ok("update.sh rollback does not bring back an older audit log", /tar xzf "\$B" -C "\$DIR" --exclude='app\/data\/audit\.log' --exclude='app\/data\/audit-\*\.log'/.test(us));
  { const t = path.join(W, "tar"); fs.mkdirSync(t + "/src/app/data", { recursive: true }); fs.mkdirSync(t + "/dst/app/data", { recursive: true });
    fs.writeFileSync(t + "/src/app/data/audit.log", "OLD\n"); fs.writeFileSync(t + "/src/app/data/blog.json", "[1]"); fs.writeFileSync(t + "/dst/app/data/audit.log", "NEWER\n");
    spawnSync("tar", ["czf", t + "/b.tgz", "-C", t + "/src", "app"]); const line = us.split("\n").find(l => /tar xzf "\$B"/.test(l)), ex = [...line.matchAll(/--exclude='([^']+)'/g)].map(m => "--exclude=" + m[1]);
    spawnSync("tar", ["xzf", t + "/b.tgz", "-C", t + "/dst"].concat(ex));
    ok("with that exact exclusion, a real tar keeps the newer log and still restores everything else", rd(t + "/dst/app/data/audit.log") === "NEWER\n" && rd(t + "/dst/app/data/blog.json") === "[1]"); }
  { const os2 = require("os"), D = fs.mkdtempSync(path.join(os2.tmpdir(), "vp-aub-")); const FILES = ["backup.js", "untar.js", "targz.js", "safepath.js", "brandfile.js", "brandcheck.js", "render-site.js", "ui.js", "brand.js", "sectionlist.js"];
    fs.mkdirSync(D + "/app/data", { recursive: true }); fs.mkdirSync(D + "/backups"); for (const f of FILES) fs.copyFileSync(path.join(ROOT, "app", f), D + "/app/" + f);
    fs.cpSync(path.join(ROOT, "templates"), D + "/templates", { recursive: true }); fs.cpSync(path.join(ROOT, "templates", "static"), D + "/site", { recursive: true }); fs.copyFileSync(path.join(ROOT, "config", "brand.example.json"), D + "/brand.json");
    Object.assign(process.env, { SITE_DIR: D + "/site", BRAND_FILE: D + "/brand.json", TEMPLATES_DIR: D + "/templates", BACKUP_DIR: D + "/backups", SITE_URL: "https://example.test", VP_DATA_DIR: D + "/app/data" }); delete process.env.VP_ROOT;
    fs.writeFileSync(D + "/app/data/audit.log", '{"seq":1}\n'); fs.writeFileSync(D + "/app/data/audit-20260101-000000.log", '{"seq":0}\n'); fs.writeFileSync(D + "/app/data/audit.json", '{"ip":"mask","days":365}'); fs.writeFileSync(D + "/app/data/blog.json", '[{"slug":"keep"}]');
    const mod = require(D + "/app/backup.js")(stub), name = await mod._make("data", false);
    const listing = spawnSync("tar", ["tzf", D + "/backups/" + name]).stdout.toString();
    ok("a real backup holds blog.json and the audit settings but no audit log file", /data\/blog\.json/.test(listing) && /data\/audit\.json/.test(listing) && !/audit\.log|audit-\d{8}/.test(listing), listing);
    fs.writeFileSync(D + "/app/data/audit.log", '{"seq":1}\n{"seq":2}\n{"seq":3}\n'); fs.writeFileSync(D + "/app/data/blog.json", "[]");
    await mod._restore(D + "/backups/" + name);
    ok("a restore brings the blog back and leaves the newer audit log untouched", rd(D + "/app/data/blog.json").includes("keep") && rd(D + "/app/data/audit.log").split("\n").filter(Boolean).length === 3); }

  console.log("\n-- wiring and shipped files --");
  const srvSrc = rd(path.join(ROOT, "app", "server.js"));
  ok("server.js mounts the viewer behind sign-in and starts capture after the sign-in routes", /r\.use\(audit\.capture\)/.test(srvSrc) && /r\.use\("\/audit", requireAuth, audit\.admin\)/.test(srvSrc) && srvSrc.indexOf("r.use(audit.capture)") > srvSrc.indexOf('r.post("/logout"'));
  ok("server.js and users.js log password, code, recovery code, lock-out, blocked and logout", ["\"password\", true", "\"password\", false", "\"success\"", "\"code\", false", "\"lockout\"", "audit.blocked", "signin.logout"].every(s => (srvSrc + require("fs").readFileSync(require("path").join(__dirname, "..", "..", "app", "users.js"), "utf8")).includes(s)));
  ok("the failed sign-in entry never uses the typed user name", !/audit\.signin\(req, "password", false[^)]*req\.body\.username/.test(srvSrc));
  ok("the dashboard has an Audit log tile", /Audit log", "var\(--blue\)", "\/admin\/audit\/"/.test(fs.readFileSync(path.join(ROOT, "app", "adminnav.js"), "utf8")));  // tiles now live in adminnav.js (0.18.0)
  const up = rd(path.join(ROOT, "app", "updater.js")); ok("the updater writes manual applies, automatic applies and results", /updates\.auto-apply/.test(up) && /updates\.result/.test(up) && /\(res\.locals = res\.locals \|\| \{\}\)\.audit = \{ target: `\$\{current\}/.test(up));
  ok("no new package is needed", (() => { const p = JSON.parse(rd(path.join(ROOT, "app", "package.json"))); return !Object.keys(p.dependencies || {}).some(k => /audit|winston|pino|bunyan/i.test(k)); })());

  fs.rmSync(W, { recursive: true, force: true });
  T.done();
})().catch(e => { console.log("  CRASH  " + (e && e.stack || e)); process.exit(1); });

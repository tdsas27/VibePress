// Regression tests for the 0.7.2 security fixes (backup file names, blog file names, TLS check, brand links, redirects, installer).
//   node plugin-kit/tests/security.unit.js
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), { execFileSync, spawnSync } = require("child_process");
const ROOT = path.join(__dirname, "..", ".."), APPSRC = path.join(ROOT, "app");
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) pass++; else { fail++; console.log("FAIL " + name + (extra ? "  -> " + extra : "")); } };

// Work on a throw-away copy of app/ so nothing real is touched.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-sec-"));
const APP = path.join(tmp, "app");
fs.cpSync(APPSRC, APP, { recursive: true, filter: s => !/node_modules$/.test(s) && !s.includes(path.join("app", "data")) });
fs.symlinkSync(path.join(APPSRC, "node_modules"), path.join(APP, "node_modules"));
fs.mkdirSync(path.join(APP, "data"), { recursive: true });
const BDIR = path.join(tmp, "bk"), SITE = path.join(tmp, "site"), OUTSIDE = path.join(tmp, "outside-secret.tar.gz");
fs.mkdirSync(BDIR); fs.mkdirSync(SITE); fs.writeFileSync(OUTSIDE, "TOP-SECRET");
fs.writeFileSync(path.join(BDIR, "good-1.tar.gz"), "GOOD"); fs.writeFileSync(path.join(BDIR, "victim.tar.gz"), "KEEP");
fs.symlinkSync(OUTSIDE, path.join(BDIR, "link.tar.gz"));          // a link inside the backup folder that points outside it
process.env.BACKUP_DIR = BDIR; process.env.SITE_DIR = SITE; process.env.SESSION_SECRET = "x".repeat(40);

const express = require(path.join(APP, "node_modules", "express"));
const deps = { page: (t, b) => b, h1: t => t, esc: String, hidden: () => "", verifyCsrf: (q, r, n) => n(), ld: () => "" };
const app = express(); app.use(express.urlencoded({ extended: false }));
app.use("/admin/backup", require(path.join(APP, "backup.js"))(deps).admin);
const req = (method, p, body) => new Promise(res => { const r = http.request({ port: srv.address().port, method, path: p, headers: body ? { "Content-Type": "application/x-www-form-urlencoded" } : {} }, s => { let b = ""; s.on("data", d => b += d); s.on("end", () => res({ code: s.statusCode, body: b, loc: s.headers.location })); }); if (body) r.write(body); r.end(); });
let srv;

(async () => {
  srv = await new Promise(r => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  console.log("\n-- backup: a request value can never reach a file outside the backup folder --");
  let r = await req("GET", "/admin/backup/download/good-1.tar.gz");
  ok("a normal backup downloads", r.code === 200 && r.body === "GOOD", r.code + " " + r.body);
  for (const bad of ["..%2foutside-secret.tar.gz", "%2e%2e%2foutside-secret.tar.gz", "%2fetc%2fpasswd", "..%5coutside-secret.tar.gz", "good-1.tar.gz%00.txt", "..", "outside-secret.tar.gz"]) {
    r = await req("GET", "/admin/backup/download/" + bad);
    ok("download of " + bad + " does not return a file", !/TOP-SECRET/.test(r.body) && r.code !== 200, r.code + " " + r.body.slice(0, 40));
  }
  r = await req("GET", "/admin/backup/download/link.tar.gz");
  ok("a link inside the backup folder (pointing outside) is refused, not followed", !/TOP-SECRET/.test(r.body) && r.code !== 200, r.code + " " + r.body.slice(0, 40));
  r = await req("POST", "/admin/backup/delete", "n=" + encodeURIComponent("../outside-secret.tar.gz"));
  ok("delete with ../ does nothing to the file outside the folder", fs.existsSync(OUTSIDE));
  r = await req("POST", "/admin/backup/delete", "n=link.tar.gz");
  ok("delete never follows a link: the file it points at survives", fs.existsSync(OUTSIDE));
  r = await req("POST", "/admin/backup/delete", "n=victim.tar.gz");
  ok("a normal backup can still be deleted", !fs.existsSync(path.join(BDIR, "victim.tar.gz")));
  r = await req("POST", "/admin/backup/restore", "confirm=RESTORE&n=" + encodeURIComponent("../outside-secret.tar.gz"));
  ok("restore with ../ is refused (nothing is restored, app does not restart)", r.code === 400 && /Type RESTORE exactly/.test(r.body), r.code + " " + r.body.slice(0, 60));
  r = await req("GET", "/admin/backup/restore/link.tar.gz");
  ok("the restore confirmation page is not offered for a link", r.code === 302 && /\/admin\/backup\//.test(r.loc || ""), r.code);

  console.log("\n-- blog: post file names stay inside the posts folder --");
  const blogApp = express(); blogApp.use(express.urlencoded({ extended: false }));
  const blog = require(path.join(APP, "blog.js"))(deps);
  blogApp.use("/admin/blog", blog.admin);
  const bsrv = await new Promise(r => { const s = blogApp.listen(0, "127.0.0.1", () => r(s)); });
  const breq = (p, body) => new Promise(res => { const q = http.request({ port: bsrv.address().port, method: "POST", path: p, headers: { "Content-Type": "application/x-www-form-urlencoded" } }, s => { s.resume(); s.on("end", () => res(s.statusCode)); }); q.write(body); q.end(); });
  const outside = path.join(APP, "data", "evil.json"); fs.writeFileSync(path.join(APP, "data", "keep.json"), "KEEP");
  await breq("/admin/blog/save", "title=Hello&slug=" + encodeURIComponent("../keep") + "&body=text&status=published");
  ok("a slug with ../ is turned into a plain name and cannot overwrite a file outside posts", fs.readFileSync(path.join(APP, "data", "keep.json"), "utf8") === "KEEP" && fs.readdirSync(path.join(APP, "data", "posts")).every(f => /^[a-z0-9-]+\.json$/.test(f)));
  await breq("/admin/blog/delete", "slug=" + encodeURIComponent("../keep"));
  ok("deleting with a ../ slug removes nothing outside posts", fs.existsSync(path.join(APP, "data", "keep.json")));
  ok("blog.js builds post file names through safepath", /const file = slug => inside\(DIR,/.test(fs.readFileSync(path.join(APPSRC, "blog.js"), "utf8")));
  bsrv.close();

  console.log("\n-- maintenance check: certificate verification is on --");
  const msrc = fs.readFileSync(path.join(APPSRC, "maintenance.js"), "utf8") + fs.readFileSync(path.join(APPSRC, "sitecheck.js"), "utf8");   // the probe moved to sitecheck.js in 0.9.0 (shared with the update health check)
  ok("the self-check no longer turns certificate verification off", !/rejectUnauthorized\s*:\s*false/.test(msrc));
  ok("it still sends the site name (SNI) so the real certificate can be checked", /servername:\s*host/.test(msrc));
  const certFail = await new Promise(resolve => {           // a server with a certificate nobody trusts must be reported as an error, not accepted
    const sslKey = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", path.join(tmp, "k.pem"), "-out", path.join(tmp, "c.pem"), "-days", "1", "-subj", "/CN=example.com"], { encoding: "utf8" });
    if (sslKey.status !== 0) return resolve("skipped");
    const s = require("https").createServer({ key: fs.readFileSync(path.join(tmp, "k.pem")), cert: fs.readFileSync(path.join(tmp, "c.pem")) }, (q, p) => p.end("ok")).listen(0, "127.0.0.1", async () => {
      process.env.VP_DATA_DIR = path.join(tmp, "mdata"); fs.mkdirSync(process.env.VP_DATA_DIR, { recursive: true });
      const M = require(path.join(APP, "maintenance.js"))(deps);
      const out = await (M.probe || (() => null))("https://127.0.0.1:" + s.address().port, "example.com");
      s.close(); resolve(out);
    });
  });
  if (certFail === "skipped") console.log("  (openssl not available: certificate behaviour not run)");
  else ok("a server with an untrusted certificate is reported as an error, not trusted", certFail && certFail.error && !certFail.status, JSON.stringify(certFail));

  console.log("\n-- brand links: nothing typed in brand.json can break out of an attribute or a CSS url() --");
  const render = brand => { const bf = path.join(tmp, "brand.json"), sd = path.join(tmp, "rendered"); fs.writeFileSync(bf, JSON.stringify(brand));
    execFileSync(process.execPath, [path.join(APPSRC, "render-site.js")], { env: Object.assign({}, process.env, { BRAND_FILE: bf, SITE_DIR: sd, TEMPLATES_DIR: path.join(ROOT, "templates"), SITE_URL: "http://x" }), stdio: "ignore" });
    return fs.readFileSync(path.join(sd, "shared", "tds.js"), "utf8") + "\n" + fs.readFileSync(path.join(sd, "shared", "tds.css"), "utf8"); };
  let out = render({ name: "T", banner: { enabled: true, image: "https://x.example/a.png');background:url('https://evil.example/t", height: "large" }, footer: { cta: { label: "<img src=x onerror=alert(1)>", href: "https://ok.example/p" } },
    nav: [{ label: "Bad", href: 'https://x.example/"><script>alert(1)</script>' }, { label: "Good", href: "/games/" }], font: { import: 'https://fonts.example/x");} body{background:url(https://evil.example)' } });
  ok("a banner address containing quotes or brackets is dropped", out.includes('"banner": null'));
  ok("a footer button label is escaped", !/<img src=x onerror/.test(out) && /&lt;img src=x onerror/.test(out));
  ok("a menu link containing quotes or tags is dropped, a normal one stays", !/<script>alert\(1\)<\/script>/.test(out) && /"href": "\/games\/"/.test(out));
  ok("a font import address containing quotes or brackets is not written into the stylesheet", !/evil\.example/.test(out.split("\n").slice(-400).join("\n")) || !/@import url\("https:\/\/fonts\.example/.test(out));
  out = render({ name: "T", banner: { enabled: true, image: "https://x.example/ok.png?v=1&w=2", height: "small" }, font: { import: "https://fonts.googleapis.com/css2?family=Fredoka:wght@400;600;700&display=swap" } });
  ok("a normal https banner address and the normal Google Fonts address still work", out.includes('"image": "https://x.example/ok.png?v=1&w=2"') && out.includes("@import url(\"https://fonts.googleapis.com/css2?family=Fredoka"));
  const tdsjs = fs.readFileSync(path.join(tmp, "rendered", "index.html"), "utf8");
  ok("the stylesheet and script version in generated pages is now a SHA-256 hash (8 characters)", /\/shared\/tds\.css\?v=[0-9a-f]{8}"/.test(tdsjs) && !/createHash\("sha1"\)/.test(fs.readFileSync(path.join(APPSRC, "render-site.js"), "utf8")));

  console.log("\n-- plugin admin redirects encode their values --");
  const psrc = fs.readFileSync(path.join(APPSRC, "plugins", "index.js"), "utf8");
  ok("every redirect that puts a plugin id or collection in the address encodes it", !/res\.redirect\(`\/admin\/plugins\/entries\?id=\$\{x\.p\.id\}/.test(psrc) && !/"\/admin\/plugins\/(settings|files)\?id=" \+ p\.id/.test(psrc) && (psrc.match(/encodeURIComponent/g) || []).length >= 4);

  console.log("\n-- installer: no remote script is piped into a shell --");
  const inst = fs.readFileSync(path.join(ROOT, "install.sh"), "utf8");
  ok("install.sh has no 'curl ... | bash' or 'curl ... | sh'", !/curl[^\n]*\|\s*(sudo\s+)?(ba)?sh\b/.test(inst));
  ok("the NodeSource key is checked against a pinned fingerprint before it is trusted", /NODESOURCE_KEY_FPR/.test(inst) && /--show-keys --with-colons/.test(inst) && /signed-by=\/etc\/apt\/keyrings\/nodesource\.gpg/.test(inst));
  ok("install.sh is valid shell", spawnSync("bash", ["-n", path.join(ROOT, "install.sh")]).status === 0);

  srv.close(); fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.log("CRASH " + e.stack); process.exit(1); });

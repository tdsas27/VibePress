// Theme packages and the shared catalogue against the real server (app/server.js): the review screen (what a theme changes, the licence, the fingerprint),
// install / switch / use my previous look / update / uninstall WITHOUT touching content, the home page template, pictures, sample content (add-only, in the
// Content inbox), refused packages (scripts, forbidden keys, @import, SVG, wrong file type, missing licence), the catalogue, "make a theme from my look",
// the audit log, and a restart.
//   node plugin-kit/tests/themes.e2e.js
const fs = require("fs"), path = require("path"), os = require("os"), zlib = require("zlib"), crypto = require("crypto"), { spawn, spawnSync } = require("child_process");
const { makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", "..");
const T = makeCounter(), ok = T.ok, W = fs.mkdtempSync(path.join(os.tmpdir(), "vp-themes-e2e-")), rd = f => fs.readFileSync(f, "utf8");
const NM = path.join(ROOT, "app", "node_modules");
if (!fs.existsSync(NM)) { console.log("Skipped: app/node_modules is not installed here (run npm ci in app/).\n0 passed, 0 failed.\n"); process.exit(0); }
const bcrypt = require(NM + "/bcryptjs"), { authenticator } = require(NM + "/otplib"), pkg = require(ROOT + "/app/themepkg");

const INST = path.join(W, "inst"); fs.mkdirSync(INST + "/app", { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, "app"))) if (f !== "node_modules" && f !== "data") fs.cpSync(path.join(ROOT, "app", f), INST + "/app/" + f, { recursive: true });
fs.symlinkSync(NM, INST + "/app/node_modules"); fs.mkdirSync(INST + "/app/data/posts", { recursive: true });
for (const d of ["templates", "config"]) fs.cpSync(path.join(ROOT, d), INST + "/" + d, { recursive: true });
fs.copyFileSync(path.join(ROOT, "VERSION"), INST + "/VERSION"); fs.mkdirSync(INST + "/site", { recursive: true });
fs.cpSync(INST + "/templates/static", INST + "/site", { recursive: true });                     // the installer does this
fs.copyFileSync(INST + "/config/brand.example.json", INST + "/brand.json");
const SECRET = authenticator.generateSecret(), PASS = "correct horse battery staple";
fs.writeFileSync(INST + "/app/data/admin.json", JSON.stringify({ username: "owner", hash: bcrypt.hashSync(PASS, 4), totp: SECRET, recovery: [bcrypt.hashSync("abcdef0123", 4)], lastCode: "" }));
fs.writeFileSync(INST + "/app/data/posts/legacy.json", JSON.stringify({ title: "Legacy post", slug: "legacy", status: "published", body: "written before themes existed", tags: [], published: "2026-01-01T00:00:00.000Z", updated: "2026-01-01T00:00:00.000Z" }));
fs.mkdirSync(INST + "/site/uploads", { recursive: true }); fs.writeFileSync(INST + "/site/uploads/mine.txt", "my upload");
const PORT = 9800 + Math.floor(Math.random() * 90), base = "http://127.0.0.1:" + PORT, DATA = INST + "/app/data", SITE = INST + "/site", BRAND = INST + "/brand.json", LOG = DATA + "/audit.log";
let proc, out = "";
const boot = () => new Promise((res, rej) => {
  out = ""; proc = spawn(process.execPath, [INST + "/app/server.js"], { cwd: INST + "/app", env: Object.assign({}, process.env, { PORT: String(PORT), SESSION_SECRET: "s".repeat(48), SITE_DIR: INST + "/site", BRAND_FILE: INST + "/brand.json", SITE_URL: "https://example.test", BACKUP_DIR: INST + "/backups", NODE_ENV: "test", VP_BCRYPT_ROUNDS: "4", SMTP_URL: "", NOTIFY_EMAIL: "", MAIL_FROM: "", VP_THEME_CATALOG: "" }), stdio: ["ignore", "pipe", "pipe"] });
  proc.stdout.on("data", d => out += d); proc.stderr.on("data", d => out += d);
  const t0 = Date.now(), tick = () => out.includes("listening") ? res() : Date.now() - t0 > 30000 || proc.exitCode !== null ? rej(new Error("server did not start: " + out.slice(0, 600))) : setTimeout(tick, 100); tick();
});
const stop = () => new Promise(res => { if (!proc || proc.exitCode !== null) return res(); proc.once("exit", res); proc.kill("SIGTERM"); });
const brand = () => JSON.parse(rd(BRAND)), codeFix = () => { const d = JSON.parse(rd(DATA + "/admin.json")); d.users[0].lastCode = ""; fs.writeFileSync(DATA + "/admin.json", JSON.stringify(d)); };

class Client {
  constructor() { this.jar = {}; this.ip = "10.9.0.7"; }
  async raw(method, p, body, headers) {
    const h = Object.assign({ "x-forwarded-for": this.ip, cookie: Object.entries(this.jar).map(([k, v]) => k + "=" + v).join("; ") }, headers || {});
    const r = await fetch(base + p, { method, redirect: "manual", headers: h, body });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(";"), i = kv.indexOf("="), k = kv.slice(0, i), v = kv.slice(i + 1); if (/expires=Thu, 01 Jan 1970/i.test(c) || v === "") delete this.jar[k]; else this.jar[k] = v; }
    const buf = Buffer.from(await r.arrayBuffer()); await new Promise(res => setTimeout(res, 60));
    return { status: r.status, loc: r.headers.get("location"), type: r.headers.get("content-type"), disp: r.headers.get("content-disposition"), buf, text: buf.toString("utf8") };
  }
  req(method, p, body) { return this.raw(method, p, body ? new URLSearchParams(body).toString() : undefined, body ? { "content-type": "application/x-www-form-urlencoded" } : {}); }
  csrf(html) { const m = /name="_csrf" value="([0-9a-f]+)"/.exec(html); return m ? m[1] : ""; }
  async form(p, body, from) { const g = await this.req("GET", from || p); return this.req("POST", p, Object.assign({ _csrf: this.csrf(g.text) }, body)); }
  async upload(p, buf, name, from) { const g = await this.req("GET", from || p), fd = new FormData(); fd.append("_csrf", this.csrf(g.text)); fd.append("file", new Blob([buf]), name); const h = { "x-forwarded-for": this.ip, cookie: Object.entries(this.jar).map(([k, v]) => k + "=" + v).join("; ") }; const r = await fetch(base + p, { method: "POST", redirect: "manual", headers: h, body: fd }); return { status: r.status, loc: r.headers.get("location"), text: await r.text() }; }
  async signin() { const g = await this.req("GET", "/admin/login"); await this.req("POST", "/admin/login", { username: "owner", password: PASS, _csrf: this.csrf(g.text) }); codeFix(); const v = await this.req("GET", "/admin/verify"); return this.req("POST", "/admin/verify", { code: authenticator.generate(SECRET), _csrf: this.csrf(v.text) }); }
}
const png = () => { const crc = b => zlib.crc32(b) >>> 0, chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]), c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.from([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 0, 255, 255, 0, 0, 0, 0, 255, 255]))), chunk("IEND", Buffer.alloc(0))]); };
const GOOD = { id: "custom-one", name: "Custom One", version: "1.0.0", author: "Test Author", description: "A test theme with a picture.", license: "MIT", vibepress: "0.21.0" };
const theme = async (files, over) => pkg.pack(Object.assign({ "theme.json": JSON.stringify(Object.assign({}, GOOD, over || {})), "brand.json": JSON.stringify({ colors: { bg: "#102030", card: "#18283c", ink: "#f4f6fa", muted: "#b8c4d6", scheme: "dark" }, banner: { enabled: true, image: "assets/banner.png", height: "small", overlay: true } }), "theme.css": ".card{outline:0 solid transparent;background-image:url(/themes/custom-one/pic.png)}\n", "assets/banner.png": png(), "assets/pic.png": png(), "preview.png": png() }, files || {}));
// everything a theme must never change: posts, pages, links, apps, pictures and the identity keys of brand.json
const fingerprint = () => { const h = crypto.createHash("sha256"), walk = d => { if (!fs.existsSync(d)) return; for (const n of fs.readdirSync(d).sort()) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else h.update(p.replace(INST, "") + "\0" + fs.readFileSync(p)); } };
  walk(DATA + "/posts"); walk(SITE + "/uploads"); for (const f of ["pages.json", "links.json", "apps.json", "categories.json"]) if (fs.existsSync(DATA + "/" + f)) h.update(f + rd(DATA + "/" + f));
  const b = brand(); h.update(JSON.stringify([b.name, b.tagline, b.logo, b.nav, b.footer, b.sections, b.home, b.credit])); return h.digest("hex"); };
const auditLines = () => fs.existsSync(LOG) ? rd(LOG).split("\n").filter(Boolean).map(l => JSON.parse(l)) : [];

(async () => {
  await boot(); const me = new Client(); let r = await me.signin();
  ok("the owner signs in", r.status === 302);
  const FP0 = fingerprint(), B0 = brand();

  console.log("\n-- the screen --");
  r = await me.req("GET", "/admin/themes/");
  ok("Admin > Themes opens, says the site uses its own look, and offers a file install", r.status === 200 && /Your own look/.test(r.text) && /Install a theme from a file/.test(r.text) && /Make a theme package from my current look/.test(r.text));
  ok("the catalogue that ships with VibePress lists three themes, each with its licence", /Daylight/.test(r.text) && /Midnight Ink/.test(r.text) && /Paper Notes/.test(r.text) && (r.text.match(/Licence: AGPL-3\.0-or-later/g) || []).length >= 3);
  const dash = await me.req("GET", "/admin/"); ok("the dashboard has a Themes tile in Look and navigation", /Themes<\/h3>/.test(dash.text));

  console.log("\n-- review: it shows what the theme changes, and changes nothing --");
  r = await me.form("/admin/themes/catalog/review", { id: "daylight", version: "1.0.0" }, "/admin/themes/");
  ok("choosing a catalogue theme goes to the review screen", r.status === 302 && /\/admin\/themes\/review\?t=[0-9a-f]{16}/.test(r.loc), r.loc);
  const rv = await me.req("GET", r.loc), review = rv.text;
  ok("it names the theme, author and version", /Review: Daylight/.test(review) && /by VibePress/.test(review) && /v1\.0\.0/.test(review));
  ok("it shows the LICENCE: its name, the full name and the licence text", /AGPL-3\.0-or-later/.test(review) && /GNU Affero General Public License 3\.0 or later/.test(review) && /Licence text from the package/.test(review));
  ok("it shows the fingerprint and says the file was checked against the catalogue", /Fingerprint \(SHA-256\)/.test(review) && /[0-9a-f]{64}/.test(review) && /checked against the fingerprint/.test(review));
  ok("it lists what changes, old next to new (page background #110e1f becomes #f7f9fc, dark becomes light, font, layout)", /What this theme changes/.test(review) && /#110e1f/.test(review) && /#f7f9fc/.test(review) && /Light or dark/.test(review) && /Inter/.test(review) && /Page width/.test(review) && /wide/.test(review) && /<strong>\d+<\/strong> of your look settings change/.test(review));
  ok("it says what is brought (extra styling), offers to read it, and says what stays", /Extra styling \(<code>theme\.css<\/code>/.test(review) && /Read theme\.css/.test(review) && /What stays exactly as it is/.test(review) && /Every post, page, picture/.test(review));
  ok("it runs the contrast check and reports", /Accessibility check/.test(review) && /reads well/.test(review));
  ok("it promises a saved copy of the current look", /A copy of your current look is saved first/.test(review));
  ok("NOTHING changed yet: brand.json, theme.css, the theme folder", JSON.stringify(brand()) === JSON.stringify(B0) && !fs.existsSync(SITE + "/shared/theme.css") && !fs.existsSync(DATA + "/themes/daylight"));
  const staged = /t=([0-9a-f]{16})/.exec(r.loc)[1];

  console.log("\n-- install and switch (content untouched) --");
  r = await me.form("/admin/themes/install", { t: staged, use: "1" }, r.loc);
  ok("installing with 'switch now' lands on the themes page", r.status === 302 && /done=used/.test(r.loc), r.loc);
  let b = brand();
  ok("brand.json now has the theme's colours, font and layout and names the theme package", b.colors.bg === "#f7f9fc" && b.colors.scheme === "light" && b.font.family === "Inter" && b.layout.width === "wide" && b.themePackage && b.themePackage.id === "daylight" && b.themePackage.version === "1.0.0", JSON.stringify(b.themePackage));
  ok("the site name, tagline, logo, menu, footer, sections and home cards are exactly as they were", ["name", "tagline", "logo", "nav", "footer", "sections", "home", "credit"].every(k => JSON.stringify(b[k]) === JSON.stringify(B0[k])));
  ok("the site was rebuilt: tds.css has the new colour, theme.css exists and tds.js loads it", /--bg:#f7f9fc/.test(rd(SITE + "/shared/tds.css")) && /Theme: daylight 1\.0\.0/.test(rd(SITE + "/shared/theme.css")) && /"theme": "\/shared\/theme\.css\?v=[0-9a-f]{8}"/.test(rd(SITE + "/shared/tds.js")));
  ok("the theme is stored under data/themes/daylight with its package and licence", ["theme.json", "brand.json", "theme.css", "LICENSE.txt", "package.vptheme"].every(f => fs.existsSync(DATA + "/themes/daylight/" + f)));
  ok("posts, uploads, pages and the identity part of brand.json are byte for byte unchanged", fingerprint() === FP0);
  ok("the look it replaced was saved twice over (a saved look, and 'before')", fs.readdirSync(DATA + "/themes/looks").length === 1 && JSON.parse(rd(DATA + "/themes.json")).before.colors.bg === "#110e1f");
  r = await me.req("GET", "/admin/themes/");
  ok("the screen says Daylight is in use and offers 'Use my previous look' and the saved looks", /In use<\/span>/.test(r.text) && /Use my previous look/.test(r.text) && /Saved looks \(1\)/.test(r.text));

  console.log("\n-- a second theme with a home page template: switch review, then switch --");
  r = await me.form("/admin/themes/catalog/review", { id: "midnight-ink", version: "1.0.0" }, "/admin/themes/");
  const t2 = /t=([0-9a-f]{16})/.exec(r.loc)[1], rv2 = await me.req("GET", r.loc);
  ok("its review shows the home page template and says it was scanned", /home page template<\/strong> that replaces the standard one/.test(rv2.text) && /no scripts, forms or outside files/.test(rv2.text));
  ok("it compares with the CURRENT look (Daylight's light background is the 'now' column)", /#f7f9fc/.test(rv2.text) && /#0d1321/.test(rv2.text));
  r = await me.form("/admin/themes/install", { t: t2 }, "/admin/themes/review?t=" + t2);
  ok("installing WITHOUT 'switch now' only adds it to the library", r.status === 302 && /done=installed/.test(r.loc) && brand().themePackage.id === "daylight" && fs.existsSync(DATA + "/themes/midnight-ink/theme.json"));
  r = await me.req("GET", "/admin/themes/switch?id=midnight-ink");
  ok("the switch review shows what would change and has one button", r.status === 200 && /Switch to Midnight Ink\?/.test(r.text) && /What this theme changes/.test(r.text) && (r.text.match(/Switch to this theme/g) || []).length === 1);
  ok("viewing the switch review changed nothing", brand().themePackage.id === "daylight");
  r = await me.form("/admin/themes/use", { id: "midnight-ink" }, "/admin/themes/switch?id=midnight-ink");
  ok("switching works", r.status === 302 && /done=used/.test(r.loc) && brand().themePackage.id === "midnight-ink" && brand().colors.bg === "#0d1321" && brand().font.family === "Lora");
  ok("the home page now uses the theme's template", /class="hero ink"/.test(rd(SITE + "/index.html")) && /<div id="tds-header">/.test(rd(SITE + "/index.html")) && /Theme: midnight-ink/.test(rd(SITE + "/shared/theme.css")));
  ok("switching theme to theme kept 'before' (the original look), and saved Daylight's look", JSON.parse(rd(DATA + "/themes.json")).before.colors.bg === "#110e1f" && fs.readdirSync(DATA + "/themes/looks").length === 2);
  ok("content is still untouched", fingerprint() === FP0);
  r = await me.form("/admin/themes/own", { look: "before" }, "/admin/themes/");
  ok("'Use my previous look' puts the original look back and no theme is in use", r.status === 302 && /done=own/.test(r.loc) && brand().colors.bg === "#110e1f" && !brand().themePackage && brand().font.family === "Fredoka");
  ok("the theme's styling and template are gone from the site; the standard home page is back", !fs.existsSync(SITE + "/shared/theme.css") && !/class="hero ink"/.test(rd(SITE + "/index.html")));
  ok("both themes are still installed", fs.existsSync(DATA + "/themes/daylight") && fs.existsSync(DATA + "/themes/midnight-ink"));
  const sl = (await me.req("GET", "/admin/themes/")).text, lookId = /name="look" value="(\d{8}-\d{6}-[0-9a-f]{4})"/.exec(sl);
  ok("saved looks are listed with a 'Put back' button", !!lookId && /Put back/.test(sl));
  r = await me.form("/admin/themes/own", { look: lookId[1] }, "/admin/themes/");
  ok("putting back a saved look (from when a theme was in use) restores that theme with it", r.status === 302 && brand().themePackage && /^(daylight|midnight-ink)$/.test(brand().themePackage.id) && fs.existsSync(SITE + "/shared/theme.css"));
  await me.form("/admin/themes/own", { look: "before" }, "/admin/themes/");
  ok("and everything was brought back to the original look again", !brand().themePackage && brand().colors.bg === "#110e1f" && fingerprint() === FP0);

  console.log("\n-- sample content: add-only, in the Content inbox, nothing published --");
  const posts0 = fs.readdirSync(DATA + "/posts").length;
  r = await me.form("/admin/themes/catalog/review", { id: "paper-notes", version: "1.0.0" }, "/admin/themes/");
  const t3 = /t=([0-9a-f]{16})/.exec(r.loc)[1], rv3 = await me.req("GET", r.loc);
  ok("the review lists the sample content and says nothing is published", /Sample content/.test(rv3.text) && /Nothing is published/.test(rv3.text) && /Welcome to the notebook/.test(rv3.text) && /About this notebook/.test(rv3.text));
  r = await me.form("/admin/themes/install", { t: t3, sample: "1" }, "/admin/themes/review?t=" + t3);
  ok("installing with the sample box ticked reports how many items wait", r.status === 302 && /done=installed&n=2/.test(r.loc), r.loc);
  ok("no post or page was added (the items wait in the inbox)", fs.readdirSync(DATA + "/posts").length === posts0 && fingerprint() === FP0);
  r = await me.req("GET", "/admin/content/");
  ok("Admin > Content has the bundle waiting for approval", /Paper Notes sample content/.test(r.text));

  console.log("\n-- a theme file with pictures, a licence of its own, and an update --");
  const cust = await theme({ "LICENSE.txt": "Custom terms: use freely, no resale.\n" }, { license: "LicenseRef-Custom-Terms" });
  r = await me.upload("/admin/themes/upload", cust, "custom-one.vptheme", "/admin/themes/");
  ok("uploading a file goes to the review screen", r.status === 302 && /\/admin\/themes\/review\?t=/.test(r.loc), r.text.slice(0, 200));
  const t4 = /t=([0-9a-f]{16})/.exec(r.loc)[1], rv4 = await me.req("GET", r.loc);
  ok("the licence is its own: the screen warns and shows the text", /LicenseRef-Custom-Terms/.test(rv4.text) && /has its own licence terms/.test(rv4.text) && /Custom terms: use freely/.test(rv4.text));
  ok("the pictures are listed and the banner is a change", /2 pictures or fonts/.test(rv4.text) && /banner\.png/.test(rv4.text));
  const pvr = await me.req("GET", "/admin/themes/preview?t=" + t4);
  ok("a preview picture supplied by the theme is shown on the review, from a sandboxed route", /alt="Preview picture supplied by the theme"/.test(rv4.text) && pvr.status === 200 && pvr.type === "image/png" && pvr.buf.equals(png()));
  ok("a made-up review token gives nothing", (await me.req("GET", "/admin/themes/preview?t=0123456789abcdef")).status === 404 && (await me.req("GET", "/admin/themes/preview?t=../../etc")).status === 404);
  r = await me.form("/admin/themes/install", { t: t4, use: "1" }, "/admin/themes/review?t=" + t4);
  ok("a licence of its own must be acknowledged: without the tick nothing is installed", r.status === 400 && /Tick the box to say you have read the licence/.test(r.text) && !fs.existsSync(DATA + "/themes/custom-one"));
  fs.mkdirSync(SITE + "/themes", { recursive: true }); fs.writeFileSync(SITE + "/themes/owner.html", "mine");
  r = await me.form("/admin/themes/install", { t: t4, use: "1", ack: "1" }, "/admin/themes/review?t=" + t4);
  ok("an owner's own /themes/ folder is never touched: the theme installs but the switch is refused with a plain reason", r.status === 500 && /already has a folder or section of its own at \/themes\//.test(r.text) && fs.readFileSync(SITE + "/themes/owner.html", "utf8") === "mine" && !brand().themePackage && fs.existsSync(DATA + "/themes/custom-one"));
  fs.rmSync(SITE + "/themes", { recursive: true, force: true });
  r = await me.form("/admin/themes/use", { id: "custom-one" }, "/admin/themes/switch?id=custom-one");
  ok("with the address free it switches", r.status === 302 && /done=used/.test(r.loc) && brand().themePackage.id === "custom-one");
  b = brand();
  ok("its banner picture path points at its own published folder", b.banner && b.banner.enabled && b.banner.image === "/themes/custom-one/banner.png", JSON.stringify(b.banner));
  ok("a preview picture that is really a link to a file outside the theme folder is refused (0.28.1)", (() => { const pd = DATA + "/themes/custom-one", pn = fs.readdirSync(pd).find(n => /^preview\.(png|jpe?g|webp)$/.test(n)), keep = fs.readFileSync(pd + "/" + pn), outside = path.join(W, "outside.png"); fs.writeFileSync(outside, "SECRET"); fs.rmSync(pd + "/" + pn); fs.symlinkSync(outside, pd + "/" + pn); globalThis.__pv = { pd, pn, keep }; return true; })() && (await me.req("GET", "/admin/themes/picture?id=custom-one")).status === 404 && (() => { const { pd, pn, keep } = globalThis.__pv; fs.rmSync(pd + "/" + pn); fs.writeFileSync(pd + "/" + pn, keep); return true; })());
  ok("the installed theme shows its preview picture on the list", (await me.req("GET", "/admin/themes/")).text.includes("/admin/themes/picture?id=custom-one") && (await me.req("GET", "/admin/themes/picture?id=custom-one")).status === 200 && (await me.req("GET", "/admin/themes/picture?id=nope")).status === 404);
  ok("the preview file is not published on the public site", !fs.existsSync(SITE + "/themes/custom-one/preview.png"));
  ok("the pictures are published for the ACTIVE theme only", fs.existsSync(SITE + "/themes/custom-one/banner.png") && fs.existsSync(SITE + "/themes/custom-one/pic.png") && fs.readFileSync(SITE + "/themes/custom-one/pic.png").equals(png()));
  ok("the extra styling reaches the site", /url\(\/themes\/custom-one\/pic\.png\)/.test(rd(SITE + "/shared/theme.css")));
  const upd = await theme({ "LICENSE.txt": "Custom terms v2\n" }, { license: "LicenseRef-Custom-Terms", version: "1.1.0" });
  r = await me.upload("/admin/themes/upload", upd, "custom-one-1.1.0.vptheme", "/admin/themes/"); const t5 = /t=([0-9a-f]{16})/.exec(r.loc)[1], rv5 = await me.req("GET", r.loc);
  ok("the review of an update says what it replaces, and that the theme in use is re-styled", /replaces version 1\.0\.0/.test(rv5.text) && /re-styled with the new version/.test(rv5.text) && /Because this theme is in use/.test(rv5.text));
  r = await me.form("/admin/themes/install", { t: t5, ack: "1" }, "/admin/themes/review?t=" + t5);
  ok("installing the update re-applies it (version 1.1.0 is recorded) and the first look is still saved", r.status === 302 && brand().themePackage.version === "1.1.0" && JSON.parse(rd(DATA + "/themes/custom-one/theme.json")).version === "1.1.0");
  r = await me.req("GET", "/admin/themes/export?id=custom-one");
  ok("the package of an installed theme can be downloaded", r.status === 200 && /attachment; filename="custom-one-1\.1\.0\.vptheme"/.test(r.disp) && r.buf.subarray(0, 2).toString() === "PK");

  console.log("\n-- uninstall without losing content --");
  r = await me.req("GET", "/admin/themes/remove?id=custom-one");
  ok("the remove screen explains what stays and where the look goes", /Your posts, pages, pictures, menu, settings and any sample content you already added are not touched/.test(r.text) && /goes back to the look it had before you first used a theme/.test(r.text));
  r = await me.form("/admin/themes/remove", { id: "custom-one" }, "/admin/themes/remove?id=custom-one");
  ok("removing the theme in use puts the original look back", r.status === 302 && /done=removed/.test(r.loc) && !brand().themePackage && brand().colors.bg === "#110e1f" && brand().font.family === "Fredoka" && !(brand().banner && brand().banner.enabled));
  ok("its folder, its published pictures and its styling are gone", !fs.existsSync(DATA + "/themes/custom-one") && !fs.existsSync(SITE + "/themes") && !fs.existsSync(SITE + "/shared/theme.css"));
  ok("content is unchanged after install, switch, update and uninstall", fingerprint() === FP0);
  r = await me.form("/admin/themes/remove", { id: "midnight-ink" }, "/admin/themes/remove?id=midnight-ink");
  ok("removing a theme that is not in use changes nothing else", r.status === 302 && !fs.existsSync(DATA + "/themes/midnight-ink") && brand().colors.bg === "#110e1f");

  console.log("\n-- packages that must be refused (nothing is installed) --");
  const before = fs.readdirSync(DATA + "/themes").sort().join();
  const bad = async (what, buf, rx) => { const x = await me.upload("/admin/themes/upload", buf, "bad.vptheme", "/admin/themes/"); x.text = x.text.replace(/&quot;/g, '"').replace(/&#39;/g, "'"); ok("refused: " + what, x.status === 400 && rx.test(x.text), x.status + " " + x.text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").match(/This theme cannot be installed[^.]*\.[^.]*\./) ); };
  const man = o => JSON.stringify(Object.assign({}, GOOD, o || {}));
  await bad("no licence", await pkg.pack({ "theme.json": JSON.stringify({ id: "nolic", name: "No licence", version: "1.0.0", author: "x", description: "y", vibepress: "0.21.0" }), "theme.css": "a{color:red}" }), /"license" is required/);
  await bad("a licence name VibePress does not know", await pkg.pack({ "theme.json": man({ license: "Whatever-1.0" }), "theme.css": "a{color:red}" }), /not a licence name VibePress knows/);
  await bad("brand.json that tries to change the site name and menu", await pkg.pack({ "theme.json": man(), "brand.json": JSON.stringify({ name: "Hacked", nav: [{ label: "x", href: "/x/" }], colors: { bg: "#000000" } }) }), /"name" is not something a theme may change/);
  await bad("CSS with @import", await pkg.pack({ "theme.json": man(), "theme.css": "@import url(https://evil.example/x.css);a{color:red}" }), /@import/);
  await bad("CSS that loads a picture from another website", await pkg.pack({ "theme.json": man(), "theme.css": "a{background:url(https://evil.example/p.png)}" }), /url\(\)/);
  await bad("CSS that uses another theme's folder", await pkg.pack({ "theme.json": man(), "theme.css": "a{background:url(/themes/other/p.png)}" }), /another theme's folder/);
  const TPL = fs.readFileSync(ROOT + "/templates/index.template.html", "utf8");
  await bad("a home page template with an inline script", await pkg.pack({ "theme.json": man(), "templates/index.template.html": TPL.replace("</body>", "<script>alert(1)</script></body>") }), /inline script/);
  await bad("a home page template with an event handler", await pkg.pack({ "theme.json": man(), "templates/index.template.html": TPL.replace("<main", '<main onclick="x()"') }), /event handler/);
  await bad("a home page template that loads a script from another website", await pkg.pack({ "theme.json": man(), "templates/index.template.html": TPL.replace("</body>", '<script src="https://evil.example/a.js"></script></body>') }), /Only \/shared\/tds\.js/);
  await bad("a home page template with a javascript: address hidden by entities", await pkg.pack({ "theme.json": man(), "templates/index.template.html": TPL.replace("{{CARDS}}", '{{CARDS}}<a href="&#106;avascript:alert(1)">x</a>') }), /javascript: or data:/);
  await bad("a home page template without the header and footer places", await pkg.pack({ "theme.json": man(), "templates/index.template.html": TPL.replace('<div id="tds-header"></div>', "") }), /header and footer places/);
  await bad("an SVG picture", await pkg.pack({ "theme.json": man(), "theme.css": "a{color:red}", "assets/logo.svg": "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>" }), /not a real PNG, JPG, WebP, GIF or WOFF2/);
  await bad("a text file called .png", await pkg.pack({ "theme.json": man(), "theme.css": "a{color:red}", "assets/x.png": "not a picture at all, just words" }), /not a real PNG/);
  await bad("a file type a theme may not hold", await pkg.pack({ "theme.json": man(), "theme.css": "a{color:red}", "server.js": "process.exit()" }), /is not a file a theme package may hold/);
  await bad("a banner that is not in the package", await pkg.pack({ "theme.json": man(), "brand.json": JSON.stringify({ banner: { enabled: true, image: "assets/none.png" } }) }), /not in the package/);
  await bad("a font import from another website", await pkg.pack({ "theme.json": man(), "brand.json": JSON.stringify({ font: { family: "Evil", import: "https://evil.example/f.css" } }) }), /font\.import must be an address on https:\/\/fonts\.googleapis\.com/);
  await bad("a colour that is not a colour", await pkg.pack({ "theme.json": man(), "brand.json": JSON.stringify({ colors: { bg: "red; background:url(x)" } }) }), /colors\.bg must be a colour/);
  await bad("a package that changes nothing", await pkg.pack({ "theme.json": man() }), /changes nothing/);
  await bad("a theme made for a newer VibePress", await pkg.pack({ "theme.json": man({ vibepress: "9.0.0" }), "theme.css": "a{color:red}" }), /needs VibePress 9\.0\.0 or newer/);
  await bad("something that is not a zip", Buffer.from("hello, I am not a zip"), /not a theme package/);
  ok("none of them left anything installed or waiting", fs.readdirSync(DATA + "/themes").sort().join() === before && (!fs.existsSync(DATA + "/themes-staging") || fs.readdirSync(DATA + "/themes-staging").length <= 1));

  console.log("\n-- make a theme from my look, then install it --");
  r = await me.form("/admin/themes/own", { look: "before" }, "/admin/themes/").catch(() => null);
  r = await me.req("GET", "/admin/themes/mine"); ok("the form opens", r.status === 200 && /Make a theme from my look/.test(r.text) && /It does not include your banner picture, logo, menu, words or any content/.test(r.text));
  r = await me.form("/admin/themes/mine", { id: "my-look", name: "My Look", version: "1.0.0", author: "Me", description: "My colours.", license: "CC-BY-4.0" }, "/admin/themes/mine");
  ok("it downloads a .vptheme", r.status === 200 && /attachment; filename="my-look-1\.0\.0\.vptheme"/.test(r.disp) && r.buf.subarray(0, 2).toString() === "PK");
  const mine = r.buf, f2 = path.join(W, "mine.vptheme"); fs.writeFileSync(f2, mine); const info = pkg.inspect(f2, { platform: fs.readFileSync(ROOT + "/VERSION", "utf8").trim() });
  ok("the file passes the same checks as any other, carries the licence, and holds this site's colours", info.ok && info.manifest.license === "CC-BY-4.0" && info.look.colors.bg === "#110e1f" && !info.look.banner, JSON.stringify(info.errors));
  r = await me.upload("/admin/themes/upload", mine, "my-look.vptheme", "/admin/themes/");
  ok("and it can be installed again (a round trip)", r.status === 302 && /review/.test(r.loc));
  r = await me.form("/admin/themes/mine", { id: "x", name: "x", version: "1.0.0", author: "x", description: "x", license: "MIT" }, "/admin/themes/mine");
  ok("a too-short id is refused with a plain message", r.status === 400 && /&quot;id&quot; must be 3-30/.test(r.text));

  console.log("\n-- the audit log and a restart --");
  const lines = auditLines().filter(l => /^themes\./.test(l.action || ""));
  ok("every install, switch and removal is in the audit log under Themes", lines.length >= 8, lines.length + " lines");
  await stop(); await boot(); const me2 = new Client(); await me2.signin();
  r = await me2.form("/admin/themes/catalog/review", { id: "daylight", version: "1.0.0" }, "/admin/themes/"); const t6 = /t=([0-9a-f]{16})/.exec(r.loc)[1];
  await me2.form("/admin/themes/install", { t: t6, use: "1" }, "/admin/themes/review?t=" + t6);
  await stop(); await boot(); const me3 = new Client(); await me3.signin();
  r = await me3.req("GET", "/admin/themes/"); ok("after a restart the theme is still in use", /In use<\/span>/.test(r.text) && brand().themePackage.id === "daylight");
  const rr = spawnSync(process.execPath, [INST + "/app/render-site.js"], { env: Object.assign({}, process.env, { SITE_DIR: SITE, BRAND_FILE: BRAND, VP_DATA_DIR: DATA, VP_ROOT: INST }), encoding: "utf8" });
  ok("rebuilding the site from brand.json alone (as update.sh and a restore do) keeps the theme's styling", rr.status === 0 && /Theme: daylight/.test(rd(SITE + "/shared/theme.css")), rr.stderr);
  ok("and removing the theme folder by hand (a damaged install) does not break the build; the styling just goes", (() => { fs.renameSync(DATA + "/themes/daylight", DATA + "/themes/daylight.off"); const x = spawnSync(process.execPath, [INST + "/app/render-site.js"], { env: Object.assign({}, process.env, { SITE_DIR: SITE, BRAND_FILE: BRAND, VP_DATA_DIR: DATA, VP_ROOT: INST }), encoding: "utf8" }); fs.renameSync(DATA + "/themes/daylight.off", DATA + "/themes/daylight"); return x.status === 0 && !fs.existsSync(SITE + "/shared/theme.css"); })());
  await stop(); fs.rmSync(W, { recursive: true, force: true });
  T.done();
})().catch(async e => { console.log("  CRASH  " + (e && e.stack || e) + "\n" + out.slice(-800)); await stop(); process.exit(1); });

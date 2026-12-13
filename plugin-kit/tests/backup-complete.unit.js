// Complete backups: brand.json is inside every backup and comes back, the site is re-rendered by the restore itself, plugin private files are an
// explicit option with a size warning, a bad brand.json stops the restore before anything changes, and a fresh install gets the same site back.
//   node plugin-kit/tests/backup-complete.unit.js
const fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto"), zlib = require("zlib");
const { load, makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", "..");
const T = makeCounter(), ok = T.ok, H = load();
const untar = require(path.join(ROOT, "app", "untar.js")), pack = require(path.join(ROOT, "app", "targz.js")), brandcheck = require(path.join(ROOT, "app", "brandcheck.js"));
const W = fs.mkdtempSync(path.join(os.tmpdir(), "vp-bkc-")), j = (...p) => path.join(W, ...p);
const put = (f, d) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, d); };
const rd = f => fs.readFileSync(f, "utf8");
const tree = d => { const o = {}; const w = (x, rel) => { for (const e of fs.readdirSync(x, { withFileTypes: true })) { const f = path.join(x, e.name), r = rel ? rel + "/" + e.name : e.name; if (e.isDirectory()) w(f, r); else { let b = fs.readFileSync(f); if (/\.json$/.test(e.name)) b = Buffer.from(b.toString("utf8").replace(/(\d{2}:\d{2}:\d{2})\.\d{3}Z/g, "$1Z")); o[r] = crypto.createHash("sha256").update(b).digest("hex"); } } }; if (fs.existsSync(d)) w(d, ""); return o; };   // a tar archive stores times to the second, so "updated" dates in the lists are compared to the second
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const diff = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k]).slice(0, 6).join(", ");
const FILES = ["backup.js", "untar.js", "targz.js", "safepath.js", "brandfile.js", "brandcheck.js", "render-site.js", "ui.js", "brand.js", "sectionlist.js"];

/* An "install" is a folder like /var/www/vibepress: app/ (the files backup.js needs), templates/, site/, brand.json, backups/. */
const install = (name, brand) => {
  const d = j(name); fs.mkdirSync(d + "/app/data", { recursive: true }); fs.mkdirSync(d + "/backups", { recursive: true });
  for (const f of FILES) fs.copyFileSync(path.join(ROOT, "app", f), d + "/app/" + f);
  fs.cpSync(path.join(ROOT, "templates"), d + "/templates", { recursive: true });
  fs.cpSync(path.join(ROOT, "templates", "static"), d + "/site", { recursive: true });
  put(d + "/brand.json", typeof brand === "string" ? brand : JSON.stringify(brand, null, 2));
  return d;
};
const envFor = d => { Object.assign(process.env, { SITE_DIR: d + "/site", BRAND_FILE: d + "/brand.json", TEMPLATES_DIR: d + "/templates", BACKUP_DIR: d + "/backups", SITE_URL: "https://example.test", VP_DATA_DIR: d + "/app/data" }); delete process.env.VP_ROOT; };
const mod = d => { envFor(d); delete require.cache[require.resolve(d + "/app/backup.js")]; return require(d + "/app/backup.js")({ page: (t, b) => b, h1: t => t, esc: String, hidden: () => "", verifyCsrf: (q, s, n) => n() }); };
const render = async d => { envFor(d); const bf = require(d + "/app/brandfile.js"); const r = await bf.render(); const i = await bf.buildIndex(); return r.ok && i.ok ? "" : JSON.stringify([r, i]); };

const BRAND_A = { name: "Original Site Name", tagline: "A look worth keeping", domain: "example.test",
  colors: { bg: "#101820", ink: "#fefefe", red: "#ff3366", scheme: "dark" }, font: { family: "Nunito", import: "https://fonts.googleapis.com/css2?family=Nunito:wght@400;700&display=swap" },
  nav: [{ label: "Hello", href: "/hello/" }, { label: "Games", href: "/games/" }], footer: { groups: [{ title: "Find us", links: [{ label: "Hello", href: "/hello/" }] }] },
  layout: { width: "wide", cards: "list", footer: "centered" }, sections: { games: { title: "Play Time", intro: "Pick something and play." } },
  home: { title: "Welcome home", description: "Custom home page", cards: [{ title: "Play Time", href: "/games/", image: "/shared/img/games.webp" }] } };

(async () => {
  console.log("\n-- the shipped brand files pass the shared brand check --");
  for (const f of ["config/brand.example.json", "editions/tiedyesasquatch/brand.json"]) { const t = rd(path.join(ROOT, f)); const v = brandcheck.validate(JSON.parse(t), t.length); ok(f + " has no errors or warnings", !v.errors.length && !v.warnings.length, JSON.stringify(v)); }
  ok("render-site.js uses the same address and colour checks", /require\("\.\/brandcheck"\)/.test(rd(path.join(ROOT, "app", "render-site.js"))));
  const bad = [["a list", "[1]"], ["quotes in an address", { nav: [{ label: "x", href: '/a" onclick="x' }] }], ["a javascript: address", { logo: "javascript:alert(1)" }], ["a name that is not text", { name: { a: 1 } }], ["an address that is not text", { home: { cards: [{ title: "x", href: ["/a"] }] } }]];
  bad.forEach(([n, v]) => { const o = typeof v === "string" ? JSON.parse(v) : v; ok("validate refuses " + n, brandcheck.validate(o, 100).errors.length > 0); });
  ok("validate only warns about a colour that is not a hex colour", (v => !v.errors.length && v.warnings.length === 1)(brandcheck.validate({ colors: { bg: "red" } }, 10)));

  console.log("\n-- original install: custom look, content and plugin files --");
  const A = install("A", BRAND_A);
  put(A + "/site/uploads/section-0123456789ab.png", Buffer.from([137, 80, 78, 71, 1, 2, 3])); put(A + "/site/games/blocks/index.html", "<h1>Blocks</h1>"); put(A + "/site/hello/index.html", "<p>hello</p>");
  put(A + "/app/data/posts/first.json", '{"title":"First","body":"hi"}'); put(A + "/app/data/links.json", '[{"slug":"a"}]'); put(A + "/app/data/plugin-data/guestbook.json", '{"k":1}'); put(A + "/app/data/plugins/guestbook/code/plugin.json", '{"id":"guestbook"}'); put(A + "/app/data/admin.json", "SECRET"); put(A + "/app/data/plugin-staging/x.vpplugin", "staging");
  const pfBytes = Buffer.alloc(300000); for (let i = 0; i < pfBytes.length; i++) pfBytes[i] = (i * 17 + 3) & 255;
  put(A + "/app/data/plugin-files/shop/0123456789ab", pfBytes);
  const rA = await render(A); ok("the original install renders with its custom look", !rA, rA);
  const mtimeA = Math.floor(fs.statSync(A + "/site/games/blocks/index.html").mtimeMs / 1000), siteA = tree(A + "/site"), dataA = tree(A + "/app/data"), brandA = rd(A + "/brand.json");
  ok("the custom look shows in the built pages", /--bg:#101820/.test(rd(A + "/site/shared/tds.css")) && /Original Site Name/.test(rd(A + "/site/index.html")) && /Play Time/.test(rd(A + "/site/games/index.html") + rd(A + "/site/index.html")));
  const mA = mod(A);
  const nData = await mA._make("data", false), nFull = await mA._make("full", false), nFullP = await mA._make("full", false, "tds", { pfiles: true }), nEv = await mA._make("everything", true);
  const listing = async n => { const o = j("ls-" + n); await untar(A + "/backups/" + n, o); return o; };
  const lData = await listing(nData), lFull = await listing(nFull), lFullP = await listing(nFullP);
  console.log("\n-- what is inside each kind --");
  ok("a data backup holds brand.json (byte for byte) and the data", rd(lData + "/brand.json") === brandA && fs.existsSync(lData + "/data/posts/first.json") && fs.existsSync(lData + "/data/plugin-data/guestbook.json") && fs.existsSync(lData + "/data/plugins/guestbook/code/plugin.json"));
  ok("a data backup holds no site folder, no login file, no staging and no plugin private files", !fs.existsSync(lData + "/site") && !fs.existsSync(lData + "/data/admin.json") && !fs.existsSync(lData + "/data/plugin-staging") && !fs.existsSync(lData + "/data/plugin-files"));
  ok("an entire-site backup holds brand.json, the site with uploads, and still no plugin private files", rd(lFull + "/brand.json") === brandA && fs.existsSync(lFull + "/site/uploads/section-0123456789ab.png") && !fs.existsSync(lFull + "/data/plugin-files"));
  ok("with the option, plugin private files are inside, byte for byte, and the name says so", /-pfiles-/.test(nFullP) && fs.readFileSync(lFullP + "/data/plugin-files/shop/0123456789ab").equals(pfBytes) && !/-pfiles-/.test(nFull));
  ok("brand.json is the first entry of the archive", (raw => raw.subarray(0, 100).toString("utf8").replace(/\0.*$/s, "") === "brand.json")(zlib.gunzipSync(fs.readFileSync(A + "/backups/" + nData))));
  const pageA = (await H.call(mA.admin, "GET", "/")).body;
  ok("the Backup page lists what each kind holds and what is never inside", ["What is inside each kind", "Data only", "Entire site", "Everything", "brand.json", "Never inside any backup", ".env", "HTTPS certificates", "Plugin private files", "only if you choose it below", "App download files"].every(s => pageA.includes(s)), pageA.slice(0, 200));
  ok("each saved backup says what it contains", pageA.includes(nData) && /look \(brand\.json\) \+ data \+ site files \+ plugin private files/.test(pageA) && /look \(brand\.json\) \+ data \+ site files \+ app downloads \+ admin login file/.test(pageA));
  ok("the Backup page offers plugin private files as a separate choice and shows their size", /name="pfiles"/.test(pageA) && /Plugin private files use <strong>0\.3 MB<\/strong>/.test(pageA));
  process.env.BACKUP_PFILES_WARN_MB = "0.1"; const mW = mod(A); const pageW = (await H.call(mW.admin, "GET", "/")).body;
  ok("above the warning size the page shows a warning about size, disk space and time", /class="err">Plugin private files use[^<]*<strong>0\.3 MB<\/strong>[^<]*That is large/.test(pageW) && /free disk space/.test(pageW), pageW.slice(pageW.indexOf("Plugin private files use") - 40, pageW.indexOf("Plugin private files use") + 300));
  process.env.BACKUP_UPLOAD_MAX_MB = "0.3"; const mU = mod(A); ok("and says when a backup would be too big for the upload form", /too large for the upload form/.test((await H.call(mU.admin, "GET", "/")).body)); delete process.env.BACKUP_UPLOAD_MAX_MB; delete process.env.BACKUP_PFILES_WARN_MB;
  const real = fs.statfsSync; fs.statfsSync = () => ({ bavail: 1, bsize: 1 }); let msg = ""; const before = fs.readdirSync(A + "/backups").length;
  try { await mA._make("data", false, "tds", { pfiles: true }); } catch (e) { msg = e.message; } finally { fs.statfsSync = real; }
  ok("not enough free disk space stops a plugin-files backup with a clear message and leaves nothing behind", /Not enough free disk space/.test(msg) && fs.readdirSync(A + "/backups").length === before, msg);
  const old = A + "/backups/tds-data-20200101-0000.tar.gz"; await pack(old, [{ dir: A + "/app/data/posts", prefix: "data/posts" }]);
  ok("a backup made before this version is labelled as having no brand.json", /tds-data-20200101-0000\.tar\.gz<\/strong>[^]*?no brand\.json \(made before 0\.7\.4\)/.test((await H.call(mA.admin, "GET", "/")).body));

  console.log("\n-- back up, wipe, restore on a fresh install, same site --");
  const keep = j("kept"); fs.mkdirSync(keep); for (const n of [nData, nFull, nFullP, nEv]) fs.copyFileSync(A + "/backups/" + n, keep + "/" + n); fs.copyFileSync(old, keep + "/old.tar.gz");
  fs.rmSync(A, { recursive: true, force: true });
  ok("the original install is gone", !fs.existsSync(A));
  const B = install("B", JSON.parse(rd(path.join(ROOT, "config", "brand.example.json"))));
  ok("a fresh install renders its own default look", !(await render(B)) && /VibePress/.test(rd(B + "/site/index.html")) && !/Original Site Name/.test(rd(B + "/site/index.html")));
  const mB = mod(B); const infoB = await mB._restore(keep + "/" + nFullP);
  ok("restore reports the look restored, the pages rebuilt and the plugin files restored", infoB.brand === "restored" && infoB.render.ok && infoB.index.ok && infoB.pfiles, JSON.stringify(infoB));
  ok("brand.json is back byte for byte", rd(B + "/brand.json") === brandA);
  ok("files keep the modification time they had (to the second), so the \"updated\" dates in the section lists survive", Math.floor(fs.statSync(B + "/site/games/blocks/index.html").mtimeMs / 1000) === mtimeA, Math.floor(fs.statSync(B + "/site/games/blocks/index.html").mtimeMs / 1000) + " vs " + mtimeA);
  const siteB = tree(B + "/site"); ok("the site folder is the same as the original, file for file", same(siteA, siteB), diff(siteA, siteB));
  const dataB = tree(B + "/app/data"), expectData = Object.assign({}, dataA); delete expectData["admin.json"]; delete expectData["plugin-staging/x.vpplugin"];
  ok("the data and the plugin private files are the same as the original (without the login and staging files)", same(expectData, dataB), diff(expectData, dataB));
  ok("plugin private files are owner-only again", (fs.statSync(B + "/app/data/plugin-files/shop/0123456789ab").mode & 0o077) === 0 && (fs.statSync(B + "/app/data/plugin-files/shop").mode & 0o077) === 0);
  ok("a safety copy was made first", fs.readdirSync(B + "/backups").some(n => n.startsWith("prerestore-")));

  console.log("\n-- the site is re-rendered by the restore itself (data-only backup, nothing else done) --");
  const C = install("C", JSON.parse(rd(path.join(ROOT, "config", "brand.example.json")))); await render(C); const mC = mod(C);
  ok("before the restore the fresh install has the default look", !/#101820/.test(rd(C + "/site/shared/tds.css")));
  const infoC = await mC._restore(keep + "/" + nData);
  ok("after restoring a data-only backup the built pages show the restored look", infoC.render.ok && /--bg:#101820/.test(rd(C + "/site/shared/tds.css")) && /Original Site Name/.test(rd(C + "/site/index.html")) && /Hello/.test(rd(C + "/site/shared/tds.js")));
  const same4 = ["shared/tds.css", "shared/tds.js", "index.html", "404.html"].filter(f => tree(C + "/site")[f] !== siteA[f]);
  ok("and they are identical to the original's built pages", !same4.length, same4.join(", "));
  ok("a data-only restore does not bring plugin private files or the login file", !fs.existsSync(C + "/app/data/plugin-files") && !fs.existsSync(C + "/app/data/admin.json"));
  const D = install("D", JSON.parse(rd(path.join(ROOT, "config", "brand.example.json")))); await render(D); const mD = mod(D);
  await mD._restore(keep + "/" + nFull);
  ok("restoring the entire-site backup (no plugin files) leaves the plugin file folder empty", !fs.existsSync(D + "/app/data/plugin-files") && same(siteA, tree(D + "/site")), diff(siteA, tree(D + "/site")));

  console.log("\n-- the restored page tells what happened --");
  let html = ""; const res = { send(b) { html = b; }, on() {} };
  mB._done({}, res, infoB);
  ok("it says the look was restored, the pages rebuilt and plugin files restored", /look<\/code>|brand\.json<\/code>\) was restored/.test(html) && /pages were rebuilt/.test(html) && /Plugin private files were restored/.test(html), html);
  html = ""; mB._done({}, res, { brand: "kept", render: { ok: false, message: "no templates" }, index: { ok: false, message: "" }, warnings: ["colors.bg is not a hex colour and will be ignored"] });
  ok("a backup without brand.json, a failed rebuild and ignored settings are each reported plainly", /no <code>brand\.json<\/code>/.test(html) && /could <strong>not<\/strong> be rebuilt/.test(html) && /node render-site\.js/.test(html) && /ignored by the site/.test(html), html);

  console.log("\n-- an older backup without brand.json --");
  const E = install("E", { name: "Keep me", colors: { bg: "#123456" } }); await render(E); const mE = mod(E), brandE = rd(E + "/brand.json");
  const infoE = await mE._restore(keep + "/old.tar.gz");
  ok("the current look is kept and the pages are still rebuilt", infoE.brand === "kept" && rd(E + "/brand.json") === brandE && infoE.render.ok && /--bg:#123456/.test(rd(E + "/site/shared/tds.css")), JSON.stringify(infoE));
  ok("its posts are restored as before", fs.existsSync(E + "/app/data/posts/first.json"));

  console.log("\n-- a bad brand.json stops the restore before anything changes --");
  const F = install("F", { name: "Untouched", colors: { bg: "#abcdef" } }); await render(F); const mF = mod(F); put(F + "/app/data/links.json", "ORIGINAL"); put(F + "/site/marker.txt", "ORIGINAL");
  const snapF = () => JSON.stringify([tree(F + "/site"), tree(F + "/app/data"), rd(F + "/brand.json"), fs.readdirSync(F + "/backups")]);
  const refuse = async (label, brandText, re, dirMode) => {
    const src = j("bad-" + label); put(src + "/brand.json", brandText); put(src + "/links.json", "FROM BACKUP"); put(src + "/site/marker.txt", "FROM BACKUP");
    const file = j("bad-" + label + ".tar.gz"); await pack(file, [{ file: src + "/brand.json", name: "brand.json" }, { file: src + "/links.json", name: "data/links.json" }, { dir: src + "/site", prefix: "site" }]);
    const s0 = snapF(); let m = ""; try { await mF._restore(file); } catch (e) { m = e.message; }
    ok(label + ": refused, and nothing changed (no safety copy, no overwritten file)", re.test(m) && /Nothing was changed|nothing was changed/.test(m) && snapF() === s0, m || "no error");
  };
  await refuse("damaged-json", "{ not json", /damaged/);
  await refuse("a-list", "[1,2]", /JSON object/);
  await refuse("unsafe-address", JSON.stringify({ name: "x", nav: [{ label: "a", href: '/x" onmouseover="alert(1)' }] }), /not a safe address/);
  await refuse("javascript-link", JSON.stringify({ name: "x", logo: "javascript:alert(1)" }), /not a safe address/);
  await refuse("too-big", JSON.stringify({ name: "x", pad: "y".repeat(600 * 1024) }), /too large|larger than/);
  ok("the current look is still the one that was there", rd(F + "/brand.json").includes("Untouched") && rd(F + "/app/data/links.json") === "ORIGINAL");
  const warnSrc = j("warn"); put(warnSrc + "/brand.json", JSON.stringify({ name: "Warned", colors: { bg: "red" } })); const warnFile = j("warn.tar.gz"); await pack(warnFile, [{ file: warnSrc + "/brand.json", name: "brand.json" }]);
  const infoW = await mF._restore(warnFile);
  ok("a colour the renderer ignores is restored but reported as a warning", infoW.brand === "restored" && infoW.warnings.some(w => /colors\.bg/.test(w)) && rd(F + "/brand.json").includes("Warned"), JSON.stringify(infoW));
  ok("the previous brand.json is kept as brand.json.prev so the restore can be undone", rd(F + "/brand.json.prev").includes("Untouched"));

  console.log("\n-- the automatic daily backup and the docs --");
  const src = fs.readFileSync(path.join(ROOT, "app", "backup.js"), "utf8");
  ok("the daily automatic backup never includes plugin private files", /make\("data", false, "auto"\)/.test(src));
  ok("backup.js still does not use tar", !/spawn|"tar"|child_process/.test(src));
  ok("README and FEATURES describe the complete backup", /brand\.json/.test(rd(path.join(ROOT, "README.md")).split("## Handy commands")[0]) && /brand\.json/.test(rd(path.join(ROOT, "docs", "FEATURES.md"))));
  fs.rmSync(W, { recursive: true, force: true });
  const code = T.done(); H.cleanup(); process.exit(code);
})().catch(e => { console.log("CRASH " + e.stack); process.exit(1); });

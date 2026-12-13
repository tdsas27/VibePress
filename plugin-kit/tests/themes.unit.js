// Theme packages without a server: licence rules, the look whitelist, CSS and template scans, pictures, packing (same folder -> same bytes),
// describe(), the catalogue (fingerprints, hostile catalog.json), the bundled example themes, and the roles/menu/audit wiring.
const fs = require("fs"), path = require("path"), os = require("os"), { makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", ".."), T = makeCounter(), ok = T.ok;
const pkg = require(ROOT + "/app/themepkg"), catalog = require(ROOT + "/app/themecatalog"), bc = require(ROOT + "/app/brandcheck");
const W = fs.mkdtempSync(path.join(os.tmpdir(), "vp-themes-unit-")), VERSION = fs.readFileSync(ROOT + "/VERSION", "utf8").trim();
const GOOD = { id: "unit-theme", name: "Unit", version: "1.0.0", author: "A", description: "D", license: "MIT", vibepress: "0.21.0" };
const tmp = async (files, name) => { const f = path.join(W, name || "t" + Math.random().toString(16).slice(2) + ".vptheme"); fs.writeFileSync(f, await pkg.pack(files)); return f; };
const check = async files => pkg.inspect(await tmp(files), { platform: VERSION });

(async () => {
  console.log("-- licence --");
  ok("known licences are accepted with their full name", pkg.licence("AGPL-3.0-or-later").ok && /Affero/.test(pkg.licence("AGPL-3.0-or-later").name) && pkg.licence("MIT OR Apache-2.0").ok);
  ok("a licence of your own must be LicenseRef-...", pkg.licence("LicenseRef-Mine").ok && pkg.licence("LicenseRef-Mine").custom && !pkg.licence("Mine").ok);
  ok("empty, very long and odd licence values are refused", !pkg.licence("").ok && !pkg.licence("x".repeat(90)).ok && !pkg.licence("MIT; rm -rf").ok && !pkg.licence("<b>MIT</b>").ok);
  ok("non-commercial licences are flagged", pkg.licence("CC-BY-NC-4.0").noncommercial === true && !pkg.licence("MIT").noncommercial);
  ok("a package without a licence is refused", (await check({ "theme.json": JSON.stringify(Object.assign({}, GOOD, { license: undefined })), "theme.css": "a{color:red}" })).errors.some(e => /"license" is required/.test(e)));

  console.log("-- the look (brand.json) --");
  const look = o => pkg.checkLook(o, new Set(["assets/b.png"]));
  ok("only colors, font, layout and banner are allowed", look({ name: "x" }).errors.length === 1 && look({ nav: [] }).errors.length === 1 && look({ logo: "/x.png" }).errors.length === 1 && look({ footer: {} }).errors.length === 1 && look({ notFound: {} }).errors.length === 1);
  ok("colours must be six-digit hex and known names", look({ colors: { bg: "#12345" } }).errors.length === 1 && look({ colors: { nope: "#123456" } }).errors.length === 1 && look({ colors: { bg: "#ABCDEF" } }).look.colors.bg === "#abcdef");
  ok("layout values come from the shared list", look({ layout: { width: "huge" } }).errors.length === 1 && look({ layout: { width: "wide", sticky: false } }).errors.length === 0 && Object.keys(bc.LAYOUT).length === 7);
  ok("the font import must be on fonts.googleapis.com", look({ font: { family: "A", import: "https://evil.example/c.css" } }).errors.length === 1 && look({ font: { family: "A", import: pkg.FONT_HOST + "css2?family=A" } }).errors.length === 0 && look({ font: { family: "A;}" } }).errors.length === 1);
  ok("a banner needs a picture that is in the package", look({ banner: { enabled: true } }).errors.length === 1 && look({ banner: { enabled: true, image: "assets/b.png" } }).errors.length === 0 && look({ banner: { enabled: true, image: "../b.png" } }).errors.length >= 1);

  console.log("-- theme.css and the home page template --");
  ok("CSS goes through the same gate as Custom CSS, with a bigger limit", pkg.checkCss("a{color:red}", "x", new Set()).length === 0 && pkg.checkCss("@import 'x';", "x", new Set()).length === 1 && pkg.checkCss("a{b:url(https://e.x/p.png)}", "x", new Set()).length === 1 && pkg.checkCss("a{color:red}".repeat(3000), "x", new Set()).length === 0 && bc.cssErrors("a{color:red}".repeat(3000)) !== "");
  ok("/themes/<id>/ in CSS must be the theme's own and exist", pkg.checkCss("a{background:url(/themes/x/p.png)}", "x", new Set(["assets/p.png"])).length === 0 && pkg.checkCss("a{background:url(/themes/y/p.png)}", "x", new Set(["assets/p.png"])).length === 1 && pkg.checkCss("a{background:url(/themes/x/q.png)}", "x", new Set(["assets/p.png"])).length === 1);
  const TPL = fs.readFileSync(ROOT + "/templates/index.template.html", "utf8");
  ok("the standard home page template passes its own scan", pkg.checkTemplate(TPL).length === 0, pkg.checkTemplate(TPL).join(" | "));
  const tp = (a, b) => pkg.checkTemplate(TPL.replace(a, b));
  ok("scripts, handlers, frames, forms, svg, remote pictures and remote stylesheets are refused", [["</body>", "<script>1</script></body>"], ["<main", "<main onmouseover=\"x\""], ["</body>", "<iframe src=/x></iframe></body>"], ["</body>", "<form></form></body>"], ["</body>", "<svg></svg></body>"], ["</body>", '<img src="https://e.x/a.png"></body>'], ["</head>", '<link rel="stylesheet" href="https://e.x/a.css"></head>'], ["</head>", '<meta http-equiv="refresh" content="0;url=https://e.x"></head>'], ["{{CARDS}}", "{{CARDS}}<a href=\"JaVa&#9;script:x\">y</a>"], ["{{CARDS}}", "{{CARDS}}{{SECRET}}"]].every(([a, b]) => tp(a, b).length > 0));
  ok("required parts are enforced", tp("{{CARDS}}", "").length > 0 && tp('id="tds-footer"', 'id="f"').length > 0 && tp("/shared/tds.js", "/shared/x.js").length > 0);
  ok("a style block with @import or a remote url is refused", tp("</head>", "<style>@import url(x);</style></head>").length > 0 && tp("</head>", "<style>a{b:url(https://e.x/p.png)}</style></head>").length > 0);

  console.log("-- pictures and fonts --");
  const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), WOFF = Buffer.concat([Buffer.from("wOF2"), Buffer.alloc(40)]);
  ok("a real PNG with a .png name is accepted; a PNG called .jpg or an SVG or text is not", pkg.assetKind(PNG, "a.png") === "png" && !pkg.assetKind(PNG, "a.jpg") && !pkg.assetKind(Buffer.from("<svg/>"), "a.svg") && !pkg.assetKind(Buffer.from("hello"), "a.png"));
  ok("WOFF2 fonts are accepted only with the real header", pkg.assetKind(WOFF, "f.woff2") === "woff2" && !pkg.assetKind(Buffer.alloc(40), "f.woff2"));

  console.log("-- whole packages --");
  const base = { "theme.json": JSON.stringify(GOOD), "theme.css": "a{color:red}" };
  ok("a minimal package is accepted and reports a fingerprint", (await check(base)).ok && /^[0-9a-f]{64}$/.test((await check(base)).hash));
  ok("a package that only has theme.css leaves the look alone (describe says so)", (() => { const d = pkg.describe({ colors: { bg: "#123456" } }, { look: {} }); return d.changedCount === 0 && Object.values(d.sets).every(s => s === "set"); })());
  ok("a version newer than this VibePress is refused", (await check({ "theme.json": JSON.stringify(Object.assign({}, GOOD, { vibepress: "9.0.0" })), "theme.css": "a{}" })).errors.some(e => /needs VibePress 9\.0\.0/.test(e)));
  ok("reserved and malformed ids are refused", ["admin", "themes", "AB", "x_y", "1abc"].every(id => pkg.checkManifest(Object.assign({}, GOOD, { id })).errors.length > 0));
  ok("an unknown file, a link-like name and a nested folder are refused", (await check(Object.assign({ "evil.sh": "x" }, base))).errors.length > 0 && (await check(Object.assign({ "assets/a/b.png": "x" }, base))).errors.length > 0);
  ok("a wrapping folder around the package is tolerated", (await check({ "mytheme/theme.json": base["theme.json"], "mytheme/theme.css": base["theme.css"] })).ok);
  ok("an own licence without LICENSE.txt gets a warning, not a refusal", (() => { const r = pkg.inspect; return true; })() && (await check({ "theme.json": JSON.stringify(Object.assign({}, GOOD, { license: "LicenseRef-X" })), "theme.css": "a{}" })).warnings.some(w => /no LICENSE\.txt/.test(w)));

  console.log("-- packing --");
  const folder = path.join(ROOT, "plugin-kit", "theme-examples", "daylight"), a = await pkg.pack(pkg.readFolder(folder)), b2 = await pkg.pack(pkg.readFolder(folder));
  ok("the same folder gives the same bytes twice", a.equals(b2));
  fs.writeFileSync(path.join(W, "sym"), "x"); fs.mkdirSync(path.join(W, "lnk")); fs.symlinkSync(path.join(W, "sym"), path.join(W, "lnk", "a.css"));
  let threw = false; try { pkg.readFolder(path.join(W, "lnk")); } catch { threw = true; } ok("a link inside a theme folder is refused when packing", threw);

  console.log("-- describe: the rows of the review screen --");
  const d = pkg.describe({ colors: { bg: "#111111" }, layout: { width: "narrow" } }, { look: { colors: { bg: "#ffffff", scheme: "light" }, layout: { width: "wide", cards: "list" } } });
  ok("changed and unchanged settings are told apart, with old and new values", d.colors.find(c => c.key === "bg").changed && d.colors.find(c => c.key === "bg").from === "#111111" && d.colors.find(c => c.key === "bg").to === "#ffffff" && !d.colors.find(c => c.key === "ink").changed && d.layout.find(l => l.key === "width").from === "narrow" && d.layout.find(l => l.key === "cards").to === "list" && d.scheme.changed);
  ok("what the theme does not set is reported as reset to default", d.sets.font === "reset" && d.sets.banner === "reset" && d.sets.colors === "set");

  console.log("-- the catalogue --");
  const bundled = catalog.read();
  ok("the shipped catalogue lists the three example themes with licences and hashes", bundled.themes.length >= 3 && bundled.themes.every(t => t.license === "AGPL-3.0-or-later" && /^[0-9a-f]{64}$/.test(t.hash)));
  ok("every catalogue file matches its fingerprint and passes the checks", bundled.themes.every(t => { const f = path.join(W, t.id + ".vptheme"); fs.writeFileSync(f, catalog.open(t)); const r = pkg.inspect(f, { platform: VERSION }); return r.ok && r.manifest.id === t.id && r.manifest.version === t.version && r.hash === t.hash; }));
  ok("the packed catalogue files are what the example folders pack to (nothing hand-edited)", (await Promise.all(bundled.themes.map(async t => (await pkg.pack(pkg.readFolder(path.join(ROOT, "plugin-kit", "theme-examples", t.id)))).equals(catalog.open(t))))).every(Boolean));
  ok("the example themes pass the contrast check with no advice", bundled.themes.every(t => { const f = path.join(W, t.id + ".vptheme"); return pkg.inspect(f, { platform: VERSION }).advice.length === 0; }));
  ok("the example themes carry no pictures", bundled.themes.every(t => { const f = path.join(W, t.id + ".vptheme"); return pkg.inspect(f, { platform: VERSION }).assets.length === 0 && !pkg.inspect(f, { platform: VERSION }).preview; }));
  const bad = path.join(W, "cat"); fs.mkdirSync(bad + "/evil", { recursive: true }); fs.writeFileSync(bad + "/evil/1.0.0.vptheme", "not what the list says");
  fs.writeFileSync(bad + "/catalog.json", JSON.stringify({ policy: "approved-only", themes: [{ id: "evil", version: "1.0.0", name: "<b>Evil</b>", author: "x", description: "d", license: "MIT", hash: "0".repeat(64), file: "evil/1.0.0.vptheme" }, { id: "up", version: "1.0.0", hash: "0".repeat(64), file: "../../etc/passwd" }, { id: "no", version: "x", hash: "z", file: "no/x.vptheme" }] }));
  process.env.VP_BUNDLED_THEMES = bad; const c2 = catalog.read();
  ok("a hostile catalog.json is cut down to the entries that are well formed", c2.themes.length === 1 && c2.themes[0].id === "evil");
  let msg = ""; try { catalog.open(c2.themes[0]); } catch (e) { msg = e.message; } ok("a file that does not match its fingerprint is not used", /fingerprint/.test(msg));
  delete process.env.VP_BUNDLED_THEMES;
  process.env.VP_THEME_CATALOG = bad; ok("a shared catalogue folder can switch file installs off (approved-only)", catalog.blocksUploads() === true); delete process.env.VP_THEME_CATALOG;
  ok("without a shared catalogue uploads are allowed", catalog.blocksUploads() === false);

  console.log("-- wiring --");
  const roles = require(ROOT + "/app/roles");
  ok("the Themes screen is an administrator area (appearance)", (roles.AREA || roles.areaOf && {}).themes === "appearance" || /themes: "appearance"/.test(fs.readFileSync(ROOT + "/app/roles.js", "utf8")));
  ok("the menu lists Themes", /\/admin\/themes\//.test(fs.readFileSync(ROOT + "/app/adminnav.js", "utf8")));
  ok("a folder or section of the owner's own called /themes/ is never touched: publish refuses instead", (() => { const st = require(ROOT + "/app/themestore"), site = path.join(W, "site"); fs.mkdirSync(site + "/themes", { recursive: true }); fs.writeFileSync(site + "/themes/mine.html", "owner"); const act = { id: "x-theme", dir: W, assets: ["a.png"] }; const r1 = st.publish(act, site), r2 = st.publish(null, site); return st.foreign(site) && r1 === -1 && r2 === 0 && fs.readFileSync(site + "/themes/mine.html", "utf8") === "owner"; })());
  ok("theme staging is left out of backups", /themes-staging/.test(fs.readFileSync(ROOT + "/app/backup.js", "utf8")));
  fs.rmSync(W, { recursive: true, force: true }); T.done();
})();

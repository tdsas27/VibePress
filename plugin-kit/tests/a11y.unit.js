// Accessibility (0.18.0), the fast checks that need no browser: the contrast engine (palette and custom CSS), the custom-CSS safety rules, the built-in themes,
// the admin menu list (every screen once, roles respected, current page found), and the shipped page shells (skip link, main landmark, focus and motion CSS).
// The real-browser checks (keyboard, labels on every admin screen, contrast of drawn text) are in a11y.e2e.js.
//   node plugin-kit/tests/a11y.unit.js
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const { load, makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", ".."), APP = path.join(ROOT, "app"), TPL = path.join(ROOT, "templates"), T = makeCounter(), ok = T.ok, H = load();
const C = require(path.join(APP, "contrast.js")), BC = require(path.join(APP, "brandcheck.js")), nav = require(path.join(APP, "adminnav.js")), roles = require(path.join(APP, "roles.js"));
const rd = f => fs.readFileSync(f, "utf8");
(async () => {
  // ---- contrast engine
  const near = (a, b) => Math.abs(a - b) < 0.05;
  ok("black on white is 21:1", near(C.ratio("#000", "#fff"), 21));
  ok("the WCAG example #777 on white is 4.48 (just under 4.5)", near(C.ratio("#777777", "#ffffff"), 4.48));
  ok("colours parse in hex, rgb, hsl and names", C.hex(C.parse("rgb(255 0 0)")) === "#ff0000" && C.hex(C.parse("hsl(120,100%,25%)")) === "#008000" && C.hex(C.parse("Navy")) === "#000080" && C.hex(C.parse("#0f08")) === "#00ff00");
  ok("things that are not plain colours are not guessed at", C.parse("linear-gradient(red,blue)") === null && C.parse("currentcolor") === null && C.parse("") === null);
  ok("var(--x) is resolved, with a fallback", C.hex(C.parse("var(--a)", { "--a": "#102030" })) === "#102030" && C.hex(C.parse("var(--nope, #fff)", {})) === "#ffffff");
  ok("see-through text is judged as it looks over its background", C.ratio("rgba(0,0,0,.2)", "#fff") < 2 && C.ratio("rgba(0,0,0,1)", "#fff") > 20);
  const good = { bg: "#ffffff", card: "#f4f4f4", ink: "#111111", muted: "#555555", line: "#cccccc", bar: "#ffffff", foot: "#f4f4f4", onaccent: "#ffffff", red: "#b00020", orange: "#a04000", yellow: "#7a5c00", green: "#1b6e2f", blue: "#0b57a4", purple: "#5b2db5" };
  ok("a good palette has no contrast warnings", C.paletteWarnings(good).length === 0, C.paletteWarnings(good).join(" | "));
  const bad = Object.assign({}, good, { muted: "#aaaaaa", blue: "#8cb4ff" });
  ok("soft text at 3.5 is now warned about (WCAG asks for 4.5 on normal text)", C.paletteWarnings(bad).some(m => /Soft text on the page/.test(m)));
  ok("pale links are warned about", C.paletteWarnings(bad).some(m => /Links/.test(m)));
  ok("every pair the stylesheet draws is covered (text, links, buttons, headings, focus ring, errors)", ["ink-bg", "muted-card", "link-bg", "on-purple", "head-green", "focus-bg", "err-bg", "field-bg"].every(id => C.pairs(good).some(p => p.id === id)));
  // the built-in themes
  const src = rd(path.join(TPL, "static", "shared", "admin-theme.js")), a = src.indexOf("  function hsl("), b = src.indexOf("  /* ---- applying to the form");
  const { generate, PRESETS } = new Function(src.slice(a, b) + "\nreturn { generate: generate, PRESETS: PRESETS };")();
  for (const p of PRESETS) { const w = C.paletteWarnings(p.colors || generate(p)); ok("built-in theme \"" + p.name + "\" passes every contrast check", w.length === 0, w.join(" | ")); }
  const bases = ["#ff0000", "#ffaa00", "#88cc00", "#00cc66", "#00cccc", "#1f8fff", "#7a3cff", "#ff33aa"];
  const rnd = bases.flatMap(base => ["dark", "light"].flatMap(mode => ["soft", "bold", "neon"].map(punch => generate({ mode, base, spread: "analogous", punch }))));
  ok("generated palettes (8 base colours x dark and light x 3 strengths) pass too", rnd.every(c => C.paletteWarnings(c).length === 0), rnd.map(c => C.paletteWarnings(c)[0]).filter(Boolean)[0]);

  // ---- custom CSS checks
  const pal = good;
  const q = css => C.checkCss(css, pal);
  ok("low-contrast text/background in custom CSS is found", q(".hero{color:#777;background:#808080}").length === 1);
  ok("a good pair is not flagged", q(".hero{color:#000;background:#fff}").length === 0);
  ok("large text needs only 3:1", q(".big{color:#767676;background:#fff;font-size:2rem}").length === 0 && q(".small{color:#999;background:#fff;font-size:1rem}").length === 1);
  ok("color alone is checked against the theme's page background", q(".note{color:#eeeeee}").length === 1 && q(".note{color:#111}").length === 0);
  ok("background alone is checked under the theme's text colour", q(".panel{background:#222222}").length === 1);
  ok("var() from the theme and from :root in the CSS is understood", q(".a{color:var(--muted);background:var(--card)}").length === 0 && q(":root{--soft:#cccccc}.a{color:var(--soft)}").length === 1);
  ok("rules inside @media are checked; @keyframes and @font-face are skipped", q("@media (min-width:40em){.a{color:#ddd;background:#fff}}").length === 1 && q("@keyframes x{from{color:#fff;background:#fff}}@font-face{font-family:x;src:url(/a.woff2)}").length === 0);
  ok("gradients and pictures are never guessed at", q(".a{color:#fff;background:linear-gradient(red,blue)}").length === 0 && q(".a{color:#fff;background:url(/x.png) #000}").length === 0);
  ok("comments and strings with braces do not confuse the reader", q("/* .a{color:#fff;background:#fff} */.b{content:\"}{\";color:#000;background:#fff}").length === 0);
  ok("removing the focus outline without a replacement is flagged", q("a:focus{outline:none}").some(x => x.kind === "focus") && !q("a:focus{outline:none;box-shadow:0 0 0 3px #000}").some(x => x.kind === "focus"));
  ok("hover and focus states are checked like any other", q(".a:hover{color:#fff;background:#eee}").length === 1);
  ok("garbage and empty input are survived", q("").length === 0 && q("{{{{").length === 0 && q(".a{color:}").length === 0 && q(null).length === 0);
  ok("an enormous stylesheet is capped, not slow", (() => { const t = Date.now(), r = q(".a{color:#fff;background:#fff}".repeat(20000)); return Date.now() - t < 3000 && r.length <= 60; })());

  // ---- custom CSS safety (saved in brand.json, written to its own file)
  ok("ordinary CSS is allowed", BC.cssErrors(".a{color:red}@media (min-width:40em){.b{margin:0}}") === "" && BC.cssErrors("") === "" && BC.cssErrors(undefined) === "");
  for (const [n, css] of [["@import", "@import url(https://evil.test/x.css);"], ["a backslash escape", ".a{color:\\72 ed}"], ["a < sign", ".a{content:\"</style>\"}"], ["a remote url()", ".a{background:url(https://evil.test/p.png)}"], ["a protocol-relative url()", ".a{background:url(//evil.test/p.png)}"], ["javascript:", ".a{background:url(javascript:alert(1))}"], ["expression()", ".a{width:expression(alert(1))}"], ["-moz-binding", ".a{-moz-binding:url(/x)}"], ["unbalanced braces", ".a{color:red"], ["a control character", ".a{color:red}\u0001"], ["too long", ".a{}" + " ".repeat(BC.CSS_MAX)], ["a non-text value", 42]])
    ok("custom CSS with " + n + " is refused", BC.cssErrors(css) !== "");
  ok("url() of a path on this site and of a small embedded picture is allowed", BC.cssErrors(".a{background:url(/uploads/p.webp)}") === "" && BC.cssErrors(".a{background:url(\"data:image/png;base64,iVBORw0KGgo=\")}") === "");
  ok("data: urls that are not pictures are refused", BC.cssErrors(".a{background:url(data:text/html;base64,PHNjcmlwdD4=)}") !== "");
  ok("brand.json validation applies the same rules (so a restore cannot smuggle CSS in)", BC.validate({ name: "x", customCss: "@import 'a';" }).errors.some(e => /customCss/.test(e)) || (BC.validate({ name: "x", customCss: "@import 'a';" }).ok === false));
  const site = path.join(H.tmp, "sitecss"); fs.mkdirSync(site, { recursive: true }); const bf = path.join(H.tmp, "brand-css.json");
  const run = css => { fs.writeFileSync(bf, JSON.stringify({ name: "Css Test", domain: "example.test", customCss: css })); execFileSync(process.execPath, [path.join(APP, "render-site.js")], { env: Object.assign({}, process.env, { SITE_DIR: site, BRAND_FILE: bf, TEMPLATES_DIR: TPL }), stdio: "ignore" }); };
  run(".a{color:#123456}");
  ok("custom CSS is written to its own file, never into tds.css (so admin pages never load it)", rd(path.join(site, "shared", "custom.css")).includes("#123456") && !rd(path.join(site, "shared", "tds.css")).includes("#123456"));
  ok("the header script loads it on public pages only", /"custom":\s*"\/shared\/custom\.css\?v=[0-9a-f]{8}"/.test(rd(path.join(site, "shared", "tds.js"))) && /TDS_BRAND\.custom && !document\.body\.hasAttribute\("data-admin"\)/.test(rd(path.join(site, "shared", "tds.js"))));
  run("@import url(https://evil.test/x.css);");
  ok("unsafe CSS that got into brand.json anyway is not served, and the old file is removed", !fs.existsSync(path.join(site, "shared", "custom.css")));
  run("");
  ok("with no custom CSS there is no extra file and no extra request", !fs.existsSync(path.join(site, "shared", "custom.css")) && /"custom":\s*""/.test(rd(path.join(site, "shared", "tds.js"))));

  // ---- admin menu list
  const flat = nav.flat(), hrefs = flat.map(i => i[3]);
  ok("every admin screen is listed once", new Set(hrefs).size === hrefs.length, hrefs.filter((h, i) => hrefs.indexOf(h) !== i).join(","));
  ok("there are several groups, each with a title and at least one screen", nav.GROUPS.length >= 5 && nav.GROUPS.every(g => g.title && g.items.length));
  const adminSees = nav.visible("admin", []).reduce((n, g) => n + g.items.length, 0);
  ok("an administrator sees every item", adminSees === flat.length);
  ok("every listed address is one the role table knows (an administrator may open it)", flat.every(i => roles.canDo("admin", "GET", nav.pathOf(i[3]))));
  const author = nav.visible("author", []).flatMap(g => g.items.map(i => i[1]));
  ok("an author sees only Blog, Images and My account", author.includes("Blog") && author.includes("My account") && !author.some(n => /Backup|Users|Theme|Firewall|Settings/.test(n)), author.join(","));
  ok("groups with nothing for a role are left out entirely", nav.visible("author", []).every(g => g.items.length) && nav.visible("author", []).length < nav.GROUPS.length);
  const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const sb = nav.sidebar({ role: "admin", path: "/site/seo", extra: [], esc });
  ok("the sidebar is a labelled nav landmark of <details> groups sharing one accordion name", /<nav class="adm-side" aria-label="Admin sections">/.test(sb) && (sb.match(/<details class="adm-grp" name="adm-nav"/g) || []).length === nav.visible("admin", []).length);
  ok("the current page is marked and only its group starts open", (sb.match(/aria-current="page"/g) || []).length === 1 && /<details class="adm-grp" name="adm-nav" open><summary>Search, SEO and traffic<\/summary>/.test(sb) && (sb.match(/ open>/g) || []).length === 1);
  ok("the longest matching address wins (/site/seo is not /site/security or Settings)", />SEO<\/a>/.test(sb.replace(/<span[^>]*>[^<]*<\/span> /g, "")) && /aria-current="page"><span class="ico" aria-hidden="true">🔎/.test(sb));
  ok("on the dashboard the Dashboard link is the current page and no group is forced open", /class="adm-home" href="\/admin\/" aria-current="page"/.test(nav.sidebar({ role: "admin", path: "/", extra: [], esc })) && !/ open>/.test(nav.sidebar({ role: "admin", path: "/", extra: [], esc })));
  ok("a plugin tile appears in the sidebar and the dashboard", /Comments/.test(nav.sidebar({ role: "admin", path: "/", extra: [["💬", "Comments", "var(--blue)", "/admin/plugins/entries?id=c", "2 waiting"]], esc })) && /2 waiting/.test(nav.tiles({ role: "admin", extra: [["💬", "Comments", "var(--blue)", "/admin/plugins/entries?id=c", "2 waiting"]], esc })));
  ok("plugin text is escaped", !/<script/.test(nav.sidebar({ role: "admin", path: "/", extra: [["x", "<script>", "var(--blue)", "/admin/plugins/entries?id=c", ""]], esc })));
  const tiles = nav.tiles({ role: "admin", extra: [], esc });
  ok("the dashboard groups its tiles under h2 headings with h3 card titles", (tiles.match(/<h2 /g) || []).length === nav.GROUPS.length && (tiles.match(/<h3>/g) || []).length === flat.length);

  // ---- shipped page shells and CSS
  const files = ["templates/index.template.html", "templates/support.template.html", "templates/static/404.html", "templates/static/scripts/build-index.js", "app/search.js", "app/maintenance.js", "editions/tiedyesasquatch/site-overlay/signpost/index.html"];
  for (const f of files) { const s = rd(path.join(ROOT, f)); ok(f + ": skip link and a main landmark that the link points at", /<a class="tds-skip" href="#main">Skip to main content<\/a>/.test(s) && /<main[^>]*\bid="main"/.test(s)); }
  const pg = rd(path.join(APP, "pages.js")); ok("pages.js: both shells carry the skip link and main", (pg.match(/tds-skip/g) || []).length >= 2 && (pg.match(/<main id="main"/g) || []).length >= 2);
  const srv = rd(path.join(APP, "server.js")); ok("server.js page(): skip link first in the body, main with an id, admin pages wrapped in the sidebar shell", /<body[^>]*><a class="tds-skip" href="#main">/.test(srv) && /<main id="main" tabindex="-1">/.test(srv) && /adm-shell/.test(srv));
  const css = rd(path.join(TPL, "shared", "tds.base.css"));
  ok("the stylesheet has the skip link, a visible focus ring, reduced motion, forced colours and a visually-hidden helper", /\.tds-skip/.test(css) && /:focus-visible/.test(css) && /prefers-reduced-motion/.test(css) && /forced-colors:\s*active/.test(css) && /\.vh\{/.test(css));
  ok("the stylesheet never removes outlines without a replacement", !/outline:\s*(none|0)\b/.test(css.replace(/\[tabindex="-1"\]:focus\{outline:none\}/g, "")), "");
  const tds = rd(path.join(TPL, "shared", "tds.template.js"));
  ok("the header script adds a skip link, a main target and the page language when a page lacks them", /tds-skip/.test(tds) && /setAttribute\("lang", "en"\)/.test(tds) && /m\.id = "main"/.test(tds));
  ok("decorative glyphs in the header are hidden from screen readers, and the banner image is not announced", /<span aria-hidden="true">&#9776;<\/span> ' \+ T\('Menu'\)/.test(tds) && /aria-hidden="true"><\/div>/.test(tds) && !/role="img" aria-label=""/.test(tds));
  ok("footer group titles are h2 (no jump from nothing to h3)", /<h2 class="tds-foot-h">/.test(tds) && !/<h3>' \+ g\.title/.test(tds));
  ok("links that open a new tab say so", /opens in a new tab/.test(tds));
  ok("the footer's own links mark the current page correctly (Home is not 'current' everywhere)", /l\.href === "\/" \? here === "\/"/.test(tds));
  const th = rd(path.join(APP, "theme.js")); ok("the Theme page loads the contrast helper and has a labelled Custom CSS box described by the warnings", /contrast\.js/.test(th) && /<label for="customcss">/.test(th) && /aria-describedby="warn"/.test(th) && /role="status" aria-live="polite"/.test(th));
  ok("the Theme preview is hidden from assistive technology and cannot be focused", /id="preview" class="pv" aria-hidden="true" inert/.test(th));
  const ui = rd(path.join(APP, "ui.js")); ok("form field outlines use the soft text colour (3:1), not the faint decorative line colour", /border:2px solid var\(--muted\)/.test(ui) && !/select\{[^}]*var\(--line\)/.test(ui));
  const dir = path.join(ROOT, "app"); const lowAdminHeads = fs.readdirSync(dir).filter(f => f.endsWith(".js")).filter(f => /<h3 class="cat">/.test(rd(path.join(dir, f))));
  ok("admin section headings are h2, not h3 straight under the h1", lowAdminHeads.length === 0, lowAdminHeads.join(","));
  const code = T.done(); H.cleanup(); process.exit(code);
})().catch(e => { console.log("CRASH " + e.stack); process.exit(1); });

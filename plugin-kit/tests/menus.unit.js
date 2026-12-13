// Drop-down menus (0.12.0): brand.json nav entries may carry "children", up to 4 levels. The shared checks, the renderer (every hostile entry left out,
// flat menus byte-for-byte as before), the Admin > Menu save route, the footer, and the Sections and Plugins pages finding links at every level.
//   node plugin-kit/tests/menus.unit.js
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const { load, makeCounter } = require("./harness");
const APP = path.join(__dirname, "..", "..", "app"), ROOT = path.join(APP, ".."), T = makeCounter(), ok = T.ok, H = load();
const BC = require(path.join(APP, "brandcheck.js")), brandfile = require(path.join(APP, "brandfile.js")), SITE = path.join(H.tmp, "site");
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const common = { page: (t, b) => b, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, s, n) => n() };
const rd = f => fs.readFileSync(f, "utf8"), L = (label, href, children) => Object.assign({ label }, href ? { href } : {}, children ? { children } : {});
const links = () => { const s = rd(path.join(SITE, "shared", "tds.js")); return JSON.parse(/const TDS_LINKS = ([\s\S]*?);\nconst TDS_FOOTER_GROUPS/.exec(s)[1]); };
const groups = () => { const s = rd(path.join(SITE, "shared", "tds.js")); return JSON.parse(/const TDS_FOOTER_GROUPS = ([\s\S]*?);\nconst TDS_BRAND/.exec(s)[1]); };
const render = obj => { const f = path.join(H.tmp, "b.json"); fs.writeFileSync(f, JSON.stringify(obj)); execFileSync(process.execPath, [path.join(APP, "render-site.js")], { env: Object.assign({}, process.env, { BRAND_FILE: f, SITE_DIR: SITE, TEMPLATES_DIR: path.join(ROOT, "templates") }), stdio: "ignore" }); };

(async () => {
  console.log("\n-- the shared checks --");
  ok("limits: 4 levels, 20 along the top, 30 in a sub-menu, 100 in all", BC.NAV.DEPTH === 4 && BC.NAV.TOP === 20 && BC.NAV.CHILDREN === 30 && BC.NAV.TOTAL === 100);
  ok("a flat menu is fine, an empty one too", BC.navErrors([L("A", "/a/"), L("B", "https://x.example/")]) === "" && BC.navErrors([]) === "");
  ok("a link with nothing under it needs an address; a link with children may have none", /address/.test(BC.navErrors([L("G")])) && BC.navErrors([L("G", "", [L("A", "/a/")])]) === "" && BC.navErrors([L("G", null, [L("A", "/a/")])]) === "");
  ok("a link with no label is refused, at any level", /label/.test(BC.navErrors([L("", "/a/")])) && /label/.test(BC.navErrors([L("G", "/g/", [L(" ", "/a/")])])));
  const deep = n => { let x = [L("L" + n, "/l" + n + "/")]; for (let i = n - 1; i >= 1; i--) x = [L("L" + i, "/l" + i + "/", x)]; return x; };
  ok("four levels are allowed, five are refused with the name of the link that is too deep", BC.navErrors(deep(4)) === "" && /"L4" is too deep/.test(BC.navErrors(deep(5))), BC.navErrors(deep(5)));
  ok("21 links along the top are refused, 31 in a sub-menu are refused", /20/.test(BC.navErrors(Array.from({ length: 21 }, (_, i) => L("a" + i, "/a" + i + "/")))) && /30/.test(BC.navErrors([L("G", "/g/", Array.from({ length: 31 }, (_, i) => L("a" + i, "/a" + i + "/")))])));
  ok("101 links in all are refused (5 groups of 20 each)", /100/.test(BC.navErrors(Array.from({ length: 5 }, (_, g) => L("g" + g, "/g" + g + "/", Array.from({ length: 21 }, (_, i) => L("c" + i, "/c" + g + "-" + i + "/")))))));
  ok("an unsafe address is refused wherever it sits", /address/.test(BC.navErrors([L("G", "/g/", [L("x", "javascript:alert(1)")])])) && /address/.test(BC.navErrors([L("G", "/g/", [L("x", 'https://a.example/"onmouseover=')])])));
  ok("a menu that is not a list is refused", BC.navErrors("x") !== "" && BC.navErrors({}) !== "");
  ok("navHas, navCount, navMap look through every level", BC.navHas([L("G", "/g/", [L("A", "/a/", [L("B", "/b/")])])], "/b/") && !BC.navHas([L("G", "/g/")], "/b/") && BC.navCount([L("G", "/g/", [L("A", "/a/", [L("B", "/b/")])]), L("H", "/h/")]) === 4 && JSON.stringify(BC.navMap([L("G", "/g/", [L("A", "/a/")])], ls => ls.map(l => l.href === "/a/" ? Object.assign({}, l, { label: "Z" }) : l))).includes('"Z"'));
  ok("the validator for brand.json (backup restore) accepts a nested menu and still catches an unsafe address inside it", BC.validate({ nav: [L("G", "/g/", [L("A", "/a/")])] }, 100).errors.length === 0 && BC.validate({ nav: [L("G", "/g/", [L("A", "javascript:alert(1)")])] }, 100).errors.length === 1);

  console.log("\n-- what the site draws --");
  const flat = [{ label: "Games", href: "/games/" }, { label: "Blog", href: "/blog/" }];
  render({ name: "T", nav: flat }); const flatJs = rd(path.join(SITE, "shared", "tds.js"));
  ok("a flat menu is written as before: just label and address, no children key", JSON.stringify(links()) === JSON.stringify(flat) && !/"children"/.test(flatJs.slice(0, flatJs.indexOf("// @@BRAND-END"))));
  render({ name: "T", nav: [L("Home", "/"), L("Games", "/games/", [L("Cards", "/games/cards/", [L("Poker", "/games/cards/poker/")]), L("Board", null, [L("Chess", "/games/chess/")])]), L("Ext", "https://example.com/")] });
  const t = links();
  ok("children are kept, at every level, in order", t[1].children.length === 2 && t[1].children[0].children[0].href === "/games/cards/poker/" && t[1].children[1].children[0].label === "Chess");
  ok("a link with children and no address of its own keeps no address", !("href" in t[1].children[1]));
  render({ name: "T", nav: [L("<b>G</b>", "/g/", [L('x"y', "/x/"), L("bad", "javascript:alert(1)"), L("bad2", 'https://a.example/"x'), L("empty", "", []), L("", "/e/"), null, 5, L("ok", "/ok/")]), L("onlyBad", "", [L("bad", "javascript:1")]), L("<i>none</i>", "javascript:1")] });
  const h = links();
  ok("hostile or empty entries are left out and labels are escaped (nothing a person typed becomes markup)", h.length === 1 && h[0].label === "&lt;b&gt;G&lt;/b&gt;" && h[0].children.map(c => c.label).join() === "x&quot;y,ok" && !/javascript:/.test(rd(path.join(SITE, "shared", "tds.js"))));
  const wide = Array.from({ length: 40 }, (_, i) => L("c" + i, "/c" + i + "/"));
  render({ name: "T", nav: [L("G", "/g/", wide)] });
  ok("a hand-edited file with more than 30 under one link still builds, and shows the first 30", links()[0].children.length === 30);
  render({ name: "T", nav: deep(6) }); let d = 0, x = links(); while (x && x[0]) { d++; x = x[0].children; }
  ok("a hand-edited file nested more than 4 levels still builds, and shows 4", d === 4, d);
  render({ name: "T", nav: [L("A", "/a/"), L("G", "", [L("B", "/b/"), L("C", "/c/")]), L("H", "/h/", [L("D", "/d/")])] });
  ok("the footer's standard group lists top-level links, and for a link with no address the links directly under it", groups()[0].links.map(l => l.href).join() === "/a/,/b/,/c/,/h/", JSON.stringify(groups()));
  render({ name: "T" }); ok("no menu at all: the two standard links", links().map(l => l.href).join() === "/games/,/blog/");
  render({ name: "T", nav: [] }); ok("an empty menu stays empty", links().length === 0);

  console.log("\n-- Admin > Menu --");
  fs.mkdirSync(SITE, { recursive: true }); fs.cpSync(path.join(ROOT, "templates"), path.join(H.tmp, "templates"), { recursive: true });
  const menu = require(path.join(APP, "menu.js"))(common), save = body => H.call(menu.admin, "POST", "/save", { body });
  let r = await H.call(menu.admin, "GET", "/", {});
  ok("the page offers the tree editor: data, limits, a hidden field for the result and the script", /data-depth="4"/.test(r.body) && /data-total="100"/.test(r.body) && /id="mnav"/.test(r.body) && /admin-menu\.js/.test(r.body) && /data-max="20"/.test(r.body));
  const tree = [L("Home", "/"), L("Games", "/games/", [L("Cards", "/games/cards/", [L("Poker", "/games/cards/poker/")]), L("Board", "", [L("Chess", "/games/chess/")])]), L("Blog", "/blog/")];
  r = await save({ nav: JSON.stringify(tree) });
  const saved = brandfile.read().nav;
  ok("saving a nested menu stores it as written (an empty address is left out of the file's entry shape)", r.loc === "/admin/menu/?saved=1" && saved[1].children[0].children[0].href === "/games/cards/poker/" && saved[1].children[1].children[0].label === "Chess" && saved.length === 3, r.loc + r.body);
  ok("and the site was rebuilt with it", links()[1].children[1].children[0].href === "/games/chess/" && /tds-has-sub/.test(rd(path.join(SITE, "shared", "tds.js"))));
  r = await H.call(menu.admin, "GET", "/", {}); const shown = JSON.parse(esc.name && /data-items="([^"]*)"/.exec(r.body)[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">"));
  ok("reopening the page shows the same tree", shown[1].children[0].children[0].href === "/games/cards/poker/" && shown[1].children[1].children[0].label === "Chess" && shown.length === 3);
  const before = JSON.stringify(brandfile.read().nav);
  for (const [name, nav, re] of [["five levels", deep(5), /too deep/], ["21 along the top", Array.from({ length: 21 }, (_, i) => L("a" + i, "/a" + i + "/")), /20/], ["a link with no address and nothing under it", [L("G", "")], /address/], ["an unsafe address in a sub-menu", [L("G", "/g/", [L("x", "javascript:alert(1)")])], /address/]]) {
    r = await save({ nav: JSON.stringify(nav) });
    ok("refused with a message and nothing changed: " + name, r.code === 400 && re.test(r.body) && JSON.stringify(brandfile.read().nav) === before, r.code + " " + r.body.slice(0, 160));
  }
  r = await save({ nav: "{not json" }); ok("text that is not JSON is refused and nothing changes", r.code === 400 && JSON.stringify(brandfile.read().nav) === before);
  r = await save({ nav: JSON.stringify([L('<script>x</script>"', "/x/")]) }); ok("angle brackets and quotes are stripped from labels", brandfile.read().nav[0].label === "scriptx/script");
  r = await save({ nav: JSON.stringify([L("a".repeat(90), "/x/")]) }); ok("a label is cut to 40 characters", brandfile.read().nav[0].label.length === 40);
  r = await save({ nav: JSON.stringify([L("", ""), L("Keep", "/k/")]) }); ok("completely empty rows are ignored", brandfile.read().nav.length === 1 && brandfile.read().nav[0].label === "Keep");
  r = await save({ label: ["One", "Two"], href: ["/one/", "https://two.example/"] });
  ok("the old form (label and address lists) still works and gives a flat menu", r.loc === "/admin/menu/?saved=1" && brandfile.read().nav.length === 2 && !brandfile.read().nav[0].children);
  r = await H.call(menu.admin, "POST", "/reset", { body: {} }); ok("Reset puts back the standard flat menu", brandfile.read().nav.every(l => !l.children) && brandfile.read().nav.length >= 6);

  console.log("\n-- Sections and Plugins find links at every level --");
  fs.cpSync(path.join(ROOT, "templates", "static"), SITE, { recursive: true }); process.env.UPLOAD_DIR = path.join(SITE, "uploads");
  for (const d of ["games", "other", "tools"]) fs.mkdirSync(path.join(SITE, d, "demo"), { recursive: true }), fs.writeFileSync(path.join(SITE, d, "demo", "index.html"), "<title>Demo</title>");
  const sec = require(path.join(APP, "sections.js"))(common);
  let b = brandfile.read(); b.nav = [L("Menu", "", [L("Games", "/games/", [L("Cards", "/games/cards/")])]), L("Blog", "/blog/")]; brandfile.write(b);
  r = await H.call(sec.admin, "POST", "/save", { body: { key: "games", title: "Arcade", intro: "Play", layout: "" } });
  const inNav = href => { const f = ls => (ls || []).find(l => l.href === href || f(l.children)); let hit = null; (function w(ls) { (ls || []).forEach(l => { if (l.href === href) hit = l; w(l.children); }); })(brandfile.read().nav); return hit; };
  ok("renaming a section renames its link when it sits inside a drop-down (and keeps the links under it)", !!inNav("/games/") && inNav("/games/").label === "Arcade" && inNav("/games/").children.length === 1, r.code + JSON.stringify(brandfile.read().nav));
  b = brandfile.read(); const dropped = require(path.join(APP, "brandcheck.js")).navMap(b.nav, ls => ls.reduce((a, l) => a.concat(l && l.href === "/games/" ? (l.children || []) : [l]), []));
  ok("removing a link that has links under it moves them up one level instead of losing them (same rule the Sections page uses)", dropped[0].children[0].href === "/games/cards/");

  console.log("\n-- the shipped files --");
  const tds = rd(path.join(ROOT, "templates", "shared", "tds.template.js")), css = rd(path.join(ROOT, "templates", "shared", "tds.base.css")), ed = rd(path.join(ROOT, "templates", "static", "shared", "admin-menu.js"));
  ok("the header script uses real disclosure buttons: aria-expanded, aria-controls, hidden panels, a label for the button", /aria-expanded="false" aria-controls=/.test(tds) && /<ul class="tds-sub" id="/.test(tds) && /T\('sub-menu'\)/.test(tds) && /hidden>/.test(tds));
  ok("it has no inline event handlers and no role=menu (a disclosure menu, not an application menu)", !/\bonclick=|\bonkeydown=/.test(tds) && !/role="menu/.test(tds));
  ok("the stylesheet has rules for all four menu styles and both collapsed modes", ["mn-underline", "mn-plain", "mn-solid"].every(c => css.includes(c + " .tds-nav>li>.tds-sub-btn")) && /mm-always \.tds-nav>li>\.tds-sub/.test(css) && /not\(\.mm-never\) \.tds-nav>li>\.tds-sub/.test(css));
  ok("the editor script has move, indent, outdent, add-under and remove, and a live message for screen readers", ["up", "down", "in", "out", "add", "del"].every(a => ed.includes('"' + a + '"')) && /role", "status"/.test(ed));
  ok("the header script's flat footer function is still used by the footer", /nav\("tds-links", g\.links\)/.test(tds));
  const code = T.done(); H.cleanup(); process.exit(code);
})().catch(e => { console.log("CRASH " + e.stack); process.exit(1); });

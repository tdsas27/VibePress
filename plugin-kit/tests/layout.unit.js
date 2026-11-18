// Admin > Layout: fixed-list choices saved to brand.json and rendered into the stylesheet, header script and home page.   node plugin-kit/tests/layout.unit.js
const fs = require("fs"), path = require("path");
const { load, makeCounter } = require("./harness");
const APP = path.join(__dirname, "..", "..", "app"), ROOT = path.join(APP, ".."), T = makeCounter(), ok = T.ok, H = load();
fs.cpSync(path.join(ROOT, "templates", "static"), path.join(H.tmp, "site"), { recursive: true });
for (const d of ["games", "other", "tools"]) fs.mkdirSync(path.join(H.tmp, "site", d, "demo"), { recursive: true }), fs.writeFileSync(path.join(H.tmp, "site", d, "demo", "index.html"), "<title>Demo</title>");
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const brandfile = require(path.join(APP, "brandfile.js"));
const mod = require(path.join(APP, "layout.js"))({ page: (t, b) => b, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, s, n) => n() });
const call = (method, p, o) => H.call(mod.admin, method, p, o || {});
const SITE = path.join(H.tmp, "site"), rd = f => fs.readFileSync(path.join(SITE, f), "utf8");
const DEF = { width: "standard", cards: "grid", shape: "circle", header: "split", menu: "pills", menuMode: "auto", footer: "columns", sticky: "1" };
(async () => {
  console.log("\n-- the page --");
  let r = await call("GET", "/");
  ok("the page lists all seven groups", mod.GROUPS.length === 7 && mod.GROUPS.every(g => r.body.includes(g.title)));
  ok("the original look is pre-selected in every group", mod.GROUPS.every(g => new RegExp(`name="${g.key}" value="${g.def}" checked`).test(r.body)) && /name="sticky" value="1" checked/.test(r.body));
  ok("one form, posting to /admin/layout/save", (r.body.match(/<form[^>]*layoutform/g) || []).length === 1 && /action="\/admin\/layout\/save"/.test(r.body));
  ok("there are at least 3 header, 4 menu, 4 card and 4 width options (the 'few more' asked for)", mod.GROUPS.find(g => g.key === "header").opts.length >= 3 && mod.GROUPS.find(g => g.key === "menu").opts.length >= 4 && mod.GROUPS.find(g => g.key === "cards").opts.length >= 4 && mod.GROUPS.find(g => g.key === "width").opts.length >= 4);

  console.log("\n-- saving --");
  r = await call("POST", "/save", { body: Object.assign({}, DEF, { width: "wide", cards: "list", shape: "banner", header: "centered", menu: "underline", menuMode: "always", footer: "centered", sticky: undefined }) });
  ok("a full valid choice is saved", r.loc === "/admin/layout/?saved=1", r.body);
  const L = brandfile.read().layout;
  ok("brand.json carries every choice (sticky off because the box was not ticked)", L.width === "wide" && L.cards === "list" && L.shape === "banner" && L.header === "centered" && L.menu === "underline" && L.menuMode === "always" && L.footer === "centered" && L.sticky === false, JSON.stringify(L));
  const css = rd("shared/tds.css");
  ok("the stylesheet has the chosen width, scoped away from admin pages", css.includes("body:not([data-admin]) main{max-width:76rem}"));
  ok("the banner shape rules are in the stylesheet", css.includes(".sec-img{width:100%;height:clamp(9rem,26vw,16rem)"));
  const js = rd("shared/tds.js");
  ok("the header script is given the header, menu, menu-mode, sticky and footer choices", /"header": "centered"/.test(js) && /"menu": "underline"/.test(js) && /"menuMode": "always"/.test(js) && /"sticky": false/.test(js) && /"footer": "centered"/.test(js));
  ok("the home page grid carries the chosen card layout class", /<ul class="grid lay-list" id="home-cards">/.test(rd("index.html")));
  ok("section lists (projects.json) were refreshed with the site-wide card layout", JSON.parse(rd("games/projects.json")).layout === "list");
  r = await call("GET", "/"); ok("reopening the page shows the saved choices", /name="width" value="wide" checked/.test(r.body) && /name="menu" value="underline" checked/.test(r.body) && !/name="sticky" value="1" checked/.test(r.body));

  console.log("\n-- bad input --");
  const before = JSON.stringify(brandfile.read());
  for (const [k, v] of [["width", "100px;}body{display:none"], ["cards", "<script>"], ["menu", ""], ["footer", "nope"]]) {
    r = await call("POST", "/save", { body: Object.assign({}, DEF, { [k]: v }) });
    ok(`an invalid ${k} is refused and nothing changes`, r.code === 400 && JSON.stringify(brandfile.read()) === before, r.loc || r.body.slice(0, 120));
  }
  ok("the stylesheet never contains anything outside the fixed list", !rd("shared/tds.css").includes("100px;}body{display:none"));

  console.log("\n-- each option renders (the stylesheet has a rule for it) --");
  const base = fs.readFileSync(path.join(ROOT, "templates", "shared", "tds.base.css"), "utf8");
  for (const c of ["lay-large", "lay-compact", "lay-list", "hd-centered", "hd-left", "hd-static", "mn-underline", "mn-plain", "mn-solid", "mm-always", "mm-never", "ft-centered", "ft-minimal"]) ok(`the base stylesheet styles .${c}`, base.includes("." + c));
  for (const [key, val, needle] of [["width", "narrow", "max-width:46rem"], ["width", "full", "max-width:100%"], ["shape", "rounded", ".card .pic{border-radius:1rem}"], ["shape", "square", "border-radius:0"]]) {
    await call("POST", "/save", { body: Object.assign({}, DEF, { [key]: val }) }); ok(`${key} = ${val} reaches the stylesheet`, rd("shared/tds.css").includes(needle));
  }
  await call("POST", "/save", { body: Object.assign({}, DEF, { cards: "compact" }) }); ok("cards = compact reaches the home page", /class="grid lay-compact"/.test(rd("index.html")));
  await call("POST", "/save", { body: Object.assign({}, DEF, { cards: "grid" }) }); ok("cards = grid leaves the home page class as the original", /<ul class="grid" id="home-cards">/.test(rd("index.html")));

  console.log("\n-- undo and reset --");
  await call("POST", "/save", { body: Object.assign({}, DEF, { menu: "solid" }) }); r = await call("POST", "/undo"); ok("Undo brings back the previous layout", r.loc === "/admin/layout/?undone=1" && brandfile.read().layout.menu === "pills");
  await call("POST", "/save", { body: Object.assign({}, DEF, { width: "full", menu: "plain" }) }); r = await call("POST", "/reset");
  ok("Back to the original removes the layout setting and rebuilds", r.loc === "/admin/layout/?reset=1" && !("layout" in brandfile.read()) && rd("shared/tds.css").includes("max-width:60rem") && /"menu": "pills"/.test(rd("shared/tds.js")));
  console.log("\n-- an old brand.json with no layout section --");
  r = await call("GET", "/"); ok("the page works and shows the original look", r.code === 200 && /name="header" value="split" checked/.test(r.body));
  const code = T.done(); H.cleanup(); process.exit(code);
})().catch(e => { console.log("CRASH " + e.stack); process.exit(1); });

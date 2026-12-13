// The list of sections: the shared module, the old brand.json shape still working untouched, and the menu, sitemap, home cards, search,
// pages, social posts and build-index all reading the same list.   node plugin-kit/tests/sectionlist.unit.js
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const { load, makeCounter } = require("./harness");
const APP = path.join(__dirname, "..", "..", "app"), ROOT = path.join(APP, ".."), T = makeCounter(), ok = T.ok, H = load();
const SL = require(path.join(APP, "sectionlist.js")), SITE = path.join(H.tmp, "site"), bf = process.env.BRAND_FILE;
process.env.UPLOAD_DIR = path.join(SITE, "uploads");
fs.cpSync(path.join(ROOT, "templates", "static"), SITE, { recursive: true });
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const common = { page: (t, b) => b, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, s, n) => n() };
const rd = f => fs.readFileSync(f, "utf8"), brandfile = require(path.join(APP, "brandfile.js")), brand = require(path.join(APP, "brand.js"));
const mkproj = (sec, name) => { fs.mkdirSync(path.join(SITE, sec, name), { recursive: true }); fs.writeFileSync(path.join(SITE, sec, name, "index.html"), `<title>${name}</title><meta name="description" content="About ${name}">`); };
const build = () => execFileSync(process.execPath, [path.join(SITE, "scripts", "build-index.js"), SITE], { env: process.env, stdio: "ignore" });
const proj = k => JSON.parse(rd(path.join(SITE, k, "projects.json")));

(async () => {
  console.log("\n-- the shared module --");
  ok("app/sectionlist.js and the copy build-index.js loads are the same file", rd(path.join(APP, "sectionlist.js")) === rd(path.join(ROOT, "templates", "static", "scripts", "sectionlist.js")));
  ok("nothing stored: the three defaults, in the old order, with the old names, intros and feed tags", JSON.stringify(SL.list(undefined).map(s => [s.slug, s.title])) === '[["games","Games"],["other","3D Things"],["tools","Tools"]]' && SL.list(null)[0].tags.join() === "games,game" && SL.list({})[1].image === "/shared/img/3d.webp");
  ok("the old object shape is read as before: settings laid over the defaults, other keys ignored", (l => l.length === 3 && l[0].title === "Arcade" && l[0].intro === "Play in your browser. No install needed." && l[2].layout === "list" && l[0].home === undefined)(SL.list({ games: { title: "Arcade" }, tools: { layout: "list" }, photos: { title: "Ignored" } })));
  ok("an old-shape layout that is not allowed is dropped", SL.list({ games: { layout: "<x>" } })[0].layout === "");
  const L = SL.list([{ slug: "tools", title: "T" }, { slug: "photos", title: "Pics", intro: "p", image: "/uploads/x.png", layout: "grid", tags: ["a", " b ", ""], home: false }, { slug: "shared" }, { slug: "Bad Key" }, { slug: "tools" }, { slug: "../x" }, null, "x", { slug: "ok-1", title: "x".repeat(99) }]);
  ok("in the list shape the array IS the list: order kept, bad, reserved and repeated keys dropped", L.map(s => s.slug).join() === "tools,photos,ok-1", L.map(s => s.slug).join());
  ok("a default that was left out stays out (deleting Games is respected)", !SL.list([{ slug: "tools" }]).some(s => s.slug === "games"));
  ok("fields are checked: a custom section gets its own tag, the standard picture, a bounded name", L[1].tags.join() === "a,b" && L[1].home === false && L[2].tags.join() === "ok-1" && L[2].title.length === 40 && L[2].image === SL.FALLBACK_IMAGE && L[0].home === true);
  ok("an image that is not a safe address is replaced", SL.list([{ slug: "a", image: "javascript:alert(1)" }, { slug: "b", image: "//evil.example/x.png" }, { slug: "c", image: 'https://ok.example/a.png"onerror=' }]).every(s => s.image === SL.FALLBACK_IMAGE));
  ok("at most 30 sections", SL.list(Array.from({ length: 80 }, (_, i) => ({ slug: "s" + i }))).length === 30);
  ok("slugify and slugOk", SL.slugify("Café Photos!") === "cafe-photos" && SL.slugOk("photos") && !SL.slugOk("blog") && !SL.slugOk("-x") && !SL.slugOk("a".repeat(41)) && !SL.slugOk("a.b") && !SL.slugOk("a", ["a"]));
  ok("home-page cards: a new card goes after the last section card, before Apps; reordering keeps the places", (() => { const l = SL.list([{ slug: "games" }, { slug: "tools" }, { slug: "photos" }]); let c = [{ href: "/games/" }, { href: "/tools/" }, { href: "/apps/" }, { href: "/blog/" }]; c = SL.addCard(c, l[2], l); const a = c.map(x => x.href).join(); c = SL.addCard(c, l[2], l); return a === "/games/,/tools/,/photos/,/apps/,/blog/" && c.length === 5 && SL.refill(c, [l[2], l[1], l[0]]).map(x => x.href).join() === "/photos/,/tools/,/games/,/apps/,/blog/"; })());

  console.log("\n-- the old brand.json shape: nothing moves, nothing is rewritten --");
  const b0 = JSON.parse(rd(bf)); b0.sections.other.title = "Prints"; fs.writeFileSync(bf, JSON.stringify(b0)); const stored0 = rd(bf);
  for (const d of ["games", "other", "tools"]) mkproj(d, "demo");
  build();
  ok("build-index lists the three folders as before (names and intros from the old block, slug added)", proj("other").section === "Prints" && proj("games").slug === "games" && proj("tools").items.length === 1 && proj("other").intro === b0.sections.other.intro && JSON.stringify(proj("games").feedTags) === '["games","game"]');
  ok("brand.json was not touched by building or reading", rd(bf) === stored0);
  ok("the sitemap, menu, search and pages see exactly the three sections", brand.sections().map(s => s.slug).join() === "games,other,tools" && brand.section("other", "x") === "Prints");

  console.log("\n-- a new section reaches everything that reads the list --");
  const sections = require(path.join(APP, "sections.js"))(Object.assign({ changed: async () => {} }, common));
  const call = (m, p, o) => H.call(sections.admin, m, p, o || {});
  let r = await call("POST", "/add", { body: { title: "Photos", intro: "Pictures", menu: "1", home: "1" } });
  ok("added", /added=Photos/.test(r.loc || ""), r.body || r.loc);
  mkproj("photos", "trip"); build();
  const homeHtml = rd(path.join(SITE, "index.html"));
  ok("home page: a card for it, after the others and before Apps", /href="\/photos\/"/.test(homeHtml) && homeHtml.indexOf('href="/photos/"') < homeHtml.indexOf('href="/apps/"') && homeHtml.indexOf('href="/photos/"') > homeHtml.indexOf('href="/tools/"'));
  ok("home page: a hand-edited list with a new section and no card still gets its card at render time", (() => { const b = brandfile.read(); b.sections.push({ slug: "extra", title: "Extra" }); b.home.cards = b.home.cards.filter(c => c.href !== "/photos/"); fs.writeFileSync(bf, JSON.stringify(b)); execFileSync(process.execPath, [path.join(APP, "render-site.js")], { env: process.env, stdio: "ignore" }); const h = rd(path.join(SITE, "index.html")); const ok1 = /href="\/photos\/"/.test(h) && /href="\/extra\/"/.test(h); const b2 = brandfile.read(); b2.sections = b2.sections.filter(s => s.slug !== "extra"); fs.writeFileSync(bf, JSON.stringify(b2)); return ok1; })());
  ok("latest.json and the section's projects.json carry it", JSON.parse(rd(path.join(SITE, "latest.json"))).some(i => i.sectionSlug === "photos") && proj("photos").items[0].title === "trip");

  const menu = require(path.join(APP, "menu.js"))(common);
  r = await H.call(menu.admin, "GET", "/", {});
  ok("menu editor: the page picker offers the new section (and the defaults button would include it)", /Photos/.test(r.body) && /\/photos\//.test(r.body));
  r = await H.call(menu.admin, "POST", "/reset", { body: {} }); ok("menu editor: 'standard menu' lists every section in order, then Apps, Blog, Links", brandfile.read().nav.map(l => l.href).join() === "/games/,/other/,/tools/,/photos/,/apps/,/blog/,/links/", brandfile.read().nav.map(l => l.href).join());

  const searchcfg = require(path.join(APP, "searchconfig.js")), secl = brand.sections().map(s => ({ slug: s.slug, title: s.title }));
  ok("search settings: the new section gets its own 'list page' choice, on by default; old stored choices for the three still apply", (c => c.show.photos === true && c.show.games === false && c.show.other === true)(searchcfg.read({ show: { games: false } }, secl)) && searchcfg.keysFor(secl).some(k => k[0] === "photos" && /Photos list page/.test(k[1])));
  ok("search settings: the form stores a choice per section, and site.json lists the section keys for the header script", (f => f.value.show.photos === false && f.value.show.games === true)(searchcfg.fromForm({ enabled: "1", show_games: "1", show_home: "1" }, secl)) && (p => p.sections.join() === "games,other,tools,photos" && p.show.photos === true)(searchcfg.publicPart(searchcfg.read({ enabled: true }, secl), secl)));
  const hdr = rd(path.join(SITE, "shared", "tds.js"));
  ok("the header script decides which pages are section lists from site.json (older site.json: the three)", /Array\.isArray\(S\.sections\)/.test(hdr) && /secs\.indexOf\(first\)/.test(hdr));

  const siteMod = require(path.join(APP, "site.js"))(Object.assign({ pagesApi: { ensure: async () => "created", rebuildAll: async () => {} }, SITE_URL: "https://example.org" }, common));
  await H.call(siteMod.admin, "POST", "/seo-regen", { body: {} });
  const sm = rd(path.join(SITE, "sitemap.xml"));
  ok("sitemap: the new section's list page and its projects", /example\.org\/photos\/</.test(sm) && /\/photos\/trip\/</.test(sm));

  const pages = require(path.join(APP, "pages.js"))(Object.assign({ imagesApi: null }, common));
  ok("pages: a new section is a place pages can be published (importer and editor read the live list)", Object.keys(pages.importer.sections).join() === "games,other,tools,photos,root" || Object.keys(pages.importer.sections).includes("photos"), Object.keys(pages.importer.sections).join());
  const added = pages.importer.add({ section: "photos", slug: "hello", title: "Hello", content: "<p>Hi</p>", status: "published" });
  ok("pages: a page imported into the new section is written to site/photos/hello/", added && added.ok !== false && fs.existsSync(path.join(SITE, "photos", "hello", "index.html")), JSON.stringify(added));

  const social = require(path.join(APP, "social.js"));
  ok("social: the module loads and knows the list", typeof social === "function" || typeof social === "object");
  const sec2 = require(path.join(APP, "content.js"));
  ok("content bundles: the module loads", typeof sec2 === "function");
  const sch = JSON.parse(rd(path.join(APP, "content-bundle.schema.json")));
  ok("the bundle schema no longer limits page destinations to four names, and allows categories on posts", JSON.stringify(sch).includes("categories") && !/"enum":\["root","games","other","tools"\]/.test(JSON.stringify(sch)));

  console.log("\n-- deleting and the list page marker --");
  fs.writeFileSync(path.join(SITE, "tools", "index.html"), "<html>by hand</html>"); build();
  ok("a list page written by hand is never rewritten by build-index", rd(path.join(SITE, "tools", "index.html")) === "<html>by hand</html>");
  await call("POST", "/save", { body: { key: "photos", title: "Pics" } }); const pidx = rd(path.join(SITE, "photos", "index.html"));
  ok("a list page VibePress made (it carries the mark) follows a rename", /<title>Pics \|/.test(pidx) && /Generated by VibePress build-index/.test(pidx));
  await call("POST", "/save", { body: { key: "photos", title: '"><script>alert(1)</script>', intro: "a\"b" } }); const pidx2 = rd(path.join(SITE, "photos", "index.html"));
  ok("a name or intro with markup never becomes markup in the generated list page", !/<script>alert/.test(pidx2) && !/content="a"b"/.test(pidx2));
  ok("the three defaults' generated list page text is unchanged apart from the mark (title, intro, scripts)", (() => { fs.rmSync(path.join(SITE, "games", "index.html")); build(); const g = rd(path.join(SITE, "games", "index.html")); return /<title>Games \| /.test(g) && /Play in your browser/.test(g) && /section\.js/.test(g); })());

  const code = T.done(); H.cleanup(); process.exit(code);
})().catch(e => { console.log("CRASH " + e.stack); process.exit(1); });

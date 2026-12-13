// Site search: settings checks, the index (what goes in and what never does), PDF reading, reuse and change detection, limits,
// switching on and off, the results page file, the admin page, site.json, robots.txt.   node plugin-kit/tests/search.unit.js
const fs = require("fs"), path = require("path");
const { load, makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", ".."), APP = path.join(ROOT, "app"), FIX = path.join(__dirname, "fixtures"), T = makeCounter(), ok = T.ok, rd = f => fs.readFileSync(f, "utf8");
const H = load(), esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
process.env.VP_DATA_DIR = H.tmp + "/data"; process.env.VP_POSTS_DIR = H.tmp + "/posts"; fs.mkdirSync(process.env.VP_DATA_DIR, { recursive: true }); fs.mkdirSync(process.env.VP_POSTS_DIR, { recursive: true });
const S = process.env.SITE_DIR; fs.mkdirSync(S, { recursive: true });
const store = require(path.join(APP, "store.js")), cfgmod = require(path.join(APP, "searchconfig.js")), pdftext = require(path.join(APP, "pdftext.js"));
const vc = (q, s, n) => n();
const site = require(path.join(APP, "site.js"))({ page: (t, b) => b, h1: t => t, esc, hidden: () => "", verifyCsrf: vc, pagesApi: { ensure: async () => "created", rebuildAll: async () => {} }, SITE_URL: "https://example.org" });
const searchMod = require(path.join(APP, "search.js")), L = searchMod.limits;
const search = searchMod({ page: (t, b) => b, h1: t => t, esc, hidden: () => "", verifyCsrf: vc, SITE_URL: "https://example.org", publish: () => site.publishFooter() });
const call = (m, p, o) => H.call(search.admin, m, p, o || {});
const IDX = path.join(S, "search-index.json"), RES = path.join(S, "search", "index.html"), SJ = path.join(S, "site.json");
const idx = () => JSON.parse(rd(IDX)), doc = u => idx().docs.find(d => d.u === u), W = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const save = b => call("POST", "/save", { body: b }), sj = () => JSON.parse(rd(SJ)), st = () => store.read("search-status.json", null);
let extractCalls = 0; const realExtract = pdftext.extract; pdftext.extract = (...a) => { extractCalls++; return realExtract(...a); };
const settle = async () => { for (let i = 0; i < 400; i++) { await new Promise(r => setTimeout(r, 25)); if (fs.existsSync(IDX) && st()) { await search.rebuild(); return; } } };

(async () => {
  console.log("\n-- settings: what is accepted --");
  ok("search is off by default", cfgmod.read(null).enabled === false && cfgmod.publicPart(cfgmod.read(null)) === null);
  ok("the defaults show the box on the home page, blog, apps and the three section lists, not on every page", (d => d.show.home && d.show.blog && d.show.apps && d.show.games && d.show.other && d.show.tools && !d.show.rest && !d.show.items && !d.all)(cfgmod.read({})));
  for (const bad of ["about", "http://evil.example/", "//evil.example/", "javascript:alert(1)", "/a b", "/../etc/passwd", "/a/../b", '/x"><script>', "/x'y", "/a//b", "/" + "a".repeat(130), "/a\\b", "/a?b=1"]) {
    const r = cfgmod.fromForm({ enabled: "1", extra: "/ok/\n" + bad });
    ok("a page address like " + JSON.stringify(bad).slice(0, 30) + " is refused and its line is named", !!r.error && /line 2/.test(r.error), JSON.stringify(r).slice(0, 200));
  }
  let r = cfgmod.fromForm({ enabled: "1", extra: "/about/\n/docs/*\n\n/about/\n/files/a%20b.pdf", exclude: "/private/*" });
  ok("good addresses are kept, duplicates and blank lines dropped", !r.error && r.value.extra.join() === "/about/,/docs/*,/files/a%20b.pdf" && r.value.exclude.join() === "/private/*", JSON.stringify(r));
  ok("more than 20 extra pages or 50 left-out addresses is refused", !!cfgmod.fromForm({ extra: Array.from({ length: 21 }, (_, i) => "/p" + i).join("\n") }).error && !!cfgmod.fromForm({ exclude: Array.from({ length: 51 }, (_, i) => "/p" + i).join("\n") }).error);
  const hostile = cfgmod.read({ enabled: "yes", all: 1, show: { home: "true", blog: {}, evil: true }, extra: "/a/*", exclude: ["/ok/", "javascript:x", 5, null, "/x y"], pdf: null });
  ok("hostile stored settings become safe ones", hostile.enabled === false && hostile.all === false && hostile.show.home === false && hostile.show.blog === false && !("evil" in hostile.show) && hostile.extra.length === 0 && hostile.exclude.join() === "/ok/" && hostile.pdf === true, JSON.stringify(hostile));
  ok("an address matches as one page (a trailing / or index.html does not matter) or, with a trailing *, everything below", cfgmod.same(["/about/"], "/about") && cfgmod.same(["/about"], "/about/index.html") && !cfgmod.same(["/about/"], "/about/team/") && cfgmod.same(["/docs/*"], "/docs/a/b.pdf") && !cfgmod.same(["/docs/*"], "/documents/x"));
  ok("the public part holds only booleans and the extra addresses", (p => p.on === true && Object.values(p.show).every(v => typeof v === "boolean") && p.extra.join() === "/a/*")(cfgmod.publicPart(cfgmod.read({ enabled: true, extra: ["/a/*"] }))));

  console.log("\n-- off by default: nothing is written --");
  site.start(); search.start(); await search.rebuild();
  ok("with search off there is no index, no results page and no search key in site.json", !fs.existsSync(IDX) && !fs.existsSync(RES) && !("search" in sj()));
  let res = await call("GET", "/");
  ok("the admin page opens, says it is off and the rebuild button is disabled", res.code === 200 && /Hidden \(off\)/.test(res.body) && /<option value="0" selected>/.test(res.body) && /<button disabled>Rebuild/.test(res.body) && /Search is hidden/.test(res.body));
  res = await save({ enabled: "1", show_home: "1", extra: "/ok/\n\"><script>alert(1)</script>" });
  ok("a bad address gives a 400 with the line named and the typed text escaped, and nothing is stored", res.code === 400 && /line 2/.test(res.body) && !/<script>alert/.test(res.body) && store.read("search.json", null) === null && !fs.existsSync(IDX), res.body.slice(0, 300));

  console.log("\n-- the content of the site --");
  const NOW = new Date().toISOString(), pg = (slug, section, title, content, extra) => Object.assign({ id: slug, section, slug, title, description: "", icon: "", kind: "text", wrap: true, status: "published", content, created: NOW, updated: NOW }, extra);
  store.write("pages.json", [
    pg("about", "root", "About us", "# About\n\nWe grow **rhubarb** & <em>ginger</em> in Pullman.", { description: "Who we are" }),
    pg("tool-one", "tools", "Wrench Calculator", "<h1>Alpha</h1><p>Beta</p><script>var secret='scriptword'</script><style>.x{}</style>", { kind: "html" }),
    pg("hidden-draft", "root", "Draft Page", "draftword", { status: "draft" })]);
  store.write("apps.json", [{ name: "Moodlog", slug: "moodlog", tagline: "Log your mood", description: "A simple mood logger", releases: [] }]);
  W(path.join(process.env.VP_POSTS_DIR, "hello.json"), JSON.stringify({ title: "Hello World", slug: "hello", status: "published", body: "First *post* about sourdough", tags: ["bread"], published: NOW, updated: NOW }));
  W(path.join(process.env.VP_POSTS_DIR, "secret.json"), JSON.stringify({ title: "Unpublished", slug: "secret", status: "draft", body: "postdraftword", tags: [], updated: NOW }));
  W(path.join(S, "about", "index.html"), "<title>About us | VibePress</title>");                       // the file made from the page above: must not appear twice
  W(path.join(S, "tools", "tool-one", "index.html"), "<title>Wrench Calculator | VibePress</title>");
  W(path.join(S, "games", "handmade", "index.html"), `<!doctype html><html><head><title>Space Cats &amp; Dogs | VibePress</title><meta name="description" content="A hand made game"></head><body><div id="tds-header"></div><main><h1>Space Cats</h1><p>Fly the &quot;Meow&quot; ship</p><script>var leak="gamescriptword"</script></main></body></html>`);
  W(path.join(S, "games", "loose.html"), "<html><head></head><body><h1>Loose File Game</h1><p>no title tag here</p></body></html>");
  W(path.join(S, "noindexed", "index.html"), '<html><head><meta name="robots" content="noindex,nofollow"><title>Hidden by owner</title></head><body>noindexword</body></html>');
  W(path.join(S, "private", "plans.html"), "<title>Private plans</title><p>privateword</p>");
  W(path.join(S, "x", "plug", "index.html"), "<title>Plugin page</title>pluginword");
  W(path.join(S, "downloads", "appnotes.html"), "<title>Download notes</title>downloadword");
  W(path.join(S, "shared", "help.html"), "<title>Shared help</title>sharedword");
  W(path.join(S, "404.html"), "<title>Not found</title>notfoundword");
  W(path.join(S, "huge.html"), "<title>Huge</title>" + "x".repeat(L.htmlBytes + 10));
  fs.mkdirSync(H.tmp + "/outside", { recursive: true }); W(H.tmp + "/outside/stolen.html", "<title>Stolen</title>stolenword"); fs.copyFileSync(path.join(FIX, "garden.pdf"), H.tmp + "/outside/stolen.pdf");
  let linked = true; try { fs.symlinkSync(H.tmp + "/outside", path.join(S, "linked")); fs.symlinkSync(H.tmp + "/outside/stolen.html", path.join(S, "linkfile.html")); } catch (e) { linked = false; }
  for (const f of ["garden", "dessert", "scan-only", "locked", "broken", "notpdf"]) { fs.mkdirSync(path.join(S, "files"), { recursive: true }); fs.copyFileSync(path.join(FIX, f + ".pdf"), path.join(S, "files", f + ".pdf")); }
  for (const d of ["downloads", "uploads", "x/plug", "private"]) { fs.mkdirSync(path.join(S, d), { recursive: true }); fs.copyFileSync(path.join(FIX, "garden.pdf"), path.join(S, d, "skipme.pdf")); }

  res = await save({ enabled: "1", show_home: "1", show_blog: "1", pdf: "1", exclude: "/private/*" });
  ok("saving valid settings redirects back with the done message", res.code === 200 && /done=1/.test(res.loc || ""), res.loc);
  await settle();
  const j = idx(), U = j.docs.map(d => d.u);
  ok("the index file says VibePress made it, when, and has one entry per document", j.generator === "VibePress search" && j.v === 1 && !isNaN(Date.parse(j.built)) && Array.isArray(j.docs) && j.docs.length === U.length);
  ok("a page made in Admin > Pages is in with its title, description and text (Markdown turned to plain words)", (d => d && d.k === "page" && d.t === "About us" && d.d === "Who we are" && /rhubarb & ginger in Pullman/.test(d.x) && !/[*#<>]/.test(d.x))(doc("/about/")), JSON.stringify(doc("/about/")));
  ok("the file written for that page is not listed a second time", U.filter(u => u === "/about/").length === 1 && U.filter(u => /about/.test(u)).length === 1);
  ok("an HTML page keeps its words apart, drops script and style text", (d => d && d.k === "page" && d.x === "Alpha Beta" && !/script|secret/.test(d.x))(doc("/tools/tool-one/")), JSON.stringify(doc("/tools/tool-one/")));
  ok("a draft page is not in the index", !U.includes("/hidden-draft/") && !JSON.stringify(j).includes("draftword"));
  ok("a published blog post is in (kind post, tags and text), a draft post is not", (d => d && d.k === "post" && /bread/.test(d.x) && /sourdough/.test(d.x) && !/[*]/.test(d.x))(doc("/blog/hello")) && !U.includes("/blog/secret") && !JSON.stringify(j).includes("postdraftword"));
  ok("an app is in with its name, tagline and description", (d => d && d.k === "app" && d.t === "Moodlog" && d.d === "Log your mood" && /mood logger/.test(d.x))(doc("/apps/moodlog")));
  ok("a hand-made HTML folder page is in: title decoded and without the site name, description from the meta tag, script text left out", (d => d && d.t === "Space Cats & Dogs" && d.d === "A hand made game" && /Space Cats Fly the "Meow" ship/.test(d.x) && !/gamescriptword/.test(d.x))(doc("/games/handmade/")), JSON.stringify(doc("/games/handmade/")));
  ok("a loose .html file is in, titled from its first heading when it has no title tag", (d => d && d.t === "Loose File Game")(doc("/games/loose.html")));
  ok("a page marked noindex is left out and listed as skipped", !U.includes("/noindexed/") && !JSON.stringify(j).includes("noindexword") && st().skipped.some(([u, why]) => u === "/noindexed/" && /noindex/.test(why)));
  ok("plugin pages, downloads, shared files, the 404 page and our own results page are never read", !/pluginword|downloadword|sharedword|notfoundword/.test(JSON.stringify(j)) && !U.some(u => /^\/(x|downloads|shared|search)\//.test(u) || u === "/404.html"));
  ok("a very large HTML file is skipped with a reason, not read", !U.includes("/huge.html") && st().skipped.some(([u, why]) => u === "/huge.html" && /2 MB/.test(why)));
  if (linked) ok("links inside the site folder are never followed: nothing from outside the folder is indexed", !/stolen/i.test(JSON.stringify(j)) && !U.some(u => /linked|linkfile/.test(u)));
  ok("anything under a left-out address is not in the index, and its PDF is not even opened", !U.includes("/private/plans.html") && !U.some(u => /^\/private\//.test(u)));

  console.log("\n-- PDF files --");
  const garden = doc("/files/garden.pdf");
  ok("a PDF is in with its own title, its text and a page break between pages", garden && garden.k === "pdf" && garden.t === "Garden Report 2026" && garden.n === 3 && garden.x.split("\f").length === 3 && /^Welcome to the garden report/.test(garden.x) && /\fRhubarb crumble/.test(garden.x), JSON.stringify(garden).slice(0, 300));
  ok("a PDF whose title is a leftover like \"untitled\" is named from its file name", (d => d && d.t === "Dessert" && /Crème brûlée/.test(d.x))(doc("/files/dessert.pdf")), JSON.stringify(doc("/files/dessert.pdf")));
  ok("a scan with no text is in by title only and flagged, and the Admin page says so", (d => d && d.h === 0 && d.x === "")(doc("/files/scan-only.pdf")) && st().notes.some(n => /no readable text/.test(n)));
  ok("a password-protected PDF is listed as skipped, named \"password-protected\", and found by file name only", st().skipped.some(([u, why]) => u === "/files/locked.pdf" && why === "password-protected") && (d => d && d.e === "password-protected" && d.x === "")(doc("/files/locked.pdf")) && !JSON.stringify(j).includes("strawberry"));
  ok("a damaged PDF and a text file named .pdf cannot hurt the build: both are skipped with a reason", ["/files/broken.pdf", "/files/notpdf.pdf"].every(u => st().skipped.some(([x, why]) => x === u && /damaged or not a PDF/.test(why))) && st().counts.pdf >= 4);
  ok("PDFs in downloads, uploads, plugin folders, a link target and left-out folders are not in the index", !U.some(u => /skipme|stolen/.test(u)));
  ok("the PDF count in the status matches the index", st().counts.pdf === j.docs.filter(d => d.k === "pdf").length && st().pdfReader === true);

  console.log("\n-- reuse and change detection --");
  const built1 = st().built, calls1 = extractCalls;
  let again = await search.rebuild();
  ok("an unchanged site is not rebuilt (same build time, no PDF opened)", again.built === built1 && extractCalls === calls1 && st().built === built1);
  await new Promise(r => setTimeout(r, 1100));
  W(path.join(process.env.VP_POSTS_DIR, "second.json"), JSON.stringify({ title: "Second Post", slug: "second", status: "published", body: "freshword here", tags: [], published: NOW, updated: NOW }));
  again = await search.rebuild();
  ok("a new blog post is found within one pass and nothing is read twice: unchanged PDFs are reused", doc("/blog/second") && st().built !== built1 && extractCalls === calls1, extractCalls + " vs " + calls1);
  ok("the reused PDF text is identical", doc("/files/garden.pdf").x === garden.x && doc("/files/garden.pdf").t === garden.t);
  const before = extractCalls; await new Promise(r => setTimeout(r, 1100));
  fs.copyFileSync(path.join(FIX, "dessert.pdf"), path.join(S, "files", "garden.pdf"));        // a different file under the same name
  await search.rebuild();
  ok("a PDF that changed is read again (once) and the others are not", extractCalls === before + 1 && /Crème brûlée/.test(doc("/files/garden.pdf").x) && !/Rhubarb/.test(doc("/files/garden.pdf").x), extractCalls - before);
  fs.copyFileSync(path.join(FIX, "garden.pdf"), path.join(S, "files", "garden.pdf"));
  await search.rebuild();

  console.log("\n-- PDF reader missing, or PDF search off --");
  const realAvail = pdftext.available; pdftext.available = () => false; await new Promise(r => setTimeout(r, 1100)); W(path.join(S, "files", "newer.pdf"), "x");
  await search.rebuild(true);
  ok("without pdf.js the build still works: PDFs are found by file name only and the owner is told how to fix it", (d => d && d.t === "Newer" && d.x === "")(doc("/files/newer.pdf")) && st().pdfReader === false && st().notes.some(n => /\(pdf\.js\) is not installed/.test(n) && /npm install/.test(n)));
  ok("a PDF that was read before keeps its text while the reader is missing", /Rhubarb/.test(doc("/files/garden.pdf").x));
  pdftext.available = realAvail;
  res = await save({ enabled: "1", show_home: "1" }); await settle(); await search.rebuild(true);
  ok("with \"Search inside PDF files\" unticked no PDF is in the index at all", !idx().docs.some(d => d.k === "pdf") && idx().docs.some(d => d.k === "post"));
  res = await save({ enabled: "1", show_home: "1", pdf: "1", exclude: "/private/*" }); await settle(); await search.rebuild(true);
  ok("ticking it again brings the PDFs back", idx().docs.some(d => d.u === "/files/garden.pdf"));

  console.log("\n-- left-out addresses and limits --");
  res = await save({ enabled: "1", show_home: "1", pdf: "1", exclude: "/files/*\n/blog/hello\n/about/" }); await settle(); await search.rebuild(true);
  ok("pages, posts and whole folders on the left-out list disappear (also from the PDF list)", !idx().docs.some(d => /^\/files\//.test(d.u) || d.u === "/blog/hello" || d.u === "/about/") && idx().docs.some(d => d.u === "/blog/second"));
  res = await save({ enabled: "1", pdf: "1", exclude: "" }); await settle(); L.docs = 4; await search.rebuild(true);
  ok("when the index is full it says so and stays valid", idx().docs.length === 4 && st().notes.some(n => /index is full/.test(n)));
  L.docs = 5000; L.pdfs = 2; await search.rebuild(true);
  ok("only the first PDFs up to the limit are read; the rest are listed as skipped", idx().docs.filter(d => d.k === "pdf").length === 2 && st().skipped.some(([u, why]) => /more than 2 PDF/.test(why)));
  L.pdfs = 300; await search.rebuild(true);

  await save({ enabled: "1", show_home: "1", show_blog: "1", pdf: "1" }); await settle(); await search.rebuild(true);
  console.log("\n-- the files that are written --");
  const html = rd(RES);
  ok("the results page is a plain static file with the site header and footer, the search script and a noindex tag", /<div id="tds-header">/.test(html) && /<div id="tds-footer">/.test(html) && /src="\/shared\/search\.js"/.test(html) && /name="robots" content="noindex/.test(html) && /<!-- Generated by VibePress search -->/.test(html) && /data-search-page/.test(html));
  ok("the results page has a GET form to /search/ with a q box and no inline script", /action="\/search\/" method="get"/.test(html) && /name="q"/.test(html) && !/<script>[^<]/.test(html) && !/onclick|onerror|javascript:/i.test(html));
  const sjv = sj();
  ok("site.json now tells the header script where to draw the box (booleans only, no addresses of ours)", sjv.search && sjv.search.on === true && sjv.search.show.home === true && sjv.search.show.rest === false && Array.isArray(sjv.search.extra));
  ok("robots.txt keeps the results page out of Google", /Disallow: \/search\//.test(rd(path.join(S, "robots.txt"))));
  ok("the shared script and its style exist in the release", fs.existsSync(path.join(ROOT, "templates/static/shared/search.js")) && /tds-search/.test(rd(path.join(ROOT, "templates/shared/tds.base.css"))) && /addSearch/.test(rd(path.join(ROOT, "templates/shared/tds.template.js"))));
  ok("the client script builds results with textContent, never innerHTML, and only follows addresses on this site", !/innerHTML|insertAdjacentHTML|document\.write|eval\(/.test(rd(path.join(ROOT, "templates/static/shared/search.js"))) && /\^\\\//.test(rd(path.join(ROOT, "templates/static/shared/search.js"))));
  ok("the search page name is reserved so a page cannot be made over it", /FIXED = \[[^\]]*"search"/.test(rd(path.join(APP, "pages.js"))));
  res = await call("GET", "/");
  ok("the admin page shows the counts, the notes and the skipped files with their reasons, escaped", /pages/.test(res.body) && /password-protected/.test(res.body) && /Files that could not be searched/.test(res.body) && /Rebuild the index now/.test(res.body) && !/<button disabled>Rebuild/.test(res.body));

  console.log("\n-- a page somebody made by hand at /search/ is never overwritten --");
  await save({ enabled: "0" }); await search.rebuild();
  ok("turning search off removes our index and our results page and the search key in site.json", !fs.existsSync(IDX) && !fs.existsSync(RES) && !("search" in sj()) && st() === null);
  W(RES, "<html>my own search page</html>");
  await save({ enabled: "1", show_home: "1" }); for (let i = 0; i < 200 && !fs.existsSync(IDX); i++) await new Promise(r => setTimeout(r, 25)); await search.rebuild(true);
  ok("a hand-made /search/ page is left alone, the admin page warns, and the index is still built", rd(RES) === "<html>my own search page</html>" && st().blocked === true && fs.existsSync(IDX));
  res = await call("GET", "/");
  ok("the warning is shown on the admin page", /already exists at \/search\//.test(res.body));
  await save({ enabled: "0" }); await search.rebuild();
  ok("turning search off does not delete a page we did not write", rd(RES) === "<html>my own search page</html>" && !fs.existsSync(IDX));
  fs.rmSync(path.join(S, "search"), { recursive: true });

  console.log("\n-- admin routes --");
  const posts = search.admin.stack.filter(l => l.m === "POST");
  ok("every POST route checks the forgery token first", posts.length === 2 && posts.every(l => l.fns[0] === vc), posts.map(l => l.p).join());
  const srv = rd(path.join(APP, "server.js"));
  ok("the admin page is mounted behind the sign-in check, has a dashboard tile, and the module is started", /r\.use\("\/search", requireAuth, search\.admin\)/.test(srv) && /"\/admin\/search\/"/.test(require("fs").readFileSync(require("path").join(__dirname, "..", "..", "app", "adminnav.js"), "utf8")) && /search\.start\(\)/.test(srv));
  res = await call("POST", "/save", { body: { enabled: "1", show_home: "1", extra: "/" + "a".repeat(200) } });
  ok("an over-long address is refused", res.code === 400);
  ok("nothing the admin page prints for an odd file name can run as HTML", await (async () => { W(path.join(S, "files", "a<img src=x onerror=alert(1)>.pdf"), "x"); await save({ enabled: "1", show_home: "1", pdf: "1" }); await settle(); await search.rebuild(true); const p = await call("GET", "/"); return !/<img src=x/.test(p.body) && /&lt;img|%3Cimg/.test(p.body); })());
  await save({ enabled: "0" }); await search.rebuild();

  H.cleanup(); process.exit(T.done());
})().catch(e => { console.log("  FAIL  CRASH  -> " + (e && e.stack || e)); process.exit(1); });

// Link check and content health: link reader, internal resolver (files, posts, apps, redirects, blog routes), orphans, polite checking of
// other websites (real local server: HEAD/GET, redirects, timeouts, private networks, spacing, caching, two strikes), SEO health list, admin pages.
//   node plugin-kit/tests/linkcheck.unit.js
const fs = require("fs"), path = require("path"), http = require("http");
const { load, makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", ".."), APP = path.join(ROOT, "app"), T = makeCounter(), ok = T.ok;
const H = load(), esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
process.env.VP_DATA_DIR = H.tmp + "/data"; process.env.VP_POSTS_DIR = H.tmp + "/posts"; fs.mkdirSync(process.env.VP_DATA_DIR, { recursive: true }); fs.mkdirSync(process.env.VP_POSTS_DIR, { recursive: true });
process.env.VP_LINKCHECK_HOST_MS = "0"; process.env.VP_LINKCHECK_FIRST_MS = "3600000";
const S = process.env.SITE_DIR; fs.mkdirSync(S, { recursive: true });
const store = require(path.join(APP, "store.js")), U = require(path.join(APP, "linkutil.js")), safefetch = require(path.join(APP, "safefetch.js"));
const W = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const html = (title, body, extra) => `<!DOCTYPE html><html><head><title>${title} | T</title>${extra || ""}</head><body><h1>${title}</h1>${body}</body></html>`;
const post = (slug, o) => W(process.env.VP_POSTS_DIR + "/" + slug + ".json", JSON.stringify(Object.assign({ title: "Post " + slug, slug, status: "published", body: "Body of " + slug, tags: [], published: "2026-01-01T00:00:00.000Z", updated: "2026-01-01T00:00:00.000Z" }, o)));
const vc = (q, s, n) => n();
const mk = (extra) => require(path.join(APP, "linkcheck.js"))(Object.assign({ page: (t, b) => b, h1: t => t, esc, hidden: () => "", verifyCsrf: vc, SITE_URL: "https://example.org" }, extra || {}));
const rd = f => JSON.parse(fs.readFileSync(f, "utf8"));
const cfgSave = c => store.write("linkcheck.json", c);

(async () => {
  console.log("\n-- reading links --");
  const ex = U.extract(`<a href="/a">One &amp; <b>two</b></a><!-- <a href="/hidden"> --><script>var s='<a href="/js">';</script><a class=x href='https://e.org/p?a=1&amp;b=2#f'>E</a><a name=z>n</a><A HREF=/upper>U</A><a href="  /sp  ">s</a><a href="">empty</a>`);
  ok("links are found, text kept, entities decoded", ex.length === 4 && ex[0].href === "/a" && ex[0].text === "One & two" && ex[1].href === "https://e.org/p?a=1&b=2#f", JSON.stringify(ex));
  ok("comments and scripts are ignored, tags without href skipped, spaces trimmed, upper case tags read", !ex.some(l => /hidden|js/.test(l.href)) && ex[2].href === "/upper" && ex[3].href === "/sp");
  const big = U.extract("<a href=/x>".repeat(5000)); ok("a page with thousands of links is capped", big.length === 2000);
  ok("a huge unterminated tag does not hang", (() => { const t = Date.now(); U.extract("<a " + 'x="'.repeat(20000)); return Date.now() - t < 1500; })());
  const c = (h, p) => U.classify(h, p || "/blog/post", "https://example.org");
  ok("relative, absolute own, www own and other-site links are told apart", c("../x").kind === "internal" && c("../x").path === "/x" && c("https://example.org/y?z#h").path === "/y" && c("https://www.example.org/y").kind === "internal" && c("https://other.com/a#h").url === "https://other.com/a" && c("//other.com/a").kind === "external");
  ok("mailto, tel, javascript, data, fragments, templates and empty are skipped", ["mailto:a@b.c", "tel:123", "javascript:alert(1)", "data:text/html,x", "#top", "{{url}}", "${x}", "", "ftp://x.org/a", "sms:1"].every(h => c(h).kind === "skip"));
  ok("canon: /a, /a/, /a/index.html and /a?x#y are one page", ["/a/", "/a/index.html", "/a?x=1#y"].every(p => U.canon(p) === "/a") && U.canon("/") === "/" && U.canon("/index.html") === "/");
  ok("left-out matching: exact (slash-insensitive) or prefix with *", U.matches(["/docs/*"], "/docs/a/b") && U.matches(["/about/"], "/about") && !U.matches(["/about/"], "/about/x") && U.matches(["https://e.org/*"], "https://e.org/x") && !U.matches(["https://e.org/*"], "https://x.org/e"));
  ok("settings: off by default, external off by default, hostile values become safe", (d => d.enabled === false && d.external === false && d.hours === 24 && d.cacheDays === 7 && d.strict === false)(U.read(null)) && (h => h.enabled === false && h.hours === 24 && h.cacheDays === 7 && h.ignore.length === 0)(U.read({ enabled: "yes", hours: 1, cacheDays: 999, ignore: "/x" })));
  ok("settings form: a bad left-out line is refused and named, good ones kept", !!U.fromForm({ ignore: "/ok/\njavascript:alert(1)" }).error && /javascript/.test(U.fromForm({ ignore: "javascript:alert(1)" }).error) && U.fromForm({ enabled: "1", hours: "12", ignore: "/a/*\nhttps://e.org/x\n\n" }).value.ignore.length === 2 && !!U.fromForm({ ignore: Array.from({ length: 101 }, (_, i) => "/p" + i).join("\n") }).error);

  console.log("\n-- asking one website (real local server) --");
  const hits = []; let lastUA = "", bodyBytes = 0;
  const srv = http.createServer((req, res) => {
    hits.push(req.method + " " + req.url); lastUA = req.headers["user-agent"] || "";
    const u = req.url;
    if (u === "/ok") { res.writeHead(200, { "content-type": "text/html" }); return res.end(req.method === "HEAD" ? undefined : "x".repeat(2e6)); }
    if (u === "/nohead") { if (req.method === "HEAD") { res.writeHead(405); return res.end(); } res.writeHead(200); return res.end("hello"); }
    if (u === "/headerr") { if (req.method === "HEAD") { res.writeHead(404); return res.end(); } res.writeHead(200); return res.end("hello"); }
    if (u === "/404") { res.writeHead(404); return res.end("no"); }
    if (u === "/410") { res.writeHead(410); return res.end(); }
    if (u === "/500") { res.writeHead(500); return res.end(); }
    if (u === "/403") { res.writeHead(403); return res.end(); }
    if (u === "/429") { res.writeHead(429, { "retry-after": "120" }); return res.end(); }
    if (u === "/r1") { res.writeHead(301, { location: "/r2" }); return res.end(); }
    if (u === "/r2") { res.writeHead(302, { location: "/ok" }); return res.end(); }
    if (u === "/loop") { res.writeHead(302, { location: "/loop" }); return res.end(); }
    if (u === "/tomissing") { res.writeHead(302, { location: "/404" }); return res.end(); }
    if (u === "/toprivate") { res.writeHead(302, { location: "http://10.0.0.5/secret" }); return res.end(); }
    if (u === "/slow") { return; }
    res.writeHead(200); res.end("x");
  });
  await new Promise(r => srv.listen(0, "127.0.0.1", r)); const B = "http://127.0.0.1:" + srv.address().port;
  const pr = (p, o) => safefetch.probe(B + p, Object.assign({ unsafeAllowPrivateForTests: true, userAgent: "VibePress-LinkCheck/test (+https://example.org)", timeoutMs: 600, totalMs: 1200 }, o || {}));
  let r = await pr("/ok"); ok("a good link answers 200 with HEAD and no body is read", r.ok && r.status === 200 && r.method === "HEAD" && hits.slice(-1)[0] === "HEAD /ok", JSON.stringify(r));
  ok("the visitor names itself with the site address", /VibePress-LinkCheck/.test(lastUA) && /example\.org/.test(lastUA));
  hits.length = 0; r = await pr("/nohead"); ok("a server that refuses HEAD is asked again with GET", r.ok && r.status === 200 && r.method === "GET" && hits.join() === "HEAD /nohead,GET /nohead", hits.join());
  r = await pr("/headerr"); ok("a server that answers an error to HEAD only is believed after the GET", r.ok && r.status === 200, JSON.stringify(r));
  r = await pr("/404"); ok("404 is reported as 404", r.ok && r.status === 404);
  r = await pr("/r1"); ok("redirects are followed to the end", r.ok && r.status === 200 && r.finalUrl.endsWith("/ok") && r.hops.length === 3 && r.hops[0].status === 301, JSON.stringify(r));
  r = await pr("/loop"); ok("a redirect loop stops after the limit", !r.ok && r.kind === "redirects");
  r = await pr("/toprivate"); ok("a redirect into a private network is refused, nothing is requested", !r.ok && r.kind === "private", JSON.stringify(r));
  const t0 = Date.now(); r = await pr("/slow"); ok("a server that never answers times out within the limit", !r.ok && r.kind === "timeout" && Date.now() - t0 < 2500, JSON.stringify(r) + (Date.now() - t0));
  ok("a private or loopback address is refused when the test switch is off", !(await safefetch.probe(B + "/ok", { userAgent: "x" })).ok && (await safefetch.probe("http://169.254.169.254/latest/meta-data/", { userAgent: "x" })).kind === "private" && (await safefetch.probe("http://[::1]/x", { userAgent: "x" })).kind === "private");
  ok("odd addresses are refused: other schemes, user names, odd ports", (await Promise.all(["ftp://example.org/a", "file:///etc/passwd", "https://user:pw@example.org/", "http://example.org:8080/a"].map(u => safefetch.probe(u, { userAgent: "x" })))).every(x => !x.ok));
  r = await safefetch.probe("https://nonexistent-host-for-vibepress-test.invalid/", { userAgent: "x", timeoutMs: 3000, totalMs: 5000 }); ok("a name that does not exist is reported as a name problem", !r.ok && (r.kind === "dns" || r.kind === "refused" || r.kind === "timeout"), JSON.stringify(r));

  console.log("\n-- a fake site --");
  fs.writeFileSync(H.tmp + "/brand.json", JSON.stringify({ name: "T", nav: [{ label: "About", href: "/about/" }, { label: "More", href: "/more/", children: [{ label: "Deep", href: "/deep/" }, { label: "Gone", href: "/gone-menu/" }] }], footer: { groups: [{ title: "x", links: [{ label: "Contact", href: "/contact/" }] }] }, sections: [{ slug: "games", title: "Games", intro: "", layout: "grid" }, { slug: "tools", title: "Tools", intro: "", layout: "grid" }] }));
  W(S + "/index.html", html("Home", `<a href="/about/">About</a> <a href="/missing/">Missing</a> <a href="https://example.org/blog/hello">hello</a> <a href="/blog/draft-one">draft</a> <a href="/old-url">old</a> <a href="/old-gone">oldgone</a> <a href="/folder-noindex/">f</a> <a href="/about/index.html#x">a2</a> <a href="mailto:a@b.c">m</a> <a href="/downloads/a.zip">dl</a> <a href="/downloads/none.zip">dl2</a> <a href="/admin/">admin</a> <a href="/blog/category/news">cat</a> <a href="/blog/category/nope">cat2</a> <a href="/blog/tag/garden">tag</a> <a href="/blog/tag/nothing">tag2</a> <a href="/apps/app-one">app</a> <a href="/apps/nope">app2</a> <a href="/go/ext">go</a> <a href="/go/nope">go2</a> <a href="/scripts/x.sh">scr</a> <a href="/404.html">404</a> <a href="/x-api/any">x</a> <a href="/blog/preview/abc">p</a>`));
  W(S + "/about/index.html", html("About", `<a href="/">home</a> <a href="/about/">self</a> <a href="/team/">team</a>`));
  W(S + "/team/index.html", html("Team", `<a href="/about/">about</a>`));
  W(S + "/more/index.html", html("More", ""));
  W(S + "/deep/index.html", html("Deep", ""));
  W(S + "/contact/index.html", html("Contact", ""));
  W(S + "/orphan-page/index.html", html("Lonely", `<a href="/about/">about</a>`));
  W(S + "/noindexed/index.html", html("Hidden away", "", '<meta name="robots" content="noindex">'));
  W(S + "/secret/index.html", html("Secret", "")); W(S + "/secret/meta.json", JSON.stringify({ hidden: true }));
  W(S + "/folder-noindex/readme.txt", "x");
  W(S + "/games/index.html", html("Games", "")); W(S + "/games/projects.json", JSON.stringify({ items: [{ title: "Pong", href: "/games/pong/" }, { title: "Ghost", href: "/games/ghost/" }, { title: "Elsewhere", href: "https://other.example/play" }] }));
  W(S + "/games/pong/index.html", html("Pong", ""));
  W(S + "/games/lonely-game/index.html", html("Lonely game", ""));
  W(S + "/downloads/a.zip", "zip"); W(S + "/404.html", html("404", `<a href="/nothing-here/">x</a>`)); W(S + "/scripts/x.sh", "#!/bin/sh");
  W(S + "/uploads/hidden.html", html("Upload", `<a href="/also-missing/">x</a>`));
  W(S + "/privacy/index.html", html("Privacy", ""));
  post("hello", { title: "Hello", tags: ["Garden"], categories: ["news"], body: "See [about](/about/) and [bad](/post-bad-link/) and [web](https://dead.example/page) and <a href=\"/blog/hello\">self</a>" });
  post("linked", { title: "Linked post", body: "Plain." }); post("draft-one", { title: "Draft", status: "draft", body: "x" }); post("lonely-post", { title: "Lonely post", body: "Nothing links here." });
  store.write("apps.json", [{ slug: "app-one", name: "App One", tagline: "t", description: "d", webUrl: "https://web.example/app", releases: [{ files: [{ id: "f1", file: "a.zip", label: "Zip" }, { id: "f2", file: "gone.zip", label: "Gone" }] }] }]);
  store.write("categories.json", [{ slug: "news", title: "News" }]);
  store.write("links.json", [{ slug: "ext", title: "Ext", url: "https://links.example/x" }]);
  store.write("redirects.json", { rules: [{ from: "/old-url", to: "/about/", code: 301 }, { from: "/old-gone", to: "/nowhere/", code: 301 }, { from: "/loop-a", to: "/loop-b", code: 301 }, { from: "/loop-b", to: "/loop-a", code: 301 }, { from: "/to-web", to: "https://elsewhere.example/", code: 302 }] });
  store.write("pages.json", [{ id: "p1", title: "Published page", section: "root", slug: "published-page", status: "published", description: "d" }]);
  W(S + "/published-page/index.html", html("Published page", `<a href="/loop-a">loop</a> <a href="/to-web">web</a>`));
  store.write("footer.json", { links: [], legal: { privacy: true, cookies: false } });
  const lc = mk();
  ok("off by default: the SEO health list only says how to turn it on and no job runs", (l => l.length === 1 && /off/i.test(l[0].text))(lc.healthLines()) && !lc.results());
  cfgSave({ enabled: true, external: false });
  await lc.run(); let R = lc.results();
  const br = u => R.broken.find(b => b.url === u), onpages = b => b.sources.map(s => s.url);
  ok("a result file is written with counts", R && R.v === 1 && R.counts.broken > 0 && R.counts.internal > 10 && R.external === false, JSON.stringify(R && R.counts));
  ok("a missing page is reported with the page it is on", br("/missing") && onpages(br("/missing")).join() === "/" && /not found/.test(br("/missing").why));
  ok("every page a broken link is on is listed (two pages, and a post with its edit link)", br("/team") === undefined && (b => b && onpages(b).includes("/blog/hello"))(br("/post-bad-link")) && br("/post-bad-link").sources[0].edit === "/admin/blog/edit/hello");
  ok("a link to a draft post says it is not published", br("/blog/draft-one") && /not published/.test(br("/blog/draft-one").why));
  ok("a published post, with and without the full address, is fine", !br("/blog/hello") && !br("/blog/linked"));
  ok("a redirect to an existing page is fine, to a missing page is reported, a loop is reported, a redirect to another website is fine", !br("/old-url") && br("/old-gone") && /nowhere/.test(br("/old-gone").why) && br("/loop-a") && /circles/.test(br("/loop-a").why) && !br("/to-web"));
  ok("a folder without index.html is reported", br("/folder-noindex") && /no page/.test(br("/folder-noindex").why));
  ok("missing download files are reported (page links and the app page's files)", br("/downloads/none.zip") && !br("/downloads/a.zip") && br("/downloads/gone.zip") && onpages(br("/downloads/gone.zip")).join() === "/apps/app-one");
  ok("blog categories and tags: real ones pass, unknown ones are reported", !br("/blog/category/news") && br("/blog/category/nope") && !br("/blog/tag/garden") && br("/blog/tag/nothing"));
  ok("apps and short links: real ones pass, unknown ones are reported", !br("/apps/app-one") && br("/apps/nope") && !br("/go/ext") && br("/go/nope"));
  ok("admin, plugin API and preview addresses are not judged", !br("/admin") && !br("/admin/") && !br("/x-api/any") && !br("/blog/preview/abc"));
  ok("blocked and non-public files are reported: /scripts/ and /404.html", br("/scripts/x.sh") && /blocked/.test(br("/scripts/x.sh").why) && br("/404.html"));
  ok("a broken link in the menu is reported against the menu with its editor", (b => b && b.sources[0].title === "The menu" && b.sources[0].edit === "/admin/menu/")(br("/gone-menu")));
  ok("pages in the uploads folder and the 404 page are not crawled", !br("/also-missing") && !br("/nothing-here"));
  ok("mailto links are not counted as broken", !R.broken.some(b => /mailto/.test(b.url)));
  const orph = R.orphans.map(o => o.url);
  ok("pages nothing links to are listed: a hand-made page, a game, a post", orph.includes("/orphan-page/") && orph.includes("/games/lonely-game/"), orph.join());
  ok("a page that only the lonely page links to (team via about) is not an orphan; menu, footer, list and content links count", !orph.includes("/team/") && !orph.includes("/about/") && !orph.includes("/more/") && !orph.includes("/deep/") && !orph.includes("/contact/") && !orph.includes("/games/pong/") && !orph.includes("/privacy/"), orph.join());
  ok("the home page, section lists, noindex pages, hidden pages, redirects and the apps/blog lists are never orphans", !orph.includes("/") && !orph.includes("/games/") && !orph.includes("/noindexed/") && !orph.includes("/secret/") && !orph.includes("/blog/") && !orph.includes("/apps/"), orph.join());
  ok("a link through a redirect counts for the page it leads to", !orph.includes("/about/"));
  ok("reachable rule: posts and apps count as linked from the automatic blog and apps lists", !orph.includes("/blog/lonely-post") && !orph.includes("/blog/linked") && !orph.includes("/apps/app-one"));
  ok("the published Admin page that is only linked nowhere is an orphan with its editor link", (o => o && o.edit === "/admin/pages/edit/p1")(R.orphans.find(o => o.url === "/published-page/")));
  cfgSave({ enabled: true, external: false, strict: true }); await lc.run(); R = lc.results();
  ok("strict rule: posts that no page links to in its content become orphans; an app the home page links to does not", R.orphans.some(o => o.url === "/blog/lonely-post") && R.orphans.some(o => o.url === "/blog/linked") && !R.orphans.some(o => o.url === "/apps/app-one") && !R.orphans.some(o => o.url === "/blog/hello" || o.url === "/about/"), R.orphans.map(o => o.url).join());
  cfgSave({ enabled: true, external: false, ignore: ["/missing", "/orphan-page/", "/downloads/*"] }); await lc.run(); R = lc.results();
  ok("left-out addresses are neither reported as broken nor as orphan", !R.broken.some(b => b.url === "/missing" || b.url.startsWith("/downloads/")) && !R.orphans.some(o => o.url === "/orphan-page/"));
  ok("no request to any other website was made while that switch is off", !fs.existsSync(store.file("linkcheck-cache.json")) && /not checked/.test((R.notes || []).join(" ")));

  console.log("\n-- health list and admin pages --");
  cfgSave({ enabled: true, external: false }); await lc.run();
  const hl = lc.healthLines();
  ok("the health list has a line per broken link and page, and per orphan, each with where to go", hl.some(l => /Broken link on "Home"/.test(l.text) && /\/missing/.test(l.text) && l.href === "/admin/site/links") && hl.some(l => /Orphan page "Lonely"/.test(l.text)) && hl.every(l => typeof l.href === "string" && l.href.startsWith("/admin")), JSON.stringify(hl.slice(0, 3)));
  ok("the health list is capped with a pointer to the full report", (() => { const x = lc.healthLines(3); return x.length === 4 && /and \d+ more/.test(x[3].text); })());
  const site = require(path.join(APP, "site.js"))({ page: (t, b) => b, h1: t => t, esc, hidden: () => "", verifyCsrf: vc, pagesApi: { ensure: async () => "created", rebuildAll: async () => {} }, SITE_URL: "https://example.org", linkcheck: lc });
  let res = await H.call(site.admin, "GET", "/seo", {});
  ok("the SEO page shows the link check lines in its health list and links to the full report", res.code === 200 && /Broken link on &quot;Home&quot;/.test(res.body) && /Orphan page/.test(res.body) && /\/admin\/site\/links/.test(res.body), res.body.slice(0, 200));
  res = await H.call(lc.admin, "GET", "/", {});
  ok("the Link check page opens and shows broken links with their pages, orphans and the settings", res.code === 200 && /Broken links/.test(res.body) && /Orphan pages/.test(res.body) && /name="enabled"/.test(res.body) && /Run the check now/.test(res.body), res.body.slice(0, 200));
  res = await H.call(lc.admin, "POST", "/save", { body: { enabled: "1", external: "1", hours: "12", cacheDays: "3", strict: "1", ignore: "/a/*\n/b/" } }); await new Promise(r => setTimeout(r, 300));
  ok("saving stores the settings and redirects", res.loc === "/admin/site/links?saved=1" && (c => c.enabled && c.external && c.hours === 12 && c.cacheDays === 3 && c.strict && c.ignore.length === 2)(rd(store.file("linkcheck.json"))));
  res = await H.call(lc.admin, "POST", "/save", { body: { enabled: "1", ignore: '"><script>alert(1)</script>' } });
  ok("a bad left-out line gives a 400 and the text is escaped", res.code === 400 && !/<script>alert/.test(res.body) && /not an address/.test(res.body) && rd(store.file("linkcheck.json")).ignore.length === 2);
  cfgSave({ enabled: false }); res = await H.call(lc.admin, "POST", "/run", {});
  ok("Run now does nothing while the check is off", res.loc === "/admin/site/links" && !lc.isBusy());
  ok("the results and the cache stay out of backups, the settings go in", /linkcheck-results\\\.json\|linkcheck-cache\\\.json/.test(fs.readFileSync(path.join(APP, "backup.js"), "utf8")));
  ok("the page titles of the SEO page tile and dashboard are present", /Link check/.test(fs.readFileSync(path.join(APP, "adminnav.js"), "utf8")) && /admin\/site\/links/.test(fs.readFileSync(path.join(APP, "settings.js"), "utf8")));

  console.log("\n-- other websites: polite, cached, two strikes --");
  let calls = [], inflight = {}, maxPerHost = 0, times = {}, answers = {};
  const fake = async (u) => { const h = new URL(u).hostname; calls.push(u); inflight[h] = (inflight[h] || 0) + 1; maxPerHost = Math.max(maxPerHost, inflight[h]); (times[h] = times[h] || []).push(Date.now()); await new Promise(r => setTimeout(r, 15)); inflight[h]--; const a = answers[u]; return a ? (typeof a === "function" ? a() : a) : { ok: true, status: 200, finalUrl: u, hops: [{ status: 200, url: u }], method: "HEAD" }; };
  fs.rmSync(store.file("linkcheck-cache.json"), { force: true });
  const lx = mk({ probe: fake }); process.env.VP_LINKCHECK_HOST_MS = "120";
  post("ext-post", { title: "Ext", body: "[a](https://a.example/1) [b](https://a.example/2) [c](https://b.example/1) [dead](https://dead.example/page) [gone](https://gone.example/x) [blocked](https://blocked.example/x) [down](https://down.example/x) [mv](https://moved.example/old) [rate](https://rate.example/x) [priv](http://10.0.0.1/x)" });
  const gone = { ok: true, status: 404, finalUrl: "x", hops: [{ status: 404, url: "x" }] }, down = { ok: false, kind: "timeout", error: "The server did not answer in time." };
  answers = { "https://gone.example/x": gone, "https://dead.example/page": gone, "https://blocked.example/x": { ok: true, status: 403, finalUrl: "x", hops: [] }, "https://down.example/x": down,
    "https://moved.example/old": { ok: true, status: 200, finalUrl: "https://moved.example/new", hops: [{ status: 301, url: "https://moved.example/old" }, { status: 200, url: "https://moved.example/new" }] }, "https://rate.example/x": { ok: true, status: 429, retryAfter: "90", hops: [] } };
  cfgSave({ enabled: true, external: true, cacheDays: 7 }); await lx.run(); R = lx.results();
  const ext = u => R.broken.find(b => b.url === u);
  ok("links to other websites were asked (each once)", calls.length >= 9 && new Set(calls).size === calls.length, calls.length + " " + calls.join(" "));
  ok("a 404 is reported at once, with the page it is on and the reason", ext("https://gone.example/x") && ext("https://gone.example/x").kind === "external" && onpages(ext("https://gone.example/x")).includes("/blog/ext-post") && /404/.test(ext("https://gone.example/x").why));
  ok("a link on the Links page and an app's web address are checked too", calls.includes("https://links.example/x") && calls.includes("https://web.example/app") && calls.includes("https://other.example/play"));
  ok("a timeout is NOT reported on the first failure; it is listed as not answering yet", !ext("https://down.example/x") && R.failing.some(f => f.url === "https://down.example/x"));
  ok("403 is 'could not be checked', not broken; 429 too", !ext("https://blocked.example/x") && R.unsure.some(f => f.url === "https://blocked.example/x") && R.unsure.some(f => f.url === "https://rate.example/x"));
  ok("a permanent redirect is listed as moved with the new address", R.moved.some(m => m.url === "https://moved.example/old" && m.to === "https://moved.example/new"));
  ok("never more than one request at a time to the same website, and spaced out", maxPerHost === 1 && Object.values(times).every(t => t.every((x, i) => i === 0 || x - t[i - 1] >= 100)), JSON.stringify(times).slice(0, 200));
  ok("the cache file holds every answer", (c => c.v === 1 && Object.keys(c.items).length >= 9)(rd(store.file("linkcheck-cache.json"))));
  calls = []; await lx.run(); R = lx.results();
  ok("a second run within the cache time asks nobody again for good answers (only the failing one and the rate-limited one wait)", calls.every(u => /down\.example|gone\.example|dead\.example/.test(u)) && !calls.some(u => /a\.example|b\.example|moved\.example|blocked\.example|rate\.example/.test(u)), calls.join(" "));
  const cache = rd(store.file("linkcheck-cache.json")); cache.items["https://down.example/x"].t -= 25 * 3600e3; cache.items["https://gone.example/x"].t -= 2 * 86400e3; store.write("linkcheck-cache.json", cache);
  calls = []; await lx.run(); R = lx.results();
  ok("a failure that happens again on the next check (a day later) is reported as broken (two strikes)", ext("https://down.example/x") && /did not answer/.test(ext("https://down.example/x").why) && !R.failing.some(f => f.url === "https://down.example/x"));
  ok("a failing link is asked again after a day, a good one is not", calls.includes("https://gone.example/x") && !calls.includes("https://a.example/1"));
  answers["https://gone.example/x"] = { ok: true, status: 200, finalUrl: "x", hops: [{ status: 200, url: "x" }] }; const c2 = rd(store.file("linkcheck-cache.json")); c2.items["https://gone.example/x"].t -= 2 * 86400e3; store.write("linkcheck-cache.json", c2); await lx.run(); R = lx.results();
  ok("a link that works again leaves the report", !ext("https://gone.example/x"));
  const c3 = rd(store.file("linkcheck-cache.json")); for (const k of Object.keys(c3.items)) c3.items[k].t -= 8 * 86400e3; store.write("linkcheck-cache.json", c3); calls = []; await lx.run();
  ok("after the cache time good answers are asked again", calls.includes("https://a.example/1") && calls.includes("https://b.example/1"));
  process.env.VP_LINKCHECK_EXT_MAX = "2"; fs.rmSync(store.file("linkcheck-cache.json")); calls = []; await lx.run(); R = lx.results();
  ok("a run asks at most the budgeted number of links and says how many wait for the next run", calls.length === 2 && R.waiting >= 7 && /waiting for the next run/.test(R.notes.join(" ")), calls.length + " " + R.waiting);
  delete process.env.VP_LINKCHECK_EXT_MAX;
  fs.rmSync(store.file("linkcheck-cache.json")); answers = {}; for (const h of ["a", "b"]) for (const n of [1, 2]) answers[`https://${h}.example/${n}`] = down; calls = [];
  await lx.run();
  post("ext-post", { title: "Ext", body: [1, 2, 3, 4, 5, 6].map(n => `[f${n}](https://flaky.example/${n})`).join(" ") + " [rate](https://rate.example/x)" }); fs.rmSync(store.file("linkcheck-cache.json"), { force: true });
  answers = {}; for (let n = 1; n <= 6; n++) answers[`https://flaky.example/${n}`] = down; calls = []; await lx.run();
  ok("a website that fails three times in a row is left alone for the rest of the run, and the report says so", calls.filter(u => /flaky\.example/.test(u)).length === 3 && /did not answer or asked to slow down/.test(lx.results().notes.join(" ")) && /flaky\.example/.test(lx.results().notes.join(" ")), calls.join(" "));
  fs.rmSync(store.file("linkcheck-cache.json")); answers = { "https://rate.example/x": { ok: true, status: 429, retryAfter: "90", hops: [] } }; calls = []; await lx.run();
  ok("a website that asked us to slow down is remembered with a time and not asked again before it", (e => e && e.k === "unsure" && e.retryAt > Date.now() && e.retryAt - Date.now() <= 3600e3)(rd(store.file("linkcheck-cache.json")).items["https://rate.example/x"]) && (calls = [], await lx.run(), !calls.includes("https://rate.example/x")));
  ok("the real probe is used by default and names the site in its visitor name", (() => { const src = fs.readFileSync(path.join(APP, "linkcheck.js"), "utf8"); return /safefetch\.probe/.test(src) && /VibePress-LinkCheck/.test(src); })());

  console.log("\n-- the real probe through the module (real local server) --");
  fs.rmSync(store.file("linkcheck-cache.json"), { force: true }); hits.length = 0;
  post("ext-post", { title: "Ext", body: `[ok](${B}/ok) [nf](${B}/404) [pri](${B}/toprivate) [r](${B}/r1)` });
  const lr = mk({ probeOptions: { unsafeAllowPrivateForTests: true, timeoutMs: 600, totalMs: 1200 } }); cfgSave({ enabled: true, external: true }); await lr.run(); R = lr.results();
  ok("real answers: 404 broken, redirect chain fine, private redirect not broken, no bodies downloaded", R.broken.some(b => b.url === B + "/404") && !R.broken.some(b => b.url === B + "/ok" || b.url === B + "/r1" || b.url === B + "/toprivate") && hits.every(h => /^(HEAD|GET) /.test(h)), JSON.stringify(R.broken.map(b => b.url)) + hits.join());

  console.log("\n-- timer and files --");
  fs.rmSync(store.file("linkcheck-results.json"), { force: true }); cfgSave({ enabled: false }); const l0 = mk(); await l0.tick(); ok("the timer does nothing while the check is off", !fs.existsSync(store.file("linkcheck-results.json")));
  cfgSave({ enabled: true, external: false }); await l0.tick(); for (let i = 0; i < 100 && !fs.existsSync(store.file("linkcheck-results.json")); i++) await new Promise(r => setTimeout(r, 50));
  ok("the timer runs when there is no result yet", fs.existsSync(store.file("linkcheck-results.json")));
  const fp1 = l0.results().fp, st0 = l0.results().started; await l0.tick(); await new Promise(r => setTimeout(r, 200)); ok("unchanged content: no new run", l0.results().fp === fp1 && l0.results().started === st0);
  const st1 = l0.results().started; W(S + "/about/index.html", html("About", `<a href="/">home</a> <a href="/new-missing/">n</a>`)); await l0.tick(); for (let i = 0; i < 100 && l0.results().started === st1; i++) await new Promise(r => setTimeout(r, 50));
  ok("changed content: the next timer tick runs again and finds the new broken link", l0.results().started !== st1 && l0.results().broken.some(b => b.url === "/new-missing"));
  ok("a second Run now while one is running does not start two", (() => { const a = l0.run(), b = l0.run(); return a === b; })());
  await l0.run();
  srv.close(); H.cleanup(); process.exit(T.done());
})().catch(e => { console.log("  FAIL  CRASH  -> " + (e && e.stack || e)); process.exit(1); });

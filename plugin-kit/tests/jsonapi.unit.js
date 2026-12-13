// Public read-only JSON API: what is published and what never is, versioning, paging, change detection, removal, safety, the admin page,
// and (where nginx is installed) the real headers.   node plugin-kit/tests/jsonapi.unit.js
const fs = require("fs"), path = require("path"), http = require("http"), { spawn } = require("child_process");
const { load, makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", ".."), APP = path.join(ROOT, "app"), T = makeCounter(), ok = T.ok, rd = f => fs.readFileSync(f, "utf8");
const H = load(), esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
process.env.VP_DATA_DIR = H.tmp + "/data"; process.env.VP_POSTS_DIR = H.tmp + "/posts"; process.env.VP_POSTS_CHECK_MS = "0";
fs.mkdirSync(process.env.VP_DATA_DIR, { recursive: true }); fs.mkdirSync(process.env.VP_POSTS_DIR, { recursive: true });
const S = process.env.SITE_DIR; fs.mkdirSync(S, { recursive: true });
const store = require(path.join(APP, "store.js")), postindex = require(path.join(APP, "postindex.js"));
const URL_ = "https://example.org", api = require(path.join(APP, "jsonapi.js"))({ page: (t, b) => b, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, s, n) => n(), SITE_URL: URL_ });
const OUT = S + "/api/v1", J = f => JSON.parse(rd(OUT + "/" + f)), has = f => fs.existsSync(OUT + "/" + f);
const W = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const call = (m, p, o) => H.call(api.admin, m, p, o || {});
const post = (slug, o) => { const rec = Object.assign({ slug, title: "Post " + slug, body: "Hello **world** ![pic](/uploads/a.webp) [link](/blog/x)\n\n<script>alert(1)</script>", status: "published", published: "2026-01-02T00:00:00.000Z", updated: "2026-01-03T00:00:00.000Z", tags: ["Tea", "Cake"], author: "u123", comments: false, preview: { token: "SECRETTOKEN" }, history: [{ t: "old body OLDSECRET" }] }, o || {}); W(process.env.VP_POSTS_DIR + "/" + slug + ".json", JSON.stringify(rec)); postindex.forDir(process.env.VP_POSTS_DIR).touch(slug); };
const page = o => Object.assign({ id: "p" + Math.random(), section: "root", title: "T", slug: "t", description: "d", kind: "text", status: "published", content: "Some *text*", created: "2026-01-01T00:00:00.000Z", updated: "2026-01-02T00:00:00.000Z", history: [{ x: "PAGEHIST" }] }, o);

(async () => {
  console.log("\n-- off by default --");
  api.start(); await api.rebuild();
  ok("nothing is written while the API is off", !fs.existsSync(S + "/api"));
  let res = await call("GET", "/"); ok("the admin page says it is off and the rebuild button is disabled", res.code === 200 && /Off<\/option>|selected>Off/.test(res.body) && /<button disabled>Rebuild/.test(res.body));

  console.log("\n-- the content --");
  post("live-one"); post("draft-one", { status: "draft" }); post("future", { status: "scheduled", publishAt: new Date(Date.now() + 864e5).toISOString().replace(/\.\d+Z/, ".000Z") });
  post("past", { status: "scheduled", publishAt: new Date(Date.now() - 864e5).toISOString().replace(/\.\d+Z/, ".000Z") }); post("badtime", { status: "scheduled", publishAt: "soon" });
  W(process.env.VP_POSTS_DIR + "/Bad_Name.json", JSON.stringify({ slug: "Bad_Name", title: "Odd", body: "x", status: "published" }));
  store.write("categories.json", [{ slug: "news", title: "News", intro: "" }]); post("with-cat", { categories: ["news", "gone"] });
  fs.mkdirSync(S + "/tools/open-tool", { recursive: true }); fs.mkdirSync(S + "/tools/secret-tool", { recursive: true }); W(S + "/tools/open-tool/index.html", "<title>Open</title>"); W(S + "/tools/secret-tool/index.html", "<title>Secret</title>"); W(S + "/tools/secret-tool/meta.json", '{"hidden":true}');
  W(S + "/tools/projects.json", JSON.stringify({ items: [{ title: "Open", description: "o", href: "/tools/open-tool/", updated: "2026-01-01" }, { title: "Secret", description: "s", href: "/tools/secret-tool/" }] }));
  store.write("pages.json", [page({ slug: "about", title: "About" }), page({ slug: "draft", status: "draft", title: "Draft" }), page({ slug: "noidx", kind: "html", title: "NoIdx", content: '<html><head><meta name="robots" content="noindex"></head><body>x</body></html>' }),
    page({ slug: "orphan", section: "removed", title: "Orphan" }), page({ slug: "handy", section: "tools", kind: "html", title: "Handy", content: '<!DOCTYPE html><html><head><title>Handy | Site</title><style>p{}</style></head><body><div id="tds-header"></div><main onclick="x()"><h1>Hi</h1><p style="color:red">Text <a href="javascript:alert(1)">bad</a> <a href="/about/">ok</a></p><script>alert(2)</script><iframe src="https://e.x"></iframe></main><div id="tds-footer"></div></body></html>' })]);
  W(S + "/search-index.json", JSON.stringify({ generator: "VibePress search", v: 1, built: "2026-01-01T00:00:00Z", docs: [{ u: "/about/", t: "About", k: "page", d: "", x: "about text" }, { u: "/tools/secret-tool/", t: "Secret", k: "page", d: "", x: "hidden" }, { u: "/tools/secret-tool/a.pdf", t: "S pdf", k: "pdf", d: "", x: "hid", n: 2 }, { u: "/draft/", t: "Draft", k: "page", d: "", x: "no" }, { u: "/blog/live-one", t: "Post", k: "post", d: "", x: "p" }, { u: "/private/x.pdf", t: "X", k: "pdf", d: "", x: "left out" }] }));
  store.write("search.json", { enabled: true, exclude: ["/private/*"] });
  await call("POST", "/save", { body: { enabled: "1" } }); await api.rebuild(true);
  ok("the admin page, once on, lists the files", /Rebuild the files now/.test((await call("GET", "/")).body) && api.config().enabled);

  const idx = J("index.json"), list = J("posts.json"), slugs = list.items.map(p => p.slug).sort();
  ok("index.json names the version and generator and points at every endpoint", idx.apiVersion === "1" && idx.generator === "VibePress JSON API" && idx.endpoints.posts === URL_ + "/api/v1/posts.json" && idx.endpoints.search === URL_ + "/api/v1/search.json" && /\{slug\}/.test(idx.templates.post), JSON.stringify(idx).slice(0, 300));
  ok("only public posts are listed: published, scheduled and past, with a category", slugs.join() === "live-one,past,with-cat", slugs.join());
  ok("drafts, future, bad-time and oddly named posts have no file", !has("post/draft-one.json") && !has("post/future.json") && !has("post/badtime.json") && !has("post/Bad_Name.json") && has("post/live-one.json") && has("post/past.json"));
  const all = [...Object.keys({})]; const dump = ["index.json", "posts.json", "post/live-one.json", "pages.json", "sections.json", "search.json"].map(f => rd(OUT + "/" + f)).join("");
  ok("no secret field leaks: author, preview token, history, comment switch", !/SECRETTOKEN|OLDSECRET|u123|PAGEHIST|"author"|"preview"|"comments"|"history"/.test(dump + rd(OUT + "/page/root/about.json")));
  const pj = J("post/live-one.json");
  ok("a post has clean HTML (no script), absolute picture and link addresses, plain text, tags and an excerpt", pj.apiVersion === "1" && !/<script|alert\(1\)/.test(pj.html) && pj.html.includes('src="' + URL_ + '/uploads/a.webp"') && pj.html.includes('href="' + URL_ + '/blog/x"') && /Hello world/.test(pj.text) && pj.image === URL_ + "/uploads/a.webp" && pj.tags.join() === "Tea,Cake" && /Hello world/.test(pj.excerpt) && pj.url === URL_ + "/blog/live-one", JSON.stringify(pj).slice(0, 400));
  ok("a post lists only categories that exist, with an address", J("post/with-cat.json").categories.length === 1 && J("post/with-cat.json").categories[0].url === URL_ + "/blog/category/news");
  ok("the scheduled post that is due is dated by its publish time", J("post/past.json").published === postindex.forDir(process.env.VP_POSTS_DIR).get("past").publishAt);
  const pgs = J("pages.json").items.map(p => p.section + "/" + p.slug).sort();
  ok("only published, in-section, indexable pages are listed", pgs.join() === "root/about,tools/handy", pgs.join());
  ok("no file for a draft, noindex or orphan page", !has("page/root/draft.json") && !has("page/root/noidx.json") && !has("page/removed/orphan.json"));
  const hp = J("page/tools/handy.json");
  ok("an HTML page is reduced to its body: no script, style, frame, handler, inline style, javascript: link or title text", !/script|style|iframe|onclick|javascript:|Handy \|/i.test(hp.html) && /<h1>Hi<\/h1>/.test(hp.html) && hp.html.includes('href="' + URL_ + '/about/"') && !/tds-header/.test(hp.html) && hp.url === URL_ + "/tools/handy/", hp.html);
  const sec = J("section/tools.json");
  ok("a section lists its projects but not the hidden one, and its pages", sec.items.map(i => i.title).join() === "Open" && sec.pages.map(p => p.slug).join() === "handy" && J("sections.json").items.length === 3 && J("sections.json").items.find(s => s.slug === "tools").itemCount === 1, JSON.stringify(sec).slice(0, 300));
  const sr = J("search.json");
  ok("search drops the hidden project (and its PDF), the draft page and anything left out, keeps the rest", sr.docs.map(d => d.url).sort().join() === [URL_ + "/about/", URL_ + "/blog/live-one"].join(), sr.docs.map(d => d.url).join());
  ok("search entries have url, title, kind, description and text", sr.docs.every(d => d.url && d.title && d.kind && "description" in d && "text" in d) && sr.count === 2);
  ok("no file or folder name came from outside the allowed pattern", (function w(d) { return fs.readdirSync(d, { withFileTypes: true }).every(e => /^[a-z0-9.-]+$/.test(e.name) && (!e.isDirectory() || w(d + "/" + e.name))); })(OUT));

  console.log("\n-- paging --");
  for (let i = 0; i < 120; i++) post("bulk-" + String(i).padStart(3, "0"), { published: "2026-02-01T00:00:" + String(i % 60).padStart(2, "0") + ".000Z" });
  await api.rebuild(true);
  const p1 = J("posts.json"), p3 = J("posts-3.json");
  ok("123 posts make 3 pages of 50 with links between them", p1.total === 123 && p1.pages === 3 && p1.items.length === 50 && p1.next === URL_ + "/api/v1/posts-2.json" && p1.prev === null && p3.items.length === 23 && p3.next === null && p3.prev === URL_ + "/api/v1/posts-2.json" && p3.last === URL_ + "/api/v1/posts-3.json" && !has("posts-4.json"));

  console.log("\n-- changes reach the files; hidden content is taken down --");
  const m0 = fs.statSync(OUT + "/post/live-one.json").mtimeMs; await new Promise(r => setTimeout(r, 30)); await api.rebuild(true);
  ok("a rebuild with nothing changed rewrites no file", fs.statSync(OUT + "/post/live-one.json").mtimeMs === m0);
  post("live-one", { status: "draft" }); await api.rebuild();
  ok("a post turned back into a draft disappears from the list and its file is deleted", !has("post/live-one.json") && !J("posts.json").items.some(p => p.slug === "live-one"));
  post("live-one", { status: "published" }); fs.unlinkSync(process.env.VP_POSTS_DIR + "/past.json"); postindex.forDir(process.env.VP_POSTS_DIR).touch("past"); await api.rebuild();
  ok("a deleted post's file is removed and a republished one comes back", has("post/live-one.json") && !has("post/past.json"));
  const pl = store.read("pages.json"); pl.find(p => p.slug === "about").status = "draft"; store.write("pages.json", pl); await api.rebuild();
  ok("an unpublished page is removed", !has("page/root/about.json") && !J("pages.json").items.some(p => p.slug === "about"));
  W(S + "/tools/open-tool/meta.json", '{"hidden":true}'); await api.rebuild();
  ok("marking a project hidden removes it from the section file", J("section/tools.json").items.length === 0);

  console.log("\n-- search file follows Site search --");
  store.write("search.json", { enabled: false }); await api.rebuild(true);
  ok("with Site search off there is no search.json and index.json says so", !has("search.json") && J("index.json").endpoints.search === null && J("index.json").counts.search === null);

  console.log("\n-- ownership and switching off --");
  W(OUT + "/mine.json", "{}"); await api.rebuild(true); ok("a stray .json inside our folder is swept", !has("mine.json"));
  await call("POST", "/save", { body: { enabled: "0" } }); await api.rebuild(true);
  ok("turning it off removes the files and the empty api folder", !fs.existsSync(S + "/api"));
  fs.mkdirSync(OUT, { recursive: true }); W(OUT + "/hand-made.json", '{"mine":true}');
  await call("POST", "/save", { body: { enabled: "1" } }); await api.rebuild(true);
  ok("a folder somebody else made is never written to, replaced or deleted", rd(OUT + "/hand-made.json") === '{"mine":true}' && !has("index.json") && store.read("api-status.json").blocked === true && /did not make/.test((await call("GET", "/")).body));
  await call("POST", "/save", { body: { enabled: "0" } }); await api.rebuild(true); ok("and switching off leaves that folder alone", rd(OUT + "/hand-made.json") === '{"mine":true}');

  console.log("\n-- the shipped files --");
  const tpl = rd(ROOT + "/nginx/plugins.conf.template"), srv = rd(APP + "/server.js");
  ok("the Nginx include has a /api/v1/ block with cache and CORS headers", /location \/api\/v1\/ \{[^}]*Cache-Control "public, max-age=300[^}]*Access-Control-Allow-Origin "\*"[^}]*try_files/.test(tpl));
  ok("server.js mounts the admin page, starts it, and refreshes after page, section and category changes", /use\("\/api", requireAuth, jsonapi\.admin/.test(srv) && /jsonapi\.start\(\)/.test(srv) && (srv.match(/jsonapi\.soon\(\)/g) || []).length >= 3);

  console.log("\n-- real Nginx --");
  const NGINX = ["/usr/sbin/nginx", "/usr/local/sbin/nginx", "/usr/bin/nginx"].find(p => fs.existsSync(p));
  if (!NGINX) console.log("  SKIP  nginx is not installed, so the real header check was not run");
  else {
    await call("POST", "/save", { body: { enabled: "1" } }); fs.rmSync(OUT, { recursive: true, force: true }); await api.rebuild(true);
    const W2 = H.tmp + "/ngx", PORT = 20000 + Math.floor(Math.random() * 20000); fs.mkdirSync(W2 + "/tmp", { recursive: true }); for (const d of [H.tmp, S, S + "/api", OUT, W2]) fs.chmodSync(d, 0o755); require("child_process").execSync("chmod -R a+rX " + S);
    W(S + "/404.html", "nf");
    W(W2 + "/plugins.conf", tpl.replace(/__PORT__/g, "9"));
    W(W2 + "/nginx.conf", `pid ${W2}/nginx.pid; error_log ${W2}/err.log; daemon off; events {} http { include /etc/nginx/mime.types; access_log off; client_body_temp_path ${W2}/tmp/a; proxy_temp_path ${W2}/tmp/b; fastcgi_temp_path ${W2}/tmp/c; uwsgi_temp_path ${W2}/tmp/d; scgi_temp_path ${W2}/tmp/e;
      server { listen 127.0.0.1:${PORT}; root ${S}; error_page 404 /404.html; location / { try_files $uri $uri/ =404; } include ${W2}/plugins.conf; } }`);
    const t = require("child_process").spawnSync(NGINX, ["-t", "-c", W2 + "/nginx.conf"], { encoding: "utf8" });
    ok("nginx accepts the include file", t.status === 0, t.stderr);
    if (t.status === 0) {
      const ng = spawn(NGINX, ["-c", W2 + "/nginx.conf"], { stdio: "ignore" }); await new Promise(r => setTimeout(r, 700));
      const get = p => new Promise(r => http.get({ host: "127.0.0.1", port: PORT, path: p }, x => { let b = ""; x.on("data", c => b += c); x.on("end", () => r({ code: x.statusCode, h: x.headers, b })); }).on("error", e => r({ code: 0, h: {}, b: String(e) })));
      const a = await get("/api/v1/index.json"), s = await get("/api/v1/post/with-cat.json"), n = await get("/api/v1/post/nope.json");
      ok("index.json: 200, JSON type, 5-minute cache, CORS, nosniff", a.code === 200 && /application\/json/.test(a.h["content-type"]) && /max-age=300/.test(a.h["cache-control"]) && a.h["access-control-allow-origin"] === "*" && a.h["x-content-type-options"] === "nosniff" && JSON.parse(a.b).apiVersion === "1", JSON.stringify(a.h));
      ok("a post file has the same headers and a missing one is a 404", s.code === 200 && /max-age=300/.test(s.h["cache-control"]) && n.code === 404);
      ng.kill();
    }
  }
  process.exit(T.done());
})().catch(e => { console.log("  FAIL  CRASH " + (e.stack || e)); process.exit(1); });

// Post index and blog pagination: shared in-memory index, change detection, ?page=N on /blog/ and tag pages, RSS at 20 items,
// recent.json, sitemap and site search all reading the same posts.   node plugin-kit/tests/postindex.unit.js
// Uses the real Express (no stand-in) and real HTTP on a random local port.
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http");
const APP = path.join(__dirname, "..", "..", "app");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-pidx-"));
Object.assign(process.env, { VP_DATA_DIR: tmp + "/data", SITE_DIR: tmp + "/site", VP_POSTS_DIR: tmp + "/posts", SITE_URL: "https://example.org", SESSION_SECRET: "x".repeat(40),
  BRAND_FILE: tmp + "/brand.json", VP_ROOT: path.join(APP, ".."), TEMPLATES_DIR: path.join(APP, "..", "templates"), VP_POSTS_CHECK_MS: "0", VP_BLOG_PAGE_SIZE: "10", UPLOAD_DIR: tmp + "/uploads" });
for (const d of ["data", "site", "posts"]) fs.mkdirSync(tmp + "/" + d, { recursive: true });
fs.copyFileSync(path.join(APP, "..", "config", "brand.example.json"), tmp + "/brand.json");
const express = require(path.join(APP, "node_modules", "express"));
let pass = 0, fail = 0; const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? "  PASS  " : "  FAIL  ") + n + (c ? "" : "  -> " + String(x).slice(0, 300))); };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const postindex = require(path.join(APP, "postindex.js")), idx = postindex.forDir(process.env.VP_POSTS_DIR);
const W = (slug, o) => { const rec = Object.assign({ title: "Post " + slug, slug, status: "published", body: "Body of " + slug + " about gardening.", tags: [], published: "2026-01-01T00:00:00.000Z", updated: "2026-01-01T00:00:00.000Z" }, o); fs.writeFileSync(process.env.VP_POSTS_DIR + "/" + slug + ".json", JSON.stringify(rec)); return rec; };
const day = n => new Date(Date.UTC(2026, 0, 1) + n * 864e5).toISOString();
const page = (t, b, o) => `<html><head>${(o && o.head) || ""}<title>${t}</title></head><body>${b}</body></html>`;
const blog = require(path.join(APP, "blog.js"))({ page, h1: t => `<h1>${t}</h1>`, esc, hidden: () => "", verifyCsrf: (q, s, n) => n(), ld: () => "" });
const site = require(path.join(APP, "site.js"))({ page, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, s, n) => n(), pagesApi: { ensure: async () => "created", rebuildAll: async () => {} }, SITE_URL: "https://example.org" });
const app = express(); app.use(express.urlencoded({ extended: false })); app.use("/blog", blog.pub); app.use("/admin/blog", blog.admin); app.use("/admin/site", site.admin);
const get = (p) => new Promise((res, rej) => http.get({ port: server.address().port, path: p }, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => res({ code: r.statusCode, body: b, hdr: r.headers })); }).on("error", rej));
const post = (p, form) => new Promise((res, rej) => { const body = new URLSearchParams(form).toString(); const q = http.request({ port: server.address().port, path: p, method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body) } }, r => { r.resume(); r.on("end", () => res({ code: r.statusCode, loc: r.headers.location })); }); q.on("error", rej); q.end(body); });
const cards = b => (b.match(/<article class="card"/g) || []).length, titles = b => [...b.matchAll(/<h2><a href="\/blog\/([^"]+)"/g)].map(m => m[1]);
let server;

(async () => {
  server = app.listen(0, "127.0.0.1"); await new Promise(r => server.on("listening", r));
  // 25 published posts (post-01 oldest ... post-25 newest), 3 drafts. Odd numbers carry the tag "Garden Tips" (13 posts), post-01..05 also "news".
  for (let i = 1; i <= 25; i++) { const n = String(i).padStart(2, "0"); W("post-" + n, { published: day(i), updated: day(i), tags: [i % 2 ? "Garden Tips" : "misc"].concat(i <= 5 ? ["news"] : []) }); }
  for (let i = 1; i <= 3; i++) W("draft-" + i, { status: "draft", published: null, updated: day(100 + i), tags: ["Garden Tips"] });

  console.log("\n-- blog list: fixed number per page, previous and next links --");
  let r = await get("/blog/");
  ok("page 1 shows exactly 10 posts, newest first, and no drafts", cards(r.body) === 10 && titles(r.body)[0] === "post-25" && titles(r.body)[9] === "post-16" && !/draft-/.test(r.body), titles(r.body).join());
  ok("page 1 says \"Page 1 of 3\", links to older posts (?page=2) and has no previous link", /Page 1 of 3/.test(r.body) && /rel="next" href="\/blog\/\?page=2"/.test(r.body) && !/rel="prev"/.test(r.body));
  r = await get("/blog/?page=2");
  ok("page 2 shows posts 15 to 6, Previous goes to /blog/ (no query) and Next to ?page=3", titles(r.body).join() === "post-15,post-14,post-13,post-12,post-11,post-10,post-09,post-08,post-07,post-06" && /rel="prev" href="\/blog\/"/.test(r.body) && /rel="next" href="\/blog\/\?page=3"/.test(r.body), titles(r.body).join());
  ok("page 2 has its own canonical address and a page number in the title", /<link rel="canonical" href="https:\/\/example.org\/blog\/\?page=2">/.test(r.body) && /Blog \(page 2\)/.test(r.body));
  r = await get("/blog/?page=3");
  ok("the last page shows the remaining 5 posts and no Next link", cards(r.body) === 5 && /rel="prev" href="\/blog\/\?page=2"/.test(r.body) && !/rel="next"/.test(r.body) && /Page 3 of 3/.test(r.body));
  ok("a page past the end is a 404 with a way back", (r = await get("/blog/?page=4")).code === 404 && /href="\/blog\/"/.test(r.body));
  for (const q of ["abc", "0", "-1", "1.5", "", "1&page=2", "%00"]) ok("?page=" + JSON.stringify(q) + " is treated as page 1 (not an error)", (r = await get("/blog/?page=" + q)).code === 200 && /Page 1 of 3/.test(r.body), r.code);
  ok("?page=99999999999 is a clean 404 or page 1, never a crash", [200, 404].includes((await get("/blog/?page=99999999999")).code));
  ok("the first page keeps the page description tag", /name="description"/.test((await get("/blog/")).body));

  console.log("\n-- tag pages --");
  r = await get("/blog/tag/garden-tips");
  ok("a tag with 13 posts shows 10 on page 1 (published only: drafts with the tag are left out)", cards(r.body) === 10 && !/draft-/.test(r.body) && /Page 1 of 2/.test(r.body) && /rel="next" href="\/blog\/tag\/garden-tips\?page=2"/.test(r.body), titles(r.body).join());
  r = await get("/blog/tag/garden-tips?page=2");
  ok("page 2 of the tag has the other 3 posts and Previous goes back to the tag's first page", titles(r.body).join() === "post-05,post-03,post-01" && /rel="prev" href="\/blog\/tag\/garden-tips"/.test(r.body) && /canonical" href="https:\/\/example.org\/blog\/tag\/garden-tips\?page=2"/.test(r.body), titles(r.body).join());
  ok("a small tag has no pager at all", !/class="pager"/.test((await get("/blog/tag/news")).body) && cards((await get("/blog/tag/news")).body) === 5);
  ok("a tag page past the end is a 404; an unknown tag is the old friendly empty page", (await get("/blog/tag/news?page=2")).code === 404 && (r = await get("/blog/tag/nope")).code === 200 && /No posts yet/.test(r.body));
  ok("tag matching still uses the slug (\"Garden Tips\" and garden-tips are the same)", cards((await get("/blog/tag/Garden%20Tips")).body) === 10);

  console.log("\n-- RSS (20 items), recent.json, single posts --");
  r = await get("/blog/rss.xml");
  ok("the RSS feed has exactly 20 items, newest first, no drafts", (r.body.match(/<item>/g) || []).length === 20 && r.body.indexOf("/blog/post-25<") < r.body.indexOf("/blog/post-06<") && !/post-05</.test(r.body) && !/draft/.test(r.body));
  r = JSON.parse((await get("/blog/recent.json")).body);
  ok("recent.json returns the newest 3 with the same fields as before", r.length === 3 && r[0].url === "/blog/post-25" && r[2].url === "/blog/post-23" && ["title", "url", "date", "thumb", "tags", "excerpt"].every(k => k in r[0]), JSON.stringify(r[0]));
  r = JSON.parse((await get("/blog/recent.json?tags=news&limit=2")).body);
  ok("recent.json filters by tag and honours limit", r.length === 2 && r[0].url === "/blog/post-05" && r[1].url === "/blog/post-04", JSON.stringify(r.map(x => x.url)));
  ok("an unpublished post is a 404, a published one opens", (await get("/blog/draft-1")).code === 404 && (await get("/blog/post-07")).code === 200);

  console.log("\n-- the index only rebuilds when a post file changes --");
  await get("/blog/"); const s0 = { ...idx.stats };
  for (let i = 0; i < 20; i++) await get("/blog/?page=" + (1 + i % 3));
  await get("/blog/rss.xml"); await get("/blog/recent.json"); await get("/blog/tag/news");
  ok("25 more requests re-read no post file and rebuild nothing (scans only stat files)", idx.stats.fileReads === s0.fileReads && idx.stats.rebuilds === s0.rebuilds, JSON.stringify([s0, idx.stats]));
  const later = new Date(Date.now() + 5000); const rec = W("post-10", { title: "Post ten, edited", published: day(10), updated: day(10), tags: ["misc"] }); fs.utimesSync(process.env.VP_POSTS_DIR + "/post-10.json", later, later);
  const s1 = { ...idx.stats }; r = await get("/blog/?page=2");
  ok("after one file changes, exactly that one file is re-read and the index is rebuilt once", idx.stats.fileReads === s1.fileReads + 1 && idx.stats.rebuilds === s1.rebuilds + 1 && /Post ten, edited/.test(r.body), JSON.stringify(idx.stats));
  const s2 = { ...idx.stats }; await get("/blog/"); await get("/blog/?page=3");
  ok("and then it settles again", idx.stats.rebuilds === s2.rebuilds && idx.stats.fileReads === s2.fileReads);
  fs.unlinkSync(process.env.VP_POSTS_DIR + "/post-25.json");
  r = await get("/blog/");
  ok("a deleted file leaves the list (and the pages renumber)", titles(r.body)[0] === "post-24" && /Page 1 of 3/.test(r.body) && (await get("/blog/post-25")).code === 404);
  W("post-26", { published: day(26), updated: day(26), tags: ["news"] }); r = await get("/blog/");
  ok("a new file appears on the first page and in its tag", titles(r.body)[0] === "post-26" && /post-26/.test((await get("/blog/tag/news")).body));
  fs.writeFileSync(process.env.VP_POSTS_DIR + "/broken.json", "{ not json"); fs.writeFileSync(process.env.VP_POSTS_DIR + "/list.json", "[1,2]");
  ok("an unreadable or non-post file is ignored and the blog still works", (r = await get("/blog/")).code === 200 && cards(r.body) === 10 && idx.all().length === 28);
  const before = idx.stats.fileReads; await get("/blog/"); await get("/blog/");
  ok("an unreadable file is not parsed again on every request", idx.stats.fileReads === before);
  fs.unlinkSync(process.env.VP_POSTS_DIR + "/broken.json"); fs.unlinkSync(process.env.VP_POSTS_DIR + "/list.json");
  ok("records handed out are frozen (nobody can change the shared copy)", Object.isFrozen(idx.live()[0]) && Object.isFrozen(idx.live()));

  console.log("\n-- scan throttle and saves made inside the app --");
  process.env.VP_POSTS_CHECK_MS = "60000"; idx.invalidate(); await get("/blog/"); const sc = idx.stats.scans;
  for (let i = 0; i < 10; i++) await get("/blog/");
  ok("with a 60 s interval, ten requests cause no further scan", idx.stats.scans === sc, idx.stats.scans - sc);
  r = await post("/admin/blog/save", { title: "Saved in the admin", slug: "saved-in-admin", tags: "adminpost", status: "published", body: "Hello **there**" });
  r = await get("/blog/");
  ok("a post saved in the admin shows up at once, even inside the throttle interval", r.code === 200 && titles(r.body)[0] === "saved-in-admin", titles(r.body).join());
  await post("/admin/blog/save", { oldSlug: "saved-in-admin", title: "Renamed in the admin", slug: "renamed-in-admin", tags: "adminpost", status: "published", body: "Hello **there**" });
  r = await get("/blog/tag/adminpost");
  ok("renaming a post moves it in the list, the old address is gone", titles(r.body).join() === "renamed-in-admin" && (await get("/blog/saved-in-admin")).code === 404);
  await post("/admin/blog/delete", { slug: "renamed-in-admin" });
  ok("deleting in the admin removes it at once", !/renamed-in-admin/.test((await get("/blog/")).body));
  const imp = blog.importer, a1 = imp.add({ title: "Imported", slug: "imported-one", body: "text", status: "published", tags: [] });
  ok("the add-only importer's post is visible at once and a second add with the same address is refused", a1.ok && imp.exists("imported-one") && !imp.add({ title: "Imported", slug: "imported-one", body: "other" }).ok && titles((await get("/blog/")).body)[0] === "imported-one");
  ok("undoing an import removes it at once", imp.remove("imported-one", a1.hash) === "removed" && !imp.exists("imported-one") && !/imported-one/.test((await get("/blog/")).body));
  process.env.VP_POSTS_CHECK_MS = "0";

  console.log("\n-- sitemap, feeds and search read the same posts --");
  const live = idx.live().map(p => p.slug).sort();
  r = await post("/admin/site/seo-regen", {}); const sm = fs.readFileSync(tmp + "/site/sitemap.xml", "utf8");
  const inMap = [...sm.matchAll(/<loc>https:\/\/example.org\/blog\/([^<\/]+)<\/loc>/g)].map(m => m[1]).sort();
  ok("the sitemap lists exactly the published posts (" + live.length + "), no drafts", inMap.join() === live.join() && !/draft-/.test(sm), inMap.length + " vs " + live.length);
  ok("sitemap entries carry the post's updated date", new RegExp("blog/post-24</loc><lastmod>" + day(24).slice(0, 10)).test(sm));
  const rss = (await get("/blog/rss.xml")).body, rssSlugs = [...rss.matchAll(/<link>https:\/\/example.org\/blog\/([^<]+)<\/link>/g)].map(m => m[1]);
  ok("RSS items are the 20 newest published posts of the same index", rssSlugs.length === 20 && rssSlugs.join() === idx.live().slice(0, 20).map(p => p.slug).join());
  const store = require(path.join(APP, "store.js")), cfgmod = require(path.join(APP, "searchconfig.js"));
  const search = require(path.join(APP, "search.js"))({ page, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, s, n) => n(), SITE_URL: "https://example.org", publish: () => {} });
  store.write("search.json", cfgmod.fromForm({ enabled: "1" }).value);
  await search.rebuild(true);
  const sidx = () => JSON.parse(fs.readFileSync(tmp + "/site/search-index.json", "utf8")), postDocs = () => sidx().docs.filter(d => d.k === "post" || /^\/blog\/[^\/]+$/.test(d.u)).map(d => d.u.slice(6)).sort();
  ok("the search index holds the same published posts as the sitemap and no drafts", postDocs().join() === live.join(), postDocs().length + " vs " + live.length);
  const before2 = idx.stats.fileReads; await search.rebuild(true);
  ok("a forced search rebuild re-reads no post file", idx.stats.fileReads === before2);
  const st1 = store.read("search-status.json", null); await search.rebuild();
  ok("search skips the rebuild when no post changed", store.read("search-status.json", null).built === st1.built);
  fs.writeFileSync(process.env.VP_POSTS_DIR + "/post-12.json", JSON.stringify({ title: "Post twelve zucchini", slug: "post-12", status: "published", body: "Now about zucchini", tags: [], published: day(12), updated: day(12) })); const t2 = new Date(Date.now() + 9000); fs.utimesSync(process.env.VP_POSTS_DIR + "/post-12.json", t2, t2);
  process.env.VP_POSTS_CHECK_MS = "60000";                           // even with the blog's throttle, search must notice a hand edit
  await search.rebuild();
  ok("search notices an edited post (and finds the new word) even when the blog's scan interval has not elapsed", sidx().docs.some(d => d.u === "/blog/post-12" && /zucchini/.test(d.x)));

  server.close(); fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed.\n`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

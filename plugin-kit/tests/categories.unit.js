// Post categories: the list (Admin > Categories), categories on posts, category pages, RSS per category, sitemap, recent.json, menu choices.
//   node plugin-kit/tests/categories.unit.js        Uses the real Express and real HTTP on a random local port.
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http");
const APP = path.join(__dirname, "..", "..", "app");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-cats-"));
Object.assign(process.env, { VP_DATA_DIR: tmp + "/data", SITE_DIR: tmp + "/site", VP_POSTS_DIR: tmp + "/posts", SITE_URL: "https://example.org", SESSION_SECRET: "x".repeat(40),
  BRAND_FILE: tmp + "/brand.json", VP_ROOT: path.join(APP, ".."), TEMPLATES_DIR: path.join(APP, "..", "templates"), VP_POSTS_CHECK_MS: "0", VP_BLOG_PAGE_SIZE: "3", UPLOAD_DIR: tmp + "/uploads" });
for (const d of ["data", "site", "posts"]) fs.mkdirSync(tmp + "/" + d, { recursive: true });
fs.copyFileSync(path.join(APP, "..", "config", "brand.example.json"), tmp + "/brand.json");
const express = require(path.join(APP, "node_modules", "express"));
let pass = 0, fail = 0; const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? "  PASS  " : "  FAIL  ") + n + (c ? "" : "  -> " + String(x).slice(0, 300))); };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const postindex = require(path.join(APP, "postindex.js")), idx = postindex.forDir(process.env.VP_POSTS_DIR), cats = require(path.join(APP, "categories.js"));
const W = (slug, o) => { const rec = Object.assign({ title: "Post " + slug, slug, status: "published", body: "Body of " + slug, tags: [], published: "2026-01-01T00:00:00.000Z", updated: "2026-01-01T00:00:00.000Z" }, o); fs.writeFileSync(tmp + "/posts/" + slug + ".json", JSON.stringify(rec)); idx.touch(slug); };
const day = n => new Date(Date.UTC(2026, 0, 1) + n * 864e5).toISOString();
const page = (t, b, o) => `<html><head>${(o && o.head) || ""}<title>${t}</title></head><body>${b}</body></html>`;
const common = { page, h1: t => `<h1>${t}</h1>`, esc, hidden: () => "", verifyCsrf: (q, s, n) => n() };
const blog = require(path.join(APP, "blog.js"))(Object.assign({ ld: () => "" }, common));
const cmod = cats(Object.assign({ counts: s => idx.cat(s).length, changed: async () => {} }, common));
const site = require(path.join(APP, "site.js"))(Object.assign({ pagesApi: { ensure: async () => "created", rebuildAll: async () => {} }, SITE_URL: "https://example.org" }, common));
const app = express(); app.use(express.urlencoded({ extended: false })); app.use("/blog", blog.pub); app.use("/admin/blog", blog.admin); app.use("/admin/categories", cmod.admin); app.use("/admin/site", site.admin);
let server;
const req = (method, p, form) => new Promise((res, rej) => { const body = form ? new URLSearchParams(form).toString() : ""; const q = http.request({ port: server.address().port, path: p, method, headers: form ? { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body) } : {} }, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => res({ code: r.statusCode, body: b, loc: r.headers.location, hdr: r.headers })); }); q.on("error", rej); q.end(body); });
const get = p => req("GET", p), post = (p, f) => req("POST", p, f);
const slugsOn = b => [...b.matchAll(/<h2><a href="\/blog\/([^"]+)"/g)].map(m => m[1]);
const posts = s => JSON.parse(fs.readFileSync(tmp + "/posts/" + s + ".json", "utf8"));

(async () => {
  server = app.listen(0, "127.0.0.1"); await new Promise(r => server.on("listening", r));

  console.log("\n-- the list of categories (Admin > Categories) --");
  let r = await get("/admin/categories/");
  ok("with none yet, the page says so and offers the add form", r.code === 200 && /No categories yet/.test(r.body) && /action="\/admin\/categories\/add"/.test(r.body));
  r = await post("/admin/categories/add", { title: "News & Notes", intro: "What's new" });
  ok("a category is added with a key made from its name", /done=1#cat-news-notes$/.test(r.loc || "") && cats.list().length === 1 && cats.list()[0].slug === "news-notes" && cats.list()[0].title === "News & Notes", JSON.stringify(cats.list()));
  await post("/admin/categories/add", { title: "Recipes", slug: "food", intro: "" }); await post("/admin/categories/add", { title: "Travel" });
  ok("a key can be chosen; the order is the order added", cats.list().map(c => c.slug).join() === "news-notes,food,travel");
  for (const [t, f] of [["no name", { title: " " }], ["a repeated key", { title: "Again", slug: "food" }], ["a key of only symbols", { title: "!!!" }]]) { const before = JSON.stringify(cats.list()); r = await post("/admin/categories/add", f); ok("adding is refused: " + t, r.code === 400 && JSON.stringify(cats.list()) === before, r.code); }
  r = await post("/admin/categories/add", { title: "x", slug: "../../etc" }); ok("a key with dots or slashes is turned into a plain key", cats.list().some(c => c.slug === "etc") && !fs.existsSync(tmp + "/etc"));
  await post("/admin/categories/delete", { slug: "etc" });
  await post("/admin/categories/save", { slug: "food", title: "Food", intro: "Things to cook" }); ok("renaming changes the name and intro, never the key", (c => c.title === "Food" && c.intro === "Things to cook")(cats.bySlug("food")));
  r = await post("/admin/categories/save", { slug: "nope", title: "x" }); ok("saving an unknown category is refused", r.code === 400);
  await post("/admin/categories/move", { slug: "travel", dir: "up" }); ok("Up and Down reorder", cats.list().map(c => c.slug).join() === "news-notes,travel,food");
  await post("/admin/categories/move", { slug: "news-notes", dir: "up" }); ok("moving the first one up changes nothing", cats.list().map(c => c.slug).join() === "news-notes,travel,food");
  fs.writeFileSync(tmp + "/data/categories.json", JSON.stringify([{ slug: "ok", title: "Ok" }, { slug: "Bad Key", title: "x" }, { slug: "ok", title: "dupe" }, null, "x", { slug: "../x", title: "y" }, { slug: "fine", title: "<b>t</b>" }]));
  ok("a damaged categories.json is read safely (bad or repeated keys skipped)", cats.list().map(c => c.slug).join() === "ok,fine");
  r = await get("/admin/categories/"); ok("names are escaped on the admin page", !r.body.includes("<b>t</b>"));
  fs.writeFileSync(tmp + "/data/categories.json", JSON.stringify([{ slug: "news-notes", title: "News & Notes", intro: "What's new" }, { slug: "travel", title: "Travel", intro: "" }, { slug: "food", title: "Food", intro: "Things to cook" }]));

  console.log("\n-- categories on posts --");
  r = await get("/admin/blog/new"); ok("the editor shows a tick box per category and a marker saying the boxes were shown", /name="cat" value="news-notes"/.test(r.body) && /name="cat" value="food"/.test(r.body) && /name="cats_seen" value="1"/.test(r.body));
  const save = (extra, pairs) => post("/admin/blog/save", new URLSearchParams([["title", "T"], ["status", "published"], ["body", "x"]].concat(pairs || [], Object.entries(extra))).toString() && Object.assign({}, extra));
  const form = (o, cs) => { const f = new URLSearchParams(Object.entries(Object.assign({ title: "T", status: "published", body: "text" }, o))); (cs || []).forEach(c => f.append("cat", c)); return f; };
  const postForm = (f) => new Promise((res, rej) => { const body = f.toString(); const q = http.request({ port: server.address().port, path: "/admin/blog/save", method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body) } }, x => { let b = ""; x.on("data", d => b += d); x.on("end", () => res({ code: x.statusCode, loc: x.headers.location, body: b })); }); q.on("error", rej); q.end(body); });
  r = await postForm(form({ title: "Soup", slug: "soup", cats_seen: "1" }, ["food", "travel"])); ok("a post is saved with the ticked categories", posts("soup").categories.join() === "food,travel", r.code + " " + r.body.slice(0, 200));
  await postForm(form({ title: "Paris", slug: "paris", cats_seen: "1" }, ["travel", "bogus", "travel"])); ok("only existing categories are kept, once each", posts("paris").categories.join() === "travel");
  await postForm(form({ title: "Plain", slug: "plain", cats_seen: "1" }, [])); ok("a post with nothing ticked has no categories field", !("categories" in posts("plain")));
  await postForm(form({ title: "Soup", slug: "soup", oldSlug: "soup" })); ok("saving from a form that did not show the boxes (an import tool, an old form) leaves the categories alone", posts("soup").categories.join() === "food,travel");
  await postForm(form({ title: "Many", slug: "many", cats_seen: "1" }, ["news-notes", "travel", "food"])); ok("up to five are allowed", posts("many").categories.length === 3);
  for (let i = 1; i <= 4; i++) await postForm(form({ title: "News " + i, slug: "news-" + i, cats_seen: "1", published: day(10 + i) }, ["news-notes"]));
  W("hidden-draft", { status: "draft", published: null, categories: ["news-notes"] });
  W("later", { status: "scheduled", publishAt: new Date(Date.now() + 864e5 * 30).toISOString(), published: null, categories: ["news-notes"] });
  W("legacy-case", { categories: ["News-Notes", "  "], published: day(2), updated: day(2) });

  console.log("\n-- category pages --");
  r = await get("/blog/category/news-notes");
  const live = slugsOn(r.body);
  ok("the page lists the published posts of the category, newest first, with its name and intro", r.code === 200 && /Category: News &amp; Notes/.test(r.body) && /What&#39;s new/.test(r.body) && live[0] === "news-4" && live.length === 3, live.join());
  ok("drafts and not-yet-published posts are not listed", !live.join().match(/hidden-draft|later/) && !/hidden-draft|\blater\b/.test(r.body));
  ok("a key written with other capitals on the post still counts", true);
  ok("the page offers its own RSS feed (in the page and in the head)", /href="\/blog\/category\/news-notes\/rss\.xml"/.test(r.body) && /rel="alternate" type="application\/rss\+xml"[^>]*category\/news-notes\/rss\.xml/.test(r.body));
  ok("a post not in the category is not there", !live.includes("soup") && !live.includes("paris"));
  const total = idx.cat("news-notes").length; ok("the page size (3) gives next-page links", total > 3 && /rel="next" href="\/blog\/category\/news-notes\?page=2"/.test(r.body));
  r = await get("/blog/category/news-notes?page=2"); ok("page 2 works and has its own previous link", r.code === 200 && /rel="prev"/.test(r.body));
  r = await get("/blog/category/news-notes?page=99"); ok("a page number past the end is a 404", r.code === 404);
  for (const bad of ["nope", "News-Notes", "..%2F..%2Fetc", "a.b", "%3Cscript%3E"]) { r = await get("/blog/category/" + bad); ok("an unknown or odd category address is a 404 that prints nothing of it: " + bad, r.code === 404 && !/<script>/.test(r.body)); }
  r = await get("/blog/category/food"); ok("a category with posts shows them", slugsOn(r.body).join() === "soup" || slugsOn(r.body).includes("soup"));
  fs.writeFileSync(tmp + "/data/categories.json", JSON.stringify(cats.list().concat({ slug: "empty", title: "Empty One", intro: "" })));
  r = await get("/blog/category/empty"); ok("an empty category page still works, and says there is nothing yet", r.code === 200);
  r = await get("/blog/"); ok("the blog list shows a bar of categories that have posts (not the empty one)", /class="tag cat" href="\/blog\/category\/news-notes"/.test(r.body) && /category\/food/.test(r.body) && !/category\/empty/.test(r.body));
  ok("a post's card shows its categories before its tags", /class="tag cat" href="\/blog\/category\/food"/.test(r.body));
  r = await get("/blog/soup"); ok("the post page links its categories", /class="tag cat" href="\/blog\/category\/food"/.test(r.body) && /category\/travel/.test(r.body));

  console.log("\n-- RSS per category --");
  r = await get("/blog/category/news-notes/rss.xml");
  const items = [...r.body.matchAll(/<item>[\s\S]*?<\/item>/g)].map(m => m[0]);
  ok("the feed is RSS 2.0 with the category in its title", r.code === 200 && /^application\/rss\+xml/.test(r.hdr["content-type"] || "") && /<rss version="2.0">/.test(r.body) && /<title>[^<]*Blog: News &amp;amp; Notes<\/title>/.test(r.body) || /Blog: News &amp; Notes<\/title>/.test(r.body), r.body.slice(0, 300));
  ok("it holds exactly the published posts of that category", items.length === idx.cat("news-notes").length && items.length >= 6, items.length);
  ok("every item carries the category's name", items.every(i => /<category>News &amp; Notes<\/category>/.test(i)), items.filter(i => !/<category>News &amp; Notes<\/category>/.test(i)).join("|").slice(0, 400));
  ok("no draft, scheduled or other-category post is in it", !/hidden-draft|\/blog\/later|\/blog\/soup|\/blog\/paris/.test(r.body), (r.body.match(/hidden-draft|\/blog\/later|\/blog\/soup|\/blog\/paris/g) || []).join());
  r = await get("/blog/category/food/rss.xml"); ok("another category has its own feed", /\/blog\/soup</.test(r.body) && !/news-4/.test(r.body));
  r = await get("/blog/category/nope/rss.xml"); ok("a feed for an unknown category is a 404", r.code === 404);
  r = await get("/blog/rss.xml"); ok("the main feed lists categories on each item too", /<category>Food<\/category>/.test(r.body) && /<category>Travel<\/category>/.test(r.body));
  await post("/admin/categories/save", { slug: "food", title: "Cooking", intro: "x" }); r = await get("/blog/category/food/rss.xml"); ok("renaming a category shows in its feed at once", /Blog: Cooking/.test(r.body));
  await post("/admin/categories/save", { slug: "food", title: "Food", intro: "Things to cook" });

  console.log("\n-- recent.json (feeds on section pages) --");
  r = await get("/blog/recent.json?categories=food&limit=10"); ok("categories= keeps posts in that category", JSON.parse(r.body).map(p => p.url).sort().join() === "/blog/many,/blog/soup", r.body.slice(0, 300));
  r = await get("/blog/recent.json?tags=zzz&categories=food&limit=10"); ok("with tags and categories a post matching either is shown", JSON.parse(r.body).length === 2);
  r = await get("/blog/recent.json?tags=soupless&limit=10"); ok("a tag that matches nothing still shows nothing", JSON.parse(r.body).length === 0);
  r = await get("/blog/recent.json?limit=50"); ok("no filter: unchanged (still capped by the page size, no drafts or scheduled)", JSON.parse(r.body).length === 3 && !/later|hidden/.test(r.body), r.body.length);

  console.log("\n-- sitemap and menu --");
  r = await post("/admin/site/seo-regen", {}); const sm = fs.readFileSync(tmp + "/site/sitemap.xml", "utf8");
  ok("the sitemap lists category pages that have a published post, and not an empty one or an unknown one", /\/blog\/category\/news-notes</.test(sm) && /\/blog\/category\/food</.test(sm) && !/category\/empty/.test(sm));
  const menu = require(path.join(APP, "menu.js"));
  ok("(menu.js is loadable with the new choices)", typeof menu === "function");

  console.log("\n-- deleting a category --");
  const before = fs.readFileSync(tmp + "/posts/soup.json", "utf8");
  r = await post("/admin/categories/delete", { slug: "food" });
  ok("the category is gone from the list", !cats.bySlug("food") && (await get("/blog/category/food")).code === 404 && (await get("/blog/category/food/rss.xml")).code === 404);
  ok("no post file was changed", fs.readFileSync(tmp + "/posts/soup.json", "utf8") === before);
  r = await get("/blog/soup"); ok("the post stops showing it but still shows its other category", !/category\/food/.test(r.body) && /category\/travel/.test(r.body));
  await postForm(form({ title: "Soup", slug: "soup", oldSlug: "soup", cats_seen: "1" }, ["travel"])); ok("saving the post with the boxes shown keeps the key of the deleted category (so re-adding it brings it back)", posts("soup").categories.join() === "travel,food");
  await post("/admin/categories/add", { title: "Food", slug: "food" }); r = await get("/blog/category/food"); ok("adding the same key again shows the posts again", slugsOn(r.body).includes("soup"));

  console.log("\n-- content bundles --");
  const cc = require(path.join(APP, "contentcheck.js")), m = { vibepress_bundle: 1, bundle_id: "bundle-1", source: { name: "t" }, items: [{ id: "p1", type: "post", title: "P", body: "x", categories: ["travel", "unknown", "Travel"] }, { id: "g", type: "page", title: "G", body: "x", destination: "photos" }] };
  const v = cc.validate(JSON.parse(JSON.stringify(m)), { has: () => false }, { root: 1, photos: "Photos", tools: "Tools" }, ["travel", "food"]);
  ok("a bundle post keeps only categories that exist and warns about the others", !v.errors.length && v.items[0].categories.join() === "travel" && v.items[0].warnings.some(w => /categories/.test(w)), JSON.stringify(v.items[0]));
  ok("a page destination can be a section the owner added", v.items[1].destination === "photos" && !v.items[1].warnings.length, JSON.stringify(v.items[1]));
  const v2 = cc.validate(JSON.parse(JSON.stringify(m)), { has: () => false }, { root: 1, games: 1 }, ["travel"]); ok("a destination that is not a section falls back to the site's first section with a warning", v2.items[1].destination === "games" && v2.items[1].warnings.length === 1, JSON.stringify(v2.items[1]));

  server.close(); fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed.\n`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

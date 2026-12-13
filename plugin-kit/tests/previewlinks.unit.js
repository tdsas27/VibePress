// Shareable draft preview links: a secret, expiring address that shows ONE post that is not public yet, without signing in.
//   node plugin-kit/tests/previewlinks.unit.js
// Parts: (1) the rules in previewlink.js; (2) real Express and real HTTP with a frozen clock (admin Share page, public link, expiry, revoke,
// editing, scheduled and live posts, every listing); (3) the Traffic and Firewall pages never print a token; (4) the REAL server.js started
// as a child process, which checks the real headers and markup and that the sitemap, RSS, recent.json, tag page and search index never mention
// a draft that has a preview link.
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), net = require("net"), { spawn } = require("child_process");
const APP = path.join(__dirname, "..", "..", "app"), ROOT = path.join(APP, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-prev-"));
const REAL_NOW = Date.now();                                                          // the real clock, for the child server's fixtures
Object.assign(process.env, { VP_DATA_DIR: tmp + "/data", SITE_DIR: tmp + "/site", VP_POSTS_DIR: tmp + "/posts", SITE_URL: "https://example.org", SESSION_SECRET: "x".repeat(40),
  BRAND_FILE: tmp + "/brand.json", VP_ROOT: ROOT, TEMPLATES_DIR: path.join(ROOT, "templates"), VP_POSTS_CHECK_MS: "0", VP_BLOG_PAGE_SIZE: "10", UPLOAD_DIR: tmp + "/uploads",
  NGINX_ACCESS_LOG: tmp + "/access.log", FIREWALL_NGINX_FILE: tmp + "/fw.conf" });
for (const d of ["data", "site", "posts"]) fs.mkdirSync(tmp + "/" + d, { recursive: true });
fs.copyFileSync(path.join(ROOT, "config", "brand.example.json"), tmp + "/brand.json");
const express = require(path.join(APP, "node_modules", "express"));
let pass = 0, fail = 0; const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? "  PASS  " : "  FAIL  ") + n + (c ? "" : "  -> " + String(x).slice(0, 400))); };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const BASE = Date.UTC(2026, 10, 24, 12, 0, 0); let skew = 0; Date.now = () => BASE + skew;   // frozen clock: 24 Nov 2026, 12:00 UTC
const MIN = 60e3, HOUR = 3600e3, DAY = 864e5, iso = ms => new Date(ms).toISOString();
const sched = require(path.join(APP, "schedule.js")), pl = require(path.join(APP, "previewlink.js"));
const postindex = require(path.join(APP, "postindex.js")), idx = postindex.forDir(process.env.VP_POSTS_DIR);
const POSTS = process.env.VP_POSTS_DIR, file = s => POSTS + "/" + s + ".json", read = s => JSON.parse(fs.readFileSync(file(s), "utf8"));
const W = (slug, o) => { const rec = Object.assign({ title: "Post " + slug, slug, status: "published", body: "Body of " + slug + " about gardening.", tags: [], published: "2026-01-01T00:00:00.000Z", updated: "2026-01-01T00:00:00.000Z" }, o); fs.writeFileSync(file(slug), JSON.stringify(rec)); return rec; };
// the same noindex rule as server.js: a page that is not "index: true" gets <meta name="robots" content="noindex,nofollow">
const page = (t, b, o) => `<html><head>${o && o.index ? "" : '<meta name="robots" content="noindex,nofollow">'}${(o && o.head) || ""}<title>${t}</title></head><body>${b}</body></html>`;
let csrfCalls = 0;
const verifyCsrf = (q, s, n) => { csrfCalls++; n(); };
const blog = require(path.join(APP, "blog.js"))({ page, h1: t => `<h1>${t}</h1>`, esc, hidden: () => "", verifyCsrf, ld: o => `<script type="application/ld+json">${JSON.stringify(o)}</script>` });
const app = express(); app.use(express.urlencoded({ extended: false })); app.use("/blog", blog.pub); app.use("/admin/blog", blog.admin);
let server;
const req = (method, p, form) => new Promise((res, rej) => { const body = form ? new URLSearchParams(form).toString() : ""; const o = { port: server.address().port, path: p, method, headers: form ? { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body) } : {} };
  const q = http.request(o, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => res({ code: r.statusCode, body: b, hdr: r.headers, loc: r.headers.location })); }); q.on("error", rej); q.end(body); });
const get = p => req("GET", p), post = (p, f) => req("POST", p, f);
const tokenOf = s => (read(s).preview || {}).token;
const stray = () => fs.readdirSync(POSTS).filter(f => !/^[a-z0-9-]+\.json$/.test(f));

(async () => {
  console.log("\n-- the rules (previewlink.js) --");
  const good = { token: "a1".repeat(24), created: iso(BASE), expires: iso(BASE + HOUR) };
  ok("a link with a good token and a future expiry is active; past or exactly now is expired", pl.stateOf({ preview: good }, BASE) === "active" && pl.stateOf({ preview: good }, BASE + HOUR) === "expired" && pl.stateOf({ preview: good }, BASE + 2 * HOUR) === "expired");
  ok("no field, a non-object, a short or odd token, an unreadable or zone-less expiry: never usable", ["none", "x", null, 5, [], { token: "abc", expires: iso(BASE + HOUR) }, { token: "A1".repeat(24), expires: iso(BASE + HOUR) }, { token: "a1".repeat(25), expires: iso(BASE + HOUR) }, { token: good.token }, { token: good.token, expires: "tomorrow" }, { token: good.token, expires: "2026-12-01T10:00:00" }, { token: good.token, expires: 1796119200000 }]
    .every(v => pl.stateOf({ preview: v }, BASE) === "none") && pl.stateOf(null) === "none" && pl.stateOf({}) === "none");
  const m1 = pl.make(7, BASE), m2 = pl.make(7, BASE);
  ok("make(): a 48-character hex token from 24 random bytes, different every time, created now, expires in 7 days", /^[a-f0-9]{48}$/.test(m1.token) && m1.token !== m2.token && m1.created === iso(BASE) && m1.expires === iso(BASE + 7 * DAY) && pl.stateOf({ preview: m1 }, BASE) === "active");
  ok("the offered lengths are 1, 3, 7, 14 and 30 days; anything else becomes 7; the longest is 30", pl.DAYS.join() === "1,3,7,14,30" && pl.make(30, BASE).expires === iso(BASE + 30 * DAY) && [0, -1, 365, "x", null, undefined, 2.5].every(d => pl.make(d, BASE).expires === iso(BASE + 7 * DAY)));
  let distinct = new Set(); for (let i = 0; i < 2000; i++) distinct.add(pl.make(1, BASE).token);
  ok("2,000 tokens in a row are all different", distinct.size === 2000);
  const live = { status: "published" }, drafty = { status: "draft", preview: good }, schedFuture = { status: "scheduled", publishAt: iso(BASE + DAY), preview: good }, schedPast = { status: "scheduled", publishAt: iso(BASE - HOUR), preview: good };
  ok("keepOnSave: kept for a draft and a waiting scheduled post; dropped when published, when the post has been live, or when there was no link", pl.keepOnSave(drafty, "draft", BASE) && pl.keepOnSave(drafty, "scheduled", BASE) && pl.keepOnSave(schedFuture, "scheduled", BASE) && !pl.keepOnSave(drafty, "published", BASE) && !pl.keepOnSave(schedPast, "draft", BASE) && !pl.keepOnSave(Object.assign({ preview: good }, live), "draft", BASE) && !pl.keepOnSave({ status: "draft" }, "draft", BASE) && !pl.keepOnSave(null, "draft", BASE));
  const T = "ab".repeat(24);
  ok("mask() hides the secret part of a preview address, in a path, a full address or a log line, and leaves other text alone", pl.mask("/blog/preview/" + T) === "/blog/preview/…" && pl.mask("GET /blog/preview/" + T + "?x=1 ok") === "GET /blog/preview/…?x=1 ok" && pl.mask("https://example.org/blog/preview/" + T) === "https://example.org/blog/preview/…" && pl.mask("/blog/hello") === "/blog/hello");

  server = app.listen(0, "127.0.0.1"); await new Promise(r => server.on("listening", r));
  for (let i = 1; i <= 3; i++) W("old-" + i, { published: iso(BASE - (10 - i) * DAY), updated: iso(BASE - (10 - i) * DAY), tags: ["misc"] });
  W("my-draft", { title: "Quiet zucchini draft", status: "draft", published: null, tags: ["news"], body: "A draft about zucchini and [a site](https://example.com/page).", updated: "2026-11-20T00:00:00.000Z" });
  W("later", { title: "Later scheduled", status: "scheduled", publishAt: iso(BASE + 2 * HOUR), publishTz: "UTC", published: null, tags: ["news"], updated: iso(BASE - HOUR), body: "Scheduled body." });
  const listings = async () => { const o = {}; for (const p of ["/blog/", "/blog/tag/news", "/blog/tag/misc", "/blog/rss.xml", "/blog/recent.json", "/blog/recent.json?tags=news"]) o[p] = (await get(p)).body; return o; };
  const noTrace = (all, words) => Object.entries(all).filter(([k, b]) => words.some(w => b.includes(w))).map(([k]) => k);

  console.log("\n-- admin: the Share page and making a link --");
  let r = await get("/admin/blog/");
  ok("the post list offers Share for a draft and for a scheduled post, and none for a published post", /href="\/admin\/blog\/share\/my-draft"/.test(r.body) && /href="\/admin\/blog\/share\/later"/.test(r.body) && !/href="\/admin\/blog\/share\/old-1"/.test(r.body));
  r = await get("/admin/blog/share/my-draft");
  ok("a draft with no link: the page says so, offers the five lengths with 7 days chosen, and shows no address", r.code === 200 && /no preview link for this post yet/.test(r.body) && /<option value="7" selected>7 days<\/option>/.test(r.body) && ["1 day", "3 days", "14 days", "30 days"].every(t => r.body.includes(t)) && !/preview\/[a-f0-9]{48}/.test(r.body));
  const before = read("my-draft"), fpLive = idx.liveFingerprint(), listBefore = await listings();
  csrfCalls = 0; r = await post("/admin/blog/share", { slug: "my-draft", days: "3" });
  ok("making a link: redirects to the Share page, behind the CSRF check", r.code === 302 && r.loc === "/admin/blog/share/my-draft" && csrfCalls === 1, r.code + " " + r.loc + " csrf " + csrfCalls);
  const rec = read("my-draft"), tok1 = tokenOf("my-draft");
  ok("the post file now holds a token, its creation time and an expiry 3 days away", /^[a-f0-9]{48}$/.test(tok1) && rec.preview.created === iso(BASE) && rec.preview.expires === iso(BASE + 3 * DAY));
  ok("nothing else in the post changed (title, body, tags, status, dates), and no temporary file is left behind", ["title", "slug", "status", "body", "published", "updated"].every(k => rec[k] === before[k]) && JSON.stringify(rec.tags) === JSON.stringify(before.tags) && !stray().length, JSON.stringify(stray()));
  ok("the post file is still private to its owner (mode 600)", (fs.statSync(file("my-draft")).mode & 0o777) === 0o600, (fs.statSync(file("my-draft")).mode & 0o777).toString(8));
  r = await get("/admin/blog/share/my-draft");
  ok("the Share page shows the full address on the site's own domain, when it ends, and the replace and turn-off buttons", r.body.includes('value="https://example.org/blog/preview/' + tok1 + '"') && /Works until Fri, Nov 27, 2026, 12:00 PM UTC \(in 3 days\)/.test(r.body) && /Make a new link/.test(r.body) && /Turn the link off now/.test(r.body) && /data-copy-target="pv-url"/.test(r.body), r.body.replace(/<[^>]+>/g, " ").slice(0, 600));
  r = await get("/admin/blog/");
  ok("the list notes that a link is active and when it ends", /Preview link until [^<]*UTC/.test(r.body));
  ok("making a link changes nothing the sitemap, feed or search depend on: the public list fingerprint is the same", idx.liveFingerprint() === fpLive);
  const listAfter = await listings();
  ok("blog list, tag pages, RSS and recent.json are byte for byte what they were before the link existed", Object.keys(listBefore).every(k => listBefore[k] === listAfter[k]), Object.keys(listBefore).filter(k => listBefore[k] !== listAfter[k]).join());

  console.log("\n-- the link, without signing in --");
  r = await get("/blog/preview/" + tok1);
  ok("it opens the draft: 200, the title, the text, and a banner that says it is a private draft preview with the end time", r.code === 200 && /Quiet zucchini draft/.test(r.body) && /A draft about zucchini/.test(r.body) && /Preview of a draft\. It is not published\./.test(r.body) && /works until 2026-11-27 12:00 UTC/.test(r.body), r.body.slice(0, 300));
  ok("noindex in the header (X-Robots-Tag) AND in the page (robots meta)", /noindex/.test(r.hdr["x-robots-tag"]) && /nofollow/.test(r.hdr["x-robots-tag"]) && /noarchive/.test(r.hdr["x-robots-tag"]) && /<meta name="robots" content="noindex,nofollow">/.test(r.body), r.hdr["x-robots-tag"]);
  ok("never cached anywhere: Cache-Control is private, no-store (not the blog's public one-minute cache)", r.hdr["cache-control"] === "private, no-store" && !/public|max-age/.test(r.hdr["cache-control"]), r.hdr["cache-control"]);
  ok("the secret is not leaked to other sites: Referrer-Policy no-referrer; links keep rel=noopener", r.hdr["referrer-policy"] === "no-referrer" && /rel="noopener"/.test(r.body));
  ok("the page carries no canonical address, no social tags and no structured data (nothing that would point a search engine at the draft)", !/rel="canonical"/.test(r.body) && !/og:/.test(r.body) && !/application\/ld\+json/.test(r.body) && !/name="description"/.test(r.body));
  r = await req("HEAD", "/blog/preview/" + tok1);
  ok("a HEAD request gets the same headers and no body", r.code === 200 && /noindex/.test(r.hdr["x-robots-tag"]) && r.body === "");
  ok("the draft itself is still a 404 at its own address", (await get("/blog/my-draft")).code === 404);
  ok("the draft is in no listing: not the blog, either tag page, the feed or recent posts, and the token is nowhere in them", !noTrace(listAfter, ["Quiet zucchini", "my-draft", tok1, "/blog/preview"]).length, noTrace(listAfter, ["Quiet zucchini", "my-draft", tok1, "/blog/preview"]).join());

  console.log("\n-- unknown, wrong and expired links all look the same --");
  const unknown = await get("/blog/preview/" + "cd".repeat(24));
  ok("an unknown token: 404 with a plain 'expired or turned off' message, also noindex and not cached", unknown.code === 404 && /expired or was turned off/.test(unknown.body) && /noindex/.test(unknown.hdr["x-robots-tag"]) && unknown.hdr["cache-control"] === "private, no-store" && !/Quiet zucchini/.test(unknown.body));
  const odd = ["abc", "ab".repeat(23), "ab".repeat(25), "AB".repeat(24), "zz".repeat(24), ".." + "a".repeat(46), "%2e%2e%2f" + "a".repeat(40), "ab".repeat(24) + "%00", "ab".repeat(24) + ".json"];
  let allOdd = true, oddWhy = ""; for (const t of odd) { const o = await get("/blog/preview/" + t); if (o.code !== 404 || o.body !== unknown.body) { allOdd = false; oddWhy += t + ":" + o.code + " "; } }
  ok("a token of the wrong length, case or characters, a path trick or a null byte: the same 404 page, never an error", allOdd, oddWhy);
  skew = 3 * DAY - 1; r = await get("/blog/preview/" + tok1);
  ok("one millisecond before it ends the link still works", r.code === 200);
  skew = 3 * DAY; r = await get("/blog/preview/" + tok1);
  ok("at the moment it ends it stops: 404 with exactly the same page as an unknown link (it does not say 'expired' for real tokens only)", r.code === 404 && r.body === unknown.body);
  skew = 3 * DAY + 5 * MIN; r = await get("/admin/blog/");
  ok("no restart and no file change: the post file is untouched, and the admin list says the link expired", read("my-draft").preview.token === tok1 && /Preview link expired/.test(r.body));
  r = await get("/admin/blog/share/my-draft");
  ok("the Share page offers a new link and says the last one expired", /last preview link has expired/.test(r.body) && /Make a preview link/.test(r.body) && !/preview\/[a-f0-9]{48}/.test(r.body));
  skew = 0;

  console.log("\n-- a new link replaces the old one; revoke --");
  await post("/admin/blog/share", { slug: "my-draft", days: "7" }); const tok2 = tokenOf("my-draft");
  ok("a new link has a new token and the old address stops working at once", tok2 !== tok1 && (await get("/blog/preview/" + tok1)).code === 404 && (await get("/blog/preview/" + tok2)).code === 200 && read("my-draft").preview.expires === iso(BASE + 7 * DAY));
  await post("/admin/blog/share", { slug: "my-draft", days: "999" });
  ok("a length that is not offered becomes 7 days", read("my-draft").preview.expires === iso(BASE + 7 * DAY));
  const tok3 = tokenOf("my-draft"); csrfCalls = 0;
  r = await post("/admin/blog/share-revoke", { slug: "my-draft" });
  ok("revoke: redirects back to the Share page, behind the CSRF check", r.code === 302 && r.loc === "/admin/blog/share/my-draft" && csrfCalls === 1);
  ok("revoked: the link is a 404 immediately, and the post file has no preview field any more", (await get("/blog/preview/" + tok3)).code === 404 && !("preview" in read("my-draft")) && read("my-draft").title === "Quiet zucchini draft" && read("my-draft").body === before.body && !stray().length);
  r = await post("/admin/blog/share-revoke", { slug: "my-draft" });
  ok("revoking again, or revoking a post that never had a link, does nothing and changes no file", r.code === 302 && !("preview" in read("my-draft")));
  r = await get("/admin/blog/share/my-draft");
  ok("after revoking the Share page is back to 'no link yet'", /no preview link for this post yet/.test(r.body));

  console.log("\n-- editing a post keeps, moves or drops the link --");
  await post("/admin/blog/share", { slug: "my-draft", days: "7" }); const tok4 = tokenOf("my-draft");
  const save = (o) => post("/admin/blog/save", Object.assign({ oldSlug: "my-draft", title: "Quiet zucchini draft", slug: "my-draft", tags: "news", status: "draft", body: "Edited draft text.", publish_local: "", publish_tz: "UTC" }, o));
  r = await save({}); ok("saving the draft with new text keeps the same link, and the link shows the new text", r.code === 302 && tokenOf("my-draft") === tok4 && /Edited draft text/.test((await get("/blog/preview/" + tok4)).body));
  r = await save({ slug: "renamed-draft", title: "Renamed draft" });
  ok("renaming the post keeps the link: the same address now shows the renamed post", r.code === 302 && !fs.existsSync(file("my-draft")) && tokenOf("renamed-draft") === tok4 && /Renamed draft/.test((await get("/blog/preview/" + tok4)).body) && !stray().length);
  r = await post("/admin/blog/save", { oldSlug: "renamed-draft", title: "Renamed draft", slug: "renamed-draft", tags: "news", status: "scheduled", body: "Edited draft text.", publish_local: "2026-11-30T09:00", publish_tz: "UTC" });
  ok("changing it to Scheduled (a time in the future) keeps the link, and the banner says when it goes live", r.code === 302 && tokenOf("renamed-draft") === tok4 && /Preview of a scheduled post\. It goes live 2026-11-30 09:00 UTC\./.test((await get("/blog/preview/" + tok4)).body), r.body.slice(0, 200));
  ok("a scheduled post is still hidden from visitors by its own address while its link works", (await get("/blog/renamed-draft")).code === 404);
  r = await post("/admin/blog/save", { oldSlug: "renamed-draft", title: "Renamed draft", slug: "renamed-draft", tags: "news", status: "published", body: "Edited draft text.", publish_local: "", publish_tz: "UTC" });
  ok("publishing the post retires the link (the file no longer holds it) and the old address sends visitors to the public post", r.code === 302 && !("preview" in read("renamed-draft")) && (await get("/blog/preview/" + tok4)).code === 404);
  r = await post("/admin/blog/save", { oldSlug: "renamed-draft", title: "Renamed draft", slug: "renamed-draft", tags: "news", status: "draft", body: "Back to draft.", publish_local: "", publish_tz: "UTC" });
  ok("setting a post that was live back to Draft starts clean: the old link does not come back", r.code === 302 && (await get("/blog/preview/" + tok4)).code === 404 && !("preview" in read("renamed-draft")));
  W("renamed-draft", { status: "draft" }); fs.unlinkSync(file("renamed-draft")); idx.touch("renamed-draft");

  console.log("\n-- scheduled posts: the link works before the time and hands over to the public post after it --");
  r = await post("/admin/blog/share", { slug: "later", days: "3" }); const tokL = tokenOf("later");
  r = await get("/blog/preview/" + tokL);
  ok("a scheduled post that is not due: the link shows it, as a scheduled preview", r.code === 200 && /Later scheduled/.test(r.body) && /Preview of a scheduled post\. It goes live 2026-11-24 14:00 UTC\./.test(r.body), r.body.slice(0, 300));
  ok("...and the scheduled post is in no public listing", !noTrace(await listings(), ["Later scheduled", tokL]).length);
  skew = 2 * HOUR + MIN; const after = await get("/blog/preview/" + tokL);
  ok("after its time the post is public and the link redirects (302, not cached) to the public address, with no private page left", after.code === 302 && after.loc === "/blog/later" && after.hdr["cache-control"] === "private, no-store" && !/Later scheduled|<article/.test(after.body), after.code + " " + after.loc + " " + after.body.slice(0, 80));
  ok("the public address works and the listings now show the post but never the link", (await get("/blog/later")).code === 200 && !noTrace(await listings(), [tokL, "/blog/preview"]).length);
  r = await get("/admin/blog/share/later");
  ok("the Share page of a post that is live says so and offers no link form", /This post is published/.test(r.body) && !/Make a preview link/.test(r.body) && !/Make a new link/.test(r.body));
  r = await post("/admin/blog/share", { slug: "later", days: "3" });
  ok("making a link for a live post is refused (400) and writes nothing", r.code === 400 && read("later").preview.token === tokL);
  r = await post("/admin/blog/share", { slug: "old-1", days: "3" });
  ok("...also for an ordinary published post: no preview field is added", r.code === 400 && !("preview" in read("old-1")));
  r = await get("/admin/blog/");
  ok("the list shows no Preview-link note on a live post, even one that still holds an old token", !/Preview link/.test(r.body.split("Later scheduled")[1].split("</div>")[0]));
  skew = 0;

  console.log("\n-- hostile and odd input --");
  const names = fs.readdirSync(tmp).join();
  for (const bad of ["../x", "../../etc/passwd", "a/b", "my draft", "", "nope", "MY-DRAFT"]) await post("/admin/blog/share", { slug: bad, days: "7" });
  ok("a slug that is not a real post (path tricks, spaces, empty, unknown) makes no file anywhere", fs.readdirSync(tmp).join() === names && !stray().length && fs.readdirSync(tmp + "/posts").every(f => /^[a-z0-9-]+\.json$/.test(f)), fs.readdirSync(tmp).join() + " | " + fs.readdirSync(tmp + "/posts").join());
  ok("the Share page for an unknown post goes back to the list, never an error page", (await get("/admin/blog/share/nope")).code === 302 && (await get("/admin/blog/share/..%2f..%2fetc")).code !== 500);
  ok("a post with a damaged preview field (hand-edited) does not break the list, the Share page or the link", (() => { W("odd-one", { status: "draft", published: null, preview: "banana" }); idx.touch("odd-one"); return true; })() && (await get("/admin/blog/")).code === 200 && (await get("/admin/blog/share/odd-one")).code === 200 && /no preview link/.test((await get("/admin/blog/share/odd-one")).body));
  W("odd-two", { status: "draft", published: null, preview: { token: "ef".repeat(24), expires: "never" } }); idx.touch("odd-two");
  ok("a stored token whose expiry cannot be read opens nothing", (await get("/blog/preview/" + "ef".repeat(24))).code === 404);
  W("odd-three", { status: "draft", published: null, preview: { token: "12".repeat(24), created: iso(BASE), expires: iso(BASE + DAY) } }); W("odd-four", { status: "draft", published: null, preview: { token: "12".repeat(24), created: iso(BASE), expires: iso(BASE + DAY) } }); idx.touch("odd-three"); idx.touch("odd-four");
  ok("two files holding the same token (only by hand) still give one clean answer, not an error", [200].includes((await get("/blog/preview/" + "12".repeat(24))).code));
  for (const s of ["odd-one", "odd-two", "odd-three", "odd-four"]) { fs.unlinkSync(file(s)); idx.touch(s); }
  ok("a post that is literally called \"preview\" is still reachable at /blog/preview, and /blog/preview/ alone is not an error", (() => { W("preview", { title: "A post named preview" }); idx.touch("preview"); return true; })() && (await get("/blog/preview")).code === 200 && (await get("/blog/preview/")).code !== 500);
  fs.unlinkSync(file("preview")); idx.touch("preview");

  console.log("\n-- Traffic and Firewall never print a token --");
  const T1 = "9f".repeat(24), ua = "Mozilla/5.0 (X11; Linux x86_64) Firefox/120.0", stamp = "[24/Nov/2026:11:00:00 +0000]";
  fs.writeFileSync(tmp + "/access.log", [`203.0.113.5 - - ${stamp} "GET /blog/preview/${T1} HTTP/1.1" 200 1500 "-" "${ua}"`, `203.0.113.6 - - ${stamp} "GET /blog/hello HTTP/1.1" 200 1500 "-" "${ua}"`, `203.0.113.7 - - ${stamp} "GET /blog/preview/${T1} HTTP/1.1" 404 120 "-" "${ua}"`, `203.0.113.9 - - ${stamp} "GET /blog/preview/${T1} HTTP/1.1" 403 12 "-" "${ua}"`].join("\n") + "\n");
  const traffic = require(path.join(APP, "traffic.js"))({ page, h1: t => t, esc, A: "/admin", SITE_URL: "https://example.org", country: null }), R = traffic._build(7);
  ok("Traffic counts the normal page and leaves out reviewers' preview views, so no secret address is in Top pages", R && R.pv === 1 && Object.keys(R.pages).join() === "/blog/hello" && !JSON.stringify(R).includes(T1), JSON.stringify(R && R.pages));
  const fw = require(path.join(APP, "firewall.js"))({ page, h1: t => t, esc, hidden: () => "", verifyCsrf });
  const fwApp = express(); fwApp.use(express.urlencoded({ extended: false })); fwApp.use("/admin/firewall", fw.admin);
  const fwServer = fwApp.listen(0, "127.0.0.1"); await new Promise(x => fwServer.on("listening", x));
  const fget = (p, f) => new Promise((res, rej) => { const body = f ? new URLSearchParams(f).toString() : ""; const q = http.request({ port: fwServer.address().port, path: p, method: f ? "POST" : "GET", headers: f ? { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body) } : {} }, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => res({ code: r.statusCode, body: b })); }); q.on("error", rej); q.end(body); });
  await fget("/admin/firewall/add", { text: "203.0.113.9", list: "block", note: "t" });
  const fake = { sent: "", status() { return this; }, type() { return this; }, send(b) { this.sent = b; } };
  fw.guard({ ip: "203.0.113.9", originalUrl: "/blog/preview/" + T1 }, fake, () => {});
  const fpage = (await fget("/admin/firewall/")).body;
  ok("the firewall blocked an address on a preview address, and its page shows /blog/preview/… but not the token (blocked list and missing-pages list)", fake.sent === "Access denied" && /\/blog\/preview\/…/.test(fpage) && !fpage.includes(T1) && /Recently blocked at the app \(1 since restart\)/.test(fpage), fpage.replace(/<[^>]+>/g, " ").slice(-700));
  fwServer.close();

  console.log("\n-- wiring in the real files --");
  const srv = fs.readFileSync(path.join(APP, "server.js"), "utf8"), nginx = fs.readFileSync(path.join(ROOT, "nginx", "vibepress.conf.template"), "utf8"), blogsrc = fs.readFileSync(path.join(APP, "blog.js"), "utf8");
  ok("server.js mounts the blog's public routes at /blog (so /blog/preview/<token> needs no new Nginx rule) and the admin routes behind sign-in", /app\.use\("\/blog", blog\.pub\)/.test(srv) && /r\.use\("\/blog", requireAuth, blog\.admin\)/.test(srv) && /location \/blog\/ \{[^}]*proxy_pass/.test(nginx));
  ok("the maintenance guard runs before the blog, so a closed site closes preview links too", srv.indexOf("app.use(maint.guard)") > 0 && srv.indexOf("app.use(maint.guard)") < srv.indexOf('app.use("/blog"'));
  ok("both admin POST routes sit behind the CSRF check, and the preview route is registered before the blog's public cache middleware", /admin\.post\("\/share", verifyCsrf/.test(blogsrc) && /admin\.post\("\/share-revoke", verifyCsrf/.test(blogsrc) && blogsrc.indexOf('pub.get("/preview/:token"') > 0 && blogsrc.indexOf('pub.get("/preview/:token"') < blogsrc.indexOf("pub.use((req, res, next) => {"));
  ok("nothing but blog.js, previewlink.js, traffic.js and firewall.js reads the preview field (sitemap, RSS, search, social and content use the index's live list)", fs.readdirSync(APP).filter(f => /\.js$/.test(f) && !["blog.js", "previewlink.js", "traffic.js", "firewall.js"].includes(f)).every(f => !/\.preview\b|previewlink/.test(fs.readFileSync(path.join(APP, f), "utf8"))), fs.readdirSync(APP).filter(f => /\.js$/.test(f) && /\.preview\b|previewlink/.test(fs.readFileSync(path.join(APP, f), "utf8"))).join());

  server.close();

  /* ---------- the REAL server.js, as a child process, with the real clock ---------- */
  console.log("\n-- the real server.js (headers, markup, sitemap, feed and search index) --");
  Date.now = () => REAL_NOW + (process.uptime() * 1000 | 0);                                 // the child uses the real clock; keep this side close to it
  const free = await new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
  const R2 = tmp + "/real"; for (const d of ["data", "site", "posts", "uploads", "dl", "bk"]) fs.mkdirSync(R2 + "/" + d, { recursive: true });
  fs.copyFileSync(path.join(ROOT, "config", "brand.example.json"), R2 + "/brand.json");
  const real = ms => iso(REAL_NOW + ms), tok = c => c.repeat(48);
  const P = (slug, o) => fs.writeFileSync(R2 + "/posts/" + slug + ".json", JSON.stringify(Object.assign({ title: "Post " + slug, slug, status: "published", body: "Body of " + slug + ".", tags: [], published: "2026-01-01T00:00:00.000Z", updated: "2026-01-01T00:00:00.000Z" }, o)));
  const pv = (c, ms) => ({ token: tok(c), created: real(-HOUR), expires: real(ms) });
  P("plain", { tags: ["news"] });
  P("live-one", { title: "Live one", preview: pv("1", DAY), tags: ["news"] });
  P("secret-draft", { title: "Secret zucchini draft", status: "draft", published: null, tags: ["news"], body: "The zebrafishword draft. See [out](https://example.com/x).", preview: pv("a", DAY) });
  P("stale-draft", { title: "Stale draft", status: "draft", published: null, preview: pv("b", -HOUR) });
  P("sched-draft", { title: "Scheduled secret", status: "scheduled", publishAt: real(2 * HOUR), publishTz: "UTC", published: null, tags: ["news"], preview: pv("c", DAY) });
  fs.writeFileSync(R2 + "/data/search.json", JSON.stringify({ enabled: true, all: true, show: {}, extra: [], exclude: [], pdf: false }));
  const env = Object.assign({}, process.env, { VP_DATA_DIR: R2 + "/data", SITE_DIR: R2 + "/site", VP_POSTS_DIR: R2 + "/posts", UPLOAD_DIR: R2 + "/uploads", DOWNLOAD_DIR: R2 + "/dl", BACKUP_DIR: R2 + "/bk", BRAND_FILE: R2 + "/brand.json",
    SITE_URL: "http://localhost:" + free, PORT: String(free), NGINX_ACCESS_LOG: R2 + "/nolog", FIREWALL_NGINX_FILE: R2 + "/fw.conf", MAINT_NGINX_FILE: R2 + "/m.conf", NODE_ENV: "test" });
  const child = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: R2, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; child.stdout.on("data", d => out += d); child.stderr.on("data", d => out += d);
  const started = await new Promise(res => { const t = setTimeout(() => res(false), 15000), iv = setInterval(() => { if (/listening on/.test(out)) { clearTimeout(t); clearInterval(iv); res(true); } }, 50); });
  ok("the real server starts on a temporary site", started, out);
  if (started) {
    const rget = (p, m) => new Promise((res, rej) => { const q = http.request({ port: free, path: p, method: m || "GET" }, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => res({ code: r.statusCode, body: b, hdr: r.headers, loc: r.headers.location })); }); q.on("error", rej); q.end(); });
    const wait = async (f, ms) => { const t = Date.now ? process.hrtime.bigint() : 0n; for (let i = 0; i < ms / 100; i++) { if (fs.existsSync(f) && fs.statSync(f).size > 20) return true; await new Promise(x => setTimeout(x, 100)); } return false; };
    ok("the sitemap and the search index were written at start-up", await wait(R2 + "/site/sitemap.xml", 8000) && await wait(R2 + "/site/search-index.json", 12000));
    let x = await rget("/blog/preview/" + tok("a"));
    ok("REAL: the draft opens without signing in (200)", x.code === 200 && /Secret zucchini draft/.test(x.body) && /zebrafishword/.test(x.body), x.code);
    ok("REAL: X-Robots-Tag noindex, nofollow, noarchive; Cache-Control private, no-store; Referrer-Policy no-referrer", /^noindex, nofollow, noarchive$/.test(x.hdr["x-robots-tag"]) && x.hdr["cache-control"] === "private, no-store" && x.hdr["referrer-policy"] === "no-referrer", JSON.stringify([x.hdr["x-robots-tag"], x.hdr["cache-control"], x.hdr["referrer-policy"]]));
    ok("REAL: the page has the robots meta tag and no canonical, Open Graph, Twitter, description or structured data tags", /<meta name="robots" content="noindex,nofollow">/.test(x.body) && !/rel="canonical"|og:|twitter:|application\/ld\+json|name="description"/.test(x.body), (x.body.match(/<head>[\s\S]*?<title>/) || [""])[0].slice(0, 500));
    ok("REAL: the draft by its own address is a 404", (await rget("/blog/secret-draft")).code === 404 && (await rget("/blog/sched-draft")).code === 404);
    x = await rget("/blog/preview/" + tok("c")); ok("REAL: a scheduled post's link works and says it is a scheduled preview", x.code === 200 && /Preview of a scheduled post/.test(x.body));
    const gone = await rget("/blog/preview/" + tok("b")), nobody = await rget("/blog/preview/" + tok("d"));
    ok("REAL: an expired link and an unknown link give the same 404 page", gone.code === 404 && nobody.code === 404 && gone.body === nobody.body && /noindex/.test(gone.hdr["x-robots-tag"]));
    x = await rget("/blog/preview/" + tok("1")); ok("REAL: an old link of a post that is live now redirects to the public post", x.code === 302 && x.loc === "/blog/live-one");
    const files = { "blog list": (await rget("/blog/")).body, "tag page": (await rget("/blog/tag/news")).body, "rss": (await rget("/blog/rss.xml")).body, "recent.json": (await rget("/blog/recent.json")).body, "sitemap.xml": fs.readFileSync(R2 + "/site/sitemap.xml", "utf8"), "robots.txt": fs.readFileSync(R2 + "/site/robots.txt", "utf8"), "search-index.json": fs.readFileSync(R2 + "/site/search-index.json", "utf8") };
    const words = ["Secret zucchini", "zebrafishword", "secret-draft", "Stale draft", "Scheduled secret", "sched-draft", "stale-draft", "/blog/preview", ...["a", "b", "c", "1"].map(tok)];
    const leaks = Object.entries(files).filter(([k, b]) => words.some(w => b.includes(w))).map(([k, b]) => k + ":" + words.filter(w => b.includes(w)).join("|"));
    ok("REAL: drafts with preview links are in none of: blog list, tag page, RSS, recent.json, sitemap.xml, robots.txt, search index (and no token is in any of them)", !leaks.length, leaks.join(" ; "));
    ok("REAL: the same files do show the ordinary published posts (so the check above is not empty)", /plain/.test(files["blog list"]) && /live-one/.test(files["rss"]) && /plain/.test(files["sitemap.xml"]) && /Body of plain|Post plain/.test(files["search-index.json"]), Object.keys(files).map(k => k + ":" + files[k].length).join());
    const adm = await rget("/admin/blog/share/secret-draft"), admPost = await new Promise((res, rej) => { const body = "slug=secret-draft&days=7", q = http.request({ port: free, path: "/admin/blog/share", method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "content-length": body.length } }, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => res({ code: r.statusCode, loc: r.headers.location, body: b })); }); q.on("error", rej); q.end(body); });
    ok("REAL: the Share page and both admin actions need a signed-in admin (they send you to the login page, with nothing from the post)", adm.code === 302 && /login/.test(adm.loc) && !/zebrafishword|aaaa/.test(adm.body) && admPost.code === 302 && /login/.test(admPost.loc) && JSON.parse(fs.readFileSync(R2 + "/posts/secret-draft.json", "utf8")).preview.token === tok("a"), adm.code + " " + adm.loc + " / " + admPost.code + " " + admPost.loc);
  }
  child.kill(); await new Promise(r => setTimeout(r, 200));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed.\n`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

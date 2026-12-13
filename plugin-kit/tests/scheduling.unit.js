// Scheduled posts: Draft / Scheduled / Published, a scheduled post goes live by itself when its time passes (checked on read, no restart, no cron),
// and the blog, tag pages, RSS, recent.json, sitemap and search index all follow the schedule. Admin shows the time with its time zone.
//   node plugin-kit/tests/scheduling.unit.js
// Real Express and real HTTP on a random local port. The clock is replaced by a frozen one (Date.now) that the test moves forward,
// so "an hour later" takes no time and nothing is restarted or touched on disk between "before" and "after".
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http");
const APP = path.join(__dirname, "..", "..", "app");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-sched-"));
Object.assign(process.env, { VP_DATA_DIR: tmp + "/data", SITE_DIR: tmp + "/site", VP_POSTS_DIR: tmp + "/posts", SITE_URL: "https://example.org", SESSION_SECRET: "x".repeat(40),
  BRAND_FILE: tmp + "/brand.json", VP_ROOT: path.join(APP, ".."), TEMPLATES_DIR: path.join(APP, "..", "templates"), VP_POSTS_CHECK_MS: "0", VP_BLOG_PAGE_SIZE: "10", UPLOAD_DIR: tmp + "/uploads" });
for (const d of ["data", "site", "posts"]) fs.mkdirSync(tmp + "/" + d, { recursive: true });
fs.copyFileSync(path.join(APP, "..", "config", "brand.example.json"), tmp + "/brand.json");
const express = require(path.join(APP, "node_modules", "express"));
let pass = 0, fail = 0; const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? "  PASS  " : "  FAIL  ") + n + (c ? "" : "  -> " + String(x).slice(0, 400))); };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// frozen clock: 24 Nov 2026, 12:00 UTC. skew moves it forward.
const BASE = Date.UTC(2026, 10, 24, 12, 0, 0); let skew = 0; Date.now = () => BASE + skew;
const MIN = 60e3, HOUR = 3600e3, iso = ms => new Date(ms).toISOString();

const sched = require(path.join(APP, "schedule.js"));
const postindex = require(path.join(APP, "postindex.js")), idx = postindex.forDir(process.env.VP_POSTS_DIR);
const POSTS = process.env.VP_POSTS_DIR, file = s => POSTS + "/" + s + ".json", read = s => JSON.parse(fs.readFileSync(file(s), "utf8"));
const W = (slug, o) => { const rec = Object.assign({ title: "Post " + slug, slug, status: "published", body: "Body of " + slug + " about gardening.", tags: [], published: "2026-01-01T00:00:00.000Z", updated: "2026-01-01T00:00:00.000Z" }, o); fs.writeFileSync(file(slug), JSON.stringify(rec)); return rec; };
const page = (t, b, o) => `<html><head>${(o && o.head) || ""}<title>${t}</title></head><body>${b}</body></html>`;
const blog = require(path.join(APP, "blog.js"))({ page, h1: t => `<h1>${t}</h1>`, esc, hidden: () => "", verifyCsrf: (q, s, n) => n(), ld: o => `<script type="application/ld+json">${JSON.stringify(o)}</script>` });
const site = require(path.join(APP, "site.js"))({ page, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, s, n) => n(), pagesApi: { ensure: async () => "created", rebuildAll: async () => {} }, SITE_URL: "https://example.org" });
const app = express(); app.use(express.urlencoded({ extended: false })); app.use("/blog", blog.pub); app.use("/admin/blog", blog.admin); app.use("/admin/site", site.admin);
let server;
const get = p => new Promise((res, rej) => http.get({ port: server.address().port, path: p }, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => res({ code: r.statusCode, body: b, hdr: r.headers })); }).on("error", rej));
const post = (p, form) => new Promise((res, rej) => { const body = new URLSearchParams(form).toString(); const q = http.request({ port: server.address().port, path: p, method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body) } }, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => res({ code: r.statusCode, loc: r.headers.location, body: b })); }); q.on("error", rej); q.end(body); });
const titles = b => [...b.matchAll(/<h2><a href="\/blog\/([^"]+)"/g)].map(m => m[1]);
const sitemapSlugs = () => [...fs.readFileSync(tmp + "/site/sitemap.xml", "utf8").matchAll(/<loc>https:\/\/example.org\/blog\/([^<\/]+)<\/loc>/g)].map(m => m[1]).sort();
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  console.log("\n-- the rules: what counts as live --");
  ok("a time must name its zone (Z or an offset): \"2026-12-01T10:00:00\" and a bare date are refused", sched.parseInstant("2026-12-01T10:00:00") === null && sched.parseInstant("2026-12-01") === null && sched.parseInstant(1796119200000) === null && sched.parseInstant(null) === null);
  ok("an impossible date (31 February) is refused, not turned into 3 March", sched.parseInstant("2026-02-31T10:00:00Z") === null && sched.toUtc("2026-02-31T10:00", "UTC").ok === false);
  ok("good times parse: Z, milliseconds, +05:30", sched.parseInstant("2026-12-01T10:00:00.000Z") === Date.UTC(2026, 11, 1, 10) && sched.parseInstant("2026-12-01T10:00+05:30") === Date.UTC(2026, 11, 1, 4, 30));
  ok("an absurd year is refused", sched.parseInstant("1969-01-01T00:00:00Z") === null && sched.parseInstant("9999-01-01T00:00:00Z") === null);
  const at = (status, publishAt) => sched.stateOf({ status, publishAt }, BASE);
  ok("draft stays draft, published stays published, even with a stray publishAt", at("draft", iso(BASE - HOUR)) === "draft" && at("published", iso(BASE + HOUR)) === "published");
  ok("scheduled in the future is \"scheduled\"; exactly now and the past are \"published\"", at("scheduled", iso(BASE + 1)) === "scheduled" && at("scheduled", iso(BASE)) === "published" && at("scheduled", iso(BASE - 1)) === "published");
  ok("scheduled with no usable time, an unknown status, or no record is never live", at("scheduled", undefined) === "draft" && at("scheduled", "tomorrow") === "draft" && at("scheduled", "2026-12-01T10:00:00") === "draft" && at("pending", iso(BASE - HOUR)) === "draft" && sched.stateOf(null) === "draft" && sched.hasBadTime({ status: "scheduled" }) && !sched.hasBadTime({ status: "scheduled", publishAt: iso(BASE + HOUR) }));
  ok("when() is the publish moment: publishAt for scheduled, published otherwise", sched.when({ status: "scheduled", publishAt: "2026-12-01T10:00:00Z", published: null }) === "2026-12-01T10:00:00.000Z" && sched.when({ status: "published", published: "2026-01-02T00:00:00.000Z", updated: "x" }) === "2026-01-02T00:00:00.000Z");

  console.log("\n-- time zones --");
  const utc = (l, z) => { const r = sched.toUtc(l, z); return r.ok ? iso(r.ms) + (r.ambiguous ? "*" : "") : r.error; };
  ok("Los Angeles in winter is UTC-8, in summer UTC-7", utc("2026-12-01T14:30", "America/Los_Angeles") === "2026-12-01T22:30:00.000Z" && utc("2026-07-01T14:30", "America/Los_Angeles") === "2026-07-01T21:30:00.000Z");
  ok("a half-hour zone works (Kolkata UTC+5:30)", utc("2026-12-01T09:00", "Asia/Kolkata") === "2026-12-01T03:30:00.000Z");
  ok("UTC and a zone ahead of UTC (Auckland, summer UTC+13) work", utc("2026-12-01T09:00", "UTC") === "2026-12-01T09:00:00.000Z" && utc("2027-03-02T09:00", "Pacific/Auckland") === "2027-03-01T20:00:00.000Z");
  ok("a clock time skipped when clocks go forward does not exist: refused with a clear message (US, and a half-hour change at Lord Howe)", /does not exist in America\/Los_Angeles/.test(utc("2027-03-14T02:30", "America/Los_Angeles")) && /does not exist/.test(utc("2026-10-04T02:15", "Australia/Lord_Howe")) && utc("2027-03-14T03:30", "America/Los_Angeles") === "2027-03-14T10:30:00.000Z");
  ok("a clock time that happens twice when clocks go back uses the earlier one", utc("2027-11-07T01:30", "America/Los_Angeles") === "2027-11-07T08:30:00.000Z*");
  ok("an unknown zone or a path-like zone is refused", sched.toUtc("2026-12-01T10:00", "Nope/Zone").ok === false && sched.toUtc("2026-12-01T10:00", "../etc/passwd").ok === false && sched.toUtc("2026-12-01T10:00", "").ok === false && !sched.validZone("<script>"));
  ok("the zone list includes UTC and real zones", sched.zoneList().includes("UTC") && sched.zoneList().includes("America/Los_Angeles") && sched.zoneList().length > 200);
  let rt = true; for (const z of ["UTC", "America/New_York", "Europe/Berlin", "Asia/Kolkata", "Asia/Kathmandu", "Pacific/Auckland", "Australia/Adelaide", "America/St_Johns"]) for (const l of ["2026-01-15T00:00", "2026-06-15T12:45", "2026-12-31T23:59"]) { const r = sched.toUtc(l, z); if (!r.ok || sched.fromUtc(r.ms, z) !== l) rt = false; }
  ok("converting there and back gives the same clock time in 8 zones, 3 dates each", rt);
  ok("describe() shows the zone's short name, its full name and its offset; UTC is just UTC", sched.describe(Date.UTC(2026, 11, 1, 22, 30), "America/Los_Angeles") === "Tue, Dec 1, 2026, 2:30 PM PST (America/Los_Angeles, UTC-08:00)" && /UTC\+05:30\)$/.test(sched.describe(Date.UTC(2026, 11, 1, 22, 30), "Asia/Kolkata")) && sched.describe(Date.UTC(2026, 11, 1, 22, 30), "UTC") === "Tue, Dec 1, 2026, 10:30 PM UTC" && sched.utcText(Date.UTC(2026, 11, 1, 22, 30)) === "2026-12-01 22:30 UTC");

  server = app.listen(0, "127.0.0.1"); await new Promise(r => server.on("listening", r));
  // three ordinary published posts, one draft, and four scheduled: soon (+10 min), later (+2 h), one with no time, one with a time without a zone
  for (let i = 1; i <= 3; i++) W("old-" + i, { published: iso(BASE - (10 - i) * 864e5), updated: iso(BASE - (10 - i) * 864e5), tags: ["misc"] });
  W("a-draft", { status: "draft", published: null, tags: ["news"] });
  W("soon", { title: "Soon scheduled zucchini", status: "scheduled", publishAt: iso(BASE + 10 * MIN), publishTz: "America/Los_Angeles", published: null, updated: iso(BASE - HOUR), tags: ["news"], body: "A post about zucchini." });
  W("later", { title: "Later scheduled", status: "scheduled", publishAt: iso(BASE + 2 * HOUR), publishTz: "UTC", published: null, updated: iso(BASE - HOUR), tags: ["news"] });
  W("no-time", { status: "scheduled", published: null, tags: ["news"] });
  W("no-zone", { status: "scheduled", publishAt: "2026-11-24T10:00:00", published: null, tags: ["news"] });

  console.log("\n-- before the time: scheduled posts are invisible everywhere --");
  let r = await get("/blog/");
  ok("the blog list shows only the 3 published posts", titles(r.body).join() === "old-3,old-2,old-1", titles(r.body).join());
  ok("a scheduled post's address is a 404 (same as a draft), also one with no usable time", [(await get("/blog/soon")).code, (await get("/blog/later")).code, (await get("/blog/no-time")).code, (await get("/blog/no-zone")).code, (await get("/blog/a-draft")).code].every(c => c === 404));
  r = await get("/blog/rss.xml");
  ok("RSS has the 3 published posts and no scheduled one", (r.body.match(/<item>/g) || []).length === 3 && !/soon|later|no-time|no-zone/.test(r.body));
  r = JSON.parse((await get("/blog/recent.json")).body);
  ok("recent.json has no scheduled post", r.length === 3 && !r.some(x => /soon|later|no-/.test(x.url)));
  ok("a tag page does not list a scheduled post (the tag \"news\" has only the draft and scheduled posts)", /No posts yet/.test((await get("/blog/tag/news")).body) && !/href="\/blog\/(soon|later|no-time|no-zone|a-draft)"/.test((await get("/blog/tag/news")).body));

  // capture the 5-minute timers the app starts (site: sitemap check, search: index check) so the test can fire them
  const timers = []; const realSI = global.setInterval; global.setInterval = (fn, ms) => { timers.push({ fn, ms }); return { unref() {} }; };
  const store = require(path.join(APP, "store.js")), cfgmod = require(path.join(APP, "searchconfig.js"));
  const search = require(path.join(APP, "search.js"))({ page, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, s, n) => n(), SITE_URL: "https://example.org", publish: () => {} });
  store.write("search.json", cfgmod.fromForm({ enabled: "1" }).value);
  const t0 = timers.length; site.start(); const siteTimers = timers.slice(t0); const t1 = timers.length; search.start(); const searchTimers = timers.slice(t1); global.setInterval = realSI;
  await sleep(400);
  const sidx = () => JSON.parse(fs.readFileSync(tmp + "/site/search-index.json", "utf8")), postDocs = () => sidx().docs.filter(d => /^\/blog\/[^\/]+$/.test(d.u)).map(d => d.u.slice(6)).sort();
  const siteTick = siteTimers.find(t => t.ms === 5 * 60e3), searchTick = searchTimers.find(t => t.ms === 5 * 60e3);
  ok("the app starts a 5-minute check for the sitemap and one for search", !!siteTick && !!searchTick && siteTimers.some(t => t.ms === 3600e3));
  ok("the sitemap lists only the 3 published posts", sitemapSlugs().join() === "old-1,old-2,old-3", sitemapSlugs().join());
  ok("the search index holds only the 3 published posts (and no scheduled text)", postDocs().join() === "old-1,old-2,old-3" && !/zucchini/.test(JSON.stringify(sidx())), postDocs().join());

  console.log("\n-- the admin list shows the status and the publish time with its zone --");
  r = await get("/admin/blog/");
  const row = slug => (r.body.split('<div class="row">').find(x => x.includes('<strong>' + (slug === "soon" ? "Soon scheduled zucchini" : slug === "later" ? "Later scheduled" : "Post " + slug) + '</strong>')) || "");
  ok("a scheduled post shows a Scheduled badge, \"Goes live\", the zone's name, its UTC offset, the UTC time and how long to wait", /Scheduled<\/span>/.test(row("soon")) && /Goes live Tue, Nov 24, 2026, 4:10 AM PST \(America\/Los_Angeles, UTC-08:00\) = 2026-11-24 12:10 UTC \(in 10 minutes\)/.test(row("soon")), row("soon").replace(/<[^>]+>/g, " "));
  ok("a scheduled post in UTC says UTC and has no repeated UTC part", /Goes live Tue, Nov 24, 2026, 2:00 PM UTC \(in 2 hours\)/.test(row("later")), row("later").replace(/<[^>]+>/g, " "));
  ok("a published post shows Published with its publish time and zone; a draft shows Draft and no time", /Published<\/span>/.test(row("old-1")) && /Published .*UTC/.test(row("old-1").replace(/<[^>]+>/g, " ")) && /Draft<\/span>/.test(row("a-draft")) && !/Goes live|Published [A-Z]/.test(row("a-draft").replace(/<[^>]+>/g, " ")));
  ok("a scheduled post with no usable time is flagged in the list and is not offered as View", /no usable publish time/.test(row("no-time")) && !/href="\/blog\/no-time"/.test(row("no-time")));
  ok("only live posts get a View link", /href="\/blog\/old-1"/.test(row("old-1")) && !/href="\/blog\/soon"/.test(row("soon")));

  console.log("\n-- the time passes: nothing is restarted, nothing on disk changes --");
  const files0 = fs.readdirSync(POSTS).map(f => f + fs.statSync(POSTS + "/" + f).mtimeMs).join(), fp0 = idx.fingerprint(), lfp0 = idx.liveFingerprint(), s0 = { ...idx.stats };
  ok("the next waiting post is the one at +10 minutes", idx.nextDue() === BASE + 10 * MIN);
  r = await get("/blog/"); ok("cache time is a full minute while the next one is 10 minutes away", r.hdr["cache-control"] === "public, max-age=60", r.hdr["cache-control"]);
  skew = 9 * MIN + 40e3;                                              // 20 seconds before it is due
  r = await get("/blog/"); ok("20 seconds before the time the post is still hidden and the page may be cached for at most 20 seconds", titles(r.body).join() === "old-3,old-2,old-1" && r.hdr["cache-control"] === "public, max-age=20", r.hdr["cache-control"]);
  skew = 10 * MIN;                                                    // exactly at the time
  r = await get("/blog/");
  ok("at the exact moment the post is on the blog list, newest first", titles(r.body).join() === "soon,old-3,old-2,old-1", titles(r.body).join());
  ok("its page opens, with the date in the zone its author chose", (r = await get("/blog/soon")).code === 200 && /Soon scheduled zucchini/.test(r.body) && /November 24, 2026/.test(r.body));
  ok("it took exactly one rebuild of the lists, no file was read, no file changed, and the post file still says scheduled", idx.stats.rebuilds === s0.rebuilds + 1 && idx.stats.fileReads === s0.fileReads && fs.readdirSync(POSTS).map(f => f + fs.statSync(POSTS + "/" + f).mtimeMs).join() === files0 && read("soon").status === "scheduled");
  ok("the index fingerprint (used by the search check) and the public-list fingerprint both changed without any file changing", idx.fingerprint() !== fp0 && idx.liveFingerprint() !== lfp0);
  const s1 = { ...idx.stats }; await get("/blog/"); await get("/blog/soon"); await get("/blog/rss.xml");
  ok("and then it settles: more requests cause no further rebuild", idx.stats.rebuilds === s1.rebuilds);
  ok("the later post (+2 hours) and the posts with no usable time are still hidden", [(await get("/blog/later")).code, (await get("/blog/no-time")).code, (await get("/blog/no-zone")).code].every(c => c === 404) && idx.nextDue() === BASE + 2 * HOUR);
  r = await get("/blog/rss.xml");
  ok("RSS now has the post first, with a real date (the publish time), not \"Invalid Date\"", (r.body.match(/<item>/g) || []).length === 4 && r.body.indexOf("/blog/soon<") < r.body.indexOf("/blog/old-3<") && r.body.includes("<pubDate>" + new Date(BASE + 10 * MIN).toUTCString() + "</pubDate>") && !/Invalid Date/.test(r.body), r.body.slice(0, 500));
  r = JSON.parse((await get("/blog/recent.json")).body);
  ok("recent.json has it first, dated by its publish time", r[0].url === "/blog/soon" && r[0].date === iso(BASE + 10 * MIN) && /zucchini/.test(r[0].excerpt), JSON.stringify(r[0]));
  ok("the tag page has it (draft and not-yet-due posts with the same tag stay out)", titles((await get("/blog/tag/news")).body).join() === "soon");
  ok("the post's structured data carries the publish time", /"datePublished":"2026-11-24T12:10:00.000Z"/.test((await get("/blog/soon")).body));
  ok("the admin list now says Published, \"Went live on schedule\" and offers View", (r = await get("/admin/blog/"), /Published<\/span>/.test(row("soon")) && /Went live on schedule Tue, Nov 24, 2026, 4:10 AM PST \(America\/Los_Angeles, UTC-08:00\)/.test(row("soon")) && /href="\/blog\/soon"/.test(row("soon"))), row("soon").replace(/<[^>]+>/g, " "));

  console.log("\n-- sitemap and search follow within the 5-minute check --");
  ok("before the check runs the files still say the old thing", sitemapSlugs().join() === "old-1,old-2,old-3" && postDocs().join() === "old-1,old-2,old-3");
  await siteTick.fn(); await searchTick.fn();
  ok("after the 5-minute check the sitemap lists the post, dated by its publish time (not the older edit date)", sitemapSlugs().join() === "old-1,old-2,old-3,soon" && /blog\/soon<\/loc><lastmod>2026-11-24</.test(fs.readFileSync(tmp + "/site/sitemap.xml", "utf8")) && !/later|no-time|a-draft/.test(fs.readFileSync(tmp + "/site/sitemap.xml", "utf8")));
  ok("and the search index finds the post by its text", postDocs().join() === "old-1,old-2,old-3,soon" && sidx().docs.some(d => d.u === "/blog/soon" && /zucchini/.test(d.x)), postDocs().join());
  fs.unlinkSync(tmp + "/site/sitemap.xml"); await siteTick.fn();
  ok("the sitemap check writes nothing when the public list has not changed", !fs.existsSync(tmp + "/site/sitemap.xml"));
  const bt = store.read("search-status.json", null).built; await searchTick.fn();
  ok("the search check rebuilds nothing when nothing changed", store.read("search-status.json", null).built === bt);
  skew = 2 * HOUR + MIN; await get("/blog/");
  await siteTick.fn(); await searchTick.fn();
  ok("two hours on, the second post reaches the sitemap and the search index the same way", sitemapSlugs().join() === "later,old-1,old-2,old-3,soon" && postDocs().join() === "later,old-1,old-2,old-3,soon", sitemapSlugs().join() + " / " + postDocs().join());
  ok("and the blog list has both, newest first", titles((await get("/blog/")).body).slice(0, 2).join() === "later,soon");
  ok("nothing is waiting any more, so pages are cached for a full minute again", idx.nextDue() === Infinity && (await get("/blog/")).hdr["cache-control"] === "public, max-age=60");

  console.log("\n-- a hidden post leaves the sitemap and search after the next check, too --");
  await post("/admin/blog/save", { oldSlug: "later", title: "Later scheduled", slug: "later", tags: "news", status: "draft", body: "x" });
  ok("switching a live scheduled post to Draft hides it at once", (await get("/blog/later")).code === 404 && !/later/.test((await get("/blog/rss.xml")).body));
  await siteTick.fn(); await searchTick.fn();
  ok("the next 5-minute check takes it out of the sitemap and search", sitemapSlugs().join() === "old-1,old-2,old-3,soon" && postDocs().join() === "old-1,old-2,old-3,soon");

  console.log("\n-- admin: saving a scheduled post --");
  const noon = sched.fromUtc(BASE + 3 * HOUR, "America/Los_Angeles");   // a local time 3 hours ahead, as the box would send it
  let sv = await post("/admin/blog/save", { title: "From the admin", slug: "from-admin", tags: "adm", status: "scheduled", publish_local: noon, publish_tz: "America/Los_Angeles", body: "Hello admin" });
  let rec = read("from-admin");
  ok("a scheduled post is saved with status scheduled, the exact moment in UTC and the zone", sv.code === 302 && rec.status === "scheduled" && rec.publishAt === iso(BASE + 3 * HOUR) && rec.publishTz === "America/Los_Angeles" && rec.published === null, JSON.stringify(rec));
  ok("it is not visible yet", (await get("/blog/from-admin")).code === 404 && !/from-admin/.test((await get("/blog/")).body));
  r = await get("/admin/blog/edit/from-admin");
  ok("editing it shows Scheduled selected, the time in the zone it was entered in, and the zone selected", /<option value="scheduled" selected>/.test(r.body) && r.body.includes('value="' + noon + '"') && /<option value="America\/Los_Angeles" selected>/.test(r.body) && /Goes live .*PST \(America\/Los_Angeles, UTC-08:00\)/.test(r.body));
  ok("the editor lists the zones and has the three statuses; the box script is loaded", (r.body.match(/<option value="[A-Za-z_\/+\-0-9]+"/g) || []).length > 200 && /value="draft"/.test(r.body) && /value="scheduled"/.test(r.body) && /value="published"/.test(r.body) && /\/shared\/blog-schedule\.js/.test(r.body));
  ok("a new post's editor has no zone stored, so the browser script may pick the viewer's zone", /data-tz-auto="1"/.test((await get("/admin/blog/new")).body) && !/data-tz-auto/.test(r.body));
  const before = fs.readdirSync(POSTS).length;
  sv = await post("/admin/blog/save", { title: "Too late", slug: "too-late", status: "scheduled", publish_local: sched.fromUtc(BASE + 2 * HOUR, "UTC"), publish_tz: "UTC", body: "x" });
  ok("a time that has already passed is refused with a message that says what to do, and nothing is written", sv.code === 400 && /That time has already passed/.test(sv.body) && /set Status to Published/.test(sv.body) && !fs.existsSync(file("too-late")) && fs.readdirSync(POSTS).length === before, sv.body.slice(0, 300));
  ok("the form is shown again with what was typed", /value="Too late"/.test(sv.body) && sv.body.includes('value="' + sched.fromUtc(BASE + 2 * HOUR, "UTC") + '"') && /<option value="scheduled" selected>/.test(sv.body));
  sv = await post("/admin/blog/save", { title: "No time", slug: "no-time-x", status: "scheduled", publish_local: "", publish_tz: "UTC", body: "x" });
  ok("Scheduled without a date and time is refused", sv.code === 400 && /Choose the date and time/.test(sv.body) && !fs.existsSync(file("no-time-x")));
  sv = await post("/admin/blog/save", { title: "Bad zone", slug: "bad-zone", status: "scheduled", publish_local: sched.fromUtc(BASE + 5 * HOUR, "UTC"), publish_tz: "Mars/Olympus", body: "x" });
  ok("an unknown time zone is refused", sv.code === 400 && /Choose a time zone/.test(sv.body) && !fs.existsSync(file("bad-zone")));
  sv = await post("/admin/blog/save", { title: "Gap", slug: "gap", status: "scheduled", publish_local: "2027-03-14T02:30", publish_tz: "America/Los_Angeles", body: "x" });
  ok("a clock time that does not exist (spring forward) is refused with its zone named", sv.code === 400 && /does not exist in America\/Los_Angeles/.test(sv.body) && !fs.existsSync(file("gap")));
  sv = await post("/admin/blog/save", { title: "Twice", slug: "twice", status: "scheduled", publish_local: "2027-11-07T01:30", publish_tz: "America/Los_Angeles", body: "x" });
  ok("a clock time that happens twice is accepted and uses the earlier one", sv.code === 302 && read("twice").publishAt === "2027-11-07T08:30:00.000Z");
  sv = await post("/admin/blog/save", { title: "Junk", slug: "junk", status: "scheduled", publish_local: "not a date", publish_tz: "UTC", body: "x" });
  ok("junk in the date box is refused", sv.code === 400 && /not valid/.test(sv.body) && !fs.existsSync(file("junk")));
  sv = await post("/admin/blog/save", { title: "Weird status", slug: "weird", status: "pending", body: "x" });
  ok("an unknown status falls back to Draft, never to published", sv.code === 302 && read("weird").status === "draft" && !("publishAt" in read("weird")));
  sv = await post("/admin/blog/save", { title: "Plain", slug: "plain-pub", status: "published", publish_local: "2030-01-01T00:00", publish_tz: "UTC", body: "x" });
  ok("a Published or Draft post ignores the schedule fields and stores no publishAt", read("plain-pub").status === "published" && !("publishAt" in read("plain-pub")) && !("publishTz" in read("plain-pub")) && (await get("/blog/plain-pub")).code === 200);

  console.log("\n-- admin: changing the plan --");
  sv = await post("/admin/blog/save", { oldSlug: "from-admin", title: "From the admin", slug: "from-admin", tags: "adm", status: "scheduled", publish_local: sched.fromUtc(BASE + 5 * HOUR, "Asia/Kolkata"), publish_tz: "Asia/Kolkata", body: "Hello admin" });
  ok("re-scheduling to another time and zone replaces both", read("from-admin").publishAt === iso(BASE + 5 * HOUR) && read("from-admin").publishTz === "Asia/Kolkata");
  r = await get("/admin/blog/edit/plain-pub");
  ok("opening a live post warns that scheduling it would take it offline", /This post is live now/.test(r.body) && /<option value="published" selected>/.test(r.body));
  sv = await post("/admin/blog/save", { oldSlug: "plain-pub", title: "Plain", slug: "plain-pub", status: "scheduled", publish_local: sched.fromUtc(BASE + 8 * HOUR, "UTC"), publish_tz: "UTC", body: "x" });
  ok("scheduling a live post for later takes it offline until then, and it keeps its first published date in the file", (await get("/blog/plain-pub")).code === 404 && read("plain-pub").status === "scheduled" && read("plain-pub").published !== null);
  sv = await post("/admin/blog/save", { oldSlug: "plain-pub", title: "Plain", slug: "plain-pub", status: "published", body: "x" });
  ok("choosing Published again brings it back at once and drops the schedule", (await get("/blog/plain-pub")).code === 200 && read("plain-pub").status === "published" && !("publishAt" in read("plain-pub")));

  console.log("\n-- admin: a scheduled post after it went live --");
  const soonAt = read("soon").publishAt;
  r = await get("/admin/blog/edit/soon");
  ok("its editor shows Published selected and says it went live on schedule", /<option value="published" selected>/.test(r.body) && /Went live on schedule/.test(r.body));
  sv = await post("/admin/blog/save", { oldSlug: "soon", title: "Soon scheduled zucchini", slug: "soon", tags: "news", status: "published", body: "A post about zucchini, edited." });
  rec = read("soon");
  ok("saving it as Published keeps the day it went live as its published date and drops the schedule fields", rec.status === "published" && rec.published === soonAt && !("publishAt" in rec) && !("publishTz" in rec), JSON.stringify(rec));
  ok("it stays live, in the same place in the list", titles((await get("/blog/")).body).indexOf("soon") >= 0 && (await get("/blog/soon")).code === 200);
  // a form that was opened before the time and saved after it, with the same time
  const lateForm = { oldSlug: "from-admin", title: "From the admin", slug: "from-admin", tags: "adm", status: "scheduled", publish_local: sched.fromUtc(BASE + 5 * HOUR, "Asia/Kolkata"), publish_tz: "Asia/Kolkata", body: "Hello admin" };
  skew = 5 * HOUR + MIN;
  ok("it went live by itself at its time", (await get("/blog/from-admin")).code === 200);
  sv = await post("/admin/blog/save", lateForm);
  rec = read("from-admin");
  ok("saving the unchanged form after the time has passed is not an error: it becomes Published with the planned time as its date", sv.code === 302 && rec.status === "published" && rec.published === iso(BASE + 5 * HOUR) && !("publishAt" in rec), JSON.stringify(rec) + " " + sv.code);
  ok("while a different, past time is still refused", (await post("/admin/blog/save", Object.assign({}, lateForm, { oldSlug: "from-admin", publish_local: sched.fromUtc(BASE + 4 * HOUR, "Asia/Kolkata") }))).code === 400);

  console.log("\n-- the date shown to visitors uses the author's zone --");
  skew = 0;
  sv = await post("/admin/blog/save", { title: "Auckland morning", slug: "auckland", status: "scheduled", publish_local: "2026-11-26T09:00", publish_tz: "Pacific/Auckland", body: "x" });
  const aAt = read("auckland").publishAt;
  ok("9:00 on 26 November in Auckland is 25 November 20:00 UTC (stored as that)", aAt === "2026-11-25T20:00:00.000Z", aAt);
  skew = 2 * 864e5;
  r = await get("/blog/auckland");
  ok("the post page says 26 November (the author's day), not 25 November (the UTC day)", r.code === 200 && /November 26, 2026/.test(r.body) && !/November 25, 2026/.test(r.body), r.body.replace(/<[^>]+>/g, " ").slice(0, 200));
  ok("the blog list shows the same day", /November 26, 2026/.test((await get("/blog/")).body));
  skew = 0;

  console.log("\n-- the clock is set back --");
  skew = 3 * 864e5; await get("/blog/");                              // three days on: everything scheduled so far is live
  ok("with the clock ahead, the Auckland post is live", (await get("/blog/auckland")).code === 200);
  skew = 0;
  ok("when the clock is set back (a time correction), the post that is not due by the new time is hidden again, and no file was needed", (await get("/blog/auckland")).code === 404 && !/auckland/.test((await get("/blog/")).body));
  ok("and the index keeps scanning for new files after the clock went back", (W("after-back", {}), (await get("/blog/after-back")).code === 200));
  skew = 3 * 864e5; await get("/blog/"); skew = 0;

  console.log("\n-- old posts and odd files keep working --");
  W("legacy", { published: "2025-05-05T00:00:00.000Z", updated: "2025-05-05T00:00:00.000Z" });
  ok("a post written before this feature (status published, no publishAt) is live and keeps its date", (r = await get("/blog/legacy")).code === 200 && /May 5, 2025/.test(r.body), r.code + " " + r.body.replace(/<[^>]+>/g, " ").slice(0, 300));
  W("legacy-draft", { status: "draft", published: null });
  ok("an old draft is still hidden", (await get("/blog/legacy-draft")).code === 404);
  fs.writeFileSync(file("zz-hand"), JSON.stringify({ title: "Hand edited", slug: "zz-hand", status: "scheduled", publishAt: iso(Date.now() + HOUR), body: "x" }));
  ok("a post file edited by hand to Scheduled is noticed and kept hidden until its time (no restart)", (await get("/blog/zz-hand")).code === 404);
  skew = HOUR + MIN;
  ok("and appears when the time comes, without a publishTz (the date is shown in the server's zone)", (r = await get("/blog/zz-hand")).code === 200, r.code + " " + idx.nextDue() + " " + (Date.now() + HOUR) + " " + JSON.stringify(idx.get("zz-hand")));
  skew = 0;
  ok("records handed out by the index are still frozen", Object.isFrozen(idx.live()[0]) && Object.isFrozen(idx.live()));

  server.close(); fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed.\n`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

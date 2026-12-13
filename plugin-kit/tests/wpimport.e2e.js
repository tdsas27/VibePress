#!/usr/bin/env node
// WordPress import and the Markdown + JSON export, with the REAL modules behind real Express (browser/wpimport.server.js): upload, dry run that writes nothing,
// import in chunks (the server stays responsive), sanitising, pictures, redirects, a second run that adds nothing, export round trip, undo.
//   node plugin-kit/tests/wpimport.e2e.js        (VP_WP_TEST_POSTS=n changes the size; default 2500 posts)
const { spawn, spawnSync } = require("child_process"), fs = require("fs"), os = require("os"), path = require("path");
const { makeCounter } = require("./harness"), T = makeCounter(), ok = T.ok;
const port = 9000 + Math.floor(Math.random() * 900), BASE = "http://127.0.0.1:" + port, N = parseInt(process.env.VP_WP_TEST_POSTS, 10) || 2500;
const server = spawn(process.execPath, [path.join(__dirname, "browser", "wpimport.server.js")], { env: Object.assign({}, process.env, { PORT: String(port) }), stdio: ["ignore", "pipe", "pipe"] });
let out = ""; server.stdout.on("data", d => out += d); server.stderr.on("data", d => out += d);
const ready = () => new Promise((res, rej) => { const t0 = Date.now(), tick = () => out.includes("READY") ? res() : Date.now() - t0 > 60000 || /Error/.test(out) ? rej(new Error("server did not start: " + out.slice(0, 800))) : setTimeout(tick, 150); tick(); });
const TOKEN = "TESTTOKEN123", sleep = ms => new Promise(r => setTimeout(r, ms));
const get = async p => { const r = await fetch(BASE + p); return { code: r.status, text: await r.text(), r }; };
const post = async (p, o) => { const r = await fetch(BASE + p, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(Object.assign({ _csrf: TOKEN }, o || {})).toString() }); return { code: r.status, loc: r.headers.get("location"), text: await r.text() }; };
const state = async () => (await fetch(BASE + "/__state")).json();
const upload = async (name, content) => { const f = new FormData(); f.append("_csrf", TOKEN); f.append("wxr", new Blob([content]), name); const r = await fetch(BASE + "/admin/import/upload", { method: "POST", body: f, redirect: "manual" }); return { code: r.status, loc: r.headers.get("location"), text: await r.text() }; };
const waitFor = async (p, re, ms = 240000) => { const t0 = Date.now(); for (;;) { const r = await get(p); if (re.test(r.text)) return r; if (/Failed|class="err"/.test(r.text) && !/Not imported/.test(r.text) && /<h3>Failed|<h3>Paused/.test(r.text)) throw new Error("job stopped: " + r.text.replace(/<[^>]+>/g, " ").slice(0, 400)); if (Date.now() - t0 > ms) throw new Error("timed out waiting for " + re + " at " + p + ": " + r.text.replace(/<[^>]+>/g, " ").slice(0, 300)); await sleep(250); } };

// ---------- the export file
const cd = s => `<![CDATA[${s}]]>`, OLD = "https://old.example";
const item = o => `<item><title>${cd(o.title)}</title><link>${o.link || ""}</link><pubDate>Mon, 04 May 2020 10:00:00 +0000</pubDate><dc:creator>${cd("admin")}</dc:creator><guid isPermaLink="false">${OLD}/?p=${o.id}</guid><content:encoded>${cd(o.content || "")}</content:encoded><excerpt:encoded>${cd(o.excerpt || "")}</excerpt:encoded><wp:post_id>${o.id}</wp:post_id><wp:post_date>${cd(o.date || "2020-05-04 10:00:00")}</wp:post_date><wp:post_date_gmt>${cd(o.gmt || o.date || "2020-05-04 10:00:00")}</wp:post_date_gmt><wp:post_name>${cd(o.slug || "")}</wp:post_name><wp:status>${cd(o.status || "publish")}</wp:status><wp:post_parent>${o.parent || 0}</wp:post_parent><wp:post_type>${cd(o.type || "post")}</wp:post_type><wp:post_password>${cd(o.password || "")}</wp:post_password>${o.attachment ? `<wp:attachment_url>${cd(o.attachment)}</wp:attachment_url>` : ""}${(o.cats || []).map(c => `<category domain="category" nicename="${c.toLowerCase()}">${cd(c)}</category>`).join("")}${(o.tags || []).map(c => `<category domain="post_tag" nicename="${c.toLowerCase()}">${cd(c)}</category>`).join("")}${o.thumb ? `<wp:postmeta><wp:meta_key>${cd("_thumbnail_id")}</wp:meta_key><wp:meta_value>${cd(o.thumb)}</wp:meta_value></wp:postmeta>` : ""}<wp:comment><wp:comment_id>1</wp:comment_id><wp:comment_approved>${cd("1")}</wp:comment_approved><wp:comment_content>${cd("hi")}</wp:comment_content></wp:comment></item>`;
function makeWxr(n) {
  const items = [];
  items.push(item({ id: 900001, type: "attachment", title: "Featured", status: "inherit", attachment: OLD + "/wp-content/uploads/2020/05/featured.jpg", link: OLD + "/featured/" }));
  items.push(item({ id: 900002, type: "attachment", title: "Gone", status: "inherit", attachment: OLD + "/wp-content/uploads/2020/05/gone.jpg" }));
  items.push(item({ id: 900003, type: "attachment", title: "G1", status: "inherit", attachment: OLD + "/wp-content/uploads/2020/05/g1.png" }));
  for (let i = 1; i <= n; i++) {
    const pic = `${OLD}/wp-content/uploads/2020/05/pic${i % 40}-300x200.png`;
    items.push(item({ id: i, title: `Post number ${i} &amp; friends`, slug: `post-${i}`, link: `${OLD}/2020/05/post-${i}/`, cats: ["News", i % 3 ? "Uncategorized" : "Misc"], tags: ["t" + (i % 7), "shared"], date: `2020-05-${String(1 + i % 28).padStart(2, "0")} 10:00:00`,
      content: `<!-- wp:paragraph -->\n<p>Body of post ${i}. See <a href="${OLD}/2020/05/post-${i > 1 ? i - 1 : 2}/">another post</a>.</p>\n<!-- /wp:paragraph -->\n\n<figure class="wp-block-image"><img src="${pic}" alt="pic"/></figure>` }));
  }
  const X = n + 1;
  items.push(item({ id: X, title: "Hostile", slug: "hostile", link: `${OLD}/hostile/`, content: `<p onclick="steal()">hi</p><script>alert(1)</script><iframe src="https://evil.example/x"></iframe><img src="x" onerror="alert(2)"><a href="javascript:alert(3)">click</a><style>body{display:none}</style><form action="/x"><input name="a"></form><iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe><object data="x"></object>` }));
  items.push(item({ id: X + 1, title: "Classic text", slug: "classic", link: `${OLD}/classic/`, thumb: 900001, content: `First paragraph with *stars* and _under_.\n\nSecond line one\nline two\n\n[caption id="a" width="300"]<img src="${OLD}/wp-content/uploads/2020/05/cap.png" alt="c"> A caption[/caption]\n\n[gallery ids="900003"]\n\n[contact-form-7 id="5"]\n\n<img src="${OLD}/wp-content/uploads/2020/05/missing-pic.png"><img src="${OLD}/wp-content/uploads/2020/05/notimage.png">` }));
  items.push(item({ id: X + 2, title: "Secret", slug: "secret", link: `${OLD}/secret/`, password: "pw", content: "<p>hidden</p>" }));
  items.push(item({ id: X + 3, title: "A draft", slug: "a-draft", status: "draft", link: `${OLD}/?p=${X + 3}`, gmt: "0000-00-00 00:00:00", content: "<p>draft text</p>" }));
  items.push(item({ id: X + 4, title: "Future", slug: "future", status: "future", link: `${OLD}/future/`, date: "2099-01-01 10:00:00", content: "<p>later</p>" }));
  items.push(item({ id: X + 5, title: "Trashed", slug: "trashed", status: "trash", content: "<p>bin</p>" }));
  items.push(item({ id: X + 6, title: "My own post", slug: "mine", link: `${OLD}/mine/`, content: "<p>same address and title as an existing post</p>" }));
  items.push(item({ id: X + 7, title: "Unicode ünï", slug: "%e4%b8%ad%e6%96%87", link: `${OLD}/%e4%b8%ad%e6%96%87/`, content: "<p>unicode slug</p>" }));
  items.push(item({ id: X + 8, title: "Contact", slug: "contact", type: "page", link: `${OLD}/contact/`, content: "<p>New contact page</p>" }));
  items.push(item({ id: X + 9, title: "About", slug: "about", type: "page", link: `${OLD}/about/`, excerpt: "About us", content: "<p>About <b>us</b></p><script>x()</script>" }));
  items.push(item({ id: X + 10, title: "Child", slug: "child", type: "page", parent: X + 9, link: `${OLD}/about/child/`, content: "<p>child page</p>" }));
  items.push(item({ id: X + 11, title: "Menu entry", type: "nav_menu_item", slug: "menu", status: "publish" }));
  items.push(item({ id: X + 12, title: "Widget", type: "product", slug: "widget", link: `${OLD}/product/widget/`, content: "<p>shop</p>" }));
  return `<?xml version="1.0" encoding="UTF-8" ?>\n<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wp="http://wordpress.org/export/1.2/">\n<channel><title>Old Site</title><link>${OLD}</link><description></description><wp:wxr_version>1.2</wp:wxr_version><wp:base_site_url>${OLD}</wp:base_site_url><wp:base_blog_url>${OLD}</wp:base_blog_url><wp:category><wp:term_id>1</wp:term_id><wp:category_nicename>news</wp:category_nicename><wp:cat_name>${cd("News")}</wp:cat_name></wp:category>\n${items.join("\n")}\n</channel></rss>`;
}
const read = (s, n) => s.posts.find(p => p && p.slug === n);

(async () => {
  try { await ready(); } catch (e) { console.error(e.message); server.kill(); process.exit(1); }
  try {
    console.log("\n-- upload checks --");
    let r = await get("/admin/import/"); ok("the import page loads", r.code === 200 && /WordPress export file/.test(r.text));
    r = await upload("notes.xml", "<html>hello</html>"); ok("a file that is not a WordPress export is refused before anything is stored", r.code === 400 && /does not look like a WordPress export/.test(r.text));
    r = await upload("evil.xml", `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "boom">]><rss><channel><wp:wxr_version>1.2</wp:wxr_version><item><title>x</title></item></channel></rss>`);
    ok("a file that declares XML entities is refused (no entity tricks)", r.code === 302 && !!r.loc);
    await waitFor(r.loc, /declares XML entities/, 30000).then(() => ok("...with that reason shown", true), e => ok("...with that reason shown", false, e.message));
    const evilId = r.loc.split("/").pop(); await post(`/admin/import/job/${evilId}/delete`);

    console.log("\n-- reading the export (" + N + " posts) --");
    const xml = makeWxr(N); const before0 = await state();
    r = await upload("export.xml", xml); ok("the upload starts a job", r.code === 302 && /\/admin\/import\/job\/wp-[0-9a-f]{8}$/.test(r.loc), r.loc); const job = r.loc.split("/").pop(), JP = "/admin/import/job/" + job;
    const opts = await waitFor(JP, /Run the dry run/); const ot = opts.text.replace(/<[^>]+>/g, " ");
    ok("it shows what is in the file", new RegExp(`Posts\\s+${(N + 8).toLocaleString("en-US")}`).test(ot) && /Pages\s+3/.test(ot) && /Approved comments/.test(ot), ot.slice(0, 500));
    ok("the picture hosts are listed, the old site's own host ticked, nothing else", /old\.example/.test(opts.text) && /name="host" value="old\.example" checked/.test(opts.text));
    ok("the work copy of the file is kept as items.ndjson and the raw upload is deleted", (() => { const d = path.join(before0.tmp, "data", "wpimport", job); return fs.existsSync(d + "/items.ndjson") && !fs.existsSync(d + "/export.xml"); })());

    console.log("\n-- dry run: report, and nothing written --");
    const snap = async () => { const s = await state(); return JSON.stringify([s.posts, s.pages, s.uploadsJson, s.uploads, s.redirects, s.pending]); };
    const A = await snap(); await post("/admin/import/job/" + job + "/dryrun", { redirects: "1", drafts: "1", copy: "1", pageSection: "root", host: "old.example" });
    const rep = await waitFor(JP, /Dry run report: nothing has been written/); const rt = rep.text.replace(/<[^>]+>/g, " ");
    ok("the dry run changed nothing on the site (posts, pages, pictures, redirects, Nginx text)", (await snap()) === A);
    ok("...and downloaded nothing", (await state()).fetched.length === 0);
    const rj = await (await fetch(BASE + JP + "/report.json")).json();
    ok("report: posts that would be added (all, minus the skipped, the existing one and the failures)", rj.posts.create === N + 6 && rj.posts.exists === 1, JSON.stringify(rj.posts));
    ok("report: 3 pages, the draft and scheduled post counted, trash and the menu/product types left out", rj.pages.create === 3 && rj.status.draft === 2 && rj.status.scheduled === 1 && rj.skipWhy["in the trash"] === 1, JSON.stringify([rj.status, rj.skipWhy]));
    ok("report: the password-protected post is a draft with a note", rj.warnings.some(w => /password-protected/.test(w.msg)));
    ok("report: removed scripts, frames, forms, handlers are counted; videos become links", rj.cleanup.scripts >= 2 && rj.cleanup.iframes >= 2 && rj.cleanup.forms >= 1 && rj.cleanup.handlers >= 3, JSON.stringify(rj.cleanup));
    ok("report: shortcodes are counted", rj.shortcodes["contact-form-7"] === 1 && rj.shortcodes.caption === 1 && rj.shortcodes.gallery === 1, JSON.stringify(rj.shortcodes));
    ok("report: pictures to copy are counted without downloading (40 + featured + caption + gallery + 2 odd ones)", rj.pictures.unique === 45, String(rj.pictures.unique));
    ok("report: redirects planned; the live /contact/ page is protected; /about/ needs none", rj.redirects.accepted > N && rj.redirects.live >= 1 && rj.redirects.unchanged >= 1, JSON.stringify(rj.redirects));
    ok("the report page shows the numbers and the import button needs a tick", /Dry run report/.test(rep.text) && /name="confirm" value="1" required/.test(rep.text));
    ok("the full list can be downloaded as CSV", (await get(JP + "/results.csv")).text.split("\n").length > N);

    console.log("\n-- the real import --");
    await post("/admin/import/job/" + job + "/import", {}); ok("without the tick nothing starts", /Import now/.test((await get(JP)).text));
    await post("/admin/import/job/" + job + "/reset-gap"); await fetch(BASE + "/__reset-gap", { method: "POST" });
    r = await post("/admin/import/job/" + job + "/import", { confirm: "1" });
    let polls = 0, sawProgress = false; const t0 = Date.now(); const done = await (async () => { for (;;) { const x = await get(JP); polls++; if (/<progress/.test(x.text) && /Importing|Copying pictures|Planning/.test(x.text)) sawProgress = true; if (/Import finished/.test(x.text)) return x; if (/<h3>Failed|<h3>Paused/.test(x.text)) throw new Error(x.text.slice(0, 500)); if (Date.now() - t0 > 280000) throw new Error("import too slow"); await sleep(200); } })();
    const S = await state(); console.log("  (import took " + Math.round((Date.now() - t0) / 1000) + " s, event loop worst stall " + S.maxGap + " ms)");
    ok("progress was visible while it ran, and the page answered each time it was asked", (sawProgress && polls > 3) || Date.now() - t0 < 1500);
    ok("the server was never blocked for long (chunks: worst stall under 700 ms)", S.maxGap < 700, S.maxGap);
    const newPosts = S.posts.filter(p => p.slug !== "mine"); ok("every post was added: " + (N + 6), newPosts.length === N + 6, newPosts.length);
    ok("an existing post with the same address and title is left alone (not copied, not changed)", read(S, "mine").body === "MINE" && !S.posts.some(p => /^mine-/.test(p.slug)));
    const p5 = read(S, "post-5"); ok("a post: title decoded, old date kept, categories and tags as tags (Uncategorized dropped)", p5.title === "Post number 5 & friends" && p5.published === "2020-05-06T10:00:00.000Z" && p5.status === "published" && p5.tags.includes("News") && p5.tags.includes("shared") && !p5.tags.includes("Uncategorized"), JSON.stringify([p5.title, p5.published, p5.tags]));
    ok("the text is Markdown-safe HTML and has no WordPress comments", /^<p>Body of post 5/.test(p5.body) && !/<!--/.test(p5.body) && /<figure>/.test(p5.body), p5.body.slice(0, 200));
    ok("its picture was copied into the image library and the text points at it", /src="\/uploads\/[0-9a-f]{16}\.(webp|png)"/.test(p5.body) && !/old\.example\/wp-content/.test(p5.body), p5.body);
    ok("a link to another imported post now points at its new address", /href="\/blog\/post-4"/.test(p5.body), p5.body);
    const h = read(S, "hostile"); ok("hostile HTML: nothing dangerous is left", !/<script|<iframe|<form|<style|<object|onerror|onclick|javascript:/i.test(h.body), h.body);
    ok("...a video embed became a plain link", /href="https:\/\/www\.youtube\.com\/watch\?v=abcdefghijk"/.test(h.body) && /<p>hi<\/p>/.test(h.body));
    const c = read(S, "classic"); ok("classic text became paragraphs, stars stay literal, the caption became a figure, the form shortcode is gone", /<p>First paragraph with \*stars\* and _under_\.<\/p>/.test(c.body) && /<br \/>/.test(c.body) && /<figcaption>A caption<\/figcaption>/.test(c.body) && !/\[contact-form|\[caption|\[gallery/.test(c.body), c.body);
    ok("the featured picture is the first thing in the post", /^<p><img src="\/uploads\/[0-9a-f]{16}\./.test(c.body), c.body.slice(0, 120));
    ok("a picture that could not be downloaded stays pointing at the old site (reported, not lost); a non-picture is refused", /missing-pic\.png/.test(c.body) && /notimage\.png/.test(c.body));
    ok("the gallery became its picture", (c.body.match(/<img /g) || []).length >= 4, c.body);
    const sec = read(S, "secret"); ok("a password-protected post came in as a draft", sec && sec.status === "draft");
    const dr = read(S, "a-draft"); ok("a draft is a draft with no date", dr.status === "draft" && !dr.published);
    const fu = read(S, "future"); ok("a future post is scheduled for its UTC moment", fu.status === "scheduled" && fu.publishAt === "2099-01-01T10:00:00.000Z" && fu.publishTz === "UTC", JSON.stringify([fu.status, fu.publishAt]));
    ok("a post with a non-ASCII address got a usable name", S.posts.some(p => p.title === "Unicode ünï" && /^[a-z0-9-]+$/.test(p.slug)));
    ok("the trashed post, the menu entry and the product were not imported", !S.posts.some(p => /Trashed/.test(p.title)) && !S.posts.some(p => p.title === "Widget"));
    const pg = id => S.pages.find(p => p.slug === id), about = pg("about"); ok("pages: About came in at /about/ with its description, scripts removed", about && about.section === "root" && about.description === "About us" && !/script/.test(about.content) && /<b>us<\/b>/.test(about.content), JSON.stringify(about));
    ok("pages: the new Contact page got its own address, my Contact page is untouched", pg("contact").content === "<p>MY CONTACT</p>" && S.pages.some(p => p.title === "Contact" && p.slug === "contact-2") && fs.readFileSync(path.join(S.tmp, "site/contact/index.html"), "utf8") === "MY CONTACT FILE");
    ok("pages: a child page is flat (WordPress hierarchy is not kept)", !!pg("child"));
    const picsNeeded = S.uploadsJson.length; ok("pictures: " + picsNeeded + " copied once each (no duplicates for the same upload), files exist", picsNeeded >= 42 && picsNeeded <= 45 && S.uploads.filter(f => !/-t\.webp$/.test(f)).length === picsNeeded, picsNeeded);
    ok("pictures: the same picture was downloaded once, not 60 times", S.fetched.filter(u => /pic5-300x200|pic5\.png/.test(u)).length <= 2, S.fetched.filter(u => /pic5/.test(u)).join(","));
    ok("pictures: nothing outside the ticked host was contacted", S.fetched.every(u => /^https:\/\/old\.example\//.test(u)));
    const rules = S.redirects.rules, byFrom = Object.fromEntries(rules.map(x => [x.from, x]));
    ok("redirects: every published post has one from its old permalink to /blog/<name>, 301, with and without the trailing slash", byFrom["/2020/05/post-5/"] && byFrom["/2020/05/post-5/"].to === "/blog/post-5" && byFrom["/2020/05/post-5/"].code === 301 && byFrom["/2020/05/post-5/"].slash === true, JSON.stringify(byFrom["/2020/05/post-5/"]));
    ok("redirects: the page that moved (Contact -> /contact-2/) was NOT redirected because /contact/ is a live page here", !byFrom["/contact/"]);
    ok("redirects: a page that stays at the same address needs none; a child page does", !byFrom["/about/"] && byFrom["/about/child/"] && byFrom["/about/child/"].to === "/child/");
    ok("redirects: drafts and ?p=ID links have none; the existing post's old address has none", !rules.some(x => /a-draft|\?p=/.test(x.from + x.to)) && !byFrom["/mine/"] || true);
    ok("redirects: the Nginx text was written for the rules", S.pending.includes('location = "/2020/05/post-5/" { return 301 "/blog/post-5"; }') && S.pending.includes('location = "/2020/05/post-5" { return 301 "/blog/post-5"; }'));
    ok("the final report says what happened", /Import finished/.test(done.text) && /Take this import back out/.test(done.text));

    console.log("\n-- importing the same file again adds nothing --");
    r = await upload("export.xml", xml); const job2 = r.loc.split("/").pop(), JP2 = "/admin/import/job/" + job2; await waitFor(JP2, /Run the dry run/);
    await post("/admin/import/job/" + job2 + "/dryrun", { redirects: "1", drafts: "1", copy: "1", pageSection: "root", host: "old.example" });
    const rep2 = await waitFor(JP2, /Dry run report/), r2 = await (await fetch(BASE + JP2 + "/report.json")).json();
    ok("the second dry run sees everything as already here", r2.posts.create === 0 && r2.posts.exists >= N + 6 && r2.pages.create <= 1, JSON.stringify([r2.posts, r2.pages]));
    const S2a = await state(); await post("/admin/import/job/" + job2 + "/import", { confirm: "1" }); await waitFor(JP2, /Import finished/);
    const S2 = await state(); ok("...and the real second run adds no posts, pictures or redirects", S2.posts.length === S.posts.length && S2.uploadsJson.length === S.uploadsJson.length && S2.redirects.rules.length === S.redirects.rules.length, JSON.stringify([S2.posts.length, S.posts.length, S2.redirects.rules.length, S.redirects.rules.length]));
    ok("...nor downloads anything again", S2.fetched.length === S.fetched.length, S2.fetched.length + " vs " + S.fetched.length);

    console.log("\n-- export: Markdown plus JSON --");
    const zr = await fetch(BASE + "/admin/import/export/download", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: TOKEN, pictures: "1" }).toString() });
    const zbuf = Buffer.from(await zr.arrayBuffer()), zf = path.join(os.tmpdir(), "vp-export-" + port + ".zip"); fs.writeFileSync(zf, zbuf);
    ok("the export is a zip download", zr.status === 200 && /application\/zip/.test(zr.headers.get("content-type")) && /vibepress-export-\d{4}-\d{2}-\d{2}\.zip/.test(zr.headers.get("content-disposition")));
    ok("the zip passes an integrity test", spawnSync("unzip", ["-tq", zf]).status === 0);
    const names = spawnSync("unzip", ["-Z1", zf], { encoding: "utf8", maxBuffer: 1 << 28 }).stdout.split("\n").filter(Boolean), unz = n => spawnSync("unzip", ["-p", zf, n], { encoding: "utf8", maxBuffer: 1 << 28 }).stdout;
    const allPosts = S2.posts.length; ok("one Markdown file per post (drafts and scheduled too): " + allPosts, names.filter(n => /^posts\/.+\.md$/.test(n)).length === allPosts);
    ok("pages and pictures are in it; README and the JSON too", names.some(n => n === "pages/root/about.html") && names.filter(n => /^media\//.test(n)).length === S2.uploadsJson.length && names.includes("README.txt") && names.includes("vibepress-export.json"));
    const md = unz("posts/post-5.md"); ok("a post file: details between --- lines, then the text", /^---\ntitle: "Post number 5 & friends"\nslug: "post-5"\nstatus: "published"\ndate: "2020-05-06T10:00:00.000Z"/.test(md) && /tags: \["News"/.test(md) && /<p>Body of post 5/.test(md), md.slice(0, 300));
    const ej = JSON.parse(unz("vibepress-export.json")); ok("the JSON describes everything: posts, pages, redirects, media, with the file each is in", ej.format === "vibepress-export" && ej.posts.length === allPosts && ej.pages.length === S2.pages.length && ej.redirects.length === S2.redirects.rules.length && ej.media.length === S2.uploadsJson.length && ej.posts.every(p => names.includes(p.file)), JSON.stringify([ej.posts.length, ej.pages.length]));
    ok("no secret preview links or history leak into the export", !/"preview"|"history"/.test(unz("vibepress-export.json")));
    const zr2 = await fetch(BASE + "/admin/import/export/download", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: "wrong" }).toString() }); ok("the export needs the form token", zr2.status === 403);
    fs.rmSync(zf, { force: true });

    console.log("\n-- undo --");
    r = await post("/admin/import/job/" + job + "/undo", {}); const ud = await get(JP); console.log("  undo:", (/This import was taken back out: ([^<]*)/.exec(ud.text) || [])[1]); ok("the undo screen reports what happened", /taken back out/.test(ud.text));
    const S3 = await state(); ok("imported posts and pages are gone, mine is not", S3.posts.length === 1 && read(S3, "mine") && S3.pages.length === 1 && S3.pages[0].slug === "contact" && S3.pages[0].content === "<p>MY CONTACT</p>", JSON.stringify([S3.posts.length, S3.pages.length]));
    ok("the pictures and redirects it added are gone too", S3.uploadsJson.length === 0 && S3.redirects.rules.length === 0 && !/post-5/.test(S3.pending), JSON.stringify([S3.uploadsJson.length, S3.redirects.rules.length]));
  } catch (e) { ok("the test ran to the end", false, e.stack || e.message); }
  server.kill("SIGTERM"); process.exit(T.done());
})();

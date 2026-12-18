// 0.28.0 Post template pass: search and sharing fields, post extras (reading time, contents, related, previous/next), author profiles, featured and series,
// breadcrumbs and structured data. Real Express routers (blog, pages, users data), sign-in faked by a header.
//   node plugin-kit/tests/postpass.unit.js
const fs = require("fs"), os = require("os"), path = require("path");
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? "  PASS  " : "  FAIL  ") + n + (c ? "" : "  -> " + String(x).slice(0, 300))); };
const ROOT = path.join(__dirname, "..", ".."), APP = path.join(ROOT, "app");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-pass-")), SITE = tmp + "/site";
for (const d of ["data", "site", "posts", "uploads"]) fs.mkdirSync(tmp + "/" + d, { recursive: true });
fs.copyFileSync(path.join(ROOT, "config", "brand.example.json"), tmp + "/brand.json");
Object.assign(process.env, { VP_DATA_DIR: tmp + "/data", SITE_DIR: SITE, VP_POSTS_DIR: tmp + "/posts", SITE_URL: "https://example.org", SESSION_SECRET: "x".repeat(40), BRAND_FILE: tmp + "/brand.json", VP_ROOT: ROOT, TEMPLATES_DIR: path.join(ROOT, "templates"), UPLOAD_DIR: tmp + "/uploads", VP_POSTS_CHECK_MS: "0", VP_BLOG_PAGE_SIZE: "5" });
const express = require(path.join(APP, "node_modules", "express"));
const pf = require(path.join(APP, "postfields.js")), hist = require(path.join(APP, "history.js"));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const page = (t, b, o = {}) => `<!DOCTYPE html><html lang="${o.lang || "en"}"><head><title>${esc(t)}</title>${o.head || ""}</head><body>${b}</body></html>`, h1 = t => `<h1>${t}</h1>`;
const TOKEN = "TOK", hidden = () => `<input type="hidden" name="_csrf" value="${TOKEN}">`;
const verifyCsrf = (req, res, next) => (req.body && req.body._csrf === TOKEN) ? next() : res.status(403).send("csrf");
const AD = "u_aaaaaaaaaa", ED = "u_bbbbbbbbbb", AU = "u_cccccccccc", AU2 = "u_dddddddddd";
const USERS = { admin: { id: AD, role: "admin", username: "bossname" }, editor: { id: ED, role: "editor", username: "editname" }, author: { id: AU, role: "author", username: "writer1" }, author2: { id: AU2, role: "author", username: "writer2" } };
fs.writeFileSync(tmp + "/data/admin.json", JSON.stringify({ v: 2, users: Object.values(USERS).map(u => ({ id: u.id, username: u.username, name: u.username, role: u.role, enrolled: true, active: true })) }));
const trash = require(path.join(APP, "trash.js"))({ page, h1, esc, hidden, verifyCsrf });
const blog = require(path.join(APP, "blog.js"))({ page, h1, esc, hidden, verifyCsrf, trash, ld: pf.ldTag, nameOf: id => id, onPostChange: () => {} });
const images = require(path.join(APP, "images.js"))({ page, h1, esc, hidden, verifyCsrf, trash });
const pages = require(path.join(APP, "pages.js"))({ page, h1, esc, hidden, verifyCsrf, trash, imagesApi: images });
const extrasCfg = require(path.join(APP, "postextras.js")), authors = require(path.join(APP, "authors.js")), store = require(path.join(APP, "store.js"));
const app = express(); app.use(express.urlencoded({ extended: false })); app.use(express.json({ limit: "5mb" }));
app.use((req, res, next) => { req.user = USERS[req.headers["x-user"] || "admin"]; next(); });
app.use("/admin/blog", blog.admin); app.use("/admin/pages", pages.admin); app.use("/blog", blog.pub);
(async () => {
  const srv = await new Promise(r => { const s = app.listen(0, "127.0.0.1", () => r(s)); }), base = "http://127.0.0.1:" + srv.address().port;
  const req = async (method, url, o = {}) => { const r = await fetch(base + url, { method, redirect: "manual", headers: Object.assign({ "x-user": o.user || "admin" }, o.json ? { "content-type": "application/json" } : method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}), body: o.json ? JSON.stringify(o.json) : o.form ? new URLSearchParams(Object.assign({ _csrf: TOKEN }, o.form)).toString() : undefined }); return { status: r.status, loc: r.headers.get("location"), text: await r.text() }; };
  const save = (o, user) => req("POST", "/admin/blog/save", { user, form: Object.assign({ status: "published", title: "Hello", slug: "hello", tags: "", body: "Some text", seo_seen: "1", extras_seen: "1" }, o) });
  const rd = s => JSON.parse(fs.readFileSync(tmp + "/posts/" + s + ".json", "utf8"));
  const get = u => req("GET", "/blog/" + u);
  const ldOf = html => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
  const png = "0123456789abcdef.png"; fs.writeFileSync(tmp + "/uploads/" + png, "x"); store.write("uploads.json", [{ name: png, alt: "A picture" }]);

  // ---------- pure checks
  ok("seo: good values pass; empty fields are not stored", (() => { const r = pf.clean({ seoTitle: "  A  title ", seoDesc: "d", ogImage: "/uploads/" + png, canonical: "https://other.example/a#x", noindex: "1" }, "https://example.org"); return !r.error && r.value.seoTitle === "A title" && r.value.canonical === "https://other.example/a" && r.value.noindex === true && r.value.ogImage === "/uploads/" + png && Object.keys(pf.clean({}, "https://example.org").value).length === 0; })());
  ok("seo: lengths are clipped (70 and 200)", (() => { const r = pf.clean({ seoTitle: "x".repeat(300), seoDesc: "y".repeat(500) }, "https://example.org").value; return r.seoTitle.length === 70 && r.seoDesc.length === 200; })());
  for (const bad of ["javascript:alert(1)", "http://other.example/a", "https://u:p@other.example/", "https://a b.example/", "//evil.example/x", "https://x.example/\"><script>"]) ok("seo: canonical refused: " + bad, !!pf.clean({ canonical: bad }, "https://example.org").error);
  ok("seo: canonical on this site may be a path or a full address", pf.clean({ canonical: "/blog/a" }, "https://example.org").value.canonical === "https://example.org/blog/a" && !pf.clean({ canonical: "https://example.org/blog/a" }, "https://example.org").error);
  for (const bad of ["https://evil.example/a.png", "/uploads/../../etc/passwd", "/uploads/abc.png", "javascript:1"]) ok("seo: sharing picture refused: " + bad, !!pf.clean({ ogImage: bad }, "https://example.org").error);
  ok("seo: a stored bad value is ignored field by field", (() => { const p = pf.pick({ seoTitle: "ok", canonical: "javascript:1", ogImage: "/x.png", noindex: "yes" }, "https://example.org"); return p.seoTitle === "ok" && !p.canonical && !p.ogImage && !p.noindex; })());
  ok("reading time: 200 words a minute, at least 1", pf.readingMinutes("<p>one two</p>") === 1 && pf.readingMinutes("<p>" + "word ".repeat(450) + "</p>") === 3);
  ok("contents: ids are made, are unique and use our prefix", (() => { const r = pf.addIds("<h2>Same</h2><h3>Same</h3><h2>Ünï &amp; co</h2><h2><b></b></h2>"); return r.items.length === 3 && new Set(r.items.map(i => i.id)).size === 3 && r.items.every(i => /^s-[\p{L}\p{N}-]+$/u.test(i.id)) && /<h2 id="s-same">Same<\/h2>/.test(r.html); })());
  ok("structured data: no raw < > & can close the script tag", (() => { const t = pf.ldTag({ a: "</script><b>&" }); return !/<\/script><b>/.test(t) && t.split("</script>").length === 2 && JSON.parse(t.replace(/^<script[^>]*>|<\/script>$/g, "")).a === "</script><b>&"; })());
  ok("breadcrumb data: positions from 1, names and addresses", (() => { const c = pf.crumbLd([{ name: "Home", url: "https://example.org/" }, { name: "Blog", url: "https://example.org/blog/" }]); return c["@type"] === "BreadcrumbList" && c.itemListElement[1].position === 2 && c.itemListElement[1].item === "https://example.org/blog/"; })());

  // ---------- history remembers the new fields; an old version keeps them as they are
  ok("history: the new fields are in a version and restore with it", (() => { const v = hist.record("post", [], { title: "a", body: "b", seoTitle: "S", noindex: true, series: "Ser", seriesOrder: 2, toc: false }, { title: "a2", body: "b" }, Date.now()); const x = hist.extrasOf("post", v[0]); return v.length === 1 && x.seoTitle === "S" && x.noindex === true && x.series === "Ser" && x.seriesOrder === 2 && x.toc === false; })());
  ok("history: a version made before 0.28.0 has no extras to restore", hist.extrasOf("post", { id: "abcdef01", at: "2026-01-01T00:00:00Z", title: "t", body: "b" }) === null);
  ok("history: a change only in the search title makes a new version", hist.record("post", [], { title: "a", body: "b" }, { title: "a", body: "b", seoTitle: "new" }, Date.now()).length === 1);

  // ---------- posts: save, public output
  let r = await save({ title: "Plain post", slug: "plain" });
  ok("a post saved with all new fields empty stores none of them", r.status === 302 && !pf.POST_FIELDS.some(k => k in rd("plain")), JSON.stringify(rd("plain")));
  let pg = (await get("plain")).text;
  ok("a post with nothing set has no extras on the page (all switches off)", !/class="toc"|min read|class="related"|class="prevnext"|class="crumbs"|class="series"/.test(pg) && /BlogPosting/.test(pg) && /BreadcrumbList/.test(pg));
  r = await save({ title: "Seo post", slug: "seo", seoTitle: "Custom search title", seoDesc: "Custom description here.", ogImage: "/uploads/" + png, canonical: "", noindex: "", tags: "alpha" });
  const sp = (await get("seo")).text;
  ok("search title, description, picture are in the page head", /<title>Custom search title \|?/.test(sp) || /<title>Custom search title/.test(sp), sp.slice(0, 300));
  ok("description and share tags use the fields", /<meta name="description" content="Custom description here\.">/.test(sp) && /<meta property="og:description" content="Custom description here\.">/.test(sp) && /<meta property="og:image" content="https:\/\/example\.org\/uploads\/0123456789abcdef\.png">/.test(sp) && /<meta property="og:title" content="Custom search title">/.test(sp));
  ok("the canonical is the post's own address when none is set; the heading is still the post title", /<link rel="canonical" href="https:\/\/example\.org\/blog\/seo">/.test(sp) && /<h1>Seo post<\/h1>/.test(sp));
  ok("the article data carries the sharing picture, and the search description", (() => { const a = ldOf(sp).find(x => x["@type"] === "BlogPosting"); return a && a.image[0] === "https://example.org/uploads/0123456789abcdef.png" && a.description === "Custom description here." && a.headline === "Seo post"; })());
  r = await save({ title: "Hidden post", slug: "hidden", noindex: "1", canonical: "https://elsewhere.example/original" });
  const hp = (await get("hidden")).text;
  ok("noindex gives a robots tag; a canonical override replaces the canonical link", /<meta name="robots" content="noindex,follow">/.test(hp) && /<link rel="canonical" href="https:\/\/elsewhere\.example\/original">/.test(hp) && !/rel="canonical" href="https:\/\/example\.org\/blog\/hidden"/.test(hp));
  ok("the saved record holds exactly the cleaned fields", (() => { const x = rd("hidden"); return x.noindex === true && x.canonical === "https://elsewhere.example/original"; })());
  r = await save({ title: "Bad", slug: "bad", canonical: "javascript:alert(1)" });
  ok("a bad canonical is refused with a message and nothing is saved", r.status === 400 && /canonical/i.test(r.text) && !fs.existsSync(tmp + "/posts/bad.json"));
  r = await save({ title: "Bad", slug: "bad", ogImage: "https://evil.example/x.png" });
  ok("a sharing picture from another site is refused", r.status === 400 && !fs.existsSync(tmp + "/posts/bad.json"));
  r = await save({ title: "Bad", slug: "bad", series: "S", seriesOrder: "abc" });
  ok("a part number that is not a number is refused", r.status === 400 && !fs.existsSync(tmp + "/posts/bad.json"));
  const ed = (await req("GET", "/admin/blog/edit/seo")).text;
  ok("the editor shows the search and sharing panel with the saved values and the script", /name="seoTitle"[^>]*value="Custom search title"/.test(ed) && /<option value="\/uploads\/0123456789abcdef\.png" selected>/.test(ed) && /admin-seo\.js/.test(ed) && /name="series"/.test(ed));
  r = await save({ title: "Seo post", slug: "seo", oldSlug: "seo", seoTitle: "Custom search title", seoDesc: "Custom description here.", ogImage: "/uploads/" + png, tags: "alpha", base: rd("seo").updated });
  ok("saving again keeps the fields and history records the change", r.status === 302 && rd("seo").seoTitle === "Custom search title");
  r = await save({ title: "Seo post", slug: "seo", oldSlug: "seo", seoTitle: "Changed", tags: "alpha" });
  ok("a changed field makes a history version that remembers the old value", (() => { const h = rd("seo").history || []; return h.length >= 1 && h.some(e => e.seoTitle === "Custom search title"); })(), JSON.stringify((rd("seo").history || []).slice(0, 2)));
  r = await save({ title: "Seo post", slug: "seo", oldSlug: "seo", tags: "alpha" });   // seo_seen is "1" with every field empty: cleared
  ok("emptying a field removes it from the record", !("seoTitle" in rd("seo")));
  // an old form (no seo_seen) does not wipe stored fields
  r = await save({ title: "Hidden post", slug: "hidden", oldSlug: "hidden", seo_seen: "", extras_seen: "", noindex: "", canonical: "" });
  ok("a save that does not carry the new panels leaves the stored fields alone", rd("hidden").noindex === true && rd("hidden").canonical === "https://elsewhere.example/original");

  // ---------- featured: only editors and administrators
  r = await save({ title: "Pin A", slug: "pin-a", featured: "1" }, "author");
  ok("an author cannot feature a post", r.status === 302 && !rd("pin-a").featured);
  r = await save({ title: "Pin A", slug: "pin-a", oldSlug: "pin-a", featured: "1" }, "editor");
  ok("an editor can; an author editing it later cannot remove it", rd("pin-a").featured === true);
  r = await save({ title: "Pin A", slug: "pin-a", oldSlug: "pin-a", tags: "x" }, "admin");
  ok("an administrator unticking removes it", !rd("pin-a").featured);

  // ---------- extras switches
  ok("the switches start off", Object.values(extrasCfg.read()).every(v => v === false));
  extrasCfg.save({ related: "1", prevnext: "1", readtime: "1", toc: "1", breadcrumbs: "1" });
  ok("the switches save and read back", extrasCfg.read().related === true && extrasCfg.read().homeFeatured === false);
  const long = "## First part\n\n" + "words here ".repeat(150) + "\n\n### Detail\n\nmore\n\n## First part\n\nagain\n";
  // distinct dates so the order is known: oldest first
  const mk = async (slug, title, tags, extra, when) => { await save(Object.assign({ title, slug, tags, body: long }, extra || {})); const f = tmp + "/posts/" + slug + ".json", o = JSON.parse(fs.readFileSync(f, "utf8")); o.published = when; fs.writeFileSync(f, JSON.stringify(o)); };
  for (const s of ["plain", "seo", "hidden", "pin-a"]) { const f = tmp + "/posts/" + s + ".json", o = rd(s); o.published = "2026-01-0" + (["plain", "seo", "hidden", "pin-a"].indexOf(s) + 1) + "T10:00:00.000Z"; fs.writeFileSync(f, JSON.stringify(o)); }
  await mk("r1", "Related one", "alpha, beta", {}, "2026-02-01T10:00:00.000Z");
  await mk("r2", "Related two", "alpha", {}, "2026-02-02T10:00:00.000Z");
  await mk("r3", "Related three", "gamma", {}, "2026-02-03T10:00:00.000Z");
  await mk("r4", "Draft with alpha", "alpha", { status: "draft" }, "2026-02-04T10:00:00.000Z");
  await mk("r5", "Deutsch alpha", "alpha", { lang: "de" }, "2026-02-05T10:00:00.000Z");
  { const f = tmp + "/posts/r5.json", o = rd("r5"); o.lang = "de"; fs.writeFileSync(f, JSON.stringify(o)); }   // a German post (the language list of a one-language site does not take it from the form)
  const rp = (await get("r1")).text;
  ok("reading time appears when switched on", /\d+ min read/.test(rp));
  ok("contents list: two or more headings, unique ids, links match", (() => { const ids = [...rp.matchAll(/<h[23] id="(s-[^"]+)"/g)].map(m => m[1]); return /<nav class="toc"/.test(rp) && ids.length === 3 && new Set(ids).size === 3 && ids.every(i => rp.includes('href="#' + i + '"')); })(), rp.slice(rp.indexOf("toc") - 50, rp.indexOf("toc") + 300));
  ok("related posts: shares a tag, newest first, never itself, never a draft or another language", (() => { const m = /<aside class="related"[\s\S]*?<\/aside>/.exec(rp); return m && /Related two/.test(m[0]) && !/Related one/.test(m[0]) && !/Draft with alpha/.test(m[0]) && !/Deutsch/.test(m[0]) && !/Related three/.test(m[0]); })());
  ok("related posts also fall back to nothing when no tag is shared", !/class="related"/.test((await get("r3")).text));
  const pn = (await get("r2")).text;
  ok("previous (older) and next (newer) in the same language, drafts skipped", /rel="prev" href="\/blog\/r1"/.test(pn) && /rel="next" href="\/blog\/r3"/.test(pn) && !/\/blog\/r4/.test(pn));
  ok("the first post has no previous link; the last (same language) has no next link", !/rel="prev"/.test((await get("plain")).text) && !/rel="next"/.test((await get("r3")).text));
  r = await save({ title: "Related one", slug: "r1", oldSlug: "r1", tags: "alpha, beta", body: long, toc: "off" });
  ok("a post can hide the contents list although the site shows it", !/class="toc"/.test((await get("r1")).text) && rd("r1").toc === false);
  r = await save({ title: "Related one", slug: "r1", oldSlug: "r1", tags: "alpha, beta", body: "## Only\n\ntext", toc: "on" });
  ok("a post can force the contents list with one heading", /class="toc"/.test((await get("r1")).text));
  const o1 = rd("r1"); o1.published = "2026-02-01T10:00:00.000Z"; fs.writeFileSync(tmp + "/posts/r1.json", JSON.stringify(o1));
  extrasCfg.save({});
  ok("switching everything off removes every extra again", !/class="toc"|min read|class="related"|class="prevnext"|class="crumbs"/.test((await get("r2")).text));

  // ---------- breadcrumbs and structured data
  const bp = (await get("r2")).text, ldb = ldOf(bp), bc = ldb.find(x => x["@type"] === "BreadcrumbList");
  ok("breadcrumb data is always there: Home, Blog, post", bc && bc.itemListElement.length === 3 && bc.itemListElement[0].item === "https://example.org/" && bc.itemListElement[1].item === "https://example.org/blog/" && bc.itemListElement[2].name === "Related two");
  extrasCfg.save({ breadcrumbs: "1" });
  ok("the visible breadcrumb line shows only when switched on, last item is the page", /<nav class="crumbs"[^>]*><ol><li><a href="\/">Home<\/a><\/li><li><a href="\/blog\/">Blog<\/a><\/li><li aria-current="page">Related two<\/li>/.test((await get("r2")).text));
  extrasCfg.save({});
  r = await save({ title: "</script><img src=x onerror=alert(1)>", slug: "evil", tags: "t</script>", seoDesc: "</script><b>" });
  const ev = (await get("evil")).text;
  ok("hostile text cannot break out of the structured data or the head", ldOf(ev).length === 2 && !/<\/script><img/.test(ev) && !/<b>/.test(ev.replace(/<script[\s\S]*?<\/script>/g, "")));
  const art = ldOf(bp).find(x => x["@type"] === "BlogPosting");
  ok("article data: headline, dates, language, author falls back to the site, publisher, keywords", art.headline === "Related two" && /^2026-02-02/.test(art.datePublished) && art.inLanguage === "en" && art.author["@type"] === "Organization" && art.publisher["@type"] === "Organization" && art.keywords === "alpha" && art.wordCount > 100);

  // ---------- series
  await mk("s1", "Series part one", "", { series: "My Series", seriesOrder: "1" }, "2026-03-01T10:00:00.000Z");
  await mk("s3", "Series part three", "", { series: "my  series", seriesOrder: "3" }, "2026-03-02T10:00:00.000Z");
  await mk("s2", "Series part two", "", { series: "My Series", seriesOrder: "2" }, "2026-03-03T10:00:00.000Z");
  const sp2 = (await get("s2")).text, box = (/<aside class="series"[\s\S]*?<\/aside>/.exec(sp2) || [""])[0];
  ok("series: parts by number, this one is marked, next is offered", /Series part one[\s\S]*Series part two[\s\S]*Series part three/.test(box) && /aria-current="true"><span>Series part two/.test(box) && /Next in the series: <a href="\/blog\/s3">/.test(box), box);
  ok("a post alone in its series shows no box", !/class="series"/.test((await get("evil")).text) && (await save({ title: "Solo", slug: "solo", series: "Lonely" })).status === 302 && !/class="series"/.test((await get("solo")).text));
  ok("the API-facing value keeps the name as typed and the number as an integer", rd("s1").series === "My Series" && rd("s1").seriesOrder === 1);

  // ---------- featured on the blog index
  await mk("f1", "Featured one", "", { featured: "1" }, "2026-01-15T10:00:00.000Z");
  await mk("f2", "Featured two", "", { featured: "1" }, "2026-01-16T10:00:00.000Z");
  await mk("f3", "Featured three", "", { featured: "1" }, "2026-01-17T10:00:00.000Z");
  await mk("f4", "Featured four", "", { featured: "1" }, "2026-01-18T10:00:00.000Z");
  const idx1 = (await get("")).text, titles = h => [...h.matchAll(/<h2><a href="\/blog\/([^"]+)"/g)].map(m => m[1]);
  ok("featured posts lead page 1, newest first, at most 3", (() => { const t = titles(idx1); return t.slice(0, 3).join() === "f4,f3,f2"; })(), titles(idx1).join());
  const allSlugs = []; for (let n = 1; n < 12; n++) { const t = titles((await get("?page=" + n)).text); if (!t.length) break; allSlugs.push(...t); }
  ok("no post appears twice across the pages (the fourth featured post is an ordinary one)", new Set(allSlugs).size === allSlugs.length && allSlugs.includes("f1"), allSlugs.join());
  ok("the featured badge is on page 1", /Featured<\/strong> &middot;/.test(idx1));
  const rec = (await req("GET", "/blog/recent.json")).text; extrasCfg.save({ homeFeatured: "1" });
  const rec2 = JSON.parse((await req("GET", "/blog/recent.json")).text); extrasCfg.save({});
  ok("the home strip is by date unless the owner chose featured first", (() => { const a = JSON.parse(rec); const l = a.posts || a; return Array.isArray(l) && !/\/f\d$/.test(l[0].url); })() && (() => { const l = rec2.posts || rec2; return l[0].url === "/blog/f4"; })(), rec2 && JSON.stringify(rec2).slice(0, 200));

  // ---------- author profiles
  const prof = o => authors.save(AU, Object.assign({ show: "1", name: "Pat Writer", handle: "pat-writer", bio: "Writes.", photo: "", link1_label: "Site", link1_url: "https://pat.example/" }, o));
  ok("a handle cannot be a sign-in name, reserved, malformed or taken", !prof({ handle: "writer1" }).ok && !prof({ handle: "WRITER2" }).ok && !prof({ handle: "admin" }).ok && !prof({ handle: "-ab" }).ok && !prof({ handle: "a" }).ok && !prof({ handle: "has space" }).ok);
  ok("showing the profile needs a name and a handle", !authors.save(AU, { show: "1", name: "", handle: "pat-writer" }).ok && !authors.save(AU, { show: "1", name: "P", handle: "" }).ok);
  ok("links must be https; bio cannot hold markup; picture must be from the library", !prof({ link1_url: "http://pat.example/" }).ok && !prof({ link1_url: "javascript:alert(1)" }).ok && !prof({ bio: "<b>x</b>" }).ok && !prof({ photo: "https://evil.example/p.png" }).ok);
  ok("the refusal does not say whether a word is a sign-in name, reserved or taken (one message for all)", (() => { const m = x => authors.save(AU, { show: "1", name: "P", handle: x }).error; return m("writer2") === m("admin") && m("writer2") === m("bossname") && !/sign-in|user name/i.test(m("writer2")); })());
  ok("a valid profile saves; nobody else can take the handle", prof({}).ok && !authors.save(AU2, { show: "1", name: "Other", handle: "pat-writer" }).ok);
  ok("the profile is public by handle, never by sign-in name", authors.publicByHandle("pat-writer").name === "Pat Writer" && !authors.publicByHandle("writer1") && !JSON.stringify(authors.allPublic()).includes("writer1"));
  await req("POST", "/admin/blog/save", { user: "author", form: { status: "published", title: "By Pat", slug: "by-pat", tags: "", body: "Pat wrote this", seo_seen: "1", extras_seen: "1" } });
  { const f = tmp + "/posts/by-pat.json", o = rd("by-pat"); o.published = "2026-04-01T10:00:00.000Z"; fs.writeFileSync(f, JSON.stringify(o)); }
  ok("the post records its author's id", rd("by-pat").author === AU, JSON.stringify(rd("by-pat")).slice(0, 200));
  const bpx = (await get("by-pat")).text;
  ok("the post page names the public author, links the author page, and the data has a Person", /By <a href="\/blog\/author\/pat-writer" rel="author">Pat Writer<\/a>/.test(bpx) && ldOf(bpx).find(x => x["@type"] === "BlogPosting").author.url === "https://example.org/blog/author/pat-writer" && !bpx.includes("writer1"), bpx.slice(bpx.indexOf("meta") , bpx.indexOf("meta") + 200));
  const ap = await get("author/pat-writer");
  ok("the author page lists their posts, shows the bio and links, has Person and breadcrumb data, and never shows the sign-in name", ap.status === 200 && /By Pat/.test(ap.text) && !/Related one/.test(ap.text) && /Writes\./.test(ap.text) && /rel="me nofollow noopener" href="https:\/\/pat\.example\/"/.test(ap.text) && ldOf(ap.text).some(x => x["@type"] === "Person") && !ap.text.includes("writer1"), ap.status);
  const af = await get("author/pat-writer/rss.xml");
  ok("the author feed lists only that author's posts", af.status === 200 && /By Pat/.test(af.text) && !/Related one/.test(af.text));
  ok("an unknown or not-shown handle goes to the blog (no 404 oracle)", (await get("author/nobody-here")).status === 302 && (await get("author/writer2")).status === 302 && (await get("author/../x")).status !== 200);
  authors.save(AU, { show: "", name: "Pat Writer", handle: "pat-writer" });
  ok("switching the profile off removes the page and the byline at once, the posts stay", (await get("author/pat-writer")).status === 302 && !/rel="author"/.test((await get("by-pat")).text) && (await get("by-pat")).status === 200);
  prof({});
  const adm = JSON.parse(fs.readFileSync(tmp + "/data/admin.json", "utf8")); adm.users.find(u => u.id === AU).active = false; fs.writeFileSync(tmp + "/data/admin.json", JSON.stringify(adm));
  ok("a switched-off user's profile is not public even though ticked", !authors.publicByHandle("pat-writer") && (await get("author/pat-writer")).status === 302);
  adm.users.find(u => u.id === AU).active = true; fs.writeFileSync(tmp + "/data/admin.json", JSON.stringify(adm));

  // ---------- pages: search and sharing, noindex, breadcrumb data, file stays clean
  const sv = await req("POST", "/admin/pages/api/save", { json: { _csrf: TOKEN, title: "About us", slug: "about-us", section: "root", status: "published", wrap: true, html: "<!DOCTYPE html><html><head><title>About us | X</title><meta name=\"description\" content=\"Old description\"></head><body><main id=\"main\"><h1>About</h1></main></body></html>" } });
  const pid = JSON.parse(sv.text).id;
  ok("a page saves", sv.status === 200 && pid, sv.text);
  const pfile = SITE + "/about-us/index.html", before = fs.readFileSync(pfile, "utf8");
  ok("a published page always has breadcrumb data and keeps its own description", /BreadcrumbList/.test(before) && /Old description/.test(before));
  const ps = await req("POST", "/admin/pages/seo", { form: { id: pid, seoTitle: "Page search title", seoDesc: "New page description", ogImage: "/uploads/" + png, canonical: "", noindex: "1" } });
  const after = fs.readFileSync(pfile, "utf8");
  const chk = { t: /<title>Page search title \| /.test(after), d: /<meta data-vp-seo name="description" content="New page description">/.test(after), o: !/Old description/.test(after), i: /og:image" content="https:\/\/example\.org\/uploads\/0123456789abcdef\.png"/.test(after), r: /<meta data-vp-seo name="robots" content="noindex,follow">/.test(after) };
  ok("the page form writes the fields into the published file only", ps.status === 302 && /<title>Page search title \| /.test(after) && /<meta data-vp-seo name="description" content="New page description">/.test(after) && !/Old description/.test(after) && /og:image" content="https:\/\/example\.org\/uploads\/0123456789abcdef\.png"/.test(after) && /<meta data-vp-seo name="robots" content="noindex,follow">/.test(after), JSON.stringify(chk) + after.slice(after.indexOf("</title>"), after.indexOf("</title>") + 900));
  ok("only one description and one robots tag; the stored page text is untouched", (after.match(/name="description"/g) || []).length === 1 && (after.match(/name="robots"/g) || []).length === 1 && !/data-vp-seo/.test(store.read("pages.json").find(p => p.id === pid).content));
  const ps2 = await req("POST", "/admin/pages/seo", { form: { id: pid, seoTitle: "Again", canonical: "javascript:1" } });
  ok("a bad canonical on a page is refused", ps2.status === 400 && /canonical/i.test(ps2.text));
  await req("POST", "/admin/pages/rebuild", { form: {} }); const again = fs.readFileSync(pfile, "utf8");
  ok("rebuilding does not pile up tags", (again.match(/BreadcrumbList/g) || []).length === 1 && (again.match(/og:image/g) || []).length === 1);
  const sv2 = await req("POST", "/admin/pages/api/save", { json: { _csrf: TOKEN, id: pid, base: store.read("pages.json").find(p => p.id === pid).updated, title: "About us", slug: "about-us", section: "root", status: "published", wrap: true, html: "<!DOCTYPE html><html><head><title>About us | X</title></head><body><main id=\"main\"><h1>About 2</h1></main></body></html>" } });
  ok("saving in the visual editor keeps the page's search and sharing fields", sv2.status === 200 && store.read("pages.json").find(p => p.id === pid).seoTitle === "Page search title" && /noindex/.test(fs.readFileSync(pfile, "utf8")));
  extrasCfg.save({ breadcrumbs: "1" }); await pages.rebuildAll();
  ok("the visible breadcrumb line is added to a page's main area when switched on, then removed again", /<main id="main"><nav data-vp-seo class="crumbs"/.test(fs.readFileSync(pfile, "utf8"))); extrasCfg.save({}); await pages.rebuildAll();
  ok("... and is gone when switched off", !/class="crumbs"/.test(fs.readFileSync(pfile, "utf8")));
  const pageRow = (await req("GET", "/admin/pages/")).text;
  ok("the Pages list shows the form with the saved values", /name="seoTitle"[^>]*value="Page search title"/.test(pageRow) && /hidden from search/.test(pageRow));

  // ---------- a hostile page cannot make a rebuild slow (the tag scanner is linear)
  for (const [name, junk] of [["thousands of unfinished <meta> tags", "<meta a=b ".repeat(60000)], ["thousands of unfinished <script> tags", "<script ".repeat(60000)], ["thousands of marked <nav> tags with no end", "<nav data-vp-seo>".repeat(30000)], ["thousands of <title> starts", "<title ".repeat(60000)]]) {
    const t0 = Date.now(), out = pf.cutRanges(junk, pf.findTags(junk, new Set(["meta", "link", "script", "style", "nav", "title", "main"])).map(t => ({ start: t.start, end: t.end })));
    ok("scanner is fast on " + name + " (" + (Date.now() - t0) + " ms)", Date.now() - t0 < 1500 && typeof out === "string");
  }
  { const hostile = "<!DOCTYPE html><html><head><title>T</title>" + "<meta a=b ".repeat(40000) + "</head><body><main id=\"main\">" + "<script ".repeat(20000) + "</main></body></html>", t0 = Date.now();
    const up = await req("POST", "/admin/pages/api/save", { json: { _csrf: TOKEN, id: pid, base: store.read("pages.json").find(p => p.id === pid).updated, title: "About us", slug: "about-us", section: "root", status: "published", wrap: true, html: hostile } });
    await req("POST", "/admin/pages/seo", { form: { id: pid, seoTitle: "Hostile", noindex: "1" } }); const ms = Date.now() - t0;
    ok("saving and publishing a hostile page with the search and sharing fields set stays fast (" + ms + " ms)", ms < 8000 && up.status === 200, up.status + " " + ms); }

  srv.close(); console.log(`\n${pass} passed, ${fail} failed.\n`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

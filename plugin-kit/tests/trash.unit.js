// 0.26.0 Trash, edit-conflict check and autosave, through the real blog, pages and images routes (real Express, sign-in faked by a header).
//   node plugin-kit/tests/trash.unit.js
const fs = require("fs"), os = require("os"), path = require("path");
let pass = 0, fail = 0;   // (harness.js stands in for Express, so it is not used here: this test runs the real Express)
const T = { done() { console.log(`\n${pass} passed, ${fail} failed.\n`); return fail ? 1 : 0; } };
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? "  PASS  " : "  FAIL  ") + n + (c ? "" : "  -> " + String(x).slice(0, 240))); };
const ROOT = path.join(__dirname, "..", ".."), APP = path.join(ROOT, "app");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-trash-")), SITE = tmp + "/site";
for (const d of ["data", "site", "posts", "uploads"]) fs.mkdirSync(tmp + "/" + d, { recursive: true });
fs.copyFileSync(path.join(ROOT, "config", "brand.example.json"), tmp + "/brand.json");
Object.assign(process.env, { VP_DATA_DIR: tmp + "/data", SITE_DIR: SITE, VP_POSTS_DIR: tmp + "/posts", SITE_URL: "http://localhost", SESSION_SECRET: "x".repeat(40), BRAND_FILE: tmp + "/brand.json", VP_ROOT: ROOT, TEMPLATES_DIR: path.join(ROOT, "templates"), UPLOAD_DIR: tmp + "/uploads", VP_POSTS_CHECK_MS: "0" });
const express = require(path.join(APP, "node_modules", "express"));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const page = (t, b) => `<!DOCTYPE html><html><head><title>${esc(t)}</title></head><body>${b}</body></html>`, h1 = t => `<h1>${t}</h1>`;
const TOKEN = "TOK", hidden = () => `<input type="hidden" name="_csrf" value="${TOKEN}">`;
const verifyCsrf = (req, res, next) => (req.body && req.body._csrf === TOKEN) ? next() : res.status(403).send("csrf");
const events = [];
const trash = require(path.join(APP, "trash.js"))({ page, h1, esc, hidden, verifyCsrf });
const blog = require(path.join(APP, "blog.js"))({ page, h1, esc, hidden, verifyCsrf, trash, ld: () => "", nameOf: id => id, onPostChange: ev => events.push(ev) });
const images = require(path.join(APP, "images.js"))({ page, h1, esc, hidden, verifyCsrf, trash });
const pages = require(path.join(APP, "pages.js"))({ page, h1, esc, hidden, verifyCsrf, trash, imagesApi: images });
const app = express(); app.use(express.urlencoded({ extended: false }));
const USERS = { admin: { id: "u1", role: "admin" }, author: { id: "u2", role: "author" }, author2: { id: "u3", role: "author" }, editor: { id: "u4", role: "editor" } };
app.use((req, res, next) => { req.user = USERS[req.headers["x-user"] || "admin"]; next(); });
for (const [p, m] of [["/admin/trash", trash.admin], ["/admin/blog", blog.admin], ["/admin/images", images.admin], ["/admin/pages", pages.admin]]) { if (typeof m !== "function") { console.log("not a router:", p, typeof m, Object.keys(m || {})); process.exit(1); } app.use(p, m); }
const store = require(path.join(APP, "store.js")), autosave = require(path.join(APP, "autosave.js"));
(async () => {
  const srv = await new Promise(r => { const s = app.listen(0, "127.0.0.1", () => r(s)); }), base = "http://127.0.0.1:" + srv.address().port;
  const req = async (method, url, o = {}) => { const r = await fetch(base + url, { method, redirect: "manual", headers: Object.assign({ "x-user": o.user || "admin" }, o.json ? { "content-type": "application/json" } : method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}), body: o.json ? JSON.stringify(Object.assign({ _csrf: TOKEN }, o.json)) : o.form ? new URLSearchParams(Object.assign({ _csrf: TOKEN }, o.form)).toString() : undefined }); const b = await r.text(); return { code: r.status, loc: r.headers.get("location") || "", b }; };
  const savePost = (o, user) => req("POST", "/admin/blog/save", { user, form: Object.assign({ status: "published", title: "Hello", slug: "hello", tags: "a, b", body: "Some text" }, o) });
  const postFile = s => tmp + "/posts/" + s + ".json", rd = f => JSON.parse(fs.readFileSync(f, "utf8"));
  const wait = ms => new Promise(r => setTimeout(r, ms));

  // ---------- posts: Trash
  let r = await savePost({}); ok("a post can be saved", r.code === 302 && fs.existsSync(postFile("hello")), r.code + r.b.slice(0, 200));
  const hist1 = (rd(postFile("hello")).history || []).length;
  r = await req("GET", "/admin/blog/delete/hello"); ok("the delete page says the post goes to the Trash", /Trash/.test(r.b) && /Move it to the Trash/.test(r.b), r.b.slice(0, 300));
  r = await req("POST", "/admin/blog/delete", { form: { slug: "hello" } });
  ok("deleting moves the post out of the posts folder (nothing is lost)", r.code === 302 && !fs.existsSync(postFile("hello")) && trash.entries().length === 1 && trash.entries()[0].kind === "post");
  ok("plugins hear 'trashed', not 'deleted' (so comments are kept)", events.some(e => e.type === "trashed" && e.from === "hello") && !events.some(e => e.type === "deleted"));
  r = await savePost({ slug: "hello", title: "Again" });
  ok("a new post may not take the address of a post in the Trash", r.code === 400 && /Trash/.test(r.b) && !fs.existsSync(postFile("hello")), r.code);
  r = await req("GET", "/admin/trash/"); ok("the Trash screen lists the post with Restore and Delete for good", r.code === 200 && /Hello/.test(r.b) && /Restore/.test(r.b) && /Delete for good/.test(r.b));
  const eid = trash.entries()[0].id;
  r = await req("POST", "/admin/trash/restore", { form: { id: eid } });
  ok("restoring puts the post back with its history", r.code === 302 && fs.existsSync(postFile("hello")) && (rd(postFile("hello")).history || []).length === hist1 && trash.entries().length === 0 && events.some(e => e.type === "restored"));
  ok("the trash entry's folder is gone after restore", fs.readdirSync(tmp + "/data/trash").filter(n => n !== "index.json").length === 0);
  // restore refuses when the address is now used
  await req("POST", "/admin/blog/delete", { form: { slug: "hello" } }); fs.writeFileSync(postFile("hello"), JSON.stringify({ slug: "hello", title: "Squatter", status: "draft", tags: [], body: "x" }));
  r = await req("POST", "/admin/trash/restore", { form: { id: trash.entries()[0].id } });
  ok("restore refuses when something else took the address, and keeps the item in the Trash", r.code === 400 && /already uses the address/.test(r.b) && trash.entries().length === 1 && rd(postFile("hello")).title === "Squatter");
  fs.unlinkSync(postFile("hello"));
  r = await req("POST", "/admin/trash/restore", { form: { id: trash.entries()[0].id } }); ok("…and works once the address is free", r.code === 302 && rd(postFile("hello")).title === "Hello");

  // ---------- who may see what
  await savePost({ slug: "mine", title: "Mine" }, "author"); await savePost({ slug: "theirs", title: "Theirs" }, "author2");
  await req("POST", "/admin/blog/delete", { user: "author", form: { slug: "mine" } }); await req("POST", "/admin/blog/delete", { user: "author2", form: { slug: "theirs" } });
  r = await req("GET", "/admin/trash/", { user: "author" }); ok("an author sees only their own deleted posts", /Mine/.test(r.b) && !/Theirs/.test(r.b), r.b.slice(0, 400));
  const theirs = trash.entries().find(e => e.ref === "theirs");
  r = await req("POST", "/admin/trash/restore", { user: "author", form: { id: theirs.id } }); ok("an author cannot restore or delete another person's post", !fs.existsSync(postFile("theirs")) && trash.find(theirs.id));
  await req("POST", "/admin/trash/forever", { user: "author", form: { id: theirs.id } }); ok("…delete for good is refused too", !!trash.find(theirs.id));
  r = await req("GET", "/admin/trash/", { user: "editor" }); ok("an editor sees everyone's posts", /Mine/.test(r.b) && /Theirs/.test(r.b));
  r = await req("POST", "/admin/trash/settings", { user: "editor", form: { days: "5" } }); ok("only an administrator can change how long items stay", r.code === 403 && trash.days() === 30);
  r = await req("POST", "/admin/trash/settings", { form: { days: "7" } }); ok("an administrator can (1 to 365 days)", r.code === 302 && trash.days() === 7);
  r = await req("POST", "/admin/trash/settings", { form: { days: "0" } }); ok("0 days is refused", r.code === 400 && trash.days() === 7);
  r = await req("POST", "/admin/trash/restore", { form: { id: "../../etc" } }); ok("a made-up id does nothing", r.code === 302);

  // ---------- delete for good and the clock
  const mineE = trash.entries().find(e => e.ref === "mine"); events.length = 0;
  r = await req("GET", "/admin/trash/forever/" + mineE.id); ok("delete for good asks first", /cannot be undone/.test(r.b) && /comments/.test(r.b));
  await req("POST", "/admin/trash/forever", { user: "author", form: { id: mineE.id } });
  ok("delete for good removes it and tells plugins 'deleted' (now comments go)", !trash.find(mineE.id) && !fs.existsSync(tmp + "/data/trash/" + mineE.id) && events.some(e => e.type === "deleted" && e.from === "mine"));
  const old = trash.find(theirs.id); const idx = JSON.parse(fs.readFileSync(tmp + "/data/trash/index.json", "utf8")); idx.find(e => e.id === old.id).at = Date.now() - 8 * 86400000; fs.writeFileSync(tmp + "/data/trash/index.json", JSON.stringify(idx));
  ok("the clock deletes items older than the retention (7 days here)", trash.purgeOld() === 1 && !trash.find(old.id));
  ok("trash.js never reaches outside its folder (ids must be 16 hex characters)", trash.find("..") === null && trash.find("0123456789abcdef") === null);

  // ---------- pages
  const NOW = new Date().toISOString();
  store.write("pages.json", [{ id: "pg1", section: "root", slug: "about", title: "About", kind: "html", content: "<p>About us</p>", wrap: true, status: "published", created: NOW, updated: NOW, description: "", icon: "" }]);
  r = await req("POST", "/admin/pages/delete", { form: { id: "pg1" } });
  ok("deleting a page keeps its record in the Trash and takes it off the site", r.code === 302 && store.read("pages.json").length === 0 && trash.entries().some(e => e.kind === "page" && e.ref === "pg1"), r.code + r.b.slice(0, 200));
  r = await req("POST", "/admin/trash/restore", { form: { id: trash.entries().find(e => e.kind === "page").id } });
  ok("restoring a page brings back the record and its published file", r.code === 302 && store.read("pages.json").length === 1 && fs.existsSync(SITE + "/about/index.html"), r.code + r.b.slice(0, 300));
  r = await req("GET", "/admin/trash/", { user: "author" }); ok("pages are not shown to authors", !/About/.test(r.b));

  // ---------- pictures
  const NAME = "0123456789abcdef.png", PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  fs.writeFileSync(tmp + "/uploads/" + NAME, Buffer.concat([PNG, Buffer.alloc(40)])); fs.writeFileSync(tmp + "/uploads/0123456789abcdef-640.webp", "w");
  store.write("uploads.json", [{ name: NAME, alt: "A test picture", created: NOW }]);
  r = await req("POST", "/admin/images/delete", { form: { name: NAME, confirm: "1" } });
  ok("deleting a picture moves the file and all its sizes into the Trash", r.code === 302 && !fs.existsSync(tmp + "/uploads/" + NAME) && !fs.existsSync(tmp + "/uploads/0123456789abcdef-640.webp") && store.read("uploads.json").length === 0 && trash.entries().some(e => e.kind === "image"), r.code + r.b.slice(0, 300));
  r = await req("GET", "/admin/trash/", { user: "author" }); ok("authors cannot see pictures in the Trash", !/A test picture/.test(r.b));
  r = await req("POST", "/admin/trash/restore", { form: { id: trash.entries().find(e => e.kind === "image").id } });
  ok("restoring a picture brings back the file, its sizes and its description", r.code === 302 && fs.existsSync(tmp + "/uploads/" + NAME) && fs.existsSync(tmp + "/uploads/0123456789abcdef-640.webp") && store.read("uploads.json")[0].alt === "A test picture", r.code + r.b.slice(0, 300));

  // ---------- edit conflict (posts)
  await savePost({ slug: "doc", title: "Doc" });
  let ed = await req("GET", "/admin/blog/edit/doc"); const baseA = /name="base" value="([^"]+)"/.exec(ed.b);
  ok("the editor form carries the time the post was last saved", !!baseA, ed.b.slice(0, 200));
  await wait(15);
  r = await savePost({ slug: "doc", oldSlug: "doc", title: "Doc (second person)", base: baseA[1] }, "editor"); ok("the first save with the opened base works", r.code === 302);
  r = await savePost({ slug: "doc", oldSlug: "doc", title: "Doc (first person, late)", body: "my late text", base: baseA[1] });
  ok("saving from an out-of-date form is refused with 409 and keeps what was typed", r.code === 409 && /after you opened it/.test(r.b) && /my late text/.test(r.b) && rd(postFile("doc")).title === "Doc (second person)", r.code + r.b.slice(0, 300));
  const baseB = /name="base" value="([^"]+)"/.exec(r.b)[1];
  ok("the refused form now carries the new base (pressing Save again replaces)", baseB !== baseA[1]);
  await wait(15);
  r = await savePost({ slug: "doc", oldSlug: "doc", title: "Doc (first person, late)", body: "my late text", base: baseB });
  ok("pressing Save again saves, and the other version is in History", r.code === 302 && rd(postFile("doc")).title === "Doc (first person, late)" && rd(postFile("doc")).history.some(h => /second person/.test(JSON.stringify(h))));
  r = await savePost({ slug: "doc", oldSlug: "doc", title: "No base", base: "" }); ok("a form without a base (older tabs) still saves", r.code === 302);

  // ---------- edit conflict (pages)
  store.write("pages.json", [{ id: "pg2", section: "root", slug: "faq", title: "FAQ", kind: "html", content: "<p>x</p>", wrap: true, status: "published", created: NOW, updated: "2026-01-01T00:00:00.000Z", description: "", icon: "" }]);
  const meta = { id: "pg2", section: "root", slug: "faq", title: "FAQ", html: "<p>mine</p>", status: "published", wrap: true, kind: "html" };
  r = await req("POST", "/admin/pages/api/save", { json: Object.assign({}, meta, { base: "2025-12-01T00:00:00.000Z" }) });
  let j = {}; try { j = JSON.parse(r.b); } catch {}
  ok("the page editor gets 409 with the current time when the page changed", r.code === 409 && j.conflict === true && j.updated === "2026-01-01T00:00:00.000Z", r.code + r.b.slice(0, 200));
  r = await req("POST", "/admin/pages/api/save", { json: Object.assign({}, meta, { base: j.updated }) }); try { j = JSON.parse(r.b); } catch {}
  ok("saving again with the new base works and returns the new time", r.code === 200 && j.ok && !!j.updated, r.b.slice(0, 200));

  // ---------- autosave
  const post = (url, form, user) => req("POST", url, { user, form });
  r = await post("/admin/blog/autosave", { oldSlug: "doc", title: "Draft title", body: "unsaved words", tags: "x", base: "" });
  ok("autosave keeps a private copy", r.code === 200 && autosave.read("u1", "post", "doc").body === "unsaved words" && !autosave.read("u4", "post", "doc"));
  ed = await req("GET", "/admin/blog/edit/doc"); ok("the editor offers the unsaved text, and the live post is untouched", /Unsaved text found/.test(ed.b) && rd(postFile("doc")).body !== "unsaved words");
  ed = await req("GET", "/admin/blog/edit/doc", { user: "editor" }); ok("another person is not offered it", !/Unsaved text found/.test(ed.b));
  ed = await req("GET", "/admin/blog/edit/doc?restore=1"); ok("restore opens the editor with the unsaved text", /unsaved words/.test(ed.b) && /Draft title/.test(ed.b));
  r = await req("POST", "/admin/blog/autosave", { user: "author2", form: { oldSlug: "doc", title: "x", body: "y" } }); ok("an author cannot autosave onto someone else's post", r.code === 403 || r.code === 302 || !autosave.read("u3", "post", "doc"), r.code);
  r = await post("/admin/blog/autosave", { oldSlug: "", title: "Brand new", body: "z" }); ok("autosave works for a post that does not exist yet", r.code === 200 && autosave.read("u1", "post", "new").title === "Brand new");
  await savePost({ slug: "doc", oldSlug: "doc", title: "Final", base: "" }); ok("a real save clears the recovery copy", !autosave.read("u1", "post", "doc"));
  r = await post("/admin/blog/autosave/discard", { slug: "" }); ok("'Throw it away' clears it", !autosave.read("u1", "post", "new"));
  r = await req("POST", "/admin/pages/api/autosave", { json: { id: "pg2", html: "<p>page draft</p>", title: "FAQ" } }); ok("the page editor's autosave keeps a copy", r.code === 200 && autosave.read("u1", "page", "pg2").html === "<p>page draft</p>");
  r = await req("GET", "/admin/pages/api/page/pg2"); j = JSON.parse(r.b); ok("opening the page offers it (only when newer and different)", j.autosave && j.autosave.html === "<p>page draft</p>", r.b.slice(0, 200));
  r = await req("POST", "/admin/pages/api/save", { json: Object.assign({}, meta, { base: "" }) }); ok("saving the page clears it", !autosave.read("u1", "page", "pg2"));
  r = await post("/admin/blog/autosave", { oldSlug: "doc", title: "t", body: "b".repeat(2.5 * 1048576) }); ok("oversize text is refused, not stored", r.code === 413 || r.code === 200 && autosave.read("u1", "post", "doc").body.length <= 200000);
  autosave.save("u1", "post", "old", { title: "old" }); const f = tmp + "/data/autosave/u1/post-old.json"; fs.utimesSync(f, new Date(Date.now() - 20 * 86400000), new Date(Date.now() - 20 * 86400000));
  ok("copies older than 14 days are swept", autosave.sweep() >= 1 && !fs.existsSync(f));
  ok("backups leave out the trash and autosave folders", /n !== "trash" && n !== "autosave"/.test(fs.readFileSync(APP + "/backup.js", "utf8")));
  srv.close(); fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(T.done());
})().catch(e => { console.log("  FAIL  CRASH " + (e.stack || e)); process.exit(1); });

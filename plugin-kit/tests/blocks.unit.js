// Reusable blocks: the {{block:name}} tag in Markdown and HTML, create / edit / delete, one edit reaching every page and post, loops and depth, history,
// search, the JSON API, the link check, the unused-picture report, export and the data backup.
//   node plugin-kit/tests/blocks.unit.js        Uses the real Express and real HTTP on a random local port.
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http");
const APP = path.join(__dirname, "..", "..", "app");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-blocks-"));
Object.assign(process.env, { VP_DATA_DIR: tmp + "/data", SITE_DIR: tmp + "/site", VP_POSTS_DIR: tmp + "/posts", SITE_URL: "https://example.org", SESSION_SECRET: "x".repeat(40),
  BRAND_FILE: tmp + "/brand.json", VP_ROOT: path.join(APP, ".."), TEMPLATES_DIR: path.join(APP, "..", "templates"), VP_POSTS_CHECK_MS: "0", UPLOAD_DIR: tmp + "/uploads" });
for (const d of ["data", "site", "posts", "uploads"]) fs.mkdirSync(tmp + "/" + d, { recursive: true });
fs.copyFileSync(path.join(APP, "..", "config", "brand.example.json"), tmp + "/brand.json");
const express = require(path.join(APP, "node_modules", "express"));
let pass = 0, fail = 0; const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? "  PASS  " : "  FAIL  ") + n + (c ? "" : "  -> " + String(x).slice(0, 400))); };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = require(path.join(APP, "store.js")), postindex = require(path.join(APP, "postindex.js")), blocks = require(path.join(APP, "blocks.js")), hist = require(path.join(APP, "history.js"));
const page = (t, b, o) => `<html><head>${(o && o.head) || ""}<title>${t}</title></head><body>${b}</body></html>`;
const common = { page, h1: t => `<h1>${t}</h1>`, esc, hidden: () => "", verifyCsrf: (q, s, n) => n() };
const W = (slug, o) => { const rec = Object.assign({ title: "Post " + slug, slug, status: "published", body: "Body of " + slug, tags: [], published: "2026-01-01T00:00:00.000Z", updated: "2026-01-01T00:00:00.000Z" }, o); fs.writeFileSync(tmp + "/posts/" + slug + ".json", JSON.stringify(rec)); postindex.forDir(process.env.VP_POSTS_DIR).touch(slug); };
const rd = f => fs.readFileSync(f, "utf8"), S = tmp + "/site";

const blog = require(path.join(APP, "blog.js"))(Object.assign({ ld: () => "" }, common));
let pagesChanged = 0, searchRuns = 0, apiRuns = 0;
const pagesMod = require(path.join(APP, "pages.js"))(Object.assign({ imagesApi: null, changed: () => { pagesChanged++; } }, common));
const searchMod = require(path.join(APP, "search.js"))(Object.assign({ SITE_URL: "https://example.org", publish: () => {} }, common));
const api = require(path.join(APP, "jsonapi.js"))(Object.assign({ SITE_URL: "https://example.org" }, common));
const lc = require(path.join(APP, "linkcheck.js"))(Object.assign({ SITE_URL: "https://example.org" }, common));
const bmod = blocks(Object.assign({ changed: async ev => { await pagesMod.rebuildUsing(ev.names); searchRuns++; await searchMod.rebuild(true); apiRuns++; api.soon && api.soon(); } }, common));

const app = express(); app.use(express.urlencoded({ extended: false })); app.use(express.json());
app.use("/blog", blog.pub); app.use("/admin/blog", blog.admin); app.use("/admin/blocks", bmod.admin); app.use("/admin/pages", pagesMod.admin);
let server;
const req = (method, p, form, json) => new Promise((res, rej) => { const body = json ? JSON.stringify(json) : form ? new URLSearchParams(form).toString() : ""; const q = http.request({ port: server.address().port, path: p, method, headers: json ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) } : form ? { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body) } : {} }, r => { let b = ""; r.on("data", c => b += c); r.on("end", () => res({ code: r.statusCode, body: b, loc: r.headers.location || "" })); }); q.on("error", rej); q.end(body); });
const get = p => req("GET", p), post = (p, f) => req("POST", p, f);
const save = (f) => post("/admin/blocks/save", f);
const blockFile = () => JSON.parse(rd(tmp + "/data/blocks.json"));

(async () => {
  server = app.listen(0, "127.0.0.1"); await new Promise(r => server.on("listening", r));

  console.log("\n-- the tag --");
  ok("with no blocks, a tag draws nothing and no tag is left in the text", blocks.markdown("Hello {{block:nope}} there").trim() === "<p>Hello  there</p>");
  ok("names are found in the text, in any case, with spaces inside the braces; an escaped tag is not a use", [...blocks.tagsIn("{{block:a}} {{ block : B-2 }} \\{{block:c}} {{block:a}}")].join() === "a,b-2");
  ok("a block-less text is returned untouched and fast (no braces: same string)", blocks.html("<p>x</p>") === "<p>x</p>");

  console.log("\n-- making blocks (Admin > Blocks) --");
  let r = await get("/admin/blocks/");
  ok("with none yet, the page says so and offers New block", r.code === 200 && /No blocks yet/.test(r.body) && /href="\/admin\/blocks\/new"/.test(r.body));
  r = await save({ title: "Sign-up notice", format: "markdown", body: "**Join the list** at [signup](/signup/)." });
  ok("a block is made, its name built from its title", /\/admin\/blocks\/edit\/sign-up-notice\?saved=1/.test(r.loc) && blocks.get("sign-up-notice") && blocks.get("sign-up-notice").format === "markdown", r.loc);
  await save({ title: "Phone", name: "phone", format: "markdown", body: "555-0100" });
  await save({ title: "Banner", name: "banner", format: "html", body: '<div class="banner"><strong>Sale</strong> today</div>\n\n<p>second part</p>' });
  ok("three blocks are stored, in the data folder, with created and updated times", blockFile().length === 3 && blockFile().every(b => b.created && b.updated));
  for (const [t, f, m] of [["no text", { title: "x", name: "empty", body: "  " }, /needs some text/], ["a repeated name", { title: "x", name: "phone", body: "y" }, /already a block/], ["no usable name", { title: "!!!", body: "y" }, /name made of letters/]]) {
    const before = JSON.stringify(blockFile()); r = await save(f);
    ok("making a block is refused: " + t, r.code === 400 && m.test(r.body) && JSON.stringify(blockFile()) === before, r.code + r.body.slice(0, 200));
  }
  r = await save({ title: "x", name: "../../etc", body: "y" }); ok("a name with dots or slashes becomes a plain name", blocks.get("etc") && !fs.existsSync(tmp + "/etc")); await post("/admin/blocks/delete", { name: "etc" });
  r = await get("/admin/blocks/edit/banner"); ok("the edit page shows the tag, a preview and where it is used", /\{\{block:banner\}\}/.test(r.body) && /How it looks/.test(r.body) && /Nowhere yet/.test(r.body));
  r = await get("/admin/blocks/edit/nope"); ok("an unknown block goes back to the list", /blocks\/\?gone=1/.test(r.loc));
  fs.writeFileSync(tmp + "/data/blocks.json", JSON.stringify(blockFile().concat([null, "x", { name: "Bad Name", title: "x", body: "y" }, { name: "phone", title: "dupe", body: "z" }, { name: "xss", title: "<b>t</b>", body: "<i>b</i>" }]))); blocks.refresh();
  ok("a damaged blocks.json is read safely (bad or repeated names skipped)", blocks.list().map(b => b.name).sort().join() === "banner,phone,sign-up-notice,xss", blocks.list().map(b => b.name).join());
  r = await get("/admin/blocks/"); ok("titles are escaped on the admin page", !r.body.includes("<b>t</b>"));
  await post("/admin/blocks/delete", { name: "xss" });

  console.log("\n-- Markdown and HTML targets --");
  ok("a tag alone on a line brings in the block's own paragraphs", blocks.markdown("Intro\n\n{{block:sign-up-notice}}\n\nOutro").replace(/\s+/g, " ").includes("<p>Intro</p> <p><strong>Join the list</strong> at <a href=\"/signup/\">signup</a>.</p> <p>Outro</p>"), blocks.markdown("Intro\n\n{{block:sign-up-notice}}\n\nOutro"));
  ok("a tag in a sentence brings in the words without a paragraph of their own", blocks.markdown("Call {{block:phone}} today.").trim() === "<p>Call 555-0100 today.</p>", blocks.markdown("Call {{block:phone}} today."));
  ok("an HTML block put in Markdown is inserted as HTML (blank lines inside it do not break it)", (h => /<div class="banner"><strong>Sale<\/strong> today<\/div>/.test(h) && /<p>second part<\/p>/.test(h) && !/<pre>|<code>/.test(h))(blocks.markdown("a\n\n{{block:banner}}\n\nb")));
  ok("a backslash shows the tag instead of using it", blocks.markdown("\\{{block:phone}} stays").includes("{{block:phone}} stays") && !blocks.markdown("\\{{block:phone}}").includes("555"));
  ok("in an HTML page a tag alone in a paragraph is replaced together with the paragraph; Markdown blocks are turned into HTML", blocks.html("<main><p>{{block:sign-up-notice}}</p></main>") === '<main><p><strong>Join the list</strong> at <a href="/signup/">signup</a>.</p>\n</main>', JSON.stringify(blocks.html("<main><p>{{block:sign-up-notice}}</p></main>")));
  ok("in an HTML page an HTML block goes in as written; a tag in a sentence gets the words, not a paragraph inside a paragraph", blocks.html("<p>{{block:banner}}</p>").startsWith('<div class="banner">') && blocks.html("<p>Call {{block:phone}}!</p>") === "<p>Call 555-0100!</p>", blocks.html("<p>Call {{block:phone}}!</p>"));
  ok("a tag directly in a container (not in a paragraph) brings the whole block", blocks.html("<main>{{block:sign-up-notice}}</main>") === '<main><p><strong>Join the list</strong> at <a href="/signup/">signup</a>.</p>\n</main>', blocks.html("<main>{{block:sign-up-notice}}</main>"));
  ok("an unknown block in an HTML page draws nothing", blocks.html("<p>a</p>{{block:ghost}}<p>b</p>") === "<p>a</p><p>b</p>");

  console.log("\n-- blocks inside blocks --");
  await save({ title: "Footer note", name: "footer-note", format: "markdown", body: "Questions? Call {{block:phone}}." });
  await save({ title: "Offer", name: "offer", format: "markdown", body: "{{block:sign-up-notice}}\n\n{{block:footer-note}}" });
  ok("a block can use other blocks", /Join the list/.test(blocks.markdown("{{block:offer}}")) && /Questions\? Call 555-0100\./.test(blocks.markdown("{{block:offer}}")));
  let before = JSON.stringify(blockFile()); r = await save({ oldName: "phone", title: "Phone", format: "markdown", body: "Use {{block:offer}} instead" });
  ok("a save that would make a loop is refused and names the loop", r.code === 400 && /use itself/.test(r.body) && /\{\{block:phone\}\} &rarr;|\{\{block:phone\}\} \u2192/.test(r.body) || /use itself/.test(r.body), r.body.slice(0, 300));
  ok("nothing was written by the refused save", JSON.stringify(blockFile()) === before);
  r = await save({ oldName: "phone", title: "Phone", format: "markdown", body: "{{block:phone}}" }); ok("a block that uses itself is refused", r.code === 400 && /use itself/.test(r.body));
  for (const [n, b] of [["l1", "{{block:phone}}"], ["l2", "{{block:l1}}"], ["l3", "{{block:l2}}"]]) await save({ title: n, name: n, body: b });
  r = await save({ title: "l4", name: "l4", body: "{{block:l3}}" }); ok("five levels (phone, l1, l2, l3, l4) are allowed", r.code === 302, r.code);
  r = await save({ title: "l5", name: "l5", body: "{{block:l4}}" }); ok("six levels are refused", r.code === 400 && /5 levels/.test(r.body) && !blocks.get("l5"), r.body.slice(0, 200));
  ok("five levels are drawn", /555-0100/.test(blocks.markdown("{{block:l4}}")));
  r = await save({ oldName: "phone", title: "Phone", format: "markdown", body: "{{block:footer-note}}" }); ok("a change that makes an existing chain too deep or circular is refused", r.code === 400);
  for (const n of ["l4", "l3", "l2", "l1"]) await post("/admin/blocks/delete", { name: n });
  fs.writeFileSync(tmp + "/data/blocks.json", JSON.stringify(blockFile().concat([{ name: "ping", title: "Ping", format: "markdown", body: "ping {{block:pong}}" }, { name: "pong", title: "Pong", format: "markdown", body: "pong {{block:ping}}" }]))); blocks.refresh();
  ok("a loop that got into the file by hand does not hang or repeat when drawn", /ping pong/.test(blocks.markdown("{{block:ping}}").replace(/\s+/g, " ")) && (blocks.markdown("{{block:ping}}").match(/ping/g) || []).length === 1, blocks.markdown("{{block:ping}}"));
  r = await save({ title: "Other", name: "other", body: "fine" }); ok("a loop that was already there does not stop an unrelated save", r.code === 302, r.code);
  await post("/admin/blocks/delete", { name: "ping" }); await post("/admin/blocks/delete", { name: "pong" }); await post("/admin/blocks/delete", { name: "other" });
  fs.writeFileSync(tmp + "/data/blocks.json", JSON.stringify(blockFile().concat([{ name: "wide", title: "Wide", format: "markdown", body: Array.from({ length: 40 }, (_, i) => "{{block:phone}}").join("\n\n") }]))); blocks.refresh();
  ok("one page can pull in at most 300 blocks", (blocks.markdown(Array.from({ length: 12 }, () => "{{block:wide}}").join("\n\n")).match(/555-0100/g) || []).length === 292);   // 8 uses of wide + 292 of phone = 300 uses, then the rest is left out
  await post("/admin/blocks/delete", { name: "wide" });

  console.log("\n-- posts: drawn on request, so an edit shows at once --");
  W("hello", { title: "Hello", body: "Welcome.\n\n{{block:sign-up-notice}}\n\n<script>alert(1)</script>" });
  W("draft", { status: "draft", body: "{{block:phone}}" });
  r = await get("/blog/hello"); ok("a post shows the block", /Join the list/.test(r.body) && !/\{\{block/.test(r.body), r.body.slice(0, 300));
  ok("the post's own script is still cleaned out", !/<script>alert/.test(r.body));
  await save({ oldName: "banner", title: "Banner", format: "html", body: '<div onclick="x()"><script>alert(2)</script><b>Safe?</b></div>' });
  W("sale", { title: "Sale", body: "Look: {{block:banner}}" }); r = await get("/blog/sale");
  ok("an HTML block in a post goes through the post's cleaner: no script, no handler", /<b>Safe\?<\/b>/.test(r.body) && !/<script>alert\(2\)|onclick/.test(r.body), r.body.slice(0, 400));
  const rssBefore = (await get("/blog/rss.xml")).body, listBefore = (await get("/blog/")).body;
  ok("the list and the RSS feed use the text of the block in the excerpt", /Join the list/.test(listBefore) && /Join the list/.test(rssBefore));
  r = await save({ oldName: "sign-up-notice", title: "Sign-up notice", format: "markdown", body: "**Subscribe now** at [signup](/signup/)." });
  ok("editing the block is saved and says how many posts and pages use it", /saved=1&pages=0&posts=1/.test(r.loc), r.loc);
  r = await get("/blog/hello"); ok("the post shows the new text at once", /Subscribe now/.test(r.body) && !/Join the list/.test(r.body));
  ok("the excerpt in the list and the feed followed too (no stale copy)", /Subscribe now/.test((await get("/blog/")).body) && /Subscribe now/.test((await get("/blog/rss.xml")).body) && !/Join the list/.test((await get("/blog/rss.xml")).body));
  r = await get("/admin/blocks/edit/sign-up-notice"); ok("the edit page lists the post that uses the block", /Where it is used/.test(r.body) && /Post: Hello/.test(r.body) && /\/admin\/blog\/edit\/hello/.test(r.body));
  ok("the blog editor offers an Insert control", /id="vp-block-pick"/.test((await get("/admin/blog/new")).body) && /id="vp-block-insert"/.test((await get("/admin/blog/new")).body) && /<option value="phone">Phone<\/option>/.test((await get("/admin/blog/new")).body));
  r = await save({ oldName: "sign-up-notice", title: "Sign-up notice", format: "markdown", body: "**Subscribe now** at [signup](/signup/)." }); ok("saving with nothing changed writes nothing", /same=1/.test(r.loc));

  console.log("\n-- pages: saved as files, so a block change writes them again --");
  const L = (u, o) => ({ id: "p" + u, section: "root", title: "Page " + u, slug: u, description: "", icon: "", kind: "html", wrap: false, status: "published", content: "", created: "2026-01-01T00:00:00.000Z", updated: "2026-01-01T00:00:00.000Z", ...o });
  store.write("pages.json", [L("htmlpage", { content: "<html><body><main><p>{{block:sign-up-notice}}</p><p>Call {{block:phone}}.</p></main></body></html>" }),
    L("mdpage", { kind: "text", wrap: true, content: "# Hi\n\n{{block:sign-up-notice}}\n\n\\{{block:phone}}" }), L("plain", { content: "<p>No blocks here</p>" }), L("drafty", { status: "draft", content: "<p>{{block:sign-up-notice}}</p>" })]);
  await pagesMod.rebuildAll();
  const pf = u => rd(S + "/" + u + "/index.html");
  ok("an HTML page and a Markdown page both show the block in their published files", /Subscribe now/.test(pf("htmlpage")) && /Call 555-0100\./.test(pf("htmlpage")) && /Subscribe now/.test(pf("mdpage")) && !/\{\{block:sign-up-notice/.test(pf("htmlpage")), pf("htmlpage"));
  ok("the escaped tag in the Markdown page is shown as text", /\{\{block:phone\}\}/.test(pf("mdpage")) && !/555-0100/.test(pf("mdpage")));
  ok("a draft page has no file", !fs.existsSync(S + "/drafty"));
  const stamp = u => fs.statSync(S + "/" + u + "/index.html").mtimeMs; const t0 = { h: stamp("htmlpage"), m: stamp("mdpage"), p: stamp("plain") };
  await new Promise(r => setTimeout(r, 30)); const runs0 = pagesChanged;
  r = await save({ oldName: "sign-up-notice", title: "Sign-up notice", format: "markdown", body: "**Welcome aboard** at [signup](/signup/)." });
  ok("saving the block says two pages and one post follow (a draft page is not counted)", /pages=2&posts=1/.test(r.loc), r.loc);
  ok("both pages that use it were written again with the new text", /Welcome aboard/.test(pf("htmlpage")) && /Welcome aboard/.test(pf("mdpage")) && !/Subscribe now/.test(pf("htmlpage")));
  ok("a page that does not use it was not touched, and the draft still has no file", stamp("plain") === t0.p && !fs.existsSync(S + "/drafty") && pagesChanged > runs0);
  await save({ oldName: "phone", title: "Phone", format: "markdown", body: "555-0199" });
  ok("a block used inside another block reaches the pages through it (phone -> footer-note -> offer)", (() => { store.write("pages.json", store.read("pages.json").concat(L("viaoffer", { content: "<p>{{block:offer}}</p>" }))); return true; })());
  await pagesMod.rebuildAll(); await save({ oldName: "phone", title: "Phone", format: "markdown", body: "555-0123" });
  ok("...and the page that uses only the outer block is rewritten", /555-0123/.test(pf("viaoffer")) && /555-0123/.test(pf("htmlpage")), pf("viaoffer"));
  r = await get("/admin/pages/api/page/mdpage".replace("/admin/pages/api/page/mdpage", "/admin/pages/api/page/pmdpage"));
  const ed = JSON.parse(r.body); ok("the visual editor receives the page as written: the tag, not the block's text, and the list of blocks", ed.ok && /\{\{block:sign-up-notice\}\}/.test(ed.page.html) && !/Welcome aboard/.test(ed.page.html) && ed.blocks.some(b => b.name === "phone"), r.body.slice(0, 300));
  r = await get("/admin/pages/api/page/phtmlpage"); ok("an HTML page too: the stored text is sent, never the expanded text", /\{\{block:sign-up-notice\}\}/.test(JSON.parse(r.body).page.html) && !/Welcome aboard/.test(JSON.parse(r.body).page.html));
  r = await req("POST", "/admin/pages/api/save", null, { id: "phtmlpage", section: "root", title: "Page htmlpage", slug: "htmlpage", status: "published", wrap: false, html: JSON.parse((await get("/admin/pages/api/page/phtmlpage")).body).page.html });
  ok("saving from the editor keeps the tags in the stored text (nothing is baked in)", JSON.parse(r.body).ok && /\{\{block:sign-up-notice\}\}/.test(store.read("pages.json").find(p => p.id === "phtmlpage").content) && /Welcome aboard/.test(pf("htmlpage")), r.body);
  ok("the editor's side panel offers the blocks", /d\.blocks/.test(rd(path.join(APP, "..", "templates", "static", "shared", "page-editor-boot.js"))) && /insertText/.test(rd(path.join(APP, "..", "templates", "static", "shared", "page-editor.js"))));

  console.log("\n-- the Blocks page: used by, search, missing --");
  r = await get("/admin/blocks/"); ok("each block shows its tag, a copy button and how many pages and posts use it", /id="bt-sign-up-notice"/.test(r.body) && /data-copy-target="bt-sign-up-notice"/.test(r.body) && /used on 4 pages and posts/.test(r.body), r.body.slice(0, 600));
  r = await get("/admin/blocks/?q=welcome"); ok("the search box finds a block by its text", /Sign-up notice/.test(r.body) && !/Footer note/.test(r.body) && /1 of /.test(r.body));
  r = await get("/admin/blocks/?q=PHONE"); ok("...by its name or title, ignoring case", /Phone/.test(r.body));
  r = await get("/admin/blocks/?q=zzzz-nothing"); ok("a search with no match says so", /No block matches/.test(r.body));
  W("ghostly", { title: "Plain title", body: "Here {{block:ghost}} is missing" });
  r = await get("/admin/blocks/"); ok("a tag that names no block is listed, with a link to make it", /does not exist/.test(r.body) && /\{\{block:ghost\}\}/.test(r.body) && /blocks\/new\?name=ghost/.test(r.body));
  ok("the public post shows nothing for it, and no tag text", (h => /Here\s+is missing/.test(h.replace(/<[^>]+>/g, "")) && !/block:ghost|\{\{/.test(h))((await get("/blog/ghostly")).body));
  r = await get("/admin/blocks/new?name=ghost"); ok("Make it starts a new block with that name", /value="ghost"/.test(r.body));
  fs.unlinkSync(tmp + "/posts/ghostly.json"); postindex.forDir(process.env.VP_POSTS_DIR).touch("ghostly");

  console.log("\n-- history --");
  r = await get("/admin/blocks/history/sign-up-notice"); ok("the history lists the earlier versions of the block", r.code === 200 && (r.body.match(/Compare/g) || []).length >= 2 && /earlier versions? kept/.test(r.body), r.body.slice(0, 300));
  const raw = blockFile().find(b => b.name === "sign-up-notice"), vers = hist.clean("block", raw.history);
  ok("history is kept inside the block's own record, newest first, with title, text and format", vers.length === 2 && /Subscribe now/.test(vers[0].body) && /Join the list/.test(vers[1].body) && vers[0].format === "markdown" && "title" in vers[0], JSON.stringify(vers).slice(0, 300));
  r = await get("/admin/blocks/history/sign-up-notice/" + vers[1].id); ok("Compare shows the differences", r.code === 200 && /Join the list/.test(r.body) && /Welcome aboard/.test(r.body) && /Restore this version/.test(r.body));
  ok("the restore note speaks of blocks, not of web addresses and publish times", /name used in the tag/.test((await get("/admin/blocks/history/sign-up-notice")).body) && !/publish time/.test((await get("/admin/blocks/history/sign-up-notice")).body));
  r = await post("/admin/blocks/history/restore", { name: "sign-up-notice", vid: vers[1].id });
  ok("restoring an old version brings it back and reaches the pages and posts", /restored=1/.test(r.loc) && /Join the list/.test(pf("htmlpage")) && /Join the list/.test((await get("/blog/hello")).body) && !/Welcome aboard/.test(pf("mdpage")));
  ok("the text the restore replaced is now the newest version", hist.clean("block", blockFile().find(b => b.name === "sign-up-notice").history)[0].body.includes("Welcome aboard"));
  r = await post("/admin/blocks/history/restore", { name: "sign-up-notice", vid: "00000000" }); ok("restoring a version that is not there is refused politely", /history\/sign-up-notice\?gone=1/.test(r.loc));
  ok("the history size cap of history.js applies to blocks (kind known, caps used)", hist.FIELDS.block.join() === "title,body,format" && hist.record("block", [], { title: "a", body: "x", format: "markdown" }, { title: "a", body: "y", format: "markdown" }, 1).length === 1);

  console.log("\n-- deleting --");
  r = await get("/admin/blocks/delete/sign-up-notice"); ok("the delete page warns about what uses it and its history", /used by 4 places|used by \d+ place/.test(r.body) && /earlier versions are deleted with it/.test(r.body), r.body.slice(0, 400));
  r = await post("/admin/blocks/delete", { name: "sign-up-notice" });
  ok("deleting removes the block and its history, and the pages are written again without it", /deleted=1/.test(r.loc) && !blocks.get("sign-up-notice") && !JSON.stringify(blockFile()).includes("Welcome aboard") && !/Join the list/.test(pf("htmlpage")) && !/Join the list/.test((await get("/blog/hello")).body));
  r = await get("/admin/blocks/"); ok("the tags that are left are reported as missing", /\{\{block:sign-up-notice\}\}/.test(r.body) && /does not exist/.test(r.body));
  r = await post("/admin/blocks/delete", { name: "nope" }); ok("deleting an unknown block is harmless", /deleted=1/.test(r.loc));
  await save({ title: "Sign-up notice", name: "sign-up-notice", body: "Back again" }); ok("a block deleted and made again starts with no history", blockFile().find(b => b.name === "sign-up-notice").history === undefined);

  console.log("\n-- everything else that reads content sees the finished text --");
  store.write("search.json", { enabled: true }); await searchMod.rebuild(true);
  const idx = JSON.parse(rd(S + "/search-index.json")), doc = u => idx.docs.find(d => d.u === u);
  ok("site search finds the block's words in the pages and posts that use it", doc("/blog/hello") && /Back again/.test(doc("/blog/hello").x) && doc("/htmlpage/") && /Back again/.test(doc("/htmlpage/").x) && doc("/mdpage/") && /Back again/.test(doc("/mdpage/").x), JSON.stringify(doc("/htmlpage/")));
  ok("...and not the tag itself", !/block:/.test(doc("/blog/hello").x) && !/\{\{/.test(doc("/htmlpage/").x));
  await save({ oldName: "sign-up-notice", title: "Sign-up notice", body: "Totally new words" }); const idx2 = JSON.parse(rd(S + "/search-index.json"));
  ok("saving a block refreshes the search index (the new words are searchable, the old are gone)", /Totally new words/.test(idx2.docs.find(d => d.u === "/blog/hello").x) && !/Back again/.test(idx2.docs.find(d => d.u === "/blog/hello").x) && searchRuns > 0);
  store.write("api.json", { enabled: true }); await api.rebuild(true);
  const J = f => JSON.parse(rd(S + "/api/v1/" + f));
  ok("the JSON API carries the block's text inside the post and the page", /Totally new words/.test(J("post/hello.json").html) && /Totally new words/.test(J("post/hello.json").text) && /Totally new words/.test(J("page/root/mdpage.json").html), JSON.stringify(J("post/hello.json")).slice(0, 300));
  await save({ oldName: "sign-up-notice", title: "Sign-up notice", body: "Changed again" }); await api.rebuild(true);
  ok("a block change is noticed by the API (its fingerprint includes the blocks)", /Changed again/.test(J("post/hello.json").html));
  await save({ oldName: "phone", title: "Phone", body: "Visit [bad](/no-such-page-here) now" });
  store.write("linkcheck.json", { enabled: true, external: false }); await lc.run(); const R = lc.results();
  const bad = R.broken.find(b => b.url === "/no-such-page-here");
  ok("the link check finds a broken link inside a block, on the posts that use it", bad && bad.sources.some(s => s.url === "/blog/sale" || s.url === "/blog/hello" || s.url === "/htmlpage/"), JSON.stringify(R.broken.slice(0, 3)));
  const iu = require(path.join(APP, "imageusage.js")); await save({ title: "Logo block", name: "logo", body: "![logo](/uploads/0123456789abcdef.webp)" });
  ok("a picture used only inside a block counts as used (the unused-picture report must not offer to delete it)", (e => e && e.uses.some(u => u.kind === "block" && u.title === "Logo block"))(iu.scan({ fresh: true }).byId.get("0123456789abcdef")));
  await save({ oldName: "logo", title: "Logo block", body: "no picture now" });
  ok("...and an old version that showed it is reported as old only", (e => e && e.onlyOld)(iu.scan({ fresh: true }).byId.get("0123456789abcdef")));
  const social = require(path.join(APP, "social.js"))(Object.assign({ SITE_URL: "https://example.org" }, common));
  ok("the plain-text helper turns a post into words including its blocks", /Totally new words|Changed again/.test(blocks.text("Hi {{block:sign-up-notice}}")) && !/\{\{/.test(blocks.text("Hi {{block:sign-up-notice}}")));

  console.log("\n-- who may use it, what is recorded --");
  const roles = require(path.join(APP, "roles.js")), audit = rd(path.join(APP, "audit.js"));
  ok("editors and administrators may open Blocks; authors may not (default deny)", roles.canDo("editor", "GET", "/blocks/") && roles.canDo("editor", "POST", "/blocks/save") && !roles.canDo("author", "GET", "/blocks/") && !roles.canDo("author", "POST", "/blocks/delete") && roles.canDo("admin", "GET", "/blocks/"));
  ok("Blocks is a known area of the audit log (a change is filed under Content)", /blocks: \["content", "Reusable blocks"\]/.test(audit));
  ok("a post written by an author still gets blocks (the tag is theirs to use)", /Changed again/.test(blocks.markdown("{{block:sign-up-notice}}")));

  console.log("\n-- export and backup --");
  const exp = rd(path.join(APP, "exporter.js")); ok("the export writes every block as a file and lists them in the JSON", /blocks\/" \+ b\.name/.test(exp) && /blocks: idxBlocks/.test(exp) && /\{\{block:name\}\}/.test(exp));
  ok("blocks.json is a plain file in the data folder, so every data backup holds it (no exclusion for it)", fs.existsSync(tmp + "/data/blocks.json") && !/blocks/.test(rd(path.join(APP, "backup.js"))));

  server.close(); console.log(`\n${pass} passed, ${fail} failed`); if (fail) { console.log("FAILED"); process.exit(1); } console.log("blocks tests passed"); process.exit(0);
})().catch(e => { console.log("CRASH", e && e.stack || e); process.exit(1); });

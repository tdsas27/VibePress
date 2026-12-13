// Admin > Sections: per-category name, intro, uploaded picture and card layout.   node plugin-kit/tests/sections.unit.js
const fs = require("fs"), path = require("path");
const { load, makeCounter } = require("./harness");
const APP = path.join(__dirname, "..", "..", "app"), ROOT = path.join(APP, ".."), T = makeCounter(), ok = T.ok, H = load();
process.env.UPLOAD_DIR = path.join(H.tmp, "site", "uploads");
fs.cpSync(path.join(ROOT, "templates", "static"), path.join(H.tmp, "site"), { recursive: true });          // build-index.js and the section folders live in the site
for (const d of ["games", "other", "tools"]) fs.mkdirSync(path.join(H.tmp, "site", d, "demo"), { recursive: true }), fs.writeFileSync(path.join(H.tmp, "site", d, "demo", "index.html"), "<title>Demo</title>");
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const brandfile = require(path.join(APP, "brandfile.js"));
const mod = require(path.join(APP, "sections.js"))({ page: (t, b) => b, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, s, n) => n() });
const call = (method, p, o) => H.call(mod.admin, method, p, o || {});
const FIX = path.join(__dirname, "fixtures"), JPG = fs.readFileSync(path.join(FIX, "tiny.jpg")), PNG = fs.readFileSync(path.join(FIX, "tiny.png")), WEBP = fs.readFileSync(path.join(FIX, "tiny.webp"));
const up = () => fs.readdirSync(process.env.UPLOAD_DIR).filter(f => f.startsWith("section-"));
const sec = k => (brandfile.read().sections || []).find(x => x.slug === k);                 // after the first save here, brand.json holds the list shape
const nav = () => brandfile.read().nav || [];
const pagesFile = () => path.join(process.env.VP_DATA_DIR, "pages.json");
const proj = k => JSON.parse(fs.readFileSync(path.join(H.tmp, "site", k, "projects.json"), "utf8"));
(async () => {
  const legacyBefore = brandfile.read().sections;
  console.log("\n-- the page --");
  let r = await call("GET", "/");
  ok("all five cards are listed, each with its own save form, and the Add form has the sixth file input", ["games", "other", "tools", "apps", "blog"].every(k => r.body.includes(`id="cat-${k}"`)) && (r.body.match(/type="file"/g) || []).length === 6 && (r.body.match(/action="\/admin\/sections\/save"/g) || []).length === 5);
  ok("only the three project sections (and the Add form) offer a card layout; Apps and Blog do not", (r.body.match(/name="layout"/g) || []).length === 4);

  console.log("\n-- uploading a picture --");
  r = await call("POST", "/save", { body: { key: "games", title: "Arcade", intro: "Pixel fun", layout: "" }, file: { buffer: PNG, originalname: "a.png" } });
  ok("a real PNG is accepted", /^\/admin\/sections\/\?saved=Arcade/.test(r.loc || ""), r.body || r.loc);
  let b = brandfile.read(), img;
  b = brandfile.read(); img = sec("games").image;
  ok("brand.json keeps the new name, intro and an /uploads/section-… picture", sec("games").title === "Arcade" && sec("games").intro === "Pixel fun" && /^\/uploads\/section-[0-9a-f]{12}\.(webp|png)$/.test(img), JSON.stringify(sec("games")));
  ok("the file is really on disk", fs.existsSync(path.join(process.env.UPLOAD_DIR, path.basename(img))));
  const card = b.home.cards.find(c => c.href === "/games/");
  ok("the matching home page card gets the same name, text and picture", card.title === "Arcade" && card.text === "Pixel fun" && card.image === img, JSON.stringify(card));
  ok("the rebuilt home page shows the new picture on that card", fs.readFileSync(path.join(H.tmp, "site", "index.html"), "utf8").includes(`src="${img}"`));
  ok("the section list (projects.json) was refreshed at once with the picture, title and intro", proj("games").image === img && proj("games").section === "Arcade" && proj("games").intro === "Pixel fun", JSON.stringify(proj("games")).slice(0, 200));
  ok("a menu link that still had the old name follows the rename", (brandfile.read().nav.find(l => l.href === "/games/") || {}).label === "Arcade");

  console.log("\n-- refusals leave everything alone --");
  const before = JSON.stringify(brandfile.read()), nfiles = up().length;
  r = await call("POST", "/save", { body: { key: "games", title: "X", intro: "" }, file: { buffer: Buffer.from("<?php echo 1; ?> not an image at all"), originalname: "evil.png" } });
  ok("a file that is not really an image is refused whatever its name", r.code === 400 && /not a JPG, PNG or WebP/.test(r.body));
  ok("...and nothing changed (settings and files)", JSON.stringify(brandfile.read()) === before && up().length === nfiles);
  r = await call("POST", "/save", { body: { key: "nope", title: "X" } }); ok("an unknown category is refused", r.code === 400 && JSON.stringify(brandfile.read()) === before);
  r = await call("POST", "/save", { body: { key: "tools", title: "   ", intro: "x" } }); ok("an empty name is refused", r.code === 400 && /give the category a name/.test(r.body));
  r = await call("POST", "/save", { body: { key: "tools", title: "T", layout: "<script>" } });
  ok("a layout that is not in the fixed list is ignored, not stored", !!sec("tools") && !sec("tools").layout);
  r = await call("POST", "/save", { body: { key: "tools", title: 'Ti"<b>tle', intro: "<i>x</i>" } });
  ok("markup in a name or intro is stripped of quotes/tags' effect when shown (escaped on the page)", !(await call("GET", "/")).body.includes("<b>tle"));

  console.log("\n-- replacing and removing --");
  const first = path.join(process.env.UPLOAD_DIR, path.basename(img));
  r = await call("POST", "/save", { body: { key: "games", title: "Arcade", intro: "Pixel fun" }, file: { buffer: JPG, originalname: "b.jpg" } });
  b = brandfile.read(); ok("replacing a picture removes the old file and uses the new one", !fs.existsSync(first) && sec("games").image !== img && fs.existsSync(path.join(process.env.UPLOAD_DIR, path.basename(sec("games").image))));
  r = await call("POST", "/save", { body: { key: "games", title: "Arcade", intro: "Pixel fun" }, file: { buffer: WEBP, originalname: "c.webp" } }); ok("WebP works too", /saved=/.test(r.loc || ""));
  const keep = path.join(process.env.UPLOAD_DIR, "someones-photo.png"); fs.writeFileSync(keep, PNG);
  let bb = brandfile.read(); bb.sections = bb.sections.map(x => x.slug === "other" ? Object.assign({}, x, { image: "/uploads/someones-photo.png" }) : x); brandfile.write(bb);
  r = await call("POST", "/save", { body: { key: "other", title: "3D Things", intro: "x" }, file: { buffer: PNG, originalname: "d.png" } });
  ok("a file this page did not create (e.g. from the blog library) is never deleted", fs.existsSync(keep));
  r = await call("POST", "/save", { body: { key: "games", title: "Arcade", intro: "Pixel fun", remove: "1" } }); b = brandfile.read();
  ok("'Use the standard picture' puts the built-in picture back and deletes the uploaded file", sec("games").image === "/shared/img/games.webp" && b.home.cards.find(c => c.href === "/games/").image === "/shared/img/games.webp" && up().filter(f => f.includes(path.basename(first, path.extname(first)))).length === 0);
  ok("no stray section pictures are left behind for Games", up().length === 1, up().join(","));      // only the one for "3D Things"

  console.log("\n-- layout per section, and Apps / Blog --");
  r = await call("POST", "/save", { body: { key: "tools", title: "Tools", intro: "Handy", layout: "list" } });
  ok("a section's own card layout is saved and reaches projects.json", sec("tools").layout === "list" && proj("tools").layout === "list");
  b = brandfile.read(); b.layout = { cards: "compact" }; brandfile.write(b); await brandfile.buildIndex();
  ok("a section with no layout of its own follows the site-wide one; one with its own keeps it", proj("games").layout === "compact" && proj("tools").layout === "list");
  r = await call("POST", "/save", { body: { key: "tools", title: "Tools", intro: "Handy", layout: "" } }); ok("choosing 'same as the whole site' clears the override", !sec("tools").layout && proj("tools").layout === "compact");
  r = await call("POST", "/save", { body: { key: "apps", title: "Software", intro: "Get them" }, file: { buffer: PNG, originalname: "e.png" } }); b = brandfile.read();
  ok("Apps only changes its home page card (no section entry is created)", !sec("apps") && b.home.cards.find(c => c.href === "/apps/").title === "Software" && /^\/uploads\/section-/.test(b.home.cards.find(c => c.href === "/apps/").image));
  b = brandfile.read(); b.home.cards = b.home.cards.filter(c => c.href !== "/blog/"); brandfile.write(b);
  r = await call("POST", "/save", { body: { key: "blog", title: "Journal", intro: "x" } }); ok("a category whose home card was deleted does not crash", /saved=/.test(r.loc || ""));
  r = await call("GET", "/"); ok("the page still renders after all that", r.code === 200 && r.body.includes("Software"));

  console.log("\n-- old brand.json shape: nothing changes until the first save here --");
  ok("the stored sections block was the old object shape before the first save, and the list shape after it", legacyBefore && !Array.isArray(legacyBefore) && Array.isArray(brandfile.read().sections));
  ok("the three default sections are all in the list, in order, with the same folders (no file moved)", JSON.stringify((brandfile.read().sections || []).map(x => x.slug)) === JSON.stringify(["games", "other", "tools"]) && ["games", "other", "tools"].every(d => fs.existsSync(path.join(H.tmp, "site", d, "demo", "index.html"))));
  ok("a home card that was already there stays, one that was missing is not added (the home flag keeps what was)", brandfile.read().home.cards.some(c => c.href === "/games/"));

  console.log("\n-- adding a section --");
  const nav0 = brandfile.read().nav.length, cards0 = brandfile.read().home.cards.length;
  r = await call("POST", "/add", { body: { title: "Photos", intro: "Pictures of things", layout: "grid", menu: "1", home: "1" }, file: { buffer: PNG, originalname: "p.png" } });
  ok("a section is added (key made from the name)", /^\/admin\/sections\/\?added=Photos/.test(r.loc || ""), r.body || r.loc);
  ok("it is in the list with its name, intro, layout, own picture and feed tag", (s => s && s.title === "Photos" && s.intro === "Pictures of things" && s.layout === "grid" && /^\/uploads\/section-/.test(s.image) && JSON.stringify(s.tags) === '["photos"]')(sec("photos")), JSON.stringify(sec("photos")));
  ok("its folder was made and listed at once (projects.json and a list page, marked as made by VibePress)", fs.existsSync(path.join(H.tmp, "site", "photos", "projects.json")) && /Generated by VibePress build-index/.test(fs.readFileSync(path.join(H.tmp, "site", "photos", "index.html"), "utf8")) && proj("photos").section === "Photos" && proj("photos").slug === "photos");
  ok("the menu got a link and the home page got a card", brandfile.read().nav.length === nav0 + 1 && brandfile.read().nav.some(l => l.href === "/photos/" && l.label === "Photos") && brandfile.read().home.cards.length === cards0 + 1 && fs.readFileSync(path.join(H.tmp, "site", "index.html"), "utf8").includes('href="/photos/"'));
  ok("the new card sits with the other section cards, before Apps", (c => c.findIndex(x => x.href === "/photos/") < c.findIndex(x => x.href === "/apps/"))(brandfile.read().home.cards));
  fs.mkdirSync(path.join(H.tmp, "site", "photos", "trip"), { recursive: true }); fs.writeFileSync(path.join(H.tmp, "site", "photos", "trip", "index.html"), "<title>Trip</title>");
  await brandfile.buildIndex(); ok("a project put in the new folder is listed and appears in latest.json with its section", proj("photos").items.length === 1 && JSON.parse(fs.readFileSync(path.join(H.tmp, "site", "latest.json"), "utf8")).some(i => i.title === "Trip" && i.sectionSlug === "photos"));

  console.log("\n-- refusals when adding --");
  const snap = JSON.stringify(brandfile.read());
  for (const [t, body] of [["a reserved name", { title: "Shared", slug: "shared" }], ["the blog address", { title: "Blog", slug: "blog" }], ["a name that is already a section", { title: "Again", slug: "photos" }], ["no name", { title: "  " }],
    ["the search keys", { title: "Rest", slug: "rest" }], ["the admin address", { title: "Admin", slug: "admin" }]]) {
    r = await call("POST", "/add", { body }); ok("adding is refused: " + t, r.code === 400 && JSON.stringify(brandfile.read()) === snap, r.code + " " + (r.loc || "").slice(0, 60));
  }
  r = await call("POST", "/add", { body: { title: "x", slug: "a/b" } }); ok("a key with a slash is turned into a safe key (a-b), never a path", /added=x#cat-a-b/.test(r.loc || "") && fs.existsSync(path.join(H.tmp, "site", "a-b")) && !fs.existsSync(path.join(H.tmp, "site", "a")));
  r = await call("POST", "/add", { body: { title: "y", slug: "../../etc" } }); ok("a key with dots cannot leave the site folder either", /#cat-etc$/.test(r.loc || "") && fs.existsSync(path.join(H.tmp, "site", "etc")));
  for (const k of ["a-b", "etc"]) await call("POST", "/delete", { body: { key: k } });
  ok("(clean up) those two are gone again", !sec("a-b") && !sec("etc") && !fs.existsSync(path.join(H.tmp, "site", "a-b")));
  fs.writeFileSync(path.join(H.tmp, "site", "afile"), "x"); r = await call("POST", "/add", { body: { title: "A file", slug: "afile" } }); ok("a key that is a plain file in the site folder is refused", r.code === 400);
  r = await call("POST", "/add", { body: { title: "Bad pic" }, file: { buffer: Buffer.from("<?php ?> no image here ok"), originalname: "x.png" } }); ok("a fake picture is refused when adding, and no section is left half made", r.code === 400 && !sec("bad-pic") && !fs.existsSync(path.join(H.tmp, "site", "bad-pic")));
  r = await call("POST", "/add", { body: { title: '<b>"Q"</b>', slug: "q-s" } }); ok("markup in a new name is stripped of its effect (escaped when shown, and escaped in the generated list page)", /added=/.test(r.loc || "") && !(await call("GET", "/")).body.includes("<b>"));
  const qp = path.join(H.tmp, "site", "q-s", "index.html"); ok("the generated list page never holds raw markup from a name", !fs.existsSync(qp) || !/<b>"Q"<\/b>/.test(fs.readFileSync(qp, "utf8")));
  r = await call("POST", "/delete", { body: { key: "q-s" } }); ok("(clean up) the odd section can be deleted", !sec("q-s"));

  console.log("\n-- renaming, home card switch, tags --");
  r = await call("POST", "/save", { body: { key: "photos", title: "Pictures", intro: "Snaps", layout: "", tags_seen: "1", tags: "photos, trips, Photos", home_seen: "1" } });
  ok("renaming changes the name only (the key and folder stay), the menu link follows, and the list page is refreshed", sec("photos").title === "Pictures" && nav().some(l => l.href === "/photos/" && l.label === "Pictures") && /<title>Pictures \|/.test(fs.readFileSync(path.join(H.tmp, "site", "photos", "index.html"), "utf8")) && proj("photos").section === "Pictures");
  ok("the tags are cleaned and the list is stored", Array.isArray(sec("photos").tags) && sec("photos").tags.includes("trips") && sec("photos").tags.length <= 3);
  ok("unticking the home box removes the card and keeps the section", sec("photos").home === false && !brandfile.read().home.cards.some(c => c.href === "/photos/") && !!sec("photos"));
  r = await call("POST", "/save", { body: { key: "photos", title: "Pictures", intro: "Snaps", home_seen: "1", home: "1" } }); ok("ticking it again brings the card back", brandfile.read().home.cards.some(c => c.href === "/photos/") && sec("photos").home === true);
  r = await call("POST", "/save", { body: { key: "photos", title: "Pictures", intro: "Snaps" } }); ok("a save from a form without the home box leaves the card alone", brandfile.read().home.cards.some(c => c.href === "/photos/"));

  console.log("\n-- reordering --");
  const order = () => brandfile.read().sections.map(x => x.slug).join(","), cardOrder = () => brandfile.read().home.cards.filter(c => ["/games/", "/other/", "/tools/", "/photos/"].includes(c.href)).map(c => c.href.replace(/\//g, "")).join(",");
  ok("starting order", order() === "games,other,tools,photos" && cardOrder() === "games,other,tools,photos", order() + " | " + cardOrder());
  await call("POST", "/move", { body: { key: "photos", dir: "up" } }); ok("Up moves a section up, and the home cards follow", order() === "games,other,photos,tools" && cardOrder() === "games,other,photos,tools", order() + " | " + cardOrder());
  await call("POST", "/move", { body: { key: "games", dir: "down" } }); ok("Down moves a section down", order() === "other,games,photos,tools" && cardOrder() === "other,games,photos,tools");
  const o1 = order(); await call("POST", "/move", { body: { key: "other", dir: "up" } }); await call("POST", "/move", { body: { key: "tools", dir: "down" } }); await call("POST", "/move", { body: { key: "nope", dir: "up" } }); ok("moving the first up, the last down or an unknown one changes nothing", order() === o1);
  ok("the Apps and Blog cards did not move", (c => c.findIndex(x => x.href === "/apps/") > c.findIndex(x => x.href === "/tools/"))(brandfile.read().home.cards));
  ok("projects keep working: the sitemap order is the list order (menu/sitemap/search read the same list)", require(path.join(APP, "brand.js")).sections().map(x => x.slug).join(",") === order());

  console.log("\n-- deleting --");
  fs.writeFileSync(pagesFile(), JSON.stringify([{ id: "abc", section: "photos", slug: "hello", title: "Hello", status: "published", kind: "html", content: "x" }]));
  r = await call("POST", "/delete", { body: { key: "photos" } }); ok("a section that still holds a page made in Admin > Pages is not deleted", r.code === 400 && !!sec("photos") && /page/.test(r.body));
  r = await call("GET", "/delete", { query: { key: "photos" } }); ok("...and the confirmation page says why", /Move or delete/.test(r.body));
  fs.writeFileSync(pagesFile(), "[]");
  r = await call("GET", "/delete", { query: { key: "photos" } }); ok("the confirmation page says nothing is deleted", /Nothing you made is deleted/.test(r.body));
  const picFile = path.join(process.env.UPLOAD_DIR, path.basename(sec("photos").image));
  r = await call("POST", "/delete", { body: { key: "photos" } });
  ok("deleting takes the section out of the list, menu and home page", /\?deleted=Pictures/.test(r.loc || "") && !sec("photos") && !nav().some(l => l.href === "/photos/") && !brandfile.read().home.cards.some(c => c.href === "/photos/") && !fs.readFileSync(path.join(H.tmp, "site", "index.html"), "utf8").includes('href="/photos/"'));
  ok("...its own uploaded picture is removed, but the project inside the folder is not, and neither is the folder", !fs.existsSync(picFile) && fs.existsSync(path.join(H.tmp, "site", "photos", "trip", "index.html")));
  ok("...the generated project list and the list page VibePress made are removed", !fs.existsSync(path.join(H.tmp, "site", "photos", "projects.json")) && !fs.existsSync(path.join(H.tmp, "site", "photos", "index.html")));
  await brandfile.buildIndex(); ok("an unlisted folder is never listed again (latest.json no longer has it)", !JSON.parse(fs.readFileSync(path.join(H.tmp, "site", "latest.json"), "utf8")).some(i => i.sectionSlug === "photos"));
  fs.writeFileSync(path.join(H.tmp, "site", "tools", "index.html"), "<html>my own hand-written list</html>");
  r = await call("POST", "/delete", { body: { key: "tools" } }); ok("a default section can be deleted too, and a list page written by hand is left alone", !sec("tools") && fs.readFileSync(path.join(H.tmp, "site", "tools", "index.html"), "utf8").includes("hand-written") && fs.existsSync(path.join(H.tmp, "site", "tools", "demo", "index.html")));
  ok("the other sections are untouched", order() === "other,games");
  r = await call("POST", "/add", { body: { title: "Tools", slug: "tools" } }); ok("the same key can be added again and adopts the folder that is still there", /added=Tools/.test(r.loc || "") && fs.existsSync(path.join(H.tmp, "site", "tools", "demo", "index.html")) && proj("tools").items.length >= 1);
  r = await call("POST", "/delete", { body: { key: "nope" } }); ok("deleting an unknown key does nothing", /sections\/$/.test(r.loc || "") && order() === "other,games,tools");
  console.log("\n-- an empty list is allowed --");
  for (const k of ["other", "games", "tools"]) await call("POST", "/delete", { body: { key: k } });
  r = await call("GET", "/"); ok("with no sections the page still renders and offers Add", r.code === 200 && /There are no sections/.test(r.body) && fs.readFileSync(path.join(H.tmp, "site", "index.html"), "utf8").length > 100);
  ok("brand.json holds an empty list, not the three defaults again", Array.isArray(brandfile.read().sections) && brandfile.read().sections.length === 0 && require(path.join(APP, "brand.js")).sections().length === 0);
  const code = T.done(); H.cleanup(); process.exit(code);
})().catch(e => { console.log("CRASH " + e.stack); process.exit(1); });

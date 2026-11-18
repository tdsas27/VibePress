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
const proj = k => JSON.parse(fs.readFileSync(path.join(H.tmp, "site", k, "projects.json"), "utf8"));
(async () => {
  console.log("\n-- the page --");
  let r = await call("GET", "/");
  ok("all five categories are listed, each with its own form and file input", ["games", "other", "tools", "apps", "blog"].every(k => r.body.includes(`id="cat-${k}"`)) && (r.body.match(/type="file"/g) || []).length === 5 && (r.body.match(/<form/g) || []).length === 5);
  ok("only the three project sections offer a card layout", (r.body.match(/name="layout"/g) || []).length === 3);

  console.log("\n-- uploading a picture --");
  r = await call("POST", "/save", { body: { key: "games", title: "Arcade", intro: "Pixel fun", layout: "" }, file: { buffer: PNG, originalname: "a.png" } });
  ok("a real PNG is accepted", /^\/admin\/sections\/\?saved=Arcade/.test(r.loc || ""), r.body || r.loc);
  let b = brandfile.read(), img = b.sections.games.image;
  ok("brand.json keeps the new name, intro and an /uploads/section-… picture", b.sections.games.title === "Arcade" && b.sections.games.intro === "Pixel fun" && /^\/uploads\/section-[0-9a-f]{12}\.(webp|png)$/.test(img), JSON.stringify(b.sections.games));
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
  ok("a layout that is not in the fixed list is ignored, not stored", !!brandfile.read().sections.tools && !("layout" in brandfile.read().sections.tools));
  r = await call("POST", "/save", { body: { key: "tools", title: 'Ti"<b>tle', intro: "<i>x</i>" } });
  ok("markup in a name or intro is stripped of quotes/tags' effect when shown (escaped on the page)", !(await call("GET", "/")).body.includes("<b>tle"));

  console.log("\n-- replacing and removing --");
  const first = path.join(process.env.UPLOAD_DIR, path.basename(img));
  r = await call("POST", "/save", { body: { key: "games", title: "Arcade", intro: "Pixel fun" }, file: { buffer: JPG, originalname: "b.jpg" } });
  b = brandfile.read(); ok("replacing a picture removes the old file and uses the new one", !fs.existsSync(first) && b.sections.games.image !== img && fs.existsSync(path.join(process.env.UPLOAD_DIR, path.basename(b.sections.games.image))));
  r = await call("POST", "/save", { body: { key: "games", title: "Arcade", intro: "Pixel fun" }, file: { buffer: WEBP, originalname: "c.webp" } }); ok("WebP works too", /saved=/.test(r.loc || ""));
  const keep = path.join(process.env.UPLOAD_DIR, "someones-photo.png"); fs.writeFileSync(keep, PNG);
  let bb = brandfile.read(); bb.sections.other = Object.assign({}, bb.sections.other, { image: "/uploads/someones-photo.png" }); brandfile.write(bb);
  r = await call("POST", "/save", { body: { key: "other", title: "3D Things", intro: "x" }, file: { buffer: PNG, originalname: "d.png" } });
  ok("a file this page did not create (e.g. from the blog library) is never deleted", fs.existsSync(keep));
  r = await call("POST", "/save", { body: { key: "games", title: "Arcade", intro: "Pixel fun", remove: "1" } }); b = brandfile.read();
  ok("'Use the standard picture' puts the built-in picture back and deletes the uploaded file", b.sections.games.image === "/shared/img/games.webp" && b.home.cards.find(c => c.href === "/games/").image === "/shared/img/games.webp" && up().filter(f => f.includes(path.basename(first, path.extname(first)))).length === 0);
  ok("no stray section pictures are left behind for Games", up().length === 1, up().join(","));      // only the one for "3D Things"

  console.log("\n-- layout per section, and Apps / Blog --");
  r = await call("POST", "/save", { body: { key: "tools", title: "Tools", intro: "Handy", layout: "list" } });
  ok("a section's own card layout is saved and reaches projects.json", brandfile.read().sections.tools.layout === "list" && proj("tools").layout === "list");
  b = brandfile.read(); b.layout = { cards: "compact" }; brandfile.write(b); await brandfile.buildIndex();
  ok("a section with no layout of its own follows the site-wide one; one with its own keeps it", proj("games").layout === "compact" && proj("tools").layout === "list");
  r = await call("POST", "/save", { body: { key: "tools", title: "Tools", intro: "Handy", layout: "" } }); ok("choosing 'same as the whole site' clears the override", !("layout" in brandfile.read().sections.tools) && proj("tools").layout === "compact");
  r = await call("POST", "/save", { body: { key: "apps", title: "Software", intro: "Get them" }, file: { buffer: PNG, originalname: "e.png" } }); b = brandfile.read();
  ok("Apps only changes its home page card (no section entry is created)", !b.sections.apps && b.home.cards.find(c => c.href === "/apps/").title === "Software" && /^\/uploads\/section-/.test(b.home.cards.find(c => c.href === "/apps/").image));
  b = brandfile.read(); b.home.cards = b.home.cards.filter(c => c.href !== "/blog/"); brandfile.write(b);
  r = await call("POST", "/save", { body: { key: "blog", title: "Journal", intro: "x" } }); ok("a category whose home card was deleted does not crash", /saved=/.test(r.loc || ""));
  r = await call("GET", "/"); ok("the page still renders after all that", r.code === 200 && r.body.includes("Software"));
  const code = T.done(); H.cleanup(); process.exit(code);
})().catch(e => { console.log("CRASH " + e.stack); process.exit(1); });

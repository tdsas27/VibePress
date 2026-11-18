/* Admin > Sections: the main categories (Games, 3D Things, Tools, plus the Apps and Blog cards on the home page).
   For each one: a title, a short intro, an image you upload, and (for the three project sections) a card layout of its own.
   An uploaded image is used on the section page AND on the matching home-page card, so they never disagree. */
const express = require("express"), fs = require("fs"), path = require("path"), crypto = require("crypto"), multer = require("multer");
let sharp = null; try { sharp = require("sharp"); } catch { /* optional: without it, the image is saved as uploaded */ }
const UI = require("./ui"), brandfile = require("./brandfile"), brand = require("./brand");

module.exports = ({ page, h1, esc, hidden, verifyCsrf }) => {
  // key, default title, default intro, default image, home-card address, has its own section page that lists projects
  const CATS = [
    { k: "games", t: "Games", intro: "Play in your browser. No install needed.", img: "/shared/img/games.webp", href: "/games/", sec: true },
    { k: "other", t: "3D Things", intro: "Designs you can tweak and print.", img: "/shared/img/3d.webp", href: "/other/", sec: true },
    { k: "tools", t: "Tools", intro: "Small utilities that do one job well.", img: "/shared/img/tools.webp", href: "/tools/", sec: true },
    { k: "apps", t: "Apps", intro: "Download builds for your device.", img: "/shared/img/apps.webp", href: "/apps/", sec: false },
    { k: "blog", t: "Blog", intro: "News, how-tos and behind the scenes.", img: "/shared/img/blog.webp", href: "/blog/", sec: false }];
  const LAYOUTS = [["", "Same as the whole site (Admin > Layout)"], ["grid", "Cards in a grid"], ["large", "Large cards"], ["compact", "Compact tiles"], ["list", "One per row (list)"]];
  const UPLOAD_DIR = () => process.env.UPLOAD_DIR || "/var/www/vibepress/site/uploads";
  const kindOf = b => {                                          // check the real file bytes, not the name
    if (!b || b.length < 12) return null;
    if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return "jpg";
    if (b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return "png";
    if (b.slice(0, 4).toString() === "RIFF" && b.slice(8, 12).toString() === "WEBP") return "webp";
    return null;
  };
  const clean = (s, n) => brand.clean(s).slice(0, n);
  const ownFile = v => /^\/uploads\/section-[0-9a-f]{12}\.(webp|jpg|png)$/.test(String(v || ""));   // only files this page made are ever deleted
  const dropFile = v => { if (ownFile(v)) fs.rmSync(path.join(UPLOAD_DIR(), path.basename(v)), { force: true }); };
  const cardOf = (b, c) => ((b.home || {}).cards || []).find(x => x && x.href === c.href);
  const state = c => {
    const b = brandfile.read(), s = (b.sections || {})[c.k] || {}, card = cardOf(b, c) || {};
    return { title: s.title || card.title || c.t, intro: s.intro || card.text || c.intro, image: c.sec ? (s.image || card.image || c.img) : (card.image || c.img), layout: c.sec ? s.layout || "" : "", hasCard: !!cardOf(b, c) };
  };

  const view = (req, msg, ok) => page("Sections", `${h1("Sections")}<p><a href="/admin/">&larr; Dashboard</a> &middot; <a href="/admin/layout/">Layout and menu</a></p>
${msg ? `<p class="err">${esc(msg)}</p>` : ""}${ok ? `<p class="note" style="margin-top:0">${esc(ok)}</p>` : ""}
<p class="meta">Your main categories. Give each one a name, a one-line intro and a picture. Games, 3D Things and Tools are the sections you add projects to; the picture shows on that section's page and on its home page card. Pictures can be JPG, PNG or WebP up to 8 MB; they are resized and stripped of hidden data (like GPS) when possible. Each category has its own <strong>Save</strong> button.</p>
${CATS.map(c => { const s = state(c), custom = /^\/uploads\/section-/.test(s.image); return `<form class="wide sectionform" method="post" action="/admin/sections/save" enctype="multipart/form-data" id="cat-${c.k}">${hidden(req)}<input type="hidden" name="key" value="${c.k}">
<h3 class="cat">${esc(s.title)} <span class="meta">(${c.href})</span></h3>
<div class="row" style="border:0;align-items:flex-start"><img src="${esc(s.image)}" alt="" width="96" height="96" style="object-fit:cover;border-radius:.8rem;flex:none">
<div style="flex:1;min-width:15rem;display:grid;gap:.7rem">
<label>${c.sec ? "Name" : "Name on the home page card"}<input name="title" value="${esc(s.title)}" maxlength="40" required></label>
<label>Intro line<input name="intro" value="${esc(s.intro)}" maxlength="160"></label>
${c.sec ? `<label>Card layout on this section's page<select name="layout">${LAYOUTS.map(([v, l]) => `<option value="${v}"${s.layout === v ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>` : ""}
<label>${custom ? "Replace the picture" : "Upload a picture"} (JPG, PNG or WebP)<input type="file" name="image" accept="image/jpeg,image/png,image/webp"></label>
<p style="margin:0"><button>Save ${esc(s.title)}</button>${custom ? ' <button name="remove" value="1" formnovalidate class="danger" data-confirm="Go back to the standard picture?">Use the standard picture</button>' : ""}</p>
</div></div></form>`; }).join("")}`, { head: UI });

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1048576, files: 1 } });
  const admin = express.Router();
  admin.get("/", (req, res) => res.send(view(req, "", req.query.saved ? `Saved. ${String(req.query.saved).slice(0, 40)} was updated on the home page and, for a project section, on its own page.` : "")));

  admin.post("/save", (req, res, next) => upload.single("image")(req, res, err => err ? res.status(400).send(view(req, "That picture is too large (8 MB at most).")) : next()), verifyCsrf, async (req, res) => {
    const c = CATS.find(x => x.k === String(req.body.key || ""));
    if (!c) return res.status(400).send(view(req, "That category does not exist."));
    const title = clean(req.body.title, 40), intro = clean(req.body.intro, 160), layout = LAYOUTS.some(l => l[0] && l[0] === req.body.layout) ? req.body.layout : "";
    if (!title) return res.status(400).send(view(req, "Please give the category a name."));
    const b = brandfile.read(), cur = state(c); let image = cur.image, drop = null;
    if (req.body.remove === "1") { if (ownFile(image)) drop = image; image = c.img; }
    if (req.file) {
      const kind = kindOf(req.file.buffer);
      if (!kind) return res.status(400).send(view(req, `That file is not a JPG, PNG or WebP image (${c.t}).`));
      try {
        const out = sharp ? await sharp(req.file.buffer).rotate().resize({ width: 800, height: 800, fit: "cover", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer() : req.file.buffer;
        const name = "section-" + crypto.randomBytes(6).toString("hex") + "." + (sharp ? "webp" : kind);
        fs.mkdirSync(UPLOAD_DIR(), { recursive: true, mode: 0o755 }); fs.writeFileSync(path.join(UPLOAD_DIR(), name), out, { mode: 0o644 });
        if (ownFile(image)) drop = image; image = "/uploads/" + name;
      } catch (e) { return res.status(400).send(view(req, "That picture could not be processed: " + String(e.message).slice(0, 150))); }
    }
    b.sections = Object.assign({}, b.sections);
    if (c.sec) {
      const s = Object.assign({}, b.sections[c.k], { title, intro, image });
      if (layout) s.layout = layout; else delete s.layout;
      b.sections[c.k] = s;
    }
    b.home = Object.assign({}, b.home); b.home.cards = Array.isArray(b.home.cards) ? b.home.cards.map(x => x) : [];
    const i = b.home.cards.findIndex(x => x && x.href === c.href);
    if (i >= 0) b.home.cards[i] = Object.assign({}, b.home.cards[i], { title, text: intro, image });
    if (Array.isArray(b.nav)) b.nav = b.nav.map(l => (l && l.href === c.href && l.label === cur.title) ? Object.assign({}, l, { label: title }) : l);   // a menu link still carrying the old name follows the rename
    brandfile.write(b);
    const r = await brandfile.render();
    if (!r.ok) { brandfile.undo(); if (req.file && image !== cur.image) dropFile(image); return res.status(500).send(view(req, "The site could not be rebuilt, so nothing was changed. " + r.message)); }
    if (drop) dropFile(drop);
    await brandfile.buildIndex();                                  // section pages read projects.json; refresh it now rather than at the next 5-minute pass
    res.redirect("/admin/sections/?saved=" + encodeURIComponent(title) + "#cat-" + c.k);
  });
  return { admin, CATS };
};

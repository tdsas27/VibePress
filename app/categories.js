/* Post categories (Admin > Categories). A post can have categories as well as tags. Tags are free words typed on the post; categories are a short list the
   owner defines here (a key, a name and a one-line intro), shown on the post, with their own page (/blog/category/<key>) and their own RSS feed
   (/blog/category/<key>/rss.xml). The list is data/categories.json (in every data backup); a post keeps the keys in "categories": ["news", ...].
   Deleting a category only takes it out of the list: no post file is changed, so the post simply stops showing it (and shows it again if the key is re-created).
   The key cannot be changed after it is made, because it is the address and is stored in the posts. Name and intro can be changed at any time. */
const express = require("express");
const store = require("./store"), UI = require("./ui");

const FILE = "categories.json", MAX = 50, KEY = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const clean = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const slugify = s => String(s == null ? "" : s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");
const pretty = s => String(s).replace(/-+/g, " ").replace(/\b\w/g, c => c.toUpperCase());

// every stored entry made safe; an entry that is damaged or repeats a key is skipped
const list = () => {
  const raw = store.read(FILE, []), seen = new Set(), out = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    if (!r || typeof r !== "object") continue;
    const slug = String(r.slug || "").toLowerCase();
    if (!KEY.test(slug) || seen.has(slug)) continue;
    seen.add(slug); out.push({ slug, title: clean(r.title, 40) || pretty(slug), intro: clean(r.intro, 160) });
    if (out.length >= MAX) break;
  }
  return out;
};
const bySlug = slug => list().find(c => c.slug === slug) || null;
// the categories of one post that exist on this site, in the order the post lists them
const forPost = (p, defs) => { const d = defs || list(), have = new Map(d.map(c => [c.slug, c])), out = [], seen = new Set();
  for (const v of Array.isArray(p && p.categories) ? p.categories : []) { const k = slugify(v), c = have.get(k); if (c && !seen.has(k)) { seen.add(k); out.push(c); } }
  return out; };

const factory = ({ page, h1, esc, hidden, verifyCsrf, counts, changed }) => {
  const view = (req, msg, ok, form) => {
    const cats = list(), f = form || {};
    return page("Categories", `${h1("Categories")}<p><a href="/admin/blog/">&larr; Blog</a> &middot; <a href="/admin/">Dashboard</a></p>
${msg ? `<p class="err">${esc(msg)}</p>` : ""}${ok ? `<p class="note" style="margin-top:0">${esc(ok)}</p>` : ""}
<p class="meta">Categories group your blog posts. A post can have several, and each category gets its own page and its own RSS feed. They sit beside tags: tags are free words typed on a post, categories are this short list. Tick them on the post's edit page.</p>
${cats.length ? cats.map((c, i) => { const n = counts ? counts(c.slug) : 0; return `<form class="wide" method="post" action="/admin/categories/save" id="cat-${esc(c.slug)}">${hidden(req)}<input type="hidden" name="slug" value="${esc(c.slug)}">
<h2 class="cat">${esc(c.title)} <span class="meta">(/blog/category/${esc(c.slug)} &middot; ${n} published post${n === 1 ? "" : "s"})</span></h2>
<label>Name<input name="title" value="${esc(c.title)}" maxlength="40" required></label>
<label>Intro line (shown at the top of the category page)<input name="intro" value="${esc(c.intro)}" maxlength="160"></label>
<p style="margin:0"><button>Save ${esc(c.title)}</button> <a href="/blog/category/${esc(c.slug)}/rss.xml">RSS feed</a></p></form>
<div class="row" style="border:0">${i > 0 ? `<form class="inline" method="post" action="/admin/categories/move">${hidden(req)}<input type="hidden" name="slug" value="${esc(c.slug)}"><input type="hidden" name="dir" value="up"><button aria-label="Move ${esc(c.title)} up">&uarr; Up</button></form>` : ""}${i < cats.length - 1 ? `<form class="inline" method="post" action="/admin/categories/move">${hidden(req)}<input type="hidden" name="slug" value="${esc(c.slug)}"><input type="hidden" name="dir" value="down"><button aria-label="Move ${esc(c.title)} down">&darr; Down</button></form>` : ""}<form class="inline" method="post" action="/admin/categories/delete">${hidden(req)}<input type="hidden" name="slug" value="${esc(c.slug)}"><button class="danger" data-confirm="Delete the category ${esc(c.title)}? Your posts are not changed; they just stop showing it.">Delete</button></form></div>`; }).join("") : '<p class="note">No categories yet. Add the first one below.</p>'}
<h2 class="cat">Add a category</h2>
<form class="wide" method="post" action="/admin/categories/add">${hidden(req)}
<label>Name<input name="title" value="${esc(f.title || "")}" maxlength="40" required></label>
<label>Key (the web address part; leave blank to build it from the name. It cannot be changed later)<input name="slug" value="${esc(f.slug || "")}" maxlength="40" placeholder="news"></label>
<label>Intro line (optional)<input name="intro" value="${esc(f.intro || "")}" maxlength="160"></label>
<button>Add category</button></form>
<p class="meta">Deleting a category does not touch any post. The category page and feed disappear, and the posts show it again if you add the same key back.</p>`, { head: UI });
  };
  const admin = express.Router();
  const done = async () => { try { if (changed) await changed(); } catch { /* the lists refresh by themselves within the hour */ } };
  const write = cats => store.write(FILE, cats);
  admin.get("/", (req, res) => res.send(view(req, "", req.query.done ? "Saved." : "")));
  admin.post("/add", verifyCsrf, async (req, res) => {
    const title = clean(req.body.title, 40), slug = slugify(req.body.slug || title), intro = clean(req.body.intro, 160), form = { title, slug: String(req.body.slug || ""), intro }, cats = list();
    if (!title) return res.status(400).send(view(req, "Please give the category a name.", "", form));
    if (!KEY.test(slug)) return res.status(400).send(view(req, "The key needs letters or numbers (a-z, 0-9, and - in the middle).", "", form));
    if (cats.some(c => c.slug === slug)) return res.status(400).send(view(req, "A category with that key already exists.", "", form));
    if (cats.length >= MAX) return res.status(400).send(view(req, `Please keep to ${MAX} categories or fewer.`, "", form));
    write(cats.concat({ slug, title, intro })); await done(); res.redirect("/admin/categories/?done=1#cat-" + slug);
  });
  admin.post("/save", verifyCsrf, async (req, res) => {
    const slug = String(req.body.slug || ""), title = clean(req.body.title, 40), intro = clean(req.body.intro, 160), cats = list();
    if (!cats.some(c => c.slug === slug)) return res.status(400).send(view(req, "That category does not exist."));
    if (!title) return res.status(400).send(view(req, "Please give the category a name."));
    write(cats.map(c => c.slug === slug ? { slug, title, intro } : c)); await done(); res.redirect("/admin/categories/?done=1#cat-" + slug);
  });
  admin.post("/move", verifyCsrf, async (req, res) => {
    const slug = String(req.body.slug || ""), cats = list(), i = cats.findIndex(c => c.slug === slug), j = req.body.dir === "up" ? i - 1 : req.body.dir === "down" ? i + 1 : -1;
    if (i >= 0 && j >= 0 && j < cats.length) { [cats[i], cats[j]] = [cats[j], cats[i]]; write(cats); await done(); }
    res.redirect("/admin/categories/?done=1#cat-" + slug);
  });
  admin.post("/delete", verifyCsrf, async (req, res) => {
    const slug = String(req.body.slug || ""), cats = list();
    if (cats.some(c => c.slug === slug)) { write(cats.filter(c => c.slug !== slug)); await done(); }
    res.redirect("/admin/categories/?done=1");
  });
  return { admin };
};
module.exports = factory;
Object.assign(module.exports, { list, bySlug, forPost, slugify, KEY, MAX, FILE });

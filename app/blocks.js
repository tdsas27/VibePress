/* Reusable blocks (Admin > Blocks): named snippets of Markdown or HTML kept in data/blocks.json and put into pages and posts with a tag.

   Tag:      {{block:name}}     (the name is lower-case letters, digits and dashes; spaces inside the braces do not matter)
   Escape:   \{{block:name}}    shows the tag itself, so it can be written about (in these notes, or a how-to page)

   Where a tag works: in the text of a blog post, in a Markdown page, and in an HTML page made in Admin > Pages. A block is inserted when the
   page is drawn, never copied into the page's own text, so editing a block changes every page that uses it: posts follow at once (they are
   drawn on request), pages made in Admin > Pages are saved as files, so the pages that use the block are written again when the block is saved.
   Everything else that reads content (site search, the JSON API, the link check, the unused-picture report) looks at the finished text too.

   A block has a format. A Markdown block put in a Markdown page or post is drawn together with it; put in an HTML page it is turned into HTML first.
   An HTML block put in a Markdown page or post goes through the same sanitiser as the rest of the post, so a post can never carry a script
   because of a block; in an HTML page (written by an editor or administrator, who can already write any HTML) it is inserted as it is.
   A tag that stands alone on a line (Markdown) or alone in a paragraph (HTML) is replaced by the block's own paragraphs; a tag in the middle
   of a sentence gets the block's text without the wrapping paragraph.

   Blocks may use other blocks: up to 5 levels, never a loop (a save that would make one is refused, and at draw time a repeated block is left out).
   One page may pull in at most 300 blocks and 3 million characters. A tag that names a block that does not exist draws nothing; the Blocks page
   lists such tags so they can be fixed. Names cannot be changed once made (the name is what the pages use); the title can.
   Revision history (history.js, kind "block") is kept inside the block's own record; deleting a block deletes its history.
   The file is in every data backup. Nothing here reads a request: the factory below is the admin screen, the functions on it are used by everything else. */
const crypto = require("crypto"), fs = require("fs"), express = require("express");
const { marked } = require("marked"), sanitizeHtml = require("sanitize-html");
const store = require("./store"), UI = require("./ui"), hist = require("./history"), postindex = require("./postindex");

const FILE = "blocks.json", MAX_BLOCKS = 200, MAX_BODY = 100000, SHOWN_USES = 30;
const LIM = { depth: 5, uses: 300, chars: 3000000 };
const KEY = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const TAG = /(\\)?\{\{\s*block\s*:\s*([A-Za-z0-9-]{1,40})\s*\}\}/g;                       // 1: a backslash in front (escaped), 2: the name
const P_ALONE = /<p(?:\s[^>]*)?>\s*(\{\{\s*block\s*:\s*[A-Za-z0-9-]{1,40}\s*\}\})\s*<\/p>/gi;   // an HTML paragraph holding nothing but one tag

const clean = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const slugify = s => String(s == null ? "" : s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");
const pretty = s => String(s).replace(/-+/g, " ").replace(/\b\w/g, c => c.toUpperCase());
const iso = v => { const d = new Date(v); return typeof v === "string" && !isNaN(d) ? d.toISOString() : ""; };
const unesc = s => String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0*39;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");

/* ---------- the stored list ---------- */
const tidy = r => {                                                    // one stored entry made safe; null when it is damaged
  if (!r || typeof r !== "object") return null;
  const name = String(r.name || "").toLowerCase(); if (!KEY.test(name)) return null;
  return { name, title: clean(r.title, 80) || pretty(name), format: r.format === "html" ? "html" : "markdown",
    body: typeof r.body === "string" ? r.body.slice(0, MAX_BODY) : "", created: iso(r.created), updated: iso(r.updated) };
};
const readRaw = () => {                                                // every block, with its history (admin screens only)
  const raw = store.read(FILE, []), seen = new Set(), out = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    const b = tidy(r); if (!b || seen.has(b.name)) continue; seen.add(b.name);
    if (Array.isArray(r.history)) b.history = r.history;
    out.push(b); if (out.length >= MAX_BLOCKS) break;
  }
  return out;
};
let cache = null, checkedAt = 0, counter = 0;
const statKey = () => { try { const s = fs.statSync(store.file(FILE)); return s.mtimeMs + ":" + s.size; } catch { return "none"; } };
// The list in memory (no history). The file is looked at most once a second, so an edit made outside the app is noticed too; a save made here reloads at once.
const state = force => {
  const n = Date.now();
  if (cache && !force && n >= checkedAt && n - checkedAt < 1000) return cache;
  checkedAt = n; const key = statKey();
  if (cache && !force && cache.file === key) return cache;
  const list = readRaw().map(b => { const c = Object.assign({}, b); delete c.history; return c; });
  cache = { file: key, key: key + ":" + (++counter), list, map: new Map(list.map(b => [b.name, b])) };
  return cache;
};
const refresh = () => { state(true); };                                // look at the file again now (after the file was changed outside this app)
const version = () => state().key;                                     // changes whenever any block changes (fingerprints and the post memo use it)
postindex.setStamp(version);                                           // a changed block makes the per-post memos and the feeds start again
const list = () => state().list;
const names = () => state().list.map(b => ({ name: b.name, title: b.title, format: b.format })).sort((a, b) => a.title.localeCompare(b.title));
const get = name => state().map.get(String(name).toLowerCase()) || null;

/* ---------- tags ---------- */
const tagsIn = text => {                                               // names used in a text (escaped tags do not count), lower case
  const out = new Set(), s = String(text == null ? "" : text); if (s.indexOf("{{") < 0) return out;
  for (const m of s.matchAll(TAG)) if (!m[1]) out.add(m[2].toLowerCase());
  return out;
};

/* ---------- drawing ---------- */
const mdInline = html => { const t = String(html).trim(), m = /^<p>([\s\S]*)<\/p>$/.exec(t); return m && !/<p[\s>]/.test(m[1]) ? m[1] : t; };
const newCtx = () => ({ uses: 0, chars: 0, defs: state().map });

function blockHtml(name, stack, ctx) {                                 // one block as HTML (not yet sanitised); "" for an unknown, repeated or too-deep one
  const b = ctx.defs.get(String(name).toLowerCase());
  if (!b || stack.includes(b.name) || stack.length >= LIM.depth || ctx.uses >= LIM.uses || ctx.chars >= LIM.chars) return "";
  ctx.uses++;
  const s = stack.concat(b.name), out = b.format === "html" ? htmlSub(b.body, s, ctx) : mdSub(b.body, s, ctx);
  ctx.chars += out.length; return out;
}
function htmlSub(text, stack, ctx) {                                   // tags in HTML text
  text = String(text == null ? "" : text); if (text.indexOf("{{") < 0) return text;
  const alone = text.replace(P_ALONE, "$1");                           // a paragraph holding only a tag: the block replaces the whole paragraph
  return alone.replace(TAG, (m, esc, name, at) => {
    if (esc) return m.slice(1);
    const h = blockHtml(name, stack, ctx), open = Math.max(alone.lastIndexOf("<p>", at), alone.lastIndexOf("<p ", at));
    return open > alone.lastIndexOf("</p>", at) ? mdInline(h) : h;    // a tag in the middle of a paragraph gets the block's words, not a paragraph inside a paragraph
  });
}
function mdSub(md, stack, ctx) {                                       // tags in Markdown: each becomes a marker, the text is drawn, then each marker gets its block
  md = String(md == null ? "" : md); if (md.indexOf("{{") < 0) return marked.parse(md, { gfm: true });
  const found = [], nonce = crypto.randomBytes(5).toString("hex"), mark = i => "vpblk" + nonce + "q" + i + "z";
  const src = md.replace(TAG, (m, esc, name) => { if (esc) return m.slice(1); found.push(name); return mark(found.length - 1); });
  let html = marked.parse(src, { gfm: true }); if (!found.length) return html;
  const done = new Map(), one = i => { if (!done.has(i)) done.set(i, blockHtml(found[i], stack, ctx)); return done.get(i); };
  html = html.replace(new RegExp("<p>\\s*vpblk" + nonce + "q(\\d+)z\\s*</p>", "g"), (m, i) => one(+i));
  return html.replace(new RegExp("vpblk" + nonce + "q(\\d+)z", "g"), (m, i) => mdInline(one(+i)));
}
const markdown = md => mdSub(md, [], newCtx());                        // Markdown text -> HTML with its blocks (the caller sanitises, as it always did)
const html = text => htmlSub(text, [], newCtx());                      // HTML text -> HTML with its blocks
const text = md => unesc(sanitizeHtml(markdown(md), { allowedTags: [], allowedAttributes: {} })).replace(/\s+/g, " ").trim();   // plain words of a Markdown text, blocks included
const SAFE = { allowedTags: sanitizeHtml.defaults.allowedTags.concat(["img", "h1", "h2"]), allowedAttributes: { a: ["href", "title", "rel"], img: ["src", "alt", "title", "width", "height", "loading"] }, allowedSchemes: ["http", "https", "mailto"] };
const preview = name => { const b = get(name); return b ? sanitizeHtml(blockHtml(b.name, [], newCtx()), SAFE) : ""; };   // for the admin: the block as visitors get it, with scripts and styles taken out

/* ---------- who uses what ---------- */
const pagesList = () => { const l = store.read("pages.json", []); return Array.isArray(l) ? l.filter(p => p && typeof p === "object") : []; };
const postsAll = () => { try { return postindex.forDir(postindex.postsDir()).all(); } catch { return []; } };
const closure = start => {                                             // the blocks named, and every block that uses one of them (a change reaches them all)
  const set = new Set([].concat(start).map(s => String(s).toLowerCase())); let grew = true;
  while (grew) { grew = false; for (const b of list()) if (!set.has(b.name) && [...tagsIn(b.body)].some(t => set.has(t))) { set.add(b.name); grew = true; } }
  return set;
};
const hits = (t, set) => { for (const x of tagsIn(t)) if (set.has(x)) return true; return false; };
const affected = start => { const set = closure(start); return { names: set, pages: pagesList().filter(p => hits(p.content, set)), posts: postsAll().filter(p => hits(p.body, set)) }; };
const place = {
  post: p => ({ kind: "post", label: "Post", title: String(p.title || p.slug), edit: "/admin/blog/edit/" + encodeURIComponent(String(p.slug)), state: String(p.status || "") }),
  page: p => ({ kind: "page", label: "Page", title: String(p.title || p.slug), edit: "/admin/pages/edit/" + encodeURIComponent(String(p.id || "")), state: String(p.status || "") }),
  block: b => ({ kind: "block", label: "Block", title: b.title, edit: "/admin/blocks/edit/" + encodeURIComponent(b.name), state: "" })
};
const scan = () => {                                                   // every tag in use: name -> the places that use it; the names with no block
  const uses = new Map(), add = (n, pl) => { if (!uses.has(n)) uses.set(n, []); uses.get(n).push(pl); };
  for (const p of postsAll()) for (const n of tagsIn(p.body)) add(n, place.post(p));
  for (const p of pagesList()) for (const n of tagsIn(p.content)) add(n, place.page(p));
  for (const b of list()) for (const n of tagsIn(b.body)) add(n, place.block(b));
  const missing = [...uses.entries()].filter(([n]) => !state().map.has(n)).sort((a, b) => a[0] < b[0] ? -1 : 1);
  return { uses, missing };
};

/* A block is refused when it makes a loop (a uses b uses a) or nests deeper than LIM.depth. defs: Map name -> body. null = fine. */
const verify = defs => {
  const h = new Map(), visiting = [];
  const height = n => {
    if (h.has(n)) return h.get(n); if (!defs.has(n)) return 0;
    if (visiting.includes(n)) throw { loop: visiting.slice(visiting.indexOf(n)).concat(n) };
    visiting.push(n); let m = 0; for (const c of tagsIn(defs.get(n))) m = Math.max(m, height(c)); visiting.pop(); h.set(n, m + 1); return m + 1;
  };
  try { for (const n of defs.keys()) if (height(n) > LIM.depth) return { deep: n }; } catch (e) { if (e && e.loop) return { loop: e.loop }; throw e; }
  return null;
};
const problemText = p => p.loop ? "That would make a block use itself: " + p.loop.map(n => "{{block:" + n + "}}").join(" \u2192 ") + ". Take one of those tags out."
  : "Blocks inside blocks may go " + LIM.depth + " levels deep; {{block:" + p.deep + "}} would go deeper. Use fewer levels.";

/* ---------- admin ---------- */
const factory = ({ page, h1, esc, hidden, verifyCsrf, changed }) => {
  const FORMATS = { markdown: "Markdown", html: "HTML" };
  const when = iso => { const d = new Date(iso); return isNaN(d) ? "" : d.toISOString().slice(0, 16).replace("T", " ") + " UTC"; };
  const tagOf = n => "{{block:" + n + "}}";
  const writeAll = l => { store.write(FILE, l); state(true); };
  const plural = (n, w) => n + " " + w + (n === 1 ? "" : "s");
  const usersLine = a => { const pg = a.pages.length, ps = a.posts.length; return (pg || ps) ? [pg ? plural(pg, "page") : "", ps ? plural(ps, "post") : ""].filter(Boolean).join(" and ") : ""; };
  const notify = async (name, a) => { if (changed) { try { await changed({ names: [...a.names], pages: a.pages.map(p => p.id), posts: a.posts.map(p => p.slug) }); } catch { /* a listener must never undo a save */ } } };

  const list_ = (req, { q = "", msg = "", ok = "" } = {}) => {
    const all = list(), s = scan(), needle = String(q).toLowerCase().trim().slice(0, 80);
    const shown = (needle ? all.filter(b => (b.name + " " + b.title + " " + b.body).toLowerCase().includes(needle)) : all).slice().sort((a, b) => a.title.localeCompare(b.title));
    const rows = shown.map(b => { const n = (s.uses.get(b.name) || []).filter(u => u.kind !== "block").length;
      return `<div class="row"><strong>${esc(b.title)}</strong><span class="meta">${esc(FORMATS[b.format])} &middot; ${n ? "used on " + n + (n === 1 ? " page or post" : " pages and posts") : "not used yet"}</span>
<input class="snip" id="bt-${esc(b.name)}" readonly value="${esc(tagOf(b.name))}" size="${Math.max(18, tagOf(b.name).length + 2)}" aria-label="Tag for ${esc(b.title)}"><button type="button" data-copy-target="bt-${esc(b.name)}">Copy tag</button>
<a href="/admin/blocks/edit/${esc(b.name)}">Edit</a><a href="/admin/blocks/history/${esc(b.name)}">History</a><a href="/admin/blocks/delete/${esc(b.name)}">Delete</a></div>`; }).join("");
    const miss = s.missing.length ? `<p class="err">Some pages or posts use a block that does not exist, so nothing shows there:</p><ul>${s.missing.slice(0, 20).map(([n, pl]) => `<li><code>${esc(tagOf(n))}</code> in ${pl.slice(0, 3).map(u => `<a href="${esc(u.edit)}">${esc(u.label + ": " + u.title)}</a>`).join(", ")}${pl.length > 3 ? " and " + (pl.length - 3) + " more" : ""} &middot; <a href="/admin/blocks/new?name=${esc(n)}">Make it</a></li>`).join("")}</ul>` : "";
    return page("Reusable blocks", `${h1("Reusable blocks")}<p><a class="btn" style="--c:var(--purple)" href="/admin/blocks/new">New block</a> <a href="/admin/">&larr; Dashboard</a></p>
${msg ? `<p class="err">${esc(msg)}</p>` : ""}${ok ? `<p class="note">${esc(ok)}</p>` : ""}${miss}
<p class="meta">A block is a piece of text you write once and use on many pages. Put its tag, for example <code>{{block:signup}}</code>, into a blog post, a Markdown page or an HTML page. Edit the block and every page that uses it changes.</p>
<form method="get" action="/admin/blocks/" class="inline"><label>Search blocks <input type="search" name="q" value="${esc(needle)}" maxlength="80"></label> <button>Search</button>${needle ? ' <a href="/admin/blocks/">Show all</a>' : ""}</form>
${all.length ? (rows || `<p class="note">No block matches that search.</p>`) + `<p class="meta">${needle ? shown.length + " of " : ""}${plural(all.length, "block")}. Up to ${MAX_BLOCKS} blocks.</p>` : `<p class="note">No blocks yet. Make one for something you repeat: an address, a call to action, a sign-up form, a notice.</p>`}
<script src="/shared/admin-copy.js"></script>`, { head: UI });
  };

  const form = (req, b, msg, isNew) => {
    const s = isNew ? null : scan(), users = s ? (s.uses.get(b.name) || []) : [], hint = isNew ? "" : `<h3>Where it is used</h3>${users.length ? `<ul>${users.slice(0, SHOWN_USES).map(u => `<li><a href="${esc(u.edit)}">${esc(u.label + ": " + u.title)}</a>${u.state && u.state !== "published" ? ` <span class="meta">(${esc(u.state)})</span>` : ""}</li>`).join("")}</ul>${users.length > SHOWN_USES ? `<p class="meta">and ${users.length - SHOWN_USES} more</p>` : ""}` : '<p class="meta">Nowhere yet. Copy the tag below into a post or page.</p>'}`;
    const prev = !isNew && get(b.name) ? `<h3>How it looks</h3><div class="note" style="overflow:auto">${preview(b.name) || '<em class="meta">(nothing to show)</em>'}</div><p class="meta">This preview takes out scripts and styles, as visitors' posts do.</p>` : "";
    return page(isNew ? "New block" : "Edit block", `${h1(isNew ? "New block" : "Edit block")}${msg ? `<p class="err">${esc(msg)}</p>` : ""}
<p><a href="/admin/blocks/">&larr; All blocks</a>${isNew ? "" : ` &middot; <a href="/admin/blocks/history/${esc(b.name)}">History</a> &middot; <a href="/admin/blocks/delete/${esc(b.name)}">Delete</a>`}</p>
${isNew ? "" : `<p><input class="snip" id="bt-one" readonly value="${esc(tagOf(b.name))}" size="30" aria-label="Tag"> <button type="button" data-copy-target="bt-one">Copy tag</button></p>`}
<form class="wide" method="post" action="/admin/blocks/save">${hidden(req)}<input type="hidden" name="oldName" value="${isNew ? "" : esc(b.name)}">
<label>Title (only you see it)<input name="title" value="${esc(b.title || "")}" required maxlength="80"></label>
<label>Name used in the tag ${isNew ? "(letters, numbers and dashes; cannot be changed later; leave blank to make it from the title)" : "(cannot be changed)"}<input name="name" value="${esc(b.name || "")}" maxlength="40"${isNew ? "" : " readonly"}></label>
<label>Format<select name="format"><option value="markdown"${b.format !== "html" ? " selected" : ""}>Markdown (like a post)</option><option value="html"${b.format === "html" ? " selected" : ""}>HTML</option></select></label>
<label>Text<textarea name="body" rows="14" required maxlength="${MAX_BODY}">${esc(b.body || "")}</textarea></label><button>Save</button></form>
<p class="meta">Tag: <code>{{block:${esc(b.name || "name")}}}</code>. A tag on a line of its own brings in the whole block; a tag inside a sentence brings in its words. A block may use other blocks (up to ${LIM.depth} levels). In a post or Markdown page an HTML block is cleaned like the post itself. To show a tag as text, put a backslash in front: <code>\\{{block:name}}</code>. Every save keeps the text it replaces: see History.</p>
${hint}${prev}<script src="/shared/admin-copy.js"></script>`, { head: UI });
  };

  const admin = express.Router();
  admin.get("/", (req, res) => res.send(list_(req, { q: req.query.q, msg: req.query.gone ? "That block no longer exists." : "", ok: req.query.deleted ? "Block deleted." : "" })));
  admin.get("/new", (req, res) => { const n = slugify(String(req.query.name || "")); res.send(form(req, { name: n, title: n ? pretty(n) : "", format: "markdown", body: "" }, "", true)); });
  admin.get("/edit/:name", (req, res) => {
    const b = get(req.params.name); if (!b) return res.redirect("/admin/blocks/?gone=1");
    const n = Math.min(100000, parseInt(req.query.pages, 10) || 0), p = Math.min(100000, parseInt(req.query.posts, 10) || 0);
    const note = req.query.saved ? "Saved." + (n || p ? " The " + [n ? plural(n, "page") : "", p ? plural(p, "post") : ""].filter(Boolean).join(" and ") + " that use" + (n + p === 1 ? "s" : "") + " it now show the new text." : " It is not used anywhere yet.") : req.query.same ? "Nothing was changed." : req.query.restored ? "Restored. The text it replaced is the newest version in the history." : "";
    res.send(note ? form(req, b, "", false).replace("<p><a href=\"/admin/blocks/\">", `<p class="note">${esc(note)}</p><p><a href="/admin/blocks/">`) : form(req, b, "", false));
  });

  admin.post("/save", verifyCsrf, async (req, res) => {
    const f = req.body || {}, all = readRaw(), now = new Date().toISOString(), isNew = !f.oldName;
    const key = isNew ? slugify(f.name || f.title) : String(f.oldName).toLowerCase(), old = isNew ? null : all.find(x => x.name === key);
    const draft = { name: key, title: clean(f.title, 80), format: f.format === "html" ? "html" : "markdown", body: String(f.body == null ? "" : f.body).replace(/\r\n?/g, "\n") };
    const again = msg => res.status(400).send(form(req, draft, msg, isNew));
    if (!isNew && !old) return res.redirect("/admin/blocks/?gone=1");
    if (!KEY.test(key)) return again("Please give the block a name made of letters or numbers.");
    if (isNew && all.some(x => x.name === key)) return again("There is already a block with that name.");
    if (isNew && all.length >= MAX_BLOCKS) return again("You have reached " + MAX_BLOCKS + " blocks. Delete one you no longer use first.");
    if (!draft.title) draft.title = pretty(key);
    if (!draft.body.trim()) return again("A block needs some text.");
    if (draft.body.length > MAX_BODY) return again("The text is too long (the limit is " + MAX_BODY + " characters).");
    const before = verify(new Map(all.map(b => [b.name, b.body]))), after = verify(new Map(all.filter(b => b.name !== key).map(b => [b.name, b.body]).concat([[key, draft.body]])));
    if (after && !before) return again(problemText(after));
    if (old && old.title === draft.title && old.format === draft.format && old.body === draft.body) return res.redirect("/admin/blocks/edit/" + encodeURIComponent(key) + "?same=1");
    const rec = Object.assign({}, old || { created: now }, { name: key, title: draft.title, format: draft.format, body: draft.body, updated: now });
    const versions = hist.record("block", old && old.history, old, rec, Date.now()); if (versions.length) rec.history = versions; else delete rec.history;
    writeAll(old ? all.map(x => x === old ? rec : x) : all.concat(rec));
    const a = affected(key); await notify(key, a);
    res.redirect("/admin/blocks/edit/" + encodeURIComponent(key) + "?saved=1&pages=" + a.pages.filter(p => p.status === "published").length + "&posts=" + a.posts.filter(p => postindex.isLive(p)).length);   // only what visitors can see is counted
  });

  admin.get("/delete/:name", (req, res) => {
    const b = get(req.params.name); if (!b) return res.redirect("/admin/blocks/?gone=1");
    const a = affected(b.name), direct = (scan().uses.get(b.name) || []), line = usersLine(a);
    res.send(page("Delete block", `${h1("Delete this block?")}<p><strong>${esc(b.title)}</strong> <code>${esc(tagOf(b.name))}</code></p>
${direct.length ? `<p class="err">It is used by ${esc(plural(direct.length, "place"))}${line ? " (" + esc(line) + " change)" : ""}. They will show nothing where the block was, and the tag stays in their text. Its earlier versions are deleted with it.</p>` : "<p>It is not used anywhere. Its earlier versions are deleted with it.</p>"}
<form method="post" action="/admin/blocks/delete">${hidden(req)}<input type="hidden" name="name" value="${esc(b.name)}"><button class="danger">Yes, delete it</button></form><p><a href="/admin/blocks/edit/${esc(b.name)}">Cancel</a></p>`, { head: UI }));
  });
  admin.post("/delete", verifyCsrf, async (req, res) => {
    const all = readRaw(), b = all.find(x => x.name === String(req.body.name || "").toLowerCase());
    if (b) { const a = affected(b.name); writeAll(all.filter(x => x !== b)); await notify(b.name, a); }
    res.redirect("/admin/blocks/?deleted=1");
  });

  /* ---- earlier versions ---- */
  const screens = hist.screens({ page, h1, esc, hidden });
  const base = b => ({ kind: "block", name: "block", title: b.title, back: { href: "/admin/blocks/", label: "Back to Blocks" }, base: "/admin/blocks/history/" + b.name, restore: "/admin/blocks/history/restore", idField: "name", idValue: b.name,
    keepNote: "It does not change the name used in the tag. Every page that uses the block follows." });
  admin.get("/history/:name", (req, res) => { const b = readRaw().find(x => x.name === String(req.params.name).toLowerCase()); if (!b) return res.redirect("/admin/blocks/?gone=1");
    res.send(screens.list(req, Object.assign(base(b), { versions: hist.clean("block", b.history), msg: req.query.gone ? "That version is no longer in the list." : "" }))); });
  admin.get("/history/:name/:vid", (req, res) => { const b = readRaw().find(x => x.name === String(req.params.name).toLowerCase()); if (!b) return res.redirect("/admin/blocks/?gone=1");
    const e = hist.find("block", b.history, req.params.vid); if (!e) return res.redirect("/admin/blocks/history/" + b.name + "?gone=1");
    res.send(screens.compare(req, Object.assign(base(b), { entry: e, current: b, full: req.query.full === "1" }))); });
  admin.post("/history/restore", verifyCsrf, async (req, res) => {
    const all = readRaw(), old = all.find(x => x.name === String(req.body.name || "").toLowerCase()); if (!old) return res.redirect("/admin/blocks/?gone=1");
    const e = hist.find("block", old.history, req.body.vid); if (!e) return res.redirect("/admin/blocks/history/" + old.name + "?gone=1");
    const f = hist.fieldsOf("block", e), rec = Object.assign({}, old, { title: clean(f.title, 80) || old.title, body: f.body.slice(0, MAX_BODY), format: f.format === "html" ? "html" : "markdown", updated: new Date().toISOString() });
    const bad = verify(new Map(all.map(b => [b.name, b === old ? rec.body : b.body])));
    if (bad && !verify(new Map(all.map(b => [b.name, b.body])))) return res.status(400).send(screens.list(req, Object.assign(base(old), { versions: hist.clean("block", old.history), msg: "That version cannot come back: " + problemText(bad) })));
    const versions = hist.record("block", old.history, old, rec, Date.now()); if (versions.length) rec.history = versions; else delete rec.history;
    writeAll(all.map(x => x === old ? rec : x)); await notify(old.name, affected(old.name));
    res.redirect("/admin/blocks/edit/" + encodeURIComponent(old.name) + "?restored=1");
  });

  return { admin };
};

/* A small "insert a block" control for an editor that has a text box named body (the blog post editor). "" when there are no blocks yet. */
const picker = esc => {
  const l = names(); if (!l.length) return "";
  return `<p class="meta"><label>Reusable block <select id="vp-block-pick">${l.map(b => `<option value="${esc(b.name)}">${esc(b.title)}</option>`).join("")}</select></label> <button type="button" id="vp-block-insert" data-target="body">Insert at the cursor</button> <a href="/admin/blocks/">Manage blocks</a></p><script src="/shared/admin-blocks.js" defer></script>`;
};

module.exports = Object.assign(factory, { FILE, KEY, LIM, MAX_BLOCKS, MAX_BODY, TAG, readRaw, list, names, get, refresh, version, tagsIn, markdown, html, text, preview, affected, closure, scan, verify, picker });

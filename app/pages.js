/* Page creator: build pages in the visual page editor (Admin > Pages) and publish them into any section of the site (Games, 3D Things, Tools and any added in Admin > Sections), or the top level.
   Older Markdown ("text") pages still render; opening one in the editor turns it into an HTML page (the Markdown is kept in the record).
   Pages are saved as real files (SITE_DIR/<section>/<slug>/index.html) so Nginx serves them fast; the source stays in data/pages.json. */
const fs = require("fs"), path = require("path"), crypto = require("crypto"), express = require("express"), multer = require("multer");
const { spawn } = require("child_process");
const { marked } = require("marked"), sanitizeHtml = require("sanitize-html");
const i18n = require("./i18n"), trn = require("./translations"), imgs = require("./imagevariants"), blocks = require("./blocks"), hist = require("./history"), store = require("./store"), UI = require("./ui"), brand = require("./brand"), pf = require("./postfields"), extrasCfg = require("./postextras");

module.exports = ({ page, h1, esc, hidden, verifyCsrf, imagesApi, changed, trash = null }) => {
  const autosave = require("./autosave"), userOf = req => (req.user && req.user.id) || "admin";
  const FILE = "pages.json", SITE = process.env.SITE_DIR || "/var/www/vibepress/site", SITE_URL = (process.env.SITE_URL || "http://localhost").replace(/\/+$/, "");
  // Sections come live from the section list (Admin > Sections), so a section added there can hold pages at once; "root" is the top level of the site.
  const secs = () => Object.assign(Object.fromEntries(brand.sections().map(x => [x.slug, { name: x.title, dir: x.slug }])), { root: { name: "Site (top level, like /about/)", dir: "" } });
  const secOf = p => secs()[p.section] || { name: p.section + " (section removed)", dir: /^[a-z0-9-]{1,40}$/.test(String(p.section)) ? p.section : "" };   // a page whose section was taken out of the list keeps its address
  const firstSection = () => { const l = brand.sections(); return (l.find(x => x.slug === "tools") || l[0] || { slug: "root" }).slug; };   // Tools stays the usual first choice; a site without it uses its first section
  const FIXED = ["shared", "support", "games", "other", "tools", "apps", "blog", "links", "go", "feedback", "get", "uploads", "downloads", "scripts", "signpost", "admin", "backup", "search", "index"];
  const RESERVED = { includes: slug => FIXED.includes(slug) || brand.sections().some(x => x.slug === slug) };   // a top-level page may not take the name of the site's own addresses or of a section
  const all = () => store.read(FILE), clip = (s, n) => String(s || "").trim().slice(0, n);
  const slugify = s => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  const dirOf = p => path.join(SITE, secOf(p).dir, p.slug);
  const urlOf = p => "/" + (secOf(p).dir ? secOf(p).dir + "/" : "") + p.slug + "/";

  const clean = h => sanitizeHtml(h, {
    allowedTags: sanitizeHtml.defaults.allowedTags.concat(["img", "h1", "h2"]),
    allowedAttributes: { a: ["href", "title", "rel"], img: ["src", "alt", "title", "width", "height", "loading"] }, allowedSchemes: ["http", "https", "mailto"],
    transformTags: { a: sanitizeHtml.simpleTransform("a", { rel: "noopener" }), img: sanitizeHtml.simpleTransform("img", { loading: "lazy" }) } });
  const render = md => clean(blocks.markdown(md || ""));                          // reusable blocks ({{block:name}}) are put in here, before cleaning
  const renderAsTyped = md => clean(marked.parse(md || "", { gfm: true }));       // the editor gets the text as written: tags stay tags, so saving never bakes a block into the page
  const shell = (p, inner) => `<!DOCTYPE html>
<html lang="${esc(i18n.effectiveLang(p.lang))}" dir="${i18n.dirOf(i18n.effectiveLang(p.lang))}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)} | ${esc(brand.name)}</title>
<meta name="description" content="${esc(p.description || p.title)}">
<link rel="canonical" href="${esc(SITE_URL + urlOf(p))}">
<meta property="og:type" content="website"><meta property="og:site_name" content="${esc(brand.name)}"><meta property="og:title" content="${esc(p.title)}"><meta property="og:description" content="${esc(p.description || p.title)}"><meta property="og:url" content="${esc(SITE_URL + urlOf(p))}"><meta property="og:image" content="${esc(SITE_URL)}/shared/img/og.jpg"><meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="/shared/tds.css">
<style>.post{max-width:44rem}.post img{max-width:100%;height:auto;border-radius:1rem}.post pre{overflow-x:auto;background:var(--card);padding:1rem;border-radius:1rem}.post code{background:var(--card);padding:.1rem .35rem;border-radius:.4rem}</style>
</head>
<body>
<a class="tds-skip" href="#main">Skip to main content</a>
<div id="tds-header"></div>
<main id="main" tabindex="-1">
${inner}
</main>
<div id="tds-footer"></div>
<script src="/shared/tds.js"></script>
</body>
</html>
`;
  const inject = h => {                                        // adds the site header, footer and theme to a pasted page
    if (!/tds\.css/.test(h)) h = /<\/head>/i.test(h) ? h.replace(/<\/head>/i, () => '<link rel="stylesheet" href="/shared/tds.css">\n</head>') : '<link rel="stylesheet" href="/shared/tds.css">\n' + h;
    if (!/id=["']tds-header["']/.test(h)) h = /<body[^>]*>/i.test(h) ? h.replace(/<body[^>]*>/i, m => m + '\n<div id="tds-header"></div>') : '<div id="tds-header"></div>\n' + h;
    if (!/tds\.js/.test(h)) { const tail = '<div id="tds-footer"></div>\n<script src="/shared/tds.js"></script>\n'; h = /<\/body>/i.test(h) ? h.replace(/<\/body>/i, () => tail + "</body>") : h + tail; }
    return h;
  };
  // useBlocks: true for the published file (reusable blocks are put in); false for the visual editor, which must get the page as it was written
  const htmlOf = (p, useBlocks = true) => {
    if (p.kind === "text") return shell(p, `<article class="post"><h1 class="bubble" style="font-size:clamp(2.2rem,8vw,4rem);margin:.5rem 0">${esc(p.title)}</h1>${(useBlocks ? render : renderAsTyped)(p.content)}</article>`);
    const src = useBlocks ? blocks.html(p.content) : p.content, full = /<html[\s>]|<body[\s>]/i.test(src);
    if (!full) return p.wrap ? shell(p, src) : src;
    return p.wrap ? inject(src) : src;
  };
  /* the published file only (the stored text stays as the author wrote it): the page's own language on <html>, and hreflang links to its translations in <head> */
  const finish = (p, html) => {
    const L = i18n.normalize(p.lang);
    if (L) html = html.replace(/<html\b([^>]*)>/i, (m, a) => "<html" + a.replace(/\s(?:lang|dir)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "") + ` lang="${L}" dir="${i18n.dirOf(L)}">`);
    html = html.replace(/<link\b[^>]*\sdata-vp-alt[^>]*>/gi, "");
    const tags = trn.hreflangTags({ kind: "page", id: p.id, tgroup: p.tgroup, lang: p.lang, url: urlOf(p), title: p.title }, SITE_URL);
    if (tags && /<\/head>/i.test(html)) html = html.replace(/<\/head>/i, m => tags + m);
    return seoFinish(p, html);
  };
  /* 0.28.0: search and sharing fields, breadcrumb data (always) and the visible breadcrumb line (when the owner switched it on) go into the PUBLISHED file only.
     Every tag put in here carries data-vp-seo, so a rebuild removes the old ones first and the stored page stays exactly as written. */
  const MARK = t => t.replace(/<(meta|link|script|style|nav)\b/g, "<$1 data-vp-seo");
  const seoFinish = (p, html) => {
    const SET = n => new Set(n.split(" "));
    { const rs = [], noClose = new Set();                            // take out what an earlier build put in (found by the data-vp-seo marker)
      for (const t of pf.findTags(html, SET("meta link script style nav"))) {
        if (!/\sdata-vp-seo[\s>=\/]/.test(t.low)) continue;
        if (t.name === "meta" || t.name === "link") { rs.push({ start: t.start, end: t.end }); continue; }
        if (noClose.has(t.name)) continue; const e = pf.closeOf(html, t); if (e === -1) noClose.add(t.name); else rs.push({ start: t.start, end: e });
      }
      html = pf.cutRanges(html, rs); }
    const L = i18n.effectiveLang(p.lang), T = i18n.translator(L), s = pf.pick(p, SITE_URL), own = SITE_URL + urlOf(p);
    const items = [{ name: T("Home"), path: "/", url: SITE_URL + "/" }]; if (secOf(p).dir) items.push({ name: secOf(p).name, path: "/" + secOf(p).dir + "/", url: SITE_URL + "/" + secOf(p).dir + "/" }); items.push({ name: p.title, path: urlOf(p), url: own });
    let head = pf.ldTag(pf.crumbLd(items));
    const A = pf.escAttr;                                           // only the fields that were set are written; everything else in the page stays as its author wrote it
    const dropMeta = [], dropLink = []; let newTitle = null;
    if (s.seoTitle) { newTitle = "<title>" + esc(s.seoTitle) + " | " + esc(brand.name) + "</title>"; dropMeta.push(/property\s*=\s*["']?og:title["']?/); head += `<meta property="og:title" content="${A(s.seoTitle)}">`; }
    if (s.seoDesc) { dropMeta.push(/name\s*=\s*["']?description["']?/, /property\s*=\s*["']?og:description["']?/); head += `<meta name="description" content="${A(s.seoDesc)}"><meta property="og:description" content="${A(s.seoDesc)}">`; }
    if (s.canonical) { dropLink.push(/rel\s*=\s*["']?canonical["']?/); dropMeta.push(/property\s*=\s*["']?og:url["']?/); head += `<link rel="canonical" href="${A(s.canonical)}"><meta property="og:url" content="${A(s.canonical)}">`; }
    if (s.ogImage) { dropMeta.push(/property\s*=\s*["']?og:image["']?/); head += `<meta property="og:image" content="${A(SITE_URL + s.ogImage)}">`; }
    if (s.noindex) { dropMeta.push(/name\s*=\s*["']?robots["']?/); head += '<meta name="robots" content="noindex,follow">'; }
    if (dropMeta.length || dropLink.length || newTitle) {
      const rs = []; let titleDone = false;
      for (const t of pf.findTags(html, SET("meta link title"))) {
        if (t.name === "meta" && dropMeta.some(re => re.test(t.low))) rs.push({ start: t.start, end: t.end });
        else if (t.name === "link" && dropLink.some(re => re.test(t.low))) rs.push({ start: t.start, end: t.end });
        else if (t.name === "title" && newTitle && !titleDone) { titleDone = true; const e = pf.closeOf(html, t); if (e !== -1) rs.push({ start: t.start, end: e, put: newTitle }); }
      }
      html = pf.cutRanges(html, rs);
    }
    if (extrasCfg.read().breadcrumbs) {
      const m = pf.findTags(html, SET("main"))[0];
      if (m) { html = html.slice(0, m.end) + MARK(pf.crumbHtml(items, T, esc)) + html.slice(m.end);
        head += '<style>.crumbs ol{display:flex;flex-wrap:wrap;gap:.2rem .5rem;list-style:none;margin:.2rem 0 1rem;padding:0;font-size:.95rem}.crumbs li+li::before{content:"\\203a";margin-right:.5rem;opacity:.7}.crumbs a{color:inherit}</style>'; }
    }
    return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, m => MARK(head) + m) : html;
  };
  const writeFiles = p => {
    const d = dirOf(p); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "index.html"), imgs.enhance(finish(p, htmlOf(p)), p.kind === "text" ? { picture: true, dimensions: true } : {}));   // sizes (srcset) are added to the published file only; the stored text stays clean
    fs.writeFileSync(path.join(d, "meta.json"), JSON.stringify({ icon: p.icon || "", description: p.description || "" }));
  };
  const removeFiles = p => fs.rmSync(dirOf(p), { recursive: true, force: true });
  // a translation was added, moved, unpublished or deleted: every other published page of the group gets its hreflang links written again
  const rewriteGroup = (group, exceptId) => { let n = 0; if (!trn.GROUP_OK.test(group || "")) return 0;
    for (const x of all()) if (x.tgroup === group && x.id !== exceptId && x.status === "published") { try { writeFiles(x); n++; } catch { /* one page that cannot be written must not stop the others */ } } return n; };
  const rebuild = () => new Promise(ok => {                     // refresh the Games / 3D Things / Tools listings
    const done = () => { try { if (changed) changed(); } catch { /* a listener must never break a save */ } ok(); };   // the JSON API refreshes its files
    const s = path.join(SITE, "scripts", "build-index.js"); if (!fs.existsSync(s)) return done();
    const c = spawn(process.execPath, [s, SITE], { stdio: "ignore" }); c.on("close", done); c.on("error", done);
  });

  const admin = express.Router();
  const STARTER = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>New page</title>
<link rel="stylesheet" href="/shared/tds.css">
</head>
<body>
<a class="tds-skip" href="#main">Skip to main content</a>
<div id="tds-header"></div>
<main id="main" tabindex="-1">
<h1>Page title</h1>
<p>Start typing here. Use the toolbar above for headings, lists, links, images and tables.</p>
</main>
<div id="tds-footer"></div>
<script src="/shared/tds.js"></script>
</body>
</html>
`;
  const titleOf = html => { const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html); return m ? m[1].trim() : null; };
  const syncTitle = (html, p, old) => {                        // keeps the browser-tab title in step with the Title box, but only when the person has not written their own
    const cur = titleOf(html); if (cur === null) return html;
    const mine = [ "", "New page", old && old.title, old && old.title + " | " + brand.name ].filter(x => x !== null && x !== undefined);
    return mine.includes(cur) ? html.replace(/<title[^>]*>[\s\S]*?<\/title>/i, () => "<title>" + esc(p.title) + " | " + esc(brand.name) + "</title>") : html;
  };
  const editorShell = (req, id) => { const L = i18n.adminLang(req.user), html = editorHtml(req, id, L); return L === "en" ? html : i18n.finishAdmin(html, L); };
  const editorHtml = (req, id, L) => `<!DOCTYPE html>
<html lang="${esc(L)}" dir="${i18n.dirOf(L)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="robots" content="noindex,nofollow">
<title>${id ? "Edit page" : "New page"} | ${esc(brand.name)}</title><link rel="stylesheet" href="/shared/page-editor.css"></head>
<body><a class="tds-skip" href="#main">Skip to main content</a><form id="pe-csrf" hidden>${hidden(req)}</form>
<main id="main" tabindex="-1"><h1 class="vh">${id ? "Edit page" : "New page"}</h1>
<div id="pe-app" data-api="/admin/pages/api" data-id="${esc(id || "")}" data-back="/admin/pages/"></div></main>
<noscript><p style="padding:1rem">The page editor needs JavaScript. <a href="/admin/pages/">Back to Pages</a></p></noscript>
<script src="/shared/page-editor.js"></script><script src="/shared/page-editor-boot.js"></script></body></html>`;
  const metaOf = p => ({ id: p.id || "", section: p.section, title: p.title || "", slug: p.slug || "", description: p.description || "", icon: p.icon || "", status: p.status === "draft" ? "draft" : "published", wrap: p.wrap !== false, kind: p.kind || "html", path: p.id ? urlOf(p) : "" });
  const sectionList = () => Object.entries(secs()).map(([k, x]) => ({ key: k, name: x.name }));

  const langRow = (req, p) => {                                    // language and "translation of" for one page (0.22.0)
    const cfg = i18n.config(); if (cfg.list.length < 2 && !p.lang && !p.tgroup) return "";
    const cur = i18n.normalize(p.lang) || cfg.default, codes = cfg.list.map(l => l.code); if (!codes.includes(cur)) codes.push(cur);
    const mates = p.tgroup ? all().filter(x => x.tgroup === p.tgroup && x.id !== p.id) : [];
    const others = all().filter(x => x.id !== p.id).slice(0, 300).map(x => `<option value="${esc(x.id)}">${esc(x.title)} [${esc(i18n.effectiveLang(x.lang))}]</option>`).join("");
    return `<details class="meta"><summary>Language: ${esc(i18n.info(cur).native)}${mates.length ? " &#8596; " + mates.map(x => esc(i18n.effectiveLang(x.lang))).join(", ") : ""}</summary><form class="inline" method="post" action="/admin/pages/language">${hidden(req)}<input type="hidden" name="id" value="${esc(p.id)}"><label>Language<select name="lang">${codes.map(c => `<option value="${esc(c)}"${c === cur ? " selected" : ""}>${esc(i18n.info(c).native)} (${esc(c)})</option>`).join("")}</select></label> <label>Translation of<select name="translation_of"><option value="">(leave as it is)</option><option value="-">Not a translation of anything</option>${others}</select></label> <button>Save language</button></form></details>`;
  };
  const seoRow = (req, p) => {                                       // search and sharing fields for one page (0.28.0)
    const s = pf.pick(p, SITE_URL), list = store.read("uploads.json", []).filter(u => u && /^[0-9a-f]{16}\.(jpg|png|webp|gif)$/.test(String(u.name))).slice(-300).reverse(), have = new Set(list.map(u => "/uploads/" + u.name));
    const opts = `<option value="">(none: the site's picture is used)</option>` + (s.ogImage && !have.has(s.ogImage) ? `<option value="${esc(s.ogImage)}" selected>${esc(s.ogImage)}</option>` : "") + list.map(u => `<option value="/uploads/${esc(u.name)}"${"/uploads/" + u.name === s.ogImage ? " selected" : ""}>${esc(u.alt || u.name)}</option>`).join("");
    return `<details class="meta"><summary>Search and sharing${s.noindex ? " (hidden from search)" : Object.keys(s).length ? " (set)" : ""}</summary><form class="inline" method="post" action="/admin/pages/seo" style="display:grid;gap:.4rem;max-width:40rem">${hidden(req)}<input type="hidden" name="id" value="${esc(p.id)}">
<label>Search title <input name="seoTitle" maxlength="70" value="${esc(s.seoTitle || "")}" placeholder="Empty: the page title"></label>
<label>Search description <textarea name="seoDesc" rows="2" maxlength="200">${esc(s.seoDesc || "")}</textarea></label>
<label>Sharing picture <select name="ogImage">${opts}</select></label>
<label>Canonical address <input name="canonical" maxlength="300" value="${esc(s.canonical || "")}" placeholder="Empty: this page's own address"></label>
<label><input type="checkbox" name="noindex" value="1" style="width:auto"${s.noindex ? " checked" : ""}> Ask search engines not to list this page (left out of the sitemap and site search)</label>
<button>Save search and sharing</button></form></details>`;
  };
  admin.get("/", (req, res) => res.send(page("Pages", `${h1("Pages")}<p><a class="btn" style="--c:var(--blue)" href="/admin/pages/new">New page</a> <a href="/admin/blocks/">Reusable blocks</a> <a href="/admin/">&larr; Dashboard</a></p>${all().map(p =>
    `<div class="row"><strong>${esc(p.title)}</strong><span class="meta">${esc(secOf(p).name)} | ${p.kind === "html" ? "HTML" : "Text (Markdown)"} | ${p.status}</span>${p.status === "published" ? `<a href="${esc(urlOf(p))}">View</a>` : ""}${langRow(req, p)}${seoRow(req, p)}<a href="/admin/pages/edit/${p.id}">Edit</a><a href="/admin/pages/history/${p.id}">History${Array.isArray(p.history) && p.history.length ? " (" + p.history.length + ")" : ""}</a><a href="/admin/pages/delete/${p.id}">Delete</a></div>`).join("") || '<p class="note">No pages yet.</p>'}
<form class="inline" method="post" action="/admin/pages/rebuild">${hidden(req)}<button>Rebuild all pages</button></form> <span class="meta">Use this after restoring a data backup.</span>`, { head: UI })));
  admin.get("/new", (req, res) => res.send(editorShell(req, "")));
  admin.get("/edit/:id", (req, res) => { const p = all().find(x => x.id === req.params.id); p ? res.send(editorShell(req, p.id)) : res.redirect("/admin/pages/"); });
  admin.get("/delete/:id", (req, res) => { const p = all().find(x => x.id === req.params.id); if (!p) return res.redirect("/admin/pages/");
    res.send(page("Delete page", `${h1("Delete this page?")}<p>${esc(p.title)} (${esc(urlOf(p))})</p>${trash ? `<p class="note">It goes to the <a href="/admin/trash/">Trash</a> for ${trash.days()} day${trash.days() === 1 ? "" : "s"}. It is taken off the site now and can be restored from there.</p>` : ""}<form method="post" action="/admin/pages/delete">${hidden(req)}<input type="hidden" name="id" value="${p.id}"><button class="danger">${trash ? "Move it to the Trash" : "Yes, delete it"}</button></form><p><a href="/admin/pages/">Cancel</a></p>`, { head: UI })); });
  admin.post("/delete", verifyCsrf, async (req, res) => {
    const list = all(), p = list.find(x => x.id === String(req.body.id || ""));
    if (p) {
      if (trash) trash.put("page", p.id, p.title, { by: req.user && req.user.id }, dir => fs.writeFileSync(path.join(dir, "record.json"), JSON.stringify(p), { mode: 0o600 }));   // 0.26.0: the whole record (text and history) is kept; the published files are made again on restore
      removeFiles(p); store.write(FILE, list.filter(x => x !== p)); if (p.tgroup) rewriteGroup(p.tgroup, p.id); autosave.clear(userOf(req), "page", p.id); await rebuild();
    }
    res.redirect("/admin/pages/");
  });
  admin.post("/rebuild", verifyCsrf, async (req, res) => { all().filter(p => p.status === "published").forEach(writeFiles); await rebuild(); res.redirect("/admin/pages/"); });
  admin.post("/seo", verifyCsrf, async (req, res) => {
    const list = all(), old = list.find(x => x.id === String(req.body.id || "")); if (!old) return res.redirect("/admin/pages/");
    const r = pf.clean(req.body, SITE_URL);
    if (r.error) return res.status(400).send(page("Search and sharing", `${h1("Search and sharing")}<p class="err">${esc(r.error)}</p><p><a href="/admin/pages/">Back to Pages</a></p>`, { head: UI }));
    const p = Object.assign({}, old, { updated: new Date().toISOString() }); for (const k of pf.SEO_FIELDS) delete p[k]; Object.assign(p, r.value);
    const versions = hist.record("page", old.history, old, p, Date.now()); if (versions.length) p.history = versions; else delete p.history;
    if (p.status === "published") writeFiles(p);
    store.write(FILE, list.map(x => x === old ? p : x)); await rebuild();
    res.redirect("/admin/pages/");
  });
  admin.post("/language", verifyCsrf, async (req, res) => {
    const list = all(), old = list.find(x => x.id === String(req.body.id || "")); if (!old) return res.redirect("/admin/pages/");
    const cfg = i18n.config(), want = i18n.normalize(req.body.lang), keep = i18n.normalize(old.lang), bad = m => res.status(400).send(page("Language", `${h1("Language")}<p class="err">${esc(m)}</p><p><a href="/admin/pages/">Back to Pages</a></p>`, { head: UI }));
    if (!want) return bad("Choose a language."); if (!cfg.list.some(l => l.code === want) && want !== keep) return bad("That is not one of the site's languages. Add it in Admin > Languages first.");
    const p = Object.assign({}, old, { lang: want }), of = String(req.body.translation_of || ""), oldGroup = old.tgroup; let other = null;
    if (of === "-") delete p.tgroup;
    else if (of) {
      other = list.find(x => x.id === of); if (!other || other.id === old.id) return bad("The page you chose to link to was not found.");
      if (i18n.effectiveLang(other.lang) === want) return bad("That page is also in " + i18n.info(want).native + ". A translation must be in a different language.");
      p.tgroup = other.tgroup || trn.newGroup();
    }
    const clash = p.tgroup && list.find(x => x.tgroup === p.tgroup && x.id !== old.id && i18n.effectiveLang(x.lang) === want);
    if (clash) return bad("Another translation in this group (" + clash.title + ") is already in " + i18n.info(want).native + ".");
    store.write(FILE, list.map(x => x === old ? p : (other && x === other && !x.tgroup ? Object.assign({}, x, { tgroup: p.tgroup }) : x)));
    if (p.status === "published") writeFiles(p);
    if (p.tgroup) rewriteGroup(p.tgroup, p.id); if (oldGroup && oldGroup !== p.tgroup) rewriteGroup(oldGroup, p.id);
    await rebuild(); res.redirect("/admin/pages/");
  });
  // ---- JSON routes used by the visual editor (signed-in admin only; the token travels in the request body like every other admin form)
  const jerr = (res, code, msg) => res.status(code).json({ ok: false, error: msg });
  const autoOffer = (req, id, updated, html, title) => {              // a private recovery copy that is newer than the saved page and different from it
    const a = autosave.read(userOf(req), "page", id || "new"); if (!a || typeof a.html !== "string" || (a.html === html && String(a.title || "") === String(title || ""))) return null;
    if (updated && a.savedAt <= Date.parse(updated)) return null; return { savedAt: a.savedAt, html: a.html, title: String(a.title || "") };
  };
  admin.get("/api/new", (req, res) => res.json({ ok: true, page: { ...metaOf({ section: firstSection(), status: "published", wrap: true, kind: "html" }), html: STARTER }, autosave: autoOffer(req, "", "", STARTER, ""), sections: sectionList(), blocks: blocks.names(), uploads: !!imagesApi }));
  admin.post("/api/autosave", express.json({ limit: "6mb" }), verifyCsrf, (req, res) => {   // the editor sends its text every half minute; never published, never in History
    const b = req.body || {}, old = b.id ? all().find(x => x.id === String(b.id)) : null;
    if (b.id && !old) return jerr(res, 404, "That page no longer exists.");
    const ok = autosave.save(userOf(req), "page", old ? old.id : "new", { html: String(b.html || "").slice(0, 2000000), title: clip(b.title, 100), base: String(b.base || "").slice(0, 40) });
    res.status(ok ? 200 : 413).json({ ok, at: Date.now() });
  });
  admin.get("/api/page/:id", (req, res) => {
    const p = all().find(x => x.id === req.params.id); if (!p) return jerr(res, 404, "That page no longer exists.");
    res.json({ ok: true, page: { ...metaOf(p), base: p.updated || "", html: htmlOf(p, false) }, autosave: autoOffer(req, p.id, p.updated, htmlOf(p, false), p.title), sections: sectionList(), blocks: blocks.names(), uploads: !!imagesApi });
  });
  admin.post("/api/save", express.json({ limit: "6mb" }), verifyCsrf, async (req, res) => {
    const b = req.body || {}, list = all(), old = list.find(x => x.id === String(b.id || "")), now = new Date().toISOString();
    if (b.id && !old) return jerr(res, 404, "That page no longer exists. Copy your work, then reload.");
    if (old && b.base && old.updated && String(old.updated) !== String(b.base)) {   // 0.26.0: someone saved this page after the editor was opened
      res.locals.audit = { detail: "save refused: the page changed after the editor was opened" };
      return res.status(409).json({ ok: false, conflict: true, updated: old.updated, error: `This page was saved at ${new Date(old.updated).toISOString().slice(0, 16).replace("T", " ")} UTC, after you opened it. Your work is still in the editor and has not been saved. Press Save again to replace their version (it stays in History), or copy what you need first.` });
    }
    const p = { id: old ? old.id : crypto.randomBytes(5).toString("hex"), section: secs()[b.section] ? b.section : firstSection(), title: clip(b.title, 100), slug: slugify(b.slug || b.title),
      description: clip(b.description, 200), icon: clip(b.icon, 8), kind: "html", wrap: b.wrap !== false && b.wrap !== "0", status: b.status === "draft" ? "draft" : "published",
      content: String(b.html || "").slice(0, 2000000), created: old ? old.created : now, updated: now };
    if (old && old.lang) p.lang = old.lang; else if (!old && i18n.config().list.length > 1) p.lang = i18n.defaultLang();   // a new page starts in the site's default language when the site has several
    if (old && old.tgroup) p.tgroup = old.tgroup;
    if (old) Object.assign(p, pf.pick(old, SITE_URL));                // 0.28.0: the search and sharing fields are not in the visual editor, so a save keeps them
    if (old && old.kind === "text") p.markdown = old.content;        // keep the original Markdown when a text page becomes an HTML page
    else if (old && old.markdown) p.markdown = old.markdown;
    if (!p.title || !p.content.trim()) return jerr(res, 400, "A title and some content are required.");
    if (!p.slug) return jerr(res, 400, "Please use letters or numbers in the title or web address name.");
    p.content = syncTitle(p.content, p, old);
    if (p.section === "root" && RESERVED.includes(p.slug)) return jerr(res, 400, "That top-level name is reserved by the site. Choose another.");
    if (list.some(x => x.id !== p.id && x.section === p.section && x.slug === p.slug)) return jerr(res, 400, "Another page already uses that address.");
    if (fs.existsSync(dirOf(p)) && !(old && dirOf(old) === dirOf(p))) return jerr(res, 400, "Something already exists at that address on the site. Choose another name.");
    const versions = hist.record("page", old && old.history, old, p, Date.now());     // the text this save replaces goes into the page's history (same record)
    if (versions.length) p.history = versions;
    if (old && fs.existsSync(dirOf(old))) removeFiles(old);
    if (p.status === "published") writeFiles(p);
    store.write(FILE, old ? list.map(x => x === old ? p : x) : list.concat(p));
    if (p.tgroup) rewriteGroup(p.tgroup, p.id);                       // its translations point at its new address, status or title
    await rebuild();
    autosave.clear(userOf(req), "page", old ? old.id : "new");
    res.json({ ok: true, id: p.id, path: urlOf(p), title: p.title, published: p.status === "published", updated: p.updated });
  });
  // ---- earlier versions (Admin > Pages > History)
  const screens = hist.screens({ page, h1, esc, hidden });
  const pageHist = id => { const p = all().find(x => x.id === String(id)); return p ? { p, versions: hist.clean("page", p.history) } : null; };
  const histBase = p => ({ kind: "page", name: "page", title: p.title, back: { href: "/admin/pages/", label: "Back to Pages" }, base: "/admin/pages/history/" + p.id, restore: "/admin/pages/history/restore", idField: "id", idValue: p.id });
  admin.get("/history/:id", (req, res) => { const h = pageHist(req.params.id); if (!h) return res.redirect("/admin/pages/");
    res.send(screens.list(req, Object.assign(histBase(h.p), { versions: h.versions, msg: req.query.restored ? "Restored. The text it replaced is the newest version below." : req.query.gone ? "That version is no longer in the list." : "" }))); });
  admin.get("/history/:id/:vid", (req, res) => { const h = pageHist(req.params.id); if (!h) return res.redirect("/admin/pages/");
    const e = hist.find("page", h.p.history, req.params.vid); if (!e) return res.redirect("/admin/pages/history/" + h.p.id + "?gone=1");
    res.send(screens.compare(req, Object.assign(histBase(h.p), { entry: e, current: h.p, full: req.query.full === "1" }))); });
  admin.post("/history/restore", verifyCsrf, async (req, res) => {
    const list = all(), old = list.find(x => x.id === String(req.body.id || "")); if (!old) return res.redirect("/admin/pages/");
    const e = hist.find("page", old.history, req.body.vid); if (!e) return res.redirect("/admin/pages/history/" + old.id + "?gone=1");
    const f = hist.fieldsOf("page", e), p = Object.assign({}, old, { title: f.title, content: f.content, kind: f.kind === "text" ? "text" : "html", updated: new Date().toISOString() });   // address, section, status and wrap stay
    const ex = hist.extrasOf("page", e); if (ex) { for (const k of pf.SEO_FIELDS) delete p[k]; Object.assign(p, ex); }   // a version saved since 0.28.0 also brings back its search and sharing details
    const versions = hist.record("page", old.history, old, p, Date.now()); if (versions.length) p.history = versions; else delete p.history;
    if (p.status === "published") writeFiles(p);
    store.write(FILE, list.map(x => x === old ? p : x)); await rebuild();
    res.redirect("/admin/pages/history/" + p.id + "?restored=1");
  });
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1048576, files: 1 } });
  admin.post("/api/upload", (req, res, next) => upload.single("image")(req, res, err => err ? jerr(res, 400, err.code === "LIMIT_FILE_SIZE" ? "That image is over 8 MB." : "Upload failed.") : next()), verifyCsrf, async (req, res) => {
    if (!imagesApi) return jerr(res, 501, "Image upload is not available here.");
    try { const r = await imagesApi.saveImage(req.file && req.file.buffer, ""); res.json({ ok: true, url: r.url }); }
    catch (e) { jerr(res, 400, e.code === "read" ? "That image could not be read." : "Please choose a JPG, PNG, WebP or GIF image."); }
  });
  const ensure = async p => {                                   // used by the footer builder to create the policy pages
    const list = all(), now = new Date().toISOString();
    if (list.some(x => x.section === p.section && x.slug === p.slug)) return "exists";
    const rec = { id: crypto.randomBytes(5).toString("hex"), section: p.section, title: p.title, slug: p.slug, description: p.description || "", icon: "", kind: "text", wrap: true, status: "published", content: p.content, created: now, updated: now };
    if (fs.existsSync(dirOf(rec))) return "blocked";
    writeFiles(rec); store.write(FILE, list.concat(rec)); await rebuild(); return "created";
  };
  const rebuildAll = async () => { all().filter(p => p.status === "published").forEach(writeFiles); await rebuild(); };
  // A reusable block changed: write again only the published pages that use it (directly or through another block). Returns how many.
  const rebuildUsing = async names => {
    const ids = new Set(blocks.affected(names).pages.map(p => p.id)), hit = all().filter(p => p.status === "published" && ids.has(p.id));
    for (const p of hit) { try { writeFiles(p); } catch { /* one page that cannot be written must not stop the others */ } }
    if (hit.length) await rebuild(); return hit.length;
  };   // after a rename, so page titles carry the new site name
  // Add-only import used by Admin > Content (content bundles). Never replaces a page, and never writes over a folder that already exists on the site.
  const sha = o => require("crypto").createHash("sha256").update(JSON.stringify(o)).digest("hex");
  const hashOf = p => sha([p.title, p.content, p.kind, p.status, p.section, p.slug]);
  const importer = {
    max: 60, get sections() { return secs(); }, url: p => urlOf(p), titleOf: (slug, section) => { const x = all().find(y => y.section === section && y.slug === slug); return x ? x.title : null; }, refresh: () => rebuild(),
    exists: (slug, section) => all().some(x => x.section === section && x.slug === slug) || (secs()[section] && RESERVED.includes(slug) && section === "root") || (secs()[section] && fs.existsSync(dirOf({ section, slug }))),
    async add(it) {
      const now = new Date().toISOString(), list = all();
      if (!secs()[it.section]) return { ok: false, error: "That section does not exist." };
      const rec = { id: crypto.randomBytes(5).toString("hex"), section: it.section, title: clip(it.title, 100), slug: String(it.slug), description: clip(it.description, 200), icon: clip(it.icon, 8), kind: it.kind === "text" ? "text" : "html", wrap: true, status: it.status === "published" ? "published" : "draft", content: String(it.content || "").slice(0, 2000000), created: now, updated: now };
      Object.assign(rec, pf.pick({ seoTitle: it.seoTitle, seoDesc: it.seoDesc, ogImage: it.ogImage, canonical: it.canonical, noindex: it.noindex }, SITE_URL));   // invalid values are left out
      if (!rec.title || !rec.content.trim()) return { ok: false, error: "A title and some content are required." };
      if (!/^[a-z0-9-]{1,60}$/.test(rec.slug)) return { ok: false, error: "That is not a usable address name." };
      if (rec.section === "root" && RESERVED.includes(rec.slug)) return { ok: false, error: "That top-level name is reserved by the site." };
      if (list.some(x => x.section === rec.section && x.slug === rec.slug)) return { ok: false, error: "Another page already uses that address." };
      if (fs.existsSync(dirOf(rec))) return { ok: false, error: "Something already exists at that address on the site." };
      if (rec.status === "published") writeFiles(rec);
      store.write(FILE, list.concat(rec)); if (!it.defer) await rebuild();   // defer: the WordPress import refreshes the listings once at the end
      return { ok: true, ref: rec.id, hash: hashOf(rec), url: urlOf(rec) };
    },
    async remove(ref, hash) {
      const list = all(), p = list.find(x => x.id === ref); if (!p) return "missing"; if (hashOf(p) !== hash) return "changed";
      for (const f of ["index.html", "meta.json"]) { try { fs.unlinkSync(path.join(dirOf(p), f)); } catch { /* not there */ } }
      try { fs.rmdirSync(dirOf(p)); } catch { /* something else is in the folder: leave it */ }
      store.write(FILE, list.filter(x => x !== p)); await rebuild(); return "removed";
    }
  };
  if (trash) trash.register("page", {
    async restore(e, dir) {
      let p; try { p = JSON.parse(fs.readFileSync(path.join(dir, "record.json"), "utf8")); } catch { p = null; }
      if (!p || !p.id || !p.slug) return { ok: false, message: "The saved copy of this page is missing, so it cannot be restored." };
      const list = all();
      if (list.some(x => x.id === p.id)) return { ok: false, message: "This page is already on the site." };
      if (list.some(x => x.section === p.section && x.slug === p.slug) || (p.section === "root" && RESERVED.includes(p.slug)) || fs.existsSync(dirOf(p))) return { ok: false, message: `Something else now uses the address ${urlOf(p)}. Change or delete that first, then restore this page.` };
      store.write(FILE, list.concat(p));
      if (p.status === "published") writeFiles(p);
      if (p.tgroup) rewriteGroup(p.tgroup, p.id);
      await rebuild(); return { ok: true };
    }
  });
  const stampLang = code => { const list = all(); let n = 0; const next = list.map(x => { if (x.lang) return x; n++; return Object.assign({}, x, { lang: code }); }); if (n) store.write(FILE, next); return n; };   // Admin > Languages: "mark pages that have no language as ..."
  return { admin, ensure, rebuildAll, rebuildUsing, importer, stampLang, rewriteGroup };
};

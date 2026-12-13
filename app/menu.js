/* Admin > Menu: edit the top menu (header links) without touching brand.json by hand. */
const express = require("express"), fs = require("fs"), path = require("path");
const store = require("./store"), UI = require("./ui"), brandfile = require("./brandfile"), BC = require("./brandcheck");

module.exports = ({ page, h1, esc, hidden, verifyCsrf }) => {
  const SITE = process.env.SITE_DIR || "/var/www/vibepress/site";
  const MAX = BC.NAV.TOP, DEPTH = BC.NAV.DEPTH, TOTAL = BC.NAV.TOTAL;
  const secs = () => require("./brand").sections().map(s => ({ label: s.title, href: "/" + s.slug + "/" }));   // every section, including the ones the owner added
  const defaults = () => secs().concat([{ label: "Apps", href: "/apps/" }, { label: "Blog", href: "/blog/" }, { label: "Links", href: "/links/" }]);
  const choices = () => {                                  // pages that can be added with one click
    const c = [["Home", "/"]].concat(secs().map(x => [x.label, x.href]), [["Apps", "/apps/"], ["Blog", "/blog/"], ["Links", "/links/"], ["Feedback", "/feedback/"]]);
    try { require("./categories").list().slice(0, 30).forEach(k => c.push(["Blog: " + k.title, "/blog/category/" + k.slug])); } catch { /* no categories yet */ }
    if (fs.existsSync(path.join(SITE, "support", "index.html"))) c.push(["Support", "/support/"]);
    store.read("pages.json").filter(p => p.status === "published").forEach(p => c.push([p.title, "/" + (p.section === "root" ? "" : p.section + "/") + p.slug + "/"]));
    try { require("./plugins/registry").list().filter(p => p.enabled).forEach(p => p.pages.forEach(g => c.push([g.title, g.url]))); } catch { /* plugins not set up yet */ }
    return c;
  };
  /* the saved menu as the editor shows it: label, href and, where a link has links under it, children (every level) */
  const shape = (n, d) => (Array.isArray(n) ? n : []).filter(l => l && typeof l === "object").map(l => { const o = { label: String(l.label || ""), href: String(l.href || "") }, c = d < DEPTH ? shape(l.children, d + 1) : []; if (c.length) o.children = c; return o; });
  const current = () => { const n = brandfile.read().nav; return Array.isArray(n) ? shape(n, 1) : defaults(); };

  const view = (req, msg, ok, items) => page("Menu", `${h1("Menu")}<p><a href="/admin/">&larr; Dashboard</a></p>
${msg ? `<p class="err">${esc(msg)}</p>` : ""}${ok ? '<p class="note" style="margin-top:0">Saved. Your site menu is updated (hard-refresh the site if you do not see it).</p>' : ""}
<p class="meta">This is the top menu of your site. Add a page, rename or re-order links, and remove the ones you do not want. Up to ${MAX} links along the top. To make a drop-down, press <strong>&rarr;</strong> on a link to put it under the link above it (up to ${DEPTH} levels, ${TOTAL} links in all). A link that only opens a drop-down can have an empty address. A signed-in Dashboard link is added automatically for you.</p>
<form class="wide" method="post" action="/admin/menu/save" id="menuform">${hidden(req)}
<ul id="mlist" class="mlist" data-items="${esc(JSON.stringify(items || current()))}" data-max="${MAX}" data-depth="${DEPTH}" data-total="${TOTAL}"></ul>
<input type="hidden" name="nav" id="mnav" value="">
<noscript><p class="err">This page needs JavaScript to edit the menu.</p></noscript>
<div class="row" style="border:0"><select id="mpick" aria-label="Page to add">${choices().map(([t, h]) => `<option value="${esc(h)}">${esc(t)} (${esc(h)})</option>`).join("")}</select>
<button type="button" id="madd">+ Add this page</button><button type="button" id="mblank">+ Add a custom link</button></div>
<p class="meta">A custom link can be a page on your site like <code>/about/</code> or a full address like <code>https://example.com</code>.</p>
<button>Save menu</button></form>
<form class="inline" method="post" action="/admin/menu/reset" style="margin-top:1.2rem">${hidden(req)}<button class="danger" data-confirm="Put the menu back to the standard links?">Reset to standard menu</button></form>
<style>.mlist,.mlist ul{list-style:none;padding:0;margin:0;display:grid;gap:.6rem}.mlist{margin:1rem 0}.mlist ul{margin:.6rem 0 0 1.6rem;padding-left:.8rem;border-left:3px solid var(--line,#3b3463)}.mrow .mlev{font-size:.8rem;opacity:.75;min-width:3.2rem}.mrow{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}.mrow input{flex:1;min-width:9rem}.mrow input.mh{flex:2;min-width:12rem}.mrow button{padding:.45rem .8rem}</style>
<script src="/shared/admin-menu.js" defer></script>`, { head: UI });

  const admin = express.Router();
  admin.get("/", (req, res) => res.send(view(req, "", req.query.saved === "1")));
  /* what the form sends: one JSON text ("nav") from the editor; a plain list of label[] / href[] (the old form) still works */
  const fromForm = body => {
    if (typeof body.nav === "string" && body.nav.trim()) {
      let n; try { n = JSON.parse(body.nav.slice(0, 200000)); } catch { return { error: "The menu could not be read. Please try again." }; }
      const walk = (ls, d) => (Array.isArray(ls) ? ls : []).slice(0, 200).filter(l => l && typeof l === "object" && (String(l.label || "").trim() || String(l.href || "").trim() || (Array.isArray(l.children) && l.children.length)))
        .map(l => { const o = { label: String(l.label || "").trim().replace(/[<>"]/g, "").slice(0, BC.NAV.LABEL), href: String(l.href || "").trim().slice(0, 300) }, c = walk(l.children, d + 1); if (c.length) o.children = c; return o; });
      return { items: walk(n, 1) };
    }
    const one = v => (Array.isArray(v) ? v : v === undefined ? [] : [v]).map(x => String(x).trim()), L = one(body.label), H = one(body.href), items = [];
    for (let i = 0; i < L.length; i++) { if (!L[i] && !H[i]) continue; items.push({ label: L[i].replace(/[<>"]/g, "").slice(0, BC.NAV.LABEL), href: H[i].slice(0, 300) }); }
    return { items };
  };
  admin.post("/save", verifyCsrf, async (req, res) => {
    const f = fromForm(req.body || {}); if (f.error) return res.status(400).send(view(req, f.error, false));
    const items = f.items, bad = BC.navErrors(items);
    if (bad) return res.status(400).send(view(req, bad, false, items));
    const b = brandfile.read(); b.nav = items; brandfile.write(b);
    const r = await brandfile.render();
    if (!r.ok) { brandfile.undo(); return res.status(500).send(view(req, "The site could not be rebuilt, so nothing was changed. " + r.message, false, items)); }
    res.redirect("/admin/menu/?saved=1");
  });
  admin.post("/reset", verifyCsrf, async (req, res) => {
    const b = brandfile.read(); b.nav = defaults(); brandfile.write(b); await brandfile.render(); res.redirect("/admin/menu/?saved=1");
  });
  return { admin };
};

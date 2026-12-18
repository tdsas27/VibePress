/* Admin > Layout: how the site is laid out and how the top menu looks and behaves. Every choice is picked from a fixed list
   (nothing typed ever reaches the stylesheet) and saved in brand.json under "layout"; render-site.js and the shared header script do the rest. */
const express = require("express");
const UI = require("./ui"), brandfile = require("./brandfile");

module.exports = ({ page, h1, esc, hidden, verifyCsrf, onExtras = async () => {} }) => {
  const extrasCfg = require("./postextras");
  const GROUPS = [
    { key: "width", title: "Page width", help: "How wide the main content is on a large screen. Phones always use the full width.", def: "standard", opts: [
      ["narrow", "Narrow", "Reads like a blog. Best for text-heavy sites."], ["standard", "Standard", "The original width."], ["wide", "Wide", "More room for card grids."], ["full", "Full width", "Edge to edge, with a small margin."]] },
    { key: "cards", title: "Cards on the home page and section pages", help: "A section can override this in Admin > Sections.", def: "grid", opts: [
      ["grid", "Grid", "Medium cards in rows. The original look."], ["large", "Large cards", "Fewer, bigger cards with more room for text."], ["compact", "Compact tiles", "Many small tiles, good for long lists."], ["list", "List", "One card per row with the picture on the left."]] },
    { key: "shape", title: "Category pictures", help: "The shape of the pictures on cards and at the top of section pages.", def: "circle", opts: [
      ["circle", "Round", "The original look."], ["rounded", "Rounded square", ""], ["square", "Square corners", ""], ["banner", "Wide banner", "A full-width picture across the top of the card or section page."]] },
    { key: "header", title: "Header layout", help: "Where the site name and the menu sit.", def: "split", opts: [
      ["split", "Name left, menu right", "The original layout."], ["centered", "Centered", "Site name on top, menu centered below it."], ["left", "Everything on the left", "Name and menu sit together, left-aligned."]] },
    { key: "menu", title: "Menu style", help: "How each menu link looks.", def: "pills", opts: [
      ["pills", "Pills", "Rounded outlines. The original look."], ["underline", "Underline", "Plain text with a line under the page you are on."], ["plain", "Plain text", "No boxes at all."], ["solid", "Solid buttons", "Filled colored buttons."]] },
    { key: "menuMode", title: "Menu on small screens", help: "When the menu collapses into a Menu button.", def: "auto", opts: [
      ["auto", "Automatic", "A Menu button on phones, the full menu on bigger screens."], ["always", "Always a Menu button", "Even on a wide screen. Good for long menus."], ["never", "Never collapse", "Links always show and wrap onto more lines on a phone."]] },
    { key: "footer", title: "Footer layout", help: "How the bottom of every page is arranged.", def: "columns", opts: [
      ["columns", "Columns", "Brand on the left, link columns on the right. The original look."], ["centered", "Centered", "Everything stacked and centered."], ["minimal", "Minimal", "Only the bottom bar: copyright, legal links, back to top."]] }];
  const state = () => { const L = brandfile.read().layout || {}, o = { sticky: L.sticky !== false };
    for (const g of GROUPS) o[g.key] = g.opts.some(x => x[0] === L[g.key]) ? L[g.key] : g.def; return o; };

  const view = (req, msg, ok, st) => { st = st || state();
    return page("Layout", `${h1("Layout and menu")}<p><a href="/admin/">&larr; Dashboard</a> &middot; <a href="/admin/sections/">Sections (pictures and names)</a> &middot; <a href="/admin/menu/">Menu links</a> &middot; <a href="/admin/theme/">Theme (colors and font)</a></p>
${msg ? `<p class="err">${esc(msg)}</p>` : ""}${ok ? `<p class="note" style="margin-top:0">${esc(ok)}</p>` : ""}
<p class="meta">Pick how your site is laid out. Nothing changes on your site until you press <strong>Save layout</strong>. Colors and fonts are in Theme; which links are in the menu is in Menu links.</p>
<form class="wide" method="post" action="/admin/layout/save" id="layoutform">${hidden(req)}
${GROUPS.map((g, n) => `<fieldset class="lgroup"><legend>${n + 1}. ${esc(g.title)}</legend><p class="meta" style="margin:.2rem 0 .6rem">${esc(g.help)}</p>
${g.opts.map(([v, t, d]) => `<label class="lopt"><input type="radio" name="${g.key}" value="${v}"${st[g.key] === v ? " checked" : ""}><span><strong>${esc(t)}</strong>${d ? `<br><span class="meta">${esc(d)}</span>` : ""}</span></label>`).join("")}
${g.key === "header" ? `<label class="lopt" style="margin-top:.5rem"><input type="checkbox" name="sticky" value="1"${st.sticky ? " checked" : ""}><span><strong>Keep the header at the top while scrolling</strong><br><span class="meta">Untick to let it scroll away with the page.</span></span></label>` : ""}
</fieldset>`).join("")}
<p><button>Save layout</button></p></form>
<form class="wide" method="post" action="/admin/layout/post-pages">${hidden(req)}<fieldset class="lgroup"><legend>Post pages and breadcrumbs</legend><p class="meta" style="margin:.2rem 0 .6rem">Extra parts of a blog post page. Each one is off until you tick it, so nothing on your site changes until you save.</p>
${(x => extrasCfg.KEYS.map(([k, t, d]) => `<label class="lopt"><input type="checkbox" name="${k}" value="1"${x[k] ? " checked" : ""}><span><strong>${esc(t)}</strong><br><span class="meta">${esc(d)}</span></span></label>`).join(""))(extrasCfg.read())}
<p><button>Save post page choices</button></p></fieldset></form>
<div class="row" style="border:0">${brandfile.hasPrev() ? `<form class="inline" method="post" action="/admin/layout/undo">${hidden(req)}<button>↩ Undo the last change</button></form>` : ""}
<form class="inline" method="post" action="/admin/layout/reset">${hidden(req)}<button class="danger" data-confirm="Put every layout choice back to the original?">Back to the original layout</button></form></div>
<style>.lgroup{border:2px solid var(--line);border-radius:1rem;padding:.8rem 1.1rem 1rem;margin:0 0 1rem;max-width:44rem}.lgroup legend{font-weight:700;color:var(--yellow);padding:0 .4rem}
.lopt{display:flex!important;grid-template-columns:none!important;gap:.7rem;align-items:flex-start;font-weight:400!important;padding:.35rem 0}.lopt input{width:auto!important;margin-top:.35rem}</style>`, { head: UI }); };

  const admin = express.Router();
  admin.get("/", (req, res) => res.send(view(req, "", req.query.saved === "1" ? "Layout saved. Hard-refresh your site to see it." : req.query.undone === "1" ? "Done. The previous settings are back." : req.query.reset === "1" ? "The original layout is back." : "")));
  admin.post("/save", verifyCsrf, async (req, res) => {
    const L = {}, st = {};
    for (const g of GROUPS) { const v = String(req.body[g.key] || ""); if (!g.opts.some(x => x[0] === v)) return res.status(400).send(view(req, `Please choose one option for "${g.title}".`, "", Object.assign(state(), st))); L[g.key] = v; st[g.key] = v; }
    L.sticky = req.body.sticky === "1";
    const b = brandfile.read(); b.layout = L; brandfile.write(b);
    const r = await brandfile.render();
    if (!r.ok) { brandfile.undo(); return res.status(500).send(view(req, "The site could not be rebuilt, so nothing was changed. " + r.message)); }
    await brandfile.buildIndex();                                  // section pages carry their card layout in projects.json
    res.redirect("/admin/layout/?saved=1");
  });
  admin.post("/post-pages", verifyCsrf, async (req, res) => { extrasCfg.save(req.body || {}); await onExtras(); res.redirect("/admin/layout/?saved=1"); });   // 0.28.0: pages are written again so the breadcrumb line follows the switch
  admin.post("/undo", verifyCsrf, async (req, res) => { if (brandfile.undo()) { await brandfile.render(); await brandfile.buildIndex(); } res.redirect("/admin/layout/?undone=1"); });
  admin.post("/reset", verifyCsrf, async (req, res) => { const b = brandfile.read(); delete b.layout; brandfile.write(b); await brandfile.render(); await brandfile.buildIndex(); res.redirect("/admin/layout/?reset=1"); });
  return { admin, GROUPS, state };
};

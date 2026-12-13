/* VibePress shared header + footer. The menu, footer links and brand come from brand.json (see render-site.js). */
// @@BRAND-START (replaced by render-site.js from brand.json)
const TDS_LINKS = [ { label: "Games", href: "/games/" }, { label: "Blog", href: "/blog/" } ];
const TDS_FOOTER_GROUPS = [ { title: "Explore", links: [ { label: "Games", href: "/games/" } ] } ];
const TDS_BRAND = { name: "VibePress", logo: "/shared/img/logo.webp", tagline: "", cta: null, banner: null, credit: true, layout: { header: "split", menu: "pills", menuMode: "auto", sticky: true, footer: "columns" } };
const TDS_I18N = {};
// @@BRAND-END
(function () {
  const here = location.pathname;
  /* ---- page language (0.22.0): <html lang> says it; the search page takes it from ?lang=; right-to-left languages get dir="rtl" */
  const root0 = document.documentElement, RTLS = /^(ar|he|fa|ur|ps|sd|ug|yi|dv|ckb)(-|$)/i;
  try { const q = new URLSearchParams(location.search).get("lang"); if (document.body && document.body.hasAttribute("data-search-page") && q && q !== "all" && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/.test(q)) root0.setAttribute("lang", q); } catch (e) { /* no query */ }
  const LANG = root0.getAttribute("lang") || "en";
  if (!root0.getAttribute("dir") || document.body.hasAttribute("data-search-page")) root0.setAttribute("dir", RTLS.test(LANG) ? "rtl" : "ltr");
  const TBL = TDS_I18N[LANG] || TDS_I18N[LANG.split("-")[0]] || null;
  const T = (s, v) => { const o = (TBL && TBL[s]) || s; return v ? o.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m)) : o; };
  window.tdsT = T;                                    // the search script uses it
  const nav = (cls, list) => '<ul class="' + cls + '">' + list.map(l =>
    '<li><a href="' + l.href + '"' + ((l.href === "/" ? here === "/" : here.startsWith(l.href)) ? ' aria-current="page"' : '') + '>' + l.label + '</a></li>').join("") + '</ul>';   // flat list, used by the footer
  /* the header menu: a link may carry "children" (Admin > Menu), drawn as nested lists with a disclosure button (aria-expanded) per branch. The footer keeps the flat list above. */
  let subN = 0;
  const curr = l => !!l.href && (l.href === "/" ? here === "/" : here.startsWith(l.href));
  const hasCur = l => curr(l) || (l.children || []).some(hasCur);
  const tree = (list, top) => '<ul' + (top ? ' class="tds-nav"' : '') + '>' + list.map(item).join("") + '</ul>';
  const item = l => {
    if (!l.children || !l.children.length) return '<li><a href="' + l.href + '"' + (curr(l) ? ' aria-current="page"' : '') + '>' + l.label + '</a></li>';
    const id = 'tds-sub-' + (++subN), car = '<span class="car" aria-hidden="true">&#9662;</span>';
    return '<li class="tds-has-sub' + (hasCur(l) ? ' tds-here' : '') + '">' +
      (l.href ? '<a href="' + l.href + '"' + (curr(l) ? ' aria-current="page"' : '') + '>' + l.label + '</a><button type="button" class="tds-sub-btn" aria-expanded="false" aria-controls="' + id + '" aria-label="' + l.label + ' ' + T('sub-menu') + '">' + car + '</button>'
              : '<button type="button" class="tds-sub-btn tds-sub-label" aria-expanded="false" aria-controls="' + id + '">' + l.label + ' ' + car + '</button>') +
      '<ul class="tds-sub" id="' + id + '" hidden>' + l.children.map(item).join("") + '</ul></li>';
  };
  const isHome = document.body.hasAttribute("data-home"), inPlugin = /^\/x\//.test(here);   // plugin pages: one folder up is /x/, which has no page, so the link must go to the home page
  const h = document.getElementById("tds-header");
  const bn = TDS_BRAND.banner;
  const LY = Object.assign({ header: "split", menu: "pills", menuMode: "auto", sticky: true, footer: "columns" }, TDS_BRAND.layout || {});   // Admin > Layout
  const hdrCls = ['tds-header', LY.header !== 'split' && 'hd-' + LY.header, LY.sticky === false && 'hd-static', LY.menu !== 'pills' && 'mn-' + LY.menu, LY.menuMode !== 'auto' && 'mm-' + LY.menuMode].filter(Boolean).join(' ');
  if (h) h.outerHTML = '<header class="' + hdrCls + '">' +
    (isHome ? '<a class="tds-back bubble" href="/">' + TDS_BRAND.name + '</a>'
            : '<a class="tds-back bubble" href="' + (inPlugin ? '/' : '../') + '">' + T('Back To {name}', { name: TDS_BRAND.name }) + '</a>') +
    '<button type="button" class="tds-menu" aria-expanded="false" aria-controls="tds-nav"><span aria-hidden="true">&#9776;</span> ' + T('Menu') + '</button>' +
    '<nav id="tds-nav" aria-label="' + T('Main') + '">' + tree(TDS_LINKS, true) + '</nav></header>' +
    (bn ? '<div class="tds-banner' + (bn.overlay ? ' tds-banner-overlay' : '') + '" style="--tds-banner-h:' + bn.height + 'px;background-image:url(\'' + bn.image + '\')" aria-hidden="true"></div>' : '');
  const am = (() => { try { return document.cookie.match(/(?:^|;\s*)tds_admin=([^;]*)/); } catch (e) { return null; } })(), adminPath = am ? decodeURIComponent(am[1]) : "";   // set only in the owner's browser while signed in
  if (/^\/[\w\-.\/]+$/.test(adminPath)) { const ul = document.querySelector("#tds-nav ul"); if (ul) { const li = document.createElement("li"), a = document.createElement("a"); li.className = "tds-admin"; a.href = adminPath.replace(/\/+$/, "") + "/"; const gear = document.createElement("span"); gear.setAttribute("aria-hidden", "true"); gear.textContent = "\u2699 "; a.appendChild(gear); a.appendChild(document.createTextNode(T("Dashboard"))); li.appendChild(a); ul.appendChild(li); } }
  const hd = document.querySelector(".tds-header"), btn = hd && hd.querySelector(".tds-menu");
  if (btn) {                                   // mobile menu button, and the drop-down branches
    const set = o => { hd.classList.toggle("open", o); btn.setAttribute("aria-expanded", o); btn.innerHTML = o ? '<span aria-hidden="true">&#10005;</span> ' + T('Close') : '<span aria-hidden="true">&#9776;</span> ' + T('Menu'); if (!o) closeSubs(); };
    const collapsed = () => getComputedStyle(btn).display !== "none";       // the Menu button is showing: branches open in place, one under the other
    const subBtns = () => Array.prototype.slice.call(hd.querySelectorAll(".tds-sub-btn"));
    const panel = b => document.getElementById(b.getAttribute("aria-controls"));
    const isOpen = b => b.getAttribute("aria-expanded") === "true";
    const setSub = (b, o) => {
      b.setAttribute("aria-expanded", o ? "true" : "false"); const u = panel(b); if (!u) return; u.hidden = !o; b.parentNode.classList.toggle("tds-open", o);
      if (o && !collapsed() && u.parentNode.parentNode.classList.contains("tds-nav")) {          // a drop-down panel that would run off the right edge opens towards the left
        u.classList.remove("tds-flip"); if (u.getBoundingClientRect().right > document.documentElement.clientWidth - 4) u.classList.add("tds-flip");
      }
    };
    function closeSubs(keep) { subBtns().forEach(b => { if (isOpen(b) && !(keep && b.parentNode.contains(keep))) setSub(b, false); }); }
    const toggle = b => {
      if (isOpen(b)) { setSub(b, false); b.parentNode.querySelectorAll(".tds-sub-btn").forEach(x => setSub(x, false)); return; }
      Array.prototype.forEach.call(b.parentNode.parentNode.children, li => { if (li !== b.parentNode) li.querySelectorAll(".tds-sub-btn").forEach(x => setSub(x, false)); });   // one branch open per list
      setSub(b, true);
    };
    const rows = ul => Array.prototype.map.call(ul.children, li => li.querySelector(":scope > a, :scope > .tds-sub-btn")).filter(Boolean);
    const branchBtn = el => el.closest("li.tds-has-sub") && el.closest("li.tds-has-sub").querySelector(":scope > .tds-sub-btn");
    btn.addEventListener("click", e => { e.stopPropagation(); set(!hd.classList.contains("open")); });
    hd.addEventListener("click", e => { const b = e.target.closest(".tds-sub-btn"); if (b) { e.preventDefault(); toggle(b); } });
    document.addEventListener("click", e => { if (!hd.contains(e.target)) { set(false); closeSubs(); } });
    hd.querySelectorAll("nav a").forEach(a => a.addEventListener("click", () => set(false)));
    hd.addEventListener("focusout", e => { const n = e.relatedTarget; if (n && !collapsed()) closeSubs(n); });   // tabbing out of a drop-down closes it (not while the menu is a list that stays open)
    document.addEventListener("keydown", e => {
      const k = e.key, inNav = hd.contains(document.activeElement), cur = inNav ? document.activeElement.closest("a, .tds-sub-btn") : null;
      if (k === "Escape") {
        const open = subBtns().filter(isOpen);
        if (cur) {                              // close the branch the focus is inside (the innermost one) and put the focus on its button
          let li = cur.closest("li.tds-has-sub"); if (li && cur.parentNode === li && cur.classList.contains("tds-sub-btn") && isOpen(cur)) { setSub(cur, false); cur.focus(); return; }
          li = cur.closest(".tds-sub") && cur.closest(".tds-sub").closest("li.tds-has-sub"); if (li) { const b = li.querySelector(":scope > .tds-sub-btn"); setSub(b, false); b.focus(); return; }
        }
        if (open.length) { closeSubs(); return; }
        if (hd.classList.contains("open")) { set(false); if (inNav) btn.focus(); }
        return;
      }
      if (!cur || e.altKey || e.ctrlKey || e.metaKey || !/^(Arrow(Up|Down|Left|Right)|Home|End)$/.test(k)) return;
      const ul = cur.closest("ul"), list = rows(ul), i = list.indexOf(cur.parentNode.querySelector(":scope > a, :scope > .tds-sub-btn")), top = ul.classList.contains("tds-nav"), bar = top && !collapsed();
      const prev = bar ? "ArrowLeft" : "ArrowUp", next = bar ? "ArrowRight" : "ArrowDown", opener = bar ? "ArrowDown" : "ArrowRight", b = branchBtn(cur);
      let to = null;
      if (k === next) to = list[(i + 1) % list.length]; else if (k === prev) to = list[(i - 1 + list.length) % list.length];
      else if (k === "Home") to = list[0]; else if (k === "End") to = list[list.length - 1];
      else if (k === opener && b && cur.closest("li.tds-has-sub").querySelector(":scope > .tds-sub-btn") === b && cur.parentNode === b.parentNode) { if (!isOpen(b)) toggle(b); const first = rows(panel(b))[0]; if (first) first.focus(); e.preventDefault(); return; }
      else if (!top && k === "ArrowLeft") { const li = ul.closest("li.tds-has-sub"), pb = li && li.querySelector(":scope > .tds-sub-btn"); if (pb) { setSub(pb, false); pb.focus(); e.preventDefault(); } return; }
      if (to) { e.preventDefault(); to.focus(); }
    });
  }
  /* ---- accessibility basics on every page: page language, a main landmark, and the skip link (the first Tab stop jumps over the header and menu) */
  (function () {
    const b = document.body, root = document.documentElement; if (!b) return;
    if (!root.getAttribute("lang")) root.setAttribute("lang", "en");
    let m = document.querySelector("main, [role=main]");
    if (!m) { m = document.createElement("div"); m.setAttribute("aria-hidden", "false"); const hd1 = document.querySelector(".tds-header"); if (hd1 && hd1.parentNode) hd1.parentNode.insertBefore(m, hd1.nextSibling); else b.insertBefore(m, b.firstChild); }
    if (!m.id) m.id = "main";
    if (!m.hasAttribute("tabindex")) m.setAttribute("tabindex", "-1");
    let sk = document.querySelector(".tds-skip");
    if (!sk) { sk = document.createElement("a"); sk.className = "tds-skip"; sk.href = "#" + m.id; sk.textContent = T("Skip to main content"); b.insertBefore(sk, b.firstChild); } else if (TBL) sk.textContent = T("Skip to main content");
    sk.addEventListener("click", function (e) { const t = document.getElementById((sk.getAttribute("href") || "#").slice(1)); if (t) { e.preventDefault(); t.focus(); t.scrollIntoView(); } });
  })();
  /* extra styling from the active theme package (Admin > Themes): public pages only, before the owner's own custom CSS so that wins */
  if (TDS_BRAND.theme && !document.body.hasAttribute("data-admin")) { const tl = document.createElement("link"); tl.rel = "stylesheet"; tl.href = TDS_BRAND.theme; document.head.appendChild(tl); }
  /* custom CSS from Admin > Theme: public pages only (the admin screens never load it) */
  if (TDS_BRAND.custom && !document.body.hasAttribute("data-admin")) { const cl = document.createElement("link"); cl.rel = "stylesheet"; cl.href = TDS_BRAND.custom; document.head.appendChild(cl); }
  const f = document.getElementById("tds-footer");
  if (f) f.outerHTML = '<footer class="tds-footer' + (LY.footer !== 'columns' ? ' ft-' + LY.footer : '') + '"><div class="tds-foot-top">' +
    '<div class="tds-foot-brand"><a class="tds-foot-logo" href="/"><img src="' + TDS_BRAND.logo + '" alt="" width="64" height="64"><span class="bubble">' + TDS_BRAND.name + '</span></a>' +
    '<p class="tds-tag">' + TDS_BRAND.tagline + '</p>' +
    (TDS_BRAND.cta ? '<a class="tds-cta" href="' + TDS_BRAND.cta.href + '">' + TDS_BRAND.cta.label + '</a>' : '') +
    '<div class="tds-social-row"></div></div>' +
    TDS_FOOTER_GROUPS.map(g => '<nav class="tds-foot-col" aria-label="' + g.title + '"><h2 class="tds-foot-h">' + g.title + '</h2>' + nav("tds-links", g.links) + '</nav>').join("") +
    '</div><div class="tds-foot-bar"><p class="tds-copy">&copy; ' + new Date().getFullYear() + ' ' + TDS_BRAND.name +
    (TDS_BRAND.credit !== false ? ' &middot; <a class="tds-credit" href="https://vibepress.tiedyesasquatch.online" rel="noopener">' + T('Powered by VibePress') + '</a>' : '') +
    '</p><ul class="tds-legal-row" id="tds-left"></ul><a class="tds-top" href="#">' + T('Back to top') + ' <span aria-hidden="true">&uarr;</span></a></div></footer>';

  // ---- search and sharing tags for hand-uploaded pages that lack them
  const head = document.head, absUrl = location.origin + location.pathname;
  const ensureMeta = (attr, key, val) => { if (val && !document.querySelector("meta[" + attr + '="' + key + '"]')) { const m = document.createElement("meta"); m.setAttribute(attr, key); m.content = val; head.appendChild(m); } };
  if (!document.querySelector('link[rel="canonical"]')) { const l = document.createElement("link"); l.rel = "canonical"; l.href = absUrl; head.appendChild(l); }
  const desc = document.querySelector('meta[name="description"]');
  ensureMeta("property", "og:title", document.title); ensureMeta("property", "og:description", desc && desc.content);
  ensureMeta("property", "og:url", absUrl); ensureMeta("property", "og:type", "website"); ensureMeta("name", "twitter:card", "summary_large_image");

  // ---- site search box (Admin > Search): drawn only on the pages the owner chose, never on admin pages, plugin pages or the search page itself
  const addSearch = S => {
    const body = document.body;
    if (body.hasAttribute("data-admin") || body.hasAttribute("data-nosearch") || body.hasAttribute("data-search-page") || inPlugin || document.querySelector(".tds-search")) return;
    const secs = Array.isArray(S.sections) ? S.sections : ["games", "other", "tools"];   // every section of the site (Admin > Sections); older site.json files only know the three
    const p = here.replace(/index\.html?$/, ""), first = p.split("/")[1] || "", depth = p.split("/").filter(Boolean).length;
    const kind = p === "/" ? "home" : ["blog", "apps", "links", "feedback"].indexOf(first) >= 0 ? first : first === "go" ? "links" : secs.indexOf(first) >= 0 ? (depth === 1 ? first : "items") : "rest";
    const norm = u => String(u).replace(/index\.html?$/, "").replace(/(.)\/+$/, "$1");
    const extra = (S.extra || []).some(a => /\*$/.test(a) ? p.indexOf(a.slice(0, -1)) === 0 : norm(a) === norm(p));
    if (!(S.all || (S.show && S.show[kind]) || extra)) return;
    const f = document.createElement("form"), i = document.createElement("input"), b = document.createElement("button");
    f.className = "tds-search"; f.setAttribute("role", "search"); f.action = "/search/"; f.method = "get";
    const nm = document.createElement("textarea"); nm.innerHTML = TDS_BRAND.name;   // the brand name is stored HTML-escaped; a placeholder wants plain text
    i.type = "search"; i.name = "q"; i.maxLength = 200; i.placeholder = T("Search {name}", { name: nm.value }); i.setAttribute("aria-label", T("Search this site")); i.autocomplete = "off";
    b.type = "submit"; b.textContent = T("Search"); f.appendChild(i); f.appendChild(b);
    const m = document.querySelector("main"), hd = document.querySelector(".tds-header");
    if (m) m.insertBefore(f, m.firstChild); else if (hd) hd.parentNode.insertBefore(f, hd.nextSibling);
  };

  // ---- the search page's own words (it is a static file, so they are translated here)
  if (TBL && document.body.hasAttribute("data-search-page")) {
    const h = document.querySelector("main h1"), si = document.querySelector(".tds-search input"), sb = document.querySelector(".tds-search button"), sm = document.getElementById("smore");
    if (h) h.textContent = T("Search"); if (si) { si.placeholder = T("Search {name}", { name: (function () { const t = document.createElement("textarea"); t.innerHTML = TDS_BRAND.name; return t.value; })() }); si.setAttribute("aria-label", T("Search this site")); }
    if (sb) sb.textContent = T("Search"); if (sm) sm.textContent = T("Show more");
  }
  // ---- language switcher (Admin > Languages): the languages this page exists in, read from its own hreflang links, plus each other language's start page
  let LG = null;
  const addSwitcher = L => {
    const ul = document.querySelector("#tds-nav ul"); if (!ul || document.body.hasAttribute("data-admin") || document.querySelector(".tds-lang")) return;
    const lc = x => String(x).toLowerCase(), cur = lc(root0.getAttribute("lang") || L.default), alts = {};
    document.querySelectorAll('link[rel="alternate"][hreflang]').forEach(l => { const h = l.getAttribute("hreflang"); if (!h || h === "x-default") return; try { const u = new URL(l.href, location.href); alts[lc(h)] = u.pathname + u.search;   /* the address on this site, whatever host the tag names (www or not, http or https) */ } catch (e) { /* skip */ } });
    alts[cur] = here;
    const items = []; L.list.forEach(x => { const href = alts[lc(x.code)] || (x.home && /^\/[^\/]?/.test(x.home) ? x.home : ""); if (href) items.push({ x: x, href: href, cur: lc(x.code) === cur }); });
    if (items.length < 2) return;
    const li = document.createElement("li"), d = document.createElement("details"), sm = document.createElement("summary"), vh = document.createElement("span"), list = document.createElement("ul");
    li.className = "tds-langsw"; d.className = "tds-lang"; vh.className = "vh"; vh.textContent = T("Language") + ": ";
    const now = items.filter(i => i.cur)[0] || items[0]; sm.appendChild(vh); sm.appendChild(document.createTextNode(now.x.label));
    items.forEach(i => { const o = document.createElement("li"), a = document.createElement("a"); a.href = i.href; a.lang = i.x.code; a.setAttribute("hreflang", i.x.code); a.textContent = i.x.label; if (i.cur) a.setAttribute("aria-current", "true"); o.appendChild(a); list.appendChild(o); });
    d.appendChild(sm); d.appendChild(list); li.appendChild(d); ul.appendChild(li);
    document.addEventListener("click", e => { if (!d.contains(e.target)) d.removeAttribute("open"); });
    d.addEventListener("keydown", e => { if (e.key === "Escape") { d.removeAttribute("open"); sm.focus(); } });
  };
  const tagSearchLang = () => {                     // a search started from a page of one language searches that language first
    if (!LG) return;
    document.querySelectorAll("form.tds-search").forEach(f => { if (f.querySelector('input[name="lang"]')) return; const i = document.createElement("input"); i.type = "hidden"; i.name = "lang"; i.value = root0.getAttribute("lang") || LG.default; f.appendChild(i); });
  };

  // ---- footer settings published by the admin: social icons, legal and extra links, tagline, copyright
  fetch("/site.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : null).then(c => {
    if (!c) return;
    if (c.image) ensureMeta("property", "og:image", /^https?:/.test(c.image) ? c.image : location.origin + c.image);
    if (c.languages) { LG = c.languages; try { addSwitcher(LG); } catch (e) { /* a broken setting must never break the page */ } }
    if (c.search && c.search.on) { try { addSearch(c.search); tagSearchLang(); } catch (e) { /* a broken setting must never break the page */ } }
    const external = (a, extra) => { if (/^https?:/.test(a.href)) { a.target = "_blank"; a.rel = "noopener noreferrer" + (extra || ""); a.setAttribute("aria-label", (a.getAttribute("aria-label") || a.textContent) + " " + T("(opens in a new tab)")); } };
    const left = document.getElementById("tds-left"), soc = document.querySelector(".tds-social-row"), tag = document.querySelector(".tds-tag"), copy = document.querySelector(".tds-copy"), nameEl = document.querySelector(".tds-foot-logo .bubble");
    const std = ["/privacy/", "/cookies/"], legal = c.legal || [];
    const ordered = legal.filter(x => !std.includes(x.url)).concat(legal.filter(x => std.includes(x.url)));   // your links first, then Privacy and Cookie
    if (left) ordered.forEach(i => { const li = document.createElement("li"), a = document.createElement("a"); a.href = i.url; a.textContent = i.label; external(a); li.appendChild(a); left.appendChild(li); });
    if (soc) (c.social || []).forEach(i => { const a = document.createElement("a"); a.className = "tds-ico"; a.href = i.url; a.textContent = i.icon || i.label.charAt(0); a.title = i.label; a.setAttribute("aria-label", i.label); external(a, " me"); soc.appendChild(a); });
    if (tag && c.tagline) tag.textContent = c.tagline;
    if (nameEl && c.name) nameEl.textContent = c.name;
    if (copy && c.copyright) {                                    // replace only the text; keep the "Powered by" credit
      const cr = copy.querySelector(".tds-credit");
      copy.textContent = c.copyright.replace("{year}", new Date().getFullYear()).replace("{name}", c.name || TDS_BRAND.name);
      if (cr) copy.append(" \u00b7 ", cr);
    }
    if (document.body.hasAttribute("data-home")) {                // structured data for the home page
      const s = document.createElement("script"); s.type = "application/ld+json";
      s.textContent = JSON.stringify([{ "@context": "https://schema.org", "@type": "WebSite", name: c.name, url: location.origin + "/" },
        { "@context": "https://schema.org", "@type": "Organization", name: c.name, url: location.origin + "/", logo: location.origin + "/shared/img/games.webp",
          sameAs: (c.social || []).filter(x => /^https?:/.test(x.url)).map(x => x.url) }]); head.appendChild(s);
    }
  }).catch(() => {});
})();

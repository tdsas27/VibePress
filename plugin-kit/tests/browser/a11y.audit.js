/* In-page accessibility audit, run by a11y.browser.py inside real Chromium (nothing here is shipped with the product).
   Returns a list of { rule, msg, el } for one page. Rules follow WCAG 2.1 A/AA: language, title, landmarks, skip link, names of controls, labels of form fields,
   alt text, duplicate ids, heading order, tables, iframes, zoom, tab order, contrast of rendered text, links that open new tabs.
   Written without any library on purpose: the project adds no new dependency for testing. */
(function () {
  const out = [], add = (rule, msg, el) => out.push({ rule, msg, el: el ? String(el.outerHTML || el).replace(/\s+/g, " ").slice(0, 140) : "" });
  const cs = e => getComputedStyle(e);
  const hiddenDeep = e => { for (let n = e; n && n.nodeType === 1; n = n.parentElement) { const s = cs(n); if (n.hidden || s.display === "none" || s.visibility === "hidden" || n.getAttribute("aria-hidden") === "true" || n.hasAttribute("inert")) return true; } return false; };
  const visible = e => { if (hiddenDeep(e)) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const text = e => {                                          // text a screen reader would read for an element (aria-hidden parts left out)
    let t = ""; const walk = n => { if (n.nodeType === 3) { t += n.nodeValue; return; } if (n.nodeType !== 1 || n.getAttribute("aria-hidden") === "true" || cs(n).display === "none") return;
      if (n.tagName === "IMG") { t += n.getAttribute("alt") || ""; return; } if (n.tagName === "SVG" || n.tagName === "svg") { const tt = n.querySelector("title"); t += tt ? tt.textContent : n.getAttribute("aria-label") || ""; return; } n.childNodes.forEach(walk); };
    walk(e); return t.replace(/\s+/g, " ").trim();
  };
  const nameOf = e => {
    const lb = e.getAttribute("aria-labelledby"); if (lb) { const t = lb.split(/\s+/).map(id => { const x = document.getElementById(id); return x ? text(x) : ""; }).join(" ").trim(); if (t) return t; }
    const al = (e.getAttribute("aria-label") || "").trim(); if (al) return al;
    if (e.labels && e.labels.length) { const t = Array.prototype.map.call(e.labels, l => { const c = l.cloneNode(true); c.querySelectorAll("input,select,textarea,button").forEach(x => x.remove()); return text(c); }).join(" ").trim(); if (t) return t; }
    if (e.tagName === "INPUT" && /^(submit|button|reset)$/i.test(e.type)) return (e.value || "").trim() || (e.type === "submit" ? "Submit" : e.type === "reset" ? "Reset" : "");
    if (e.tagName === "INPUT" && e.type === "image") return (e.getAttribute("alt") || "").trim();
    if (/^(BUTTON|A|SUMMARY)$/.test(e.tagName) || e.getAttribute("role")) { const t = text(e); if (t) return t; }
    return (e.getAttribute("title") || "").trim();
  };
  const SNIP = e => e;

  // ---- document
  if (!document.documentElement.getAttribute("lang")) add("html-lang", "The page has no lang attribute.");
  if (!document.title.trim()) add("document-title", "The page has no title.");
  const vp = document.querySelector('meta[name="viewport"]'); if (vp && /user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*(0?\.\d|1(\.0*)?)(?![\d.])/i.test(vp.content)) add("zoom", "The viewport tag stops people zooming.", vp);

  // ---- landmarks
  const mains = Array.prototype.filter.call(document.querySelectorAll("main, [role=main]"), e => !hiddenDeep(e));
  if (mains.length !== 1) add("landmark-main", "Expected one main landmark, found " + mains.length + ".");
  const tool = !!document.getElementById("pe-app");                  // the full-screen page editor is a tool, not a site page: no header/footer
  if (!tool && !document.querySelector("header, [role=banner]")) add("landmark-banner", "No header (banner) landmark.");
  if (!tool && !document.querySelector("footer, [role=contentinfo]")) add("landmark-contentinfo", "No footer (contentinfo) landmark.");
  const navs = Array.prototype.filter.call(document.querySelectorAll("nav, [role=navigation]"), e => !hiddenDeep(e) || e.closest(".tds-header"));
  const seen = {}; navs.forEach(n => { const k = (n.getAttribute("aria-label") || n.getAttribute("aria-labelledby") || "").trim(); if (navs.length > 1 && !k) add("landmark-name", "One of several nav landmarks has no name.", n); else if (k) { if (seen[k]) add("landmark-unique", "Two nav landmarks share the name \"" + k + "\".", n); seen[k] = 1; } });

  // ---- skip link: first thing a keyboard user reaches, and its target exists
  const first = Array.prototype.find.call(document.querySelectorAll("a[href], button, input, select, textarea, summary, [tabindex]"), e => e.tabIndex >= 0 && !e.disabled && !hiddenDeep(e));
  const skip = document.querySelector("a.tds-skip");
  if (!skip) add("skip-link", "No skip-to-content link.");
  else {
    if (first !== skip) add("skip-link-first", "The skip link is not the first focusable element.", first);
    const t = document.getElementById((skip.getAttribute("href") || "#").slice(1)); if (!t) add("skip-link-target", "The skip link points at nothing.", skip); else if (!(t.matches("main, [role=main]") || t.closest("main, [role=main]"))) add("skip-link-main", "The skip link does not land in the main landmark.", t);
  }

  // ---- names of controls
  document.querySelectorAll("input, select, textarea").forEach(e => {
    if (e.type === "hidden" || hiddenDeep(e)) return;
    if (!nameOf(e)) add("label", "Form field has no label (" + (e.name || e.id || e.type) + ").", e);
  });
  document.querySelectorAll("button, [role=button]").forEach(e => { if (hiddenDeep(e)) return; if (!nameOf(e)) add("button-name", "Button has no name.", e); });
  document.querySelectorAll("a[href]").forEach(e => { if (hiddenDeep(e) && !e.closest(".tds-header")) return; if (!nameOf(e)) add("link-name", "Link has no name.", e);
    if (e.target === "_blank") { if (!/noopener/.test(e.rel)) add("link-noopener", "Link opens a new tab without rel=noopener.", e); if (!/new (tab|window)/i.test(nameOf(e)) && !/new (tab|window)/i.test(e.getAttribute("title") || "")) add("link-newtab", "Link opens a new tab and does not say so.", e); } });
  document.querySelectorAll("summary").forEach(e => { if (!hiddenDeep(e) && !nameOf(e)) add("summary-name", "Summary has no name.", e); });
  document.querySelectorAll("img").forEach(e => { if (!e.hasAttribute("alt") && e.getAttribute("role") !== "presentation") add("img-alt", "Image has no alt attribute.", e); });
  document.querySelectorAll("iframe").forEach(e => { if (!(e.getAttribute("title") || "").trim() && !hiddenDeep(e)) add("iframe-title", "Frame has no title.", e); });
  document.querySelectorAll("[aria-controls]").forEach(e => { const ids = e.getAttribute("aria-controls").split(/\s+/); ids.forEach(id => { if (!document.getElementById(id)) add("aria-controls", "aria-controls points at a missing id (" + id + ").", e); }); });
  document.querySelectorAll("[aria-labelledby],[aria-describedby]").forEach(e => { (e.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean).forEach(id => { if (!document.getElementById(id)) add("aria-labelledby", "aria-labelledby points at a missing id (" + id + ").", e); }); });
  document.querySelectorAll("input[type=password]").forEach(e => { if (!e.getAttribute("autocomplete")) add("autocomplete", "Password field has no autocomplete value (WCAG 1.3.5).", e); });
  document.querySelectorAll("[tabindex]").forEach(e => { if (parseInt(e.getAttribute("tabindex"), 10) > 0) add("tabindex", "Positive tabindex changes the tab order.", e); });

  // ---- ids and headings and tables
  const ids = {}; document.querySelectorAll("[id]").forEach(e => { if (ids[e.id]) add("duplicate-id", "Id used twice: " + e.id, e); ids[e.id] = 1; });
  let last = 0, h1s = 0; document.querySelectorAll("h1,h2,h3,h4,h5,h6").forEach(h => { if (hiddenDeep(h)) return; const l = +h.tagName[1]; if (l === 1) h1s++; if (last && l > last + 1) add("heading-order", "Heading jumps from h" + last + " to h" + l + ".", h); if (!text(h)) add("heading-empty", "Empty heading.", h); last = l; });
  if (h1s !== 1) add("h1", "Expected one h1, found " + h1s + ".");
  document.querySelectorAll("table").forEach(t => { if (hiddenDeep(t)) return; if (!t.querySelector("th") && t.querySelectorAll("tr").length > 1 && !t.hasAttribute("role")) add("table-headers", "Data table without header cells.", t); });

  // ---- contrast of the text that is really drawn
  const bgOf = e => {                                          // the colour behind the text: layers going up until one is opaque; null when a picture or gradient sits behind it
    const layers = []; for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
      const s = cs(n); if (n !== document.body && n !== document.documentElement && s.backgroundImage !== "none") return null;
      const m = /rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)(?:[,/ ]+([\d.]+))?\)/.exec(s.backgroundColor), a = m ? (m[4] == null ? 1 : +m[4]) : 0;
      if (a > 0) { layers.push({ r: +m[1], g: +m[2], b: +m[3], a }); if (a >= 1) break; }
    }
    let base = { r: 255, g: 255, b: 255 }; for (let i = layers.length - 1; i >= 0; i--) { const c = layers[i]; base = { r: c.r * c.a + base.r * (1 - c.a), g: c.g * c.a + base.g * (1 - c.a), b: c.b * c.a + base.b * (1 - c.a) }; }
    return base;
  };
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), done = new Set(); let bad = 0, n;
  while ((n = walker.nextNode()) && bad < 25) {
    const e = n.parentElement; if (!e || done.has(e) || !n.nodeValue.trim() || /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|OPTION)$/.test(e.tagName) || !visible(e)) continue; done.add(e);
    const s = cs(e); if (s.opacity !== "1" || (e.closest("[disabled]")) || /transparent|rgba\(0, 0, 0, 0\)/.test(s.webkitTextFillColor + s.color) && s.backgroundClip === "text") continue;
    if (s.backgroundClip === "text" || s.webkitBackgroundClip === "text") continue;                 // rainbow lettering: judged by the palette check, not here
    const m = /rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)(?:[,/ ]+([\d.]+))?\)/.exec(s.color), bg = bgOf(e); if (!m || !bg) continue;
    let fg = { r: +m[1], g: +m[2], b: +m[3], a: m[4] == null ? 1 : +m[4] }; if (fg.a < 1) fg = { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 };
    const l1 = lum(fg), l2 = lum(bg), r = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05), px = parseFloat(s.fontSize), bold = parseInt(s.fontWeight, 10) >= 700, need = (px >= 24 || (px >= 18.66 && bold)) ? 3 : 4.5;
    if (r < need - 0.005) { bad++; add("contrast", "Text contrast " + r.toFixed(2) + " is below " + need + ": \"" + n.nodeValue.trim().slice(0, 40) + "\" (" + s.color + " on rgb(" + [bg.r, bg.g, bg.b].map(Math.round).join(",") + ")).", e); }
  }
  return out;
})()

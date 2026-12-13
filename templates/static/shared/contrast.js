/* VibePress contrast helper, used in two places from this one file:
   - in the browser by Admin > Theme (live warnings while you pick colours or type custom CSS), as window.VPContrast
   - on the server (app/contrast.js requires it) to check a saved palette and custom CSS.
   Plain ES5, no network, nothing is evaluated. WCAG 2.x rules: normal text 4.5:1, large text 3:1, interface parts (focus ring) 3:1. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(); else root.VPContrast = factory(); })(this, function () {
  var NAMED = { black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", blue: "#0000ff", yellow: "#ffff00", orange: "#ffa500", purple: "#800080", gray: "#808080", grey: "#808080",
    silver: "#c0c0c0", maroon: "#800000", navy: "#000080", teal: "#008080", lime: "#00ff00", aqua: "#00ffff", cyan: "#00ffff", fuchsia: "#ff00ff", magenta: "#ff00ff", pink: "#ffc0cb",
    brown: "#a52a2a", gold: "#ffd700", olive: "#808000", crimson: "#dc143c", coral: "#ff7f50", indigo: "#4b0082", violet: "#ee82ee", tomato: "#ff6347", salmon: "#fa8072",
    lightgray: "#d3d3d3", lightgrey: "#d3d3d3", darkgray: "#a9a9a9", darkgrey: "#a9a9a9", dimgray: "#696969", dimgrey: "#696969", whitesmoke: "#f5f5f5", ivory: "#fffff0", beige: "#f5f5dc" };

  function clamp(n, a, b) { return Math.min(b, Math.max(a, n)); }
  function hexParts(h) {
    h = h.replace(/^#/, "");
    if (/^[0-9a-f]{3,4}$/i.test(h)) h = h.split("").map(function (c) { return c + c; }).join("");
    if (!/^([0-9a-f]{6}|[0-9a-f]{8})$/i.test(h)) return null;
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 };
  }
  function num(s, pct) { s = String(s).trim(); if (/%$/.test(s)) return parseFloat(s) / 100 * pct; return parseFloat(s); }
  function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360; s = clamp(s, 0, 1); l = clamp(l, 0, 1);
    var a = s * Math.min(l, 1 - l), f = function (n) { var k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
    return { r: Math.round(f(0) * 255), g: Math.round(f(8) * 255), b: Math.round(f(4) * 255) };
  }
  /* parse(text, vars): {r,g,b,a} or null when it is not a plain colour (gradient, currentcolor, color-mix...). vars = {"--ink": "#fff", ...} for var(--ink). */
  function parse(text, vars, depth) {
    if (text == null) return null;
    var s = String(text).trim().toLowerCase().replace(/\s*!important$/, ""); depth = depth || 0; if (depth > 5 || !s) return null;
    var m;
    if (s === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
    if (s.charAt(0) === "#") return hexParts(s);
    if (NAMED[s]) return hexParts(NAMED[s]);
    if ((m = /^var\(\s*(--[a-z0-9_-]+)\s*(?:,\s*(.+))?\)$/.exec(s))) {
      var v = vars && vars[m[1]]; if (v != null) return parse(v, vars, depth + 1);
      return m[2] ? parse(m[2], vars, depth + 1) : null;
    }
    if ((m = /^rgba?\(\s*([^)]+)\)$/.exec(s))) {
      var p = m[1].replace(/\s*\/\s*/, " ").split(/[\s,]+/).filter(Boolean); if (p.length < 3) return null;
      var c = { r: clamp(Math.round(num(p[0], 255)), 0, 255), g: clamp(Math.round(num(p[1], 255)), 0, 255), b: clamp(Math.round(num(p[2], 255)), 0, 255), a: p[3] != null ? clamp(num(p[3], 1), 0, 1) : 1 };
      return isNaN(c.r + c.g + c.b + c.a) ? null : c;
    }
    if ((m = /^hsla?\(\s*([^)]+)\)$/.exec(s))) {
      var q = m[1].replace(/\s*\/\s*/, " ").split(/[\s,]+/).filter(Boolean); if (q.length < 3) return null;
      var rgb = hslToRgb(parseFloat(q[0]), num(q[1], 1), num(q[2], 1)); rgb.a = q[3] != null ? clamp(num(q[3], 1), 0, 1) : 1;
      return isNaN(rgb.r + rgb.g + rgb.b + rgb.a) ? null : rgb;
    }
    return null;
  }
  function over(fg, bg) { var a = fg.a == null ? 1 : fg.a; return { r: Math.round(fg.r * a + bg.r * (1 - a)), g: Math.round(fg.g * a + bg.g * (1 - a)), b: Math.round(fg.b * a + bg.b * (1 - a)), a: 1 }; }
  function lum(c) {
    var x = [c.r, c.g, c.b].map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * x[0] + 0.7152 * x[1] + 0.0722 * x[2];
  }
  /* ratio of two colours (objects or text); a see-through colour is laid over `under` (default: the second colour) first */
  function ratio(a, b, vars) {
    var x = typeof a === "string" ? parse(a, vars) : a, y = typeof b === "string" ? parse(b, vars) : b; if (!x || !y) return null;
    y = over(y, { r: 255, g: 255, b: 255 }); x = over(x, y);
    var l1 = lum(x), l2 = lum(y); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function hex(c) { var h = function (n) { n = clamp(Math.round(n), 0, 255).toString(16); return n.length < 2 ? "0" + n : n; }; return "#" + h(c.r) + h(c.g) + h(c.b); }

  /* ---- the theme palette: every pair the stylesheet really draws ----
     need 4.5 = normal text, 3 = large text or an interface part (focus ring). */
  var ACCENTS = ["red", "orange", "yellow", "green", "blue", "purple"];
  var ACCENT_NAMES = { red: "Red", orange: "Orange", yellow: "Yellow", green: "Green", blue: "Blue", purple: "Purple" };
  function pairs(c) {
    var P = [
      { id: "ink-bg", label: "Main text on the page background", fg: "ink", bg: "bg", need: 4.5 },
      { id: "ink-card", label: "Main text on cards and boxes", fg: "ink", bg: "card", need: 4.5 },
      { id: "muted-bg", label: "Soft text on the page background", fg: "muted", bg: "bg", need: 4.5 },
      { id: "muted-card", label: "Soft text on cards and boxes", fg: "muted", bg: "card", need: 4.5 },
      { id: "link-bg", label: "Links (blue accent) on the page background", fg: "blue", bg: "bg", need: 4.5 },
      { id: "link-card", label: "Links (blue accent) on cards and boxes", fg: "blue", bg: "card", need: 4.5 },
      { id: "err-bg", label: "Error messages (red accent) on the page background", fg: "red", bg: "bg", need: 4.5 },
      { id: "err-card", label: "Error messages (red accent) on cards and boxes", fg: "red", bg: "card", need: 4.5 },
      { id: "ink-bar", label: "Menu text on the header bar", fg: "ink", bg: "bar", need: 4.5 },
      { id: "muted-foot", label: "Footer text on the footer", fg: "muted", bg: "foot", need: 4.5 },
      { id: "link-foot", label: "Footer links on the footer", fg: "blue", bg: "foot", need: 4.5 },
      { id: "focus-bg", label: "Keyboard focus ring (yellow accent) on the page background", fg: "yellow", bg: "bg", need: 3 },
      { id: "focus-card", label: "Keyboard focus ring (yellow accent) on cards and boxes", fg: "yellow", bg: "card", need: 3 },
      { id: "field-bg", label: "Form field outline (soft text colour) on the page background", fg: "muted", bg: "bg", need: 3 }
    ];
    ACCENTS.forEach(function (k) { P.push({ id: "on-" + k, label: "Text on " + ACCENT_NAMES[k].toLowerCase() + " buttons", fg: "onaccent", bg: k, need: 4.5 }); });
    ACCENTS.forEach(function (k) { P.push({ id: "head-" + k, label: ACCENT_NAMES[k] + " card headings on cards (large text)", fg: k, bg: "card", need: 3 }); });
    return P.map(function (p) { var r = ratio(c[p.fg], c[p.bg]); return { id: p.id, label: p.label, fg: c[p.fg], bg: c[p.bg], need: p.need, ratio: r, ok: r == null ? true : r >= p.need - 0.005 }; });
  }
  /* the pairs a visitor meets most; these are the ones the Theme page warns about (the rest are listed as advice) */
  var CORE = { "err-bg": 1, "ink-bg": 1, "ink-card": 1, "muted-bg": 1, "muted-card": 1, "link-bg": 1, "link-card": 1, "ink-bar": 1, "on-purple": 1, "focus-bg": 1 };
  function paletteIssues(c) { return pairs(c).filter(function (p) { return !p.ok; }); }
  function paletteWarnings(c) {
    return paletteIssues(c).map(function (p) { return p.label + " is hard to read (contrast " + p.ratio.toFixed(1) + ", aim for " + p.need + " or more)."; });
  }

  /* ---- custom CSS ---- */
  function stripComments(css) { return String(css).replace(/\/\*[\s\S]*?(\*\/|$)/g, " "); }
  function splitDecls(body) {
    var out = [], cur = "", depth = 0, q = "", i, ch;
    for (i = 0; i < body.length; i++) {
      ch = body.charAt(i);
      if (q) { cur += ch; if (ch === q && body.charAt(i - 1) !== "\\") q = ""; continue; }
      if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
      if (ch === "(") depth++; else if (ch === ")") depth = Math.max(0, depth - 1);
      if (ch === ";" && !depth) { out.push(cur); cur = ""; continue; }
      cur += ch;
    }
    if (cur.trim()) out.push(cur);
    var d = {};
    out.forEach(function (x) { var k = x.indexOf(":"); if (k < 1) return; d[x.slice(0, k).trim().toLowerCase()] = x.slice(k + 1).trim().replace(/\s*!important$/i, ""); });
    return d;
  }
  function parseRules(css, out, ctx, depth) {
    var text = css, i = 0, n = text.length; depth = depth || 0;
    while (i < n && out.length < 3000) {
      var open = text.indexOf("{", i); if (open < 0) break;
      var head = text.slice(i, open).replace(/^[\s\S]*;/, "").trim(), d = 1, j = open + 1, q = "";
      while (j < n && d) { var ch = text.charAt(j); if (q) { if (ch === q && text.charAt(j - 1) !== "\\") q = ""; } else if (ch === '"' || ch === "'") q = ch; else if (ch === "{") d++; else if (ch === "}") d--; j++; }
      var body = text.slice(open + 1, d ? n : j - 1);
      if (head.charAt(0) === "@") { if (/^@(media|supports|layer|container)\b/i.test(head) && depth < 4) parseRules(body, out, head, depth + 1); }
      else if (head) out.push({ sel: head.replace(/\s+/g, " "), decls: splitDecls(body), ctx: ctx || "" });
      i = j;
    }
    return out;
  }
  function px(v) {
    var m = /^([\d.]+)(px|rem|em|pt|%)?$/.exec(String(v || "").trim().toLowerCase()); if (!m) return null; var n = parseFloat(m[1]);
    return m[2] === "rem" || m[2] === "em" ? n * 16 : m[2] === "pt" ? n * 4 / 3 : m[2] === "%" ? n * 0.16 : n;
  }
  function isLarge(d) { var s = px(d["font-size"]), w = String(d["font-weight"] || "").toLowerCase(), bold = w === "bold" || w === "bolder" || parseInt(w, 10) >= 700; return s != null && (s >= 24 || (s >= 18.66 && bold)); }
  /* the first plain colour inside a `background` shorthand; null when it is a picture or gradient (cannot be checked) */
  function backgroundColour(d, vars) {
    var v = d["background-color"]; if (v != null) return parse(v, vars);
    v = d["background"]; if (v == null) return null; if (/gradient|url\(|image-set/i.test(v)) return null;
    var toks = v.match(/#[0-9a-f]{3,8}\b|(?:rgba?|hsla?)\([^)]*\)|var\(--[a-z0-9_-]+(?:\s*,[^)]*)?\)|\b[a-z]+\b/gi) || [], k, c;
    for (k = 0; k < toks.length; k++) { c = parse(toks[k], vars); if (c) return c; }
    return null;
  }
  function textColour(d, vars) { var v = d["color"]; return v == null ? null : parse(v, vars); }
  /* checkCss(css, palette) -> [{ kind:"contrast"|"focus", selector, text, ratio, need, fg, bg, message }]  (empty list = nothing found) */
  function checkCss(css, c) {
    var vars = {}, k; for (k in c) if (Object.prototype.hasOwnProperty.call(c, k)) vars["--" + k] = c[k];
    var rules = parseRules(stripComments(css || ""), [], "", 0), out = [];
    rules.forEach(function (r) { if (/^(:root|html)$/i.test(r.sel)) for (var p in r.decls) if (p.indexOf("--") === 0) vars[p] = r.decls[p]; });
    var page = parse(c.bg), card = parse(c.card), ink = parse(c.ink);
    rules.forEach(function (r) {
      if (out.length >= 60) return;
      var d = r.decls, fg = textColour(d, vars), bg = backgroundColour(d, vars), need = isLarge(d) ? 3 : 4.5, sel = r.sel.length > 70 ? r.sel.slice(0, 67) + "..." : r.sel;
      function add(a, b, what) {
        var x = ratio(a, b); if (x == null || x >= need - 0.005) return;
        out.push({ kind: "contrast", selector: sel, ratio: x, need: need, fg: hex(over(a, over(b, { r: 255, g: 255, b: 255 }))), bg: hex(over(b, { r: 255, g: 255, b: 255 })),
          message: sel + " { " + what + " }: contrast " + x.toFixed(1) + ", aim for " + need + " or more." });
      }
      if (fg && bg) add(fg, bg, "text " + hex(fg) + " on background " + hex(over(bg, { r: 255, g: 255, b: 255 })));
      else if (fg && !bg && (d["background"] != null || d["background-color"] != null || d["background-image"] != null)) { /* a picture or gradient sits behind the text: cannot be judged */ }
      else if (fg && page) { var w = card && ratio(fg, card) < ratio(fg, page) ? card : page; add(fg, w, "text " + hex(fg) + " on the " + (w === card ? "card" : "page") + " background of your theme"); }
      else if (bg && ink) add(ink, bg, "background " + hex(over(bg, { r: 255, g: 255, b: 255 })) + " under the main text colour of your theme");
      var o = d["outline"], ow = d["outline-style"], none = function (v) { return v != null && /^(none|0|0px|hidden)\b/i.test(v.trim()); };
      if ((none(o) || none(ow)) && !d["box-shadow"] && !/border|background|text-decoration/.test(Object.keys(d).join(" ")) && !/^(html|body)$/i.test(r.sel))
        out.push({ kind: "focus", selector: sel, message: sel + " removes the outline. Keyboard users need another clear sign of where they are (a border, a shadow or a background)." });
    });
    return out;
  }
  return { parse: parse, ratio: ratio, lum: lum, hex: hex, over: over, pairs: pairs, CORE: CORE, paletteIssues: paletteIssues, paletteWarnings: paletteWarnings, checkCss: checkCss, parseRules: parseRules, isLarge: isLarge, ACCENTS: ACCENTS };
});

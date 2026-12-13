/* Checks on brand.json that both render-site.js and the backup restore use, so there is one definition of "a safe address" and "a colour".
   link: a path on this site, or an https address with no quotes, brackets or spaces.   hex: #rgb, #rrggbb, #rrggbbaa.
   validate(obj, bytes) -> { errors, warnings }.  Errors mean "do not accept this file" (damaged, too big, or a value that could break out of an HTML
   attribute or a CSS url()). Warnings are settings the renderer will quietly ignore (for example a colour that is not a hex colour). */
exports.hex = /^#[0-9a-fA-F]{3,8}$/;
exports.link = /^(\/[\w\-./?=&#%]*|https:\/\/[^\s"'<>\\()`]+)$/;
exports.MAX_BYTES = 512 * 1024;

/* ---- the top menu (brand.json "nav"): a list of { label, href, children? }. One definition of the limits and of what a valid tree is, used by the
   renderer, the admin Menu editor, the Sections and Plugins pages, and the backup restore. A link with children may have no address of its own
   (it then only opens its sub-menu). A flat menu (no "children" anywhere) is exactly the menu older versions wrote and read. */
exports.NAV = { DEPTH: 4, TOP: 20, CHILDREN: 30, TOTAL: 100, LABEL: 40 };   // DEPTH counts the top level as 1
const kids = l => (l && Array.isArray(l.children) ? l.children : []);
/* first problem with a menu tree as text, or "" when it is fine (admin save) */
exports.navErrors = list => {
  const N = exports.NAV; let total = 0, err = "";
  if (!Array.isArray(list)) return "The menu is not a list.";
  if (list.length > N.TOP) return "Please keep the top level of the menu to " + N.TOP + " links or fewer.";
  const walk = (ls, depth) => {
    if (ls.length > (depth === 1 ? N.TOP : N.CHILDREN)) { err = err || "A sub-menu can hold " + N.CHILDREN + " links."; return; }
    for (const l of ls) {
      if (err) return;
      if (!l || typeof l !== "object") { err = "Check the menu: an entry is not a link."; return; }
      total++; const name = String(l.label || l.href || "an empty row"), sub = kids(l), href = String(l.href || "");
      if (!String(l.label || "").trim()) { err = 'Check "' + name + '": every link needs a label.'; return; }
      if (href ? !exports.link.test(href) : !sub.length) { err = 'Check "' + name + '": every link needs an address that starts with / or https://, or at least one link under it.'; return; }
      if (sub.length) { if (depth >= N.DEPTH) { err = '"' + name + '" is too deep: the menu can go ' + N.DEPTH + " levels."; return; } walk(sub, depth + 1); }
    }
  };
  walk(list, 1);
  if (!err && total > N.TOTAL) err = "The menu can hold " + N.TOTAL + " links in all.";
  return err;
};
/* what the site draws: unsafe or empty entries dropped, labels escaped by esc, anything past the limits left out (never an error: an old or hand-edited file must still build) */
exports.cleanNav = (list, esc, fallback) => {
  const N = exports.NAV; let total = 0;
  const walk = (ls, depth) => {
    const out = [];
    for (const l of Array.isArray(ls) ? ls : []) {
      if (!l || !l.label || total >= N.TOTAL || out.length >= (depth === 1 ? 1e9 : N.CHILDREN)) continue;
      const href = String(l.href || ""), ok = href && exports.link.test(href), item = { label: esc(String(l.label).slice(0, N.LABEL)) };
      if (ok) item.href = href;
      if (depth < N.DEPTH && Array.isArray(l.children) && l.children.length) { const c = walk(l.children, depth + 1); if (c.length) item.children = c; }
      if (!ok && !item.children) continue;
      total++; out.push(item);
    }
    return out;
  };
  const r = walk(list, 1); return Array.isArray(list) ? r : (fallback ? walk(fallback, 1) : r);
};
/* helpers that look through every level */
exports.navHas = (list, href) => (Array.isArray(list) ? list : []).some(l => l && (l.href === href || exports.navHas(kids(l), href)));
exports.navCount = list => (Array.isArray(list) ? list : []).reduce((n, l) => n + 1 + exports.navCount(kids(l)), 0);
/* fn takes the list at each level and returns the new list for that level (used to rename or remove links wherever they are) */
exports.navMap = (list, fn) => fn((Array.isArray(list) ? list : []).map(l => (l && Array.isArray(l.children) ? Object.assign({}, l, { children: exports.navMap(l.children, fn) }) : l)));
/* the footer's default link group: top-level links with an address, and, for one that has none, the links directly under it */
exports.navFooter = list => (Array.isArray(list) ? list : []).reduce((a, l) => a.concat(l.href ? [{ label: l.label, href: l.href }] : kids(l).filter(c => c.href).map(c => ({ label: c.label, href: c.href }))), []);

/* the layout options (Admin > Layout) and their allowed values: ONE definition, used by render-site.js and by theme packages. The first value of each list is the default. */
exports.LAYOUT = { width: ["standard", "narrow", "wide", "full"], cards: ["grid", "large", "compact", "list"], shape: ["circle", "rounded", "square", "banner"], header: ["split", "centered", "left"],
  menu: ["pills", "underline", "plain", "solid"], menuMode: ["auto", "always", "never"], footer: ["columns", "centered", "minimal"] };
exports.BANNER_HEIGHTS = ["small", "medium", "large"];

const LINK_KEYS = new Set(["href", "image", "logo", "url", "import"]);
const UNSAFE = /[\s"'<>\\`\u0000-\u001f\u007f]/, BAD_SCHEME = /^\s*(javascript|data|vbscript):/i;

/* ---- custom CSS (Admin > Theme): text the owner types that becomes /shared/custom.css on public pages (never on admin pages). It can restyle, never reach out:
   no @import, no escapes (they could hide a forbidden word), no script-like values, and a url() may only be a path on this site or a small picture inside the text. */
exports.CSS_MAX = 20000;
exports.cssErrors = (text, max) => {                // max: a longer limit for theme packages (default: the Custom CSS box)
  if (text == null || text === "") return "";
  if (typeof text !== "string") return "Custom CSS must be text.";
  const limit = max || exports.CSS_MAX;
  if (text.length > limit) return "Custom CSS can hold " + limit.toLocaleString("en-US") + " characters at most.";
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) return "Custom CSS holds a control character. Remove it and try again.";
  if (/[<\\]/.test(text)) return "Custom CSS cannot contain < or \\ (they can hide unsafe code). Write the characters plainly.";
  const bare = text.replace(/\/\*[\s\S]*?\*\//g, " ");
  if (/@(import|charset|namespace)\b/i.test(bare)) return "Custom CSS cannot use @import, @charset or @namespace. Put the rules straight in the box.";
  if (/expression\s*\(|javascript:|vbscript:|behavior\s*:|-moz-binding|@property\b/i.test(bare)) return "Custom CSS contains a value that is not allowed (script-like or browser-specific).";
  const urls = bare.match(/url\s*\(([^)]*)\)/gi) || [];
  for (const u of urls) {
    const v = u.replace(/^url\s*\(\s*/i, "").replace(/\s*\)$/, "").replace(/^["']|["']$/g, "");
    if (!(/^\/(?!\/)[\w\-./%]*$/.test(v) || /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(v))) return "Custom CSS may only use url() for a path on this site (like /uploads/pic.webp) or a small embedded picture, not " + v.slice(0, 40) + (v.length > 40 ? "..." : "") + ".";
  }
  let depth = 0; for (const ch of bare.replace(/"(?:[^"\n]*)"|'(?:[^'\n]*)'/g, "")) { if (ch === "{") depth++; else if (ch === "}") { depth--; if (depth < 0) break; } }
  if (depth !== 0) return "Custom CSS has a { or } without its partner. Check the braces.";
  return "";
};

exports.validate = (obj, bytes) => {
  const errors = [], warnings = [];
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { errors: ["brand.json must be a JSON object"], warnings };
  if (bytes > exports.MAX_BYTES) errors.push("brand.json is larger than " + exports.MAX_BYTES / 1024 + " KB");
  if (obj.name != null && (typeof obj.name !== "string" || obj.name.length > 100)) errors.push("name must be text of at most 100 characters");
  { const ce = exports.cssErrors(obj.customCss); if (ce) errors.push("customCss: " + ce); }
  const walk = (o, p, depth) => {
    if (depth > 12) { errors.push(p + " is nested too deeply"); return; }
    if (Array.isArray(o)) { if (o.length > 500) errors.push(p + " has more than 500 items"); o.slice(0, 500).forEach((v, i) => walk(v, p + "[" + i + "]", depth + 1)); return; }
    if (!o || typeof o !== "object") return;
    for (const [k, v] of Object.entries(o)) {
      const at = p ? p + "." + k : k;
      if (LINK_KEYS.has(k) && v != null && v !== "") {
        if (typeof v !== "string") errors.push(at + " must be an address (text)");
        else if (UNSAFE.test(v) || BAD_SCHEME.test(v)) errors.push(at + " is not a safe address");
        else if (!exports.link.test(v) && !/^(mailto|tel):/i.test(v) && !/^https?:\/\//i.test(v)) warnings.push(at + " is not a path or https address and will be ignored");
      } else if (o === obj.colors && typeof v === "string" && k !== "scheme" && !exports.hex.test(v)) warnings.push("colors." + k + " is not a hex colour and will be ignored");
      else walk(v, at, depth + 1);
    }
  };
  walk(obj, "", 0);
  return { errors, warnings };
};

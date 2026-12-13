/* Theme packages (.vptheme): the pure checking code. No web server, no disk writes: a package is read straight out of the zip (zipread.js),
   checked, and described. Everything a theme may change is listed here, once, and the review screen is drawn from the same lists, so what the
   screen shows is all that can happen. The format is written out in docs/THEMES.md and Documentation/themes.html.

   A theme changes the LOOK only: colours, font, layout choices, the banner, extra styling (theme.css), the home page template, and pictures/fonts
   it brings. It never changes the site's name, logo, menu, footer words, sections, pages, posts or settings.  */
const crypto = require("crypto");
const zip = require("./zipread"), { ZipWriter } = require("./zipwrite"), bc = require("./brandcheck"), cc = require("./contentcheck"), contrast = require("./contrast");

const LIMITS = { zip: 8 * 1048576, files: 120, total: 12 * 1048576, one: 2 * 1048576, manifest: 20 * 1024, brand: 20 * 1024, css: 60000, html: 60000, asset: 1572864, assets: 40, preview: 409600, text: 60000 };
const ID = /^[a-z][a-z0-9-]{2,29}$/, VER = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const RESERVED = new Set(["admin", "shared", "default", "own", "none", "new", "latest", "vibepress", "theme", "themes"]);
const LOOK_KEYS = ["colors", "font", "layout", "banner"];
const COLOR_KEYS = ["bg", "card", "ink", "muted", "red", "orange", "yellow", "green", "blue", "purple", "line", "bar", "foot", "onaccent", "glow1", "glow2"];
const COLOR_LABELS = { bg: "Page background", card: "Cards and boxes", ink: "Main text", muted: "Soft text", red: "Red accent", orange: "Orange accent", yellow: "Yellow accent", green: "Green accent", blue: "Blue accent (links)", purple: "Purple accent (buttons)", line: "Outlines", bar: "Header bar", foot: "Footer", onaccent: "Text on coloured buttons", glow1: "Background glow 1", glow2: "Background glow 2" };
const DEFAULT_COLORS = { bg: "#110e1f", card: "#1c1833", ink: "#f6f3ff", muted: "#b9b0d9", red: "#ff3b6b", orange: "#ff9f1c", yellow: "#ffe14d", green: "#3ddc84", blue: "#2ec4ff", purple: "#a66bff", line: "#3b3463", bar: "#0a0814", foot: "#0a0814", onaccent: "#120d22", glow1: "#2a1747", glow2: "#0f2a4a", scheme: "dark" };
const DEFAULT_LAYOUT = { width: "standard", cards: "grid", shape: "circle", header: "split", menu: "pills", menuMode: "auto", sticky: true, footer: "columns" };
const DEFAULT_FONT = { family: "Fredoka", import: "https://fonts.googleapis.com/css2?family=Fredoka:wght@400;600;700&display=swap" };
const FONT_HOST = "https://fonts.googleapis.com/";
const LAYOUT_LABELS = { width: "Page width", cards: "Card style", shape: "Picture shape", header: "Header", menu: "Menu style", menuMode: "Menu on small screens", sticky: "Sticky header", footer: "Footer style" };

/* ---------- licences ---------- */
const KNOWN = {
  "AGPL-3.0-or-later": "GNU Affero General Public License 3.0 or later", "AGPL-3.0-only": "GNU Affero General Public License 3.0 only",
  "GPL-3.0-or-later": "GNU General Public License 3.0 or later", "GPL-2.0-or-later": "GNU General Public License 2.0 or later", "LGPL-3.0-or-later": "GNU Lesser General Public License 3.0 or later",
  "MIT": "MIT License", "ISC": "ISC License", "Apache-2.0": "Apache License 2.0", "BSD-2-Clause": "BSD 2-Clause License", "BSD-3-Clause": "BSD 3-Clause License", "MPL-2.0": "Mozilla Public License 2.0",
  "CC0-1.0": "Creative Commons Zero (public domain dedication)", "Unlicense": "The Unlicense (public domain)",
  "CC-BY-4.0": "Creative Commons Attribution 4.0", "CC-BY-SA-4.0": "Creative Commons Attribution-ShareAlike 4.0",
  "CC-BY-NC-4.0": "Creative Commons Attribution-NonCommercial 4.0", "CC-BY-NC-SA-4.0": "Creative Commons Attribution-NonCommercial-ShareAlike 4.0"
};
const NONCOMMERCIAL = /^CC-BY-NC/;
/* "AGPL-3.0-or-later", "MIT OR Apache-2.0", or "LicenseRef-Anything-Of-Your-Own" (then LICENSE.txt in the package should say what it means) */
function licence(text) {
  const t = String(text == null ? "" : text).trim();
  if (!t) return { ok: false, error: '"license" is required: an SPDX licence name such as AGPL-3.0-or-later, MIT or CC-BY-4.0, or LicenseRef-<your name> for terms of your own.' };
  if (t.length > 80) return { ok: false, error: '"license" is too long (80 characters at most).' };
  const parts = t.split(/\s+(?:OR|AND)\s+/);
  if (!parts.every(p => /^[A-Za-z0-9][A-Za-z0-9.+-]{1,60}$/.test(p))) return { ok: false, error: '"license" must be an SPDX licence name (like MIT or CC-BY-4.0, optionally joined with OR / AND) or LicenseRef-<name>.' };
  const custom = parts.some(p => /^LicenseRef-/.test(p)), unknown = parts.filter(p => !KNOWN[p] && !/^LicenseRef-/.test(p));
  if (unknown.length) return { ok: false, error: `"license" ${unknown[0]} is not a licence name VibePress knows. Use one of: ${Object.keys(KNOWN).join(", ")}, or LicenseRef-<name> for your own terms.` };
  return { ok: true, id: t, name: parts.map(p => KNOWN[p] || p).join(" or "), custom, noncommercial: parts.some(p => NONCOMMERCIAL.test(p)) };
}

/* ---------- small helpers ---------- */
const plain = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f<>"]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const sha = b => crypto.createHash("sha256").update(b).digest("hex");
const cmpVer = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1; return 0; };
const httpsUrl = u => typeof u === "string" && u.length <= 200 && /^https:\/\/[^\s"'<>\\()`]+$/.test(u);
const decodeEntities = s => String(s).replace(/&#x([0-9a-f]+);?/gi, (m, h) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff) || 32)).replace(/&#(\d+);?/g, (m, d) => String.fromCodePoint(Math.min(parseInt(d, 10), 0x10ffff) || 32))
  .replace(/&(colon|tab|newline);/gi, m => /colon/i.test(m) ? ":" : " ");

/* ---------- theme.json ---------- */
function checkManifest(m, platform) {
  const errors = [], warnings = [], e = s => errors.push(s);
  if (!m || typeof m !== "object" || Array.isArray(m)) return { errors: ["theme.json must contain a JSON object."], warnings };
  const str = (k, max, req) => { const v = m[k]; if (v === undefined || v === "") { if (req) e(`"${k}" is required.`); return ""; } if (typeof v !== "string" || v.length > max) { e(`"${k}" must be text of ${max} characters or fewer.`); return ""; } return v.trim(); };
  const out = { id: str("id", 30, true), name: str("name", 60, true), version: str("version", 12, true), author: str("author", 60, true), description: str("description", 300, true), vibepress: str("vibepress", 12, false) || "0.0.0",
    homepage: "", licenseUrl: "", credits: plain(str("credits", 400, false), 400) };
  if (out.id && (!ID.test(out.id) || RESERVED.has(out.id))) e('"id" must be 3-30 lowercase letters, digits or hyphens, start with a letter, and not be a reserved word.');
  if (out.version && !VER.test(out.version)) e('"version" must look like 1.0.0.');
  if (!VER.test(out.vibepress)) e('"vibepress" must look like 0.21.0 (the oldest VibePress this theme works with).');
  else if (platform && cmpVer(out.vibepress, platform) > 0) e(`This theme needs VibePress ${out.vibepress} or newer (this site runs ${platform}).`);
  for (const k of ["homepage", "licenseUrl"]) { const v = str(k, 200, false); if (v) { if (httpsUrl(v)) out[k] = v; else e(`"${k}" must be an https:// address.`); } }
  const L = licence(m.license); if (!L.ok) e(L.error); else out.license = L.id;
  out.name = plain(out.name, 60); out.author = plain(out.author, 60); out.description = plain(out.description, 300);
  for (const k of Object.keys(m)) if (!["id", "name", "version", "author", "description", "license", "licenseUrl", "homepage", "vibepress", "credits"].includes(k)) warnings.push(`theme.json: "${k}" is not used and was ignored.`);
  return { errors, warnings, manifest: out, licence: L.ok ? L : null };
}

/* ---------- brand.json (the look) ---------- */
function checkLook(raw, assetNames) {
  const errors = [], warnings = [], e = s => errors.push(s), look = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { errors: ["brand.json must contain a JSON object."], warnings, look };
  for (const k of Object.keys(raw)) if (!LOOK_KEYS.includes(k)) e(`brand.json: "${k}" is not something a theme may change. A theme may only hold: ${LOOK_KEYS.join(", ")} (it never changes your name, logo, menu, footer, sections or pages).`);
  if (raw.colors !== undefined) {
    const c = raw.colors, o = {};
    if (!c || typeof c !== "object" || Array.isArray(c)) e('"colors" must be an object.');
    else {
      for (const [k, v] of Object.entries(c)) {
        if (k === "scheme") { if (v === "light" || v === "dark") o.scheme = v; else e('colors.scheme must be "light" or "dark".'); }
        else if (!COLOR_KEYS.includes(k)) e(`colors.${k} is not a colour VibePress uses. Known: ${COLOR_KEYS.join(", ")}.`);
        else if (typeof v !== "string" || !/^#[0-9a-fA-F]{6}$/.test(v)) e(`colors.${k} must be a colour like #1a2b3c (six digits).`);
        else o[k] = v.toLowerCase();
      }
      if (!errors.length || Object.keys(o).length) look.colors = o;
    }
  }
  if (raw.font !== undefined) {
    const f = raw.font, o = {};
    if (!f || typeof f !== "object" || Array.isArray(f)) e('"font" must be an object.');
    else {
      for (const k of Object.keys(f)) if (!["family", "import"].includes(k)) e(`font.${k} is not used (only family and import).`);
      if (typeof f.family !== "string" || !/^[\w \-]{1,40}$/.test(f.family)) e('font.family must be a font name (letters, digits, spaces and dashes).'); else o.family = f.family;
      if (f.import !== undefined && f.import !== "") { if (typeof f.import === "string" && f.import.startsWith(FONT_HOST) && httpsUrl(f.import)) o.import = f.import; else e(`font.import must be an address on ${FONT_HOST} (or empty, to download nothing).`); }
      else o.import = "";
      look.font = o;
    }
  }
  if (raw.layout !== undefined) {
    const l = raw.layout, o = {};
    if (!l || typeof l !== "object" || Array.isArray(l)) e('"layout" must be an object.');
    else {
      for (const [k, v] of Object.entries(l)) {
        if (k === "sticky") { if (typeof v === "boolean") o.sticky = v; else e("layout.sticky must be true or false."); }
        else if (!bc.LAYOUT[k]) e(`layout.${k} is not a layout option. Known: ${Object.keys(bc.LAYOUT).concat("sticky").join(", ")}.`);
        else if (!bc.LAYOUT[k].includes(v)) e(`layout.${k} must be one of: ${bc.LAYOUT[k].join(", ")}.`);
        else o[k] = v;
      }
      look.layout = o;
    }
  }
  if (raw.banner !== undefined) {
    const b = raw.banner, o = {};
    if (!b || typeof b !== "object" || Array.isArray(b)) e('"banner" must be an object.');
    else {
      for (const k of Object.keys(b)) if (!["enabled", "image", "height", "overlay"].includes(k)) e(`banner.${k} is not used (enabled, image, height, overlay).`);
      o.enabled = b.enabled === true;
      if (b.image !== undefined && b.image !== "") { if (typeof b.image === "string" && /^assets\/[A-Za-z0-9._-]{1,80}$/.test(b.image) && /\.(png|jpe?g|webp|gif)$/i.test(b.image)) { if (assetNames.has(b.image)) o.image = b.image; else e(`banner.image ${b.image} is not in the package.`); } else e("banner.image must be a picture inside the package, like assets/banner.webp."); }
      if (b.height !== undefined) { if (bc.BANNER_HEIGHTS.includes(b.height)) o.height = b.height; else e("banner.height must be small, medium or large."); }
      if (b.overlay !== undefined) { if (typeof b.overlay === "boolean") o.overlay = b.overlay; else e("banner.overlay must be true or false."); }
      if (o.enabled && !o.image) e("banner.enabled needs banner.image (a picture in the package).");
      look.banner = o;
    }
  }
  return { errors, warnings, look };
}

/* ---------- theme.css ---------- */
function checkCss(text, id, assetNames) {
  const errors = [];
  const g = bc.cssErrors(text, LIMITS.css); if (g) return [g.replace(/^Custom CSS/, "theme.css")];
  const bare = String(text).replace(/\/\*[\s\S]*?\*\//g, " ");
  for (const m of bare.matchAll(/url\s*\(\s*["']?\/themes\/([^/"')\s]*)\/([^"')\s]*)["']?\s*\)/gi)) {
    if (m[1] !== id) errors.push(`theme.css refers to /themes/${m[1]}/, which is another theme's folder. Use /themes/${id}/<file>.`);
    else if (!assetNames.has("assets/" + m[2])) errors.push(`theme.css uses /themes/${id}/${m[2]}, which is not in the package's assets folder.`);
  }
  return errors;
}

/* ---------- the home page template ---------- */
const INDEX_PLACEHOLDERS = ["TITLE", "NAME", "DESC", "TAGLINE", "URL", "CARDS", "GRIDCLASS", "FS_VW", "FS_CQI", "WS"];
const SCRIPT_SRC = /^\/shared\/(tds|blog-feed)\.js(\?v=[0-9a-f]{8})?$/, SHEET_HREF = /^\/shared\/[a-z0-9.-]+\.css(\?v=[0-9a-f]{8})?$/;
function checkTemplate(html) {
  const errors = [], e = s => { if (!errors.includes(s)) errors.push(s); };
  if (typeof html !== "string") return ["The home page template must be text."];
  if (html.length > LIMITS.html) return [`The home page template is larger than ${LIMITS.html / 1000} KB.`];
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(html)) return ["The home page template holds a control character."];
  const dec = decodeEntities(html);
  if (/(java|vb)script\s*:|data\s*:\s*text\/html/i.test(html.replace(/\s+/g, "")) || /(java|vb)script\s*:|data\s*:\s*text\/html/i.test(dec.replace(/\s+/g, ""))) e("The template contains a javascript: or data: address.");
  if (/<[^>]*[\s"'/]on[a-z]+\s*=/i.test(dec)) e("The template has an event handler attribute (onclick and similar). Scripts are not allowed in templates.");
  if (/<\s*(iframe|frame|frameset|object|embed|base|form|input|button|textarea|select|svg|math|template|applet|noscript|dialog)\b/i.test(dec)) e("The template uses a tag that is not allowed (iframe, object, embed, base, form, svg and similar).");
  for (const m of dec.matchAll(/<meta\b[^>]*>/gi)) if (/http-equiv/i.test(m[0])) e("The template has a meta http-equiv tag (refresh and similar), which is not allowed.");
  for (const m of dec.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const src = /\bsrc\s*=\s*["']([^"']*)["']/i.exec(m[1]);
    if (!src || m[2].trim()) e("The template has an inline script. Only the two shipped scripts (/shared/tds.js and /shared/blog-feed.js) may be loaded, and only with src.");
    else if (!SCRIPT_SRC.test(src[1])) e(`The template loads a script from "${src[1].slice(0, 60)}". Only /shared/tds.js and /shared/blog-feed.js are allowed.`);
  }
  if (/<script\b(?![^>]*<\/script)/i.test(dec) && (dec.match(/<script\b/gi) || []).length !== (dec.match(/<\/script\s*>/gi) || []).length) e("A script tag in the template is not closed.");
  for (const m of dec.matchAll(/<link\b[^>]*>/gi)) {
    const rel = (/\brel\s*=\s*["']?([a-z ]+)/i.exec(m[0]) || [])[1] || "", href = (/\bhref\s*=\s*["']([^"']*)["']/i.exec(m[0]) || [])[1] || "";
    if (/^stylesheet$/i.test(rel.trim())) { if (!SHEET_HREF.test(href)) e(`The template loads a stylesheet from "${href.slice(0, 60)}". Only files in /shared/ are allowed.`); }
    else if (!/^(canonical|icon|apple-touch-icon|alternate)$/i.test(rel.trim())) e(`The template has a link of kind "${rel.slice(0, 20)}", which is not allowed.`);
  }
  for (const m of dec.matchAll(/\s(src|srcset|poster|data|action|formaction|background)\s*=\s*["']([^"']*)["']/gi)) {
    const v = m[2].trim();
    if (m[1].toLowerCase() === "src" && /^\/shared\/(tds|blog-feed)\.js/.test(v)) continue;
    if (!(/^\/(?!\/)/.test(v) || /^\{\{URL\}\}\//.test(v) || /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(v))) e(`The template loads "${v.slice(0, 50)}" from outside this site (${m[1]}=). Use a path on this site.`);
  }
  for (const m of dec.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) { const g = bc.cssErrors(m[1].replace(/\{\{[A-Z_]+\}\}/g, "0"), 20000); if (g) e("A <style> block in the template is not allowed: " + g.replace(/^Custom CSS/, "its CSS")); }
  for (const m of dec.matchAll(/\sstyle\s*=\s*["']([^"']*)["']/gi)) { const g = bc.cssErrors(m[1].replace(/\{\{[A-Z_]+\}\}/g, "0"), 2000); if (g) e("A style attribute in the template is not allowed: " + g.replace(/^Custom CSS/, "its CSS")); }
  for (const m of html.matchAll(/\{\{([^}]*)\}\}/g)) if (!INDEX_PLACEHOLDERS.includes(m[1])) e(`The template has {{${m[1].slice(0, 20)}}}, which is not a placeholder. Known: ${INDEX_PLACEHOLDERS.map(x => "{{" + x + "}}").join(" ")}.`);
  for (const need of ["{{CARDS}}", "{{NAME}}"]) if (!html.includes(need)) e(`The template must contain ${need}.`);
  if (!/id\s*=\s*["']tds-header["']/.test(html) || !/id\s*=\s*["']tds-footer["']/.test(html)) e('The template must contain the header and footer places: <div id="tds-header"></div> and <div id="tds-footer"></div>.');
  if (!/<script\s+src\s*=\s*["']\/shared\/tds\.js/i.test(html)) e('The template must load <script src="/shared/tds.js"></script>.');
  if (!/<main\b[^>]*id\s*=\s*["']main["']/i.test(html) || !/tds-skip/.test(html)) e('The template must keep the "Skip to main content" link (class tds-skip) and <main id="main">.');
  return errors;
}

/* ---------- pictures and fonts ---------- */
function assetKind(buf, name) {
  const ext = (/\.([a-z0-9]+)$/i.exec(name) || [])[1] || "", k = cc.imageKind(buf);
  if (k) { const want = k === "jpg" ? /^jpe?g$/i : new RegExp("^" + k + "$", "i"); return want.test(ext) ? k : null; }
  if (/^woff2$/i.test(ext) && Buffer.isBuffer(buf) && buf.length > 12 && buf.subarray(0, 4).toString("latin1") === "wOF2") return "woff2";
  return null;
}

/* ---------- reading a whole package ---------- */
const FIXED = /^(theme\.json|brand\.json|theme\.css|LICENSE\.txt|README\.md|templates\/index\.template\.html)$/;
const ASSET = /^assets\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/, PREVIEW = /^preview\.(png|jpe?g|webp)$/;

/* inspect(zipPath, { platform, sections, categories }) -> { ok, errors, warnings, hash, size, manifest, licence, look, css, template, assets, preview, licenseText, readme, content, files, read(name) } (never throws) */
function inspect(zipPath, ctx) {
  ctx = ctx || {};
  const errors = [], warnings = [], bad = (...m) => ({ ok: false, errors: errors.concat(m), warnings, files: [] });
  let raw; try { raw = require("fs").readFileSync(zipPath); } catch { return bad("The file could not be read."); }
  if (raw.length > LIMITS.zip) return bad(`The file is larger than ${LIMITS.zip / 1048576} MB.`);
  if (raw.subarray(0, 4).toString("latin1") !== "PK\x03\x04") return bad("This is not a theme package (a .vptheme file is a zip file).");
  const hash = sha(raw), L = zip.list(zipPath, LIMITS); if (!L.ok) return { ...bad(L.error), hash };
  const names = new Map(L.entries.map(x => [x.name, x]));
  let prefix = ""; if (!names.has("theme.json")) { const m = L.entries.filter(x => /^[^/]+\/theme\.json$/.test(x.name)); if (m.length === 1) prefix = m[0].name.replace(/theme\.json$/, ""); }
  if (!names.has(prefix + "theme.json")) return { ...bad("There is no theme.json at the top of the package."), hash };
  const rel = n => n.slice(prefix.length), inPkg = L.entries.filter(x => x.name.startsWith(prefix));
  if (inPkg.length !== L.entries.length) return { ...bad("The package has files outside its one top folder."), hash };
  const get = (n, max) => zip.read(zipPath, prefix + n, max || LIMITS.one);
  const text = (n, max) => get(n, max).toString("utf8").replace(/^\uFEFF/, "");
  const assetNames = new Set(), files = [];
  for (const x of inPkg) {
    const r = rel(x.name); files.push({ name: r, size: x.size });
    if (FIXED.test(r) || PREVIEW.test(r)) continue;
    if (ASSET.test(r)) { assetNames.add(r); continue; }
    if (/^content\//.test(r)) continue;
    errors.push(`"${r}" is not a file a theme package may hold. Allowed: theme.json, brand.json, theme.css, templates/index.template.html, assets/*, preview.png/jpg/webp, LICENSE.txt, README.md and content/ (sample content).`);
  }
  if (assetNames.size > LIMITS.assets) errors.push(`Too many files in assets/ (limit ${LIMITS.assets}).`);
  const out = { hash, size: raw.length, files, read: n => get(n), warnings, errors };

  let m; if (names.get(prefix + "theme.json").size > LIMITS.manifest) errors.push("theme.json is too large."); else { try { m = JSON.parse(text("theme.json", LIMITS.manifest)); } catch { errors.push("theme.json is not valid JSON."); } }
  if (m !== undefined) { const c = checkManifest(m, ctx.platform); errors.push(...c.errors); warnings.push(...c.warnings); out.manifest = c.manifest; out.licence = c.licence; }
  const id = out.manifest && out.manifest.id;

  out.assets = [];
  for (const n of assetNames) {
    let buf; try { buf = get(n, LIMITS.asset + 1024); } catch { errors.push(`${n} could not be read.`); continue; }
    if (buf.length > LIMITS.asset) { errors.push(`${n} is larger than ${Math.round(LIMITS.asset / 1048576 * 10) / 10} MB.`); continue; }
    const k = assetKind(buf, n); if (!k) errors.push(`${n} is not a real PNG, JPG, WebP, GIF or WOFF2 file (the name must match the real type; SVG is not allowed).`); else out.assets.push({ name: n, size: buf.length, kind: k });
  }
  out.shot = null; const pv = inPkg.map(x => rel(x.name)).find(r => PREVIEW.test(r));
  if (pv) { try { const buf = get(pv, LIMITS.shot + 1024), k = cc.imageKind(buf); if (!k || buf.length > LIMITS.shot) errors.push(`${pv} must be a real picture of at most ${LIMITS.shot / 1024} KB.`); else out.shot = { name: pv, size: buf.length, kind: k }; } catch { errors.push(pv + " could not be read."); } }

  out.look = {}; if (names.has(prefix + "brand.json")) {
    let b; try { b = JSON.parse(text("brand.json", LIMITS.brand)); } catch { errors.push("brand.json is not valid JSON (or is larger than 20 KB)."); }
    if (b !== undefined) { const c = checkLook(b, assetNames); errors.push(...c.errors); warnings.push(...c.warnings); out.look = c.look; }
  }
  out.css = ""; if (names.has(prefix + "theme.css")) { try { out.css = text("theme.css", LIMITS.css + 1024); } catch { errors.push("theme.css could not be read."); } if (out.css) errors.push(...checkCss(out.css, id || "-", assetNames)); }
  out.template = ""; if (names.has(prefix + "templates/index.template.html")) { try { out.template = text("templates/index.template.html", LIMITS.html + 1024); errors.push(...checkTemplate(out.template).map(s => "templates/index.template.html: " + s)); } catch { errors.push("The home page template could not be read."); } }
  out.licenseText = ""; if (names.has(prefix + "LICENSE.txt")) { try { out.licenseText = text("LICENSE.txt", LIMITS.text).slice(0, 20000); } catch { errors.push("LICENSE.txt could not be read."); } }
  out.readme = ""; if (names.has(prefix + "README.md")) { try { out.readme = text("README.md", LIMITS.text).slice(0, 8000); } catch { /* optional */ } }
  if (out.licence && out.licence.custom && !out.licenseText) warnings.push("The licence is your own (LicenseRef-...), but there is no LICENSE.txt in the package to say what it means.");
  if (!Object.keys(out.look).length && !out.css && !out.template) errors.push("The package changes nothing: it needs a brand.json, a theme.css or a home page template.");

  /* sample content: a content bundle (the format of Admin > Content) in the content/ folder */
  out.content = null; if (names.has(prefix + "content/manifest.json")) {
    let cm; try { cm = JSON.parse(text("content/manifest.json", cc.LIMITS.manifest)); } catch { errors.push("content/manifest.json is not valid JSON."); }
    if (cm) {
      const files2 = { has: n => names.has(prefix + "content/" + n), text: n => get("content/" + n, cc.LIMITS.bodyFile).toString("utf8"), image: n => get("content/" + n, cc.LIMITS.image) };
      const v = cc.validate(cm, files2, ctx.sections || null, ctx.categories || null);
      if (v.errors.length) errors.push(...v.errors.map(s => "Sample content: " + s));
      else { const bad2 = v.items.filter(i => i.errors.length); if (bad2.length) warnings.push(`Sample content: ${bad2.length} item${bad2.length === 1 ? " has" : "s have"} a problem and will show as not importable (${bad2[0].title}: ${bad2[0].errors[0]}).`); out.content = { bundle: v.bundle, items: v.items.map(i => ({ id: i.id, type: i.type, title: i.title, destination: i.destination, ok: !i.errors.length })) }; }
    }
  } else if (inPkg.some(x => /^content\//.test(rel(x.name)))) errors.push("There is a content/ folder but no content/manifest.json.");

  /* what would a visitor meet? contrast of the palette and of theme.css (advice, never a refusal) */
  out.advice = advise(out.look, out.css);
  out.ok = !errors.length; return out;
}

function advise(look, css) {
  const pal = Object.assign({}, DEFAULT_COLORS, (look && look.colors) || {}), items = [];
  try { for (const p of contrast.paletteIssues(pal)) items.push({ kind: "palette", text: p.message || (p.label + ": contrast " + (p.ratio && p.ratio.toFixed ? p.ratio.toFixed(2) : p.ratio) + " (needs " + p.need + ")") }); } catch { /* advice only */ }
  try { if (css) for (const f of contrast.checkCss(css, pal)) items.push({ kind: f.kind || "css", text: f.message || "theme.css: low contrast" }); } catch { /* advice only */ }
  return items.slice(0, 40);
}

/* ---------- what a theme changes: the same rows the review screen draws ---------- */
function currentLook(brand) {
  const b = brand || {};
  return { colors: Object.assign({}, DEFAULT_COLORS, b.colors || {}), font: Object.assign({}, DEFAULT_FONT, b.font || {}), layout: Object.assign({}, DEFAULT_LAYOUT, b.layout || {}),
    banner: b.banner && typeof b.banner === "object" ? { enabled: !!b.banner.enabled, image: b.banner.image || "", height: bc.BANNER_HEIGHTS.includes(b.banner.height) ? b.banner.height : "medium", overlay: b.banner.overlay !== false } : { enabled: false, image: "", height: "medium", overlay: true } };
}
function newLook(look) {
  const l = look || {};
  return { colors: Object.assign({}, DEFAULT_COLORS, l.colors || {}), font: Object.assign({}, DEFAULT_FONT, l.font || {}), layout: Object.assign({}, DEFAULT_LAYOUT, l.layout || {}),
    banner: l.banner ? Object.assign({ enabled: false, image: "", height: "medium", overlay: true }, l.banner) : { enabled: false, image: "", height: "medium", overlay: true } };
}
function describe(brand, pkg) {
  const cur = currentLook(brand), look = pkg.look || {}, keep = !Object.keys(look).length, nxt = keep ? cur : newLook(look), d = { sets: {}, colors: [], layout: [] };   // a package with no brand.json (only theme.css and/or a template) leaves the look alone
  for (const k of LOOK_KEYS) d.sets[k] = keep || look[k] !== undefined ? "set" : "reset";
  d.colors = COLOR_KEYS.map(k => ({ key: k, label: COLOR_LABELS[k], from: cur.colors[k], to: nxt.colors[k], changed: cur.colors[k].toLowerCase() !== nxt.colors[k].toLowerCase() }));
  d.scheme = { from: cur.colors.scheme === "light" ? "light" : "dark", to: nxt.colors.scheme === "light" ? "light" : "dark" }; d.scheme.changed = d.scheme.from !== d.scheme.to;
  d.font = { from: cur.font.family, to: nxt.font.family, changed: cur.font.family !== nxt.font.family || cur.font.import !== nxt.font.import, downloads: !!nxt.font.import };
  d.layout = Object.keys(DEFAULT_LAYOUT).map(k => ({ key: k, label: LAYOUT_LABELS[k], from: String(cur.layout[k]), to: String(nxt.layout[k]), changed: cur.layout[k] !== nxt.layout[k] }));
  const bShow = b => b.enabled ? "on, " + b.height + (b.image ? ", " + (b.image.split("/").pop()) : "") + (b.overlay ? ", with overlay" : "") : "off";
  d.banner = { from: bShow(cur.banner), to: bShow(nxt.banner), changed: bShow(cur.banner) !== bShow(nxt.banner) || cur.banner.image !== nxt.banner.image };
  d.changedCount = d.colors.filter(x => x.changed).length + (d.scheme.changed ? 1 : 0) + (d.font.changed ? 1 : 0) + d.layout.filter(x => x.changed).length + (d.banner.changed ? 1 : 0);
  return d;
}

/* ---------- making a package ---------- */
const FIXED_DATE = new Date(2026, 0, 1, 0, 0, 0);
/* files: { "theme.json": Buffer|string, ... } -> Buffer. Sorted names and a fixed date, so packing the same folder twice gives the same bytes (and the same fingerprint). */
async function pack(files) {
  const chunks = [], w = new ZipWriter(async b => { chunks.push(Buffer.from(b)); });
  for (const n of Object.keys(files).sort()) await w.add(n, files[n], { date: FIXED_DATE });
  await w.finish(); return Buffer.concat(chunks);
}
/* the folder form of a theme (an author's working folder) -> the files map */
function readFolder(dir) {
  const fs = require("fs"), path = require("path"), out = {};
  const walk = (d, base) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name), r = base ? base + "/" + e.name : e.name; if (e.name === ".DS_Store" || e.name.startsWith(".")) continue; if (e.isSymbolicLink()) throw new Error(r + " is a link, which a theme may not contain."); if (e.isDirectory()) walk(p, r); else out[r] = fs.readFileSync(p); } };
  walk(dir, ""); return out;
}

module.exports = { LIMITS, ID, VER, RESERVED, LOOK_KEYS, COLOR_KEYS, COLOR_LABELS, DEFAULT_COLORS, DEFAULT_LAYOUT, DEFAULT_FONT, FONT_HOST, KNOWN, licence, checkManifest, checkLook, checkCss, checkTemplate, assetKind, inspect, advise, describe, currentLook, newLook, pack, readFolder, cmpVer, sha, plain };

/* VibePress languages (0.22.0).
   1. A registry of language codes (name, native name, direction) and the site's own language list (data/languages.json).
   2. Language files: app/lang/<code>.json ships with VibePress, data/lang/<code>.json belongs to the owner (survives updates, is in data backups and wins over the shipped file).
      A file maps the ENGLISH text of the screen to its translation: "Save": "Guardar". The English text is the key, so a string that has no translation simply stays English.
   3. translateHtml(): finished admin / public HTML in, translated HTML out. Text between tags and the words in placeholder, title, aria-label and alt are looked up;
      everything is HTML-escaped on the way back in; script, style, textarea, pre and code are never touched, and neither is anything inside an element marked data-nolang
      (the body of a post or page is marked, so a sentence an author wrote can never be "translated" by accident).
   4. Numbers: "History (3)" is looked up as "History ({n})" so one entry covers every count.
   Nothing here needs a library, and nothing is sent anywhere. */
"use strict";
const fs = require("fs"), path = require("path");
const store = require("./store");

const BUNDLED = path.join(__dirname, "lang");
const OWNER = () => path.join(path.dirname(store.file("languages.json")), "lang");

/* ---------- registry ---------- */
// code, English name, native name. Right-to-left languages are listed in RTL below.
const REGISTRY = [
  ["en", "English", "English"], ["es", "Spanish", "Español"], ["fr", "French", "Français"], ["de", "German", "Deutsch"], ["it", "Italian", "Italiano"],
  ["pt", "Portuguese", "Português"], ["pt-BR", "Portuguese (Brazil)", "Português (Brasil)"], ["nl", "Dutch", "Nederlands"], ["sv", "Swedish", "Svenska"], ["da", "Danish", "Dansk"],
  ["nb", "Norwegian Bokmål", "Norsk bokmål"], ["fi", "Finnish", "Suomi"], ["is", "Icelandic", "Íslenska"], ["pl", "Polish", "Polski"], ["cs", "Czech", "Čeština"],
  ["sk", "Slovak", "Slovenčina"], ["sl", "Slovenian", "Slovenščina"], ["hr", "Croatian", "Hrvatski"], ["sr", "Serbian", "Српски"], ["bg", "Bulgarian", "Български"],
  ["ro", "Romanian", "Română"], ["hu", "Hungarian", "Magyar"], ["el", "Greek", "Ελληνικά"], ["ru", "Russian", "Русский"], ["uk", "Ukrainian", "Українська"],
  ["be", "Belarusian", "Беларуская"], ["lt", "Lithuanian", "Lietuvių"], ["lv", "Latvian", "Latviešu"], ["et", "Estonian", "Eesti"], ["tr", "Turkish", "Türkçe"],
  ["ar", "Arabic", "العربية"], ["he", "Hebrew", "עברית"], ["fa", "Persian", "فارسی"], ["ur", "Urdu", "اردو"], ["ps", "Pashto", "پښتو"],
  ["hi", "Hindi", "हिन्दी"], ["bn", "Bengali", "বাংলা"], ["ta", "Tamil", "தமிழ்"], ["te", "Telugu", "తెలుగు"], ["mr", "Marathi", "मराठी"],
  ["th", "Thai", "ไทย"], ["vi", "Vietnamese", "Tiếng Việt"], ["id", "Indonesian", "Bahasa Indonesia"], ["ms", "Malay", "Bahasa Melayu"], ["tl", "Filipino", "Filipino"],
  ["zh-Hans", "Chinese (Simplified)", "简体中文"], ["zh-Hant", "Chinese (Traditional)", "繁體中文"], ["ja", "Japanese", "日本語"], ["ko", "Korean", "한국어"],
  ["sw", "Swahili", "Kiswahili"], ["af", "Afrikaans", "Afrikaans"], ["ca", "Catalan", "Català"], ["eu", "Basque", "Euskara"], ["gl", "Galician", "Galego"],
  ["cy", "Welsh", "Cymraeg"], ["ga", "Irish", "Gaeilge"], ["eo", "Esperanto", "Esperanto"], ["la", "Latin", "Latina"]
];
const RTL = new Set(["ar", "he", "fa", "ur", "ps", "sd", "ug", "yi", "dv", "ckb", "ks", "ku-Arab"]);
const RTL_SCRIPTS = new Set(["Arab", "Hebr", "Thaa", "Syrc", "Nkoo", "Adlm"]);
const BY_CODE = new Map(REGISTRY.map(x => [x[0].toLowerCase(), { code: x[0], name: x[1], native: x[2] }]));

/* a language tag: language, optional script (4 letters), optional region (2 letters or 3 digits). Returns the tag in its usual spelling, or "" */
const normalize = c => {
  const m = /^([A-Za-z]{2,3})(?:[-_]([A-Za-z]{4}))?(?:[-_]([A-Za-z]{2}|\d{3}))?$/.exec(String(c == null ? "" : c).trim());
  if (!m) return "";
  return m[1].toLowerCase() + (m[2] ? "-" + m[2][0].toUpperCase() + m[2].slice(1).toLowerCase() : "") + (m[3] ? "-" + m[3].toUpperCase() : "");
};
const primary = c => String(c || "").split("-")[0].toLowerCase();
const dirOf = c => {
  const n = normalize(c); if (!n) return "ltr";
  const p = n.split("-"); if (p[1] && p[1].length === 4) return RTL_SCRIPTS.has(p[1]) ? "rtl" : "ltr";
  return RTL.has(p[0]) || RTL.has(p[0] + "-" + (p[1] || "")) ? "rtl" : "ltr";
};
const info = c => {
  const n = normalize(c); if (!n) return null;
  const hit = BY_CODE.get(n.toLowerCase()) || BY_CODE.get(primary(n));
  return { code: n, name: hit ? hit.name + (BY_CODE.has(n.toLowerCase()) ? "" : " (" + n + ")") : n, native: hit ? hit.native : n, dir: dirOf(n), known: !!hit };
};
const registry = () => REGISTRY.map(x => ({ code: x[0], name: x[1], native: x[2], dir: dirOf(x[0]) }));

/* ---------- the site's own languages (data/languages.json) ---------- */
const MAX_LANGS = 30;
const LINK_OK = /^\/[A-Za-z0-9\-._~\/%]{0,200}$/;
const readConfig = () => {
  const raw = store.read("languages.json", {}), seen = new Set(), list = [];
  for (const x of Array.isArray(raw.list) ? raw.list : []) {
    const code = normalize(x && x.code); if (!code || seen.has(code) || list.length >= MAX_LANGS) continue; seen.add(code);
    const i = info(code), label = String((x && x.label) || "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
    const home = typeof (x && x.home) === "string" && LINK_OK.test(x.home) && !x.home.startsWith("//") ? x.home : "";
    list.push({ code, label: label || i.native, home });
  }
  let def = normalize(raw.default) || "en";
  if (!list.length) list.push({ code: def, label: info(def).native, home: "" });
  if (!seen.has(def) && list.every(l => l.code !== def)) def = list[0].code;
  const admin = normalize(raw.adminDefault) || "en";
  return { default: def, list, switcher: raw.switcher !== false, hreflang: raw.hreflang !== false, adminDefault: admin };
};
const config = () => readConfig();
const saveConfig = c => store.write("languages.json", { default: c.default, list: c.list, switcher: c.switcher !== false, hreflang: c.hreflang !== false, adminDefault: c.adminDefault || "en" });
const siteCodes = () => config().list.map(l => l.code);
const defaultLang = () => config().default;
const isMulti = () => config().list.length > 1;
/* a language an item may carry: one of the site's languages (an item that already carries another keeps it until it is changed) */
const itemLang = v => { const n = normalize(v); return n || ""; };
const effectiveLang = v => itemLang(v) || defaultLang();

/* ---------- language files ---------- */
const FILE_LIMITS = { bytes: 2 * 1048576, entries: 20000, key: 500, value: 1500 };
const cache = new Map();
const readJson = f => { try { const st = fs.statSync(f); if (!st.isFile() || st.size > FILE_LIMITS.bytes) return null; return { st, data: JSON.parse(fs.readFileSync(f, "utf8")) }; } catch { return null; } };
const cleanStrings = obj => {
  const out = Object.create(null); let n = 0;
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
  for (const k of Object.keys(obj)) {
    const v = obj[k]; if (typeof v !== "string" || !v.trim() || k.length > FILE_LIMITS.key || v.length > FILE_LIMITS.value || ++n > FILE_LIMITS.entries) continue;
    out[k.replace(/\s+/g, " ").trim()] = v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ");
  }
  return out;
};
/* loads app/lang/<code>.json, then data/lang/<code>.json on top. Returns { code, strings, meta, owner, bundled } or null */
const load = code => {
  const c = normalize(code); if (!c || c === "en") return null;
  const a = path.join(BUNDLED, c + ".json"), b = path.join(OWNER(), c + ".json"), ra = readJson(a), rb = readJson(b);
  const sig = [ra && ra.st.mtimeMs + ":" + ra.st.size, rb && rb.st.mtimeMs + ":" + rb.st.size].join("|");
  const hit = cache.get(c); if (hit && hit.sig === sig) return hit.v;
  if (!ra && !rb) { cache.set(c, { sig, v: null }); return null; }
  const strings = Object.assign(Object.create(null), cleanStrings(ra && ra.data.strings), cleanStrings(rb && rb.data.strings));
  const meta = Object.assign({}, ra && ra.data, rb && rb.data); delete meta.strings;
  const v = { code: c, strings, meta, owner: !!rb, bundled: !!ra };
  cache.set(c, { sig, v }); return v;
};
const files = dir => { try { return fs.readdirSync(dir).filter(f => /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,4}){0,2}\.json$/.test(f)).map(f => f.slice(0, -5)); } catch { return []; } };
const available = () => [...new Set(files(BUNDLED).concat(files(OWNER())).map(normalize).filter(c => c && c !== "en"))].sort();
const source = () => { const r = readJson(path.join(BUNDLED, "en.json")); return r && r.data && r.data.strings ? r.data : { strings: {}, client: [] }; };   // the English catalogue made by plugin-kit/vp-i18n.js

/* ---------- looking a string up ---------- */
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", larr: "\u2190", rarr: "\u2192", uarr: "\u2191", darr: "\u2193", middot: "\u00b7", copy: "\u00a9", hellip: "\u2026", mdash: "\u2014", ndash: "\u2013", times: "\u00d7", check: "\u2713", laquo: "\u00ab", raquo: "\u00bb", bull: "\u2022", rsquo: "\u2019", lsquo: "\u2018", ldquo: "\u201c", rdquo: "\u201d", hearts: "\u2665" };
/* decode a text node; null when it holds an entity we do not know (such a text is left alone) */
const decode = s => {
  let bad = false;
  const out = String(s).replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m, e) => {
    if (e[0] === "#") { try { return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)); } catch { bad = true; return m; } }
    const v = NAMED[e.toLowerCase()]; if (v === undefined) { bad = true; return m; } return v;
  });
  return bad || /&[a-z#]/i.test(out) && /&(#x[0-9a-f]+|#\d+|[a-z]{2,8});/i.test(out) ? null : out;
};
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const KEY_NUM = /\d+/g;
const lookup = (strings, key) => {
  if (key in strings) return strings[key];
  const nums = key.match(KEY_NUM); if (!nums) return undefined;
  const pat = key.replace(KEY_NUM, "{n}"); if (!(pat in strings)) return undefined;
  let i = 0; return strings[pat].replace(/\{(n|[1-9])\}/g, (m, k) => { const v = k === "n" ? nums[i++] : nums[+k - 1]; return v === undefined ? m : v; });
};
const hasLetter = s => /[A-Za-z\u00c0-\u024f]/.test(s);
const missing = new Map();                                   // lang -> Map(key -> count): what was shown untranslated, newest 300 kinds (memory only)
const noteMissing = (lang, key) => {
  let m = missing.get(lang); if (!m) missing.set(lang, m = new Map());
  if (m.has(key)) m.set(key, m.get(key) + 1); else if (m.size < 300) m.set(key, 1);
};
const seenMissing = lang => [...(missing.get(lang) || new Map()).entries()].sort((a, b) => b[1] - a[1]);
const clearMissing = lang => missing.delete(lang);

/* t("Save changes") for a message made in code: plain text in, plain text out ({name} placeholders from vars) */
const translator = lang => {
  const L = load(lang);
  return (s, vars) => {
    const key = String(s).replace(/\s+/g, " ").trim(); let out = key;
    if (L) { const v = lookup(L.strings, key); if (v !== undefined) out = v; else noteMissing(L.code, key); }
    return vars ? out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : out;
  };
};

const ATTRS = /(\s(?:placeholder|title|aria-label|alt)\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi;
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const TOKEN = /<!--[\s\S]*?-->|<(script|style|textarea|pre|code)\b[^>]*>[\s\S]*?<\/\1\s*>|<\/?[A-Za-z][^>]*>|[^<]+|</g;

/* translateHtml(html, lang) -> html. English (or a language with no file) returns the input unchanged. */
const translateHtml = (html, lang, opts) => {
  const L = load(lang); if (!L || typeof html !== "string" || !html) return html;
  if (opts && opts.bodyOnly) {                                  // public pages: the <head> (title, description, share tags) is the author's, only the page chrome is translated
    const at = html.search(/<body[\s>]/i); return at > 0 ? html.slice(0, at) + translateHtml(html.slice(at), lang, Object.assign({}, opts, { bodyOnly: false })) : html;
  }
  const S = L.strings, record = !opts || opts.record !== false;
  const one = text => {                                        // a text node: keeps the spaces around it, escapes what it puts in
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text); if (!m[2] || !hasLetter(m[2])) return text;
    const plain = decode(m[2]); if (plain === null) return text;
    const key = plain.replace(/\s+/g, " "), v = lookup(S, key);
    if (v === undefined) { if (record) noteMissing(L.code, key); return text; }
    return m[1] + esc(v) + m[3];
  };
  const attrs = tag => tag.replace(ATTRS, (all, pre, dq, sq) => {
    const raw = dq !== undefined ? dq : sq, plain = decode(raw); if (plain === null || !hasLetter(plain)) return all;
    const key = plain.replace(/\s+/g, " ").trim(), v = lookup(S, key); if (v === undefined) { if (record && key.length > 1) noteMissing(L.code, key); return all; }
    return pre + '"' + esc(v) + '"';
  });
  let out = "", skip = null, depth = 0, title = false;
  for (const tok of html.match(TOKEN) || []) {
    if (tok[0] !== "<" || tok.length === 1) {
      if (skip) out += tok;
      else if (title) out += tok.split(" | ").map((p, i, a) => one(p)).join(" | ");   // <title>Page | Site name</title>: each part on its own
      else out += one(tok);
      continue;
    }
    if (tok.startsWith("<!--")) { out += tok; continue; }
    const m = /^<(\/?)([A-Za-z][A-Za-z0-9-]*)/.exec(tok);
    if (!m) { out += tok; continue; }                          // script/style/textarea/pre/code blocks and anything odd: untouched
    const closing = m[1] === "/", name = m[2].toLowerCase();
    if (/^<(script|style|textarea|pre|code)\b/i.test(tok) && !closing && /<\/(script|style|textarea|pre|code)\s*>$/i.test(tok)) { out += skip ? tok : attrs(tok.slice(0, tok.indexOf(">") + 1)) + tok.slice(tok.indexOf(">") + 1); continue; }
    if (skip) {                                                // inside data-nolang: copy, and watch for the end of that element
      out += tok; if (name === skip && !VOID.has(name)) { if (closing) { if (--depth === 0) skip = null; } else if (!/\/>$/.test(tok)) depth++; }
      continue;
    }
    if (closing) { if (name === "title") title = false; out += tok; continue; }
    if (/\sdata-nolang(\s|=|>|\/)/i.test(tok) && !VOID.has(name) && !/\/>$/.test(tok)) { skip = name; depth = 1; out += tok; continue; }
    if (name === "title") title = true;
    let t = attrs(tok);
    if (name === "input" && /\stype\s*=\s*["']?(submit|button|reset)\b/i.test(t)) t = t.replace(/(\svalue\s*=\s*)(?:"([^"]*)"|'([^']*)')/i, (all, pre, dq, sq) => { const plain = decode(dq !== undefined ? dq : sq); if (plain === null) return all; const v = lookup(S, plain.replace(/\s+/g, " ").trim()); return v === undefined ? all : pre + '"' + esc(v) + '"'; });
    out += t;
  }
  return out;
};

/* the words the browser scripts of the admin need (page editor, menu editor, ...): a JSON text safe to put inside <script type="application/json"> */
const dictCache = new WeakMap();
const clientDict = lang => {
  const L = load(lang); if (!L) return "";
  if (dictCache.has(L)) return dictCache.get(L);
  const o = {}; for (const k of (source().client || [])) if (L.strings[k]) o[k] = L.strings[k];
  const v = Object.keys(o).length ? JSON.stringify(o).replace(/</g, "\\u003c").replace(/\u2028|\u2029/g, " ") : ""; dictCache.set(L, v); return v;
};

/* a finished admin page in a language: translated, and the browser dictionary + script added for what scripts draw later */
const finishAdmin = (html, lang) => {
  if (!load(lang)) return html;
  html = translateHtml(html, lang, {}); const d = clientDict(lang);
  return d ? html.replace("</body>", () => `<script id="vp-dict" type="application/json">${d}</script><script src="/shared/i18n-client.js"></script></body>`) : html;
};

/* the words the public header, footer and search page need in the browser (render-site.js puts them into shared/tds.js, only for the site's languages) */
const PUBLIC = [
  "Back To {name}", "Menu", "Close", "Skip to main content", "Powered by VibePress", "Back to top", "Main", "sub-menu", "(opens in a new tab)", "Dashboard",
  "Search this site", "Search", "Search {name}", "Language", "Page", "Blog post", "App", "PDF", "Pages", "Blog posts", "Apps", "PDFs", "All", "All languages", "Only this language",
  "{n} result", "{n} results", "Type a word or two above. Use quotes to find an exact phrase.", "Nothing found. Try fewer or different words.", "Show more",
  "No readable text in this PDF; found by its title.", "Home"
];
const publicStrings = codes => {
  const out = {};
  for (const c of codes) {
    const L = load(c); if (!L) continue; const o = {};
    for (const k of PUBLIC) if (L.strings[k]) o[k] = L.strings[k];
    if (Object.keys(o).length) out[c] = o;
  }
  return out;
};

/* ---------- how complete is a language ---------- */
const stats = code => {
  const src = source(), keys = Object.keys(src.strings), L = load(code);
  if (!L) return { total: keys.length, done: 0, pct: 0, publicDone: 0, publicTotal: PUBLIC.length };
  const done = keys.filter(k => k in L.strings).length;
  return { total: keys.length, done, pct: keys.length ? Math.round(done * 100 / keys.length) : 0, publicDone: PUBLIC.filter(k => k in L.strings).length, publicTotal: PUBLIC.length };
};

/* ---------- an uploaded language file ---------- */
const checkFile = (text, wantCode) => {
  if (Buffer.byteLength(String(text)) > FILE_LIMITS.bytes) return { ok: false, error: "That file is over 2 MB." };
  let j; try { j = JSON.parse(String(text).replace(/^\uFEFF/, "")); } catch { return { ok: false, error: "That is not a JSON file." }; }
  if (!j || typeof j !== "object" || Array.isArray(j) || !j.strings || typeof j.strings !== "object" || Array.isArray(j.strings)) return { ok: false, error: "A language file is a JSON object with a \"strings\" list (English text: translation)." };
  const code = normalize(wantCode || j.code); if (!code) return { ok: false, error: "The file needs a language code such as es or pt-BR." };
  if (code === "en") return { ok: false, error: "English is the source language and has no file." };
  const strings = cleanStrings(j.strings), n = Object.keys(strings).length;
  if (Object.keys(j.strings).length > FILE_LIMITS.entries) return { ok: false, error: "More than " + FILE_LIMITS.entries + " strings." };
  if (!n) return { ok: false, error: "The file has no usable translations." };
  const i = info(code), native = String(j.native || i.native).replace(/[\u0000-\u001f\u007f<>]/g, " ").trim().slice(0, 40) || i.native;
  const name = String(j.name || i.name).replace(/[\u0000-\u001f\u007f<>]/g, " ").trim().slice(0, 60) || i.name;
  return { ok: true, code, count: n, file: { vibepress_language: 1, code, name, native, dir: dirOf(code), note: String(j.note || "").replace(/[\u0000-\u001f\u007f<>]/g, " ").trim().slice(0, 200), strings } };
};
const saveOwner = (code, file) => {
  const d = OWNER(); fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  const f = path.join(d, code + ".json"), t = f + ".tmp"; fs.writeFileSync(t, JSON.stringify(file, null, 2), { mode: 0o600 }); fs.renameSync(t, f); cache.delete(code);
};
const removeOwner = code => { try { fs.unlinkSync(path.join(OWNER(), normalize(code) + ".json")); cache.delete(normalize(code)); return true; } catch { return false; } };
/* a file to translate: every English string, empty where a language file has nothing yet */
const template = code => {
  const src = source(), L = load(code), strings = {};
  for (const k of Object.keys(src.strings)) strings[k] = L && k in L.strings ? L.strings[k] : "";
  const i = info(code) || { name: code, native: code };
  return { vibepress_language: 1, code: normalize(code) || code, name: i.name, native: i.native, note: "Fill in the empty strings. Keep {n} and {name} exactly as they are.", strings };
};

/* which admin language a signed-in person sees: their own choice, else the site's admin default, else English */
const adminLang = user => {
  const have = new Set(available());
  const mine = normalize(user && user.lang); if (mine && (mine === "en" || have.has(mine))) return mine;
  const d = config().adminDefault; return d === "en" || have.has(d) ? d : "en";
};

module.exports = { REGISTRY, registry, info, normalize, primary, dirOf, config, saveConfig, siteCodes, defaultLang, isMulti, itemLang, effectiveLang, MAX_LANGS,
  load, available, source, translator, translateHtml, clientDict, finishAdmin, decode, esc, lookup, PUBLIC, publicStrings, stats, checkFile, saveOwner, removeOwner, template, adminLang,
  seenMissing, clearMissing, noteMissing, FILE_LIMITS, BUNDLED, OWNER };

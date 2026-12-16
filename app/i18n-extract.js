/* Finds the English text of the admin and public screens in VibePress's own source, so it can be put into language files (app/lang/en.json).
   Used by plugin-kit/vp-i18n.js and by the test that fails when en.json is out of date.
   What is collected:
   1. text between HTML tags and the words in placeholder, title, aria-label and alt, from every string and template in the source
      (a text that has ${...} in the middle is left out: it cannot be looked up as one piece; the Languages page lists what was actually shown untranslated);
   2. whole-sentence strings (a capital letter, a space, ends with . ! or ?) which are the messages shown to people;
   3. the first argument of page("...") and h1("..."), and every string in the files listed in ALL;
   4. app/lang/en-extra.json: strings seen only when a screen is drawn (kept by hand, see the tool's "extras" command).
   Numbers are written as {n} so one entry covers every count. */
"use strict";
const fs = require("fs"), path = require("path");
const { decode } = require("./i18n");

const UNESC = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", "0": "\0" };
const REGEX_AFTER = new Set(["", "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);

/* a small reader of JavaScript: finds string and template literals, skips comments and regular expressions */
const lex = src => {
  const n = src.length, out = [];
  const readString = (i, q) => {                      // src[i] is the opening quote; returns [value, next index]
    let v = "", j = i + 1;
    while (j < n && src[j] !== q) {
      if (src[j] === "\n") return [null, j];
      if (src[j] === "\\") { const e = src[j + 1]; if (e === "u" && src[j + 2] === "{") { const k = src.indexOf("}", j); v += String.fromCodePoint(parseInt(src.slice(j + 3, k), 16) || 63); j = k + 1; continue; }
        if (e === "u") { v += String.fromCharCode(parseInt(src.slice(j + 2, j + 6), 16) || 63); j += 6; continue; }
        if (e === "x") { v += String.fromCharCode(parseInt(src.slice(j + 2, j + 4), 16) || 63); j += 4; continue; }
        if (e === "\n") { j += 2; continue; }
        v += e in UNESC ? UNESC[e] : e; j += 2; continue; }
      v += src[j++];
    }
    return [v, j + 1];
  };
  const template = i => {                             // src[i] is the backtick; returns the next index
    const chunks = []; let cur = ""; i++;
    while (i < n && src[i] !== "`") {
      if (src[i] === "\\") { const e = src[i + 1]; cur += e in UNESC ? UNESC[e] : e; i += 2; }
      else if (src[i] === "$" && src[i + 1] === "{") { chunks.push(cur); cur = ""; i = scan(i + 2, true); }
      else cur += src[i++];
    }
    chunks.push(cur); out.push({ kind: "t", chunks }); return i + 1;
  };
  const scan = (i, inExpr) => {
    let depth = 0, prev = "";
    while (i < n) {
      const c = src[i], d = src[i + 1];
      if (c === "/" && d === "/") { while (i < n && src[i] !== "\n") i++; continue; }
      if (c === "/" && d === "*") { const e = src.indexOf("*/", i + 2); i = e < 0 ? n : e + 2; continue; }
      if (c === '"' || c === "'") { const [v, j] = readString(i, c); if (v !== null) out.push({ kind: "s", value: v }); i = j; prev = c; continue; }
      if (c === "`") { i = template(i); prev = "`"; continue; }
      if (c === "/") {
        const tail = src.slice(Math.max(0, i - 9), i).trimEnd();
        if (REGEX_AFTER.has(prev) || /(?:^|[^\w$])(?:return|typeof|case|in|of|void|delete|else)$/.test(tail)) {
          let j = i + 1, cls = false; while (j < n && src[j] !== "\n") { if (src[j] === "\\") { j += 2; continue; } if (src[j] === "[") cls = true; else if (src[j] === "]") cls = false; else if (src[j] === "/" && !cls) break; j++; }
          i = j + 1; while (/[a-z]/.test(src[i] || "")) i++; prev = ")"; continue;
        }
      }
      if (c === "{") depth++;
      else if (c === "}") { if (inExpr && depth === 0) return i + 1; depth--; }
      if (!/\s/.test(c)) prev = c; i++;
    }
    return i;
  };
  scan(0, false); return out;
};

const hasLetter = s => /[A-Za-z\u00c0-\u024f]/.test(s);
const CODEY = /[{};=]|=>|\(\)|\$\{|&&|\|\|/;
const SKIP_TAGS = new Set(["script", "style", "textarea", "pre", "code", "svg", "path"]);
const NUM = /\d+/g;
const norm = s => s.replace(/\s+/g, " ").trim();
const key = s => norm(s).replace(NUM, "{n}");
const SENTENCE = /^[A-Z][^<>{}\n\\]{5,300}[.!?]$/;

const fromHtml = (chunk, add) => {
  const re = /<(\/?)([A-Za-z][\w-]*)\b[^<>]*>([^<>]+)(?=<)/g; let m;
  while ((m = re.exec(chunk))) {
    if (SKIP_TAGS.has(m[2].toLowerCase())) continue;
    const t = decode(m[3]); if (t === null) continue;
    const s = norm(t); if (s.length < 2 || s.length > 400 || !hasLetter(s) || CODEY.test(s) || /^[#.\/]|^[\w-]+:\/\//.test(s)) continue;
    add(s);
  }
  const ar = /\s(?:placeholder|title|aria-label|alt)\s*=\s*(?:"([^"<>]*)"|'([^'<>]*)')/g;
  while ((m = ar.exec(chunk))) {
    const t = decode(m[1] !== undefined ? m[1] : m[2]); if (t === null) continue;
    const s = norm(t); if (s.length < 2 || s.length > 200 || !hasLetter(s) || CODEY.test(s) || /^[#.\/]|^[\w-]+:\/\//.test(s)) continue;
    add(s);
  }
};

/* which files are read, and how */
const SERVER_DIRS = ["app", "app/plugins"];
const CLIENT_FILES = ["templates/static/shared/admin-blocks.js", "templates/static/shared/admin-bulk.js", "templates/static/shared/admin-copy.js", "templates/static/shared/admin-images.js",
  "templates/static/shared/admin-menu.js", "templates/static/shared/admin-theme.js", "templates/static/shared/admin-autosave.js", "templates/static/shared/blog-schedule.js", "templates/static/shared/page-editor.js", "templates/static/shared/page-editor-boot.js"];
const ALL = new Set(["adminnav.js"]);                  // every word-like string in these files is screen text
const SKIP_FILES = new Set(["i18n.js", "i18n-extract.js", "package-lock.json"]);

const extractSource = (text, file, opts) => {
  const found = new Set(), add = s => found.add(key(s)), whole = ALL.has(file);
  for (const lit of lex(text)) {
    const chunks = lit.kind === "t" ? lit.chunks : [lit.value];
    for (const c of chunks) {
      if (c.indexOf("<") >= 0 || /\s(?:placeholder|title|aria-label|alt)=/.test(c)) fromHtml(c, add);
    }
    const single = lit.kind === "t" ? (lit.chunks.length === 1 ? lit.chunks[0] : null) : lit.value;
    if (single !== null && single.indexOf("<") < 0) {
      const s = norm(single);
      if (s.length >= 6 && s.indexOf(" ") > 0 && SENTENCE.test(s) && !CODEY.test(s)) add(s);
      else if (whole && s.length >= 2 && s.length <= 120 && hasLetter(s) && !/^[\/#.@]|^var\(|^https?:|[\/\\=_{}$]|\.js$|^[a-z0-9-]+$/.test(s)) add(s);
    }
  }
  // the title given to page(...) and h1(...)
  const re = /\b(?:page|h1)\(\s*(["'])([^"'\\\n]{2,80})\1/g; let m;
  while ((m = re.exec(text))) if (hasLetter(m[2]) && !CODEY.test(m[2])) add(m[2]);
  return found;
};

const listJs = dir => { try { return fs.readdirSync(dir).filter(f => /\.js$/.test(f) && !SKIP_FILES.has(f)).map(f => path.join(dir, f)); } catch { return []; } };

/* extract(root) -> { strings: [...], client: [...] } (sorted by first appearance, files in a fixed order) */
const extract = root => {
  const all = new Map(), client = new Set(); let extra = [];
  const take = (file, set, isClient) => { for (const k of set) { if (!all.has(k)) all.set(k, file); if (isClient) client.add(k); } };
  for (const d of SERVER_DIRS) for (const f of listJs(path.join(root, d)).sort()) take(path.relative(root, f), extractSource(fs.readFileSync(f, "utf8"), path.basename(f)), false);
  for (const f of CLIENT_FILES) { const p = path.join(root, f); if (fs.existsSync(p)) take(f, extractSource(fs.readFileSync(p, "utf8"), path.basename(p)), true); }
  try { const j = JSON.parse(fs.readFileSync(path.join(root, "app/lang/en-extra.json"), "utf8")); extra = Array.isArray(j.strings) ? j.strings : []; for (const s of extra) if (typeof s === "string" && s.trim()) take("en-extra.json", [key(s)], false);
        for (const s of (Array.isArray(j.client) ? j.client : [])) if (typeof s === "string" && s.trim()) take("en-extra.json", [key(s)], true); } catch { /* no extras file */ }
  const { PUBLIC } = require("./i18n");
  for (const s of PUBLIC) if (!all.has(s)) all.set(s, "i18n.js (public)");
  return { strings: [...all.keys()], client: [...client].filter(k => all.has(k)), files: Object.fromEntries([...all.entries()]) };
};

const build = root => {
  const r = extract(root), strings = {}; for (const k of r.strings) strings[k] = k;
  return { vibepress_language: 1, code: "en", name: "English", native: "English", note: "The source catalogue made by plugin-kit/vp-i18n.js: every English text VibePress can show. Do not edit by hand; run `node plugin-kit/vp-i18n.js extract`.", client: r.client, strings };
};

module.exports = { lex, extractSource, extract, build, key };

/* Responsive pictures: makes several widths of one picture (WebP, and AVIF if switched on), names and removes the files that belong to
   one picture, and adds srcset to <img> tags that point at a picture of the image library.

   Files of one library picture (id = 16 hex characters):
     <id>.webp            the main picture, at most 1600 px wide (this name is what posts, pages and apps already point at)
     <id>-t.webp          480 px teaser used by blog lists and the home page (made since 0.6.x, kept as is)
     <id>-<w>.webp        the extra sizes, w from imagesettings.ALLOWED
     <id>.avif, <id>-<w>.avif   only when AVIF output is on
   What exists for each picture is written into its entry in uploads.json (w, h, variants, avif), so rendering never has to look at the disk.
   Old pictures have no such entry data: they get no srcset until "Make sizes for existing pictures" has run. GIFs are never resized (they may move). */
const fs = require("fs"), path = require("path");
let sharp = null; try { sharp = require("sharp"); } catch { /* optional: without it pictures are saved as uploaded, with no extra sizes */ }
const store = require("./store"), { inside } = require("./safepath"), S = require("./imagesettings");

exports.available = () => !!sharp;
const ID_RE = /^[0-9a-f]{16}$/;

/* ---------- making the files ---------- */
// The extra sizes (and AVIF) of a picture: src() makes a fresh sharp pipeline of the picture, width is the width of the main picture.
const extras = async (src, width, { widths = [], avif = false }) => {
  const out = { variants: [], avif: null };
  const wanted = S.ALLOWED.filter(w => widths.includes(w) && w < width * 0.92);          // a size barely smaller than the picture is not worth a file
  for (const w of wanted) out.variants.push({ w, buf: await src().resize({ width: w }).webp({ quality: 80 }).toBuffer() });
  if (avif) {
    try {
      const a = { main: await src().resize({ width: S.MAX_WIDTH, withoutEnlargement: true }).avif({ quality: 50, effort: 4 }).toBuffer(), variants: [] };
      for (const v of out.variants) a.variants.push({ w: v.w, buf: await src().resize({ width: v.w }).avif({ quality: 50, effort: 4 }).toBuffer() });
      out.avif = a;
    } catch (e) { out.avifError = String(e && e.message || e).slice(0, 120); }            // AVIF is a bonus: a failure never loses the picture
  }
  return out;
};
// input: the picture as uploaded. Returns { main: {buf, w, h}, variants: [{w, buf}], avif: { main, variants } | null, avifError }.
exports.make = async (input, opts = {}) => {
  const src = () => sharp(input).rotate();                                   // rotate() applies the camera's turn flag; sharp drops metadata (like GPS) by default
  const m = await src().resize({ width: S.MAX_WIDTH, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
  return Object.assign({ main: { buf: m.data, w: m.info.width, h: m.info.height } }, await extras(src, m.info.width, opts));
};
// The same extras made from a picture that is already stored (the main file is not touched). Used by "Update sizes for existing pictures".
exports.extrasFrom = async (mainBuf, opts = {}) => {
  const meta = await sharp(mainBuf).metadata(), src = () => sharp(mainBuf);
  return Object.assign({ main: { buf: mainBuf, w: meta.width, h: meta.height } }, await extras(src, meta.width, opts));
};
exports.avifSupported = () => !!(sharp && sharp.format && sharp.format.heif && sharp.format.heif.output && (sharp.format.heif.output.alias || []).includes("avif"));

// Writes the extra files of a made picture next to the main one (the caller writes the main file) and returns the entry fields to store.
exports.writeExtras = (dir, name, made) => {
  const id = name.slice(0, 16);
  if (!ID_RE.test(id)) throw new Error("bad name");
  for (const v of made.variants) fs.writeFileSync(inside(dir, `${id}-${v.w}.webp`), v.buf, { mode: 0o644 });
  if (made.avif) {
    fs.writeFileSync(inside(dir, `${id}.avif`), made.avif.main, { mode: 0o644 });
    for (const v of made.avif.variants) fs.writeFileSync(inside(dir, `${id}-${v.w}.avif`), v.buf, { mode: 0o644 });
  }
  return { w: made.main.w, h: made.main.h, variants: made.variants.map(v => v.w), avif: !!made.avif };
};

// Every file name that can belong to one library picture (used to delete them all, and to add up their size).
exports.fileSet = name => {
  const id = String(name).slice(0, 16); if (!ID_RE.test(id)) return [];
  const l = [String(name), `${id}.webp`, `${id}-t.webp`, `${id}.avif`];
  for (const w of S.ALLOWED) l.push(`${id}-${w}.webp`, `${id}-${w}.avif`);
  return Array.from(new Set(l));
};
// Removes the extra sizes and AVIF files of a picture but keeps the main file and the teaser.
exports.removeExtras = (dir, name) => { const id = String(name).slice(0, 16); for (const f of exports.fileSet(name)) { if (f === String(name) || f === `${id}-t.webp`) continue; try { fs.unlinkSync(inside(dir, f)); } catch { /* not there */ } } };
exports.removeFiles = (dir, name) => { for (const f of exports.fileSet(name)) { try { fs.unlinkSync(inside(dir, f)); } catch { /* not there */ } } };
exports.sizeOf = (dir, name) => { let n = 0, files = 0; for (const f of exports.fileSet(name)) { try { n += fs.statSync(inside(dir, f)).size; files++; } catch { /* not there */ } } return { bytes: n, files }; };

/* ---------- reading what exists (cached by file size and time) ---------- */
let recCache = { key: "", map: new Map() }, cfgCache = { key: "", cfg: S.clean({}) };
const statKey = f => { try { const s = fs.statSync(f); return s.size + ":" + s.mtimeMs; } catch { return "none"; } };
const records = () => {
  const key = statKey(store.file("uploads.json"));
  if (key !== recCache.key) {
    const map = new Map();
    for (const r of key === "none" ? [] : store.read("uploads.json", [])) if (r && /^[0-9a-f]{16}\.(jpg|png|webp|gif)$/.test(String(r.name))) map.set(r.name.slice(0, 16), r);
    recCache = { key, map };
  }
  return recCache.map;
};
const settings = () => { const key = statKey(store.file("images.json")); if (key !== cfgCache.key) cfgCache = { key, cfg: S.read() }; return cfgCache.cfg; };
exports.records = records;

// The numbers in an entry are checked before they go into HTML: an entry that was edited by hand cannot put anything odd into a page.
const infoOf = r => {
  const n = v => { const x = Math.floor(Number(v)); return x >= 1 && x <= 20000 ? x : 0; };
  const widths = Array.isArray(r.variants) ? r.variants.map(Number).filter(w => S.ALLOWED.includes(w)).sort((a, b) => a - b) : [];
  return { w: n(r.w), h: n(r.h), variants: widths, avif: r.avif === true };
};
exports.infoOf = infoOf;

/* ---------- srcset in HTML ---------- */
const IMG = /<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;                        // one <img> tag; quote marks inside an attribute value are skipped over
const SRC = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
const MAX_TAGS = 500;                                                        // work limit per page text

/* html: a string. opts.picture: wrap in <picture> with an AVIF source when the picture has AVIF files (only for text VibePress has already cleaned).
   opts.dimensions: also add width and height (a page's own CSS may stretch pictures, so this is only for cleaned Markdown text).
   Only tags whose src is exactly /uploads/<16 hex>.webp of a known library picture, and that have no srcset of their own, are touched. */
exports.enhance = (html, opts = {}) => {
  if (typeof html !== "string" || !/<img/i.test(html)) return html;
  const recs = records(); if (!recs.size) return html;
  const sizes = opts.sizes || settings().sizes;
  let done = 0;
  return html.replace(IMG, tag => {
    if (done >= MAX_TAGS || /\ssrcset\s*=/i.test(tag)) return tag;
    const m = SRC.exec(tag); if (!m) return tag;
    const hit = /^\/uploads\/([0-9a-f]{16})\.webp$/.exec(m[1] !== undefined ? m[1] : m[2]); if (!hit) return tag;
    const rec = recs.get(hit[1]); if (!rec || rec.name !== hit[1] + ".webp") return tag;
    const info = infoOf(rec), id = hit[1];
    const add = [];
    if (info.variants.length && info.w) {
      const list = info.variants.map(w => `/uploads/${id}-${w}.webp ${w}w`).concat(`/uploads/${id}.webp ${info.w}w`).join(", ");
      add.push(` srcset="${list}" sizes="${sizes}"`);
    }
    if (opts.dimensions && info.w && info.h && !/\s(?:width|height)\s*=/i.test(tag)) add.push(` width="${info.w}" height="${info.h}"`);
    if (!add.length && !(opts.picture && info.avif)) return tag;
    done++;
    let out = add.length ? tag.replace(/\s*\/?>$/, end => add.join("") + end) : tag;
    if (opts.picture && info.avif && info.w) {
      const alist = info.variants.map(w => `/uploads/${id}-${w}.avif ${w}w`).concat(`/uploads/${id}.avif ${info.w}w`).join(", ");
      out = `<picture><source type="image/avif" srcset="${alist}" sizes="${sizes}">${out}</picture>`;
    }
    return out;
  });
};

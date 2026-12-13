/* The theme catalogue: a folder with catalog.json and the .vptheme files it lists (<id>/<version>.vptheme). Two places are read, both read-only:
     1. the catalogue that ships with VibePress (app/catalogue/), and
     2. a SHARED one, when the host points VP_THEME_CATALOG at a folder (for example one folder for every site on a VPHost server).
   Every file is checked against the SHA-256 listed for it before it is used, and then goes through the same review screen as a file you upload.
   This module only READS. Nothing is fetched from the internet. */
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const pkg = require("./themepkg");
const FILE = /^[a-z][a-z0-9-]{2,29}\/\d{1,3}\.\d{1,3}\.\d{1,3}\.vptheme$/, HASH = /^[0-9a-f]{64}$/;
const txt = (x, n) => String(x == null ? "" : x).replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, n);
const dirs = () => [{ source: "bundled", label: "Ships with VibePress", dir: process.env.VP_BUNDLED_THEMES || path.join(__dirname, "catalogue") }].concat(process.env.VP_THEME_CATALOG ? [{ source: "shared", label: "Shared by your host", dir: String(process.env.VP_THEME_CATALOG) }] : []);

function readDir(d) {
  let j = {}; try { const f = path.join(d.dir, "catalog.json"); if (fs.statSync(f).size <= 1048576) j = JSON.parse(fs.readFileSync(f, "utf8")); } catch { /* no list here */ }
  const seen = new Set(), themes = [];
  for (const t of Array.isArray(j.themes) ? j.themes : []) {
    if (!t || !pkg.ID.test(String(t.id)) || !pkg.VER.test(String(t.version)) || !HASH.test(String(t.hash)) || !FILE.test(String(t.file)) || t.file !== `${t.id}/${t.version}.vptheme`) continue;
    if (seen.has(t.id + "@" + t.version)) continue; seen.add(t.id + "@" + t.version);
    const L = pkg.licence(t.license);
    themes.push({ id: t.id, name: txt(t.name, 60) || t.id, version: t.version, author: txt(t.author, 60), description: txt(t.description, 300), license: L.ok ? L.id : "", licenseName: L.ok ? L.name : "", hash: t.hash, file: t.file, size: Number(t.size) || 0,
      scheme: t.scheme === "light" ? "light" : "dark", hasTemplate: !!t.hasTemplate, hasContent: !!t.hasContent, note: txt(t.note, 300), source: d.source, sourceLabel: d.label, base: d.dir });
  }
  return { available: fs.existsSync(path.join(d.dir, "catalog.json")), policy: j.policy === "approved-only" ? "approved-only" : "open", themes };
}

/* { shared: bool, policy, themes: [...] } (never throws). A theme listed by both places is shown once, from the shared one. */
function read() {
  const all = dirs().map(d => ({ d, r: readDir(d) })), by = new Map();
  for (const { r } of all) for (const t of r.themes) by.set(t.id + "@" + t.version, t);
  const shared = all.find(x => x.d.source === "shared");
  return { shared: !!(shared && shared.r.available), policy: shared && shared.r.available ? shared.r.policy : "open", themes: [...by.values()].sort((a, b) => a.name.localeCompare(b.name) || pkg.cmpVer(b.version, a.version)) };
}
const get = (id, version) => read().themes.find(t => t.id === id && (!version || t.version === version)) || null;
const blocksUploads = () => { const c = read(); return c.shared && c.policy === "approved-only"; };

/* The bytes of a catalogue theme, checked against the listed fingerprint. Throws a message fit for the admin. */
function open(entry) {
  const base = path.resolve(entry.base), file = path.resolve(base, entry.file);
  if (!file.startsWith(base + path.sep)) throw new Error("The catalogue points outside its folder.");
  let st; try { st = fs.lstatSync(file); } catch { throw new Error("The catalogue file is missing on this server."); }
  if (!st.isFile() || st.size > pkg.LIMITS.zip) throw new Error("The catalogue file is not usable.");
  const buf = fs.readFileSync(file);
  if (crypto.createHash("sha256").update(buf).digest("hex") !== entry.hash) throw new Error("The catalogue file does not match its fingerprint, so it was not used.");
  return buf;
}

/* For authors and hosts: builds catalog.json for a folder of <id>/<version>.vptheme files. Returns { themes, problems }. */
function build(dir, platform) {
  const themes = [], problems = [];
  for (const id of fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => pkg.ID.test(n)) : []) for (const f of fs.readdirSync(path.join(dir, id)).filter(n => /\.vptheme$/.test(n)).sort()) {
    const p = path.join(dir, id, f), r = pkg.inspect(p, { platform });
    if (!r.ok) { problems.push(`${id}/${f}: ${r.errors[0]}`); continue; }
    const m = r.manifest;
    if (m.id !== id || `${m.version}.vptheme` !== f) { problems.push(`${id}/${f}: theme.json says ${m.id} ${m.version}, which does not match the file name.`); continue; }
    themes.push({ id, name: m.name, version: m.version, author: m.author, description: m.description, license: m.license, hash: r.hash, file: `${id}/${f}`, size: r.size, scheme: (r.look.colors && r.look.colors.scheme) === "light" ? "light" : "dark", hasTemplate: !!r.template, hasContent: !!r.content });
  }
  return { themes, problems };
}
module.exports = { read, get, open, blocksUploads, build };

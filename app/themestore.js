/* Where themes live and what is known about them. Used by Admin > Themes (themes.js) and by render-site.js, so it carries no web code.

   data/themes/<id>/          one installed theme: theme.json, brand.json, theme.css, templates/, assets/, LICENSE.txt, README.md, preview.*, package.vptheme
   data/themes/looks/*.json   saved copies of the look the site had before each switch (newest 20), so a switch can always be taken back
   data/themes.json           { before: <look before the first theme>, installed: { id: { installedAt, source } } }
   data/themes-staging/<t>/   packages waiting on the review screen (never in a backup)
   site/themes/<id>/          the ACTIVE theme's pictures and fonts, copied from assets/ by render-site.js; no other theme is ever published

   brand.json carries "themePackage": { id, version } while a theme is in use. Nothing here touches posts, pages, pictures, links, apps, users or settings. */
const fs = require("fs"), path = require("path");
const pkg = require("./themepkg"), { inside } = require("./safepath");

const data = () => process.env.VP_DATA_DIR || path.join(__dirname, "data");
const root = () => path.join(data(), "themes"), staging = () => path.join(data(), "themes-staging"), stateFile = () => path.join(data(), "themes.json"), looksDir = () => path.join(root(), "looks");
const siteDir = () => process.env.SITE_DIR || "/var/www/vibepress/site";
const dirOf = id => { if (!pkg.ID.test(String(id))) throw new Error("Unsafe theme name."); return inside(root(), id); };

const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fb; } };
const writeJson = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 }); const t = f + ".tmp"; fs.writeFileSync(t, JSON.stringify(o, null, 2), { mode: 0o600 }); fs.renameSync(t, f); };
const state = () => { const s = readJson(stateFile(), {}); return { before: s.before && typeof s.before === "object" ? s.before : null, installed: s.installed && typeof s.installed === "object" ? s.installed : {} }; };
const saveState = s => writeJson(stateFile(), s);

/* the installed themes, newest name first alphabetical: [{ id, manifest, hasCss, hasTemplate, assets, installedAt, source, licenseText }] */
function list() {
  const out = [], st = state();
  let names = []; try { names = fs.readdirSync(root()).filter(n => pkg.ID.test(n)); } catch { /* none yet */ }
  for (const id of names) {
    const d = path.join(root(), id), m = readJson(path.join(d, "theme.json"), null); if (!m || m.id !== id) continue;
    const ex = n => fs.existsSync(path.join(d, n)), assets = (() => { try { return fs.readdirSync(path.join(d, "assets")); } catch { return []; } })();
    const meta = st.installed[id] || {};
    out.push({ id, manifest: m, look: readJson(path.join(d, "brand.json"), {}), hasCss: ex("theme.css"), hasTemplate: ex("templates/index.template.html"), assets, hasShot: !!previewName(id), installedAt: meta.installedAt || "", source: meta.source || "", hash: meta.hash || "",
      licenseText: (() => { try { return fs.readFileSync(path.join(d, "LICENSE.txt"), "utf8").slice(0, 20000); } catch { return ""; } })(), hasSample: !!meta.sample });
  }
  return out.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
}
const get = id => { try { return list().find(t => t.id === id) || null; } catch { return null; } };
const previewName = id => { try { return fs.readdirSync(dirOf(id)).find(n => /^preview\.(png|jpe?g|webp)$/.test(n)) || ""; } catch { return ""; } };

/* what render-site.js needs for the theme the brand names: { id, dir, css, template, assets } or null (not named, not installed, or damaged) */
function active(brand) {
  const t = brand && brand.themePackage; if (!t || !pkg.ID.test(String(t.id || ""))) return null;
  const d = path.join(root(), t.id), m = readJson(path.join(d, "theme.json"), null); if (!m || m.id !== t.id) return null;
  const f = n => { try { return fs.readFileSync(path.join(d, n), "utf8"); } catch { return ""; } };
  return { id: t.id, dir: d, version: m.version, css: f("theme.css"), template: f("templates/index.template.html"), assets: (() => { try { return fs.readdirSync(path.join(d, "assets")); } catch { return []; } })() };
}

const MARK = ".vibepress-themes";                     // proves a site/themes folder was made by this code, so a folder or section of the owner's own with that name is never touched
/* true when site/themes exists and was NOT made by VibePress (it belongs to the owner) */
function foreign(site) {
  const base = path.join(site || siteDir(), "themes");
  try { if (!fs.existsSync(base)) return false; if (fs.existsSync(path.join(base, MARK))) return false; return fs.readdirSync(base).length > 0; } catch { return false; }
}
/* Copies the active theme's pictures to site/themes/<id>/ and removes every other theme folder it published earlier. Idempotent. Returns the number of files, or -1 if site/themes is the owner's own. */
function publish(act, site) {
  const base = path.join(site || siteDir(), "themes"), mine = fs.existsSync(path.join(base, MARK));
  if (foreign(site)) return act && act.assets.length ? -1 : 0;
  if (mine) { try { for (const n of fs.readdirSync(base)) if (n !== MARK && (!act || n !== act.id)) fs.rmSync(path.join(base, n), { recursive: true, force: true }); } catch { /* nothing published yet */ } }
  if (!act || !act.assets.length) { if (mine) fs.rmSync(base, { recursive: true, force: true }); return 0; }
  const dest = path.join(base, act.id); fs.rmSync(dest, { recursive: true, force: true }); fs.mkdirSync(dest, { recursive: true });
  fs.writeFileSync(path.join(base, MARK), "Made by VibePress (Admin > Themes). Only the theme in use has its pictures here.\n");
  for (const n of act.assets) if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(n)) fs.copyFileSync(path.join(act.dir, "assets", n), path.join(dest, n));
  const norm = p => { fs.chmodSync(p, 0o755); for (const e of fs.readdirSync(p, { withFileTypes: true })) if (e.isFile()) fs.chmodSync(path.join(p, e.name), 0o644); };
  norm(base); norm(dest); return act.assets.length;
}

/* ---- installing: the files of a checked package go into data/themes/<id>/ (replacing an older copy of the same theme) ---- */
function install(info, packageBuffer, source) {
  const id = info.manifest.id, d = dirOf(id), tmp = d + ".new";
  fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true, mode: 0o755 });
  const put = (rel, buf) => { const p = inside(tmp, ...rel.split("/")); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, buf, { mode: 0o644 }); };
  put("theme.json", JSON.stringify(info.manifest, null, 2));
  if (Object.keys(info.look).length) put("brand.json", JSON.stringify(info.look, null, 2));
  if (info.css) put("theme.css", info.css);
  if (info.template) put("templates/index.template.html", info.template);
  for (const a of info.assets) put(a.name, info.read(a.name));
  if (info.shot) put(info.shot.name, info.read(info.shot.name));
  if (info.licenseText) put("LICENSE.txt", info.licenseText);
  if (info.readme) put("README.md", info.readme);
  put("package.vptheme", packageBuffer);
  fs.rmSync(d, { recursive: true, force: true }); fs.renameSync(tmp, d);
  const st = state(); st.installed[id] = { installedAt: new Date().toISOString(), source: source || "file", hash: info.hash, sample: !!info.content }; saveState(st);
  return id;
}
function remove(id) {
  fs.rmSync(dirOf(id), { recursive: true, force: true });
  const st = state(); delete st.installed[id]; saveState(st);
}

/* ---- saved looks ---- */
const LOOK_KEYS = pkg.LOOK_KEYS;
const lookOf = brand => { const o = {}; for (const k of LOOK_KEYS) if (brand && brand[k] !== undefined) o[k] = JSON.parse(JSON.stringify(brand[k])); return o; };
function saveLook(brand, label) {
  const dir = looksDir(); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const id = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-") + "-" + require("crypto").randomBytes(2).toString("hex");
  writeJson(path.join(dir, id + ".json"), { id, label: pkg.plain(label, 120), at: new Date().toISOString(), theme: brand && brand.themePackage || null, look: lookOf(brand), customised: false });
  try { const all = fs.readdirSync(dir).filter(n => /\.json$/.test(n)).sort(); for (const n of all.slice(0, Math.max(0, all.length - 20))) fs.rmSync(path.join(dir, n), { force: true }); } catch { /* keep going */ }
  return id;
}
function looks() { try { return fs.readdirSync(looksDir()).filter(n => /^\d{8}-\d{6}-[0-9a-f]{4}\.json$/.test(n)).sort().reverse().map(n => readJson(path.join(looksDir(), n), null)).filter(Boolean); } catch { return []; } }
const getLook = id => /^\d{8}-\d{6}-[0-9a-f]{4}$/.test(String(id)) ? readJson(path.join(looksDir(), id + ".json"), null) : null;

/* A brand.json with this look put in it (keys the look does not have are removed: a look is complete) and with themePackage set or removed. */
function withLook(brand, look, theme, files) {
  const b = Object.assign({}, brand), keep = theme && (!look || !Object.keys(look).length);   // a theme with no brand.json leaves the look as it is
  if (!keep) for (const k of LOOK_KEYS) delete b[k];
  if (!keep) for (const k of LOOK_KEYS) if (look && look[k] !== undefined) b[k] = JSON.parse(JSON.stringify(look[k]));
  if (!keep && b.banner && typeof b.banner.image === "string" && theme) b.banner.image = b.banner.image.replace(/^assets\//, "/themes/" + theme.id + "/");
  if (theme) b.themePackage = { id: theme.id, version: theme.version }; else delete b.themePackage;
  return b;
}

module.exports = { data, root, staging, siteDir, dirOf, state, saveState, list, get, active, publish, foreign, install, remove, previewName, saveLook, looks, getLook, lookOf, withLook, LOOK_KEYS };

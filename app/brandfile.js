/* Safe read / write of brand.json for the admin pages (Menu, Theme), plus rebuilding the static site from it.
   Every write keeps the previous copy as brand.json.prev so a change can be undone. */
const fs = require("fs"), path = require("path"), { execFile } = require("child_process");
const FILE = () => process.env.BRAND_FILE || "/var/www/vibepress/brand.json";

exports.read = () => { try { return JSON.parse(fs.readFileSync(FILE(), "utf8")); } catch { return {}; } };
exports.file = FILE;
exports.writeText = text => {                // writes the text exactly as given (a restore keeps the file byte for byte)
  const f = FILE(), t = f + ".tmp";
  fs.mkdirSync(path.dirname(f), { recursive: true });
  try { fs.copyFileSync(f, f + ".prev"); } catch { /* first write */ }
  fs.writeFileSync(t, text, { mode: 0o644 });
  fs.renameSync(t, f);
};
exports.write = obj => exports.writeText(JSON.stringify(obj, null, 2));
exports.hasPrev = () => fs.existsSync(FILE() + ".prev");
exports.undo = () => {                       // swaps current and previous, so Undo can be undone too
  const f = FILE(), p = f + ".prev", t = f + ".swap";
  if (!fs.existsSync(p)) return false;
  fs.copyFileSync(f, t); fs.copyFileSync(p, f); fs.renameSync(t, p); return true;
};
exports.render = () => new Promise(resolve => {      // runs render-site.js; resolves { ok, message }
  execFile(process.execPath, [path.join(__dirname, "render-site.js")], { env: process.env, timeout: 30000 }, (err, out, errOut) =>
    resolve(err ? { ok: false, message: String(errOut || err.message).trim().slice(0, 400) } : { ok: true, message: "" }));
});

/* Re-runs the section lister (build-index.js) so a changed section title, intro, image or layout reaches the section pages at once,
   instead of at the next 5-minute refresh. Resolves { ok, message } and never throws. */
exports.buildIndex = () => new Promise(resolve => {
  const site = process.env.SITE_DIR || "/var/www/vibepress/site", script = path.join(site, "scripts", "build-index.js");
  if (!fs.existsSync(script)) return resolve({ ok: false, message: "build-index.js not found" });
  execFile(process.execPath, [script, site], { env: Object.assign({}, process.env, { BRAND_FILE: FILE() }), timeout: 30000 }, (err, out, errOut) =>
    resolve(err ? { ok: false, message: String(errOut || err.message).trim().slice(0, 300) } : { ok: true, message: "" }));
});

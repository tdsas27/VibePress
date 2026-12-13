#!/usr/bin/env node
/* VibePress theme kit.
     node vp-theme.js new     <id>              makes a starter theme folder you can edit (or hand to an AI)
     node vp-theme.js check   <folder|file>     checks a theme folder or .vptheme the same way the admin does on the review screen
     node vp-theme.js pack    <folder> [outdir] checks it, then makes <id>-<version>.vptheme (same folder, same bytes, same fingerprint)
     node vp-theme.js publish <folder> <catalogue>  packs it into <catalogue>/<id>/<version>.vptheme and rebuilds the catalogue's catalog.json
     node vp-theme.js catalog <folder>          builds catalog.json for a folder of <id>/<version>.vptheme files (a shared catalogue)
   The format is written out in docs/THEMES.md. */
const fs = require("fs"), path = require("path"), os = require("os");
const pkg = require("../app/themepkg"), catalog = require("../app/themecatalog");
const [cmd, arg, arg2] = process.argv.slice(2);
const say = (...a) => console.log(...a), die = m => { console.error("\n" + m + "\n"); process.exit(1); };
const platform = () => { try { return fs.readFileSync(path.join(__dirname, "..", "VERSION"), "utf8").trim(); } catch { return undefined; } };

async function toFile(target) {                      // a folder is packed to a temp file first, so check and pack use the very same code as the admin
  if (fs.statSync(target).isDirectory()) { const buf = await pkg.pack(pkg.readFolder(target)), f = path.join(os.tmpdir(), "vp-theme-" + process.pid + ".vptheme"); fs.writeFileSync(f, buf); return { file: f, buf, temp: true }; }
  return { file: target, buf: fs.readFileSync(target), temp: false };
}
async function report(target) {
  let t; try { t = await toFile(path.resolve(target)); } catch (e) { die(e.message); }
  const r = pkg.inspect(t.file, { platform: platform() }); if (t.temp) fs.rmSync(t.file, { force: true });
  if (r.manifest) say(`\n${r.manifest.name || "(no name)"} ${r.manifest.version || ""}  [${r.manifest.id || "?"}]  licence: ${r.manifest.license || "MISSING"}`);
  if (r.ok) { const d = pkg.describe({}, r); say(`Sets: ${Object.entries(d.sets).filter(([, s]) => s === "set").map(([k]) => k).join(", ") || "nothing of the look"}${r.css ? "; extra styling" : ""}${r.template ? "; home page template" : ""}${r.assets.length ? "; " + r.assets.length + " picture/font file(s)" : ""}${r.content ? "; " + r.content.items.length + " sample content item(s)" : ""}`); }
  r.errors.forEach(e => say("  ERROR   " + e)); (r.warnings || []).forEach(w => say("  warning " + w)); (r.advice || []).forEach(a => say("  advice  " + a.text));
  say(r.ok ? `\nOK: ${r.files.length} files.` : "\nNot ready. Fix the lines above and check again.");
  return { r, buf: t.buf };
}
(async () => {
  if (cmd === "check" && arg) { process.exit((await report(arg)).r.ok ? 0 : 1); }
  else if (cmd === "pack" && arg) {
    const { r, buf } = await report(arg); if (!r.ok) process.exit(1);
    const out = path.resolve(arg2 || ".", `${r.manifest.id}-${r.manifest.version}.vptheme`); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, buf);
    say(`\nWrote ${out}\nFingerprint (SHA-256): ${r.hash}\nShare the file and the fingerprint; installers see the fingerprint on the review screen.`);
  } else if (cmd === "new" && arg) {
    if (!/^[a-z][a-z0-9-]{2,29}$/.test(arg)) die("The id must be 3-30 lowercase letters, digits or hyphens, starting with a letter.");
    const to = path.resolve(arg); if (fs.existsSync(to)) die(`${to} already exists.`);
    fs.cpSync(path.join(__dirname, "theme-examples", "daylight"), to, { recursive: true });
    const f = path.join(to, "theme.json"), m = JSON.parse(fs.readFileSync(f, "utf8")); m.id = arg; m.name = arg.replace(/-/g, " ").replace(/^./, c => c.toUpperCase()); m.author = "Your name"; m.version = "1.0.0"; fs.writeFileSync(f, JSON.stringify(m, null, 2) + "\n");
    say(`\nCreated ${to}\nEdit it (or paste docs/THEME-AI-PROMPT.md into an AI and describe the look you want), then:  node vp-theme.js pack ${arg}`);
  } else if (cmd === "publish" && arg && arg2) {
    const { r, buf } = await report(arg); if (!r.ok) process.exit(1);
    const out = path.resolve(arg2, r.manifest.id, `${r.manifest.version}.vptheme`); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, buf);
    const b = catalog.build(path.resolve(arg2), platform()); b.problems.forEach(p => say("  skipped " + p));
    fs.writeFileSync(path.join(path.resolve(arg2), "catalog.json"), JSON.stringify({ policy: "open", themes: b.themes }, null, 2) + "\n");
    say(`\nPublished ${out}\nThe catalogue now lists ${b.themes.length} theme(s).`);
  } else if (cmd === "catalog" && arg) {
    const dir = path.resolve(arg), b = catalog.build(dir, platform()); b.problems.forEach(p => say("  skipped " + p));
    fs.writeFileSync(path.join(dir, "catalog.json"), JSON.stringify({ policy: "open", themes: b.themes }, null, 2) + "\n");
    say(`\nWrote ${path.join(dir, "catalog.json")} with ${b.themes.length} theme(s). Point VP_THEME_CATALOG at ${dir} to share it with every site on a server.`); process.exit(b.problems.length ? 1 : 0);
  } else say("Usage:\n  node vp-theme.js new <id>\n  node vp-theme.js check <folder|file.vptheme>\n  node vp-theme.js pack <folder> [outdir]\n  node vp-theme.js publish <folder> <catalogue>\n  node vp-theme.js catalog <folder>");
})();

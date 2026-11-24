// Documentation folder: every page is listed, links back, loads nothing from another website, and the backup page matches the real backup code.
//   node plugin-kit/tests/documentation.unit.js
const fs = require("fs"), path = require("path");
const { makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", ".."), DOC = path.join(ROOT, "Documentation"), T = makeCounter(), ok = T.ok, rd = f => fs.readFileSync(f, "utf8");
const text = h => h.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/\s+/g, " ");
(() => {
  console.log("\n-- the folder --");
  ok("Documentation/ has an index and a shared stylesheet", fs.existsSync(path.join(DOC, "index.html")) && fs.existsSync(path.join(DOC, "style.css")));
  const pages = fs.readdirSync(DOC).filter(f => /\.html$/.test(f) && f !== "index.html"), index = rd(path.join(DOC, "index.html"));
  ok("there is at least one feature page", pages.length >= 1, pages.join(","));
  ok("every page is listed in the index", pages.every(p => index.includes('href="' + p + '"')), pages.filter(p => !index.includes('href="' + p + '"')).join(","));
  ok("every page link in the index points at a real page", [...index.matchAll(/href="([^"#]+\.html)"/g)].every(m => fs.existsSync(path.join(DOC, m[1]))));
  const css = rd(path.join(DOC, "style.css"));
  ok("the stylesheet follows the reader's light or dark mode and has no outside imports", /prefers-color-scheme:dark/.test(css) && !/@import|https?:\/\//.test(css));
  for (const f of ["index.html"].concat(pages)) {
    const h = rd(path.join(DOC, f));
    ok(f + ": has a title, a viewport tag and the shared stylesheet", /<title>[^<]+<\/title>/.test(h) && /name="viewport"/.test(h) && /href="style\.css"/.test(h));
    ok(f + ": loads nothing from another website (no scripts, images, fonts or frames)", !/<script|<iframe|<img|<link[^>]+href="https?:|src="https?:|url\(\s*["']?https?:/.test(h));
    if (f !== "index.html") ok(f + ": links back to the index and has the same parts as the other pages (use case, steps)", /href="index\.html"/.test(h) && /use case/i.test(h) && /class="steps"/.test(h));
  }
  console.log("\n-- the backup page matches the real backup code --");
  const b = rd(path.join(DOC, "backup-and-restore.html")), bt = text(b), code = rd(path.join(ROOT, "app", "backup.js"));
  ok("it names every kind of backup and the file name each one starts with", ["Data only", "Entire site", "Everything", "Daily automatic", "Safety copy"].every(s => bt.includes(s)) && ["tds-data-", "tds-full-", "tds-everything-", "auto-data-", "prerestore-"].every(s => b.includes("<code>" + s + "</code>")));
  ok("the file name prefixes are the ones the code makes", /prefix = "tds"/.test(code) && /make\("data", false, "auto"\)/.test(code) && /"prerestore"/.test(code) && /-login/.test(code) && /-pfiles/.test(code));
  ok("every kind has a use case", (b.match(/class="use"/g) || []).length >= 7);
  ok("it says what is inside and what never is", /brand\.json/.test(bt) && /Never inside any backup/.test(bt) && /\.env/.test(bt) && /HTTPS certificates/.test(bt) && /Nginx configuration/.test(bt));
  const kept = /\.slice\((\d+)\)/.exec(code.slice(code.indexOf("const start"))), warnMB = /BACKUP_PFILES_WARN_MB\) \|\| (\d+)/.exec(code), upMB = /BACKUP_UPLOAD_MAX_MB\) \|\| (\d+)/.exec(code), maxBrand = /MAX_BYTES = (\d+) \* 1024/.exec(rd(path.join(ROOT, "app", "brandcheck.js")));
  ok("the numbers on the page are the real ones (7 kept, 200 MB warning, 1 GB upload, 512 KB brand.json, 23 hours, six hours)", kept && kept[1] === "7" && /newest 7/.test(bt) && warnMB && warnMB[1] === "200" && /200 MB/.test(bt) && upMB && upMB[1] === "1024" && /1 GB/.test(bt) && maxBrand && maxBrand[1] === "512" && /512 KB/.test(bt) && /23 hours/.test(bt) && /every six hours/.test(bt) && /6 \* 3600e3/.test(code) && /23 \* 3600e3/.test(code));
  ok("it covers restore, moving to a new server, the extras and the messages", /Restore a backup/.test(bt) && /Moving to a new server/.test(bt) && /Admin login file/.test(bt) && /Plugin private files/.test(bt) && /Messages you may see/.test(bt));
  ok("every error message it explains still exists in the code", ["This backup file is empty: it contains no files", "This does not look like a VibePress backup", "The backup contains links, so it was refused", "Not enough free disk space for the plugin private files", "node render-site.js"].every(m => code.includes(m)));
  ok("it mentions update.sh's own before-update copies, which update.sh really makes", /before-update-/.test(b) && /before-update-/.test(rd(path.join(ROOT, "update.sh"))));
  console.log("\n-- the rest of the project knows about it --");
  ok("README points to the Documentation folder", /Documentation\//.test(rd(path.join(ROOT, "README.md"))));
  const log = rd(path.join(ROOT, "CHANGELOG.md")), top = log.split(/^## /m)[1];
  const ver = rd(path.join(ROOT, "VERSION")).trim(); ok("the continuation notes exist and name the current version", fs.existsSync(path.join(ROOT, "vibepress-continuation-notes.md")) && rd(path.join(ROOT, "vibepress-continuation-notes.md")).includes("**" + ver + "**"), ver);
  ok("the newest CHANGELOG entry mentions the Documentation folder", /Documentation/.test(top), top.slice(0, 80));
  console.log("\n-- README install and update steps match how releases are shipped --");
  const rm = rd(path.join(ROOT, "README.md"));
  ok("README names no old version number (such as 0.1.1) or .tar.gz package", !/\b0\.1\.\d+\b/.test(rm) && !/\.tar\.gz/.test(rm), (rm.match(/.*(0\.1\.\d+|\.tar\.gz).*/) || [""])[0]);
  ok("README install steps use the release zip: scp, unzip, cd into vibepress-X.Y.Z, install.sh", /scp vibepress-X\.Y\.Z\.zip/.test(rm) && /unzip vibepress-X\.Y\.Z\.zip/.test(rm) && /cd vibepress-X\.Y\.Z\n+sudo bash install\.sh/.test(rm));
  ok("README update steps use the same folder name", /cd vibepress-X\.Y\.Z\n+sudo bash update\.sh/.test(rm));
  process.exit(T.done());
})();

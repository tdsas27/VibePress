/* Admin > Themes (Look and navigation group, administrators). Theme packages (.vptheme) are installed through a review screen like plugins:
   what the theme changes is shown first (old and new side by side), the licence is shown, and nothing happens until the owner presses the button.
   Installing only adds the theme to the library. Switching changes the look (brand.json) and saves the look it replaces, so any switch can be taken back.
   Nothing on this page ever touches posts, pages, pictures, links, apps, users, menu, footer words or settings. See docs/THEMES.md. */
const fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto"), express = require("express"), multer = require("multer");
const store = require("./themestore"), pkg = require("./themepkg"), catalog = require("./themecatalog"), brandfile = require("./brandfile"), UI = require("./ui"), { inside, existingFile } = require("./safepath");

module.exports = ({ page, h1, esc, hidden, verifyCsrf, sample, context }) => {
  const admin = express.Router(), TOKEN = /^[a-f0-9]{16}$/;
  const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: pkg.LIMITS.zip, files: 1 } });
  const platform = () => require("./plugins/manifest").current();
  const kb = n => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(1) + " MB";
  const ctx = () => Object.assign({ platform: platform() }, context ? context() : {});
  const CSS = `<style>.th{border:2px solid var(--line);border-radius:1rem;padding:1rem 1.2rem;margin:.8rem 0;max-width:50rem}.th h3,.th h2.th-t{margin:0 0 .2rem}.th h2.th-t{font-size:1.17em}.th .acts{display:flex;flex-wrap:wrap;gap:.5rem;margin-top:.7rem;align-items:center}
.badge{display:inline-block;padding:.05rem .6rem;border-radius:2rem;font-size:.85rem;font-weight:700;background:var(--green);color:var(--onaccent)}.badge.off{background:var(--muted)}.badge.lic{background:var(--blue)}
.tbl{border-collapse:collapse;width:100%}.tbl td,.tbl th{border-bottom:1px solid var(--line);padding:.4rem .5rem;text-align:left;vertical-align:top}.sw{display:inline-block;width:1.1em;height:1.1em;border:1px solid var(--muted);border-radius:.25em;vertical-align:-.2em;margin-right:.3em}
.chg td:first-child{font-weight:700}.same{color:var(--muted)}.pv{max-width:100%;border-radius:.8rem;border:2px solid var(--line);margin:.5rem 0}pre.css{max-height:20rem;overflow:auto;border:1px solid var(--line);border-radius:.6rem;padding:.6rem;white-space:pre-wrap}
.th form.inline{display:inline}.stay li{margin:.15rem 0}</style>`;
  const P = (title, body) => page(title, body, { head: UI + CSS });
  const MSG = { installed: "Theme installed.", used: "Done. The site was rebuilt; hard-refresh your site to see the new look.", own: "Your earlier look is back. The site was rebuilt; hard-refresh to see it.", removed: "Theme removed. Your posts, pages, pictures and settings were not touched." };

  const cleanStaging = () => { try { for (const d of fs.readdirSync(store.staging())) { const p = path.join(store.staging(), d); if (Date.now() - fs.statSync(p).mtimeMs > 3600000) fs.rmSync(p, { recursive: true, force: true }); } } catch { /* nothing waiting */ } };
  let chain = Promise.resolve();                                           // one switch at a time
  const serial = fn => { const r = chain.then(fn, fn); chain = r.catch(() => {}); return r; };

  /* ---- the licence line, drawn the same way everywhere ---- */
  const licBadge = (id) => { const L = pkg.licence(id); return `<span class="badge lic">Licence: ${esc(L.ok ? L.id : String(id || "none"))}</span>`; };
  const licBlock = (m, lic, text, urlNote) => {
    const L = lic || pkg.licence(m.license);
    return `<h2 class="cat">Licence</h2><p><strong>${esc(m.license || "none")}</strong>${L.ok ? ` &ndash; ${esc(L.name)}` : ""}${m.licenseUrl ? ` &middot; <a href="${esc(m.licenseUrl)}" target="_blank" rel="noopener">full terms</a>` : ""}</p>
<p class="meta">By ${esc(m.author)}${m.homepage ? ` &middot; <a href="${esc(m.homepage)}" target="_blank" rel="noopener">${esc(m.homepage)}</a>` : ""}.${m.credits ? " Credits: " + esc(m.credits) : ""} VibePress does not judge licences: read it before you install or share this theme.</p>
${L.ok && L.custom ? '<p class="err">This theme has its own licence terms (not a standard one). Read the text below before you use it.</p>' : ""}${L.ok && L.noncommercial ? '<p class="err">This licence does not allow commercial use. Check that it suits your site.</p>' : ""}
${text ? `<details><summary>Licence text from the package</summary><pre class="css">${esc(text.slice(0, 20000))}</pre></details>` : ""}`;
  };

  /* ---- "what this theme changes": rows drawn from pkg.describe ---- */
  const swatch = c => `<span class="sw" aria-hidden="true" style="background:${esc(c)}"></span><code>${esc(c)}</code>`;
  const changes = (brand, v) => {
    const d = pkg.describe(brand, v), rows = [];
    const row = (what, from, to, changed) => `<tr class="${changed ? "chg" : "same"}"><td>${esc(what)}</td><td>${from}</td><td>${to}</td><td>${changed ? "Changes" : "Same"}</td></tr>`;
    for (const c of d.colors) rows.push(row(c.label, swatch(c.from), swatch(c.to), c.changed));
    rows.push(row("Light or dark", esc(d.scheme.from), esc(d.scheme.to), d.scheme.changed));
    rows.push(row("Font", esc(d.font.from), esc(d.font.to) + (d.font.downloads ? " <small>(downloaded from Google Fonts)</small>" : " <small>(nothing downloaded)</small>"), d.font.changed));
    for (const l of d.layout) rows.push(row(l.label, esc(l.from), esc(l.to), l.changed));
    rows.push(row("Banner", esc(d.banner.from), esc(d.banner.to), d.banner.changed));
    const reset = Object.entries(d.sets).filter(([, s]) => s === "reset").map(([k]) => ({ colors: "colours", font: "font", layout: "layout", banner: "banner" }[k]));
    return `<h2 class="cat">What this theme changes</h2><p>${d.changedCount ? `<strong>${d.changedCount}</strong> of your look settings change.` : "None of your colour, font, layout or banner settings change."}${reset.length ? ` This theme does not set its own ${esc(reset.join(", "))}, so ${reset.length === 1 ? "that goes" : "those go"} back to the VibePress default${reset.length === 1 ? "" : "s"}.` : ""}</p>
<table class="tbl"><caption class="vh">Your look now, and the look this theme sets</caption><thead><tr><th scope="col">Setting</th><th scope="col">Now</th><th scope="col">With this theme</th><th scope="col"> </th></tr></thead><tbody>${rows.join("")}</tbody></table>
<h2 class="cat">Extra files it brings</h2><ul>
<li>${v.css ? `Extra styling (<code>theme.css</code>, ${kb(Buffer.byteLength(v.css))}). It is loaded on public pages only, before your own Custom CSS, so yours still wins.` : "No extra styling file."}</li>
<li>${v.template ? "A <strong>home page template</strong> that replaces the standard one. It was scanned: no scripts, forms or outside files." : "No home page template: the standard home page is used."}</li>
<li>${v.assets && v.assets.length ? `${v.assets.length} picture${v.assets.length === 1 ? "" : "s"} or font${v.assets.length === 1 ? "" : "s"} (${esc(v.assets.map(a => a.name.replace(/^assets\//, "")).slice(0, 8).join(", "))}), published under <code>/themes/${esc(v.manifest.id)}/</code> only while this theme is in use.` : "No pictures or fonts."}</li></ul>
${v.css ? `<details><summary>Read theme.css</summary><pre class="css">${esc(v.css.slice(0, 60000))}</pre></details>` : ""}
${v.advice && v.advice.length ? `<h2 class="cat">Accessibility advice</h2><p class="meta">These do not stop the install. Text that is hard to read is worth fixing.</p><ul>${v.advice.slice(0, 12).map(a => `<li class="meta">${esc(a.text)}</li>`).join("")}</ul>` : `<h2 class="cat">Accessibility check</h2><p class="meta">&#10003; Every colour pair VibePress checks reads well${v.css ? ", and theme.css raises no contrast problem" : ""}.</p>`}
<h2 class="cat">What stays exactly as it is</h2><ul class="stay"><li>Your site name, logo, menu, footer words and links, sections and categories</li><li>Every post, page, picture, link, app, comment and user</li><li>Your own Custom CSS, settings, plugins and backups</li></ul>
<p class="note">A copy of your current look is saved first, and <strong>Saved looks</strong> (or <strong>Use my previous look</strong>) brings it back at any time.</p>`;
  };
  const viewOfInstalled = t => ({ manifest: t.manifest, look: t.look, css: (() => { try { return fs.readFileSync(path.join(store.dirOf(t.id), "theme.css"), "utf8"); } catch { return ""; } })(), template: t.hasTemplate, assets: t.assets.map(n => ({ name: "assets/" + n })), content: null,
    advice: (() => { try { return pkg.advise(t.look, (() => { try { return fs.readFileSync(path.join(store.dirOf(t.id), "theme.css"), "utf8"); } catch { return ""; } })()); } catch { return []; } })() });

  /* ---- the main screen ---- */
  const list = (req, msg, ok) => {
    cleanStaging();
    const brand = brandfile.read(), act = brand.themePackage, items = store.list(), st = store.state(), cat = catalog.read(), saved = store.looks();
    const isAct = id => act && act.id === id;
    const have = id => items.find(t => t.id === id);
    const flags = t => [t.hasCss ? "extra styling" : "", t.hasTemplate ? "home page template" : "", t.assets.length ? t.assets.length + " picture" + (t.assets.length === 1 ? "" : "s") + "/fonts" : "", t.hasSample ? "sample content" : ""].filter(Boolean);
    const card = t => { const m = t.manifest;
      return `<div class="th"><h3>${esc(m.name)} <small class="meta">v${esc(m.version)} by ${esc(m.author)}</small> ${isAct(t.id) ? '<span class="badge">In use</span>' : '<span class="badge off">Installed</span>'} ${licBadge(m.license)}</h3>
<p style="margin:.2rem 0">${esc(m.description)}</p>${t.hasShot ? `<img class="pv" src="/admin/themes/picture?id=${esc(t.id)}" alt="Preview picture of ${esc(m.name)}" width="320">` : ""}
<p class="meta" style="margin:.2rem 0">${flags(t).length ? "Brings: " + esc(flags(t).join(", ")) + "." : "Sets colours, font and layout only."}</p>
<div class="acts">${isAct(t.id) ? "" : `<a class="btn" href="/admin/themes/switch?id=${esc(t.id)}" style="padding:.45rem .9rem">Review and switch to it</a>`}<a class="btn" href="/admin/themes/export?id=${esc(t.id)}" style="padding:.45rem .9rem">Download the package</a><a class="btn" href="/admin/themes/remove?id=${esc(t.id)}" style="padding:.45rem .9rem">Remove</a></div></div>`; };
    const catCard = t => { const now = have(t.id), newer = now && pkg.cmpVer(t.version, now.manifest.version) > 0, same = now && !newer;
      return `<div class="th"><h3>${esc(t.name)} <small class="meta">v${esc(t.version)} by ${esc(t.author)}</small> ${same ? '<span class="badge">Installed</span>' : ""} <span class="badge lic">Licence: ${esc(t.license || "unknown")}</span> <span class="badge off">${esc(t.sourceLabel)}</span></h3>
<p style="margin:.2rem 0">${esc(t.description)}</p><p class="meta" style="margin:.2rem 0">${t.scheme === "light" ? "Light" : "Dark"} theme${t.hasTemplate ? ", with a home page template" : ""}${t.hasContent ? ", with sample content" : ""}.</p>${t.note ? `<p class="meta" style="margin:.2rem 0">Note: ${esc(t.note)}</p>` : ""}
${same ? "" : `<div class="acts"><form class="inline" method="post" action="/admin/themes/catalog/review">${hidden(req)}<input type="hidden" name="id" value="${esc(t.id)}"><input type="hidden" name="version" value="${esc(t.version)}"><button>${newer ? "Review the update (now v" + esc(now.manifest.version) + ")" : "Review and install"}</button></form></div>`}</div>`; };
    const cur = act ? have(act.id) : null;
    return P("Themes", `${h1("Themes")}<p><a href="/admin/">&larr; Dashboard</a></p>${msg ? `<p class="err">${esc(msg)}</p>` : ""}${ok ? `<p class="note" style="margin-top:0">${esc(ok)}</p>` : ""}
<p class="meta">A theme is a look: colours, font, layout choices, extra styling and, if it wants, a home page template and some sample content. You see exactly what it changes before anything happens, and a copy of your current look is always saved first. Themes never change your posts, pages, pictures, menu or settings.</p>
<h2 class="cat">In use now</h2>
${act ? (cur ? `<div class="th" style="border-color:var(--green)"><h3>${esc(cur.manifest.name)} <small class="meta">v${esc(cur.manifest.version)}</small> ${licBadge(cur.manifest.license)}</h3><p class="meta" style="margin:.2rem 0">If you changed colours or layout in Admin &gt; Theme or Layout after switching, those changes are on top of this theme.</p></div>` : `<p class="err">The site names the theme "${esc(act.id)}", but it is not installed here. The extra styling is not applied. Install it again or go back to your own look.</p>`) : `<div class="th"><h3>Your own look</h3><p class="meta" style="margin:.2rem 0">No theme package is in use: the colours, font and layout are the ones set in Admin &gt; Theme and Layout.</p></div>`}
${act && st.before ? `<form method="post" action="/admin/themes/own" class="inline">${hidden(req)}<input type="hidden" name="look" value="before"><button>Use my previous look</button></form>` : ""}
${saved.length ? `<details><summary>Saved looks (${saved.length})</summary><p class="meta">Each switch saves the look it replaces. Putting one back saves the current look first.</p><table class="tbl"><caption class="vh">Saved looks</caption><thead><tr><th scope="col">Saved</th><th scope="col">What it was</th><th scope="col"> </th></tr></thead><tbody>${saved.map(s => `<tr><td>${esc(String(s.at).slice(0, 16).replace("T", " "))} UTC</td><td>${esc(s.label)}</td><td><form method="post" action="/admin/themes/own" class="inline">${hidden(req)}<input type="hidden" name="look" value="${esc(s.id)}"><button aria-label="Put back the look saved ${esc(String(s.at).slice(0, 16))}">Put back</button></form></td></tr>`).join("")}</tbody></table></details>` : ""}
<h2 class="cat">Installed (${items.length})</h2>${items.length ? items.map(card).join("") : '<p class="meta">No theme is installed yet. Pick one from the catalogue below or install a file.</p>'}
<h2 class="cat">Catalogue (${cat.themes.length})</h2><p class="meta">Themes that ship with VibePress${cat.shared ? ", and the ones your host shares with every site on this server" : ""}. Each file is checked against its fingerprint and then goes through the same review as a file you upload.</p>
${cat.themes.map(catCard).join("") || '<p class="meta">The catalogue is empty.</p>'}
<h2 class="cat">Install a theme from a file</h2>
${catalog.blocksUploads() ? '<p class="meta">Your host allows only the themes in the catalogue above, so installing from a file is switched off.</p>' : `<form method="post" action="/admin/themes/upload" enctype="multipart/form-data" class="wide"><label>Theme file (.vptheme or .zip, up to 8 MB)<input type="file" name="file" accept=".vptheme,.zip" required></label>${hidden(req)}<button>Review theme</button></form>`}
<h2 class="cat">Share your own look</h2><p><a href="/admin/themes/mine">Make a theme package from my current look</a></p>`);
  };
  admin.get("/", (req, res) => res.send(list(req, "", MSG[req.query.done] ? MSG[req.query.done] + (req.query.n ? ` ${parseInt(req.query.n, 10) || 0} sample item${parseInt(req.query.n, 10) === 1 ? "" : "s"} waiting in Admin > Content.` : "") : "")));

  /* ---- getting a package into the review ---- */
  const stage = (buf, source) => {
    const token = crypto.randomBytes(8).toString("hex"), dir = path.join(store.staging(), token);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const zip = path.join(dir, "package.vptheme"); fs.writeFileSync(zip, buf, { mode: 0o600 });
    const r = pkg.inspect(zip, ctx());
    if (!r.ok) { fs.rmSync(dir, { recursive: true, force: true }); return { error: "This theme cannot be installed: " + r.errors.slice(0, 6).join(" ") }; }
    fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify({ id: r.manifest.id, version: r.manifest.version, hash: r.hash, source: source || "file", preview: r.shot }));
    return { token };
  };
  const staged = t => { if (!TOKEN.test(String(t))) return null; try { const dir = path.join(store.staging(), t), meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8")), zip = path.join(dir, "package.vptheme"), info = pkg.inspect(zip, ctx()); return info.ok ? { dir, zip, meta, info } : null; } catch { return null; } };

  admin.post("/upload", (req, res, next) => catalog.blocksUploads() ? res.status(403).send(list(req, "Your host allows only the themes in the catalogue. Pick one from the list.")) : next(),
    (req, res, next) => up.single("file")(req, res, err => err ? res.status(400).send(list(req, "That file is too large (8 MB at most) or could not be uploaded.")) : next()), verifyCsrf, (req, res) => {
      if (!req.file) return res.status(400).send(list(req, "Choose a theme file first."));
      try { const s = stage(req.file.buffer, "file"); if (s.error) return res.status(400).send(list(req, s.error)); res.redirect("/admin/themes/review?t=" + s.token); }
      catch { res.status(400).send(list(req, "That file could not be read as a theme.")); }
    });
  admin.post("/catalog/review", verifyCsrf, (req, res) => {
    const e = pkg.ID.test(String(req.body.id || "")) && catalog.get(req.body.id, String(req.body.version || ""));
    if (!e) return res.status(404).send(list(req, "That theme is not in the catalogue (any more)."));
    try { const s = stage(catalog.open(e), "catalogue:" + e.source); if (s.error) return res.status(400).send(list(req, s.error)); res.redirect("/admin/themes/review?t=" + s.token + "&c=1"); }
    catch (err) { res.status(400).send(list(req, String(err.message || "That theme could not be opened.").slice(0, 200))); }
  });
  admin.get("/preview", (req, res) => {
    const s = staged(req.query.t), pv = s && s.info.shot; if (!pv) return res.status(404).send("Not found");
    res.set({ "Content-Type": { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" }[pv.kind] || "application/octet-stream", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox", "Cache-Control": "private, no-store" }).send(s.info.read(pv.name));
  });
  admin.get("/picture", (req, res) => {
    const id = String(req.query.id || ""); let n = "", f = null;
    try { n = store.previewName(id); if (n) { const dir = store.dirOf(id), real = existingFile(inside(dir, n), [".png", ".jpg", ".jpeg", ".webp"]); if (real && real.startsWith(fs.realpathSync(dir) + path.sep)) f = real; } } catch { /* bad id */ }   // a link that points outside the theme folder is refused
    if (!f) return res.status(404).send("Not found");
    const ext = (/\.(\w+)$/.exec(n) || [])[1] || "";
    res.set({ "Content-Type": { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" }[ext] || "application/octet-stream", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox", "Cache-Control": "private, no-store" }).send(fs.readFileSync(f)); // nosemgrep: f is a theme folder (checked id) + a preview file name from the folder listing, passed through inside() and existingFile(), and the resolved file must be inside the theme folder
  });

  admin.get("/review", (req, res) => {
    const s = staged(req.query.t); if (!s) return res.status(404).send(list(req, "That review has expired. Add the theme again."));
    const v = s.info, m = v.manifest, old = store.get(m.id), brand = brandfile.read(), act = brand.themePackage, wasActive = act && act.id === m.id, L = v.licence;
    const needAck = !!(L && (L.custom || L.noncommercial));
    res.send(P("Review theme", `${h1("Review: " + esc(m.name))}<p><a href="/admin/themes/">&larr; Cancel</a></p>
${req.query.c ? '<p class="note" style="margin-top:0">&#10003; From the catalogue. The file was checked against the fingerprint the catalogue lists.</p>' : ""}${old ? `<p class="note" style="margin-top:0">This replaces version ${esc(old.manifest.version)} that is installed now${wasActive ? ", which is the theme in use. The site will be re-styled with the new version" : ""}.</p>` : ""}
<div class="th"><h2 class="th-t">${esc(m.name)} <small class="meta">v${esc(m.version)} by ${esc(m.author)}</small> ${licBadge(m.license)}</h2><p>${esc(m.description)}</p>${v.shot ? `<img class="pv" src="/admin/themes/preview?t=${esc(req.query.t)}" alt="Preview picture supplied by the theme" width="360">` : ""}
<p class="meta" style="margin:.2rem 0">Fingerprint (SHA-256), compare with what the author published:<br><code style="word-break:break-all">${esc(v.hash)}</code></p></div>
${licBlock(m, L, v.licenseText)}
${changes(brand, v)}
${v.content ? `<h2 class="cat">Sample content</h2><p>${v.content.items.length} item${v.content.items.length === 1 ? "" : "s"} (${esc([...new Set(v.content.items.map(i => i.type))].join(", "))}). <strong>Nothing is published.</strong> If you tick the box below, they wait in Admin &gt; Content, where you choose what to add and where. Nothing existing is ever replaced.</p><ul>${v.content.items.slice(0, 20).map(i => `<li>${esc(i.type)}: ${esc(i.title)}${i.ok ? "" : " (cannot be imported)"}</li>`).join("")}</ul>` : ""}
${v.warnings.length ? `<h2 class="cat">Things to look at</h2><ul>${v.warnings.map(w => `<li class="meta">${esc(w)}</li>`).join("")}</ul>` : ""}
<details><summary>All ${v.files.length} files</summary><table class="tbl"><caption class="vh">Files in the package</caption><thead><tr><th scope="col">File</th><th scope="col">Size</th></tr></thead><tbody>${v.files.map(f => `<tr><td><code>${esc(f.name)}</code></td><td>${kb(f.size)}</td></tr>`).join("")}</tbody></table></details>
<form method="post" action="/admin/themes/install" class="wide">${hidden(req)}<input type="hidden" name="t" value="${esc(req.query.t)}">
<h2 class="cat">Install</h2>
${needAck ? `<label style="display:block;margin:.6rem 0"><input type="checkbox" name="ack" value="1" required style="width:auto"> I have read the licence above and it suits my site.</label>` : ""}
${wasActive ? '<p class="meta">Because this theme is in use, the new version is applied to your site as part of the install.</p>' : `<label style="display:block;margin:.6rem 0"><input type="checkbox" name="use" value="1" checked style="width:auto"> Switch my site to this theme now</label>`}
${v.content ? `<label style="display:block;margin:.6rem 0"><input type="checkbox" name="sample" value="1" style="width:auto"> Also put the sample content in my Content inbox (nothing is published)</label>` : ""}
<button>${old ? "Install the update" : "Install"}</button></form>`));
  });

  /* ---- applying a look ---- */
  const rebuild = async (brand, prevBrand) => {
    brandfile.write(brand);
    const r = await brandfile.render();
    if (!r.ok) { brandfile.undo(); await brandfile.render().catch(() => {}); return { ok: false, message: "The site could not be rebuilt, so nothing was changed. " + r.message }; }
    return { ok: true };
  };
  const useTheme = (id, label) => serial(async () => {
    const t = store.get(id); if (!t) return { ok: false, message: "That theme is not installed." };
    if (t.assets.length && store.foreign()) return { ok: false, message: "This theme brings pictures, but your site already has a folder or section of its own at /themes/, which VibePress will not touch. Rename that one or pick a theme without pictures." };
    const brand = brandfile.read(), lookId = store.saveLook(brand, label || ("Before switching to " + t.manifest.name + " " + t.manifest.version));
    const nb = store.withLook(brand, t.look, { id: t.id, version: t.manifest.version });
    const r = await rebuild(nb); if (!r.ok) { try { fs.rmSync(path.join(store.root(), "looks", lookId + ".json"), { force: true }); } catch { /* keep */ } return r; }
    if (!brand.themePackage) { const st = store.state(); st.before = store.lookOf(brand); store.saveState(st); }
    return { ok: true };
  });
  /* putting a saved look back ("before" = the look the site had before it first used a theme) */
  const useLook = (which) => serial(async () => {
    const st = store.state(), brand = brandfile.read(); let look, theme = null, label;
    if (which === "before") { if (!st.before) return { ok: false, message: "There is no earlier look to put back." }; look = st.before; label = "your previous look"; }
    else { const s = store.getLook(which); if (!s) return { ok: false, message: "That saved look was not found." }; look = s.look; label = "the look saved " + String(s.at).slice(0, 16).replace("T", " "); if (s.theme && s.theme.id) { const t = store.get(s.theme.id); if (t) theme = { id: t.id, version: t.manifest.version }; } }
    store.saveLook(brand, "Before putting back " + label);
    const nb = store.withLook(brand, look, null); if (theme) nb.themePackage = theme;
    if (nb.banner && /^\/themes\//.test(String(nb.banner.image || "")) && !(theme && nb.banner.image.startsWith("/themes/" + theme.id + "/"))) delete nb.banner;   // a banner picture from a theme that is not in use would be a broken image
    const r = await rebuild(nb); if (!r.ok) return r;
    if (which === "before") { st.before = null; store.saveState(st); }
    else if (!brand.themePackage && nb.themePackage) { st.before = store.lookOf(brand); store.saveState(st); }   // going from your own look to a saved theme look: your own look can be put back
    return { ok: true };
  });

  admin.get("/switch", (req, res) => {
    const t = pkg.ID.test(String(req.query.id || "")) && store.get(req.query.id); if (!t) return res.status(404).send(list(req, "That theme is not installed."));
    const brand = brandfile.read(), v = viewOfInstalled(t);
    res.send(P("Switch theme", `${h1("Switch to " + esc(t.manifest.name) + "?")}<p><a href="/admin/themes/">&larr; Cancel</a></p>
<div class="th"><h2 class="th-t">${esc(t.manifest.name)} <small class="meta">v${esc(t.manifest.version)} by ${esc(t.manifest.author)}</small> ${licBadge(t.manifest.license)}</h2><p>${esc(t.manifest.description)}</p></div>
${changes(brand, v)}
<form method="post" action="/admin/themes/use" class="wide">${hidden(req)}<input type="hidden" name="id" value="${esc(t.id)}"><button>Switch to this theme</button></form>`));
  });
  admin.post("/use", verifyCsrf, async (req, res) => {
    const id = String(req.body.id || ""); if (!pkg.ID.test(id) || !store.get(id)) return res.status(404).send(list(req, "That theme is not installed."));
    const r = await useTheme(id); if (!r.ok) return res.status(500).send(list(req, r.message));
    res.redirect("/admin/themes/?done=used");
  });
  admin.post("/own", verifyCsrf, async (req, res) => {
    const r = await useLook(String(req.body.look || "before")); if (!r.ok) return res.status(400).send(list(req, r.message));
    res.redirect("/admin/themes/?done=own");
  });

  admin.post("/install", verifyCsrf, async (req, res) => {
    const s = staged(req.body.t); if (!s) return res.status(404).send(list(req, "That review has expired. Add the theme again."));
    const v = s.info, m = v.manifest, L = v.licence, brand = brandfile.read(), wasActive = brand.themePackage && brand.themePackage.id === m.id;
    if (L && (L.custom || L.noncommercial) && req.body.ack !== "1") return res.status(400).send(list(req, "Tick the box to say you have read the licence."));
    if (catalog.blocksUploads() && !/^catalogue:/.test(s.meta.source)) { fs.rmSync(s.dir, { recursive: true, force: true }); return res.status(403).send(list(req, "Your host allows only the themes in the catalogue.")); }
    let n = 0;
    try {
      store.install(v, fs.readFileSync(s.zip), s.meta.source);
      if (req.body.sample === "1" && v.content && sample) { const r = await sample(s.zip); if (r && r.ok) n = r.added || 0; else if (r && r.errors) return res.status(400).send(list(req, "The theme was installed, but its sample content could not be added: " + r.errors.slice(0, 2).join(" "))); }
    } catch (e) { return res.status(500).send(list(req, "Install failed: " + String(e.message).slice(0, 150))); }
    fs.rmSync(s.dir, { recursive: true, force: true });
    if (wasActive || req.body.use === "1") { const r = await useTheme(m.id, wasActive ? "Before updating " + m.name + " to " + m.version : undefined); if (!r.ok) return res.status(500).send(list(req, "The theme was installed, but the site was not switched: " + r.message)); res.redirect("/admin/themes/?done=used" + (n ? "&n=" + n : "")); return; }
    res.redirect("/admin/themes/?done=installed" + (n ? "&n=" + n : ""));
  });

  /* ---- removing ---- */
  admin.get("/remove", (req, res) => {
    const t = pkg.ID.test(String(req.query.id || "")) && store.get(req.query.id); if (!t) return res.status(404).send(list(req, "That theme is not installed."));
    const act = brandfile.read().themePackage, isAct = act && act.id === t.id, st = store.state();
    res.send(P("Remove theme", `${h1("Remove " + esc(t.manifest.name) + "?")}<p><a href="/admin/themes/">&larr; Cancel</a></p>
${isAct ? `<p class="note">This theme is in use. ${st.before ? "Your site goes back to the look it had before you first used a theme." : "Your colours, font and layout stay as they are now; only the theme's extra styling, home page template and pictures go."}</p>` : ""}
<p>This removes the theme package from this server. <strong>Your posts, pages, pictures, menu, settings and any sample content you already added are not touched.</strong> You can install it again from its file or the catalogue.</p>
<form method="post" action="/admin/themes/remove" class="wide">${hidden(req)}<input type="hidden" name="id" value="${esc(t.id)}"><button>Remove the theme</button></form>`));
  });
  admin.post("/remove", verifyCsrf, async (req, res) => {
    const id = String(req.body.id || ""); if (!pkg.ID.test(id) || !store.get(id)) return res.status(404).send(list(req, "That theme is not installed."));
    const brand = brandfile.read();
    if (brand.themePackage && brand.themePackage.id === id) {
      if (store.state().before) { const r = await useLook("before"); if (!r.ok) return res.status(500).send(list(req, r.message)); }
      else { const r = await serial(async () => { store.saveLook(brand, "Before removing " + id); const nb = store.withLook(brand, store.lookOf(brand), null); if (nb.banner && /^\/themes\//.test(String(nb.banner.image || ""))) delete nb.banner; return rebuild(nb); }); if (!r.ok) return res.status(500).send(list(req, r.message)); }
    }
    store.remove(id);
    res.redirect("/admin/themes/?done=removed");
  });

  admin.get("/export", (req, res) => {
    const id = String(req.query.id || ""); if (!pkg.ID.test(id) || !store.get(id)) return res.status(404).send("Not found");
    let buf; try { buf = fs.readFileSync(path.join(store.dirOf(id), "package.vptheme")); } catch { return res.status(404).send("Not found"); }
    const t = store.get(id);
    res.set({ "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${id}-${t.manifest.version}.vptheme"`, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" }).send(buf);
  });

  /* ---- make a theme package from the current look (to share, or to put in a catalogue) ---- */
  const mineForm = (req, v, err) => {
    const b = brandfile.read(), L = Object.keys(pkg.KNOWN);
    return P("Make a theme", `${h1("Make a theme from my look")}<p><a href="/admin/themes/">&larr; Themes</a></p>${err ? `<p class="err">${esc(err)}</p>` : ""}
<p class="meta">This packs your current colours, font and layout choices${b.customCss ? ", and your Custom CSS as the theme's extra styling," : ""} into a <code>.vptheme</code> file you can share or install on another site. It does not include your banner picture, logo, menu, words or any content.</p>
<form method="post" action="/admin/themes/mine" class="wide">${hidden(req)}
<label>Short name for the file (3-30 lowercase letters, digits, dashes)<input name="id" value="${esc(v.id || "")}" required pattern="[a-z][a-z0-9-]{2,29}"></label>
<label>Theme name<input name="name" value="${esc(v.name || "")}" required maxlength="60"></label>
<label>Version<input name="version" value="${esc(v.version || "1.0.0")}" required pattern="\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}"></label>
<label>Author<input name="author" value="${esc(v.author || "")}" required maxlength="60"></label>
<label>Description (one or two sentences)<input name="description" value="${esc(v.description || "")}" required maxlength="300"></label>
<label>Licence<select name="license">${L.map(x => `<option value="${esc(x)}"${(v.license || "AGPL-3.0-or-later") === x ? " selected" : ""}>${esc(x)} &ndash; ${esc(pkg.KNOWN[x])}</option>`).join("")}</select></label>
<p class="meta">Your Custom CSS and colours are yours to license as you like. Pick the terms you want others to have.</p>
<button>Make the theme file</button></form>`);
  };
  admin.get("/mine", (req, res) => res.send(mineForm(req, {})));
  admin.post("/mine", verifyCsrf, async (req, res) => {
    const f = req.body || {}, b = brandfile.read(), files = {};
    const man = { id: String(f.id || ""), name: String(f.name || ""), version: String(f.version || ""), author: String(f.author || ""), description: String(f.description || ""), license: String(f.license || ""), vibepress: platform() };
    const look = {}; for (const k of ["colors", "font", "layout"]) if (b[k] && typeof b[k] === "object") look[k] = b[k];
    if (look.font && look.font.import && !String(look.font.import).startsWith(pkg.FONT_HOST)) look.font = { family: look.font.family, import: "" };
    if (look.colors) look.colors = Object.fromEntries(Object.entries(look.colors).filter(([k, v]) => k === "scheme" || /^#[0-9a-f]{6}$/i.test(v)));
    files["theme.json"] = JSON.stringify(man, null, 2); files["brand.json"] = JSON.stringify(look, null, 2);
    if (typeof b.customCss === "string" && b.customCss.trim()) files["theme.css"] = b.customCss;
    const buf = await pkg.pack(files), tmp = path.join(os.tmpdir(), "vp-theme-" + crypto.randomBytes(6).toString("hex") + ".vptheme");
    try { fs.writeFileSync(tmp, buf, { mode: 0o600 }); const r = pkg.inspect(tmp, ctx()); if (!r.ok) return res.status(400).send(mineForm(req, man, r.errors.slice(0, 4).join(" "))); }
    finally { fs.rmSync(tmp, { force: true }); }
    res.set({ "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${man.id}-${man.version}.vptheme"`, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" }).send(buf);
  });

  const summary = () => { try { const a = brandfile.read().themePackage; const t = a && store.get(a.id); return t ? "In use: " + t.manifest.name : "Own look"; } catch { return ""; } };
  return { admin, summary, useTheme, useLook };
};

/* Admin > Languages (0.22.0): the languages of the site's content (default language, the list, start page of each, the switcher and hreflang switches),
   the language the admin itself is shown in by default, and the language files (see them, download one to translate, upload one, remove your own).
   Nothing is fetched from the internet; a language file is a small JSON file you or a translator write. */
const express = require("express"), multer = require("multer");
const i18n = require("./i18n"), UI = require("./ui");

module.exports = ({ page, h1, esc, hidden, verifyCsrf, changed, stamp, counts }) => {
  const admin = express.Router();
  const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: i18n.FILE_LIMITS.bytes, files: 1 } });
  const nat = c => (i18n.info(c) || { native: c }).native;

  const view = (req, msg, kind, form) => {
    const cfg = form || i18n.config(), have = i18n.available(), reg = i18n.registry().filter(r => !cfg.list.some(l => l.code === r.code));
    const used = counts ? counts() : {};
    const rows = cfg.list.map(l => `<tr><td><input type="radio" name="default" value="${esc(l.code)}" aria-label="Default language: ${esc(nat(l.code))}"${l.code === cfg.default ? " checked" : ""}></td>
<td><code>${esc(l.code)}</code> ${i18n.dirOf(l.code) === "rtl" ? '<span class="badge" style="background:var(--blue)">right to left</span>' : ""}<input type="hidden" name="code" value="${esc(l.code)}"></td>
<td><input name="label" value="${esc(l.label)}" maxlength="40" aria-label="Name shown in the switcher for ${esc(l.code)}"></td>
<td><input name="home" value="${esc(l.home)}" maxlength="200" placeholder="/es/" aria-label="Start page for ${esc(l.code)}"></td>
<td class="meta">${used[l.code] || 0}</td>
<td>${l.code === cfg.default ? '<span class="meta">default</span>' : `<label style="display:flex;gap:.3rem;align-items:center"><input type="checkbox" name="drop" value="${esc(l.code)}" style="width:auto"> Remove</label>`}</td></tr>`).join("");
    const lang = (v, cur) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(v === "en" ? "English" : nat(v))}</option>`;
    const files = have.map(c => { const s = i18n.stats(c), L = i18n.load(c), inf = i18n.info(c);
      return `<tr><td><strong lang="${esc(c)}">${esc(inf.native)}</strong> <code>${esc(c)}</code></td><td>${esc(String(s.pct))}% <span class="meta">(${s.done} of ${s.total})</span></td><td>${s.publicDone} of ${s.publicTotal}</td><td>${L && L.owner ? "yours" : "shipped"}${L && L.owner && L.bundled ? " (over the shipped file)" : ""}</td>
<td><a href="/admin/languages/file/${esc(c)}.json">Download</a>${L && L.owner ? `<form class="inline" method="post" action="/admin/languages/remove" style="margin-inline-start:.6rem">${hidden(req)}<input type="hidden" name="code" value="${esc(c)}"><button class="danger">Remove your file</button></form>` : ""}</td></tr>`; }).join("");
    const seen = [...new Set([i18n.config().adminDefault].concat(have))].filter(c => c !== "en" && i18n.load(c)).map(c => ({ c, list: i18n.seenMissing(c).slice(0, 25) })).filter(x => x.list.length);
    return page("Languages", `${h1("Languages")}${msg ? `<p class="${kind === "ok" ? "note" : "err"}">${esc(msg)}</p>` : ""}<p><a href="/admin/">&larr; Dashboard</a></p>
<p class="meta">Two separate things: the languages your <strong>site</strong> is written in (below), and the language the <strong>admin screens</strong> are shown in (each person picks theirs in My account; the default is set here).</p>
<h2>Site languages</h2>
<form class="wide" method="post" action="/admin/languages/save">${hidden(req)}
<div style="overflow-x:auto"><table class="ips"><thead><tr><th scope="col">Default</th><th scope="col">Code</th><th scope="col">Name in the switcher</th><th scope="col">Start page (optional)</th><th scope="col">Posts and pages</th><th scope="col">Remove</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="meta">The <strong>start page</strong> is where the switcher sends a visitor from a page that has no translation, for example <code>/es/</code> (a page you made in Admin &gt; Pages). Leave it empty and the language only appears on pages that are translated into it.</p>
<fieldset class="sched" style="display:grid"><legend>Add a language</legend>
<label>Choose one<select name="add"><option value="">(none)</option>${reg.map(r => `<option value="${esc(r.code)}">${esc(r.name)}: ${esc(r.native)} (${esc(r.code)})</option>`).join("")}</select></label>
<label>Or type a language code (for example <code>pt-BR</code>, <code>sr-Latn</code>)<input name="add_custom" maxlength="14" autocomplete="off"></label></fieldset>
<label style="display:flex;gap:.5rem;align-items:center"><input type="checkbox" name="switcher" value="1" style="width:auto"${cfg.switcher ? " checked" : ""}> Show the language switcher in the header (only on a site with two or more languages)</label>
<label style="display:flex;gap:.5rem;align-items:center"><input type="checkbox" name="hreflang" value="1" style="width:auto"${cfg.hreflang ? " checked" : ""}> Tell search engines about translations (hreflang tags and sitemap links)</label>
<label style="display:flex;gap:.5rem;align-items:center"><input type="checkbox" name="stamp" value="1" style="width:auto" checked> If I change the default language, mark the posts and pages that have no language yet with the language they have been written in until now</label>
<label>Admin screens, default language (a person can choose their own)<select name="admin_default">${lang("en", cfg.adminDefault)}${have.map(c => lang(c, cfg.adminDefault)).join("")}</select></label>
<button>Save languages</button></form>
<p class="meta">Each post and page has its own language (in the blog editor, and under Language on each row of Admin &gt; Pages). Link a post or page to its translations there. Right-to-left languages such as Arabic and Hebrew set the whole page to right-to-left automatically.</p>
<h2>Language files for the admin</h2>
<p class="meta">A language file holds the translation of the admin screens and of the words in the public header, footer and search page. Text with no translation stays in English. Files that come with VibePress are starter translations: have a native speaker check them.</p>
<div style="overflow-x:auto"><table class="ips"><thead><tr><th scope="col">Language</th><th scope="col">Admin screens</th><th scope="col">Public header and search</th><th scope="col">Whose file</th><th scope="col">Actions</th></tr></thead><tbody>${files || '<tr><td colspan="5" class="meta">No language files yet.</td></tr>'}</tbody></table></div>
<h3>Make a new translation</h3>
<form class="inline" method="get" action="/admin/languages/template"><label>Language code<input name="code" maxlength="14" placeholder="es" required style="width:7rem"></label> <button>Download a file to translate</button></form>
<p class="meta">You get a JSON file with every English text and an empty place for each translation. Fill it in (keep <code>{n}</code> and <code>{name}</code> as they are), then upload it below. The format is described in <code>Documentation/multilingual.html</code> in the VibePress folder.</p>
<form method="post" action="/admin/languages/upload" enctype="multipart/form-data" class="wide">${hidden(req)}<label>Language file (.json, up to 2 MB)<input type="file" name="file" accept=".json,application/json" required></label><button>Upload and use it</button></form>
${seen.length ? `<h2>Shown untranslated recently</h2><p class="meta">Texts that appeared on a screen in a language that has no translation for them yet (since the server last started). Most seen first.</p>${seen.map(x => `<h3><span lang="${esc(x.c)}">${esc(nat(x.c))}</span> <a class="meta" href="/admin/languages/seen/${esc(x.c)}.json">Download all as JSON</a></h3><ul class="meta" data-nolang>${x.list.map(([k, n]) => `<li>${esc(k)} (${n})</li>`).join("")}</ul>`).join("")}` : ""}`, { head: UI });
  };

  admin.get("/", (req, res) => res.send(view(req, req.query.m ? String(req.query.m).slice(0, 160) : "", "ok")));

  admin.post("/save", verifyCsrf, async (req, res) => {
    const b = req.body, old = i18n.config(), codes = [].concat(b.code === undefined ? [] : b.code).map(String), labels = [].concat(b.label === undefined ? [] : b.label).map(String), homes = [].concat(b.home === undefined ? [] : b.home).map(String);
    const drop = new Set([].concat(b.drop === undefined ? [] : b.drop).map(i18n.normalize));
    const list = [], bad = m => res.status(400).send(view(req, m, "err", old));
    codes.forEach((c, i) => { const code = i18n.normalize(c); if (!code || drop.has(code) || list.some(l => l.code === code)) return; list.push({ code, label: labels[i] || "", home: homes[i] || "" }); });
    for (const l of list) { l.label = String(l.label).replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40) || nat(l.code); const h = String(l.home).trim();
      if (h && !(/^\/[A-Za-z0-9\-._~\/%]{0,200}$/.test(h) && !h.startsWith("//"))) return bad("A start page is an address on this site such as /es/ (letters, numbers and - _ . / only). Fix: " + h);
      l.home = h; }
    const add = i18n.normalize(b.add_custom) || i18n.normalize(b.add);
    if (String(b.add_custom || "").trim() && !i18n.normalize(b.add_custom)) return bad("That is not a language code. Use letters like es, pt-BR or sr-Latn.");
    if (add && !list.some(l => l.code === add)) list.push({ code: add, label: nat(add), home: "" });
    const def = i18n.normalize(b.default) || old.default;
    if (drop.has(def)) return bad("The default language cannot be removed. Choose another default first.");
    if (!list.some(l => l.code === def)) return bad("The default language must be in the list.");
    if (list.length > i18n.MAX_LANGS) return bad("At most " + i18n.MAX_LANGS + " languages.");
    const adminDefault = i18n.normalize(b.admin_default) || "en";
    let stamped = "";
    if (def !== old.default && b.stamp === "1" && stamp) { const n = stamp(old.default); stamped = n ? " " + n + " post(s) and page(s) with no language were marked " + nat(old.default) + "." : ""; }
    i18n.saveConfig({ default: def, list, switcher: b.switcher === "1", hreflang: b.hreflang === "1", adminDefault });
    res.locals.audit = { detail: "site languages: " + list.map(l => l.code).join(", ") + " (default " + def + ")" };
    try { if (changed) await changed(); } catch { /* a failed refresh is shown by the pages that did not update; the saved list stands */ }
    res.redirect("/admin/languages/?m=" + encodeURIComponent("Languages saved." + stamped));
  });

  admin.get("/file/:name", (req, res) => {
    const c = i18n.normalize(String(req.params.name).replace(/\.json$/, "")), L = c && i18n.load(c);
    if (!L) return res.status(404).send(page("Not found", "<p>No such language file.</p>"));
    const inf = i18n.info(c), out = { vibepress_language: 1, code: c, name: L.meta.name || inf.name, native: L.meta.native || inf.native, strings: L.strings };
    res.set("Content-Type", "application/json; charset=utf-8").set("Content-Disposition", `attachment; filename="${c}.json"`).send(JSON.stringify(out, null, 1));
  });
  admin.get("/template", (req, res) => {
    const c = i18n.normalize(req.query.code); if (!c || c === "en") return res.status(400).send(view(req, "Type a language code such as es or pt-BR (not en: English is the source).", "err"));
    res.set("Content-Type", "application/json; charset=utf-8").set("Content-Disposition", `attachment; filename="${c}.json"`).send(JSON.stringify(i18n.template(c), null, 1));
  });
  admin.get("/seen/:name", (req, res) => {
    const c = i18n.normalize(String(req.params.name).replace(/\.json$/, "")); if (!c) return res.status(404).send(page("Not found", "<p>Not found.</p>"));
    res.set("Content-Type", "application/json; charset=utf-8").set("Content-Disposition", `attachment; filename="seen-${c}.json"`).send(JSON.stringify(i18n.seenMissing(c).map(x => x[0]), null, 1));
  });
  admin.post("/upload", (req, res, next) => up.single("file")(req, res, err => err ? res.status(400).send(view(req, err.code === "LIMIT_FILE_SIZE" ? "That file is over 2 MB." : "The upload failed.", "err")) : next()), verifyCsrf, async (req, res) => {
    if (!req.file) return res.status(400).send(view(req, "Choose a file.", "err"));
    const r = i18n.checkFile(req.file.buffer.toString("utf8")); if (!r.ok) return res.status(400).send(view(req, r.error, "err"));
    i18n.saveOwner(r.code, r.file);
    res.locals.audit = { detail: "language file " + r.code + ": " + r.count + " strings" };
    try { if (changed) await changed(); } catch { /* see above */ }
    res.redirect("/admin/languages/?m=" + encodeURIComponent(nat(r.code) + " installed: " + r.count + " translated texts."));
  });
  admin.post("/remove", verifyCsrf, async (req, res) => {
    const c = i18n.normalize(req.body.code); if (!c || !i18n.removeOwner(c)) return res.redirect("/admin/languages/?m=" + encodeURIComponent("There was no file of yours to remove."));
    res.locals.audit = { detail: "language file " + c + " removed" };
    try { if (changed) await changed(); } catch { /* see above */ }
    res.redirect("/admin/languages/?m=" + encodeURIComponent("Your file for " + nat(c) + " was removed."));
  });
  return { admin };
};

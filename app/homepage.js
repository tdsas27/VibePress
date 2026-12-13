/* Admin > Home page: use the built-in home page, or an HTML page you upload (a single .html, or a .zip holding the page and the files it needs).
   The choice and the uploaded file live in data/ (home.json, home-page.html; see homefile.js) and render-site.js writes site/index.html from them.
   Switching back to the default never deletes the upload, so you can switch again. Administrators only (appearance permission). */
const express = require("express"), multer = require("multer"), crypto = require("crypto"), fs = require("fs");
const UI = require("./ui"), brandfile = require("./brandfile"), home = require("./homefile");

module.exports = ({ page, h1, esc, hidden, verifyCsrf, changed }) => {
  const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: home.ZIP.max + 1024, files: 1 } });
  const kb = n => n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
  const when = iso => { const d = new Date(iso); return isNaN(d) ? "" : d.toISOString().slice(0, 16).replace("T", " ") + " UTC"; };

  const SITE = process.env.SITE_DIR || require("path").join(__dirname, "..", "site");
  const view = (req, msg, ok, over) => {
    const st = Object.assign(home.state(), over || {}), stored = home.readPage(), problem = st.mode === "custom" ? (stored ? (home.check(stored).errors[0] || "") : "The uploaded file is missing.") : "";
    const c = stored ? home.check(stored, { bundle: st.file && st.file.kind === "zip" }) : null, pub = home.publishedInfo();
    const using = st.mode === "custom" && !problem;
    return page("Home page", `${h1("Home page")}<p><a href="/admin/">&larr; Dashboard</a> &middot; <a href="/" target="_blank" rel="noopener">Open your home page<span class="vh"> (opens in a new tab)</span></a> &middot; <a href="/admin/layout/">Layout</a> &middot; <a href="/admin/themes/">Themes</a></p>
${msg ? `<p class="err" role="alert">${esc(msg)}</p>` : ""}${ok ? `<p class="note" style="margin-top:0" role="status">${esc(ok)}</p>` : ""}
<p class="note" style="margin-top:0" role="status"><strong>Right now your site uses ${using ? "your uploaded page" : "the default home page"}.</strong>${st.mode === "custom" && problem ? ` You chose your own page, but it cannot be used (${esc(problem)}), so the default page is shown instead.` : ""}</p>
<p class="meta">The default home page shows your site name, tagline, the latest blog posts and a card for each section. Instead, you can upload one complete HTML page of your own. Nothing changes on your site until you press <strong>Save</strong>.</p>
<form class="wide" method="post" action="/admin/home/save" enctype="multipart/form-data" id="homeform">${hidden(req)}<fieldset class="hgroup"><legend>Which home page?</legend>
<label class="hopt"><input type="radio" name="mode" value="default"${st.mode === "custom" ? "" : " checked"}><span><strong>The default home page</strong><br><span class="meta">Built from your site name, tagline, menu, theme and cards (Admin &gt; Site name, Theme, Layout, Sections).</span></span></label>
<label class="hopt"><input type="radio" name="mode" value="custom"${st.mode === "custom" ? " checked" : ""}><span><strong>My own HTML page</strong><br><span class="meta">The file you upload below is your home page at <code>/</code>.</span></span></label></fieldset>
<fieldset class="hgroup"><legend>Your HTML page or zip</legend>
${st.file && stored ? `<p style="margin:.1rem 0 .6rem"><strong>${esc(st.file.name)}</strong> <span class="meta">&middot; ${st.file.kind === "zip" ? "zip with " + (st.file.files + 1) + " files (page: " + esc(st.file.main || "index.html") + ")" : "single page"} &middot; ${esc(kb(st.file.size))}${st.file.at ? " &middot; uploaded " + esc(when(st.file.at)) : ""}</span> &middot; <a href="/admin/home/preview" target="_blank" rel="noopener">Preview<span class="vh"> (opens in a new tab)</span></a></p>` : `<p class="meta" style="margin:.1rem 0 .6rem">No page uploaded yet.</p>`}
<label>${st.file && stored ? "Replace it with another file" : "HTML file or zip"} (.html, .htm or .zip)<input type="file" name="page" accept=".html,.htm,.zip,text/html,application/zip"></label>
<label class="hopt" style="margin-top:.6rem"><input type="checkbox" name="wrap" value="1"${st.wrap ? " checked" : ""}><span><strong>Add my site's header, menu, footer and theme to this page</strong><br><span class="meta">Leave this off to publish the file exactly as it is (a page that has its own design). Turn it on for a plain page that should look like the rest of the site.</span></span></label></fieldset>
<p><button>Save</button></p></form>
${st.mode === "custom" && !problem && pub.skipped.length ? `<p class="err" role="alert">${esc(pub.skipped.length)} file${pub.skipped.length === 1 ? "" : "s"} from your zip ${pub.skipped.length === 1 ? "was" : "were"} not published because the site now uses that name (${esc(pub.skipped.slice(0, 4).join(", "))}${pub.skipped.length > 4 ? ", ..." : ""}). Rename it inside the zip and upload the zip again.</p>` : ""}
${st.file && st.file.leftCount ? `<section aria-labelledby="hleft"><h2 id="hleft" class="cat">Left out of the zip</h2><p class="meta">${esc(st.file.leftCount)} file${st.file.leftCount === 1 ? " was" : "s were"} not taken: ${esc(st.file.left.slice(0, 8).join(", "))}${st.file.leftCount > 8 ? ", ..." : ""}. Only common web file types are taken (pages, styles, scripts, pictures, fonts, audio, video, PDF, data files), with names made of letters, numbers, dot, dash and underscore.</p></section>` : ""}
${c && c.ok && c.notes.length ? `<section aria-labelledby="hnotes"><h2 id="hnotes" class="cat">Things to know about the uploaded file</h2><ul>${c.notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul></section>` : ""}
${stored ? `<div class="row" style="border:0"><form class="inline" method="post" action="/admin/home/remove">${hidden(req)}<button class="danger" data-confirm="Delete the uploaded page? The site will use the default home page.">Delete the uploaded page</button></form></div>` : ""}
<h2 class="cat">Good to know</h2><ul class="meta">
<li><strong>A zip</strong> may hold the page and the files it needs. Put <code>index.html</code> at the top of the zip, or inside one folder that holds everything. The other files can sit next to it or in folders (<code>css/</code>, <code>images/</code>). The zip's files are published at the top of your site, so <code>style.css</code>, <code>images/a.png</code> and <code>/assets/app.js</code> all work. Up to ${home.ZIP.max / 1048576} MB, ${home.ZIP.files} files and ${home.ZIP.total / 1048576} MB unpacked; the page itself up to ${home.LIMIT / 1048576} MB.</li>
<li>A zip cannot use a top-level name the site already uses (for example <code>uploads</code>, <code>shared</code>, <code>blog</code>, a section or a page); you are told which to rename. A single <code>.html</code> has no other files, so use full web addresses or pictures from Admin &gt; Images.</li>
<li>Your page is published as written. Scripts in it run on your site, so use a page you wrote or trust. <strong>Preview</strong> runs it in a locked box with forms and pop-ups switched off.</li>
<li>While your own page is in use, a theme's home page template and the home cards are not used. The rest of the theme still applies to every other page.</li>
<li>The uploaded file is part of a <em>data</em> backup, so a restore brings your home page back.</li>
<li>The <a href="/admin/site/seo">SEO</a> and <a href="/admin/search/">Search</a> screens read your page like any other page, so give it a <code>&lt;title&gt;</code>.</li></ul>
<style>.hgroup{border:2px solid var(--line);border-radius:1rem;padding:.8rem 1.1rem 1rem;margin:0 0 1rem;max-width:44rem}.hgroup legend{font-weight:700;color:var(--yellow);padding:0 .4rem}
.hopt{display:flex!important;grid-template-columns:none!important;gap:.7rem;align-items:flex-start;font-weight:400!important;padding:.35rem 0}.hopt input{width:auto!important;margin-top:.35rem}</style>`, { head: UI });
  };

  const admin = express.Router();
  admin.get("/", (req, res) => res.send(view(req, "", req.query.saved === "1" ? "Saved. Hard-refresh your site to see it." : req.query.removed === "1" ? "The uploaded page was deleted. The default home page is back." : "")));

  /* A locked preview of the stored page. The sandbox gives it an empty origin: it cannot reach the admin cookie, and forms, pop-ups and navigation are off.
     The browser does not send the sign-in cookie for the page's own pictures and styles (they are cross-site to an empty origin), so the preview lives at
     an unguessable address that works for 15 minutes; it only ever serves the owner's stored home page files, which become public once saved. */
  const tokens = new Map();
  const mint = () => { const now = Date.now(); for (const [k, v] of tokens) if (v < now) tokens.delete(k); while (tokens.size >= 50) tokens.delete(tokens.keys().next().value); const t = crypto.randomBytes(16).toString("hex"); tokens.set(t, now + 15 * 60 * 1000); return t; };
  admin.get("/preview", (req, res) => {
    const buf = home.readPage(), c = buf && home.check(buf, { bundle: true });
    if (!c || !c.ok) return res.status(404).send(page("Preview", `${h1("No page to preview")}<p><a href="/admin/home/">&larr; Home page</a></p>`));
    res.redirect("/admin/home/p/" + mint() + "/");
  });
  const preview = express.Router();
  preview.use("/:tok", (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    const m = /^([0-9a-f]{32})$/.test(String(req.params.tok || "")) && [0, req.params.tok, String(req.path || "/").replace(/^\//, "")];   // [_, token, path inside the page's files]
    if (!m) return res.status(404).type("text/plain").send("Not found");
    const gone = () => res.status(404).type("text/plain").send("This preview has expired. Open it again from Admin > Home page.");
    const exp = tokens.get(m[1]); if (!exp || exp < Date.now()) return gone();
    res.set({ "Content-Security-Policy": "sandbox allow-scripts", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store", "Cross-Origin-Resource-Policy": "cross-origin" });   // the app's default (same-origin) would stop the sandboxed page loading its own files
    let rel = ""; try { rel = decodeURIComponent(m[2] || ""); } catch { return res.status(404).type("text/plain").send("Not found"); }
    if (rel === "" || rel === "index.html") {
      const buf = home.readPage(), c = buf && home.check(buf, { bundle: true }); if (!c || !c.ok) return gone();
      return res.type("text/html; charset=utf-8").send(home.state().wrap ? home.wrap(c.text) : c.text);
    }
    let abs; try { abs = home.fileAbs(rel); if (!fs.statSync(abs).isFile()) throw new Error("no"); } catch { return res.status(404).type("text/plain").send("Not found"); }
    const ext = (rel.split(".").pop() || "").toLowerCase(), mime = home.MIME[ext]; if (!mime || !home.EXT.has(ext)) return res.status(404).type("text/plain").send("Not found");
    res.type(mime).send(fs.readFileSync(abs));
  });

  admin.post("/save", (req, res, next) => up.single("page")(req, res, err => err ? res.status(400).send(view(req, err.code === "LIMIT_FILE_SIZE" ? `That file is over ${home.ZIP.max / 1048576} MB.` : "The upload failed. Please try again.")) : next()), verifyCsrf, async (req, res) => {
    const mode = String(req.body.mode || ""), wrap = req.body.wrap === "1";
    const keep = { state: home.state(), page: home.readPage() };                 // what to put back if the site cannot be rebuilt
    if (mode !== "default" && mode !== "custom") return res.status(400).send(view(req, "Please choose which home page to use."));
    const st = home.state(); st.mode = mode; st.wrap = wrap;
    let upl = null;
    if (req.file && req.file.size) {
      upl = home.readUpload(req.file.buffer, SITE);
      if (!upl.ok) return res.status(400).send(view(req, upl.errors[0], "", { mode, wrap }));
    }
    if (mode === "custom" && !upl) {
      const stored = home.readPage(); if (!stored) return res.status(400).send(view(req, "Choose an HTML file or zip to upload first.", "", { mode, wrap }));
      const c = home.check(stored, { bundle: !!(st.file && st.file.kind === "zip") }); if (!c.ok) return res.status(400).send(view(req, c.errors[0], "", { mode, wrap }));
    }
    let swap = null;
    if (upl) {
      home.savePage(upl.main); swap = home.swapIn(upl.files);
      st.file = { name: home.cleanName(req.file.originalname), size: req.file.buffer.length, at: new Date().toISOString(), sha256: home.sha(req.file.buffer), kind: upl.kind, files: upl.files.length, bytes: upl.bytes || upl.main.length, main: upl.mainName || "", left: upl.left.slice(0, 20), leftCount: upl.left.length };
    }
    home.saveState(st);
    const r = await brandfile.render();
    if (!r.ok) {                                                                   // nothing is changed if the site cannot be rebuilt
      if (keep.page) home.savePage(keep.page); else home.removeMain();
      if (swap) swap.undo();
      home.saveState(keep.state); await brandfile.render();
      return res.status(500).send(view(req, "The site could not be rebuilt, so nothing was changed. " + r.message));
    }
    if (swap) swap.done();
    try { if (changed) await changed(); } catch { /* a listener must never break a save */ }
    res.redirect("/admin/home/?saved=1");
  });

  admin.post("/remove", verifyCsrf, async (req, res) => {
    home.removePage(); home.saveState({ mode: "default", wrap: home.state().wrap, file: null });
    await brandfile.render();                                                      // also takes the zip's files out of the site folder
    try { if (changed) await changed(); } catch { /* a listener must never break a save */ }
    res.redirect("/admin/home/?removed=1");
  });
  return { admin, lockedPreview: preview };
};

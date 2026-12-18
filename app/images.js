/* Image library: upload at /admin/images/, files saved to UPLOAD_DIR (served by Nginx at /uploads/).
   0.11.0: several sizes per picture (srcset, see imagevariants.js), optional AVIF, several files at once, descriptions (alt text) required or
   warned about, a where-used list for every picture and an unused-picture report (see imageusage.js). Settings: imagesettings.js. */
const fs = require("fs"), path = require("path"), crypto = require("crypto"), express = require("express"), multer = require("multer");
let sharp = null; try { sharp = require("sharp"); } catch { /* optional: without it, images are saved as uploaded */ }
const store = require("./store"), UI = require("./ui"), { inside } = require("./safepath");
const V = require("./imagevariants"), S = require("./imagesettings"), usage = require("./imageusage"), { paginate } = require("./postindex");

const MAX_FILES = 20, PER_PAGE = 40, BUDGET_MS = 20000;
const CSS = '<style>.imgitem{align-items:flex-start}.imgmain{flex:1;min-width:16rem;display:flex;flex-direction:column;gap:.4rem}.warnb,.okb,.infob{display:inline-block;padding:.05rem .55rem;border-radius:2rem;font-size:.82rem;border:1px solid var(--line)}.warnb{border-color:#c77;color:#c33}.okb{border-color:#5a9;color:#385}.infob{color:var(--muted)}.imgmain details{font-size:.95rem}.imgmain ul{margin:.3rem 0 .3rem 1.2rem;padding:0}.tabs a{margin-right:1rem}.tabs a.on{font-weight:700;text-decoration:underline}.box{border:1px solid var(--line);border-radius:.8rem;padding:.7rem 1rem;margin:.8rem 0}</style>';
const bytes = n => n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
const NAME_RE = /^[0-9a-f]{16}\.(jpg|png|webp|gif)$/;
const asList = v => (Array.isArray(v) ? v : v === undefined ? [] : [v]).map(String);

module.exports = ({ page, h1, esc, hidden, verifyCsrf, trash = null }) => {
  const DIR = process.env.UPLOAD_DIR || "/var/www/vibepress/site/uploads";
  fs.mkdirSync(DIR, { recursive: true });
  const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: MAX_FILES } });
  const all = () => store.read("uploads.json");
  const hooks = { rebuildPages: null };
  const kind = b => {                                            // check the real file contents, not the name
    if (b.length < 12) return null;
    if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return "jpg";
    if (b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return "png";
    if (b.slice(0, 4).toString() === "RIFF" && b.slice(8, 12).toString() === "WEBP") return "webp";
    if (b.slice(0, 4).toString() === "GIF8") return "gif";
    return null;
  };
  const admin = express.Router();

  let pending = [];                                            // pictures saved with { defer: true } (WordPress import): their entries are written to uploads.json in batches
  const flush = () => { if (pending.length) { const p = pending; pending = []; store.write("uploads.json", p.concat(all())); } };
  const saveImage = async (input, alt, opts) => {                    // shared by this page, the page editor's image button and the importers; throws {code: "type" | "read"}
    const k = Buffer.isBuffer(input) && kind(input);
    if (!k) throw Object.assign(new Error("type"), { code: "type" });
    const decorative = !!(opts && opts.decorative);
    let buf = input, ext = k, extra = {};
    const name0 = crypto.randomBytes(8).toString("hex");
    if (sharp && k !== "gif") {                                // main picture (at most 1600 px), extra sizes and optional AVIF; hidden metadata (like GPS) is dropped
      let made;
      try { made = await V.make(input, S.read()); } catch { throw Object.assign(new Error("read"), { code: "read" }); }
      buf = made.main.buf; ext = "webp";
      try { fs.writeFileSync(inside(DIR, name0 + ".webp"), buf, { mode: 0o644 }); extra = V.writeExtras(DIR, name0 + ".webp", made); }
      catch { V.removeFiles(DIR, name0 + ".webp"); throw Object.assign(new Error("read"), { code: "read" }); }
      try { await sharp(input).rotate().resize({ width: 480, withoutEnlargement: true }).webp({ quality: 75 }).toFile(inside(DIR, name0 + "-t.webp")); } catch { /* the teaser is optional */ }   // small version for blog lists
    } else fs.writeFileSync(inside(DIR, name0 + "." + ext), buf, { mode: 0o644 }); // nosemgrep: name0 is random hex, ext comes from the picture's own bytes, and inside() refuses anything outside DIR
    const name = name0 + "." + ext;
    const rec = Object.assign({ name, alt: decorative ? "" : String(alt || "").trim().slice(0, 150), created: new Date().toISOString(), size: buf.length }, extra);
    if (decorative) rec.decorative = true;
    if (opts && opts.defer) { pending.unshift(rec); if (pending.length >= 500) flush(); } else { flush(); store.write("uploads.json", [rec].concat(all())); }
    usage.invalidate();
    return { name, url: "/uploads/" + name, sizes: extra.variants || [], avif: !!extra.avif, avifError: sharp && S.read().avif && !extra.avif };
  };

  /* ---------- the library page ---------- */
  const noAlt = r => !r.decorative && !String(r.alt || "").trim();
  const infoLine = r => { const t = V.sizeOf(DIR, r.name), i = V.infoOf(r); return [i.w ? i.w + " px wide" : "", i.variants.length ? "sizes " + i.variants.join(", ") + " px" : (r.name.endsWith(".gif") ? "GIF (not resized)" : "one size"), i.avif ? "AVIF" : "", t.files + " file" + (t.files === 1 ? "" : "s") + ", " + bytes(t.bytes)].filter(Boolean).join(" · "); };
  const usesHtml = (u, r) => {
    if (!u.uses.length) return u.onlyOld ? '<span class="infob">Only in earlier versions (Revision history)</span>' : '<span class="infob">Not used anywhere</span>';
    return `<details><summary>Used in ${u.uses.length} place${u.uses.length === 1 ? "" : "s"}${u.missingAlt ? ` <span class="warnb">${u.missingAlt} without a description</span>` : ""}</summary><ul>${u.uses.map(x => `<li>${esc(x.label)}: ${x.edit ? `<a href="${esc(x.edit)}">${esc(x.title)}</a>` : esc(x.title)}${x.view ? ` (<a href="${esc(x.view)}">view</a>)` : ""}${x.state && x.state !== "published" ? ` <span class="meta">${esc(x.state)}</span>` : ""}${x.missingAlt ? ' <span class="warnb">no description here</span>' : ""}</li>`).join("")}</ul></details>`;
  };
  const row = (req, r, scan) => {
    const u = usage.usesOf(scan, r.name, r.decorative), thumb = fs.existsSync(path.join(DIR, r.name.replace(/\.\w+$/, "") + "-t.webp")) ? r.name.replace(/\.\w+$/, "") + "-t.webp" : r.name;
    const snip = `![${r.decorative ? "" : String(r.alt || "").replace(/[\[\]\n]/g, " ")}](/uploads/${r.name})`;
    return `<div class="row imgitem"><img src="/uploads/${esc(thumb)}" alt="" width="80" height="80" style="object-fit:cover;border-radius:.6rem"><div class="imgmain">
<form class="inline" method="post" action="/admin/images/alt">${hidden(req)}<input type="hidden" name="name" value="${esc(r.name)}"><input name="alt" value="${esc(r.alt || "")}" maxlength="150" size="34" aria-label="Description (alt text)" placeholder="Describe the picture"${r.decorative ? " disabled" : ""}> <label class="meta"><input type="checkbox" name="decorative" value="1"${r.decorative ? " checked" : ""}> Decorative</label> <button>Save</button></form>
<div>${noAlt(r) ? '<span class="warnb">No description</span> ' : r.decorative ? '<span class="infob">Decorative</span> ' : '<span class="okb">Described</span> '}<span class="meta">${esc(infoLine(r))}</span></div>
<input class="snip" readonly value="${esc(snip)}" size="38" aria-label="Markdown to paste into a post">
${usesHtml(u, r)}</div>
<form class="inline" method="post" action="/admin/images/delete">${hidden(req)}<input type="hidden" name="name" value="${esc(r.name)}"><button class="danger">Delete</button></form></div>`;
  };
  const sizesNote = cfg => !sharp ? '<p class="err">The picture tool (sharp) is not installed on this server, so pictures are saved exactly as uploaded: one size, no AVIF.</p>' : "";
  const uploadForm = (req, cfg) => `<form class="wide" method="post" action="/admin/images/upload" enctype="multipart/form-data">${hidden(req)}
<label>Pictures (JPG, PNG, WebP or GIF, up to 8 MB each, up to ${MAX_FILES} at a time)<input id="img-files" type="file" name="image" multiple accept="image/jpeg,image/png,image/webp,image/gif" required data-require="${cfg.altMode === "require" ? "1" : "0"}"></label>
<div id="img-rows"></div>
<div id="img-single"><label>Description (alt text, for accessibility and search; used for every picture chosen)<input id="img-alt-all" name="alt" maxlength="150"${cfg.altMode === "require" ? " required" : ""}></label>
<label class="meta"><input type="checkbox" name="decorative" value="1"> These pictures are decorative (nothing to describe)</label></div>
<p class="meta">${cfg.altMode === "require" ? "A description is required for each picture, or tick Decorative." : "A missing description is allowed but will be flagged."} Sizes made: ${cfg.widths.length ? cfg.widths.join(", ") + " px and the main picture" : "the main picture only"}${cfg.avif ? ", plus AVIF" : ""}. <a href="/admin/images/settings">Change</a></p>
<button>Upload</button></form>`;
  const library = (req, opts = {}) => {
    const cfg = S.read(), recs = all(), scan = usage.scan(), show = ["noalt", "unused"].includes(String(req.query && req.query.show)) ? req.query.show : "all";
    const unusedOf = r => { const u = scan.byId.get(r.name.slice(0, 16)); return !u || !u.uses.length; };
    const counts = { all: recs.length, noalt: recs.filter(noAlt).length, unused: recs.filter(unusedOf).length };
    const list = show === "noalt" ? recs.filter(noAlt) : show === "unused" ? recs.filter(unusedOf) : recs;
    const pg = paginate(list, req.query && req.query.page, PER_PAGE), q = p => `/admin/images/?show=${show}&page=${p}`;
    const tab = (k, t) => `<a href="/admin/images/?show=${k}"${show === k ? ' class="on"' : ""}>${t} (${counts[k]})</a>`;
    return page("Images", `${h1("Images")}<p><a href="/admin/blog/">&larr; Blog</a> &nbsp; <a href="/admin/images/settings">Sizes and settings</a> &nbsp; <a href="/admin/images/unused">Unused-picture report</a></p>${sizesNote(cfg)}${opts.error ? `<p class="err">${opts.error}</p>` : ""}${opts.notice || ""}
${uploadForm(req, cfg)}
<p class="meta">Click a line below to copy it, then paste it into your post. Posts and Markdown pages get the sizes (srcset) by themselves.</p>
<p class="tabs">${tab("all", "All")} ${tab("noalt", "Needs a description")} ${tab("unused", "Not used")}</p>
${!scan.complete ? `<p class="meta">Note: ${esc(scan.notes.join(" "))} Unused pictures may be under-reported.</p>` : ""}
${pg.items.map(r => row(req, r, scan)).join("") || '<p class="note">No images here.</p>'}
${pg.pages > 1 ? `<p>${pg.page > 1 ? `<a href="${q(pg.page - 1)}">&larr; Newer</a> ` : ""}Page ${pg.page} of ${pg.pages}${pg.page < pg.pages ? ` <a href="${q(pg.page + 1)}">Older &rarr;</a>` : ""}</p>` : ""}
<script src="/shared/admin-copy.js"></script><script src="/shared/admin-images.js"></script>`, { head: UI + CSS });
  };
  admin.get("/", (req, res) => res.send(library(req)));

  /* ---------- upload (one or many) ---------- */
  admin.post("/upload", (req, res, next) => up.array("image", MAX_FILES)(req, res, err => err ? res.status(400).send(library(req, { error: err.code === "LIMIT_FILE_SIZE" ? "One of the pictures is over 8 MB. Nothing was saved." : err.code === "LIMIT_UNEXPECTED_FILE" || err.code === "LIMIT_FILE_COUNT" ? `Please choose ${MAX_FILES} pictures or fewer at a time. Nothing was saved.` : "Upload failed. Nothing was saved." })) : next()),
    verifyCsrf, async (req, res) => {
      const files = Array.isArray(req.files) ? req.files : req.file ? [req.file] : [], cfg = S.read(), b = req.body || {};
      if (!files.length) return res.status(400).send(library(req, { error: "Please choose at least one picture." }));
      const items = files.map((f, i) => { const dec = b["decorative_" + i] === "1" || (b["alt_" + i] === undefined && b.decorative === "1"); const own = b["alt_" + i] !== undefined ? b["alt_" + i] : b.alt; return { f, dec, alt: dec ? "" : String(Array.isArray(own) ? own[0] : own || "").trim().slice(0, 150) }; });
      if (cfg.altMode === "require") {
        const miss = items.filter(x => !x.alt && !x.dec);
        if (miss.length) return res.status(400).send(library(req, { error: `Nothing was saved. Please describe ${miss.length === 1 ? "this picture" : "these pictures"} (or tick Decorative): ${miss.slice(0, 10).map(x => esc(x.f.originalname || "picture")).join(", ")}${miss.length > 10 ? ", ..." : ""}. Choose the files again.` }));
      }
      const results = [];
      for (const x of items) {
        try { const r = await saveImage(x.f.buffer, x.alt, { decorative: x.dec }); results.push({ name: x.f.originalname || "picture", ok: true, r, noAlt: !x.alt && !x.dec }); }
        catch (e) { results.push({ name: x.f.originalname || "picture", ok: false, error: e.code === "read" ? "could not be read as a picture" : "is not a JPG, PNG, WebP or GIF picture" }); }
      }
      const good = results.filter(r => r.ok), bad = results.filter(r => !r.ok), warn = good.filter(r => r.noAlt);
      const notice = `<div class="box"><strong>${good.length} of ${results.length} picture${results.length === 1 ? "" : "s"} saved.</strong><ul>${results.map(r => r.ok ? `<li>${esc(r.name)}: saved${r.r.sizes.length ? ` with ${r.r.sizes.length + 1} sizes` : ""}${r.r.avif ? " and AVIF" : ""}${r.r.avifError ? " (AVIF could not be made, WebP is used)" : ""}</li>` : `<li>${esc(r.name)} ${esc(r.error)}: not saved.</li>`).join("")}</ul>${warn.length ? `<p class="err"><strong>Warning:</strong> ${warn.length} picture${warn.length === 1 ? " has" : "s have"} no description, so people using a screen reader get nothing for ${warn.length === 1 ? "it" : "them"}. Add one below (see "Needs a description").</p>` : ""}</div>`;
      res.status(good.length || !bad.length ? 200 : 400).send(library(req, { notice }));
    });

  /* ---------- description ---------- */
  admin.post("/alt", verifyCsrf, (req, res) => {
    flush(); const n = String(req.body.name || ""), list = all(), r = NAME_RE.test(n) && list.find(i => i.name === n);
    if (r) { const dec = req.body.decorative === "1"; r.alt = dec ? "" : String(req.body.alt || "").trim().slice(0, 150); if (dec) r.decorative = true; else delete r.decorative; store.write("uploads.json", list); usage.invalidate(); }
    res.redirect("/admin/images/");
  });

  /* ---------- delete (warns when the picture is in use) ---------- */
  /* 0.26.0: a deleted picture is moved to the Trash with all its sizes (nothing has to be rebuilt on restore). Without a Trash it is deleted as before. */
  const removeOne = (n, by) => {
    const rec = all().find(i => i.name === n);
    if (trash && rec) {
      trash.put("image", n, (rec.alt && rec.alt.trim()) || n, { by }, dir => {
        for (const f of V.fileSet(n)) { try { trash.move(inside(DIR, f), path.join(dir, "files", f)); } catch (e) { if (e.code !== "ENOENT") throw e; } }
        fs.writeFileSync(path.join(dir, "record.json"), JSON.stringify(rec), { mode: 0o600 });
      });
    } else { V.removeFiles(DIR, n); try { fs.unlinkSync(inside(DIR, n)); } catch { /* gone */ } }
    store.write("uploads.json", all().filter(i => i.name !== n)); usage.invalidate();
  };
  if (trash) trash.register("image", {
    restore(e, dir) {
      let rec; try { rec = JSON.parse(fs.readFileSync(path.join(dir, "record.json"), "utf8")); } catch { rec = null; }
      if (!rec || !NAME_RE.test(String(rec.name))) return { ok: false, message: "The saved copy of this picture is missing, so it cannot be restored." };
      flush(); if (all().some(i => i.name === rec.name)) return { ok: false, message: "This picture is already in the library." };
      let n = 0; try { for (const f of fs.readdirSync(path.join(dir, "files"))) { const to = inside(DIR, f); if (!fs.existsSync(to)) { trash.move(path.join(dir, "files", f), to); n++; } } } catch { /* no files folder */ }
      if (!fs.existsSync(inside(DIR, rec.name))) return { ok: false, message: "The picture file itself is missing, so it cannot be restored." };
      store.write("uploads.json", [rec].concat(all())); usage.invalidate(); return { ok: true };
    }
  });
  admin.post("/delete", verifyCsrf, (req, res) => {
    flush(); const n = String(req.body.name || "");
    if (!NAME_RE.test(n) || !all().some(i => i.name === n)) return res.redirect("/admin/images/");
    const u = usage.usesOf(usage.scan({ fresh: true }), n, true);
    if ((u.uses.length || u.onlyOld) && req.body.force !== "1") {
      return res.send(page("Delete picture", `${h1("Delete this picture?")}<p><img src="/uploads/${esc(n)}" alt="" width="120" style="border-radius:.6rem"></p><p class="err">It is still used. Deleting it leaves a broken picture ${u.uses.length ? "in:" : "in earlier versions kept by Revision history:"}</p><ul>${(u.uses.length ? u.uses : u.oldPlaces).map(x => `<li>${esc(x.label)}: ${esc(x.title)}</li>`).join("")}</ul>
<form class="inline" method="post" action="/admin/images/delete">${hidden(req)}<input type="hidden" name="name" value="${esc(n)}"><input type="hidden" name="force" value="1"><button class="danger">Delete anyway</button></form> <a href="/admin/images/">Cancel</a>`, { head: UI + CSS }));
    }
    removeOne(n, req.user && req.user.id); res.redirect("/admin/images/");
  });

  /* ---------- unused-picture report ---------- */
  const unusedList = () => {
    flush(); const scan = usage.scan({ fresh: true }), out = [];
    for (const r of all()) { const e = scan.byId.get(r.name.slice(0, 16)); if (e && e.uses.length) continue; const t = V.sizeOf(DIR, r.name); out.push({ r, onlyOld: !!(e && e.onlyOld), bytes: t.bytes, files: t.files }); }
    return { scan, list: out };
  };
  admin.get("/unused", (req, res) => {
    const { scan, list } = unusedList(), total = list.reduce((n, x) => n + x.bytes, 0), pg = paginate(list, req.query.page, 100);
    res.send(page("Unused pictures", `${h1("Unused-picture report")}<p><a href="/admin/images/">&larr; Images</a> &nbsp; <a href="/admin/images/unused.csv">Download as CSV</a></p>
<p>${list.length} of ${all().length} pictures are not used by any post, page, app, link, category, setting or site file${list.length ? `, together ${bytes(total)} on disk (every size counted)` : ""}.</p>
${!scan.complete ? `<p class="err">This report may be incomplete: ${esc(scan.notes.join(" "))} Bulk delete is switched off.</p>` : ""}
<p class="meta">Looked through: posts, pages (Admin > Pages), apps, links, categories, site settings and the page, style and script files in the site folder that VibePress did not make. Not looked through: other websites that show your pictures by address, and anything outside the site folder. Pictures shown only by an earlier version (Revision history) are listed separately and not ticked.</p>
${list.length ? `<form method="post" action="/admin/images/unused/delete">${hidden(req)}${pg.items.map(x => `<div class="row"><label><input type="checkbox" name="names" value="${esc(x.r.name)}"${x.onlyOld ? "" : " checked"}${scan.complete ? "" : " disabled"}> <img src="/uploads/${esc(x.r.name)}" alt="" width="56" height="56" style="object-fit:cover;border-radius:.5rem;vertical-align:middle"></label><span class="meta">${esc(x.r.alt || "(no description)")} · ${esc(String(x.r.created || "").slice(0, 10))} · ${x.files} file${x.files === 1 ? "" : "s"}, ${bytes(x.bytes)}</span>${x.onlyOld ? ' <span class="infob">only in earlier versions</span>' : ""}</div>`).join("")}${scan.complete ? '<p><button class="danger">Delete the ticked pictures...</button> <span class="meta">You will be asked to confirm.</span></p>' : ""}</form>${pg.pages > 1 ? `<p>Page ${pg.page} of ${pg.pages}: ${pg.page < pg.pages ? `<a href="/admin/images/unused?page=${pg.page + 1}">next</a>` : ""} ${pg.page > 1 ? `<a href="/admin/images/unused?page=${pg.page - 1}">previous</a>` : ""}</p>` : ""}` : '<p class="note">Nothing to clean up.</p>'}`, { head: UI + CSS }));
  });
  admin.get("/unused.csv", (req, res) => {
    const { list } = unusedList();
    const lines = ["name,created,files,bytes,state"].concat(list.map(x => [x.r.name, String(x.r.created || "").slice(0, 10), x.files, x.bytes, x.onlyOld ? "only-in-earlier-versions" : "unused"].join(",")));
    res.set("Content-Type", "text/csv; charset=utf-8"); res.set("Content-Disposition", 'attachment; filename="unused-pictures.csv"'); res.send(lines.join("\r\n") + "\r\n");
  });
  admin.post("/unused/delete", verifyCsrf, (req, res) => {
    const want = new Set(asList(req.body.names).filter(n => NAME_RE.test(n))), { scan, list } = unusedList();       // checked again now: only pictures that are STILL unused can go
    const go = list.filter(x => want.has(x.r.name));
    if (!scan.complete) return res.status(400).send(page("Unused pictures", `${h1("Not deleted")}<p class="err">The look-through was incomplete, so nothing was deleted. <a href="/admin/images/unused">Back</a></p>`, { head: UI }));
    if (!go.length) return res.redirect("/admin/images/unused");
    if (req.body.confirm !== "1") {
      return res.send(page("Delete pictures", `${h1(`Delete ${go.length} picture${go.length === 1 ? "" : "s"}?`)}<p>They go to the Trash${trash ? " for " + trash.days() + " day" + (trash.days() === 1 ? "" : "s") + " (Admin > Trash)" : " and cannot be brought back (only a backup can)"}.${go.some(x => x.onlyOld) ? ' <strong>Some are only shown by earlier versions in Revision history; restoring such a version would show a broken picture.</strong>' : ""}</p>
<form method="post" action="/admin/images/unused/delete">${hidden(req)}<input type="hidden" name="confirm" value="1">${go.map(x => `<input type="hidden" name="names" value="${esc(x.r.name)}">`).join("")}<button class="danger">Yes, delete them</button> <a href="/admin/images/unused">Cancel</a></form>`, { head: UI + CSS }));
    }
    const names = new Set(go.map(x => x.r.name)); for (const n of names) removeOne(n, req.user && req.user.id);
    res.redirect("/admin/images/unused");
  });

  /* ---------- settings and "update sizes for existing pictures" ---------- */
  const expectedFor = (r, cfg) => { const i = V.infoOf(r); return { widths: i.w ? S.ALLOWED.filter(w => cfg.widths.includes(w) && w < i.w * 0.92) : null, avif: cfg.avif }; };
  const needsUpdate = (r, cfg) => {
    if (!sharp || /\.gif$/.test(r.name) || r.sizesFailed) return false;
    const i = V.infoOf(r), e = expectedFor(r, cfg);
    return !i.w || !Array.isArray(r.variants) || e.widths.join() !== i.variants.join() || e.avif !== i.avif;
  };
  const settingsPage = (req, o = {}) => {
    const cfg = S.read(), n = all().filter(r => needsUpdate(r, cfg)).length;
    return page("Image settings", `${h1("Image sizes and settings")}<p><a href="/admin/images/">&larr; Images</a></p>${sizesNote(cfg)}${o.error ? `<p class="err">${esc(o.error)}</p>` : ""}${o.ok ? `<p class="note">${esc(o.ok)}</p>` : ""}
<form class="wide" method="post" action="/admin/images/settings">${hidden(req)}
<fieldset><legend>Sizes to make for each new picture</legend><p class="meta">The main picture (up to 1600 px wide) is always kept. Each size below is made too, but only when the picture is larger than it. Browsers pick the smallest one that looks sharp (srcset).</p>
${S.ALLOWED.map(w => `<label class="meta"><input type="checkbox" name="w_${w}" value="1"${cfg.widths.includes(w) ? " checked" : ""}> ${w} px</label> `).join("")}</fieldset>
<fieldset><legend>AVIF</legend><label class="meta"><input type="checkbox" name="avif" value="1"${cfg.avif ? " checked" : ""}${V.avifSupported() ? "" : " disabled"}> Also make AVIF files (about a third smaller than WebP; uploads take a little longer)</label>${V.avifSupported() ? "" : '<p class="meta">AVIF is not available on this server.</p>'}<p class="meta">Posts and Markdown pages offer the AVIF to browsers that can show it; everyone else gets the WebP. Pages from the visual editor get the sizes but not AVIF.</p></fieldset>
<fieldset><legend>Descriptions (alt text) on the upload form</legend>
<label class="meta"><input type="radio" name="altMode" value="require"${cfg.altMode === "require" ? " checked" : ""}> Required: a picture is not saved without a description, unless you tick Decorative</label><br>
<label class="meta"><input type="radio" name="altMode" value="warn"${cfg.altMode === "warn" ? " checked" : ""}> Allowed but warned about: it is saved and flagged "Needs a description"</label>
<p class="meta">Pictures that arrive another way (the page editor, content bundles, the WordPress import) are always saved and flagged if they have no description.</p></fieldset>
<label>How wide pictures are drawn on your pages (the "sizes" hint)<input name="sizes" value="${esc(cfg.sizes)}" maxlength="160"></label><p class="meta">The default fits the blog column. Letters, digits, spaces and ( ) , . % : + * / - only.</p>
<button>Save settings</button></form>
<h2 class="cat">Existing pictures</h2>
<p>${n ? `${n} picture${n === 1 ? " does" : "s do"} not match these settings (older pictures only have one size).` : "All pictures match these settings."} This makes the sizes from the stored picture; the main picture is never changed. It stops after about 20 seconds; press it again to continue.</p>
${n ? `<form class="inline" method="post" action="/admin/images/sizes">${hidden(req)}<button>Update sizes for existing pictures</button></form>` : ""}`, { head: UI + CSS });
  };
  admin.get("/settings", (req, res) => res.send(settingsPage(req)));
  admin.post("/settings", verifyCsrf, (req, res) => {
    const b = req.body || {}, sizes = String(b.sizes || "").trim();
    if (!S.SIZES_OK.test(sizes)) return res.status(400).send(settingsPage(req, { error: "The sizes hint may only use letters, digits, spaces and ( ) , . % : + * / - (up to 160 characters). Nothing was saved." }));
    S.save({ widths: S.ALLOWED.filter(w => b["w_" + w] === "1"), avif: b.avif === "1" && V.avifSupported(), altMode: b.altMode === "warn" ? "warn" : "require", sizes });
    res.send(settingsPage(req, { ok: "Saved. New uploads use these settings. Older pictures keep their sizes until you update them below." }));
  });
  let busy = false;
  admin.post("/sizes", verifyCsrf, async (req, res) => {
    if (busy) return res.status(409).send(settingsPage(req, { error: "An update is already running. Wait a moment and reload." }));
    busy = true; let done = 0, failed = 0, missing = 0; const t0 = Date.now();
    try {
      flush(); const cfg = S.read(), list = all();
      for (const r of list) {
        if (Date.now() - t0 > BUDGET_MS) break;
        if (!needsUpdate(r, cfg)) continue;
        try {
          const f = inside(DIR, r.name); if (!fs.existsSync(f)) { missing++; r.variants = []; r.avif = false; continue; }
          const made = await V.extrasFrom(fs.readFileSync(f), cfg);
          V.removeExtras(DIR, r.name);
          Object.assign(r, V.writeExtras(DIR, r.name, made)); done++;
        } catch { failed++; r.sizesFailed = true; }       // marked, so it is not tried again and again
      }
      store.write("uploads.json", list);
    } finally { busy = false; }
    usage.invalidate();
    if (done && hooks.rebuildPages) { try { await hooks.rebuildPages(); } catch { /* the pages can be rebuilt by hand */ } }
    const left = all().filter(r => needsUpdate(r, S.read())).length;
    res.send(settingsPage(req, { ok: `Updated ${done} picture${done === 1 ? "" : "s"}${failed ? `, ${failed} could not be read` : ""}${missing ? `, ${missing} had no file on disk` : ""}. ${left ? `${left} still to do: press the button again.` : "All done."} Pages made in Admin > Pages were refreshed.` }));
  });

  // Add-only import used by Admin > Content (content bundles). Undo removes a picture only while it is unchanged and no page, post or app uses it.
  const sha = b => crypto.createHash("sha256").update(b).digest("hex");
  const hayOf = () => {                                        // all the text that can show a picture: pages, apps and posts
    const pd = process.env.VP_POSTS_DIR || path.join(__dirname, "data", "posts"), hay = [JSON.stringify(store.read("pages.json", [])), JSON.stringify(store.read("apps.json", []))];
    try { for (const f of fs.readdirSync(pd)) if (f.endsWith(".json")) hay.push(fs.readFileSync(inside(pd, f), "utf8")); } catch { /* no posts */ }
    return hay.join("\n");
  };
  const used = (name, hay) => (hay === undefined ? hayOf() : hay).includes("/uploads/" + name);
  const importer = {
    url: ref => "/uploads/" + ref,
    flush,
    async add(buf, alt, opts) {
      let r; try { r = await saveImage(buf, alt, opts); } catch (e) { return { ok: false, error: e.code === "read" ? "That image could not be read." : "That is not a JPG, PNG, WebP or GIF picture." }; }
      return { ok: true, ref: r.name, hash: sha(fs.readFileSync(inside(DIR, r.name))), url: r.url };
    },
    remove(ref, hash) { return importer.removeBatch([{ ref, hash }])[0]; },
    // Many at once with one look at the posts and one write of uploads.json: -> ["removed" | "changed" | "missing", ...]
    removeBatch(list) {
      flush(); const have = new Set(all().map(i => i.name)), hay = list.length ? hayOf() : "", gone = new Set(), out = [];
      for (const { ref, hash } of list) {
        let f; try { f = inside(DIR, ref); } catch { out.push("missing"); continue; }
        if (!have.has(ref) || !fs.existsSync(f)) { out.push("missing"); continue; }
        if (sha(fs.readFileSync(f)) !== hash || used(ref, hay)) { out.push("changed"); continue; }
        V.removeFiles(DIR, ref); gone.add(ref); out.push("removed");
      }
      if (gone.size) { store.write("uploads.json", all().filter(i => !gone.has(i.name))); usage.invalidate(); }
      return out;
    }
  };
  return { admin, saveImage, importer, setHooks: h => Object.assign(hooks, h) };
};

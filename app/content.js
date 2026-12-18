/* Admin > Content: add-only content bundles. An AI (or a person) writes a zip following content-spec.txt; this page reads it WITHOUT touching the site,
   keeps the items in an inbox (data/inbox/<bundle>/), and shows a checklist. Only items you tick are added, to the destination you choose, and never
   over anything that exists. Every imported item is remembered so a whole bundle can be taken back out while the items are still unchanged. */
const fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto"), express = require("express"), multer = require("multer");
const { marked } = require("marked");
const store = require("./store"), brand = require("./brand"), { inside } = require("./safepath"), zip = require("./zipread"), cc = require("./contentcheck");

module.exports = ({ page, h1, esc, hidden, verifyCsrf, importers }) => {
  const DATA = process.env.VP_DATA_DIR || path.join(__dirname, "data"), INBOX = path.join(DATA, "inbox");
  fs.mkdirSync(INBOX, { recursive: true, mode: 0o700 });
  const PAGE = 50, LOG = "content-log.json";
  const up = multer({ dest: os.tmpdir(), limits: { fileSize: cc.LIMITS.zip, files: 1 } });
  const NAMES = { post: "Blog post", page: "Page", app: "App listing", link: "Link", image: "Picture" };
  const imp = { post: importers.blog, page: importers.pages, app: importers.apps, link: importers.links, image: importers.images };
  const sections = () => Object.fromEntries(Object.entries(importers.pages.sections).map(([k, v]) => [k, v.name]));
  const destName = it => it.type === "page" ? sections()[it.destination] || it.destination : { blog: "Blog", apps: "Apps", links: "Links", images: "Images" }[it.destination];
  const sha = b => crypto.createHash("sha256").update(b).digest("hex");
  const log = (bundle, it, action, extra) => { const l = store.read(LOG, []); l.push(Object.assign({ t: new Date().toISOString(), bundle, item: it.id, type: it.type, action }, extra || {})); store.write(LOG, l.slice(-2000)); };

  // ---- inbox storage
  const dirOf = id => { if (!cc.BUNDLE_ID.test(String(id))) throw new Error("Unsafe bundle name."); return inside(INBOX, id); };
  const load = id => { try { return JSON.parse(fs.readFileSync(path.join(dirOf(id), "bundle.json"), "utf8")); } catch { return null; } };
  const save = b => { const f = path.join(dirOf(b.id), "bundle.json"), t = f + ".tmp"; fs.writeFileSync(t, JSON.stringify(b, null, 1), { mode: 0o600 }); fs.renameSync(t, f); };
  const bundles = () => { try { return fs.readdirSync(INBOX).filter(n => cc.BUNDLE_ID.test(n)).map(load).filter(Boolean).sort((a, b) => b.uploaded.localeCompare(a.uploaded)); } catch { return []; } };
  const bodyOf = (b, it) => { try { return fs.readFileSync(path.join(dirOf(b.id), "body-" + it.n + ".txt"), "utf8"); } catch { return ""; } };
  const imageOf = (b, it) => { try { return fs.readFileSync(path.join(dirOf(b.id), "img-" + it.n + "." + it.ext)); } catch { return null; } };
  const counts = b => { const c = { pending: 0, imported: 0, rejected: 0, failed: 0, invalid: 0 }; b.items.forEach(i => { if (i.errors.length && i.status === "pending") c.invalid++; else c[i.status] = (c[i.status] || 0) + 1; }); return c; };

  // ---- reading an uploaded file into the inbox. Nothing here touches the site.
  async function ingest(file) {
    const raw = fs.readFileSync(file), hash = sha(raw);
    let manifest, files = { has: () => false }, readImg = null;
    const head = raw.subarray(0, 4).toString("latin1");
    if (head === "PK\x03\x04") {
      const L = zip.list(file, cc.LIMITS); if (!L.ok) return { ok: false, errors: [L.error] };
      const names = new Map(L.entries.map(e => [e.name, e]));
      let prefix = ""; if (!names.has("manifest.json")) { const m = L.entries.filter(e => /^[^/]+\/manifest\.json$/.test(e.name)); if (m.length === 1) prefix = m[0].name.replace(/manifest\.json$/, ""); }
      if (!names.has(prefix + "manifest.json")) return { ok: false, errors: ["There is no manifest.json at the top of the zip."] };
      if (names.get(prefix + "manifest.json").size > cc.LIMITS.manifest) return { ok: false, errors: ["manifest.json is larger than " + cc.LIMITS.manifest / 1048576 + " MB."] };
      try { manifest = JSON.parse(zip.read(file, prefix + "manifest.json", cc.LIMITS.manifest).toString("utf8").replace(/^\uFEFF/, "")); } catch { return { ok: false, errors: ["manifest.json is not valid JSON."] }; }
      files = { has: n => names.has(prefix + n), text: n => { if (names.get(prefix + n).size > cc.LIMITS.bodyFile) throw new Error("big"); return zip.read(file, prefix + n, cc.LIMITS.bodyFile).toString("utf8"); }, image: n => zip.read(file, prefix + n, cc.LIMITS.image) };
    } else {
      if (raw.length > cc.LIMITS.manifest) return { ok: false, errors: ["A bare manifest.json may be at most " + cc.LIMITS.manifest / 1048576 + " MB. Use a zip for more."] };
      try { manifest = JSON.parse(raw.toString("utf8").replace(/^\uFEFF/, "")); } catch { return { ok: false, errors: ["This is neither a zip file nor a valid manifest.json."] }; }
    }
    const v = cc.validate(manifest, files, sections(), require("./categories").list().map(c => c.slug)); if (v.errors.length) return { ok: false, errors: v.errors };
    let b = load(v.bundle.id), added = 0, skipped = 0;
    if (b && (b.shas || []).includes(hash)) return { ok: true, id: b.id, added: 0, skipped: v.items.length, same: true };
    const created = !b;
    if (!b) { b = Object.assign({ uploaded: new Date().toISOString(), shas: [], items: [] }, v.bundle); fs.mkdirSync(dirOf(b.id), { recursive: true, mode: 0o700 }); }
    const have = new Set(b.items.map(i => i.id));
    for (const it of v.items) {
      if (have.has(it.id)) { skipped++; continue; }
      it.n = b.items.length ? Math.max(...b.items.map(i => i.n)) + 1 : 0; it.ext = it.ext || "";
      if (it.body != null) { fs.writeFileSync(path.join(dirOf(b.id), "body-" + it.n + ".txt"), it.body, { mode: 0o600 }); it.bodyLen = it.body.length; delete it.body; }
      if (it.imageFile) { fs.writeFileSync(path.join(dirOf(b.id), "img-" + it.n + "." + it.ext), files.image(it.imageFile), { mode: 0o600 }); }
      b.items.push(it); added++;
    }
    b.shas = (b.shas || []).concat(hash).slice(-20); save(b);
    return { ok: true, id: b.id, added, skipped, created };
  }

  // ---- addresses: a free one for the suggestion, so a clash becomes a copy under a new name rather than a refusal
  const taken = (it, slug, section, claimed) => (it.type === "page" ? imp.page.exists(slug, section) : imp[it.type].exists(slug)) || claimed.has(it.type + "|" + section + "|" + slug);
  const freeSlug = (it, slug, section, claimed) => {
    const max = imp[it.type].max || 60; let s = cc.slugify(slug, max) || it.type, n = 1;
    while (taken(it, s, section, claimed) && n < 500) { n++; const suf = "-" + n; s = cc.slugify(slug, max - suf.length) + suf; }
    return s;
  };

  // ---- importing. Items go in dependency order: a picture before the page that shows it.
  async function importItems(b, picks, auto) {
    const byId = new Map(b.items.map(i => [i.id, i])), results = [], map = {};
    b.items.filter(i => i.status === "imported" && i.result).forEach(i => { map[i.id] = i.result.url; });
    const todo = picks.map(p => ({ it: byId.get(p.id), p })).filter(x => x.it && !x.it.errors.length && (x.it.status === "pending" || x.it.status === "failed"));
    const claimed = new Set(), left = new Set(todo.map(x => x.it.id)); let progress = true;
    // Where each ticked item will end up is known before anything is written (section + address), so two items may link to each other.
    // Only pictures have a name that is not known until they are saved, so an item that uses a ticked picture waits for it.
    for (const x of todo) {
      const it = x.it; if (it.type === "image") continue;
      x.sec = it.type === "page" ? (sections()[x.p.dest] ? x.p.dest : it.destination) : "";
      x.slug = auto ? freeSlug(it, x.p.slug || it.slug, x.sec, claimed) : cc.slugify(x.p.slug || it.slug, imp[it.type].max || 60);
      if (x.slug) { claimed.add(it.type + "|" + x.sec + "|" + x.slug); map[it.id] = it.type === "page" ? imp.page.url({ section: x.sec, slug: x.slug }) : imp[it.type].url(x.slug); }
    }
    const fail = (it, msg) => { it.status = "failed"; it.error = msg; results.push({ it, ok: false, msg }); log(b.id, it, "failed", { error: msg }); };
    while (left.size && progress) {
      progress = false;
      for (const x of todo.slice()) {
        const it = x.it; if (!left.has(it.id)) continue;
        const need = (it.refs || []).filter(r => byId.has(r) && !(r in map));
        if (need.some(r => left.has(r))) continue;                         // a picture it uses is still waiting its turn
        left.delete(it.id); progress = true;
        if (need.length) { fail(it, "It uses " + need.map(r => `"${(byId.get(r).title || r)}"`).join(", ") + ", which is not imported. Import that first (tick it too)."); continue; }
        const sec = x.sec, slug = x.slug || "";
        if (it.type !== "image" && !slug) { fail(it, "Please give it an address name."); continue; }
        const R = s => cc.resolveRefs(s, new Proxy(map, { has: (t, k) => k in t || !byId.has(k), get: (t, k) => k in t ? t[k] : "#" })).text;
        const status = x.p.status === "draft" ? "draft" : "published", body = R(bodyOf(b, it));
        let r;
        try {
          if (it.type === "image") r = await imp.image.add(imageOf(b, it), it.alt);
          else if (it.type === "post") r = imp.post.add({ slug, title: it.title, body, tags: it.tags, categories: it.categories, status, published: it.published, seoTitle: it.seo_title, seoDesc: it.seo_description, canonical: it.canonical, noindex: it.noindex, featured: it.featured, series: it.series, seriesOrder: it.series_order });   // 0.28.0: optional search and sharing fields, featured and series; a value that does not pass the checks is left out
          else if (it.type === "page") r = await imp.page.add({ section: sec, slug, title: it.title, description: R(it.description), icon: it.icon, kind: it.format === "html" ? "html" : "text", content: body, status, seoTitle: it.seo_title, seoDesc: it.seo_description, canonical: it.canonical, noindex: it.noindex });
          else if (it.type === "link") r = imp.link.add({ slug, title: it.title, url: R(it.url), description: it.description, category: it.category });
          else if (it.type === "app") r = imp.app.add({ slug, title: it.title, tagline: it.tagline, description: body, icon: R(it.icon), webUrl: R(it.webUrl) });
        } catch (e) { r = { ok: false, error: "Unexpected error: " + String(e.message).slice(0, 120) }; }
        if (!r || !r.ok) { delete map[it.id]; fail(it, (r && r.error) || "Not imported."); continue; }
        it.status = "imported"; delete it.error; it.result = { ref: r.ref, hash: r.hash, url: r.url, at: new Date().toISOString(), seq: (b.seq = (b.seq || 0) + 1), dest: it.type === "page" ? sec : it.destination, status: it.type === "image" ? "published" : status, slug };
        map[it.id] = r.url; results.push({ it, ok: true, url: r.url, slug }); log(b.id, it, "imported", { ref: r.ref, dest: it.result.dest, status: it.result.status });
      }
    }
    left.forEach(id => { const it = byId.get(id); fail(it, "It depends on items that could not be imported."); });
    save(b); return results;
  }
  const undo = async b => {
    const out = [];
    for (const it of b.items.filter(i => i.status === "imported" && i.result).sort((x, y) => y.result.seq - x.result.seq)) {
      const t = it.type, s = await imp[t].remove(it.result.ref, it.result.hash);
      if (s === "removed" || s === "missing") { it.status = "pending"; delete it.result; delete it.error; log(b.id, it, "undone", { how: s }); }
      out.push({ it, s });
    }
    save(b); return out;
  };

  // ---- the context pack: what already exists, so an AI can avoid duplicates and match the structure
  const context = drafts => {
    const keep = x => drafts || x.status !== "draft", secs = importers.pages.sections;
    return { vibepress_context: 1, generated: new Date().toISOString(), site: { name: brand.name, url: process.env.SITE_URL || "" },
      page_destinations: Object.entries(secs).map(([k, v]) => ({ key: k, name: v.name, path: v.dir ? "/" + v.dir + "/" : "/" })),
      post_categories: require("./categories").list().map(c => ({ key: c.slug, name: c.title })),
      limits: { items: cc.LIMITS.items, zip_mb: cc.LIMITS.zip / 1048576, image_mb: cc.LIMITS.image / 1048576 },
      existing: { pages: store.read("pages.json", []).filter(keep).map(p => ({ section: p.section, slug: p.slug, title: p.title })),
        posts: (() => { try { return require("./postindex").forDir(require("./postindex").postsDir()).all().filter(p => drafts || require("./postindex").isLive(p)).map(p => ({ slug: p.slug, title: p.title, tags: p.tags || [] })); } catch { return []; } })(),
        apps: store.read("apps.json", []).map(a => ({ slug: a.slug, name: a.name })), links: store.read("links.json", []).map(l => ({ slug: l.slug, title: l.title, category: l.category || "" })),
        bundles: bundles().map(x => ({ bundle_id: x.id, items: x.items.map(i => i.id) })) } };
  };

  // ---- pages
  const HEAD = "<style>.ct{width:100%;border-collapse:collapse}.ct th,.ct td{padding:.5rem .6rem;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}.ct input[type=text],.ct select{width:100%;min-width:7rem;padding:.35rem .5rem;font-size:.9rem}.ct .w{color:var(--orange);font-size:.85rem;margin:.2rem 0}.ct .e{color:var(--red);font-size:.85rem;margin:.2rem 0}.ct .done{opacity:.75}.pill{display:inline-block;padding:.1rem .6rem;border-radius:1rem;border:1px solid var(--line);font-size:.8rem}.bar{display:flex;flex-wrap:wrap;gap:.6rem;margin:1rem 0;align-items:center}.bar button{padding:.5rem 1rem}form.wide{max-width:none}</style>";
  const P = (t, b) => page(t, b, { head: HEAD });
  const admin = express.Router();
  const note = m => m ? `<p class="note">${esc(m)}</p>` : "";
  const home = (req, msg, errs) => P("Content", `${h1("Content")}<p><a href="/admin/">&larr; Dashboard</a></p>${note(msg)}${errs ? `<div class="err"><p><strong>That file was not accepted. Nothing was added to your site.</strong></p><ul>${errs.slice(0, 12).map(e => `<li>${esc(e)}</li>`).join("")}</ul></div>` : ""}
<p>Bring in new posts, pages, links, app listings and pictures made by an AI or by someone else. They wait in an inbox until <strong>you</strong> tick them on a checklist and choose where each goes. Nothing is ever replaced.</p>
<form class="wide" method="post" action="/admin/content/upload" enctype="multipart/form-data">${hidden(req)}<label>Content bundle (a .zip, or a single manifest.json; up to ${cc.LIMITS.zip / 1048576} MB)<input type="file" name="bundle" accept=".zip,.json,application/zip,application/json" required></label><button>Upload to the inbox</button></form>
<h2>For the AI</h2><p><a href="/admin/content/spec">Download the specification</a> (give this to the AI), <a href="/admin/content/schema.json">JSON Schema</a>, and the site's <a href="/admin/content/context.json">context pack</a> (what you already have, so it avoids duplicates) or <a href="/admin/content/context.json?drafts=1">with draft titles</a>.</p>
<h2>Inbox</h2>${bundles().map(b => { const c = counts(b); return `<div class="row"><strong><a href="/admin/content/bundle/${esc(b.id)}">${esc(b.title)}</a></strong><span class="meta">${esc(b.id)}</span><span class="meta">${b.items.length} items: ${c.pending} waiting, ${c.imported} added, ${c.rejected} rejected${c.failed ? ", " + c.failed + " failed" : ""}${c.invalid ? ", " + c.invalid + " invalid" : ""}</span><span class="meta">${new Date(b.uploaded).toLocaleDateString("en-US")}</span></div>`; }).join("") || '<p class="meta">No bundles yet.</p>'}`);
  admin.get("/", (req, res) => res.send(home(req, String(req.query.m || "").slice(0, 300))));
  admin.get("/spec", (req, res) => { res.type("text/plain; charset=utf-8").set("Content-Disposition", 'attachment; filename="vibepress-content-spec.txt"').sendFile(path.join(__dirname, "content-spec.txt")); });
  admin.get("/schema.json", (req, res) => { res.type("application/json").set("Content-Disposition", 'attachment; filename="vibepress-content-bundle.schema.json"').sendFile(path.join(__dirname, "content-bundle.schema.json")); });
  admin.get("/context.json", (req, res) => { res.set("Content-Disposition", 'attachment; filename="vibepress-context.json"').json(context(req.query.drafts === "1")); });
  admin.post("/upload", (req, res, next) => up.single("bundle")(req, res, err => err ? res.status(400).send(home(req, "", [err.code === "LIMIT_FILE_SIZE" ? "That file is over " + cc.LIMITS.zip / 1048576 + " MB." : "The upload did not finish."])) : next()), verifyCsrf, async (req, res) => {
    const f = req.file; if (!f) return res.status(400).send(home(req, "", ["Please choose a file."]));
    let r; try { r = await ingest(f.path); } catch (e) { r = { ok: false, errors: ["The file could not be read (" + String(e.message).slice(0, 80) + ")."] }; } finally { fs.rm(f.path, { force: true }, () => {}); }
    if (!r.ok) return res.status(400).send(home(req, "", r.errors));
    const msg = r.same ? "That exact file was already uploaded; nothing new." : `${r.added} new item${r.added === 1 ? "" : "s"} added to the inbox${r.skipped ? ", " + r.skipped + " already there and left alone" : ""}.`;
    res.redirect("/admin/content/bundle/" + r.id + "?m=" + encodeURIComponent(msg));
  });

  const stateBadge = it => it.status === "imported" ? '<span class="pill">added</span>' : it.status === "rejected" ? '<span class="pill">rejected</span>' : it.status === "failed" ? '<span class="pill" style="color:var(--red)">failed</span>' : it.errors.length ? '<span class="pill" style="color:var(--red)">invalid</span>' : '<span class="pill">waiting</span>';
  const checklist = (req, b, msg) => {
    const pg = Math.max(1, parseInt(req.query.p, 10) || 1), show = req.query.show === "all" ? "all" : "open", all = req.query.sel === "all";
    const rows = b.items.filter(i => show === "all" || i.status === "pending" || i.status === "failed"), pages = Math.max(1, Math.ceil(rows.length / PAGE)), cur = rows.slice((pg - 1) * PAGE, pg * PAGE), claimed = new Set();
    const secOpts = sel => Object.entries(sections()).map(([k, n]) => `<option value="${esc(k)}"${k === sel ? " selected" : ""}>${esc(n)}</option>`).join("");
    const c = counts(b), q = (o) => "?" + new URLSearchParams(Object.assign({ p: pg, show }, o)).toString();
    const tr = it => {
      const open = (it.status === "pending" || it.status === "failed") && !it.errors.length, sec = it.destination, slug = it.type === "image" ? "" : open ? freeSlug(it, it.slug, sec, claimed) : (it.result ? it.result.slug : it.slug);
      if (open && it.type !== "image") claimed.add(it.type + "|" + sec + "|" + slug);
      const diff = open && slug !== it.slug && it.slug ? `<div class="w">"${esc(it.slug)}" is taken, so "${esc(slug)}" is suggested.</div>` : "";
      return `<tr class="${open ? "" : "done"}"><td>${open ? `<input type="checkbox" name="sel" value="${esc(it.id)}"${all ? " checked" : ""} aria-label="Select ${esc(it.title)}">` : ""}</td>
<td>${NAMES[it.type] || "?"}<br>${stateBadge(it)}</td>
<td><strong>${esc(it.title)}</strong><br><span class="meta">${esc(it.id)}</span>${it.errors.map(e => `<div class="e">✖ ${esc(e)}</div>`).join("")}${it.warnings.map(w => `<div class="w">⚠ ${esc(w)}</div>`).join("")}${it.error ? `<div class="e">✖ ${esc(it.error)}</div>` : ""}
<details><summary>Preview and notes</summary>${it.type === "link" ? `<p>${esc(it.url)}</p>` : `<p><a href="/admin/content/preview/${esc(b.id)}/${it.n}" target="_blank" rel="noopener">Open a safe preview</a></p>`}${it.description ? `<p>${esc(it.description.slice(0, 300))}</p>` : ""}${it.notes ? `<p><strong>Note from the author:</strong> ${esc(it.notes)}</p>` : ""}${it.source && (it.source.note || it.source.urls.length) ? `<p><strong>Source:</strong> ${esc(it.source.note)} ${it.source.urls.map(u => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u)}</a>`).join(" ")}</p>` : ""}${it.refs && it.refs.length ? `<p class="meta">Uses: ${esc(it.refs.join(", "))}</p>` : ""}</details></td>
<td>${open && it.type === "page" ? `<select name="dest_${esc(it.id)}">${secOpts(it.destination)}</select>` : esc(it.result && it.type === "page" ? sections()[it.result.dest] || it.result.dest : destName(it))}</td>
<td>${open && it.type !== "image" ? `<input type="text" name="slug_${esc(it.id)}" value="${esc(slug)}" maxlength="80">${diff}` : it.status === "imported" ? `<a href="${esc(it.result.url)}">${esc(it.result.url)}</a>` : ""}</td>
<td>${open ? `<select name="st_${esc(it.id)}"><option value="published"${it.want === "published" ? " selected" : ""}>Publish</option><option value="draft"${it.want === "draft" ? " selected" : ""}>Save as draft</option></select>` : it.status === "imported" ? (it.result.status === "draft" ? "Draft" : "Published") : ""}</td></tr>`;
    };
    return P("Checklist", `${h1(esc(b.title))}<p><a href="/admin/content/">&larr; Content</a> &nbsp; <span class="meta">${esc(b.id)}${b.generator ? " | made by " + esc(b.generator) : ""}</span></p>${note(msg)}${b.notes ? `<p class="note">${esc(b.notes)}</p>` : ""}
<p class="meta">${b.items.length} items: ${c.pending} waiting, ${c.imported} added, ${c.rejected} rejected, ${c.failed} failed, ${c.invalid} invalid. Nothing is on your site until you import it, and imports never replace anything.</p>
<p>${show === "open" ? `<a href="${q({ show: "all", p: 1 })}">Show everything</a>` : `<a href="${q({ show: "open", p: 1 })}">Show only items still waiting</a>`} | <a href="${q({ sel: "all" })}">Tick all on this page</a> | <a href="${q({})}">Untick</a></p>
<form class="wide" method="post" action="/admin/content/bundle/${esc(b.id)}/act">${hidden(req)}<input type="hidden" name="p" value="${pg}"><input type="hidden" name="show" value="${show}">
<div class="scroll" style="overflow-x:auto"><table class="ct"><thead><tr><th></th><th>What</th><th>Title</th><th>Goes to</th><th>Address</th><th>Publish?</th></tr></thead><tbody>${cur.map(tr).join("") || '<tr><td colspan="6">Nothing to show here.</td></tr>'}</tbody></table></div>
<div class="bar"><button name="do" value="import">Import ticked items</button><button name="do" value="reject" class="danger">Reject ticked</button><button name="do" value="restore">Put ticked rejected items back</button></div></form>
${pages > 1 ? `<p>Page ${pg} of ${pages}: ${pg > 1 ? `<a href="${q({ p: pg - 1 })}">&larr; Previous</a>` : ""} ${pg < pages ? `<a href="${q({ p: pg + 1 })}">Next &rarr;</a>` : ""}</p>` : ""}
<form class="wide" method="post" action="/admin/content/bundle/${esc(b.id)}/act">${hidden(req)}<div class="bar"><button name="do" value="import_all">Import everything still waiting (as suggested; clashing addresses get a new name)</button></div></form>
<p><a href="/admin/content/bundle/${esc(b.id)}/undo">Take this bundle back out</a> (only what you have not changed since) | <a href="/admin/content/bundle/${esc(b.id)}/delete">Delete this inbox copy</a></p>`);
  };
  const withBundle = (req, res, f) => { let b = null; try { b = load(req.params.id); } catch { /* bad name */ } return b ? f(b) : res.redirect("/admin/content/"); };
  admin.get("/bundle/:id", (req, res) => withBundle(req, res, b => res.send(checklist(req, b, String(req.query.m || "").slice(0, 300)))));
  admin.get("/image/:id/:n", (req, res) => withBundle(req, res, b => { const it = b.items.find(i => String(i.n) === req.params.n && i.type === "image"), img = it && imageOf(b, it);
    if (!img) return res.status(404).send("Not found"); res.type({ jpg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" }[it.ext] || "application/octet-stream").set("Cache-Control", "no-store").send(img); }));
  admin.get("/preview/:id/:n", (req, res) => withBundle(req, res, b => {
    const it = b.items.find(i => String(i.n) === req.params.n); if (!it) return res.status(404).send("Not found");
    const nohash = s => cc.resolveRefs(s, new Proxy({}, { has: () => true, get: () => "#" })).text;
    let inner;
    if (it.type === "image") inner = `<img src="/admin/content/image/${esc(b.id)}/${it.n}" alt="${esc(it.alt || "")}" style="max-width:100%">`;
    else { const body = nohash(bodyOf(b, it)); inner = it.format === "html" ? cc.cleanHtml(body) : cc.cleanHtml(marked.parse(body, { gfm: true })); }
    // The preview is inert: the response itself forbids scripts, plugins, forms and framing (CSP "sandbox"), on top of the cleaning.
    res.set("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'").set("Cache-Control", "no-store")
      .send(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Preview</title><link rel="stylesheet" href="/shared/tds.css"></head><body><main id="main"><p class="note">Preview only: ${esc(NAMES[it.type])}. Links are switched off.</p><h1>${esc(it.title)}</h1>${inner}</main></body></html>`);
  }));
  admin.post("/bundle/:id/act", verifyCsrf, (req, res) => withBundle(req, res, async b => {
    const body = req.body || {}, sel = [].concat(body.sel || []).map(String), act = String(body.do || ""), back = (m) => res.redirect(`/admin/content/bundle/${b.id}?p=${parseInt(body.p, 10) || 1}&show=${body.show === "all" ? "all" : "open"}&m=${encodeURIComponent(m)}`);
    if (act === "reject" || act === "restore") {
      let n = 0; for (const it of b.items) if (sel.includes(it.id)) { if (act === "reject" && (it.status === "pending" || it.status === "failed")) { it.status = "rejected"; delete it.error; n++; log(b.id, it, "rejected"); } else if (act === "restore" && it.status === "rejected") { it.status = "pending"; n++; log(b.id, it, "restored"); } }
      save(b); return back(`${n} item${n === 1 ? "" : "s"} ${act === "reject" ? "rejected" : "put back"}.`);
    }
    if (act !== "import" && act !== "import_all") return back("Nothing was done.");
    const ids = act === "import_all" ? b.items.filter(i => i.status === "pending" || i.status === "failed").map(i => i.id) : sel;
    if (!ids.length) return back("Tick at least one item first.");
    const picks = ids.map(id => { const it = b.items.find(i => i.id === id); return it && { id, dest: act === "import" ? body["dest_" + id] : it.destination, slug: act === "import" ? body["slug_" + id] : it.slug, status: act === "import" ? body["st_" + id] : it.want }; }).filter(Boolean);
    const r = await importItems(b, picks, act === "import_all"), ok = r.filter(x => x.ok);
    res.send(P("Import result", `${h1("Import result")}<p>${ok.length} added, ${r.length - ok.length} not added. Nothing existing was changed.</p><ul>${r.map(x => x.ok ? `<li>✔ ${esc(NAMES[x.it.type])} <strong>${esc(x.it.title)}</strong> &rarr; <a href="${esc(x.url)}">${esc(x.url)}</a></li>` : `<li>✖ <strong>${esc(x.it.title)}</strong>: ${esc(x.msg)}</li>`).join("")}</ul><p><a class="btn" href="/admin/content/bundle/${esc(b.id)}">Back to the checklist</a></p>`));
  }));
  admin.get("/bundle/:id/undo", (req, res) => withBundle(req, res, b => { const n = b.items.filter(i => i.status === "imported").length;
    res.send(P("Take bundle back out", `${h1("Take this bundle back out?")}<p>${n} item${n === 1 ? " was" : "s were"} added from <strong>${esc(b.title)}</strong>. This removes each one that is still exactly as it was imported. Anything you have edited since, and any picture a page still uses, is left in place and listed.</p><form method="post" action="/admin/content/bundle/${esc(b.id)}/undo">${hidden(req)}<button class="danger">Yes, take them out</button></form><p><a href="/admin/content/bundle/${esc(b.id)}">Cancel</a></p>`)); }));
  admin.post("/bundle/:id/undo", verifyCsrf, (req, res) => withBundle(req, res, async b => { const r = await undo(b);
    res.send(P("Result", `${h1("Result")}<ul>${r.map(x => `<li>${x.s === "changed" ? "⚠ Left in place (changed since import or still in use)" : "✔ Removed"}: <strong>${esc(x.it.title)}</strong></li>`).join("") || "<li>Nothing had been added.</li>"}</ul><p><a class="btn" href="/admin/content/bundle/${esc(b.id)}">Back to the checklist</a></p>`)); }));
  admin.get("/bundle/:id/delete", (req, res) => withBundle(req, res, b => res.send(P("Delete inbox copy", `${h1("Delete this inbox copy?")}<p>This removes the waiting items of <strong>${esc(b.title)}</strong> from the inbox. Anything already added to your site stays. You will no longer be able to take this bundle back out.</p><form method="post" action="/admin/content/bundle/${esc(b.id)}/delete">${hidden(req)}<button class="danger">Yes, delete the inbox copy</button></form><p><a href="/admin/content/bundle/${esc(b.id)}">Cancel</a></p>`))));
  admin.post("/bundle/:id/delete", verifyCsrf, (req, res) => withBundle(req, res, b => { fs.rmSync(dirOf(b.id), { recursive: true, force: true }); log(b.id, { id: "*", type: "bundle" }, "inbox-deleted"); res.redirect("/admin/content/?m=" + encodeURIComponent("Inbox copy deleted.")); }));
  return { admin, core: { ingest, importItems, undo, context, load, bundles } };
};

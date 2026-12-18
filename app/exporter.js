/* Admin > Import / Export > Export everything: the whole site as plain files you can read without VibePress.
   A zip with: posts/<address>.md and pages/<section>/<address>.md (or .html for HTML pages), each with its details at the top;
   vibepress-export.json (every post, page, link, app listing, redirect and picture, with the file each one is in); media/ (the pictures).
   The zip is streamed one file at a time, so a site with thousands of posts does not need much memory and the download does not time out. */
const fs = require("fs"), path = require("path"), express = require("express");
const store = require("./store"), brand = require("./brand"), postindex = require("./postindex"), sched = require("./schedule"), { ZipWriter } = require("./zipwrite"), { inside } = require("./safepath");

const LIMIT = 3.5 * 1024 * 1024 * 1024;                          // the zip format used here stops at 4 GB
const yq = v => JSON.stringify(String(v));
const front = pairs => "---\n" + pairs.filter(([, v]) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length)).map(([k, v]) => k + ": " + (Array.isArray(v) ? "[" + v.map(yq).join(", ") + "]" : typeof v === "boolean" ? String(v) : yq(v))).join("\n") + "\n---\n\n";
const SLUG = /^[a-z0-9-]{1,80}$/, UPNAME = /^[0-9a-f]{16}\.(jpg|png|webp|gif)$/;

module.exports = ({ page, h1, esc, hidden, verifyCsrf }) => {
  const uploadDir = () => process.env.UPLOAD_DIR || "/var/www/vibepress/site/uploads";
  const posts = () => postindex.forDir(postindex.postsDir()).all();
  const uploads = () => store.read("uploads.json", []).filter(u => u && UPNAME.test(String(u.name)));
  const pagesList = () => store.read("pages.json", []).filter(p => p && SLUG.test(String(p.slug)) && /^[a-z0-9-]+$/.test(String(p.section)));
  const mediaBytes = () => { let n = 0; for (const u of uploads()) { try { n += fs.statSync(inside(uploadDir(), u.name)).size; } catch { /* missing file */ } } return n; };
  const mb = b => (b / 1048576 >= 10 ? Math.round(b / 1048576) : Math.round(b / 104857.6) / 10) + " MB";
  const tabs = '<p class="tabs"><a href="/admin/import/">WordPress import</a> <a href="/admin/import/export" class="on">Export everything</a></p>';

  const view = (req, msg) => {
    const media = uploads(), bytes = mediaBytes();
    return page("Export everything", `${h1("Import / Export")}${tabs}${msg ? `<p class="err">${esc(msg)}</p>` : ""}
<p>Download your whole site as plain files: every post and page as a Markdown (or HTML) file, one JSON file that describes everything, and your pictures. You can open them without VibePress, which is the point: nothing here locks you in.</p>
<ul><li><strong>${posts().length}</strong> posts (drafts and scheduled ones too), <strong>${pagesList().length}</strong> pages, <strong>${store.read("links.json", []).length}</strong> links, <strong>${store.read("apps.json", []).length}</strong> app listings, <strong>${((store.read("redirects.json", {}).rules) || []).length}</strong> redirects</li>
<li><strong>${media.length}</strong> pictures, about ${esc(mb(bytes))}</li></ul>
<p class="meta">Not included: comments (they are plugin data and are in every backup), earlier versions of posts, secret preview links, passwords and the admin login. For a copy you can restore, use <a href="/admin/backup/">Backup</a>.</p>
<form class="wide" method="post" action="/admin/import/export/download">${hidden(req)}<label><span><input type="checkbox" name="pictures" value="1" checked> Include the pictures (about ${esc(mb(bytes))})</span></label><button>Download the export (.zip)</button></form>`);
  };

  const admin = express.Router();
  admin.get("/", (req, res) => res.send(view(req)));
  admin.post("/download", verifyCsrf, async (req, res) => {
    const withPics = (req.body || {}).pictures === "1", media = withPics ? uploads() : [];
    if (withPics && mediaBytes() > LIMIT) return res.status(400).send(view(req, "The pictures are too large for one zip (over 3.5 GB). Untick the pictures; they are in your backups."));
    let gone = false; res.on("close", () => { if (!res.writableEnded) gone = true; });
    const stamp = new Date().toISOString().slice(0, 10), write = b => new Promise(ok => { if (res.write(b)) ok(); else res.once("drain", ok); });
    res.set({ "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="vibepress-export-${stamp}.zip"`, "Cache-Control": "no-store" });
    const z = new ZipWriter(write), when = new Date();
    try {
      const idxPosts = [], idxPages = [];
      for (const p of posts()) {
        if (gone) return; if (!SLUG.test(String(p.slug))) continue;
        const file = "posts/" + p.slug + ".md", d = sched.when(p);
        await z.add(file, front([["title", p.title], ["slug", p.slug], ["status", p.status], ["date", d || ""], ["updated", p.updated || ""], ["publishAt", p.publishAt || ""], ["publishTz", p.publishTz || ""], ["tags", Array.isArray(p.tags) ? p.tags : []], ["comments", p.comments === false ? false : undefined], ["seoTitle", p.seoTitle], ["seoDesc", p.seoDesc], ["ogImage", p.ogImage], ["canonical", p.canonical], ["noindex", p.noindex === true ? true : undefined], ["featured", p.featured === true ? true : undefined], ["series", p.series], ["seriesOrder", Number.isInteger(p.seriesOrder) ? p.seriesOrder : undefined], ["toc", typeof p.toc === "boolean" ? p.toc : undefined]]) + String(p.body || "") + "\n", { date: when });
        idxPosts.push({ title: p.title, slug: p.slug, status: p.status, published: p.published || null, updated: p.updated || null, publishAt: p.publishAt || null, publishTz: p.publishTz || null, tags: p.tags || [], comments: p.comments === false ? false : undefined, seoTitle: p.seoTitle, seoDesc: p.seoDesc, ogImage: p.ogImage, canonical: p.canonical, noindex: p.noindex === true ? true : undefined, featured: p.featured === true ? true : undefined, series: p.series, seriesOrder: Number.isInteger(p.seriesOrder) ? p.seriesOrder : undefined, file });
      }
      for (const p of pagesList()) {
        if (gone) return; const html = p.kind === "html", file = "pages/" + p.section + "/" + p.slug + (html ? ".html" : ".md");
        await z.add(file, html ? String(p.content || "") : front([["title", p.title], ["slug", p.slug], ["section", p.section], ["status", p.status], ["description", p.description || ""], ["icon", p.icon || ""], ["created", p.created || ""], ["updated", p.updated || ""], ["seoTitle", p.seoTitle], ["seoDesc", p.seoDesc], ["ogImage", p.ogImage], ["canonical", p.canonical], ["noindex", p.noindex === true ? true : undefined]]) + String(p.content || "") + "\n", { date: when });
        idxPages.push({ title: p.title, slug: p.slug, section: p.section, kind: html ? "html" : "markdown", status: p.status, description: p.description || "", icon: p.icon || "", created: p.created || null, updated: p.updated || null, file });
      }
      const idxBlocks = [];
      for (const b of require("./blocks").list()) {                         // reusable blocks: one file each, tags in pages and posts keep pointing at the name
        if (gone) return; const file = "blocks/" + b.name + (b.format === "html" ? ".html" : ".md");
        await z.add(file, String(b.body || "") + "\n", { date: when });
        idxBlocks.push({ name: b.name, title: b.title, format: b.format, created: b.created || null, updated: b.updated || null, tag: "{{block:" + b.name + "}}", file });
      }
      const idxMedia = media.map(u => ({ name: u.name, alt: u.alt || "", created: u.created || null, size: u.size || null, file: "media/" + u.name }));
      const json = { format: "vibepress-export", version: 1, exported: new Date().toISOString(), site: { name: brand.name, url: process.env.SITE_URL || "", vibepress: require("./package.json").version },
        note: "Each post and page is also a file (see \"file\"). Post and Markdown-page text is Markdown (HTML is allowed in it); pages marked html are HTML. Reusable blocks are in blocks/; a tag such as {{block:name}} in a post or page stands for the block of that name.",
        posts: idxPosts, pages: idxPages, blocks: idxBlocks, links: store.read("links.json", []), apps: store.read("apps.json", []), redirects: (store.read("redirects.json", {}).rules) || [], media: idxMedia };
      await z.add("vibepress-export.json", JSON.stringify(json, null, 2), { date: when });
      await z.add("README.txt", `VibePress export of ${brand.name}, ${stamp}.\n\nposts/       one Markdown file per post. The details (title, date, tags, status) are at the top between --- lines; the text follows.\npages/       one file per page, in a folder per section: .md for Markdown pages, .html for HTML pages.\nblocks/      one file per reusable block (.md or .html). A tag {{block:name}} in a post or page stands for the block of that name.\nmedia/       your pictures (if you chose to include them). Posts and pages refer to them as /uploads/<file name>.\nvibepress-export.json   everything in one structured file: posts, pages, links, app listings, redirects and pictures, each with the file it is in.\n\nStatus is draft, scheduled (goes live at publishAt) or published. Not included: comments, earlier versions, preview links, passwords.\n`, { date: when });
      for (const u of media) { if (gone) return; let buf; try { buf = fs.readFileSync(inside(uploadDir(), u.name)); } catch { continue; } await z.add("media/" + u.name, buf, { store: true, date: when }); }
      await z.finish(); res.end();
    } catch (e) { console.error("export:", e); res.destroy(); }
  });
  return { admin };
};

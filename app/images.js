/* Blog image library: upload at /admin/images/, files saved to UPLOAD_DIR (served by Nginx at /uploads/). */
const fs = require("fs"), path = require("path"), crypto = require("crypto"), express = require("express"), multer = require("multer");
let sharp = null; try { sharp = require("sharp"); } catch { /* optional: without it, images are saved as uploaded */ }
const store = require("./store"), UI = require("./ui"), { inside } = require("./safepath");

module.exports = ({ page, h1, esc, hidden, verifyCsrf }) => {
  const DIR = process.env.UPLOAD_DIR || "/var/www/vibepress/site/uploads";
  fs.mkdirSync(DIR, { recursive: true });
  const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1 } });
  const all = () => store.read("uploads.json");
  const kind = b => {                                            // check the real file contents, not the name
    if (b.length < 12) return null;
    if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return "jpg";
    if (b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return "png";
    if (b.slice(0, 4).toString() === "RIFF" && b.slice(8, 12).toString() === "WEBP") return "webp";
    if (b.slice(0, 4).toString() === "GIF8") return "gif";
    return null;
  };
  const admin = express.Router();
  const library = (req, msg) => page("Images", `${h1("Images")}<p><a href="/admin/blog/">&larr; Blog</a></p>${msg ? `<p class="err">${esc(msg)}</p>` : ""}
<form class="wide" method="post" action="/admin/images/upload" enctype="multipart/form-data">${hidden(req)}
<label>Image (JPG, PNG, WebP or GIF, up to 8 MB)<input type="file" name="image" accept="image/jpeg,image/png,image/webp,image/gif" required></label>
<label>Description (alt text, for accessibility and search)<input name="alt" maxlength="150"></label><button>Upload</button></form>
<p class="meta">Click a line below to copy it, then paste it into your post.</p>
${all().map(i => { const snip = `![${i.alt.replace(/[\[\]\n]/g, " ")}](/uploads/${i.name})`; return `<div class="row"><img src="/uploads/${esc(i.name)}" alt="" width="80" height="80" style="object-fit:cover;border-radius:.6rem"><input class="snip" readonly value="${esc(snip)}" size="38"><form class="inline" method="post" action="/admin/images/delete">${hidden(req)}<input type="hidden" name="name" value="${esc(i.name)}"><button class="danger">Delete</button></form></div>`; }).join("") || '<p class="note">No images yet.</p>'}
<script src="/shared/admin-copy.js"></script>`, { head: UI });

  admin.get("/", (req, res) => res.send(library(req)));
  const saveImage = async (input, alt) => {                    // shared by this page and the page editor's image button; throws {code: "type" | "read"}
    const k = Buffer.isBuffer(input) && kind(input);
    if (!k) throw Object.assign(new Error("type"), { code: "type" });
    let buf = input, ext = k;
    if (sharp && k !== "gif") {                                // resize and strip hidden metadata (like GPS) when sharp is installed
      try { buf = await sharp(input).rotate().resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer(); ext = "webp"; }
      catch { throw Object.assign(new Error("read"), { code: "read" }); }
    }
    const name = crypto.randomBytes(8).toString("hex") + "." + ext;
    fs.writeFileSync(inside(DIR, name), buf, { mode: 0o644 });
    if (sharp && ext !== "gif") { try { await sharp(input).rotate().resize({ width: 480, withoutEnlargement: true }).webp({ quality: 75 }).toFile(inside(DIR, name.replace(/\.\w+$/, "") + "-t.webp")); } catch {} }   // small version for teasers
    store.write("uploads.json", [{ name, alt: String(alt || "").slice(0, 150), created: new Date().toISOString(), size: buf.length }].concat(all()));
    return { name, url: "/uploads/" + name };
  };
  admin.post("/upload", (req, res, next) => up.single("image")(req, res, err => err ? res.status(400).send(library(req, err.code === "LIMIT_FILE_SIZE" ? "That image is over 8 MB." : "Upload failed.")) : next()),
    verifyCsrf, async (req, res) => {
      try { await saveImage(req.file && req.file.buffer, req.body.alt); }
      catch (e) { return res.status(400).send(library(req, e.code === "read" ? "That image could not be read." : "Please choose a JPG, PNG, WebP or GIF image.")); }
      res.redirect("/admin/images/");
    });
  admin.post("/delete", verifyCsrf, (req, res) => {
    const n = String(req.body.name || "");
    if (/^[0-9a-f]{16}\.(jpg|png|webp|gif)$/.test(n)) { try { fs.unlinkSync(inside(DIR, n)); } catch {} try { fs.unlinkSync(inside(DIR, n.replace(/\.\w+$/, "") + "-t.webp")); } catch {} store.write("uploads.json", all().filter(i => i.name !== n)); }
    res.redirect("/admin/images/");
  });
  // Add-only import used by Admin > Content (content bundles). Undo removes a picture only while it is unchanged and no page, post or app uses it.
  const sha = b => crypto.createHash("sha256").update(b).digest("hex");
  const used = name => {
    const pd = process.env.VP_POSTS_DIR || path.join(__dirname, "data", "posts"), hay = [JSON.stringify(store.read("pages.json", [])), JSON.stringify(store.read("apps.json", []))];
    try { for (const f of fs.readdirSync(pd)) if (f.endsWith(".json")) hay.push(fs.readFileSync(inside(pd, f), "utf8")); } catch { /* no posts */ }
    return hay.some(h => h.includes("/uploads/" + name));
  };
  const importer = {
    url: ref => "/uploads/" + ref,
    async add(buf, alt) {
      let r; try { r = await saveImage(buf, alt); } catch (e) { return { ok: false, error: e.code === "read" ? "That image could not be read." : "That is not a JPG, PNG, WebP or GIF picture." }; }
      return { ok: true, ref: r.name, hash: sha(fs.readFileSync(inside(DIR, r.name))), url: r.url };
    },
    remove(ref, hash) {
      let f; try { f = inside(DIR, ref); } catch { return "missing"; }
      if (!all().some(i => i.name === ref) || !fs.existsSync(f)) return "missing";
      if (sha(fs.readFileSync(f)) !== hash || used(ref)) return "changed";
      fs.rmSync(f, { force: true }); fs.rmSync(inside(DIR, ref.replace(/\.\w+$/, "") + "-t.webp"), { force: true });
      store.write("uploads.json", all().filter(i => i.name !== ref)); return "removed";
    }
  };
  return { admin, saveImage, importer };
};

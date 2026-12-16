/* Trash (0.26.0): a deleted post, page or picture waits here for 30 days (Admin > Trash) and can be brought back.
   Every item has its own folder in data/trash/<id>/ and one line in data/trash/index.json. What goes in the folder belongs to the module that
   deleted it (blog.js, pages.js, images.js): each one registers a restore() and a purged() with register(). This file only keeps the list,
   the screen, the clock and the rules about who may see what.
   The folder is not part of backups (they would only grow and hold things the owner chose to delete). */
const fs = require("fs"), path = require("path"), crypto = require("crypto"), express = require("express");
const store = require("./store"), roles = require("./roles"), UI = require("./ui");

const KINDS = { post: "Post", page: "Page", image: "Picture" };
const DAY = 86400000, DEFAULT_DAYS = 30;
const root = () => path.join(path.dirname(store.file("x")), "trash");
const indexFile = () => path.join(root(), "index.json");
const ID_RE = /^[0-9a-f]{16}$/;

const readIndex = () => { try { const l = JSON.parse(fs.readFileSync(indexFile(), "utf8")); return Array.isArray(l) ? l.filter(e => e && ID_RE.test(String(e.id)) && KINDS[e.kind]) : []; } catch { return []; } };
const writeIndex = list => { fs.mkdirSync(root(), { recursive: true, mode: 0o700 }); const t = indexFile() + ".tmp"; fs.writeFileSync(t, JSON.stringify(list, null, 2), { mode: 0o600 }); fs.renameSync(t, indexFile()); };
const dirOf = id => path.join(root(), String(id));

/* Moves a file; falls back to copy and delete when the two folders are on different disks (a Docker volume, for example). */
const move = (from, to) => {
  fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
  try { fs.renameSync(from, to); }
  catch (e) { if (e.code !== "EXDEV") throw e; fs.copyFileSync(from, to); fs.unlinkSync(from); }
};

const config = () => { const c = store.read("trash.json", {}); const d = Math.round(Number(c && c.days)); return { days: d >= 1 && d <= 365 ? d : DEFAULT_DAYS }; };
const days = () => config().days;

const handlers = {};
const register = (kind, h) => { handlers[kind] = h; };

/* Puts a new item in the Trash. write(dir) must move or copy what is needed to restore it into dir; if it throws, nothing is kept. */
const put = (kind, ref, title, meta, write) => {
  if (!KINDS[kind]) throw new Error("unknown kind");
  const id = crypto.randomBytes(8).toString("hex"), dir = dirOf(id);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { write(dir); } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
  const m = meta || {};
  const entry = { id, kind, ref: String(ref), title: String(title || ref).slice(0, 200), at: Date.now() };
  if (m.by) entry.by = String(m.by); if (m.author) entry.author = String(m.author);
  writeIndex(readIndex().concat(entry));
  return entry;
};

const entries = () => readIndex();
const find = id => ID_RE.test(String(id)) ? readIndex().find(e => e.id === String(id)) || null : null;
const holdsPost = slug => readIndex().some(e => e.kind === "post" && e.ref === String(slug));   // a new post may not take the address of a post in the Trash
const drop = id => { fs.rmSync(dirOf(id), { recursive: true, force: true }); writeIndex(readIndex().filter(e => e.id !== id)); };
const expiresAt = e => e.at + days() * DAY;

/* Deletes for good. The module that owned the item hears about it first (a post tells its plugins, so comments go with it only now). */
const forever = e => { try { if (handlers[e.kind] && handlers[e.kind].purged) handlers[e.kind].purged(e, dirOf(e.id)); } catch { /* never block clearing out */ } drop(e.id); };
const purgeOld = (now = Date.now()) => { let n = 0; for (const e of readIndex()) if (now >= expiresAt(e)) { forever(e); n++; } return n; };

/* What a person may see and bring back (the same rules as the screens the item came from). */
const canSee = (user, e) => {
  const role = (user && user.role) || "admin";
  if (e.kind === "post") return roles.can(role, "all_posts") || (!!user && !!e.author && e.author === user.id);
  if (e.kind === "page") return roles.can(role, "content");
  return roles.can(role, "img_delete");
};

const when = ms => new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";
const left = e => { const d = Math.ceil((expiresAt(e) - Date.now()) / DAY); return d <= 0 ? "today" : d === 1 ? "1 day" : d + " days"; };

module.exports = ({ page, h1, esc, hidden, verifyCsrf }) => {
  const admin = express.Router();
  const mine = req => entries().filter(e => canSee(req.user, e)).sort((a, b) => b.at - a.at);
  const isAdmin = req => !req.user || req.user.role === "admin";
  const msg = (text, cls) => text ? `<p class="${cls || "note"}">${esc(text)}</p>` : "";
  const screen = (req, note, err) => {
    const list = mine(req), c = config();
    const rows = list.map(e => `<div class="row"><strong>${esc(e.title)}</strong><span class="badge" style="background:var(--blue)">${esc(KINDS[e.kind])}</span><span class="meta">Deleted ${esc(when(e.at))} · goes for good in ${esc(left(e))}</span>
<form class="inline" method="post" action="/admin/trash/restore">${hidden(req)}<input type="hidden" name="id" value="${esc(e.id)}"><button>Restore</button></form>
<a href="/admin/trash/forever/${esc(e.id)}">Delete for good</a></div>`).join("");
    return page("Trash", `${h1("Trash")}${msg(note)}${msg(err, "err")}<p class="meta">Deleted posts, pages and pictures wait here for ${c.days} day${c.days === 1 ? "" : "s"}, then they are deleted for good. A post's comments stay with it. The Trash is not part of backups.</p>
${rows || '<p class="note">The Trash is empty.</p>'}
${list.length ? `<p><a class="btn danger" href="/admin/trash/empty">Empty the Trash...</a></p>` : ""}
${isAdmin(req) ? `<h2>How long items stay</h2><form class="inline" method="post" action="/admin/trash/settings">${hidden(req)}<label>Days (1 to 365)<input name="days" type="number" min="1" max="365" value="${c.days}" style="width:6rem"></label> <button>Save</button></form>` : ""}
<p><a href="/admin/">&larr; Dashboard</a></p>`, { head: UI });
  };

  admin.get("/", (req, res) => res.send(screen(req, req.query.restored ? "Restored: " + String(req.query.restored).slice(0, 140) : req.query.gone ? "Deleted for good." : req.query.saved ? "Saved." : "")));

  admin.post("/restore", verifyCsrf, async (req, res) => {
    const e = find(req.body.id); if (!e || !canSee(req.user, e)) return res.redirect("/admin/trash/");
    const h = handlers[e.kind]; if (!h) return res.status(400).send(screen(req, "", "That kind of item cannot be restored here."));
    let r; try { r = await h.restore(e, dirOf(e.id)); } catch { r = { ok: false, message: "It could not be restored." }; }
    if (!r || !r.ok) return res.status(400).send(screen(req, "", (r && r.message) || "It could not be restored."));
    drop(e.id); res.redirect("/admin/trash/?restored=" + encodeURIComponent(e.title));
  });

  admin.get("/forever/:id", (req, res) => {
    const e = find(req.params.id); if (!e || !canSee(req.user, e)) return res.redirect("/admin/trash/");
    res.send(page("Delete for good", `${h1("Delete for good?")}<p>${esc(e.title)} <span class="meta">(${esc(KINDS[e.kind])})</span></p><p class="err">This cannot be undone.${e.kind === "post" ? " Its comments will be deleted too." : ""}</p>
<form method="post" action="/admin/trash/forever">${hidden(req)}<input type="hidden" name="id" value="${esc(e.id)}"><button class="danger">Yes, delete it for good</button></form><p><a href="/admin/trash/">Cancel</a></p>`, { head: UI }));
  });
  admin.post("/forever", verifyCsrf, (req, res) => { const e = find(req.body.id); if (e && canSee(req.user, e)) forever(e); res.redirect("/admin/trash/?gone=1"); });

  admin.get("/empty", (req, res) => {
    const n = mine(req).length; if (!n) return res.redirect("/admin/trash/");
    res.send(page("Empty the Trash", `${h1("Empty the Trash?")}<p class="err">${n} item${n === 1 ? "" : "s"} will be deleted for good. This cannot be undone.</p>
<form method="post" action="/admin/trash/empty">${hidden(req)}<button class="danger">Yes, empty the Trash</button></form><p><a href="/admin/trash/">Cancel</a></p>`, { head: UI }));
  });
  admin.post("/empty", verifyCsrf, (req, res) => { for (const e of mine(req)) forever(e); res.redirect("/admin/trash/?gone=1"); });

  admin.post("/settings", verifyCsrf, (req, res) => {
    if (!isAdmin(req)) return res.status(403).send(page("Not allowed", `${h1("Not allowed")}<p class="err">Only an administrator can change this.</p>`, { head: UI }));
    const d = Math.round(Number(req.body.days));
    if (!(d >= 1 && d <= 365)) return res.status(400).send(screen(req, "", "Choose a number of days from 1 to 365."));
    store.write("trash.json", { days: d }); res.redirect("/admin/trash/?saved=1");
  });

  /* The clock: shortly after start and then every hour, items past their time are deleted for good. */
  let timer = null;
  const start = () => { setTimeout(() => { try { purgeOld(); } catch { /* try again next hour */ } }, 60000).unref(); timer = setInterval(() => { try { purgeOld(); } catch { /* try again */ } }, 3600e3); timer.unref(); };

  return { admin, put, register, move, entries, find, holdsPost, purgeOld, forever, days, start, canSee, _config: config };
};
module.exports.KINDS = KINDS;

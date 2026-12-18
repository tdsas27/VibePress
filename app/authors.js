/* Public author profiles (0.28.0). A person's SIGN-IN name is never public: a profile has its own handle (the address /blog/author/<handle>),
   its own public name, a short bio, a picture from the library and a few links, and it is shown only when the person ticks "show my profile".
   Stored in data/authors.json by user id (included in data backups). A profile is public only while the user exists and is active, so deleting
   or switching off a user removes the page at once and leaves their posts alone. Nothing here ever returns a user name. */
const fs = require("fs"), path = require("path");
const store = require("./store"), ustore = require("./userstore");
const FILE = "authors.json";
const RESERVED = new Set(["admin", "administrator", "author", "authors", "blog", "category", "tag", "tags", "preview", "recent", "rss", "api", "system", "root", "me", "you", "login", "logout", "feed", "new", "edit", "search"]);
const HANDLE = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;
const UPLOAD = /^\/uploads\/[0-9a-f]{16}\.(?:jpe?g|png|webp|gif)$/i;
const text = (v, n) => String(v === undefined || v === null ? "" : v).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/[ \t]+/g, " ").trim().slice(0, n);
const oneLine = (v, n) => text(v, n).replace(/\s+/g, " ");

let cache = null, key = "";
const stamp = () => { const m = f => { try { const s = fs.statSync(f); return s.size + ":" + s.mtimeMs; } catch { return "-"; } }; return m(store.file(FILE)) + "|" + m(ustore.FILE()); };
function load() {                                                    // { profiles: Map id -> record, byHandle: Map handle -> id, active: Set of user ids }
  const k = stamp(); if (cache && k === key) return cache;
  const raw = store.read(FILE, {}), profiles = new Map(), byHandle = new Map(), active = new Set();
  const db = ustore.load(); for (const u of (db && db.users) || []) if (ustore.isActive(u) && u.enrolled !== false) active.add(u.id);
  for (const [id, r] of Object.entries(raw && typeof raw === "object" ? raw : {})) {
    if (!r || typeof r !== "object" || !/^u_[0-9a-f]{10}$/.test(id)) continue;
    const rec = { handle: HANDLE.test(String(r.handle)) && !RESERVED.has(r.handle) ? r.handle : "", show: r.show === true, name: oneLine(r.name, 60), bio: text(r.bio, 400), photo: UPLOAD.test(String(r.photo || "")) ? String(r.photo).toLowerCase() : "",
      links: (Array.isArray(r.links) ? r.links : []).map(l => ({ label: oneLine(l && l.label, 30), url: String(l && l.url || "").trim() })).filter(l => l.label && /^https:\/\/[^\s<>"'\\]{1,200}$/.test(l.url)).slice(0, 4) };
    profiles.set(id, rec); if (rec.handle && !byHandle.has(rec.handle)) byHandle.set(rec.handle, id);
  }
  cache = { profiles, byHandle, active }; key = k; return cache;
}
const view = (id, r) => ({ id, handle: r.handle, name: r.name, bio: r.bio, photo: r.photo, links: r.links, url: "/blog/author/" + r.handle });
const isPublic = (id, r) => !!(r && r.show && r.handle && r.name && load().active.has(id));
const own = id => { const r = load().profiles.get(String(id)); return r ? Object.assign({ show: r.show }, view(id, r)) : { id, handle: "", show: false, name: "", bio: "", photo: "", links: [], url: "" }; };   // for the person's own form
const publicById = id => { const r = load().profiles.get(String(id)); return isPublic(String(id), r) ? view(String(id), r) : null; };
const publicByHandle = h => { const L = load(), id = L.byHandle.get(String(h)); return id ? publicById(id) : null; };
const allPublic = () => { const L = load(); return [...L.profiles.entries()].filter(([id, r]) => isPublic(id, r)).map(([id, r]) => view(id, r)); };

/* Save one person's profile from a form. Returns { ok: true } or { ok: false, error }. */
function save(id, body) {
  id = String(id); const db = ustore.load(), me = db && (db.users || []).find(u => u.id === id);
  if (!me) return { ok: false, error: "That account was not found." };
  const handle = String(body.handle || "").trim().toLowerCase(), name = oneLine(body.name, 60), show = body.show === "1";
  if (handle) {
    if (!HANDLE.test(handle)) return { ok: false, error: "A public address name is 3 to 30 letters, numbers or dashes, and cannot start or end with a dash." };
    const NA = { ok: false, error: "That public address name is not available. Choose another." };   // one message for all three reasons: it must not tell a signed-in author which words are other people's sign-in names
    if (RESERVED.has(handle)) return NA;
    if ((db.users || []).some(u => String(u.username || "").toLowerCase() === handle)) return NA;
    const L = load(), other = L.byHandle.get(handle); if (other && other !== id) return NA;
  }
  if (name && /[<>]/.test(name)) return { ok: false, error: "The public name cannot contain < or >." };
  if (show && (!handle || !name)) return { ok: false, error: "To show your profile on the site you need both a public name and a public address name." };
  const photo = String(body.photo || "").trim(); if (photo && !UPLOAD.test(photo)) return { ok: false, error: "The picture must be one from the image library." };
  const links = []; for (let i = 1; i <= 4; i++) {
    const label = oneLine(body["link" + i + "_label"], 30), url = String(body["link" + i + "_url"] || "").trim(); if (!label && !url) continue;
    if (!label || !/^https:\/\/[^\s<>"'\\]{1,200}$/.test(url)) return { ok: false, error: "Link " + i + " needs a label and a full https:// address (no spaces)." };
    links.push({ label, url });
  }
  const bio = text(body.bio, 400); if (/[<>]/.test(bio)) return { ok: false, error: "The bio is plain text: it cannot contain < or >." };
  const raw = store.read(FILE, {}); raw[id] = { handle, show, name, bio, photo: photo.toLowerCase(), links };
  store.write(FILE, raw); cache = null; return { ok: true };
}
module.exports = { save, own, publicById, publicByHandle, allPublic, RESERVED, HANDLE, FILE, load };

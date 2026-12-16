/* Autosave (0.26.0): the editors send the text being written every half minute, and it is kept here as a private recovery copy.
   It is NOT a version: it never goes live, never enters revision history, and one person never sees another person's copy.
   data/autosave/<user id>/<post-slug | page-id | new>.json, one file per thing being edited. Cleared by a real save, and after 14 days.
   Not part of backups: it is temporary. */
const fs = require("fs"), path = require("path");
const store = require("./store");

const MAX_BYTES = 2 * 1048576, KEEP_DAYS = 14;
const root = () => path.join(path.dirname(store.file("x")), "autosave");
const who = u => /^[A-Za-z0-9_-]{1,64}$/.test(String(u || "")) ? String(u) : "admin";
const keyOf = (kind, id) => { const k = String(id || "").toLowerCase(); return (kind === "page" ? "page-" : "post-") + (/^[a-z0-9-]{1,80}$/.test(k) && k ? k : "new"); };
const fileOf = (user, kind, id) => path.join(root(), who(user), keyOf(kind, id) + ".json");

/* data = { text fields..., base }; returns true when kept. */
const save = (user, kind, id, data) => {
  let json; try { json = JSON.stringify(Object.assign({}, data, { savedAt: Date.now() })); } catch { return false; }
  if (Buffer.byteLength(json) > MAX_BYTES) return false;
  const f = fileOf(user, kind, id); fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  const t = f + ".tmp"; fs.writeFileSync(t, json, { mode: 0o600 }); fs.renameSync(t, f); return true;
};
const read = (user, kind, id) => { try { const d = JSON.parse(fs.readFileSync(fileOf(user, kind, id), "utf8")); return d && typeof d === "object" ? d : null; } catch { return null; } };
const clear = (user, kind, id) => { try { fs.unlinkSync(fileOf(user, kind, id)); } catch { /* none */ } };
const sweep = (now = Date.now()) => {
  let n = 0, users = []; try { users = fs.readdirSync(root()); } catch { return 0; }
  for (const u of users) { const d = path.join(root(), u); let files = []; try { files = fs.readdirSync(d); } catch { continue; }
    for (const f of files) { try { const p = path.join(d, f); if (now - fs.statSync(p).mtimeMs > KEEP_DAYS * 86400000) { fs.unlinkSync(p); n++; } } catch { /* skip */ } }
    try { if (!fs.readdirSync(d).length) fs.rmdirSync(d); } catch { /* not empty */ } }
  return n;
};
const start = () => { setTimeout(() => { try { sweep(); } catch { /* next time */ } }, 90000).unref(); setInterval(() => { try { sweep(); } catch { /* next time */ } }, 6 * 3600e3).unref(); };

module.exports = { save, read, clear, sweep, start, KEEP_DAYS, MAX_BYTES };

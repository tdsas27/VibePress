/* The host's list of approved plugins (VPHost 1.12.0 and newer). When the app runs under a host that approves plugins, VP_PLUGIN_CATALOG points at a
   read-only folder with catalog.json and the approved .vpplugin files. This module only READS it, and refuses any file whose SHA-256 is not the one listed. */
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const ID = /^[a-z][a-z0-9-]{2,29}$/, VER = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/, FILE = /^[a-z][a-z0-9-]{2,29}\/\d{1,3}\.\d{1,3}\.\d{1,3}\.vpplugin$/, HASH = /^[0-9a-f]{64}$/;
const MAX_ZIP = 5 * 1048576, txt = (x, n) => String(x == null ? "" : x).replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, n);
const dir = () => String(process.env.VP_PLUGIN_CATALOG || "");

/* { available, policy: "open" | "approved-only", plugins: [...] }  (never throws) */
function read() {
  const d = dir(); if (!d) return { available: false, policy: "open", plugins: [] };
  let j = {};
  try { const f = path.join(d, "catalog.json"); if (fs.statSync(f).size <= 1048576) j = JSON.parse(fs.readFileSync(f, "utf8")); } catch { /* no list yet */ }
  const seen = new Set(), plugins = [];
  for (const p of Array.isArray(j.plugins) ? j.plugins : []) {
    if (!p || !ID.test(String(p.id)) || !VER.test(String(p.version)) || !HASH.test(String(p.hash)) || !FILE.test(String(p.file)) || p.file !== `${p.id}/${p.version}.vpplugin` || seen.has(p.id)) continue;
    seen.add(p.id);
    plugins.push({ id: p.id, name: txt(p.name, 60) || p.id, version: p.version, author: txt(p.author, 60), description: txt(p.description, 300), hash: p.hash, file: p.file, size: Number(p.size) || 0,
      permissions: (Array.isArray(p.permissions) ? p.permissions : []).map(x => txt(x, 120)).slice(0, 8), hasServer: !!p.hasServer, note: txt(p.note, 300) });
  }
  return { available: true, policy: j.policy === "approved-only" ? "approved-only" : "open", plugins };
}
const get = id => read().plugins.find(p => p.id === id) || null;
const blocksUploads = () => { const c = read(); return c.available && c.policy === "approved-only"; };

/* The bytes of an approved plugin, checked against the listed fingerprint. Throws a message fit for the admin. */
function open(entry) {
  const base = path.resolve(dir()), file = path.resolve(base, entry.file);
  if (!file.startsWith(base + path.sep)) throw new Error("The approved list points outside its folder.");
  let st; try { st = fs.lstatSync(file); } catch { throw new Error("The approved file is missing on this server. Ask your host."); }
  if (!st.isFile() || st.size > MAX_ZIP) throw new Error("The approved file is not usable. Ask your host.");
  const buf = fs.readFileSync(file);
  if (crypto.createHash("sha256").update(buf).digest("hex") !== entry.hash) throw new Error("The approved file does not match its fingerprint, so it was not used. Ask your host.");
  return buf;
}
const cmp = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1; return 0; };
module.exports = { read, get, open, blocksUploads, cmp };

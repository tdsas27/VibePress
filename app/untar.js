/* Safe .tar.gz extractor written in plain Node, so restoring a backup does not depend on the server's `tar` program
   (some servers answer "Cannot mkdir: Function not implemented"). Only plain files and folders are extracted:
   links, devices and anything that would land outside the target folder are refused. */
const fs = require("fs"), path = require("path"), zlib = require("zlib");

const str = (b, o, n) => { const s = b.subarray(o, o + n), z = s.indexOf(0); return s.subarray(0, z < 0 ? n : z).toString("utf8"); };
const num = (b, o, n) => {
  if (b[o] & 0x80) { let v = 0; for (let i = 1; i < n; i++) v = v * 256 + b[o + i]; return v; }   // base-256 for big sizes
  const t = str(b, o, n).trim(); return t ? parseInt(t, 8) : 0;
};
const pax = buf => { const out = {}; let i = 0; while (i < buf.length) { const sp = buf.indexOf(32, i); if (sp < 0) break; const len = parseInt(buf.toString("utf8", i, sp), 10); if (!len) break; const rec = buf.toString("utf8", sp + 1, i + len - 1), eq = rec.indexOf("="); if (eq > 0) out[rec.slice(0, eq)] = rec.slice(eq + 1); i += len; } return out; };

const safe = (root, name) => {
  const parts = name.replace(/\\/g, "/").split("/").filter(p => p && p !== ".");
  if (name.startsWith("/") || parts.includes("..") || parts.some(p => p.includes("\0"))) throw new Error("The backup contains an unsafe file name, so it was refused.");
  const full = path.join(root, ...parts);
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error("The backup contains an unsafe file name, so it was refused.");
  return { full, parts };
};

module.exports = async function untar(file, dest) {
  const root = path.resolve(dest); fs.mkdirSync(root, { recursive: true });
  let buf = Buffer.alloc(0), state = "header", cur = null, fd = null, left = 0, pad = 0, longName = null, paxHdr = {}, count = 0, ended = false;
  const finish = () => { if (fd !== null) { fs.closeSync(fd); fd = null; } };
  const header = b => {
    if (b.every(x => x === 0)) { ended = true; return; }
    let name = str(b, 0, 100); const prefix = str(b, 345, 155), type = String.fromCharCode(b[156] || 48), size = num(b, 124, 12);
    if (prefix && str(b, 257, 5) === "ustar") name = prefix + "/" + name;
    if (type === "L") { cur = { meta: "L", size }; }
    else if (type === "x") { cur = { meta: "x", size }; }
    else if (type === "g" || type === "K") { cur = { meta: "skip", size }; }
    else {
      if (longName) { name = longName; longName = null; } if (paxHdr.path) name = paxHdr.path;
      const sz = paxHdr.size ? Number(paxHdr.size) : size; paxHdr = {};
      if (type === "1" || type === "2") throw new Error("The backup contains links, so it was refused.");
      if (type === "5") { const { full } = safe(root, name); fs.mkdirSync(full, { recursive: true, mode: 0o755 }); count++; cur = { meta: "skip", size: 0 }; }
      else if (type === "0" || type === "7") {
        const { full, parts } = safe(root, name); if (!parts.length) throw new Error("The backup contains an unsafe file name, so it was refused.");
        fs.mkdirSync(path.dirname(full), { recursive: true, mode: 0o755 });
        if (fs.existsSync(full) && fs.lstatSync(full).isSymbolicLink()) throw new Error("The backup contains links, so it was refused.");
        fd = fs.openSync(full, "w", parts[0] === "data" ? 0o600 : 0o644); count++; cur = { meta: "file", size: sz, full, mtime: num(b, 136, 12) };
      } else throw new Error("The backup contains something that is not a plain file or folder, so it was refused.");
    }
    left = cur.size; pad = (512 - (cur.size % 512)) % 512; cur.chunks = []; state = left ? "body" : (pad ? "pad" : "header"); if (!left) after();
  };
  const after = () => { if (cur && cur.meta === "file") { finish(); if (cur.mtime > 0) { try { fs.utimesSync(cur.full, cur.mtime, cur.mtime); } catch { /* the time is a nicety, never a reason to fail */ } } } cur = null; };   // files keep the modification time they had when the backup was made
  const feed = () => {
    for (;;) {
      if (ended) return;
      if (state === "header") { if (buf.length < 512) return; const b = buf.subarray(0, 512); buf = buf.subarray(512); header(b); }
      else if (state === "body") {
        if (!buf.length) return; const n = Math.min(left, buf.length), part = buf.subarray(0, n); buf = buf.subarray(n); left -= n;
        if (cur.meta === "file") fs.writeSync(fd, part); else if (cur.meta !== "skip") cur.chunks.push(Buffer.from(part));
        if (!left) {
          if (cur.meta === "L") longName = str(Buffer.concat(cur.chunks), 0, cur.size);
          if (cur.meta === "x") paxHdr = pax(Buffer.concat(cur.chunks));
          after(); state = pad ? "pad" : "header";
        }
      } else { if (buf.length < pad) return; buf = buf.subarray(pad); state = "header"; }
    }
  };
  try {
    const rs = fs.createReadStream(file), gz = zlib.createGunzip(); rs.on("error", e => gz.destroy(e)); rs.pipe(gz);
    for await (const chunk of gz) { buf = buf.length ? Buffer.concat([buf, chunk]) : chunk; feed(); if (ended) break; }
    rs.destroy();
  } finally { finish(); }
  if (!count) throw new Error("This backup file is empty: it contains no files. It was most likely made while the server's tar program was failing. Make a new backup (this version makes them without tar) and use that.");
  return count;
};

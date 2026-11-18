/* Writes a .tar.gz in plain Node, so backups do not depend on the server's `tar` program (on some servers it fails with
   "Cannot stat: Function not implemented" and produces empty or broken archives). Plain files and folders only: links and other
   special files are skipped. Read by app/untar.js and by ordinary tar programs.

   pack(outFile, items)  items: [{ dir, prefix, exclude? }]   dir = folder to add, prefix = name it gets inside the archive ("site", "data/posts"),
                                 [{ file, name }]             a single file added under a name
   Returns the number of files added. */
const fs = require("fs"), path = require("path"), zlib = require("zlib"), { Readable, pipeline } = require("stream");

const oct = (n, len) => Buffer.from(Math.floor(n).toString(8).padStart(len - 1, "0") + "\0");

const split = name => { for (let k = name.indexOf("/"); k >= 0; k = name.indexOf("/", k + 1)) if (Buffer.byteLength(name.slice(k + 1)) <= 100 && Buffer.byteLength(name.slice(0, k)) <= 155) return [name.slice(0, k), name.slice(k + 1)]; return null; };
const fits = name => Buffer.byteLength(name) <= 100 || !!split(name);

function header(name, type, size, mtime, mode) {
  const b = Buffer.alloc(512); let nm = name, prefix = "";
  if (Buffer.byteLength(name) > 100) { const s = split(name); if (s) { prefix = s[0]; nm = s[1]; } else nm = Buffer.from(name).subarray(0, 100).toString("utf8"); }   // too long for ustar: the full name was sent just before in a GNU long-name entry
  b.write(nm, 0, 100); oct(mode, 8).copy(b, 100); oct(0, 8).copy(b, 108); oct(0, 8).copy(b, 116); oct(size, 12).copy(b, 124); oct(mtime, 12).copy(b, 136);
  b.fill(0x20, 148, 156); b.write(type, 156); b.write("ustar\0" + "00", 257); if (prefix) b.write(prefix, 345, 155);
  let sum = 0; for (const x of b) sum += x; Buffer.from(sum.toString(8).padStart(6, "0") + "\0 ").copy(b, 148);
  return b;
}
const longName = name => { const d = Buffer.from(name + "\0"); return [header("././@LongLink", "L", d.length, 0, 0o644), d, Buffer.alloc((512 - d.length % 512) % 512)]; };

function* entries(items) {
  for (const it of items) {
    if (it.file) { const st = fs.lstatSync(it.file); if (st.isFile()) yield { abs: it.file, name: it.name, st }; continue; }
    const root = path.resolve(it.dir), prefix = String(it.prefix).replace(/^\/+|\/+$/g, "");
    if (!fs.existsSync(root)) continue;
    yield { dir: true, name: prefix + "/", st: fs.statSync(root) };
    const ex = new Set((it.exclude || []).map(e => e.replace(/^\.?\/+|\/+$/g, "")));
    const walk = function* (d, rel) {
      for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
        const r = rel ? rel + "/" + e.name : e.name, abs = path.join(d, e.name);
        if (ex.has(r)) continue;
        if (e.isDirectory()) { yield { dir: true, name: prefix + "/" + r + "/", st: fs.statSync(abs) }; yield* walk(abs, r); }
        else if (e.isFile()) yield { abs, name: prefix + "/" + r, st: fs.statSync(abs) };
        /* links, sockets, devices: skipped */
      }
    };
    yield* walk(root, "");
  }
}

function* blocks(items, count) {
  for (const e of entries(items)) {
    const mtime = e.st.mtimeMs / 1000, mode = e.dir ? 0o755 : (e.st.mode & 0o111 ? 0o755 : 0o644);
    if (e.dir) { if (!fits(e.name)) yield* longName(e.name); yield header(e.name, "5", 0, mtime, mode); continue; }
    let fd; try { fd = fs.openSync(e.abs, "r"); } catch (err) { if (err.code === "ENOENT") continue; throw err; }      // a file removed while reading is skipped
    try {
      const size = fs.fstatSync(fd).size;
      if (size > 8 * 1024 * 1024 * 1024 - 1) throw new Error("A file is too large to put in a backup: " + e.name);
      if (!fits(e.name)) yield* longName(e.name);
      yield header(e.name, "0", size, mtime, mode);
      let left = size; const buf = Buffer.alloc(256 * 1024);
      while (left > 0) {                                      // exactly `size` bytes: if the file shrinks meanwhile it is padded with zeros, if it grows the extra is left out
        const n = fs.readSync(fd, buf, 0, Math.min(buf.length, left), null);
        if (n <= 0) { yield Buffer.alloc(left); left = 0; break; }
        yield Buffer.from(buf.subarray(0, n)); left -= n;
      }
      const pad = (512 - size % 512) % 512; if (pad) yield Buffer.alloc(pad);
      count.n++;
    } finally { fs.closeSync(fd); }
  }
  yield Buffer.alloc(1024);
}
module.exports = function pack(outFile, items) {
  const count = { n: 0 };
  return new Promise((ok, no) => {
    const out = fs.createWriteStream(outFile, { mode: 0o600 });
    pipeline(Readable.from(blocks(items, count), { objectMode: false }), zlib.createGzip(), out, err => err ? (fs.rmSync(outFile, { force: true }), no(err)) : ok(count.n));
  });
};

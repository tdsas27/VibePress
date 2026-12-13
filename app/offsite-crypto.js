/* Encryption of off-site backup copies ("VPBKENC1"). Needs only Node.js, no library, so the same file also runs on its own (offsite-decrypt.js).
   Format, so anyone can write a reader (Documentation/off-site-backups.html repeats it):
     header, 32 bytes:  "VPBKENC1" (8) | chunk size as a power of two (1) | scrypt log2(N) (1) | scrypt r (1) | scrypt p (1) | salt (16) | nonce prefix (4)
     then the chunks:   each chunk is AES-256-GCM(plaintext up to 2^chunk bytes) followed by its 16-byte tag.
   key   = scrypt(passphrase as NFKC UTF-8, salt, N, r, p) -> 32 bytes
   nonce = nonce prefix (4) + chunk number (8 bytes, big endian, from 0)
   AAD   = the 32 header bytes + one byte: 1 for the LAST chunk, 0 for every other chunk
   The last-chunk byte means cutting a copy short, or reordering chunks, fails the check instead of giving a quietly smaller backup.
   Every chunk is full-size except the last. An empty file is one empty last chunk (just its tag). */
const crypto = require("crypto"), fs = require("fs"), fsp = fs.promises;

const MAGIC = Buffer.from("VPBKENC1"), HEAD = 32, TAG = 16;
const DEFAULT = { chunkLog: 20, logN: 15, r: 8, p: 1 };                       // 1 MiB chunks; scrypt 32 MiB, about 0.1 s
const LIMITS = { chunkLog: [16, 24], logN: [14, 20], r: [8, 16], p: [1, 4] };    // a damaged or hostile header cannot ask for more memory than this (N=2^20, r=16 is about 2 GiB; kept below by MAXMEM)
const MAXMEM = 1100 * 1048576;
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";                             // no I, O, 0 or 1

const norm = s => String(s).normalize("NFKC");
const deriveKey = (pass, salt, o) => new Promise((ok, no) => crypto.scrypt(Buffer.from(norm(pass), "utf8"), salt, 32, { N: 2 ** o.logN, r: o.r, p: o.p, maxmem: MAXMEM }, (e, k) => e ? no(e) : ok(k)));
const nonce = (prefix, n) => { const b = Buffer.alloc(12); prefix.copy(b, 0); b.writeBigUInt64BE(BigInt(n), 4); return b; };

// A new random key to write down: 32 letters and digits in groups of four (160 bits).
exports.generatePassphrase = () => { const b = crypto.randomBytes(32); let s = ""; for (let i = 0; i < 32; i++) s += ALPHABET[b[i] & 31]; return s.match(/.{4}/g).join("-"); };
exports.MIN_LENGTH = 12;
exports.passphraseProblem = p => { p = String(p || ""); if (p.length < exports.MIN_LENGTH) return `The key must be at least ${exports.MIN_LENGTH} characters.`; if (p.length > 256) return "The key must be 256 characters or fewer."; if (/[\u0000-\u001f\u007f]/.test(p)) return "The key cannot contain control characters or line breaks."; if (p !== p.trim()) return "The key cannot start or end with a space."; return ""; };

async function readFull(fh, size) {                                             // reads up to `size` bytes; fewer only at the end of the file
  const buf = Buffer.alloc(size); let n = 0;
  while (n < size) { const { bytesRead } = await fh.read(buf, n, size - n, null); if (!bytesRead) break; n += bytesRead; }
  return n === size ? buf : buf.subarray(0, n);
}
const writeAll = async (fh, buf, hash) => { if (hash) hash.update(buf); let n = 0; while (n < buf.length) { const { bytesWritten } = await fh.write(buf, n, buf.length - n); n += bytesWritten; } };

// encryptFile(src, dst, passphrase) -> { bytes, sha256 } of the file written to dst
exports.encryptFile = async (src, dst, passphrase, o = {}) => {
  const p = Object.assign({}, DEFAULT, o), salt = crypto.randomBytes(16), prefix = crypto.randomBytes(4);
  const head = Buffer.concat([MAGIC, Buffer.from([p.chunkLog, p.logN, p.r, p.p]), salt, prefix]);
  const key = await deriveKey(passphrase, salt, p), size = 2 ** p.chunkLog, hash = crypto.createHash("sha256");
  const rf = await fsp.open(src, "r"); let wf, bytes = 0;
  try {
    wf = await fsp.open(dst, "w", 0o600);
    await writeAll(wf, head, hash); bytes += head.length;
    let cur = await readFull(rf, size), n = 0;
    for (;;) {
      const next = cur.length === size ? await readFull(rf, size) : Buffer.alloc(0), last = next.length === 0;
      const c = crypto.createCipheriv("aes-256-gcm", key, nonce(prefix, n), { authTagLength: TAG });
      c.setAAD(Buffer.concat([head, Buffer.from([last ? 1 : 0])]));
      const out = Buffer.concat([c.update(cur), c.final(), c.getAuthTag()]);
      await writeAll(wf, out, hash); bytes += out.length;
      if (last) break;
      cur = next; n++;
    }
  } catch (e) { try { await wf?.close(); wf = null; fs.rmSync(dst, { force: true }); } catch { /* nothing to remove */ } throw e; }
  finally { await rf.close(); if (wf) await wf.close(); }
  return { bytes, sha256: hash.digest("hex") };
};

exports.isEncrypted = f => { try { const fd = fs.openSync(f, "r"), b = Buffer.alloc(8), n = fs.readSync(fd, b, 0, 8, 0); fs.closeSync(fd); return n === 8 && b.equals(MAGIC); } catch { return false; } };

// decryptFile(src, dst, passphrase) -> { bytes }. Throws an Error with a plain message; nothing is left at dst on failure.
exports.decryptFile = async (src, dst, passphrase) => {
  const rf = await fsp.open(src, "r"); let wf;
  try {
    const head = await readFull(rf, HEAD);
    if (head.length < HEAD || !head.subarray(0, 8).equals(MAGIC)) throw new Error("This is not an encrypted VibePress backup (the start of the file is wrong).");
    const p = { chunkLog: head[8], logN: head[9], r: head[10], p: head[11] };
    for (const k of Object.keys(LIMITS)) if (!(p[k] >= LIMITS[k][0] && p[k] <= LIMITS[k][1])) throw new Error("The header of this file asks for settings outside what VibePress writes, so it was refused (damaged file?).");
    const key = await deriveKey(passphrase, head.subarray(12, 28), p), prefix = head.subarray(28, 32), size = 2 ** p.chunkLog + TAG;
    wf = await fsp.open(dst, "w", 0o600);
    let cur = await readFull(rf, size), n = 0, bytes = 0;
    if (cur.length < TAG) throw new Error("The file is cut short: there is no data after the header.");
    for (;;) {
      const next = cur.length === size ? await readFull(rf, size) : Buffer.alloc(0), last = next.length === 0;
      if (cur.length < TAG) throw new Error("The file is cut short in the middle of a block.");
      const d = crypto.createDecipheriv("aes-256-gcm", key, nonce(prefix, n), { authTagLength: TAG });
      d.setAAD(Buffer.concat([head, Buffer.from([last ? 1 : 0])])); d.setAuthTag(cur.subarray(cur.length - TAG));
      let plain; try { plain = Buffer.concat([d.update(cur.subarray(0, cur.length - TAG)), d.final()]); }
      catch { throw new Error(n === 0 ? "The key does not open this file, or the file is damaged." : "Block " + (n + 1) + " does not check out: the file is damaged, cut short or was changed."); }
      await writeAll(wf, plain); bytes += plain.length;
      if (last) break;
      cur = next; n++;
    }
    return { bytes };
  } catch (e) { try { await wf?.close(); wf = null; fs.rmSync(dst, { force: true }); } catch { /* nothing to remove */ } throw e; }
  finally { await rf.close(); if (wf) await wf.close(); }
};

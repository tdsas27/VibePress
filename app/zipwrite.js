/* A small streaming zip writer (our own, like targz.js): store or deflate, UTF-8 names, and the ZIP64 end record when there are 65,535 or more files.
   One file at a time is held in memory. A single file or the whole archive may not reach 4 GB (the export refuses before it starts). */
const zlib = require("zlib");
const TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = zlib.crc32 || (buf => { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; });
const LIMIT = 0xffffffff;

class ZipWriter {
  constructor(write) { this.write = write; this.offset = 0; this.entries = []; }
  async add(name, data, opts) {
    const o = opts || {}, nameBuf = Buffer.from(String(name), "utf8"), d = Buffer.isBuffer(data) ? data : Buffer.from(String(data), "utf8");
    if (nameBuf.length > 65535) throw new Error("A file name in the export is too long.");
    let body = d, method = 0;
    if (!o.store && d.length > 64) { const z = zlib.deflateRawSync(d); if (z.length < d.length) { body = z; method = 8; } }
    if (d.length >= LIMIT || body.length >= LIMIT || this.offset + body.length + nameBuf.length + 30 >= LIMIT) throw new Error("The export would be larger than 4 GB.");
    const t = o.date || new Date(), time = (t.getHours() << 11) | (t.getMinutes() << 5) | (t.getSeconds() >> 1), date = (Math.max(0, t.getFullYear() - 1980) << 9) | ((t.getMonth() + 1) << 5) | t.getDate();
    const crc = crc32(d), h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(method, 8); h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(nameBuf.length, 26); h.writeUInt16LE(0, 28);
    this.entries.push({ nameBuf, crc, csize: body.length, usize: d.length, method, time, date, offset: this.offset });
    await this.write(h); await this.write(nameBuf); if (body.length) await this.write(body);
    this.offset += 30 + nameBuf.length + body.length;
  }
  async finish() {
    const start = this.offset; let size = 0;
    for (const e of this.entries) {
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(e.method, 10); c.writeUInt16LE(e.time, 12); c.writeUInt16LE(e.date, 14);
      c.writeUInt32LE(e.crc, 16); c.writeUInt32LE(e.csize, 20); c.writeUInt32LE(e.usize, 24); c.writeUInt16LE(e.nameBuf.length, 28); c.writeUInt32LE(e.offset, 42);
      await this.write(c); await this.write(e.nameBuf); size += 46 + e.nameBuf.length;
    }
    const n = this.entries.length, many = n >= 0xffff;
    if (many) {
      const z = Buffer.alloc(56 + 20);
      z.writeUInt32LE(0x06064b50, 0); z.writeBigUInt64LE(44n, 4); z.writeUInt16LE(45, 12); z.writeUInt16LE(45, 14); z.writeBigUInt64LE(BigInt(n), 24); z.writeBigUInt64LE(BigInt(n), 32); z.writeBigUInt64LE(BigInt(size), 40); z.writeBigUInt64LE(BigInt(start), 48);
      z.writeUInt32LE(0x07064b50, 56); z.writeBigUInt64LE(BigInt(start + size), 64); z.writeUInt32LE(1, 72);
      await this.write(z);
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(many ? 0xffff : n, 8); end.writeUInt16LE(many ? 0xffff : n, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(start, 16);
    await this.write(end);
  }
}
module.exports = { ZipWriter, crc32 };

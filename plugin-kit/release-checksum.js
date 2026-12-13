#!/usr/bin/env node
/* Publishes the SHA-256 of a release zip, in the standard `sha256sum` format that Admin > Updates reads.
     node plugin-kit/release-checksum.js vibepress-0.9.1.zip            writes vibepress-0.9.1.zip.sha256 next to it
     node plugin-kit/release-checksum.js --check vibepress-0.9.1.zip    checks the zip against that file
   Attach BOTH files to the GitHub release. Automatic updates install nothing whose checksum is missing or different. */
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const args = process.argv.slice(2), check = args[0] === "--check", file = args.filter(a => a !== "--check")[0];
if (!file || !fs.existsSync(file)) { console.error("Usage: node release-checksum.js [--check] vibepress-X.Y.Z.zip"); process.exit(2); }
const h = crypto.createHash("sha256"), fd = fs.openSync(file, "r"), buf = Buffer.alloc(1 << 20);
for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) h.update(buf.subarray(0, n));
fs.closeSync(fd);
const hex = h.digest("hex"), name = path.basename(file), out = file + ".sha256";
if (check) {
  const m = /^([0-9a-f]{64})/i.exec(fs.existsSync(out) ? fs.readFileSync(out, "utf8").trim() : "");
  if (!m) { console.error(out + " is missing or has no SHA-256."); process.exit(1); }
  if (m[1].toLowerCase() !== hex) { console.error(`MISMATCH: ${name} is ${hex}, ${path.basename(out)} says ${m[1]}`); process.exit(1); }
  console.log(`OK  ${hex}  ${name}`);
} else { fs.writeFileSync(out, `${hex}  ${name}\n`); console.log(`${hex}  ${name}\nWrote ${out}. Attach it to the GitHub release next to the zip.`); }

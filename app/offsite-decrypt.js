#!/usr/bin/env node
/* Opens an encrypted off-site backup copy (.tar.gz.vpenc) with your key, into a normal .tar.gz that Admin > Backup can restore.
     node offsite-decrypt.js vp-1a2b3c4d-auto-data-20261204-0300.tar.gz.vpenc [output.tar.gz]
   The key is read from the environment variable VP_BACKUP_KEY, or asked for here (typing is not shown). It needs only Node.js (the version VibePress runs on is sure to work), no packages. */
const fs = require("fs"), path = require("path"), readline = require("readline"), { decryptFile, isEncrypted } = require("./offsite-crypto");

const ask = q => new Promise(ok => {
  if (!process.stdin.isTTY) { let s = ""; process.stdin.on("data", d => s += d).on("end", () => ok(s.replace(/\r?\n$/, ""))); return; }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true }); rl._writeToOutput = s => { if (s.includes(q)) process.stdout.write(s); };
  rl.question(q, a => { rl.close(); process.stdout.write("\n"); ok(a); });
});
(async () => {
  const [src, outArg] = process.argv.slice(2);
  if (!src) { console.error("Usage: node offsite-decrypt.js <file.tar.gz.vpenc> [output.tar.gz]\nThe key comes from VP_BACKUP_KEY or is asked for."); process.exit(2); }
  if (!fs.existsSync(src)) { console.error("File not found: " + src); process.exit(2); }
  if (!isEncrypted(src)) { console.error("This file is not an encrypted VibePress backup."); process.exit(2); }
  const out = outArg || path.join(path.dirname(path.resolve(src)), path.basename(src).replace(/\.vpenc$/i, "") .replace(/(\.tar\.gz)?$/, m => m || ".tar.gz"));
  if (fs.existsSync(out)) { console.error("Not overwriting " + out + ". Give another output name."); process.exit(2); }
  const key = process.env.VP_BACKUP_KEY || await ask("Backup key: ");
  try { const r = await decryptFile(src, out, key); console.log("Done: " + out + " (" + r.bytes + " bytes). Upload it on Admin > Backup > Restore from a file."); }
  catch (e) { console.error("Failed: " + e.message); process.exit(1); }
})();

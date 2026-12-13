/* Reads a zip without ever unpacking it to disk. The list comes from `unzip -Zl`; each wanted file is read into memory with `unzip -p`.
   Nothing is written, so a hostile archive (../ names, links, hundreds of thousands of files, a decompression bomb) cannot reach the file system.
   Names are limited to a plain safe alphabet, which also keeps the unzip tool from treating them as wildcard patterns. */
const { execFileSync } = require("child_process");
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,199}$/;

// list(zipPath, limits) -> { ok, entries: [{ name, size }], left: [names not usable, only with limits.lenient] } or { ok: false, error }. limits: { files, total, one, lenient? }
function list(zipPath, limits) {
  let out;
  try { out = execFileSync("unzip", ["-Zl", "--", zipPath], { encoding: "utf8", timeout: 20000, maxBuffer: 8 << 20, stdio: ["ignore", "pipe", "ignore"] }); }
  catch { return { ok: false, error: "This is not a valid zip file (or the unzip tool is missing on the server)." }; }
  const entries = [], left = []; let skipped = 0;
  for (const line of out.split("\n")) {
    const m = /^(\S+)\s+(\S+)\s+(\S+)\s+(\d+)\s+\S+\s+(\d+)\s+\S+\s+\S+\s+\S+\s+(.+)$/.exec(line);
    if (!m) continue;
    const mode = m[1], size = parseInt(m[4], 10), name = m[6];
    if (name.endsWith("/")) continue;                                    // folders carry no data
    if (/^(__MACOSX\/|.*\.DS_Store$)/.test(name)) { skipped++; continue; }
    if (/^[lbcps]/.test(mode)) return { ok: false, error: "The zip contains a link or special file (\"" + name.slice(0, 60) + "\"), which bundles may not contain." };
    if (limits.lenient && (!SAFE_NAME.test(name) || name.split("/").some(p => p === "" || p === "." || p === ".." || p[0] === "."))) { left.push(name); continue; }   // lenient (home page bundles): odd names, dotfiles and dot-folders are left out and reported, not fatal. ../ and absolute names are still never read.
    if (!SAFE_NAME.test(name) || name.split("/").some(p => p === "" || p === "." || p === "..")) return { ok: false, error: "The zip contains an unsafe or unusual file name (\"" + name.slice(0, 60).replace(/[^\x20-\x7e]/g, "?") + "\"). Use letters, numbers, dots, dashes and underscores only." };
    entries.push({ name, size });
    if (entries.length > limits.files) return { ok: false, error: "The zip has too many files (limit " + limits.files + ")." };
  }
  if (new Set(entries.map(e => e.name.toLowerCase())).size !== entries.length) return { ok: false, error: "The zip contains two files with the same name." };
  let total = 0;
  for (const e of entries) { if (e.size > limits.one) return { ok: false, error: "\"" + e.name + "\" is larger than " + Math.round(limits.one / 1048576) + " MB unpacked." }; total += e.size; }
  if (total > limits.total) return { ok: false, error: "The zip is larger than " + Math.round(limits.total / 1048576) + " MB unpacked." };
  return { ok: true, entries, left };
}

// read(zipPath, name, max) -> Buffer. The name must have come from list().
function read(zipPath, name, max) {
  if (!SAFE_NAME.test(name)) throw new Error("Unsafe file name.");
  return execFileSync("unzip", ["-p", "--", zipPath, name], { timeout: 20000, maxBuffer: max + 1024, stdio: ["ignore", "pipe", "ignore"] });
}
module.exports = { list, read, SAFE_NAME };

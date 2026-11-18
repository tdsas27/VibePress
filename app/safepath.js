/* Safe file paths: join a name onto a base folder and refuse anything that would land outside it.
   Used wherever a file name is built from stored or submitted data (CWE-22 path traversal). */
const path = require("path");

// inside(base, name) -> absolute path inside base, or throws. Rejects "..", absolute names, NUL bytes and anything that resolves outside base.
exports.inside = (base, ...parts) => {
  const root = path.resolve(String(base));
  for (const p of parts) {
    const s = String(p);
    if (s.includes("\0") || path.isAbsolute(s) || s.split(/[\\/]+/).includes("..")) throw new Error("Unsafe file name.");
  }
  const full = path.resolve(root, ...parts.map(String));
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error("Unsafe file name.");
  return full;
};

// A single plain file name: no folders, no "..", no hidden-dot names, no NUL.
exports.plainName = n => { const s = String(n); return s.length > 0 && s.length <= 255 && s === path.basename(s) && !s.includes("\0") && !s.includes("\\") && s !== "." && s !== ".."; };

// An absolute path to an existing regular file (not a link to somewhere odd), with one of the allowed extensions; returns the resolved path or null.
exports.existingFile = (p, exts) => {
  try {
    const fs = require("fs"), s = String(p || "");
    if (!s || s.includes("\0") || !path.isAbsolute(s)) return null;
    const real = fs.realpathSync(s);
    if (!fs.statSync(real).isFile()) return null;
    if (exts && !exts.includes(path.extname(real).toLowerCase())) return null;
    return real;
  } catch { return null; }
};

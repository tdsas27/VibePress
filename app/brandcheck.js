/* Checks on brand.json that both render-site.js and the backup restore use, so there is one definition of "a safe address" and "a colour".
   link: a path on this site, or an https address with no quotes, brackets or spaces.   hex: #rgb, #rrggbb, #rrggbbaa.
   validate(obj, bytes) -> { errors, warnings }.  Errors mean "do not accept this file" (damaged, too big, or a value that could break out of an HTML
   attribute or a CSS url()). Warnings are settings the renderer will quietly ignore (for example a colour that is not a hex colour). */
exports.hex = /^#[0-9a-fA-F]{3,8}$/;
exports.link = /^(\/[\w\-./?=&#%]*|https:\/\/[^\s"'<>\\()`]+)$/;
exports.MAX_BYTES = 512 * 1024;

const LINK_KEYS = new Set(["href", "image", "logo", "url", "import"]);
const UNSAFE = /[\s"'<>\\`\u0000-\u001f\u007f]/, BAD_SCHEME = /^\s*(javascript|data|vbscript):/i;

exports.validate = (obj, bytes) => {
  const errors = [], warnings = [];
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { errors: ["brand.json must be a JSON object"], warnings };
  if (bytes > exports.MAX_BYTES) errors.push("brand.json is larger than " + exports.MAX_BYTES / 1024 + " KB");
  if (obj.name != null && (typeof obj.name !== "string" || obj.name.length > 100)) errors.push("name must be text of at most 100 characters");
  const walk = (o, p, depth) => {
    if (depth > 12) { errors.push(p + " is nested too deeply"); return; }
    if (Array.isArray(o)) { if (o.length > 500) errors.push(p + " has more than 500 items"); o.slice(0, 500).forEach((v, i) => walk(v, p + "[" + i + "]", depth + 1)); return; }
    if (!o || typeof o !== "object") return;
    for (const [k, v] of Object.entries(o)) {
      const at = p ? p + "." + k : k;
      if (LINK_KEYS.has(k) && v != null && v !== "") {
        if (typeof v !== "string") errors.push(at + " must be an address (text)");
        else if (UNSAFE.test(v) || BAD_SCHEME.test(v)) errors.push(at + " is not a safe address");
        else if (!exports.link.test(v) && !/^(mailto|tel):/i.test(v) && !/^https?:\/\//i.test(v)) warnings.push(at + " is not a path or https address and will be ignored");
      } else if (o === obj.colors && typeof v === "string" && k !== "scheme" && !exports.hex.test(v)) warnings.push("colors." + k + " is not a hex colour and will be ignored");
      else walk(v, at, depth + 1);
    }
  };
  walk(obj, "", 0);
  return { errors, warnings };
};

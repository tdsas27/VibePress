/* The mail server password (Admin > Email).
   - kept in data/email-secrets.json, which is never put in any backup (backup.js leaves it out, a restore never touches it)
   - same sealing as offsite-secrets.js, but its own file and its own derived key, so the two can never open each other
   - sealed with AES-256-GCM, using a key made from SESSION_SECRET in .env (also never in a backup), so a copy of the data folder alone does not open it
   - the file is mode 600; no page ever shows a saved value; only "saved on <date>" is known to the screens
   If SESSION_SECRET is changed the sealed file cannot be opened any more: read() says so, and the password is entered again. */
const crypto = require("crypto"), fs = require("fs"), path = require("path");
const FILE = () => path.join(process.env.VP_DATA_DIR || path.join(__dirname, "data"), "email-secrets.json");
const sealKey = () => { const s = process.env.SESSION_SECRET || ""; if (s.length < 32) throw new Error("SESSION_SECRET is not set, so the mail password cannot be stored safely."); return Buffer.from(crypto.hkdfSync("sha256", Buffer.from(s), Buffer.from("vibepress-email-salt"), Buffer.from("email-secrets-v1"), 32)); };

// read() -> { ok, values: { name: value }, saved: { name: ISO date }, problem }
exports.read = () => {
  let raw; try { raw = JSON.parse(fs.readFileSync(FILE(), "utf8")); } catch (e) { return e.code === "ENOENT" ? { ok: true, values: {}, saved: {}, problem: "" } : { ok: false, values: {}, saved: {}, problem: "The saved credentials file is damaged." }; }
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", sealKey(), Buffer.from(raw.iv, "base64"), { authTagLength: 16 }); d.setAuthTag(Buffer.from(raw.tag, "base64"));
    const o = JSON.parse(Buffer.concat([d.update(Buffer.from(raw.data, "base64")), d.final()]).toString("utf8"));
    return { ok: true, values: o.values || {}, saved: o.saved || {}, problem: "" };
  } catch { return { ok: false, values: {}, saved: {}, problem: "The saved credentials cannot be opened (SESSION_SECRET in .env was probably changed, or the file is damaged). Enter them again." }; }
};

// update({ name: value | null }) sets (or, with null, removes) values and keeps the rest. A file that cannot be opened is replaced.
exports.update = patch => {
  const cur = exports.read(), values = Object.assign({}, cur.ok ? cur.values : {}), saved = Object.assign({}, cur.ok ? cur.saved : {}), now = new Date().toISOString();
  for (const [k, v] of Object.entries(patch)) { if (v === null) { delete values[k]; delete saved[k]; } else { values[k] = String(v); saved[k] = now; } }
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", sealKey(), iv, { authTagLength: 16 });
  const data = Buffer.concat([c.update(JSON.stringify({ values, saved }), "utf8"), c.final()]);
  const f = FILE(), t = f + ".tmp"; fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  fs.writeFileSync(t, JSON.stringify({ v: 1, iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") }), { mode: 0o600 }); fs.renameSync(t, f);
};
exports.clear = () => fs.rmSync(FILE(), { force: true });
exports.file = FILE;

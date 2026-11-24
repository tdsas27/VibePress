/* Reads the text of one PDF file for the site search. Two parts in one file:
   - extract(file): used by the app. It starts THIS file again as a separate Node.js process (empty environment, memory limit, time limit)
     so a damaged or hostile PDF can only cost that process, never the website. It never throws; it answers { ok, ... } or { ok: false, reason }.
   - run as a program (node pdftext.js <file>): opens the PDF with pdf.js (the "pdfjs-dist" library, optional) and prints one line of JSON.
   Only text is read. Nothing in the PDF is run: scripts and fonts are not evaluated, and no network is used. */
const fs = require("fs"), path = require("path");
const LIB = path.join(__dirname, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.mjs");
const LIMITS = { bytes: 30 * 1048576, pages: 300, chars: 100000, seconds: 40, memoryMB: 512 };

const available = () => fs.existsSync(LIB);
const junk = /^(untitled|unknown|document\d*|slide \d+|microsoft (word|powerpoint|excel) - .*|.*\.(docx?|pptx?|xlsx?|indd|tex|odt|rtf|txt|pdf))$/i;   // titles that programs leave behind and that say nothing
const clean = s => String(s || "").replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f-\u009f]/g, " ").replace(/[ \t\r\n]+/g, " ").trim();   // keeps \f (page break) out of page text; pages are joined with it below

function extract(file, limits) {
  const L = Object.assign({}, LIMITS, limits || {});
  return new Promise(done => {
    if (!available()) return done({ ok: false, reason: "pdf.js is not installed (run npm install in the app folder)" });
    let size; try { size = fs.statSync(file).size; } catch (e) { return done({ ok: false, reason: "cannot read the file" }); }
    if (size > L.bytes) return done({ ok: false, reason: `larger than ${Math.round(L.bytes / 1048576)} MB, not read` });
    const { spawn } = require("child_process");
    let out = "", err = "", over = false, finished = false;
    const kid = spawn(process.execPath, [`--max-old-space-size=${L.memoryMB}`, __filename, file, String(L.pages), String(L.chars)], { stdio: ["ignore", "pipe", "pipe"], env: {}, windowsHide: true });
    const end = r => { if (!finished) { finished = true; clearTimeout(timer); done(r); } };
    const timer = setTimeout(() => { try { kid.kill("SIGKILL"); } catch (e) {} end({ ok: false, reason: `took longer than ${L.seconds} seconds, stopped` }); }, L.seconds * 1000);
    kid.stdout.on("data", d => { out += d; if (out.length > 1.5e6) { over = true; try { kid.kill("SIGKILL"); } catch (e) {} } });
    kid.stderr.on("data", d => { if (err.length < 2000) err += d; });
    kid.on("error", e => end({ ok: false, reason: "could not start the reader: " + e.message }));
    kid.on("close", code => {
      if (over) return end({ ok: false, reason: "gave far more text than allowed, stopped" });
      let r = null; try { r = JSON.parse(out.trim().split("\n").pop()); } catch (e) { /* below */ }
      if (r && typeof r === "object" && "ok" in r) return end(r);
      end({ ok: false, reason: code === null || code === 137 ? "ran out of memory or was stopped" : "could not be read (damaged or not a PDF)" });
    });
  });
}

async function main() {
  const [file, pagesMax, charsMax] = [process.argv[2], +process.argv[3] || LIMITS.pages, +process.argv[4] || LIMITS.chars];
  const say = o => process.stdout.write(JSON.stringify(o) + "\n");
  let pdfjs; try { pdfjs = await import(require("url").pathToFileURL(LIB).href); } catch (e) { return say({ ok: false, reason: "pdf.js is not installed" }); }
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, enableXfa: false, verbosity: 0, stopAtErrors: false }).promise;
  } catch (e) { return say({ ok: false, reason: e && e.name === "PasswordException" ? "password-protected" : "could not be read (damaged or not a PDF)" }); }
  let title = ""; try { const m = await doc.getMetadata(); title = clean(m && m.info && m.info.Title).slice(0, 150); if (junk.test(title)) title = ""; } catch (e) { /* no title */ }
  const pages = [], total = doc.numPages; let chars = 0, truncated = total > pagesMax;
  for (let i = 1; i <= Math.min(total, pagesMax) && chars < charsMax; i++) {
    try {
      const p = await doc.getPage(i), tc = await p.getTextContent(), t = clean(tc.items.map(x => x.str).join(" "));
      pages.push(t); chars += t.length + 1; p.cleanup();
    } catch (e) { pages.push(""); }
  }
  if (chars >= charsMax) truncated = true;
  let text = pages.join("\f"); if (text.length > charsMax) { text = text.slice(0, charsMax); truncated = true; }
  say({ ok: true, title, pages: total, text, truncated, hasText: /\S/.test(text.replace(/\f/g, "")) });
  try { await doc.destroy(); } catch (e) { /* done anyway */ }
}
if (require.main === module) main().then(() => process.exit(0), e => { process.stdout.write(JSON.stringify({ ok: false, reason: "could not be read (damaged or not a PDF)" }) + "\n"); process.exit(0); });
module.exports = { extract, available, LIMITS };

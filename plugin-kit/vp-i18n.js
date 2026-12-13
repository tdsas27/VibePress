#!/usr/bin/env node
/* vp-i18n: tool for VibePress language files.
     node plugin-kit/vp-i18n.js extract            read the source and rewrite app/lang/en.json (the English catalogue)
     node plugin-kit/vp-i18n.js check              exit 1 when app/lang/en.json is out of date
     node plugin-kit/vp-i18n.js stats              how much of the catalogue each shipped language covers
     node plugin-kit/vp-i18n.js template <code>    print a file to translate (every English string; empty where there is no translation yet)
     node plugin-kit/vp-i18n.js validate <file>    check a language file the way the admin upload does
     node plugin-kit/vp-i18n.js extras <seen.json> add strings the admin saw untranslated (Languages page > "Seen untranslated" export) to app/lang/en-extra.json
   No network, no library. */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, ".."), APP = path.join(ROOT, "app");
process.env.VP_DATA_DIR = process.env.VP_DATA_DIR || fs.mkdtempSync(require("os").tmpdir() + "/vp-i18n-");   // the tool never touches a real data folder
const i18n = require(path.join(APP, "i18n.js")), ex = require(path.join(APP, "i18n-extract.js"));
const EN = path.join(APP, "lang", "en.json");
const out = s => process.stdout.write(s + "\n");
const [cmd, arg] = process.argv.slice(2);

if (cmd === "extract") {
  const b = ex.build(ROOT); fs.mkdirSync(path.dirname(EN), { recursive: true });
  fs.writeFileSync(EN, JSON.stringify(b, null, 1) + "\n"); out("wrote app/lang/en.json: " + Object.keys(b.strings).length + " strings (" + b.client.length + " used by browser scripts)");
} else if (cmd === "check") {
  const b = ex.build(ROOT); let cur = null; try { cur = JSON.parse(fs.readFileSync(EN, "utf8")); } catch { /* missing */ }
  const same = cur && JSON.stringify(cur.strings) === JSON.stringify(b.strings) && JSON.stringify(cur.client) === JSON.stringify(b.client);
  if (same) out("app/lang/en.json is up to date (" + Object.keys(b.strings).length + " strings)"); else { out("app/lang/en.json is out of date: run  node plugin-kit/vp-i18n.js extract"); process.exit(1); }
} else if (cmd === "stats") {
  const codes = i18n.available(); if (!codes.length) out("no language files");
  for (const c of codes) { const s = i18n.stats(c), inf = i18n.info(c); out(c.padEnd(9) + inf.native.padEnd(22) + String(s.pct).padStart(3) + "%  " + s.done + "/" + s.total + " strings, public site " + s.publicDone + "/" + s.publicTotal + (inf.dir === "rtl" ? "  (right to left)" : "")); }
} else if (cmd === "template") {
  if (!i18n.normalize(arg)) { out("usage: template <language code, e.g. es or pt-BR>"); process.exit(2); }
  out(JSON.stringify(i18n.template(arg), null, 1));
} else if (cmd === "validate") {
  let t; try { t = fs.readFileSync(arg, "utf8"); } catch (e) { out("cannot read " + arg); process.exit(2); }
  const r = i18n.checkFile(t); if (!r.ok) { out("refused: " + r.error); process.exit(1); } out("ok: " + r.code + ", " + r.count + " strings");
} else if (cmd === "extras") {
  let seen; try { seen = JSON.parse(fs.readFileSync(arg, "utf8")); } catch { out("usage: extras <seen.json>"); process.exit(2); }
  const f = path.join(APP, "lang", "en-extra.json"); let cur = { strings: [], client: [] }; try { cur = JSON.parse(fs.readFileSync(f, "utf8")); } catch { /* new */ }
  const have = new Set(cur.strings.map(ex.key)), add = (Array.isArray(seen) ? seen : seen.strings || []).map(x => ex.key(typeof x === "string" ? x : x[0])).filter(s => s && !have.has(s));
  cur.strings = cur.strings.concat(add); fs.writeFileSync(f, JSON.stringify(cur, null, 1) + "\n"); out("added " + add.length + " strings to app/lang/en-extra.json; now run extract");
} else out("usage: vp-i18n.js extract | check | stats | template <code> | validate <file> | extras <seen.json>");

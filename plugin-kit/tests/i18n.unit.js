// Languages (0.22.0): the translator (text, attributes, numbers, escaping, the parts it must never touch), codes and directions, language files (checks, merge, limits),
// the source catalogue (up to date, every public word present), the shipped starter files, and the right-to-left and switcher rules in the shared script and CSS.
//   node plugin-kit/tests/i18n.unit.js
const fs = require("fs"), path = require("path");
const { load, makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", ".."), APP = path.join(ROOT, "app"), T = makeCounter(), ok = T.ok, rd = f => fs.readFileSync(f, "utf8");
const H = load(); process.env.VP_DATA_DIR = H.tmp + "/data"; fs.mkdirSync(process.env.VP_DATA_DIR, { recursive: true });
const i = require(path.join(APP, "i18n.js")), ex = require(path.join(APP, "i18n-extract.js"));

console.log("\n-- codes and directions --");
ok("codes are put in their usual spelling", i.normalize("PT_br") === "pt-BR" && i.normalize("zh-hans") === "zh-Hans" && i.normalize("es") === "es" && i.normalize(" fr ") === "fr");
ok("things that are not language codes are refused", ["", "e", "english", "x-private", "es-", "es--MX", "../etc", "<b>", null, undefined, 5].every(v => i.normalize(v) === ""));
ok("Arabic, Hebrew, Persian and Urdu are right to left; Spanish, Chinese and Japanese are not", ["ar", "he", "fa", "ur", "ar-EG"].every(c => i.dirOf(c) === "rtl") && ["es", "zh-Hans", "ja", "en-US", "ko"].every(c => i.dirOf(c) === "ltr"));
ok("a script decides when there is one (Kurdish in Arabic script is right to left, in Latin it is not)", i.dirOf("ku-Arab") === "rtl" && i.dirOf("ku") === "ltr" && i.dirOf("pa-Arab") === "rtl");
ok("the registry has the languages with native names, and unknown codes still get a record", i.registry().length >= 50 && i.info("es").native === "Español" && i.info("tlh").known === false && i.info("tlh").code === "tlh" && i.info("%%") === null);

console.log("\n-- the translator --");
const es = { vibepress_language: 1, code: "es", strings: { "Save": "Guardar", "Dashboard": "Panel", "History ({n})": "Historial ({n})", "Page {n} of {n}": "Página {1} de {2}", "Save & close": "Guardar y cerrar", "Name": "Nombre", "Hello": "<b>Hola</b>" } };
i.saveOwner("es", i.checkFile(JSON.stringify(es)).file);
const tr = h => i.translateHtml(h, "es", { record: false });
ok("text between tags is translated and the spaces around it are kept", tr("<p> Save </p>") === "<p> Guardar </p>");
ok("English and an unknown language return the page unchanged", i.translateHtml("<p>Save</p>", "en") === "<p>Save</p>" && i.translateHtml("<p>Save</p>", "tlh") === "<p>Save</p>");
ok("numbers are looked up as {n}: one entry covers every count", tr("<p>History (3)</p>") === "<p>Historial (3)</p>" && tr("<p>History (1250)</p>") === "<p>Historial (1250)</p>");
ok("several numbers can change places ({1}, {2})", tr("<p>Page 2 of 9</p>") === "<p>Página 2 de 9</p>");
ok("an entity in the English text is read as the character (&amp;)", tr("<p>Save &amp; close</p>") === "<p>Guardar y cerrar</p>");
ok("placeholder, title, aria-label and alt are translated", tr('<input placeholder="Name" aria-label="Save" title=\'Dashboard\'><img alt="Name" src="x.png">') === '<input placeholder="Nombre" aria-label="Guardar" title="Panel"><img alt="Nombre" src="x.png">');
ok("the label of a submit or button input is translated, a text input's value is not", tr('<input type="submit" value="Save"><input type="text" value="Save">') === '<input type="submit" value="Guardar"><input type="text" value="Save">');
ok("<title> parts are translated one by one: 'Dashboard | Site name'", tr("<title>Dashboard | My Site</title>") === "<title>Panel | My Site</title>");
ok("a translation can never add markup: it is escaped", tr("<p>Hello</p>") === "<p>&lt;b&gt;Hola&lt;/b&gt;</p>");
ok("script, style, textarea, pre and code are left exactly alone", tr("<script>var a='Save';</script><style>.x{content:'Save'}</style><textarea>Save</textarea><pre>Save</pre><code>Save</code><p>Save</p>") === "<script>var a='Save';</script><style>.x{content:'Save'}</style><textarea>Save</textarea><pre>Save</pre><code>Save</code><p>Guardar</p>");
ok("everything inside data-nolang is left alone, including nested elements of the same name", tr('<div data-nolang><div>Save</div><p>Save</p></div><p>Save</p>') === '<div data-nolang><div>Save</div><p>Save</p></div><p>Guardar</p>');
ok("an attribute inside data-nolang is not translated either", tr('<article data-nolang><img alt="Name"></article><img alt="Name">') === '<article data-nolang><img alt="Name"></article><img alt="Nombre">');
ok("only the part below <body> is translated when asked (public pages: the head is the author's)", i.translateHtml("<html><head><title>Save</title><meta name=description content=Save></head><body><p>Save</p></body></html>", "es", { bodyOnly: true, record: false }) === "<html><head><title>Save</title><meta name=description content=Save></head><body><p>Guardar</p></body></html>");
ok("text it has no translation for stays and is remembered once per kind", (() => { i.clearMissing("es"); i.translateHtml("<p>Something new</p><p>Something new</p><p>Other new</p>", "es"); const m = i.seenMissing("es"); return m.length === 2 && m[0][0] === "Something new" && m[0][1] === 2; })());
ok("the 'seen untranslated' list is capped (memory cannot grow without limit)", (() => { i.clearMissing("es"); for (let k = 0; k < 1000; k++) i.translateHtml("<p>Unique text number " + "abcdefghij"[k % 10] + String.fromCharCode(97 + k % 26) + String.fromCharCode(97 + (k / 26 | 0) % 26) + String.fromCharCode(97 + (k / 676 | 0)) + "</p>", "es"); return i.seenMissing("es").length <= 300; })());
ok("t() for messages made in code: plain text, {name} filled in", i.translator("es")("Save") === "Guardar" && i.translator("es")("Unknown {x} here", { x: "A" }) === "Unknown A here" && i.translator("en")("Save") === "Save");
ok("a very large page is translated in good time", (() => { const big = "<p>Save</p>".repeat(20000); const t0 = Date.now(); const o = tr(big); return o.length === "<p>Guardar</p>".length * 20000 && Date.now() - t0 < 3000; })());

console.log("\n-- language files --");
ok("a file needs a strings object, a code and at least one usable text", !i.checkFile("{}").ok && !i.checkFile(JSON.stringify({ strings: { A: "B" } })).ok && !i.checkFile(JSON.stringify({ code: "es", strings: {} })).ok && !i.checkFile("nope").ok && !i.checkFile(JSON.stringify({ code: "es", strings: [1] })).ok);
ok("English cannot have a file", !i.checkFile(JSON.stringify({ code: "en", strings: { A: "B" } })).ok);
ok("non-text values and over-long ones are dropped, control characters become spaces", (() => { const r = i.checkFile(JSON.stringify({ code: "fr", strings: { A: 5, B: "x".repeat(2000), C: "ok\u0007x", D: "fine" } })); return r.ok && r.count === 2 && r.file.strings.C === "ok x" && !("A" in r.file.strings); })());
ok("a file over 2 MB is refused before it is parsed", !i.checkFile("x".repeat(2 * 1048576 + 5)).ok);
ok("a file name or other metadata cannot carry markup", (() => { const r = i.checkFile(JSON.stringify({ code: "fr", native: "<img src=x onerror=1>", name: "<b>", strings: { A: "B" } })); return r.ok && !/[<>]/.test(r.file.native + r.file.name); })());
ok("keys with other spacing are matched (whitespace collapses)", (() => { const r = i.checkFile(JSON.stringify({ code: "fr", strings: { "A   b\n c": "ok" } })); return r.file.strings["A b c"] === "ok"; })());
ok("the owner's file wins over the shipped one, string by string", (() => { i.saveOwner("fr", i.checkFile(JSON.stringify({ code: "fr", strings: { "Menu": "Carte" } })).file); const L = i.load("fr"); return L.strings["Menu"] === "Carte" && L.strings["Close"] === "Fermer" && L.owner && L.bundled; })());
ok("removing the owner's file brings the shipped text back", i.removeOwner("fr") && i.load("fr").strings["Menu"] === "Menu" && !i.load("fr").owner);
ok("a template has every English string, empty unless translated", (() => { const t = i.template("es"); const keys = Object.keys(i.source().strings); return Object.keys(t.strings).length === keys.length && t.strings["Dashboard"] === "Panel" && Object.values(t.strings).some(v => v === ""); })());
ok("the admin language: a person's choice, else the site default, else English; a missing file means English", (() => { i.saveConfig({ default: "en", list: [{ code: "en", label: "English", home: "" }], adminDefault: "es" }); return i.adminLang({ lang: "ar" }) === "ar" && i.adminLang({}) === "es" && i.adminLang({ lang: "tlh" }) === "es" && (i.saveConfig({ default: "en", list: [{ code: "en", label: "English", home: "" }], adminDefault: "tlh" }), i.adminLang({}) === "en"); })());

console.log("\n-- the site's language list --");
ok("a fresh site has one language, English, and is not multilingual", (() => { fs.rmSync(process.env.VP_DATA_DIR + "/languages.json", { force: true }); const c = i.config(); return c.default === "en" && c.list.length === 1 && !i.isMulti() && c.switcher && c.hreflang; })());
ok("the list is cleaned on reading: bad codes, repeats and unsafe start pages are dropped, the default is always present", (() => { fs.writeFileSync(process.env.VP_DATA_DIR + "/languages.json", JSON.stringify({ default: "de", list: [{ code: "es", label: "<b>Español</b>", home: "/es/" }, { code: "es" }, { code: "!!" }, { code: "fr", home: "javascript:1" }, { code: "ar", home: "//evil.test/" }] })); const c = i.config(); return c.default === "es" && c.list.map(l => l.code).join() === "es,fr,ar" && !/[<>]/.test(c.list[0].label) && c.list[1].home === "" && c.list[2].home === ""; })());
ok("an item without a language takes the default; one with a language keeps it", i.effectiveLang("") === "es" && i.effectiveLang("ar") === "ar" && i.effectiveLang("???") === "es");

console.log("\n-- the source catalogue and the shipped files --");
const cat = JSON.parse(rd(path.join(APP, "lang", "en.json")));
const fresh = ex.build(ROOT);
ok("app/lang/en.json is up to date with the source (run: node plugin-kit/vp-i18n.js extract)", JSON.stringify(cat.strings) === JSON.stringify(fresh.strings) && JSON.stringify(cat.client) === JSON.stringify(fresh.client));
ok("it holds more than a thousand texts, and the page editor's own texts are marked for the browser", Object.keys(cat.strings).length > 1000 && cat.client.length > 20);
ok("every word the public header, footer and search page need is in it, and in tds.template.js or search.js", i.PUBLIC.every(k => k in cat.strings));
const tds = rd(path.join(ROOT, "templates", "shared", "tds.template.js")) + rd(path.join(ROOT, "templates", "static", "shared", "search.js"));
ok("and each is really asked for by the browser scripts (nothing listed that no script uses)", i.PUBLIC.every(k => tds.includes(k.replace(/'/g, "\\'")) || tds.includes('"' + k + '"') || tds.includes("'" + k + "'") || tds.includes(k)), i.PUBLIC.filter(k => !tds.includes(k)).join("|"));
ok("the extractor finds text, sentences, attributes and numbers, and skips code and fragments", (() => { const s = ex.extractSource('const a = `<p>Hello there</p><button title="Go on">x</button><p>${n} left</p><p>Up to 5 files</p>`; const m = "Something went wrong."; const c = "no sentence"; /* "Commented out." */ // "Also not."\nconst r = /"Not a string."/.test(x); res.send(page("My title", "<script>var x = 1;</script>"));', "x.js"); return s.has("Hello there") && s.has("Go on") && s.has("Up to {n} files") && s.has("Something went wrong.") && s.has("My title") && !s.has("Commented out.") && !s.has("Also not.") && !s.has("Not a string.") && !s.has("no sentence") && !s.has("left") && !Array.from(s).some(k => /var x/.test(k)); })());
const shipped = i.available();
ok("starter files ship for Spanish, French, German and Arabic", ["es", "fr", "de", "ar"].every(c => shipped.includes(c)));
ok("every shipped file is valid, and covers all the public words", shipped.every(c => { const L = i.load(c); const r = i.checkFile(JSON.stringify({ code: c, strings: L.strings })); return r.ok && i.PUBLIC.every(k => k in L.strings); }));
ok("a shipped translation keeps the placeholders of the English text ({n}, {name})", shipped.every(c => { const L = { strings: JSON.parse(rd(path.join(APP, "lang", c + ".json"))).strings }; return Object.keys(L.strings).every(k => { const a = (k.match(/\{\w+\}/g) || []).sort().join(), b = (L.strings[k].match(/\{\w+\}/g) || []).sort().join(); return a === b; }); }));
ok("Arabic is marked right to left; the others left to right", i.dirOf("ar") === "rtl" && ["es", "fr", "de"].every(c => i.dirOf(c) === "ltr"));

console.log("\n-- the shared script and style --");
const css = rd(path.join(ROOT, "templates", "shared", "tds.base.css")), css2 = rd(path.join(ROOT, "templates", "static", "shared", "tds.base.css"));
ok("the style has the switcher and the right-to-left rules (both copies)", [css, css2].every(c => /\.tds-lang>summary/.test(c) && /\[dir="rtl"\] \.tds-nav>li>\.tds-sub/.test(c) && /\[dir="rtl"\] \.tds-skip/.test(c)));
ok("the header script reads the page language, flips direction, builds the switcher from hreflang links and never from page text", /RTLS/.test(tds) && /link\[rel="alternate"\]\[hreflang\]/.test(tds) && /textContent = x\.label|a\.textContent = i\.x\.label/.test(tds) && !/innerHTML = [^;]*x\.label/.test(tds));
ok("the browser translator only sets text and attribute values (no innerHTML)", !/innerHTML|insertAdjacentHTML|document\.write|eval\(/.test(rd(path.join(ROOT, "templates", "static", "shared", "i18n-client.js"))));
const cmd = require("child_process").spawnSync(process.execPath, [path.join(ROOT, "plugin-kit", "vp-i18n.js"), "check"], { encoding: "utf8" });
ok("the tool's own 'check' command agrees the catalogue is current", cmd.status === 0, cmd.stdout);
T.done();

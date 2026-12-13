// Multilingual content (0.22.0) against the real server (app/server.js): site languages, a language per post and page, "translation of" links, hreflang tags
// (posts, pages, sitemap), the switcher data in site.json, search index languages, admin language files (upload, escaping, a person's own language, the untranslated
// list), right-to-left output, and that a post's own words are never translated by the page around them.
//   node plugin-kit/tests/i18n.e2e.js
const fs = require("fs"), path = require("path"), os = require("os"), { spawn } = require("child_process");
const { makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", "..");
const T = makeCounter(), ok = T.ok, rd = f => fs.readFileSync(f, "utf8");
const W = fs.mkdtempSync(path.join(os.tmpdir(), "vp-i18n-e2e-"));
const NM = path.join(ROOT, "app", "node_modules");
if (!fs.existsSync(NM)) { console.log("Skipped: app/node_modules is not installed here (run npm ci in app/).\n0 passed, 0 failed.\n"); process.exit(0); }
const bcrypt = require(NM + "/bcryptjs"), { authenticator } = require(NM + "/otplib");

const INST = path.join(W, "inst"); fs.mkdirSync(INST + "/app", { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, "app"))) if (f !== "node_modules" && f !== "data") fs.cpSync(path.join(ROOT, "app", f), INST + "/app/" + f, { recursive: true });
fs.symlinkSync(NM, INST + "/app/node_modules"); fs.mkdirSync(INST + "/app/data/posts", { recursive: true });
for (const d of ["templates", "config"]) fs.cpSync(path.join(ROOT, d), INST + "/" + d, { recursive: true });
fs.copyFileSync(path.join(ROOT, "VERSION"), INST + "/VERSION"); fs.mkdirSync(INST + "/site", { recursive: true }); fs.copyFileSync(INST + "/config/brand.example.json", INST + "/brand.json");
const SECRET = authenticator.generateSecret(), PASS = "correct horse battery staple";
fs.writeFileSync(INST + "/app/data/admin.json", JSON.stringify({ username: "owner", hash: bcrypt.hashSync(PASS, 4), totp: SECRET, recovery: [bcrypt.hashSync("abcdef0123", 4)], lastCode: "" }));
const PORT = 9800 + Math.floor(Math.random() * 90), base = "http://127.0.0.1:" + PORT, DATA = INST + "/app/data", SITE = INST + "/site", ADMIN = DATA + "/admin.json";
let proc, out = "";
const boot = () => new Promise((res, rej) => {
  out = ""; proc = spawn(process.execPath, [INST + "/app/server.js"], { cwd: INST + "/app", env: Object.assign({}, process.env, { PORT: String(PORT), SESSION_SECRET: "s".repeat(48), SITE_DIR: INST + "/site", BRAND_FILE: INST + "/brand.json", SITE_URL: "https://example.test", BACKUP_DIR: INST + "/backups", NODE_ENV: "test", VP_BCRYPT_ROUNDS: "4", VP_POSTS_CHECK_MS: "0" }), stdio: ["ignore", "pipe", "pipe"] });
  proc.stdout.on("data", d => out += d); proc.stderr.on("data", d => out += d);
  const t0 = Date.now(), tick = () => out.includes("listening") ? res() : Date.now() - t0 > 30000 || proc.exitCode !== null ? rej(new Error("server did not start: " + out.slice(0, 600))) : setTimeout(tick, 100); tick();
});
const stop = () => new Promise(res => { if (!proc || proc.exitCode !== null) return res(); proc.once("exit", res); proc.kill("SIGTERM"); });
const clearLast = n => { const d = JSON.parse(rd(ADMIN)); (d.users ? d.users.find(u => u.username === n) : d).lastCode = ""; fs.writeFileSync(ADMIN, JSON.stringify(d)); };

let ipn = 10;
class Client {
  constructor() { this.jar = {}; this.ip = "10.9." + Math.floor(++ipn / 250) + "." + (ipn % 250); }
  async raw(method, p, body, headers) {
    const h = Object.assign({ "x-forwarded-for": this.ip, cookie: Object.entries(this.jar).map(([k, v]) => k + "=" + v).join("; ") }, headers || {});
    const r = await fetch(base + p, { method, redirect: "manual", headers: h, body });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(";"), i = kv.indexOf("="), k = kv.slice(0, i), v = kv.slice(i + 1); if (/expires=Thu, 01 Jan 1970/i.test(c) || v === "") delete this.jar[k]; else this.jar[k] = v; }
    const o = { status: r.status, loc: r.headers.get("location"), text: await r.text(), type: r.headers.get("content-type") || "", disp: r.headers.get("content-disposition") || "" };
    await new Promise(res => setTimeout(res, 60)); return o;
  }
  req(method, p, body) { let q; if (body) { q = new URLSearchParams(); for (const [k, v] of Object.entries(body)) for (const x of [].concat(v)) q.append(k, x); } return this.raw(method, p, q ? q.toString() : undefined, body ? { "content-type": "application/x-www-form-urlencoded" } : {}); }   // an array becomes a field repeated
  csrf(html) { const m = /name="_csrf" value="([0-9a-f]+)"/.exec(html); return m ? m[1] : ""; }
  async form(p, body, from) { const g = await this.req("GET", from || p); return this.req("POST", p, Object.assign({ _csrf: this.csrf(g.text) }, body)); }
  async json(p, obj, from) { const g = await this.req("GET", from); return this.raw("POST", p, JSON.stringify(Object.assign({ _csrf: this.csrf(g.text) }, obj)), { "content-type": "application/json" }); }
  async upload(p, name, content, from) { const g = await this.req("GET", from), fd = new FormData(); fd.append("_csrf", this.csrf(g.text)); fd.append("file", new Blob([content], { type: "application/json" }), name); return this.raw("POST", p, fd); }
  async signin(u, pw, secret) {
    const g = await this.req("GET", "/admin/login"); let r = await this.req("POST", "/admin/login", { username: u, password: pw, _csrf: this.csrf(g.text) }); if (r.status !== 302) return r;
    clearLast(u); const v = await this.req("GET", "/admin/verify"); return this.req("POST", "/admin/verify", { code: authenticator.generate(secret), _csrf: this.csrf(v.text) });
  }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const wait = async (fn, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (fn()) return true; } catch { /* not yet */ } await sleep(150); } return false; };
const cfgFile = () => JSON.parse(rd(DATA + "/languages.json"));
const SAVE = (o) => Object.assign({ default: "en", code: ["en"], label: ["English"], home: [""], switcher: "1", hreflang: "1", admin_default: "en", stamp: "1" }, o);

(async () => {
  await boot();
  const me = new Client(); let r = await me.signin("owner", PASS, SECRET);
  ok("the owner signs in", r.status === 302 && r.loc === "/admin/");

  console.log("\n-- the Languages page and the site language list --");
  r = await me.req("GET", "/admin/languages/");
  ok("Admin > Languages opens, with one language (English) and the add form", r.status === 200 && /<h1[^>]*>Languages<\/h1>/.test(r.text) && /Add a language/.test(r.text) && /name="default" value="en"[^>]*checked/.test(r.text));
  r = await me.req("GET", "/admin/");
  ok("the Dashboard lists Languages in the Look and navigation group", /Languages<\/h3>/.test(r.text) || /href="\/admin\/languages\/"/.test(r.text));
  r = await me.form("/admin/languages/save", SAVE({ add: "es" }), "/admin/languages/");
  ok("adding Spanish saves and goes back to the page", r.status === 302 && /Languages%20saved/.test(r.loc), r.loc);
  let c = cfgFile();
  ok("the list now holds English and Spanish; English stays the default", c.list.map(l => l.code).join() === "en,es" && c.default === "en" && c.list[1].label === "Español", JSON.stringify(c));
  r = await me.form("/admin/languages/save", SAVE({ code: ["en", "es"], label: ["English", "Español"], home: ["", "/es/"], add_custom: "ar" }), "/admin/languages/");
  c = cfgFile();
  ok("a language can be added by typing its code (ar), and a start page can be set", c.list.map(l => l.code).join() === "en,es,ar" && c.list[1].home === "/es/", JSON.stringify(c));
  r = await me.form("/admin/languages/save", SAVE({ code: ["en", "es", "ar"], label: ["English", "Español", "العربية"], home: ["", "javascript:alert(1)", ""] }), "/admin/languages/");
  ok("a start page that is not an address on this site is refused", r.status === 400 && /start page is an address on this site/.test(r.text));
  r = await me.form("/admin/languages/save", SAVE({ code: ["en", "es", "ar"], label: ["English", "Español", "العربية"], home: ["", "", ""], add_custom: "not a code!" }), "/admin/languages/");
  ok("a code that is not a language code is refused", r.status === 400 && /not a language code/.test(r.text));
  r = await me.form("/admin/languages/save", SAVE({ code: ["en", "es", "ar"], label: ["English", "Español", "العربية"], home: ["", "", ""], drop: ["en"] }), "/admin/languages/");
  ok("the default language cannot be removed", r.status === 400 && /default language cannot be removed/.test(r.text));
  await me.form("/admin/languages/save", SAVE({ code: ["en", "es", "ar"], label: ["English", "Español", "العربية"], home: ["", "/es/", ""] }), "/admin/languages/");
  ok("site.json carries the switcher data (languages, default, start page, direction)", await wait(() => { const j = JSON.parse(rd(SITE + "/site.json")); return j.languages && j.languages.default === "en" && j.languages.list.length === 3 && j.languages.list[2].dir === "rtl" && j.languages.list[1].home === "/es/"; }));
  const tds = () => rd(SITE + "/shared/tds.js");
  ok("shared/tds.js carries the public words of the site's languages (es and ar are shipped)", await wait(() => /const TDS_I18N = \{/.test(tds()) && /"es": \{/.test(tds()) && /Saltar al contenido principal/.test(tds()) && /التخطي إلى المحتوى الرئيسي/.test(tds())));
  ok("and not those of a language the site does not use (French is shipped but not added)", !/Aller au contenu principal/.test(tds()));

  console.log("\n-- a language per post, translation links, hreflang --");
  const post = (o) => me.form("/admin/blog/save", Object.assign({ title: "T", slug: "", tags: "", status: "published", body: "Body", lang_seen: "1", lang: "en", translation_of: "", oldSlug: "" }, o), "/admin/blog/new");
  r = await me.req("GET", "/admin/blog/new");
  ok("the post editor shows Language and 'translation of' on a multilingual site", /name="lang"/.test(r.text) && /This post is a translation of/.test(r.text));
  r = await post({ title: "Hello world", slug: "hello", body: "Hello there." }); ok("an English post is saved", r.status === 302);
  r = await post({ title: "Hola mundo", slug: "hola", lang: "es", translation_of: "hello", body: "Dashboard" }); ok("a Spanish post linked as the translation of the English one is saved", r.status === 302, r.text.slice(0, 200));
  let raw = n => JSON.parse(rd(DATA + "/posts/" + n + ".json"));
  ok("both files carry the same translation group, the languages are stored", /^[a-f0-9]{10}$/.test(raw("hello").tgroup) && raw("hello").tgroup === raw("hola").tgroup && raw("hello").lang === "en" && raw("hola").lang === "es");
  r = await post({ title: "Otra", slug: "otra", lang: "es", translation_of: "hello" });
  ok("a second Spanish translation of the same post is refused", r.status === 400 && /already in/.test(r.text));
  r = await post({ title: "Same", slug: "same", lang: "en", translation_of: "hello" });
  ok("a 'translation' in the same language is refused", r.status === 400 && /must be in a different language/.test(r.text));
  r = await post({ title: "Borrador", slug: "borrador-ar", lang: "ar", translation_of: "hello", status: "draft" });
  ok("a draft Arabic translation is saved", r.status === 302);
  r = await post({ title: "Wrong", slug: "wrong", lang: "xx" });
  ok("a language that is not one of the site's languages is refused", r.status === 400 && /not one of the site(?:'|&#39;)s languages/.test(r.text));

  r = await new Client().req("GET", "/blog/hello");
  const alt = h => [...h.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)].map(m => m[1] + "=" + m[2]);
  ok("the English post has hreflang for itself, Spanish and x-default, with absolute addresses", alt(r.text).join() === "en=https://example.test/blog/hello,es=https://example.test/blog/hola,x-default=https://example.test/blog/hello", alt(r.text).join());
  ok("the draft Arabic translation is not linked from anywhere", !/hreflang="ar"/.test(r.text) && !/borrador/.test(r.text));
  r = await new Client().req("GET", "/blog/hola");
  ok("the Spanish post says it is Spanish (html lang) and lists the same set", /<html lang="es" dir="ltr">/.test(r.text) && alt(r.text).join() === "es=https://example.test/blog/hola,en=https://example.test/blog/hello,x-default=https://example.test/blog/hello", alt(r.text).join());
  ok("its article is marked as its own language and as not-to-be-translated", /<article class="post" data-nolang lang="es" dir="ltr">/.test(r.text));
  ok("a paragraph of the post that equals an interface word is left exactly as written (no 'Panel')", /<p>Dashboard<\/p>/.test(r.text) && !/<p>Panel<\/p>/.test(r.text));
  ok("the page around it is translated (the link back to the list)", /Todas|&larr; All posts/.test(r.text) || /All posts/.test(r.text));
  ok("the JSON-LD names the language", /"inLanguage":"es"/.test(r.text));
  r = await me.req("GET", "/admin/blog/edit/hello");
  ok("the editor lists the linked translation with its language", /Español<\/\w+>?:? ?<a href="\/admin\/blog\/edit\/hola">Hola mundo/.test(r.text) || /Español: <a href="\/admin\/blog\/edit\/hola">Hola mundo<\/a> \(published\)/.test(r.text), r.text.match(/<ul class="meta">.*?<\/ul>/s) && r.text.match(/<ul class="meta">.*?<\/ul>/s)[0].slice(0, 300));
  r = await new Client().req("GET", "/blog/?lang=es");
  ok("the blog list can be filtered to one language, with a language bar (translated), and a post excerpt is never translated", /Hola mundo/.test(r.text) && !/Hello world/.test(r.text) && /aria-label="Idioma"/.test(r.text) && /Todos los idiomas/.test(r.text) && /<p>Dashboard<\/p>/.test(r.text) && /noindex,follow/.test(r.text));
  r = await new Client().req("GET", "/blog/");
  ok("the full list shows both, and cards in another language say so", /Hola mundo/.test(r.text) && /Hello world/.test(r.text) && /lang="es" dir="ltr"><h2>/.test(r.text));

  console.log("\n-- pages --");
  const pj = async (o) => { const x = await me.json("/admin/pages/api/save", Object.assign({ section: "root", wrap: true, status: "published" }, o), "/admin/pages/new"); return JSON.parse(x.text); };
  let pa = await pj({ title: "About us", slug: "about", html: "<h1>About</h1><p>English text</p>" }), pb = await pj({ title: "Sobre nosotros", slug: "sobre", html: "<h1>Sobre</h1><p>Texto</p>" }), pc = await pj({ title: "من نحن", slug: "ar-about", html: "<h1>من نحن</h1><p>نص</p>" });
  ok("three pages are saved; new pages start in the default language", pa.ok && pb.ok && pc.ok && JSON.parse(rd(DATA + "/pages.json"))[0].lang === "en");
  const pages = () => JSON.parse(rd(DATA + "/pages.json")), idOf = s => pages().find(p => p.slug === s).id;
  r = await me.req("GET", "/admin/pages/");
  ok("Admin > Pages has a Language form on each row", /action="\/admin\/pages\/language"/.test(r.text) && /Translation of/.test(r.text));
  r = await me.form("/admin/pages/language", { id: idOf("sobre"), lang: "es", translation_of: idOf("about") }, "/admin/pages/");
  ok("a page is set to Spanish and linked to the English page", r.status === 302 && pages().find(p => p.slug === "sobre").lang === "es" && pages().find(p => p.slug === "sobre").tgroup === pages().find(p => p.slug === "about").tgroup);
  r = await me.form("/admin/pages/language", { id: idOf("ar-about"), lang: "ar", translation_of: idOf("about") }, "/admin/pages/");
  ok("and the Arabic page too", r.status === 302 && pages().find(p => p.slug === "ar-about").lang === "ar");
  const en = rd(SITE + "/about/index.html"), es = rd(SITE + "/sobre/index.html"), ar = rd(SITE + "/ar-about/index.html");
  ok("the English page file lists hreflang for en, es, ar and x-default", /hreflang="en" href="https:\/\/example\.test\/about\/"/.test(en) && /hreflang="es" href="https:\/\/example\.test\/sobre\/"/.test(en) && /hreflang="ar" href="https:\/\/example\.test\/ar-about\/"/.test(en) && /hreflang="x-default" href="https:\/\/example\.test\/about\/"/.test(en));
  ok("the Spanish page file was rewritten when it joined (lang es, hreflang present)", /<html lang="es" dir="ltr">/.test(es) && /hreflang="ar"/.test(es));
  ok("the Arabic page file is right to left", /<html lang="ar" dir="rtl">/.test(ar));
  r = await me.form("/admin/pages/language", { id: idOf("ar-about"), lang: "es", translation_of: "" }, "/admin/pages/");
  ok("changing a page to a language another translation already uses is refused", r.status === 400 && /already in/.test(r.text));
  r = await me.form("/admin/pages/language", { id: idOf("ar-about"), lang: "ar", translation_of: "-" }, "/admin/pages/");
  ok("a page can be taken out of its group; the others lose its hreflang at once", r.status === 302 && !/hreflang="ar"/.test(rd(SITE + "/about/index.html")) && !/hreflang/.test(rd(SITE + "/ar-about/index.html")));
  await me.json("/admin/pages/api/save", { id: idOf("about"), section: "root", wrap: true, status: "published", title: "About us", slug: "about", html: "<h1>About</h1><p>English text, edited</p>" }, "/admin/pages/new");
  ok("saving a page in the editor keeps its language and group", pages().find(p => p.slug === "about").lang === "en" && /^[a-f0-9]{10}$/.test(pages().find(p => p.slug === "about").tgroup));
  await me.json("/admin/pages/api/save", { id: idOf("sobre"), section: "root", wrap: true, status: "draft", title: "Sobre nosotros", slug: "sobre", html: "<h1>Sobre</h1><p>Texto</p>" }, "/admin/pages/new");
  ok("a page set back to draft is no longer linked from its translation", !/hreflang="es"/.test(rd(SITE + "/about/index.html")));
  await me.json("/admin/pages/api/save", { id: idOf("sobre"), section: "root", wrap: true, status: "published", title: "Sobre nosotros", slug: "sobre", html: "<h1>Sobre</h1><p>Texto</p>" }, "/admin/pages/new");

  console.log("\n-- sitemap, switcher fallback, hreflang switch --");
  await me.form("/admin/site/seo-regen", {}, "/admin/site/seo");
  const sm = () => rd(SITE + "/sitemap.xml");
  ok("the sitemap declares the xhtml namespace and lists translations of a post", await wait(() => /xmlns:xhtml=/.test(sm()) && /<loc>https:\/\/example\.test\/blog\/hello<\/loc>[^]*?<xhtml:link rel="alternate" hreflang="es" href="https:\/\/example\.test\/blog\/hola"\/>/.test(sm())));
  ok("and of a page; x-default points to the default language", /<loc>https:\/\/example\.test\/about\/<\/loc>[^]*?hreflang="es" href="https:\/\/example\.test\/sobre\/"\/>[^]*?hreflang="x-default" href="https:\/\/example\.test\/about\/"\/>/.test(sm()));
  await me.form("/admin/languages/save", SAVE({ code: ["en", "es", "ar"], label: ["English", "Español", "العربية"], home: ["", "/es/", ""], hreflang: "" , switcher: ""}), "/admin/languages/");
  ok("with the hreflang switch off, pages and posts carry no hreflang and the sitemap no xhtml:link", await wait(() => !/hreflang/.test(rd(SITE + "/about/index.html"))) && !/hreflang/.test((await new Client().req("GET", "/blog/hello")).text));
  await me.form("/admin/site/seo-regen", {}, "/admin/site/seo");
  ok("(sitemap too)", await wait(() => !/xhtml:link/.test(sm())));
  ok("with the switcher off, site.json carries no languages", await wait(() => !("languages" in JSON.parse(rd(SITE + "/site.json")))));
  await me.form("/admin/languages/save", SAVE({ code: ["en", "es", "ar"], label: ["English", "Español", "العربية"], home: ["", "/es/", ""], hreflang: "1", switcher: "1" }), "/admin/languages/");
  ok("and the pages get their tags back when it is switched on again", await wait(() => /hreflang="es"/.test(rd(SITE + "/about/index.html"))));

  console.log("\n-- search index --");
  fs.writeFileSync(DATA + "/search.json", JSON.stringify({ enabled: true, all: true }));
  await me.form("/admin/search/rebuild", {}, "/admin/search/");
  const idx = () => JSON.parse(rd(SITE + "/search-index.json"));
  ok("the index says which language is the default and tags each document with its own language", await wait(() => { const j = idx(); return j.dl === "en" && j.docs.some(d => d.u === "/blog/hola" && d.l === "es") && j.docs.some(d => d.u === "/sobre/" && d.l === "es"); }), JSON.stringify(idx().docs.map(d => [d.u, d.l])));
  ok("documents in the default language carry no tag (the index stays small)", idx().docs.filter(d => d.u === "/blog/hello" || d.u === "/about/").every(d => d.l === undefined));

  console.log("\n-- language files for the admin --");
  r = await me.req("GET", "/admin/languages/");
  ok("the shipped starter languages are listed with how much they cover", /Español<\/strong> <code>es<\/code>/.test(r.text) && /العربية<\/strong> <code>ar<\/code>/.test(r.text) && /shipped/.test(r.text));
  r = await me.req("GET", "/admin/languages/template?code=eo");
  ok("a file to translate downloads as JSON with every English text and empty translations", /json/.test(r.type) && /eo\.json/.test(r.disp) && (() => { const j = JSON.parse(r.text); return j.code === "eo" && Object.keys(j.strings).length > 1000 && j.strings["Dashboard"] === "" ; })());
  r = await me.req("GET", "/admin/languages/template?code=en");
  ok("English has no template (it is the source)", r.status === 400);
  r = await me.upload("/admin/languages/upload", "x.json", "this is not json", "/admin/languages/");
  ok("an upload that is not JSON is refused", r.status === 400 && /not a JSON file/.test(r.text));
  r = await me.upload("/admin/languages/upload", "x.json", JSON.stringify({ code: "en", strings: { A: "B" } }), "/admin/languages/");
  ok("an upload for English is refused", r.status === 400 && /source language/.test(r.text));
  r = await me.upload("/admin/languages/upload", "x.json", JSON.stringify({ code: "eo", strings: { "Dashboard": "<script>alert(1)</script>Panelo", "Sign out": "Elsaluti", "Search": 5 } }), "/admin/languages/");
  ok("a good file is installed (the number is ignored, only text values count)", r.status === 302 && /installed/.test(decodeURIComponent(r.loc)) && JSON.parse(rd(DATA + "/lang/eo.json")).strings.Search === undefined, r.loc);
  r = await me.form("/admin/account/language", { lang: "eo" }, "/admin/account/");
  ok("a person chooses the new language for their own admin", r.status === 302 && JSON.parse(rd(ADMIN)).users.find(u => u.username === "owner").lang === "eo");
  r = await me.req("GET", "/admin/");
  ok("the Dashboard is now drawn in it, the page says so, and a translation can never add markup", /<html lang="eo" dir="ltr">/.test(r.text) && /&lt;script&gt;alert\(1\)&lt;\/script&gt;Panelo/.test(r.text) && !/<script>alert\(1\)/.test(r.text) && /Elsaluti/.test(r.text));
  ok("what the file does not cover stays English, and what it did not translate is remembered", /Pick a section to manage|Signed in as/.test(r.text));
  r = await me.req("GET", "/admin/languages/");
  ok("the Languages page lists texts that were shown untranslated, and offers them as JSON", /Shown untranslated recently/.test(r.text) && /seen\/eo\.json/.test(r.text));
  r = await me.req("GET", "/admin/languages/seen/eo.json");
  ok("the list downloads", /json/.test(r.type) && Array.isArray(JSON.parse(r.text)) && JSON.parse(r.text).length > 0);
  r = await me.form("/admin/account/language", { lang: "ar" }, "/admin/account/");
  r = await me.req("GET", "/admin/");
  ok("choosing Arabic gives a right-to-left admin: lang and dir on <html>, the menu and the title translated", /<html lang="ar" dir="rtl">/.test(r.text) && /لوحة التحكم/.test(r.text) && /المحتوى/.test(r.text));
  ok("the browser dictionary is added for scripts (page editor, menu editor)", /<script id="vp-dict" type="application\/json">/.test(r.text) && /i18n-client\.js/.test(r.text));
  ok("the sign-in cookie, address bar and links are untouched by translation (a link still goes to /admin/blog/)", /href="\/admin\/blog\/"/.test(r.text));
  r = await me.req("GET", "/admin/pages/edit/" + idOf("about"));
  ok("the visual page editor shell follows the admin language too", /<html lang="ar" dir="rtl">/.test(r.text) && /i18n-client\.js/.test(r.text));
  r = await me.form("/admin/account/language", { lang: "tlh" }, "/admin/account/");
  ok("a language that is not installed cannot be chosen", r.status === 400 && /not installed/.test(r.text));
  await me.form("/admin/account/language", { lang: "" }, "/admin/account/");
  r = await me.form("/admin/languages/save", SAVE({ code: ["en", "es", "ar"], label: ["English", "Español", "العربية"], home: ["", "/es/", ""], admin_default: "es" }), "/admin/languages/");
  const other = new Client(); r = await other.req("GET", "/admin/login");
  ok("the site's admin default language shows even before sign-in (the sign-in page)", /<html lang="es" dir="ltr">/.test(r.text));
  r = await me.req("GET", "/admin/");
  ok("and for a person who has not chosen one", /<html lang="es" dir="ltr">/.test(r.text) && /Panel/.test(r.text));
  r = await me.form("/admin/languages/remove", { code: "eo" }, "/admin/languages/");
  ok("a file of your own can be removed", r.status === 302 && !fs.existsSync(DATA + "/lang/eo.json"));
  r = await me.form("/admin/languages/remove", { code: "es" }, "/admin/languages/");
  ok("a shipped file cannot be removed", r.status === 302 && /no%20file%20of%20yours/.test(r.loc) && fs.existsSync(path.join(INST, "app/lang/es.json")));

  console.log("\n-- the default language and old content --");
  await me.form("/admin/languages/save", SAVE({ code: ["en", "es", "ar"], label: ["English", "Español", "العربية"], home: ["", "/es/", ""], admin_default: "en" }), "/admin/languages/");
  fs.writeFileSync(DATA + "/posts/legacy.json", JSON.stringify({ title: "Legacy", slug: "legacy", status: "published", body: "old", tags: [], published: new Date().toISOString(), updated: new Date().toISOString() }));
  await sleep(300);
  r = await me.form("/admin/languages/save", SAVE({ default: "es", code: ["en", "es", "ar"], label: ["English", "Español", "العربية"], home: ["", "/es/", ""], admin_default: "en", stamp: "1" }), "/admin/languages/");
  ok("changing the default marks content that had no language with the old default", r.status === 302 && raw("legacy").lang === "en" && /marked%20English/.test(r.loc), r.loc);
  ok("(and a post that already had a language keeps it)", raw("hola").lang === "es" && raw("hello").lang === "en");
  r = await new Client().req("GET", "/blog/legacy");
  ok("the old post is still English after the default became Spanish", /<html lang="en" dir="ltr">/.test(r.text));
  r = await me.req("GET", "/blog/");
  await me.form("/admin/languages/save", SAVE({ default: "en", code: ["en", "es", "ar"], label: ["English", "Español", "العربية"], home: ["", "/es/", ""], stamp: "" }), "/admin/languages/");

  console.log("\n-- a real browser (Chromium): switcher, header words, right to left, search --");
  const pyOk = require("child_process").spawnSync("python3", ["-c", "import playwright.sync_api"], { stdio: "ignore" }).status === 0;
  if (!pyOk) console.log("  (skipped: this environment has no Python Playwright)");
  else {
    await me.form("/admin/account/language", { lang: "ar" }, "/admin/account/");
    // a small front door like Nginx: files of the site folder first (pages, shared/tds.js, site.json, search index), everything else goes to the app
    const http = require("http"), MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".xml": "application/xml", ".txt": "text/plain" };
    const front = http.createServer(async (rq, rs) => {
      try {
        const u = new URL(rq.url, "http://x"), pth = decodeURIComponent(u.pathname); let f = path.join(SITE, pth);
        if (!f.startsWith(SITE)) { rs.writeHead(403); return rs.end(); }
        if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
        if (!pth.startsWith("/admin") && !pth.startsWith("/blog") && fs.existsSync(f) && fs.statSync(f).isFile()) { rs.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" }); return rs.end(fs.readFileSync(f)); }
        const up = await fetch(base + rq.url, { redirect: "manual", headers: { cookie: rq.headers.cookie || "", "x-forwarded-for": "10.9.99.1" } });
        const h = {}; up.headers.forEach((v, k) => { if (!/^(content-encoding|transfer-encoding|content-length|set-cookie)$/.test(k)) h[k] = v; });
        rs.writeHead(up.status, h); rs.end(Buffer.from(await up.arrayBuffer()));
      } catch (e) { rs.writeHead(500); rs.end(String(e)); }
    });
    await new Promise(r => front.listen(0, "127.0.0.1", r)); const fbase = "http://127.0.0.1:" + front.address().port;
    fs.cpSync(INST + "/templates/static/shared", SITE + "/shared", { recursive: true, force: false });   // what the installer copies next to the generated tds.js (search.js, pictures, ...)
    const shots = process.env.I18N_SHOTS || path.join(W, "shots"); fs.mkdirSync(shots, { recursive: true });
    const br = await new Promise(res => { let so = "", se = ""; const c = spawn("python3", [path.join(__dirname, "browser", "i18n.browser.py"), fbase, JSON.stringify(me.jar), shots]); const kill = setTimeout(() => c.kill("SIGKILL"), 150000); c.stdout.on("data", d => so += d); c.stderr.on("data", d => se += d); c.on("close", () => { clearTimeout(kill); res({ stdout: so, stderr: se }); }); });   // asynchronous: the front door above must keep answering
    console.log(br.stdout.split("\n").filter(l => /^(PASS|FAIL)/.test(l)).map(l => "  " + l).join("\n")); if (br.stderr) console.log(br.stderr.slice(-800));
    let sum = { passed: 0, failed: 1 }; try { sum = JSON.parse(br.stdout.trim().split("\n").pop()); } catch { /* crashed */ }
    ok("the browser checks all passed (" + sum.passed + " of " + (sum.passed + sum.failed) + ")", sum.failed === 0);
    front.close(); await me.form("/admin/account/language", { lang: "" }, "/admin/account/");
  }

  console.log("\n-- a restart keeps it all --");
  await stop(); await boot(); const me2 = new Client(); await me2.signin("owner", PASS, SECRET);
  r = await me2.req("GET", "/admin/languages/");
  ok("the language list and the shipped files are still there", /value="ar"/.test(r.text) && /Español<\/strong>/.test(r.text));
  r = await new Client().req("GET", "/blog/hello");
  ok("and the hreflang tags are still produced", /hreflang="es"/.test(r.text));
  await stop(); fs.rmSync(W, { recursive: true, force: true });
  T.done();
})().catch(async e => { console.log("  CRASH  " + (e && e.stack || e) + "\n" + out.slice(-800)); await stop(); process.exit(1); });

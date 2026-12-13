#!/usr/bin/env node
/* VibePress site renderer. Reads brand.json and builds the branded static files:
   theme CSS, header/footer script, home page and support page.   Usage: node render-site.js
   Folders (defaults): brand.json and templates/ and site/ next to the app folder. */
const fs = require("fs"), path = require("path");
const ROOT = process.env.VP_ROOT || path.resolve(__dirname, "..");
const BRAND_FILE = process.env.BRAND_FILE || path.join(ROOT, "brand.json"), TPL = process.env.TEMPLATES_DIR || path.join(ROOT, "templates"), SITE = process.env.SITE_DIR || path.join(ROOT, "site");
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let B; try { B = JSON.parse(fs.readFileSync(BRAND_FILE, "utf8")); } catch (e) { console.error("Cannot read " + BRAND_FILE + ": " + e.message); process.exit(1); }
const name = String(B.name || "VibePress"), tagline = String(B.tagline || ""), url = (process.env.SITE_URL || (B.domain ? "https://" + B.domain : "")).replace(/\/+$/, "");
const TH = (() => { try { return require("./themestore").active(B); } catch { return null; } })();   // the installed theme package named in brand.json ("themePackage"), or null
const read = f => (TH && f === "index.template.html" && TH.template ? TH.template : fs.readFileSync(path.join(TPL, f), "utf8")), write = (f, s) => { const p = path.join(SITE, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); console.log("wrote " + f); };
/* link: a path on this site, or an https address with no quotes, brackets or spaces, so it cannot break out of an attribute or a CSS url() */
const { hex, link, cleanNav, navFooter } = require("./brandcheck"), COLORS = ["red", "orange", "yellow", "green", "blue", "purple"];
const clean = (list, fb) => (Array.isArray(list) ? list : fb).filter(l => l && l.label && link.test(String(l.href || ""))).map(l => ({ label: esc(String(l.label).slice(0, 40)), href: l.href }));

/* 1. theme CSS: base + colour and font overrides */
const vars = ["bg", "card", "ink", "muted", "red", "orange", "yellow", "green", "blue", "purple", "line", "bar", "foot", "onaccent", "glow1", "glow2"].filter(k => (B.colors || {})[k] && hex.test(B.colors[k])).map(k => `--${k}:${B.colors[k]};`).join("")
  + ((B.colors || {}).scheme === "light" ? "--scheme:light;" : "");
const fam = /^[\w \-]+$/.test((B.font || {}).family || "") ? B.font.family : "Fredoka";
const imp = "import" in (B.font || {}) ? B.font.import : "https://fonts.googleapis.com/css2?family=Fredoka:wght@400;600;700&display=swap";
/* layout options (Admin > Layout): every value comes from a fixed list, so nothing a person types can reach the stylesheet */
const pick = (v, list, d) => (list.includes(v) ? v : d);
const BL = require("./brandcheck").LAYOUT;
const LAYOUT = (() => { const L = B.layout || {}; return {
  width: pick(L.width, BL.width, "standard"), cards: pick(L.cards, BL.cards, "grid"),
  shape: pick(L.shape, BL.shape, "circle"), header: pick(L.header, BL.header, "split"),
  menu: pick(L.menu, BL.menu, "pills"), menuMode: pick(L.menuMode, BL.menuMode, "auto"),
  sticky: L.sticky !== false, footer: pick(L.footer, BL.footer, "columns") }; })();
const WIDTHS = { narrow: "46rem", standard: "60rem", wide: "76rem", full: "100%" };
const layoutCss = `\n/* layout options from brand.json (the admin pages keep their own width) */\nbody:not([data-admin]) main{max-width:${WIDTHS[LAYOUT.width]}}\n` + (LAYOUT.shape === "circle" ? "" : {
  rounded: ".card .pic{border-radius:1rem}.sec-img{border-radius:1.2rem}\n",
  square: ".card .pic,.sec-img{border-radius:0}\n",
  banner: ".card .pic{width:100%;height:9rem;border-radius:1rem}.sec-img{width:100%;height:clamp(9rem,26vw,16rem);border-radius:1.2rem}\n" }[LAYOUT.shape]);
write("shared/tds.css", (link.test(imp || "") && /^https:/.test(imp) ? `@import url("${imp}");\n` : "") + read("shared/tds.base.css") + `\n:root{${vars}--font:"${fam}","Trebuchet MS",system-ui,sans-serif;}\n` + layoutCss);

/* 1a. the active theme package: its extra styling is its own file (shared/theme.css, loaded before the owner's custom CSS, public pages only), its pictures are published under /themes/<id>/ */
const themeCss = (TH && TH.css && !require("./brandcheck").cssErrors(TH.css, 60000)) ? TH.css : "";
if (themeCss) write("shared/theme.css", "/* Theme: " + TH.id + " " + TH.version + " (Admin > Themes) */\n" + themeCss + "\n"); else try { fs.rmSync(path.join(SITE, "shared", "theme.css"), { force: true }); } catch { /* nothing to remove */ }
try { require("./themestore").publish(TH, SITE); } catch (e) { console.error("Could not publish the theme's pictures: " + e.message); }

/* 1b. custom CSS (Admin > Theme): its own file, loaded by the header script on public pages only, so a mistake in it can never hide the admin screens */
const customCss = (typeof B.customCss === "string" && B.customCss.trim() && !require("./brandcheck").cssErrors(B.customCss)) ? B.customCss : "";
if (customCss) write("shared/custom.css", "/* Custom CSS from Admin > Theme */\n" + customCss + "\n"); else try { fs.rmSync(path.join(SITE, "shared", "custom.css"), { force: true }); } catch { /* nothing to remove */ }

/* 2. header and footer script */
const nav = cleanNav(B.nav, esc, [{ label: "Games", href: "/games/" }, { label: "Blog", href: "/blog/" }]);   // may carry children (drop-down menus); see brandcheck.js
const groups = ((B.footer || {}).groups || [{ title: "Explore", links: navFooter(nav) }]).map(g => ({ title: esc(String(g.title || "").slice(0, 30)), links: clean(g.links, []) })).filter(g => g.title && g.links.length);
const cta = (B.footer || {}).cta && link.test(B.footer.cta.href || "") ? { label: esc(String(B.footer.cta.label || "Support us").slice(0, 40)), href: B.footer.cta.href } : null;
const HEIGHTS = { small: 140, medium: 220, large: 320 };
const banner = B.banner && B.banner.enabled && link.test(B.banner.image || "")
  ? { image: B.banner.image, height: HEIGHTS[B.banner.height] || HEIGHTS.medium, overlay: B.banner.overlay !== false }
  : null;
const brandObj = { theme: themeCss ? "/shared/theme.css?v=" + require("crypto").createHash("sha256").update(themeCss).digest("hex").slice(0, 8) : "", custom: customCss ? "/shared/custom.css?v=" + require("crypto").createHash("sha256").update(customCss).digest("hex").slice(0, 8) : "", name: esc(name), logo: link.test(B.logo || "") ? B.logo : "/shared/img/logo.webp", tagline: esc(tagline), cta, banner, credit: B.credit !== false,
  layout: { header: LAYOUT.header, menu: LAYOUT.menu, menuMode: LAYOUT.menuMode, sticky: LAYOUT.sticky, footer: LAYOUT.footer } };
/* the words of the header, footer and search page in each of the site's languages (Admin > Languages); English needs none */
const I18N_JSON = (() => { try { const i = require("./i18n"); return JSON.stringify(i.publicStrings(i.siteCodes().filter(c => c !== "en")), null, 1).replace(/</g, "\\u003c"); } catch { return "{}"; } })();
const block = `// @@BRAND-START (replaced by render-site.js from brand.json)\nconst TDS_LINKS = ${JSON.stringify(nav, null, 2)};\nconst TDS_FOOTER_GROUPS = ${JSON.stringify(groups, null, 2)};\nconst TDS_BRAND = ${JSON.stringify(brandObj, null, 2)};\nconst TDS_I18N = ${I18N_JSON};\n// @@BRAND-END`;
const t = read("shared/tds.template.js"), a = t.indexOf("// @@BRAND-START"), z = t.indexOf("// @@BRAND-END");
if (a < 0 || z < 0) { console.error("tds.template.js is missing its brand markers"); process.exit(1); }
write("shared/tds.js", t.slice(0, a) + block + t.slice(z + "// @@BRAND-END".length));

/* 3. home page */
const SL = require("./sectionlist"), SECS = SL.list(B.sections);
let homeCards = (B.home || {}).cards || [];
if (Array.isArray(B.sections)) SECS.filter(x => x.home === true).forEach(x => { homeCards = SL.addCard(homeCards, x, SECS); });   // list shape: a section that wants a home card gets one even if brand.json was edited by hand (the old shape is left exactly as it is)
const cards = homeCards.filter(c => c && c.title && link.test(c.href || "")).map((c, i) =>
  `<li><a class="card" style="--c:var(--${COLORS.includes(c.color) ? c.color : COLORS[i % 6]})" href="${esc(c.href)}">${c.image && link.test(c.image) ? `<img class="pic" src="${esc(c.image)}" alt="" width="120" height="120">` : ""}<h2>${esc(c.title)}</h2><p>${esc(c.text || "")}</p></a></li>`).join("\n    ");
const len = Math.max(8, name.length), title = String((B.home || {}).title || name);
/* Admin > Home page: the owner may use an uploaded HTML page instead of the default one. It is kept in data/ and written here, so every re-render
   (a theme switch, a restore, an update, the container start) keeps it. If it cannot be used the default page is written and the reason is printed. */
const HOME = (() => { try { return require("./homefile").resolve(); } catch (e) { return { custom: false, reason: "the home page choice could not be read (" + e.message + ")" }; } })();
if (HOME.reason) console.error("Home page: " + HOME.reason + ". The default home page was written instead.");
write("index.html", HOME.custom ? HOME.html : read("index.template.html").replace(/{{TITLE}}/g, esc(title)).replace(/{{NAME}}/g, esc(name)).replace(/{{DESC}}/g, esc(String((B.home || {}).description || tagline))).replace(/{{TAGLINE}}/g, esc(tagline))
  .replace(/{{URL}}/g, esc(url)).replace("{{CARDS}}", cards).replace("{{GRIDCLASS}}", LAYOUT.cards === "grid" ? "grid" : "grid lay-" + LAYOUT.cards).replace("{{FS_VW}}", (128 / len).toFixed(1)).replace("{{FS_CQI}}", (142 / len).toFixed(1)).replace("{{WS}}", name.length > 24 ? "normal" : "nowrap"));
try { const P = require("./homefile").publish(SITE, !!HOME.custom); if (P.skipped.length) console.error("Home page: " + P.skipped.length + " file(s) of the uploaded zip were not published because the site already uses that name (" + P.skipped.slice(0, 3).join(", ") + (P.skipped.length > 3 ? ", ..." : "") + ")."); }
catch (e) { console.error("Home page: the zip's files could not be published (" + e.message + ")."); }

/* 4. support page (only when "support" is set in brand.json) */
const S = B.support;
if (S && typeof S === "object") {
  const quick = (S.buttons || []).filter(b => b && b.label && /^https:\/\/\S+$/.test(b.url || "")).map((b, i) =>
    `<a class="big" style="background:var(--${COLORS.includes(b.color) ? b.color : COLORS[(i + 2) % 6]});--c:var(--${COLORS.includes(b.accent) ? b.accent : "orange"})" href="${esc(b.url)}" target="_blank" rel="noopener">${esc(b.label)}<small>${esc(b.sub || "")}</small><span class="vh"> (opens in a new tab)</span></a>`).join("\n    ");
  const crypto = (S.crypto || []).filter(c => c && c.coin && /^[\w:.\-]{10,120}$/.test(c.address || "")).map((c, i) =>
    `<li><div class="card" style="--c:var(--${COLORS[(i + 4) % 6]})"><h3>${esc(c.coin)}</h3><p class="net">${esc(c.network || "")}</p><div class="qr" data-qr="${esc(c.address)}"></div><code>${esc(c.address)}</code><button type="button" class="btn copy" data-copy="${esc(c.address)}">Copy address</button></div></li>`).join("");
  write("support/index.html", read("support.template.html").replace(/{{DESC}}/g, esc(S.description || "Ways to support " + name + ".")).replace(/{{HEADING}}/g, esc(S.heading || "Support " + name)).replace("{{IMAGE}}", link.test(S.image || "") ? `<img class="sec-img" src="${esc(S.image)}" alt="" width="140" height="140">\n  ` : "").replace(/{{NAME}}/g, esc(name)).replace(/{{URL}}/g, esc(url)).replace("{{INTRO}}", esc(S.intro || "If something made your day, a tip helps keep it going. Thank you!"))
    .replace("{{QUICK}}", quick ? `<div class="quick">\n    ${quick}\n  </div>` : "").replace("{{CRYPTO}}", crypto ? `<h2 class="bubble" style="font-size:2rem;margin:0 0 .3rem">Crypto</h2>\n  <p style="color:var(--muted)">Scan the code or copy the address. Send each coin only on its own network, since an address from one network cannot receive another.</p>\n  <ul class="grid">${crypto}</ul>` : ""));
}
/* 4b. 404 page: static template by default; a brand can set its own headline, text, picture and buttons ("notFound" in brand.json) */
const NF = B.notFound;
if (NF && typeof NF === "object") {
  const h = read("static/404.html");                          // always start from the shipped template, so a re-render is repeatable
  const nbtn = (Array.isArray(NF.buttons) ? NF.buttons : []).filter(b => b && b.label && link.test(String(b.href || ""))).slice(0, 6)
    .map((b, i) => `<a class="btn" style="--c:var(--${COLORS.includes(b.color) ? b.color : COLORS[i % 6]})" href="${esc(b.href)}">${esc(String(b.label).slice(0, 40))}</a>`).join(" ");
  const img = link.test(String(NF.image || "")) ? NF.image : (link.test(B.logo || "") ? B.logo : "/shared/img/logo.webp");
  const body = `<img class="sec-img" src="${esc(img)}" alt="" width="140" height="140" style="margin:1rem auto">\n  <h1 class="bubble" style="font-size:clamp(2.4rem,9vw,4.5rem);margin:.3rem 0">${esc(String(NF.title || "Page not found").slice(0, 80))}</h1>\n  <p style="color:var(--muted);font-size:1.2rem">${esc(String(NF.text || "We could not find that page. Try the menu above, or head home.").slice(0, 200))}</p>\n  <p>${nbtn || `<a class="btn" style="--c:var(--purple)" href="/">Go to the home page</a>`}</p>`;
  const n = h.replace(/(<img class="sec-img"[\s\S]*?<\/p>\s*<p>[\s\S]*?<\/p>)/, () => body);
  write("404.html", n);
}
/* 5. give the stylesheet and script a version in the pages made here, so a browser or a CDN holding an old copy fetches the new one */
const V = require("crypto").createHash("sha256").update(fs.readFileSync(path.join(SITE, "shared/tds.css"))).update(fs.readFileSync(path.join(SITE, "shared/tds.js"))).digest("hex").slice(0, 8);
for (const f of ["index.html", "support/index.html", "404.html"]) {
  const file = path.join(SITE, f);
  if (fs.existsSync(file)) fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/(\/shared\/tds\.(?:css|js))(?:\?v=[0-9a-f]{8})?(["'])/g, "$1?v=" + V + "$2"));
}
console.log("Done. Hard-refresh your browser to see changes.");

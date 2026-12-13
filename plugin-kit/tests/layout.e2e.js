#!/usr/bin/env node
// Real-Chromium check of the Layout options and the Admin > Sections forms. Builds sites with the real render-site.js / build-index.js,
// loads them in a browser and measures what is actually drawn.   node plugin-kit/tests/layout.e2e.js
// Skips cleanly without Python Playwright.
const fs = require("fs"), path = require("path"), { spawnSync, execFileSync } = require("child_process");
const { load, makeCounter } = require("./harness");
const T = makeCounter(), ok = T.ok;
if (spawnSync("python3", ["-c", "import playwright.sync_api"], { stdio: "ignore" }).status !== 0) { console.log("Skipped: no Python Playwright here.\n0 passed, 0 failed.\n"); process.exit(0); }
const H = load(), ROOT = path.join(__dirname, "..", ".."), APP = path.join(ROOT, "app"), OUT = path.join(process.env.VP_SHOTS || H.tmp);
process.env.UPLOAD_DIR = path.join(H.tmp, "uploads");
const example = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "brand.example.json"), "utf8"));
const FIX = path.join(__dirname, "fixtures");
/* one site per scenario: brand.json -> render-site.js -> build-index.js, so the pages are exactly what a server would hold */
const build = (name, layout, extra = {}) => {
  const dir = path.join(H.tmp, "s-" + name), site = path.join(dir, "site"); fs.mkdirSync(site, { recursive: true });
  fs.cpSync(path.join(ROOT, "templates", "static"), site, { recursive: true });
  for (const [d, n] of [["games", 3], ["other", 2], ["tools", 2]]) for (let i = 1; i <= n; i++) { fs.mkdirSync(path.join(site, d, "p" + i), { recursive: true }); fs.writeFileSync(path.join(site, d, "p" + i, "index.html"), `<title>${d} ${i}</title><meta name="description" content="A short description of ${d} ${i}.">`); }
  fs.copyFileSync(path.join(FIX, "tiny.png"), path.join(site, "uploads-pic.png"));
  const b = JSON.parse(JSON.stringify(example)); b.name = "Test Site"; b.domain = "test.local"; if (layout) b.layout = layout; Object.assign(b, extra);
  fs.writeFileSync(path.join(dir, "brand.json"), JSON.stringify(b));
  const env = Object.assign({}, process.env, { BRAND_FILE: path.join(dir, "brand.json"), SITE_DIR: site, TEMPLATES_DIR: path.join(ROOT, "templates"), SITE_URL: "http://test.local" });
  execFileSync(process.execPath, [path.join(APP, "render-site.js")], { env, stdio: "ignore" });
  execFileSync(process.execPath, [path.join(site, "scripts", "build-index.js"), site], { env, stdio: "ignore" });
  fs.writeFileSync(path.join(site, "site.json"), JSON.stringify({ name: "Test Site", social: [], legal: [] }));
  fs.writeFileSync(path.join(site, "admin-like.html"), `<!DOCTYPE html><html><head><link rel="stylesheet" href="/shared/tds.css"></head><body data-admin><main><p>admin page</p></main></body></html>`);
  return site;
};
const SC = {
  base: build("base", null),
  centered: build("centered", { header: "centered", menu: "underline", sticky: false, footer: "centered" }),
  always: build("always", { menuMode: "always", menu: "solid", header: "left" }),
  never: build("never", { menuMode: "never", menu: "plain", footer: "minimal" }),
  narrow: build("narrow", { width: "narrow", cards: "list", shape: "banner" }),
  full: build("full", { width: "full", cards: "compact", shape: "rounded" }),
  banner: build("banner", { cards: "grid", shape: "banner" }),
  large: build("large", { cards: "large", shape: "square" }),
  ownlayout: build("ownlayout", { cards: "grid" }, { sections: Object.assign({}, example.sections, { games: Object.assign({}, example.sections.games, { layout: "list" }) }) })
};
// the Admin > Sections page, rendered by the real module
const doc = b => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title></head><body><main>${b}</main></body></html>`;
const sectionsMod = require(path.join(APP, "sections.js"))({ page: (t, b) => doc(b), h1: t => `<h1>${t}</h1>`, esc: s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])), hidden: () => '<input type="hidden" name="_csrf" value="TOKEN123">', verifyCsrf: (q, s, n) => n() });
(async () => {
  const adminHtml = (await H.call(sectionsMod.admin, "GET", "/", {})).body; fs.writeFileSync(path.join(H.tmp, "sections.html"), adminHtml);
  fs.writeFileSync(path.join(H.tmp, "scenarios.json"), JSON.stringify({ sites: SC, shots: OUT, sections: path.join(H.tmp, "sections.html"), png: path.join(FIX, "tiny.png") }));
  const py = String.raw`
import json, sys, os, mimetypes
import playwright.sync_api as p
cfg = json.load(open(sys.argv[1])); res = {}; seen = []
MIME = {".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webp": "image/webp", ".png": "image/png"}
with p.sync_playwright() as pw:
    b = pw.chromium.launch()
    def open_site(name, w=1200, h=900, path="/", shot=None):
        site = cfg["sites"][name]; ctx = b.new_context(viewport={"width": w, "height": h}); pg = ctx.new_page()
        def handler(route):
            u = route.request.url.split("test.local", 1)[1].split("?")[0]; f = os.path.join(site, u.lstrip("/"))
            if os.path.isdir(f): f = os.path.join(f, "index.html")
            if not os.path.isfile(f): return route.fulfill(status=404, body="nf")
            route.fulfill(status=200, content_type=MIME.get(os.path.splitext(f)[1], "application/octet-stream"), body=open(f, "rb").read())
        pg.route("http://test.local/**", handler); pg.goto("http://test.local" + path); pg.wait_for_timeout(500)
        if shot: pg.screenshot(path=os.path.join(cfg["shots"], shot + ".png"), full_page=True)
        return pg
    q = lambda pg, js: pg.evaluate(js)
    # ---- original look: nothing changed ----
    pg = open_site("base", shot="base-desktop")
    res["base_header_cls"] = q(pg, "document.querySelector('.tds-header').className")
    res["base_footer_cls"] = q(pg, "document.querySelector('.tds-footer').className")
    res["base_grid_cls"] = q(pg, "document.querySelector('#home-cards').className")
    res["base_main_w"] = q(pg, "document.querySelector('main').getBoundingClientRect().width")
    res["base_sticky"] = q(pg, "getComputedStyle(document.querySelector('.tds-header')).position")
    res["base_menu_btn"] = q(pg, "getComputedStyle(document.querySelector('.tds-menu')).display")
    res["base_pills"] = q(pg, "getComputedStyle(document.querySelector('.tds-nav a')).borderTopWidth")
    res["base_cols"] = q(pg, "new Set([...document.querySelectorAll('#home-cards .card')].map(c => Math.round(c.getBoundingClientRect().left))).size")
    # ---- centered header + underline menu + static header + centered footer ----
    pg = open_site("centered", shot="centered-desktop")
    res["c_cls"] = q(pg, "document.querySelector('.tds-header').className")
    res["c_pos"] = q(pg, "getComputedStyle(document.querySelector('.tds-header')).position")
    res["c_back_center"] = q(pg, "(() => { const r = document.querySelector('.tds-back').getBoundingClientRect(); return Math.abs((r.left + r.width / 2) - innerWidth / 2) })()")
    res["c_nav_center"] = q(pg, "(() => { const r = document.querySelector('.tds-nav').getBoundingClientRect(); return Math.abs((r.left + r.width / 2) - innerWidth / 2) })()")
    res["c_nav_below"] = q(pg, "document.querySelector('.tds-nav').getBoundingClientRect().top >= document.querySelector('.tds-back').getBoundingClientRect().bottom - 1")
    res["c_underline"] = q(pg, "(() => { const s = getComputedStyle(document.querySelector('.tds-nav a')); return [s.borderTopWidth, s.borderBottomWidth] })()")
    res["c_footer_align"] = q(pg, "getComputedStyle(document.querySelector('.tds-foot-top')).textAlign")
    pg.evaluate("window.scrollTo(0, 400)"); pg.wait_for_timeout(100)
    res["c_scrolled_away"] = q(pg, "document.querySelector('.tds-header').getBoundingClientRect().bottom <= 0")
    pg = open_site("base"); pg.evaluate("window.scrollTo(0, 400)"); pg.wait_for_timeout(100)
    res["base_stays"] = q(pg, "document.querySelector('.tds-header').getBoundingClientRect().top === 0")
    # ---- menu always collapsed, even on a wide screen ----
    pg = open_site("always", shot="always-desktop")
    res["a_btn"] = q(pg, "getComputedStyle(document.querySelector('.tds-menu')).display")
    res["a_nav_hidden"] = q(pg, "getComputedStyle(document.querySelector('#tds-nav')).display")
    pg.click(".tds-menu"); pg.wait_for_timeout(150)
    res["a_nav_open"] = q(pg, "getComputedStyle(document.querySelector('#tds-nav')).display")
    res["a_solid_bg"] = q(pg, "getComputedStyle(document.querySelector('.tds-nav a')).backgroundColor")
    pg.keyboard.press("Escape"); pg.wait_for_timeout(100)
    res["a_closed_again"] = q(pg, "getComputedStyle(document.querySelector('#tds-nav')).display")
    # ---- menu never collapses, even on a phone; minimal footer ----
    pg = open_site("never", w=390, h=800, shot="never-phone")
    res["n_btn"] = q(pg, "getComputedStyle(document.querySelector('.tds-menu')).display")
    res["n_links_visible"] = q(pg, "[...document.querySelectorAll('#tds-nav a')].every(a => a.getBoundingClientRect().width > 0 && a.getBoundingClientRect().right <= innerWidth + 1)")
    res["n_foot_top"] = q(pg, "getComputedStyle(document.querySelector('.tds-foot-top')).display")
    res["n_no_sideways"] = q(pg, "document.documentElement.scrollWidth <= innerWidth + 1")
    pg = open_site("base", w=390, h=800)
    res["base_phone_btn"] = q(pg, "getComputedStyle(document.querySelector('.tds-menu')).display")
    res["base_phone_nav"] = q(pg, "getComputedStyle(document.querySelector('#tds-nav')).display")
    # ---- widths ----
    pg = open_site("narrow", w=1400, shot="narrow-desktop"); res["narrow_w"] = q(pg, "document.querySelector('main').getBoundingClientRect().width")
    pg = open_site("full", w=1400, shot="full-desktop"); res["full_w"] = q(pg, "document.querySelector('main').getBoundingClientRect().width")
    pg = open_site("narrow", w=1400, path="/admin-like.html"); res["admin_w_unchanged"] = q(pg, "document.querySelector('main').getBoundingClientRect().width")
    # ---- card layouts ----
    pg = open_site("narrow", w=1400)
    res["list_cls"] = q(pg, "document.querySelector('#home-cards').className")
    res["list_cols"] = q(pg, "new Set([...document.querySelectorAll('#home-cards .card')].map(c => Math.round(c.getBoundingClientRect().left))).size")
    res["list_card_w"] = q(pg, "document.querySelector('#home-cards .card').getBoundingClientRect().width")
    pg = open_site("banner", w=1400, shot="banner-desktop")
    res["banner_pic_w"] = q(pg, "(() => { const c = document.querySelector('#home-cards .card'), i = c.querySelector('.pic'); return [i.getBoundingClientRect().width, c.getBoundingClientRect().width] })()")
    pg = open_site("full", w=1400); res["compact_cols"] = q(pg, "new Set([...document.querySelectorAll('#home-cards .card')].map(c => Math.round(c.getBoundingClientRect().left))).size")
    res["compact_card_w"] = q(pg, "document.querySelector('#home-cards .card').getBoundingClientRect().width")
    res["rounded_radius"] = q(pg, "getComputedStyle(document.querySelector('#home-cards .pic')).borderRadius")
    pg = open_site("large", w=1400, shot="large-desktop"); res["large_card_w"] = q(pg, "document.querySelector('#home-cards .card').getBoundingClientRect().width")
    res["square_radius"] = q(pg, "getComputedStyle(document.querySelector('#home-cards .pic')).borderRadius")
    res["base_card_w"] = None
    pg = open_site("base", w=1400); res["base_card_w"] = q(pg, "document.querySelector('#home-cards .card').getBoundingClientRect().width")
    res["circle_radius"] = q(pg, "getComputedStyle(document.querySelector('#home-cards .pic')).borderRadius")
    res["pic_fit"] = q(pg, "getComputedStyle(document.querySelector('#home-cards .pic')).objectFit")
    # ---- section pages (layout comes from projects.json) ----
    pg = open_site("ownlayout", w=1200, path="/games/", shot="section-own-list")
    res["sec_own_cls"] = q(pg, "document.querySelector('#projects').className"); res["sec_own_n"] = q(pg, "document.querySelectorAll('#projects .card').length")
    pg = open_site("ownlayout", w=1200, path="/tools/"); res["sec_global_cls"] = q(pg, "document.querySelector('#projects').className")
    pg = open_site("narrow", w=1200, path="/tools/"); res["sec_inherit_cls"] = q(pg, "document.querySelector('#projects').className")
    res["sec_banner_img"] = q(pg, "(() => { const i = document.querySelector('.sec-img'); return i ? [i.getBoundingClientRect().width, document.querySelector('main').getBoundingClientRect().width] : null })()")
    # ---- Admin > Sections forms ----
    ctx = b.new_context(viewport={"width": 1000, "height": 900}); pg = ctx.new_page()
    html = open(cfg["sections"], encoding="utf8").read()
    def h2(route):
        r = route.request
        if r.url.endswith("/sections"): return route.fulfill(status=200, content_type="text/html", body=html)
        if r.method != "POST": return route.fulfill(status=200, content_type="application/javascript", body="")
        seen.append({"url": r.url, "ct": r.headers.get("content-type", ""), "body": r.post_data_buffer.decode("latin1") if r.post_data_buffer else ""})
        route.fulfill(status=200, content_type="text/html", body="<html><body>saved</body></html>")
    pg.route("http://test.local/**", h2); pg.goto("http://test.local/sections")
    res["sec_nested"] = pg.evaluate("document.querySelectorAll('form form').length")
    res["sec_forms"] = pg.evaluate("[...document.querySelectorAll('form[action=\"/admin/sections/save\"]')].map(f => [f.getAttribute('action'), f.enctype, f.querySelectorAll('[name=_csrf]').length, f.querySelectorAll('input[type=file]').length, f.querySelector('[name=key]').value])")
    res["sec_other_forms"] = pg.evaluate("[...document.querySelectorAll('form:not([action=\"/admin/sections/save\"])')].map(f => [f.getAttribute('action'), f.querySelectorAll('[name=_csrf]').length, f.querySelectorAll('input[type=file]').length])")
    pg.set_input_files("#cat-tools input[type=file]", {"name": "a.png", "mimeType": "image/png", "buffer": open(cfg["png"], "rb").read()})
    pg.fill("#cat-tools input[name=title]", "Gadgets")
    pg.click("#cat-tools button:text-is('Save Tools')")
    for _ in range(50):
        if seen: break
        pg.wait_for_timeout(100)
    pg.wait_for_timeout(300); res["sec_requests"] = seen
    pg.screenshot(path=os.path.join(cfg["shots"], "admin-sections.png"), full_page=True)
    b.close()
print(json.dumps(res))`;
  const r = spawnSync("python3", ["-c", py, path.join(H.tmp, "scenarios.json")], { encoding: "utf8", timeout: 240000 });
  let o = {}; try { o = JSON.parse(r.stdout.trim().split("\n").pop()); } catch { /* reported below */ }
  ok("the browser ran every scenario", !!o.base_header_cls, r.stdout.slice(-300) + r.stderr.slice(-600));
  const near = (a, b, d = 3) => Math.abs(a - b) <= d;
  console.log("\n-- the original look is untouched --");
  ok("original header/footer carry no extra classes", o.base_header_cls === "tds-header" && o.base_footer_cls === "tds-footer", o.base_header_cls + " | " + o.base_footer_cls);
  ok("original header is sticky, menu is pills, no Menu button on a wide screen", o.base_sticky === "sticky" && o.base_pills === "2px" && o.base_menu_btn === "none");
  ok("original home grid is the multi-column card grid at 1200px, main is 60rem (960px) wide", o.base_grid_cls === "grid" && o.base_cols >= 3 && near(o.base_main_w, 960 - 0, 2), JSON.stringify([o.base_grid_cls, o.base_cols, o.base_main_w]));
  ok("on a phone the original shows the Menu button and hides the links", o.base_phone_btn !== "none" && o.base_phone_nav === "none");
  console.log("\n-- header, menu and footer options --");
  ok("centered header: classes applied, site name and menu both centered, menu on its own line below", /hd-centered/.test(o.c_cls) && /mn-underline/.test(o.c_cls) && o.c_back_center < 4 && o.c_nav_center < 4 && o.c_nav_below === true, JSON.stringify([o.c_cls, o.c_back_center, o.c_nav_center, o.c_nav_below]));
  ok("underline menu: no box border, a 3px line underneath", o.c_underline[0] === "0px" && o.c_underline[1] === "3px", JSON.stringify(o.c_underline));
  ok("'keep the header at the top' off: it scrolls away; on (the original): it stays", o.c_pos === "relative" && o.c_scrolled_away === true && o.base_stays === true, JSON.stringify([o.c_pos, o.c_scrolled_away, o.base_stays]));
  ok("centered footer is centered", o.c_footer_align === "center");
  ok("always-a-Menu-button: the button shows at 1200px, the links are hidden until pressed, and Escape closes them", o.a_btn !== "none" && o.a_nav_hidden === "none" && o.a_nav_open === "block" && o.a_closed_again === "none", JSON.stringify([o.a_btn, o.a_nav_hidden, o.a_nav_open, o.a_closed_again]));
  ok("solid menu buttons are filled", o.a_solid_bg !== "rgba(0, 0, 0, 0)", o.a_solid_bg);
  ok("never-collapse: no Menu button on a phone, every link visible inside the screen, no sideways scrolling", o.n_btn === "none" && o.n_links_visible === true && o.n_no_sideways === true, JSON.stringify([o.n_btn, o.n_links_visible, o.n_no_sideways]));
  ok("minimal footer hides the columns block", o.n_foot_top === "none");
  console.log("\n-- widths --");
  ok("narrow is 46rem (736px) on a 1400px screen; full fills it", near(o.narrow_w, 736, 2) && o.full_w > 1300, JSON.stringify([o.narrow_w, o.full_w]));
  ok("admin pages ignore the width setting (still 60rem)", near(o.admin_w_unchanged, 960, 2), o.admin_w_unchanged);
  console.log("\n-- cards and pictures --");
  ok("list layout: class applied, one card per row, each as wide as the content", /lay-list/.test(o.list_cls) && o.list_cols === 1 && o.list_card_w > 600, JSON.stringify([o.list_cls, o.list_cols, o.list_card_w]));
  ok("banner pictures span the width of their card (in a list the picture stays a small thumbnail instead)", o.banner_pic_w[0] > 200 && near(o.banner_pic_w[0], o.banner_pic_w[1], 50), JSON.stringify(o.banner_pic_w));
  ok("compact tiles are smaller and packed into more columns than the original grid", o.compact_card_w < o.base_card_w && o.compact_cols > o.base_cols, JSON.stringify([o.compact_card_w, o.base_card_w, o.compact_cols, o.base_cols]));
  ok("large cards are wider than the original", o.large_card_w > o.base_card_w, JSON.stringify([o.large_card_w, o.base_card_w]));
  ok("picture shapes: circle (original) 50%, rounded 1rem, square 0", /50%|60px/.test(o.circle_radius) && o.rounded_radius === "16px" && /^0/.test(o.square_radius), JSON.stringify([o.circle_radius, o.rounded_radius, o.square_radius]));
  ok("pictures are cropped to fit instead of stretched (object-fit: cover)", o.pic_fit === "cover", o.pic_fit);
  console.log("\n-- section pages --");
  ok("a section with its own layout (Games = list) uses it; one without follows the site-wide choice", /lay-list/.test(o.sec_own_cls) && o.sec_own_n === 3 && o.sec_global_cls === "grid" && /lay-list/.test(o.sec_inherit_cls), JSON.stringify([o.sec_own_cls, o.sec_own_n, o.sec_global_cls, o.sec_inherit_cls]));
  ok("with banner pictures the section picture spans the page width", o.sec_banner_img && o.sec_banner_img[0] > 600 && near(o.sec_banner_img[0], o.sec_banner_img[1] - 40, 45), JSON.stringify(o.sec_banner_img));
  console.log("\n-- Admin > Sections forms (what each button really submits) --");
  ok("no form is nested inside another", o.sec_nested === 0);
  ok("five separate multipart Save forms (three sections, Apps, Blog), each with one CSRF token, one file input and its own category key", o.sec_forms && o.sec_forms.length === 5 && o.sec_forms.every(f => f[0] === "/admin/sections/save" && f[1] === "multipart/form-data" && f[2] === 1 && f[3] === 1) && JSON.stringify(o.sec_forms.map(f => f[4])) === JSON.stringify(["games", "other", "tools", "apps", "blog"]), JSON.stringify(o.sec_forms));
  const q = (o.sec_requests || [])[0] || {}, qb = String(q.body || "");
  ok("the add form and every Up and Down button are their own forms with one token each (only Add has a file input)", (o.sec_other_forms || []).length >= 5 && o.sec_other_forms.every(f => f[1] === 1 && (f[0] === "/admin/sections/add" ? f[2] === 1 : f[2] === 0)) && o.sec_other_forms.some(f => f[0] === "/admin/sections/add") && o.sec_other_forms.some(f => f[0] === "/admin/sections/move"), JSON.stringify(o.sec_other_forms));
  ok("pressing Save Tools sends exactly one request, to /admin/sections/save", (o.sec_requests || []).length === 1 && /\/admin\/sections\/save$/.test(q.url || ""), JSON.stringify(o.sec_requests).slice(0, 200));
  ok("...carrying key=tools only, the new name, the picture and a single token", /name="key"\r\n\r\ntools/.test(qb) && !/\r\n\r\ngames\r\n/.test(qb) && /name="title"\r\n\r\nGadgets/.test(qb) && /filename="a\.png"/.test(qb) && (qb.match(/name="_csrf"/g) || []).length === 1, qb.slice(0, 300));
  if (process.env.VP_SHOTS) console.log("\nScreenshots in " + OUT);
  const code = T.done(); H.cleanup(); process.exit(code);
})().catch(e => { console.log("CRASH " + e.stack); process.exit(1); });

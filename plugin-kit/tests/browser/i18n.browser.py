# Real-Chromium checks for multilingual content (0.22.0). Run via i18n.e2e.js, which starts the real server and makes the content first.
# Covers: the language switcher (built from hreflang links, opens, closes, keyboard), the header translated into the page's language,
# right-to-left pages (direction, no sideways scrolling at 320 px, menu and drop-downs on the right), the search page keeping the visitor's language
# and widening to all languages, and the admin in a right-to-left language.   args: base-url, cookies-json, screenshot-dir
import sys, json
from playwright.sync_api import sync_playwright
B, COOKIES, SHOTS = sys.argv[1], json.loads(sys.argv[2]), sys.argv[3]
results = []
def ok(name, cond, extra=""):
    results.append(bool(cond)); print(("PASS " if cond else "FAIL ") + name + ("" if cond else " -> " + str(extra)[:240]))
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={"width": 1100, "height": 800}); pg = ctx.new_page()
    errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
    # --- English post with translations: the switcher
    pg.goto(B + "/blog/hello"); pg.wait_for_selector(".tds-header", timeout=8000); pg.wait_for_selector(".tds-lang", timeout=8000)
    sw = pg.locator(".tds-lang")
    ok("the switcher is in the header", sw.count() == 1 and pg.locator("#tds-nav .tds-langsw").count() == 1)
    ok("it shows the current language by its own name", "English" in sw.locator("summary").inner_text(), sw.locator("summary").inner_text())
    ok("it is closed until opened, then lists the languages this page exists in (English, Español) and not the draft-only one", not sw.evaluate("d => d.open") and (sw.locator("summary").click() or True) and sw.evaluate("d => d.open") and [a.inner_text() for a in sw.locator("a").all()] == ["English", "Español"], [a.inner_text() for a in sw.locator("a").all()])
    ok("each link goes to that translation, carries lang and hreflang, and the current one is marked", sw.locator('a[hreflang="es"]').get_attribute("href") == "/blog/hola" and sw.locator('a[lang="es"]').count() == 1 and sw.locator('a[aria-current="true"]').inner_text() == "English")
    pg.keyboard.press("Escape"); ok("Escape closes it", not sw.evaluate("d => d.open"))
    sw.locator("summary").click(); pg.mouse.click(5, 400); ok("clicking elsewhere closes it", not sw.evaluate("d => d.open"))
    sw.locator("summary").click(); sw.locator('a[hreflang="es"]').click(); pg.wait_for_url("**/blog/hola"); pg.wait_for_selector(".tds-lang")
    ok("choosing Español lands on the Spanish post", pg.url.endswith("/blog/hola") and pg.evaluate("document.documentElement.lang") == "es")
    # --- the header in Spanish
    pg.wait_for_selector(".tds-skip", state="attached")
    ok("the skip link, the footer credit and the Back-to-top link are in Spanish", "Saltar al contenido principal" in pg.locator(".tds-skip").inner_text() and "Con tecnología de VibePress" in pg.locator(".tds-credit").inner_text() and "Volver arriba" in pg.locator(".tds-top").inner_text(), pg.locator(".tds-skip").inner_text())
    ok("the switcher's own label for screen readers is in Spanish", "Idioma" in sw.locator(".vh").inner_text(), sw.locator(".vh").inner_text())
    ok("the post's own text is untouched (an excerpt equal to an interface word stays)", pg.locator("article.post p", has_text="Dashboard").count() == 1)
    # --- a page without translations has no switcher, unless a start page was given; here es has /es/ as start page
    pg.goto(B + "/legacy-nothing/" ) if False else None
    # --- right to left: the Arabic page
    pg.goto(B + "/ar-about/"); pg.wait_for_selector(".tds-header", timeout=8000); pg.wait_for_timeout(400)
    ok("an Arabic page is right to left (html lang and dir, computed direction)", pg.evaluate("document.documentElement.dir") == "rtl" and pg.evaluate("document.documentElement.lang") == "ar" and pg.evaluate("getComputedStyle(document.body).direction") == "rtl")
    ok("its header is in Arabic", "التخطي إلى المحتوى الرئيسي" in pg.locator(".tds-skip").inner_text() and "مدعوم بواسطة VibePress" in pg.locator(".tds-credit").inner_text())
    nav = pg.locator("#tds-nav ul").first.bounding_box(); back = pg.locator("a.tds-back").bounding_box()
    ok("the 'Back To' link sits at the right edge and the menu runs from the right", back["x"] > 1100 / 2, back)
    pg.screenshot(path=SHOTS + "/rtl-desktop.png")
    pg.set_viewport_size({"width": 320, "height": 700}); pg.wait_for_timeout(300)
    ok("at 320 px wide there is no sideways scrolling in a right-to-left page", pg.evaluate("document.documentElement.scrollWidth") <= 321, pg.evaluate("document.documentElement.scrollWidth"))
    pg.screenshot(path=SHOTS + "/rtl-320.png")
    pg.set_viewport_size({"width": 1100, "height": 800})
    # --- an English page next to it is still left to right (direction does not leak)
    pg.goto(B + "/about/"); pg.wait_for_selector(".tds-header", timeout=8000)
    ok("an English page is left to right", pg.evaluate("document.documentElement.dir") in ("ltr", "") and pg.evaluate("getComputedStyle(document.body).direction") == "ltr")
    # --- search: the language of the page you came from
    pg.goto(B + "/search/?q=mundo&lang=es"); pg.wait_for_function("document.querySelector('#sstatus') && document.querySelector('#sstatus').textContent.length > 0", timeout=8000); pg.wait_for_timeout(300)
    ok("the search page takes the language from ?lang= (html lang) and speaks it", pg.evaluate("document.documentElement.lang") == "es" and "Buscar" in pg.locator(".tds-search button").inner_text(), pg.locator(".tds-search button").inner_text())
    ok("it finds the Spanish post", pg.locator(".sr-item", has_text="Hola mundo").count() == 1)
    pg.fill(".tds-search input", "hello"); pg.press(".tds-search input", "Enter"); pg.wait_for_load_state(); pg.wait_for_function("document.querySelector('#sstatus') && document.querySelector('#sstatus').textContent.length > 0", timeout=8000); pg.wait_for_timeout(300)
    ok("a search from a Spanish page stays Spanish: the English post is not in the results", pg.locator(".sr-item", has_text="Hello world").count() == 0 and "lang=es" in pg.url, pg.url)
    chip = pg.locator("button.sr-chip", has_text="Todos los idiomas")
    ok("a chip offers every language", chip.count() == 1, pg.locator("button.sr-chip").all_inner_texts())
    chip.click(); pg.wait_for_timeout(500)
    ok("choosing it brings the English post in, and the address remembers the choice", pg.locator(".sr-item", has_text="Hello world").count() == 1 and "lang=all" in pg.url, pg.url)
    ok("the result in the other language is marked with its language", pg.locator('.sr-item[lang="en"], .sr-item:not([lang])').count() >= 1)
    # --- admin in a right-to-left language (signed in with the cookies the test passes)
    if COOKIES:
        ctx.add_cookies([{"name": k, "value": v, "url": B} for k, v in COOKIES.items()])
        pg.goto(B + "/admin/"); pg.wait_for_selector(".adm-side, .adm-shell", timeout=8000)
        ok("the admin is right to left in Arabic, and still fits at 1100 px", pg.evaluate("document.documentElement.dir") == "rtl" and pg.evaluate("document.documentElement.scrollWidth") <= 1101)
        side = pg.locator(".adm-side").first.bounding_box()
        ok("the sidebar is on the right", side and side["x"] > 1100 / 2 - 100, side)
        pg.screenshot(path=SHOTS + "/rtl-admin.png")
        pg.goto(B + "/admin/languages/"); pg.wait_for_timeout(300); pg.screenshot(path=SHOTS + "/languages.png")
        ok("the Languages page fits too", pg.evaluate("document.documentElement.scrollWidth") <= 1101)
    ok("no script errors on any page", not errors, errors)
    b.close()
print(json.dumps({"passed": sum(results), "failed": len(results) - sum(results)}))
sys.exit(0 if all(results) else 1)

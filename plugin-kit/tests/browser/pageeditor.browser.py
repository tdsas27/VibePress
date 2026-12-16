# Real-Chromium test of the visual page editor behind the admin's Content-Security-Policy.
import sys, json, struct, zlib, urllib.request, urllib.error, os
from playwright.sync_api import sync_playwright
port = sys.argv[1]; B = "http://localhost:%s" % port
results = []
def ok(name, cond, extra=""):
    results.append(bool(cond)); print(("PASS " if cond else "FAIL ") + name + ("" if cond else " -> " + str(extra)[:300]))
def state():
    return json.load(urllib.request.urlopen(B + "/__state"))
def rec(st, id): return next((p for p in st["pages"] if p["id"] == id), None)
def png():
    def ch(t, d): c = struct.pack(">I", len(d)) + t + d; return c + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    raw = b"\x00\xff\x00\x00"
    return b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) + ch(b"IDAT", zlib.compress(raw)) + ch(b"IEND", b"")

with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(); csp = []
    pg.on("console", lambda m: csp.append(m.text) if "Content Security Policy" in m.text else None)
    pg.route("**/*", lambda r: r.continue_() if r.request.url.startswith(B) else r.abort())   # no outside network (fonts) so nothing waits on it
    def open_editor(path):
        pg.goto(B + path)
        pg.wait_for_function("() => { const f = document.querySelector('.pe-frame'); return !!(f && f.contentDocument && f.contentDocument.body && f.contentDocument.body.isContentEditable) }", timeout=20000)   # function form: the admin's policy forbids string eval
    def toast(text):
        pg.wait_for_function("t => document.querySelector('.pe-status').textContent.includes(t)", arg=text, timeout=8000)
    fr = lambda: pg.frame_locator(".pe-frame")
    inputs = lambda: pg.locator(".pe-set input")      # 0 title, 1 slug, 2 description, 3 icon

    # ---- list page still works and points at the editor
    pg.goto(B + "/admin/pages/"); body = pg.content()
    ok("the Pages list links to the new editor for New and Edit", 'href="/admin/pages/new"' in body and 'href="/admin/pages/edit/md1"' in body and "Text (Markdown)" in body, body[:300])
    # ---- A. new page
    open_editor("/admin/pages/new")
    ok("the editor starts under the admin's Content-Security-Policy with no policy errors", csp == [], csp)
    ok("the page canvas is sandboxed (no scripts can run inside it)", pg.get_attribute(".pe-frame", "sandbox") == "allow-same-origin", pg.get_attribute(".pe-frame", "sandbox"))
    ok("Save is off until something changes", pg.is_disabled("[data-act=save]"))
    inputs().nth(0).fill("My New Page")
    ok("changing a setting turns Save on", pg.is_enabled("[data-act=save]"))
    fr().locator("h1").click(); pg.keyboard.press("End"); pg.keyboard.type(" extra")
    pg.click("[data-act=save]"); toast("Page saved")
    st = state(); r = next((x for x in st["pages"] if x["title"] == "My New Page"), None)
    ok("a new page was stored as an HTML page in Tools with an address made from the title", r and r["kind"] == "html" and r["section"] == "tools" and r["slug"] == "my-new-page", r)
    f = os.path.join(st["site"], "tools", "my-new-page", "index.html"); html = open(f, encoding="utf8").read() if os.path.exists(f) else ""
    ok("the published file holds the typed text, the site header and footer, and a title with the site name", "Page title extra" in html and 'id="tds-header"' in html and 'id="tds-footer"' in html and "<title>My New Page | Test Site</title>" in html, html[:400])
    ok("the address bar moved to the edit address and the sidebar shows the page address", "/admin/pages/edit/" in pg.url and "/tools/my-new-page/" in pg.inner_text(".pe-addr"), pg.url)
    pg.click("[data-act=save]") if pg.is_enabled("[data-act=save]") else None

    # ---- B. Markdown page opens in the editor and is converted, Markdown kept
    open_editor("/admin/pages/edit/md1")
    ok("a Markdown page opens as its rendered page", "We bake" in fr().locator("body").inner_text() and fr().locator("h1").count() >= 1)
    ok("the editor says that saving turns a Markdown page into an HTML page", "Markdown" in pg.inner_text(".pe-note"))
    pg.click("[data-m=source]"); pg.wait_for_timeout(200)
    v = pg.input_value(".pe-src"); pg.fill(".pe-src", v.replace("We bake", "We roast"))
    pg.click("[data-act=save]"); toast("Page saved")
    pg.click("[data-m=visual]"); pg.wait_for_timeout(600)
    ok("after editing in HTML mode and saving, Visual mode shows the new text (not the old)", "We roast" in fr().locator("body").inner_text(), fr().locator("body").inner_text())
    st = state(); m = rec(st, "md1"); f = os.path.join(st["site"], "about-us", "index.html")
    ok("the Markdown page is now an HTML page and its original Markdown is kept", m["kind"] == "html" and m.get("markdown") == "# About\n\nWe bake **bread**." and "We roast" in m["content"], m)
    ok("the published file has the new text", "We roast" in open(f, encoding="utf8").read())

    # ---- C. hostile page cannot run anything in the admin
    pg.evaluate("window.__pwned = undefined")
    open_editor("/admin/pages/edit/evil1"); pg.wait_for_timeout(800)
    ok("scripts and event handlers inside a page never run in the editor", pg.evaluate("window.__pwned") is None, pg.evaluate("window.__pwned"))
    pg.click("[data-m=source]"); pg.wait_for_timeout(200)
    ok("the source view still shows the page's own script", "window.parent.__pwned=2" in pg.input_value(".pe-src"))
    pg.click("[data-m=visual]"); pg.wait_for_timeout(300)
    inputs().nth(2).fill("note added"); pg.click("[data-act=save]"); toast("Page saved")
    e = rec(state(), "evil1")
    ok("saving a setting keeps the page's own script and attributes exactly (the editor does not strip them)", "window.parent.__pwned=2" in e["content"] and "onerror" in e["content"] and e["description"] == "note added", e["content"][:300])

    # ---- D. fragment page becomes a full document
    open_editor("/admin/pages/edit/html1")
    fr().locator("p").click(); pg.keyboard.press("End"); pg.keyboard.type(" More.")
    pg.click("[data-act=save]"); toast("Page saved")
    h = rec(state(), "html1")["content"]
    ok("a fragment page is saved as a complete document with the typed text", h.lstrip().lower().startswith("<!doctype html") and "Plain fragment. More." in h, h[:200])

    # ---- E. image upload goes to the Images library, not into the page as a data: address
    open_editor("/admin/pages/new")
    fr().locator("p").click()                                  # like a person would: put the cursor in the page first
    pg.click("[data-act=image]"); pg.wait_for_selector("dialog[open]")
    pg.set_input_files("dialog input[type=file]", {"name": "dot.png", "mimeType": "image/png", "buffer": png()})
    pg.click("dialog button[value=ok]"); pg.wait_for_timeout(1200)
    src = fr().locator("img").first.get_attribute("src", timeout=8000)
    st = state()
    ok("an uploaded picture is inserted with a /uploads/ address, not embedded as data:", src and src.startswith("/uploads/") and not src.startswith("data:"), src)
    ok("the picture file exists on the server", len(st["uploads"]) >= 1, st["uploads"])

    # ---- F/G. clear errors, nothing lost
    open_editor("/admin/pages/new")
    inputs().nth(0).fill("Taken"); inputs().nth(1).fill("taken")
    pg.click("[data-act=save]"); toast("Could not save")
    ok("a clashing address is refused with a plain sentence and the page stays unsaved", "Another page already uses that address" in pg.inner_text(".pe-status") and pg.is_enabled("[data-act=save]"), pg.inner_text(".pe-status"))
    pg.select_option(".pe-set select >> nth=0", "root"); inputs().nth(1).fill("blog")
    pg.click("[data-act=save]"); pg.wait_for_function("() => document.querySelector('.pe-status').textContent.includes('reserved')", timeout=8000)
    ok("a reserved top-level name is refused", "reserved" in pg.inner_text(".pe-status"))
    # ---- H. direct requests
    def post(path, body, ctype="application/json"):
        rq = urllib.request.Request(B + path, data=body, headers={"Content-Type": ctype}, method="POST")
        try: return urllib.request.urlopen(rq).status
        except urllib.error.HTTPError as ex: return ex.code
    ok("saving without the form token is refused (403)", post("/admin/pages/api/save", json.dumps({"title": "x", "html": "<p>x</p>"}).encode()) == 403)
    ok("uploading without the form token is refused (403)", post("/admin/pages/api/upload", b"--x--", "multipart/form-data; boundary=x") in (400, 403))
    try: code = urllib.request.urlopen(B + "/admin/pages/api/page/nope").status
    except urllib.error.HTTPError as ex: code = ex.code
    ok("asking for a page that does not exist gives 404", code == 404, code)
    # ---- 0.26.0: the edit-conflict warning and autosave in the page editor
    import time
    def api(path, payload):
        rq = urllib.request.Request(B + path, data=json.dumps(dict(payload, _csrf="TESTTOKEN123")).encode(), headers={"Content-Type": "application/json"}, method="POST")
        try: return json.load(urllib.request.urlopen(rq))
        except urllib.error.HTTPError as ex: return json.load(ex)
    open_editor("/admin/pages/edit/dup1")
    inputs().nth(0).fill("Taken (mine)")
    cur = rec(state(), "dup1"); time.sleep(0.05)
    other = api("/admin/pages/api/save", {"id": "dup1", "base": cur["updated"], "title": "Taken (theirs)", "section": cur["section"], "slug": cur["slug"], "html": "<p>theirs</p>", "status": "published", "wrap": True, "kind": "html"})
    ok("(setup) someone else saves the page while the editor is open", other.get("ok") and other.get("updated") != cur["updated"], other)
    pg.click("[data-act=save]"); pg.wait_for_function("() => document.querySelector('.pe-status').textContent.includes('after you opened it')", timeout=8000)
    ok("the editor's Save is refused with the conflict message and nothing of theirs is overwritten", rec(state(), "dup1")["title"] == "Taken (theirs)", rec(state(), "dup1")["title"])
    ok("the editor still holds my work (Save stays available)", inputs().nth(0).input_value() == "Taken (mine)" and pg.is_enabled("[data-act=save]"))
    pg.click("[data-act=save]"); toast("Page saved")
    ok("pressing Save again replaces their version", rec(state(), "dup1")["title"] == "Taken (mine)", rec(state(), "dup1")["title"])
    pc = b.new_page(); pc.route("**/*", lambda r: r.continue_() if r.request.url.startswith(B) else r.abort()); pc.clock.install()
    pc.goto(B + "/admin/pages/edit/md1")
    pc.wait_for_function("() => { const f = document.querySelector('.pe-frame'); return !!(f && f.contentDocument && f.contentDocument.body && f.contentDocument.body.isContentEditable) }", timeout=20000)
    pc.locator(".pe-set input").nth(0).fill("About us (unsaved)")
    pc.clock.run_for(31000); pc.wait_for_timeout(800)
    j = json.load(urllib.request.urlopen(B + "/admin/pages/api/page/md1"))
    ok("after 30 seconds a private copy is kept on the server, and the page itself is unchanged", j.get("autosave") and rec(state(), "md1")["title"] == "About us", j.get("autosave"))
    open_editor("/admin/pages/edit/md1")
    ok("reopening the editor offers the unsaved text", pg.locator("text=Unsaved text found").count() == 1)
    pg.click("button:has-text('Use the unsaved text')")
    ok("using it makes the editor dirty and saves nothing", pg.is_enabled("[data-act=save]") and rec(state(), "md1")["title"] == "About us")
    ok("no Content-Security-Policy error came up anywhere in the session", csp == [], csp)
    b.close()
print(json.dumps({"passed": sum(results), "failed": len(results) - sum(results)}))
sys.exit(0 if all(results) else 1)

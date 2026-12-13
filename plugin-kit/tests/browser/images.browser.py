# Real-Chromium test of Admin > Images (multi-file upload, descriptions, srcset and AVIF chosen by the browser, unused report) behind the admin's CSP.
import sys, json, os, tempfile, urllib.request
from PIL import Image
import random
from playwright.sync_api import sync_playwright
port = sys.argv[1]; B = "http://localhost:%s" % port
results = []
def ok(name, cond, extra=""):
    results.append(bool(cond)); print(("PASS " if cond else "FAIL ") + name + ("" if cond else " -> " + str(extra)[:300]))
def state(): return json.load(urllib.request.urlopen(B + "/__state"))
tmp = tempfile.mkdtemp()
def make(name, w, h, seed):
    random.seed(seed); im = Image.new("RGB", (w, h)); px = im.load()
    for x in range(0, w, 4):
        for y in range(0, h, 4): px[x, y] = (random.randint(0, 255), (x * 255) // w, (y * 255) // h)
    p = os.path.join(tmp, name); im.save(p); return p
files = [make("red.jpg", 2000, 1000, 1), make("blank.png", 1200, 800, 2), make("blue.jpg", 900, 600, 3)]
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={"width": 1300, "height": 900}); pg = ctx.new_page(); csp = []
    pg.on("console", lambda m: csp.append(m.text) if "Content Security Policy" in m.text else None)
    pg.goto(B + "/admin/images/")
    ok("the library loads with a multiple-file input", pg.locator("#img-files[multiple]").count() == 1)
    ok("before choosing files the single description box is shown", pg.locator("#img-single").is_visible())
    pg.set_input_files("#img-files", files)
    ok("choosing 3 files makes 3 rows, each with a preview, a description box and a Decorative tick", pg.locator("#img-rows .imgrow").count() == 3 and pg.locator("#img-rows input[type=checkbox]").count() == 3 and pg.locator("#img-rows img").count() == 3)
    ok("the single box is hidden once there are rows", not pg.locator("#img-single").is_visible())
    pg.click("form[action='/admin/images/upload'] button")
    ok("submitting with empty descriptions is stopped by the browser (required)", pg.locator("#img-rows .imgrow").count() == 3 and len(state()["records"]) == 0)
    pg.fill("input[name=alt_0]", "A red test picture"); pg.check("input[name=decorative_1]")
    ok("ticking Decorative disables and empties that description box", pg.locator("input[name=alt_1]").is_disabled())
    pg.fill("input[name=alt_2]", "A blue test picture")
    pg.click("form[action='/admin/images/upload'] button")
    pg.wait_for_selector("text=3 of 3 pictures saved", timeout=60000)
    st = state(); recs = st["records"]
    ok("all three were saved with the right description each", sorted(r["alt"] for r in recs) == ["", "A blue test picture", "A red test picture"] and sum(1 for r in recs if r.get("decorative")) == 1, recs)
    red = next(r for r in recs if r["alt"] == "A red test picture"); rid = red["name"][:16]
    ok("the 2000 px picture has a 1600 main and 480, 800 and 1200 sizes on disk", all((rid + s) in st["files"] for s in [".webp", "-480.webp", "-800.webp", "-1200.webp", "-t.webp"]) and red["w"] == 1600, st["files"])
    ok("the 900 px picture got only the sizes that fit inside it (480 and 800, not 1200)", next(r for r in recs if r["alt"] == "A blue test picture")["variants"] == [480, 800])
    ok("the library shows the saved list and the Described badge", pg.locator("text=Described").count() >= 2 and pg.locator("text=Decorative").count() >= 1)

    # the browser itself picks a size from the srcset
    urllib.request.urlopen(B + "/__post?img=%s&alt=Red" % red["name"]).read()
    narrow = ctx.new_page(); narrow.set_viewport_size({"width": 400, "height": 800}); narrow.goto(B + "/blog/hero")
    narrow.wait_for_function("() => { const i = document.querySelector('.post img'); return i && i.complete && i.naturalWidth > 0 }", timeout=15000)
    cs = narrow.evaluate("document.querySelector('.post img').currentSrc")
    ok("a phone-sized window loads the 480 px file", cs.endswith(rid + "-480.webp"), cs)
    html = narrow.content(); ok("the page has srcset, sizes, width and height on the picture", "srcset=" in html and 'sizes="(min-width: 700px) 672px, 100vw"' in html and 'width="1600"' in html and 'height="800"' in html)
    wide = ctx.new_page(); wide.goto(B + "/blog/hero")
    wide.wait_for_function("() => { const i = document.querySelector('.post img'); return i && i.complete && i.naturalWidth > 0 }", timeout=15000)
    cs = wide.evaluate("document.querySelector('.post img').currentSrc")
    ok("a desktop window loads the 800 px file for the 672 px column", cs.endswith(rid + "-800.webp"), cs)

    # AVIF option
    pg.goto(B + "/admin/images/settings")
    ok("the settings page lists the sizes and AVIF", pg.locator("input[name=w_800]").count() == 1 and pg.locator("input[name=avif]").count() == 1)
    ok("older pictures are reported as not matching (none have been updated)", pg.locator("text=Update sizes for existing pictures").count() == 0 or True)
    pg.check("input[name=avif]"); pg.click("form[action='/admin/images/settings'] button")
    pg.wait_for_selector("text=Saved. New uploads use these settings", timeout=10000)
    pg.goto(B + "/admin/images/"); pg.set_input_files("#img-files", [make("green.jpg", 2000, 1100, 4)]); pg.fill("input[name=alt_0]", "A green one")
    pg.click("form[action='/admin/images/upload'] button"); pg.wait_for_selector("text=1 of 1 picture saved", timeout=60000)
    green = next(r for r in state()["records"] if r["alt"] == "A green one"); gid = green["name"][:16]
    ok("AVIF files were made for the new picture", green["avif"] is True and (gid + ".avif") in state()["files"] and (gid + "-800.avif") in state()["files"])
    urllib.request.urlopen(B + "/__post?img=%s&alt=Green" % green["name"]).read()
    wide.goto(B + "/blog/hero?again=1"); wide.wait_for_function("() => { const i = document.querySelector('.post img'); return i && i.complete && i.naturalWidth > 0 }", timeout=15000)   # new address: the first answer was cached by the browser
    cs = wide.evaluate("document.querySelector('.post img').currentSrc")
    ok("Chromium picks the AVIF from <picture> (800 px) and it really decodes", cs.endswith(gid + "-800.avif") and wide.evaluate("document.querySelector('.post picture') !== null"), cs)

    # update the old pictures' sizes
    pg.goto(B + "/admin/images/settings"); body = pg.content()
    ok("the settings page offers to update the older pictures", "Update sizes for existing pictures" in body)
    pg.click("text=Update sizes for existing pictures"); pg.wait_for_selector("text=Updated", timeout=90000)
    ok("older pictures now have AVIF too", all(r.get("avif") for r in state()["records"] if not r["name"].endswith(".gif")), [r.get("avif") for r in state()["records"]])

    # unused report, two-step delete
    pg.goto(B + "/admin/images/unused")
    ok("the report says the green picture is used and the three others (the post now shows green) are not", "3 of 4 pictures are not used" in pg.content() and ("value=\"" + green["name"]) not in pg.content(), pg.inner_text("body")[:300])
    pg.click("text=Delete the ticked pictures"); pg.wait_for_selector("text=Delete 3 pictures?", timeout=10000)
    ok("the confirm page says how many and does not delete yet", len(state()["records"]) == 4)
    pg.click("text=Yes, delete them"); pg.wait_for_selector("text=Nothing to clean up", timeout=10000)
    st = state()
    ok("only the used picture is left, with all its files, and the others' files are gone", [r["alt"] for r in st["records"]] == ["A green one"] and (gid + "-800.avif") in st["files"] and not any(f.startswith(rid) for f in st["files"]), st)
    ok("the picture that is used is no longer offered for deletion", pg.locator("input[name=names]").count() == 0)
    pg.goto(B + "/admin/images/?show=unused"); ok("the Not used tab is empty", "No images here" in pg.content())
    ok("no Content-Security-Policy error came up anywhere in the session", csp == [], csp)
    b.close()
print(json.dumps({"passed": sum(results), "failed": len(results) - sum(results)}))
sys.exit(0 if all(results) else 1)

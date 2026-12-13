# Admin > Content in real Chromium with the real modules: add-only bundles.
import sys, json, io, zipfile, struct, zlib, re, urllib.request, os
from playwright.sync_api import sync_playwright
port = sys.argv[1]; B = "http://localhost:%s" % port; TOK = "TESTTOKEN123"
results = []
def ok(name, cond, extra=""):
    results.append(bool(cond)); print(("PASS " if cond else "FAIL ") + name + ("" if cond else " -> " + str(extra)[:400]))
def state(): return json.load(urllib.request.urlopen(B + "/__state"))
def png(color=0):
    def ch(t, d): c = struct.pack(">I", len(d)) + t + d; return c + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) + ch(b"IDAT", zlib.compress(bytes([0, 255, color, 0]))) + ch(b"IEND", b"")
def mkzip(files, links=()):
    bio = io.BytesIO()
    with zipfile.ZipFile(bio, "w", zipfile.ZIP_DEFLATED) as z:
        for n, d in files.items(): z.writestr(n, d)
        for n, target in links:
            zi = zipfile.ZipInfo(n); zi.create_system = 3; zi.external_attr = (0o120777 << 16); z.writestr(zi, target)
    return bio.getvalue()
def manifest(items, bid="bakery-launch", **kw):
    m = {"vibepress_bundle": 1, "bundle_id": bid, "title": "Bakery launch", "generator": "Test AI", "notes": "Please check prices.", "items": items}; m.update(kw); return json.dumps(m)

GOOD_ITEMS = [
  {"id": "shop", "type": "image", "file": "images/shop.png", "alt": "Shop front"},
  {"id": "about", "type": "page", "title": "About us", "destination": "root", "description": "Who we are", "format": "markdown", "body": "We bake **bread**.\n\n![Shop]({{item:shop}})\n\nRead [the post]({{item:hello}})."},
  {"id": "hello", "type": "post", "title": "Hello world", "tags": ["news"], "body_file": "items/hello.md", "published": "2026-01-02T00:00:00Z"},
  {"id": "promo", "type": "page", "title": "Promo", "destination": "tools", "format": "html", "body": "<h2>Sale</h2><script>window.parent.__x=1</script><p onclick=\"bad()\" style=\"color:red;position:fixed\">Cheap</p>"},
  {"id": "taken", "type": "page", "title": "Taken", "destination": "tools", "body": "NEW TAKEN TEXT"},
  {"id": "mill", "type": "link", "title": "The mill", "url": "https://example.com/", "category": "Friends"},
  {"id": "badlink", "type": "link", "title": "Bad", "url": "javascript:alert(1)"},
  {"id": "app1", "type": "app", "title": "Bread timer", "tagline": "Never burn a loaf", "body": "A timer.", "icon": "{{item:shop}}", "web_url": "https://example.com/app"},
  {"id": "draftp", "type": "page", "title": "Secret plan", "destination": "tools", "status": "draft", "body": "Draft body"},
]
FILES = {"manifest.json": manifest(GOOD_ITEMS), "images/shop.png": png(), "items/hello.md": "# Hi\n\nFirst post. {{item:shop}}"}

with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(); pg = ctx.new_page(); api = ctx.request
    def upload(data, name="b.zip", tok=TOK):
        r = api.post(B + "/admin/content/upload", multipart={"_csrf": tok, "bundle": {"name": name, "mimeType": "application/zip", "buffer": data}}, max_redirects=0)
        return r
    def inbox_count(): return len(state()["inbox"])

    # ---- home, downloads
    pg.goto(B + "/admin/content/")
    ok("the Content page loads with an upload form", pg.locator("input[type=file]").count() == 1)
    spec = api.get(B + "/admin/content/spec"); schema = api.get(B + "/admin/content/schema.json"); ctxp = api.get(B + "/admin/content/context.json")
    ok("the specification, the JSON Schema and the context pack download", spec.ok and "VIBEPRESS CONTENT BUNDLE SPECIFICATION" in spec.text() and "attachment" in spec.headers.get("content-disposition", "") and spec.headers.get("content-type", "").startswith("text/plain") and schema.ok and "$defs" in schema.text() and ctxp.ok)
    cj = ctxp.json()
    ok("the context pack lists what exists (so an AI avoids duplicates) and the page destinations", any(x["slug"] == "taken" for x in cj["existing"]["pages"]) and any(x["slug"] == "mine" for x in cj["existing"]["posts"]) and {d["key"] for d in cj["page_destinations"]} >= {"root", "tools"}, cj)

    # ---- hostile files are refused and leave nothing behind
    before = state(); n0 = inbox_count()
    bad = {
      "a link inside the zip": mkzip({"manifest.json": manifest(GOOD_ITEMS[:1])}, links=[("images/x.png", "/etc/passwd")]),
      "a path that climbs out (../)": mkzip({"manifest.json": manifest(GOOD_ITEMS[:1]), "../evil.txt": "x"}),
      "a file name with wildcard characters": mkzip({"manifest.json": manifest(GOOD_ITEMS[:1]), "items/a[1].md": "x"}),
      "no manifest": mkzip({"items/a.md": "x"}),
      "a manifest that is not JSON": mkzip({"manifest.json": "{nope"}),
      "the wrong bundle version": mkzip({"manifest.json": manifest(GOOD_ITEMS[:1], vibepress_bundle=2)}),
      "an unsafe bundle id": mkzip({"manifest.json": manifest(GOOD_ITEMS[:1], bid="../../etc")}),
      "too many items": mkzip({"manifest.json": manifest([{"id": "i%d" % i, "type": "link", "title": "t", "url": "https://e.com"} for i in range(501)])}),
      "an unpacked size over the limit (a bomb)": mkzip({"manifest.json": manifest(GOOD_ITEMS[:1]), "items/big.txt": "0" * (13 * 1048576)}),
    }
    for label, data in bad.items():
        r = upload(data); ok("refused: " + label, r.status == 400 and "was not accepted" in r.text(), (r.status, r.text()[:200]))
    ok("refused uploads left nothing in the inbox, the site or the log", inbox_count() == n0 and state()["pages"] == before["pages"])
    fake = upload(mkzip({"manifest.json": manifest([{"id": "p", "type": "image", "file": "images/p.png"}]), "images/p.png": b"<html><script>alert(1)</script></html>"}))
    ok("a picture that is really HTML is marked invalid, not accepted as a picture", fake.status in (302, 303) and "invalid" in api.get(B + "/admin/content/bundle/bakery-launch?show=all").text(), fake.status)
    # clean that bundle out so the real test starts fresh
    api.post(B + "/admin/content/bundle/bakery-launch/delete", form={"_csrf": TOK})
    ok("no form token means no upload (403)", upload(mkzip(FILES), tok="wrong").status == 403)

    # ---- good upload: nothing goes live until ticked
    ZIP1 = mkzip(FILES)                                          # the very same bytes are re-uploaded later (zip timestamps would otherwise differ)
    r = upload(ZIP1); ok("a good bundle is accepted and goes to the checklist", r.status in (302, 303) and "/admin/content/bundle/bakery-launch" in r.headers.get("location", ""), (r.status, r.headers))
    s = state()
    ok("uploading adds NOTHING to the site", len(s["pages"]) == 1 and len(s["posts"]) == 1 and not s["links"] and not s["apps"] and not s["uploads"])
    pg.goto(B + "/admin/content/bundle/bakery-launch")
    body = pg.inner_text("body")
    ok("the checklist shows the notes, the items and the warnings", "Please check prices." in body and "About us" in body and "Unsafe parts" in pg.content() and "is taken, so" in body.replace('"', '"'), body[:600])
    ok("an invalid item (javascript: link) has no tick box", pg.locator('input[name=sel][value=badlink]').count() == 0 and pg.locator('input[name=sel][value=about]').count() == 1)
    ok("the suggested address for a clashing page is a new name, not the taken one", pg.input_value('input[name=slug_taken]') == "taken-2", pg.input_value('input[name=slug_taken]'))
    # preview is inert
    pv = api.get(B + "/admin/content/preview/bakery-launch/3")   # promo
    ok("a preview is served with a sandbox policy and contains no script or handler", "sandbox" in pv.headers.get("content-security-policy", "") and "<script" not in pv.text() and "onclick" not in pv.text() and "position" not in pv.text(), pv.text()[:300])
    ok("the post body and page are not published by looking at the preview", len(state()["pages"]) == 1)

    # ---- import everything ticked
    pg.goto(B + "/admin/content/bundle/bakery-launch?sel=all")
    pg.select_option('select[name=dest_about]', "root")
    pg.select_option('select[name=st_promo]', "draft")
    pg.click('button[value=import]'); pg.wait_for_selector("text=Import result")
    res = pg.inner_text("body")
    ok("the import result lists what was added", "Import result" in res and "About us" in res and "Hello world" in res, res[:500])
    s = state(); P = {p["slug"]: p for p in s["pages"]}
    ok("the picture went to the image library", len(s["uploads"]) >= 1 and len(s["uploadsJson"]) == 1, s["uploads"])
    img = s["uploadsJson"][0]["name"]
    ok("the Markdown page was added to the top level with its {{item}} links filled in", "about-us" in P and P["about-us"]["section"] == "root" and "/uploads/" + img in P["about-us"]["content"] and "/blog/hello-world" in P["about-us"]["content"] and "{{" not in P["about-us"]["content"], P.get("about-us"))
    ok("the post was added with the image reference filled in and its date kept", any(x and x["slug"] == "hello-world" and "/uploads/" + img in x["body"] and x["published"].startswith("2026-01-02") for x in s["posts"]), s["posts"])
    ok("the HTML page was cleaned (no script, no handler, no fixed positioning) and kept as a draft", "promo" in P and "<script" not in P["promo"]["content"] and "onclick" not in P["promo"]["content"] and "fixed" not in P["promo"]["content"] and P["promo"]["status"] == "draft" and not os.path.exists(os.path.join(s["site"], "tools", "promo", "index.html")), P.get("promo"))
    ok("a page that the author marked draft stays a draft and is not written to the site", "secret-plan" in P and P["secret-plan"]["status"] == "draft" and not os.path.exists(os.path.join(s["site"], "tools", "secret-plan")), P.get("secret-plan"))
    ok("the link and the app listing were added", any(l["slug"] == "the-mill" for l in s["links"]) and any(a["slug"] == "bread-timer" and a["icon"] == "/uploads/" + img and a["releases"] == [] for a in s["apps"]), (s["links"], s["apps"]))
    ok("the page whose address was taken became a copy under a new name; the original is untouched", "taken-2" in P and P["taken"]["content"] == "<p>MY ORIGINAL</p>" and open(os.path.join(s["site"], "tools", "taken", "index.html")).read() == "MY ORIGINAL FILE", P.get("taken"))
    ok("the published page file exists and has the site header", os.path.exists(os.path.join(s["site"], "about-us", "index.html")) and 'id="tds-header"' in open(os.path.join(s["site"], "about-us", "index.html")).read())
    ok("the invalid item was never imported", not any(l["slug"] == "bad" for l in s["links"]))
    ok("every import was logged", sum(1 for x in s["log"] if x["action"] == "imported") >= 7, len(s["log"]))

    # ---- re-upload is safe
    r = upload(ZIP1); loc = r.headers.get("location", "")
    ok("uploading the same file again changes nothing", "already%20uploaded" in loc and len(state()["pages"]) == len(s["pages"]), loc)
    more = dict(FILES); more["manifest.json"] = manifest(GOOD_ITEMS + [{"id": "extra", "type": "link", "title": "Extra", "url": "https://example.org/"}])
    r = upload(mkzip(more)); loc = r.headers.get("location", "")
    ok("a second upload with the same bundle id adds only the new item", "1%20new%20item" in loc, loc)

    # ---- mutual links (two items that link to each other) import fine
    upload(mkzip({"manifest.json": manifest([{"id": "pa", "type": "page", "title": "Page A", "destination": "tools", "body": "Go to [B]({{item:pb}})"}, {"id": "pb", "type": "post", "title": "Post B", "body": "Back to [A]({{item:pa}})"}], bid="cycle-test")}))
    pg.goto(B + "/admin/content/bundle/cycle-test?sel=all"); pg.click('button[value=import]'); pg.wait_for_selector("text=Import result")
    cs = state(); ca = [x for x in cs["pages"] if x["slug"] == "page-a"]; cb = [x for x in cs["posts"] if x and x["slug"] == "post-b"]
    ok("two items that link to each other are both imported with each other's real address", ca and cb and "/blog/post-b" in ca[0]["content"] and "/tools/page-a/" in cb[0]["body"], (ca, cb))
    api.post(B + "/admin/content/bundle/cycle-test/undo", form={"_csrf": TOK}); 
    api.post(B + "/admin/content/bundle/cycle-test/delete", form={"_csrf": TOK})

    # ---- address clash on an explicit choice is refused, never overwritten
    r = upload(mkzip({"manifest.json": manifest([{"id": "t2", "type": "page", "title": "Another", "slug": "taken", "destination": "tools", "body": "X"}], bid="clash-test")}))
    pg.goto(B + "/admin/content/bundle/clash-test")
    pg.fill('input[name=slug_t2]', "taken"); pg.check('input[name=sel][value=t2]'); pg.click('button[value=import]'); pg.wait_for_selector("text=Import result")
    ok("typing a taken address is refused with a plain sentence and the original is untouched", "already uses that address" in pg.inner_text("body") and [p for p in state()["pages"] if p["id"] == "keep1"][0]["content"] == "<p>MY ORIGINAL</p>", pg.inner_text("body")[:300])

    # ---- dependency: an item that needs one not ticked
    r = upload(mkzip({"manifest.json": manifest([{"id": "a", "type": "page", "title": "Needs B", "body": "See [b]({{item:b}})", "destination": "tools"}, {"id": "b", "type": "page", "title": "Is B", "body": "B text", "destination": "tools"}], bid="deps-test")}))
    pg.goto(B + "/admin/content/bundle/deps-test"); pg.check('input[name=sel][value=a]'); pg.click('button[value=import]'); pg.wait_for_selector("text=Import result")
    ok("an item that uses another item that is not imported waits instead of linking to nothing", "not imported" in pg.inner_text("body") and not any(p["slug"] == "needs-b" for p in state()["pages"]), pg.inner_text("body")[:300])
    pg.goto(B + "/admin/content/bundle/deps-test?sel=all"); pg.click('button[value=import]'); pg.wait_for_selector("text=Import result")
    pp = {p["slug"]: p for p in state()["pages"]}
    ok("ticking both imports them in the right order with the link filled in", "needs-b" in pp and "/tools/is-b/" in pp["needs-b"]["content"], pp.get("needs-b"))

    # ---- reject / put back
    upload(mkzip({"manifest.json": manifest([{"id": "r1", "type": "link", "title": "Reject me", "url": "https://example.net/"}], bid="rej-test")}))
    pg.goto(B + "/admin/content/bundle/rej-test"); pg.check('input[name=sel][value=r1]'); pg.click('button[value=reject]'); pg.wait_for_selector("text=rejected.")
    pg.goto(B + "/admin/content/bundle/rej-test?show=all")
    ok("a rejected item is marked rejected and has no tick box", "rejected" in pg.inner_text("body") and pg.locator('input[name=sel][value=r1]').count() == 0)
    r = api.post(B + "/admin/content/bundle/rej-test/act", form={"_csrf": TOK, "do": "import", "sel": "r1", "slug_r1": "reject-me"})
    ok("a rejected item cannot be imported even by a hand-made request", not any(l["slug"] == "reject-me" for l in state()["links"]))
    pg.goto(B + "/admin/content/bundle/rej-test?show=all"); pg.check('input[name=sel][value=r1]') if pg.locator('input[name=sel][value=r1]').count() else None
    api.post(B + "/admin/content/bundle/rej-test/act", form={"_csrf": TOK, "do": "restore", "sel": "r1"})
    pg.goto(B + "/admin/content/bundle/rej-test")
    ok("a rejected item can be put back on the list", pg.locator('input[name=sel][value=r1]').count() == 1)

    # ---- text written by an AI is shown as text, never as markup
    evil = [{"id": "x1", "type": "page", "title": "<img src=x onerror=alert(1)>", "notes": "<script>alert(2)</script>", "source": {"note": "<b>src</b>", "urls": ["javascript:alert(3)", "https://ok.example/"]}, "body": "hi"},
            {"id": "\"><script>alert(4)</script>", "type": "link", "title": "Bad id", "url": "https://e.com"}]
    upload(mkzip({"manifest.json": manifest(evil, bid="xss-test")}))
    html = api.get(B + "/admin/content/bundle/xss-test?show=all").text()
    ok("titles, notes and sources from a bundle are escaped in the checklist", "<img src=x" not in html and "<script>alert" not in html and "&lt;img src=x" in html, re.findall(r".{40}onerror.{40}", html)[:2])
    ok("a javascript: source address is dropped and a safe one is kept as a link", "javascript:alert(3)" not in html and 'href="https://ok.example/"' in html)
    ok("an unsafe item id is flagged as a problem and the item cannot be imported", "must be lowercase letters" in html and 'value="&quot;' not in html)
    api.post(B + "/admin/content/bundle/xss-test/delete", form={"_csrf": TOK})

    # ---- undo: edited items and used pictures stay
    api.post(B + "/__edit-page/" + P["about-us"]["id"])
    pg.goto(B + "/admin/content/bundle/bakery-launch/undo"); pg.click("button.danger"); pg.wait_for_selector("text=Result")
    out = pg.inner_text("body"); s2 = state(); P2 = {p["slug"]: p for p in s2["pages"]}
    ok("undo leaves the page you edited and says so", "about-us" in P2 and "Left in place" in out and "About us" in out, out[:500])
    ok("undo removes the unchanged post, link, app and other pages", not any(x and x["slug"] == "hello-world" for x in s2["posts"]) and not any(l["slug"] == "the-mill" for l in s2["links"]) and not s2["apps"] and "promo" not in P2 and "taken-2" not in P2, (P2.keys(), s2["links"]))
    ok("undo keeps the picture because the edited page still uses it", img in s2["uploads"], s2["uploads"])
    ok("undo never touches what was there before", P2["taken"]["content"] == "<p>MY ORIGINAL</p>" and any(x and x["slug"] == "mine" and x["body"] == "MY POST" for x in s2["posts"]))
    ok("the removed page's folder is gone but the one you edited is still on the site", not os.path.exists(os.path.join(s2["site"], "tools", "promo")) and os.path.exists(os.path.join(s2["site"], "about-us", "index.html")))
    # delete inbox copy
    api.post(B + "/admin/content/bundle/clash-test/delete", form={"_csrf": TOK})
    ok("deleting an inbox copy removes it from the inbox", "clash-test" not in state()["inbox"])
    ok("an import or reject without the form token is refused (403)", api.post(B + "/admin/content/bundle/bakery-launch/act", form={"do": "import_all"}).status == 403)
    b.close()
print(json.dumps({"passed": sum(results), "failed": len(results) - sum(results)}))
sys.exit(0 if all(results) else 1)

# Real Chromium against the real blog, the real Comments plugin (real sandbox) and the real comments.js. Run via commentsbrowser.e2e.js.
import sys, json, os
from playwright.sync_api import sync_playwright
port, data = sys.argv[1], sys.argv[2]
B = "http://localhost:%s" % port
results = []
def ok(name, cond, extra=""):
    results.append(bool(cond)); print(("PASS " if cond else "FAIL ") + name + ("" if cond else " -> " + str(extra)[:300]))
def store():
    try: return json.load(open(os.path.join(data, "data", "plugin-data", "comments.json")))
    except Exception: return {"col": {"comments": []}}
def entries(): return store().get("col", {}).get("comments", [])
def postfile(slug): return json.load(open(os.path.join(data, "posts", slug + ".json")))
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(); logs = []
    pg.on("console", lambda m: logs.append(m.text)); pg.on("pageerror", lambda e: logs.append("PAGEERROR " + str(e)))
    api = pg.request

    print("-- under a post --")
    pg.goto(B + "/blog/hello"); pg.wait_for_selector("#vp-comments form", timeout=8000)
    ok("the form appears under the post", pg.locator("#vp-comments form textarea[name=message]").count() == 1)
    ok("the honeypot field is not on screen for a person", pg.locator("input[name=website]").bounding_box() is None or pg.locator("input[name=website]").bounding_box()["x"] < -100)
    ok("it says comments are checked before they show", "checked before they show" in pg.inner_text("#vp-comments"))
    pg.fill("input[name=name]", "Ann <img src=x onerror=\"window.__xss=1\">"); pg.fill("textarea[name=message]", "Great post <script>window.__xss=2</script> thanks!")
    pg.click("#vp-comments button"); pg.wait_for_function("() => { const t = document.querySelector('.vp-c-status').textContent; return t.length > 0 && t !== 'Sending...'; }", timeout=8000)
    first = pg.inner_text(".vp-c-status")
    ok("sending at once (under 3 seconds) is refused with a friendly message", "try again" in first.lower(), first)
    pg.wait_for_timeout(3300)
    pg.click("#vp-comments button"); pg.wait_for_function("() => /approved/.test(document.querySelector('.vp-c-status').textContent)", timeout=8000)
    ok("after waiting, the comment is accepted and says it will show once approved", "approved" in pg.inner_text(".vp-c-status"), pg.inner_text(".vp-c-status"))
    ok("the textarea was cleared", pg.input_value("textarea[name=message]") == "")
    e = entries(); ok("exactly one comment is stored, waiting", len(e) == 1 and not e[0]["approved"] and not e[0].get("spam") and e[0]["v"]["post"] == "hello", e)
    pg.reload(); pg.wait_for_selector("#vp-comments form")
    ok("a waiting comment is shown only to its own author, marked as waiting", "only you can see this" in pg.inner_text(".vp-c-waiting") and pg.locator(".vp-c-list .vp-c-item").count() == 0)
    other = b.new_context().new_page(); other.goto(B + "/blog/hello"); other.wait_for_selector("#vp-comments form")
    ok("another visitor does not see it", "Great post" not in other.inner_text("#vp-comments") and other.locator(".vp-c-waiting").count() == 0); other.close()
    print("-- the author edits it while it waits --")
    pg.click(".vp-c-waiting button:has-text('Edit')"); pg.fill(".vp-c-waiting textarea[name=message]", "Great post <script>window.__xss=2</script> thanks, edited!")
    pg.click(".vp-c-waiting button:has-text('Save change')"); pg.wait_for_function("() => document.querySelector('.vp-c-waiting .vp-c-text') && /edited/.test(document.querySelector('.vp-c-waiting .vp-c-text').textContent)", timeout=8000)
    e = entries(); ok("the stored comment changed and still waits", len(e) == 1 and "edited" in e[0]["v"]["message"] and not e[0]["approved"] and len(e[0]["v"]["etok"]) == 64, e)

    print("-- approving it in the admin --")
    r = api.get(B + "/admin/plugins/entries?id=comments&c=comments&s=pending"); html = r.text()
    ok("the moderation screen lists it, escaped, with bulk buttons", "Great post &lt;script&gt;" in html and "Approve selected" in html and "Mark selected as spam" in html and "Delete selected" in html)
    r = api.post(B + "/admin/plugins/entries/bulk", form={"id": "comments", "c": "comments", "s": "pending", "e": e[0]["id"], "do": "approve"})
    pg.reload(); pg.wait_for_selector("#vp-comments .vp-c-item", timeout=8000)
    txt = pg.inner_text("#vp-comments .vp-c-list")
    ok("the approved comment shows as plain text (no HTML was made from it)", "Great post <script>window.__xss=2</script> thanks, edited!" in txt and "Ann <img" in txt, txt)
    ok("nothing in it ran", pg.evaluate("() => window.__xss === undefined") and pg.locator("#vp-comments img").count() == 0)
    ok("count heading says 1 comment", "1 comment" in pg.inner_text("#vp-comments h2"))
    ok("no script errors on the page", not [l for l in logs if "PAGEERROR" in l], logs)

    print("-- replies --")
    pg.click("#vp-comments .vp-c-item >> button:has-text('Reply')"); pg.fill("#vp-comments .vp-c-slot textarea[name=message]", "A reply from the browser")
    pg.wait_for_timeout(3300); pg.click("#vp-comments .vp-c-slot button[type=submit]"); pg.wait_for_function("() => /approved/.test(document.body.innerText)", timeout=8000)
    e = entries(); rep = [x for x in e if x["v"].get("parent")]; ok("the reply is stored, waiting, pointing at its comment", len(rep) == 1 and rep[0]["v"]["parent"] == e[0]["id"] and not rep[0]["approved"], e)
    api.post(B + "/admin/plugins/entries/bulk", form={"id": "comments", "c": "comments", "s": "pending", "e": rep[0]["id"], "do": "approve"})
    pg.reload(); pg.wait_for_selector("#vp-comments .vp-c-replies .vp-c-item", timeout=8000)
    ok("the approved reply is shown nested under the comment", "A reply from the browser" in pg.inner_text("#vp-comments .vp-c-replies") and pg.locator("#vp-comments .vp-c-replies .vp-c-item >> button:has-text('Reply')").count() == 0)
    ok("the heading counts both", "2 comments" in pg.inner_text("#vp-comments h2"))
    print("-- the author deletes her own approved comment (and the replies) --")
    pg.on("dialog", lambda d: d.accept()); pg.on("response", lambda r: print("RESP", r.url[-30:], r.status, r.text()[:120]) if "/remove" in r.url else None)
    pg.click("#vp-comments > .vp-c-list > .vp-c-item >> button:has-text('Delete')"); pg.wait_for_function("() => !document.querySelector('#vp-comments .vp-c-item')", timeout=8000)
    ok("both are gone from the page and from storage", len(entries()) == 0, entries())
    print("-- older comments --")
    api.get(B + "/__seed"); pg.reload(); pg.wait_for_selector("#vp-comments .vp-c-more", timeout=8000)
    ok("60 comments: the newest 50 show first, with a button for older ones", pg.locator("#vp-comments .vp-c-list > .vp-c-item").count() == 50 and "60 comments" in pg.inner_text("#vp-comments h2"))
    pg.click("#vp-comments .vp-c-more"); pg.wait_for_function("() => document.querySelectorAll('#vp-comments .vp-c-list > .vp-c-item').length === 60", timeout=8000)
    ok("older comments are added above, in order, and the button goes", pg.locator("#vp-comments .vp-c-more").count() == 0 and "seeded comment number 00" in pg.inner_text("#vp-comments .vp-c-list > .vp-c-item:first-child"))
    pdata_clear = [x for x in entries()]
    print("-- the per-post switch --")
    pg.goto(B + "/blog/shut"); pg.wait_for_timeout(1500)
    ok("a post with comments off (and none yet) shows nothing", pg.locator("#vp-comments form").count() == 0 and pg.inner_text("#vp-comments").strip() == "")
    html = api.get(B + "/admin/blog/edit/hello").text()
    ok("the editor has the checkbox, ticked", 'name="comments" value="1"' in html and 'checked' in html.split('name="comments"')[1][:80])
    body = {"oldSlug": "hello", "title": "Hello", "slug": "hello", "tags": "", "status": "published", "body": "Body of hello", "comments_seen": "1"}
    api.post(B + "/admin/blog/save", form=body)
    ok("saving with the box unticked turns comments off for that post", postfile("hello").get("comments") is False)
    pg.goto(B + "/blog/hello"); pg.wait_for_selector("#vp-comments .vp-c-item", timeout=8000)
    ok("existing approved comments stay, the form is gone, it says closed", pg.locator("#vp-comments form").count() == 0 and "Comments are closed" in pg.inner_text("#vp-comments"))
    r = api.post(B + "/x-api/comments/r/submit", data=json.dumps({"post": "hello", "message": "sneaking in directly"}), headers={"Content-Type": "application/json"})
    ok("and the server refuses new ones even if the form is bypassed", r.status == 403, r.status)
    body["comments"] = "1"; api.post(B + "/admin/blog/save", form=body)
    ok("ticking the box again turns it back on (the setting is removed)", "comments" not in postfile("hello"))
    body2 = dict(body); del body2["comments_seen"]; body2["comments"] = ""
    api.post(B + "/admin/blog/save", form=body2); ok("a save that has no checkbox on screen changes nothing", "comments" not in postfile("hello"))
    pg.goto(B + "/admin/blog/preview/hello"); pg.wait_for_timeout(800)
    ok("the owner's own preview page has no comment box", pg.locator("#vp-comments").count() == 0)
    pg.goto(B + "/blog/sketch"); ok("a draft is not public (and so has no comments)", "not found" in pg.inner_text("body").lower())

    print("-- rename and delete --")
    for c in entries()[:-1]:
        api.post(B + "/admin/plugins/entries/bulk", form={"id": "comments", "c": "comments", "s": "all", "e": c["id"], "do": "delete"}); api.post(B + "/admin/plugins/entries/bulk", form={"id": "comments", "c": "comments", "s": "all", "e": c["id"], "do": "delete", "confirm": "1"})
    api.post(B + "/admin/blog/save", form={"oldSlug": "hello", "title": "Hello", "slug": "hello-renamed", "tags": "", "status": "published", "body": "Body of hello", "comments_seen": "1", "comments": "1"})
    ok("renaming a post moves its comments", all(c["v"]["post"] == "hello-renamed" for c in entries()) and len(entries()) == 1, len(entries()))
    pg.goto(B + "/blog/hello-renamed"); pg.wait_for_selector("#vp-comments .vp-c-item", timeout=8000); ok("they show under the new address", "seeded comment" in pg.inner_text("#vp-comments"))
    html = api.get(B + "/admin/blog/delete/hello-renamed").text(); ok("the delete page says its comments go too", "Its 1 comment will be deleted too" in html, html[:300])
    api.post(B + "/admin/blog/delete", form={"slug": "hello-renamed"}); ok("deleting the post deletes its comments", len(entries()) == 0)
    b.close()
print(json.dumps({"passed": sum(results), "failed": len(results) - sum(results)}))
sys.exit(0 if all(results) else 1)

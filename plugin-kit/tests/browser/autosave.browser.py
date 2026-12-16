# Real-Chromium test of the post editor's autosave and edit-conflict warning (0.26.0). The 30-second timer is run with Playwright's fake clock.
import sys, json, os
from playwright.sync_api import sync_playwright
port, posts = sys.argv[1], sys.argv[2]; B = "http://localhost:%s" % port; data = os.path.join(os.path.dirname(posts), "data")
results = []
def ok(name, cond, extra=""):
    results.append(bool(cond)); print(("PASS " if cond else "FAIL ") + name + ("" if cond else " -> " + str(extra)[:300]))
def af(name): return os.path.join(data, "autosave", "admin", name)
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(); pg = ctx.new_page(); errors = []
    pg.on("pageerror", lambda e: errors.append(str(e))); pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and "Failed to load resource" not in m.text else None)
    pg.clock.install()
    pg.goto(B + "/admin/blog/new")
    pg.fill("input[name=title]", "Typed but never saved"); pg.fill("textarea[name=body]", "Words that must not be lost")
    pg.clock.run_for(31000); pg.wait_for_timeout(800)
    ok("after 30 seconds the editor says a copy was kept", "kept automatically" in pg.inner_text("#autosave-note"), pg.inner_text("#autosave-note"))
    ok("the copy is on the server, private to this user, and nothing was published", os.path.exists(af("post-new.json")) and json.load(open(af("post-new.json")))["body"] == "Words that must not be lost" and not [f for f in os.listdir(posts)])
    pg.goto(B + "/admin/blog/new")
    ok("opening the editor again offers the unsaved text", pg.locator("text=Unsaved text found").count() == 1)
    pg.click("button:has-text('Use the unsaved text')"); pg.wait_for_load_state()
    ok("using it fills the form (nothing saved yet)", pg.input_value("input[name=title]") == "Typed but never saved" and "must not be lost" in pg.input_value("textarea[name=body]") and not os.listdir(posts))
    pg.fill("input[name=slug]", "kept-post"); pg.click("button:has-text('Save')"); pg.wait_for_url("**/admin/blog/")
    ok("Save publishes the post and clears the recovery copy", os.path.exists(os.path.join(posts, "kept-post.json")) and not os.path.exists(af("post-new.json")))
    # unchanged text is not re-sent
    pg2 = ctx.new_page(); pg2.clock.install(); pg2.goto(B + "/admin/blog/edit/kept-post"); pg2.clock.run_for(65000); pg2.wait_for_timeout(500)
    ok("an editor that has not been changed sends nothing", not os.path.exists(af("post-kept-post.json")))
    # conflict: A opens, B saves, A saves
    A = ctx.new_page(); A.goto(B + "/admin/blog/edit/kept-post"); A.fill("textarea[name=body]", "A's late change")
    Bp = ctx.new_page(); Bp.goto(B + "/admin/blog/edit/kept-post"); Bp.wait_for_timeout(30); Bp.fill("textarea[name=body]", "B was first"); Bp.click("button:has-text('Save')"); Bp.wait_for_url("**/admin/blog/")
    A.click("button:has-text('Save')"); A.wait_for_load_state()
    ok("A's late save is refused with a clear message and A's text is still in the form", "after you opened it" in A.inner_text("body") and A.input_value("textarea[name=body]") == "A's late change", A.inner_text("body")[:200])
    ok("B's version is what is saved so far", "B was first" in open(os.path.join(posts, "kept-post.json")).read())
    A.click("button:has-text('Save')"); A.wait_for_url("**/admin/blog/")
    rec = json.load(open(os.path.join(posts, "kept-post.json")))
    ok("pressing Save again replaces it, and B's text is in History", rec["body"] == "A's late change" and "B was first" in json.dumps(rec.get("history")))
    ok("no script errors in the browser", not errors, errors)
    b.close()
print(json.dumps({"passed": sum(results), "failed": len(results) - sum(results)}))
sys.exit(0 if all(results) else 1)

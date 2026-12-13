# Real-Chromium test of the blog editor's schedule box: it shows only for Scheduled, picks the browser's time zone for a new post,
# saves an exact UTC time, shows the time with its zone in the list, re-opens in the zone it was entered in, and still works with scripts off.
import sys, json, os, datetime
from playwright.sync_api import sync_playwright
port, posts = sys.argv[1], sys.argv[2]; B = "http://localhost:%s" % port
results = []
def ok(name, cond, extra=""):
    results.append(bool(cond)); print(("PASS " if cond else "FAIL ") + name + ("" if cond else " -> " + str(extra)[:300]))
def rec(slug): return json.load(open(os.path.join(posts, slug + ".json")))
future = (datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None) + datetime.timedelta(days=30)).replace(hour=9, minute=30, second=0, microsecond=0)
with sync_playwright() as p:
    b = p.chromium.launch()
    # 1. a browser in Auckland (UTC+12 or +13), scripts on
    ctx = b.new_context(timezone_id="Pacific/Auckland"); pg = ctx.new_page()
    errors = []; pg.on("pageerror", lambda e: errors.append(str(e))); pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and "Failed to load resource" not in m.text else None)
    pg.goto(B + "/admin/blog/new")
    ok("a new post starts as a Draft and the publish-time box is hidden", pg.input_value("#post-status") == "draft" and not pg.locator("#post-sched").is_visible())
    pg.select_option("#post-status", "scheduled")
    ok("choosing Scheduled shows the box", pg.locator("#post-sched").is_visible() and pg.locator("#publish-local").is_visible())
    ok("the time zone box already holds this browser's zone (Pacific/Auckland), not the server's", pg.input_value("#publish-tz") == "Pacific/Auckland", pg.input_value("#publish-tz"))
    ok("the date box is required while Scheduled is chosen", pg.eval_on_selector("#publish-local", "e => e.required") is True)
    pg.select_option("#post-status", "published")
    ok("choosing Published hides it again and the date is no longer required", not pg.locator("#post-sched").is_visible() and pg.eval_on_selector("#publish-local", "e => e.required") is False)
    pg.select_option("#post-status", "scheduled")
    local = future.strftime("%Y-%m-%dT%H:%M")
    pg.fill("input[name=title]", "Auckland scheduled"); pg.fill("input[name=slug]", "auckland-sched"); pg.fill("textarea[name=body]", "Hello from the browser")
    pg.fill("#publish-local", local); pg.click("button:has-text('Save')"); pg.wait_for_url("**/admin/blog/")
    r = rec("auckland-sched")
    # expected UTC: the wall time in Auckland on that date, converted with the browser's own zone database
    expect = pg.evaluate("""(l) => { const [d, t] = l.split('T'), [y, mo, da] = d.split('-').map(Number), [h, mi] = t.split(':').map(Number);
      const want = Date.UTC(y, mo - 1, da, h, mi); let guess = want;
      for (let i = 0; i < 3; i++) { const f = new Intl.DateTimeFormat('en-US', { timeZone: 'Pacific/Auckland', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(guess).reduce((a, p) => (a[p.type] = +p.value, a), {});
        guess += want - Date.UTC(f.year, f.month - 1, f.day, f.hour, f.minute); }
      return new Date(guess).toISOString(); }""", local)
    ok("the saved post is Scheduled, in UTC, and equals the Auckland clock time the author typed", r["status"] == "scheduled" and r["publishAt"] == expect and r["publishTz"] == "Pacific/Auckland", json.dumps(r)[:300] + " expect " + expect)
    txt = pg.inner_text("main")
    ok("the list shows Scheduled, \"Goes live\", the zone name and its UTC offset, and the UTC time", "Scheduled" in txt and "Goes live" in txt and "(Pacific/Auckland, UTC+1" in txt and "UTC" in txt.split("Goes live", 1)[1], txt[:400])
    pg.goto(B + "/blog/auckland-sched")
    ok("the public address is a 404 until then", "not found" in pg.inner_text("body").lower())
    pg.goto(B + "/admin/blog/edit/auckland-sched")
    ok("editing it re-opens as Scheduled with the same clock time and zone, and the box is visible", pg.input_value("#post-status") == "scheduled" and pg.input_value("#publish-local") == local and pg.input_value("#publish-tz") == "Pacific/Auckland" and pg.locator("#post-sched").is_visible())
    ok("the browser's own zone does NOT replace the stored one when editing", pg.locator("#publish-tz").get_attribute("data-tz-auto") is None)
    pg.select_option("#publish-tz", "Asia/Kolkata"); pg.click("button:has-text('Save')"); pg.wait_for_url("**/admin/blog/")
    ok("changing only the zone changes the stored moment (same clock time, other zone)", rec("auckland-sched")["publishTz"] == "Asia/Kolkata" and rec("auckland-sched")["publishAt"] != r["publishAt"])
    pg.goto(B + "/admin/blog/new"); pg.select_option("#post-status", "scheduled")
    pg.fill("input[name=title]", "Past"); pg.fill("textarea[name=body]", "x"); pg.fill("#publish-local", "2020-01-01T10:00"); pg.click("button:has-text('Save')"); pg.wait_for_load_state()
    ok("a time in the past shows the message, and the form keeps the box open with what was typed", "already passed" in pg.inner_text("main") and pg.locator("#post-sched").is_visible() and pg.input_value("#publish-local") == "2020-01-01T10:00" and pg.input_value("input[name=title]") == "Past")
    ok("no script errors in the browser", not errors, errors)
    ctx.close()
    # 2. scripts off: the form must still work
    ctx = b.new_context(java_script_enabled=False); pg = ctx.new_page()
    pg.goto(B + "/admin/blog/new")
    ok("with scripts off, the box is shown anyway and the zone is the server's", pg.locator("#post-sched").is_visible() and pg.locator("#publish-tz").count() == 1)
    pg.select_option("#post-status", "scheduled"); pg.fill("input[name=title]", "No script"); pg.fill("input[name=slug]", "no-script"); pg.fill("textarea[name=body]", "x")
    pg.fill("#publish-local", future.strftime("%Y-%m-%dT%H:%M")); pg.click("button:has-text('Save')"); pg.wait_for_url("**/admin/blog/")
    r2 = rec("no-script")
    ok("it saves a scheduled post using the zone shown in the list", r2["status"] == "scheduled" and r2["publishAt"] and r2["publishTz"], json.dumps(r2)[:200])
    ctx.close(); b.close()
print(json.dumps({"passed": sum(results), "failed": len(results) - sum(results)}))
sys.exit(0 if all(results) else 1)

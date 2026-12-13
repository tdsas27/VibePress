#!/usr/bin/env python3
"""Accessibility checks in real Chromium (run by a11y.e2e.js).  usage: a11y.browser.py <config.json>
Config: {port, cookies:[{name,value}], public:[paths], admin:[paths]}.  Prints one JSON line at the end: {passed, failed, detail:[...]}."""
import json, sys, os
from playwright.sync_api import sync_playwright

cfg = json.load(open(sys.argv[1]))
BASE = "http://127.0.0.1:%d" % cfg["port"]
AUDIT = open(os.path.join(os.path.dirname(__file__), "a11y.audit.js")).read()
passed = failed = 0
detail = []

def check(name, cond, why=""):
    global passed, failed
    if cond:
        passed += 1
    else:
        failed += 1
        detail.append("FAIL  %s  -> %s" % (name, why))

def new_ctx(b, **kw):
    ctx = b.new_context(viewport=kw.pop("viewport", {"width": 1280, "height": 900}), **kw)
    ctx.add_cookies([{"name": c["name"], "value": c["value"], "domain": "127.0.0.1", "path": "/"} for c in cfg["cookies"]])
    return ctx

def settle(page):
    try:
        page.wait_for_load_state("networkidle", timeout=8000)
    except Exception:
        pass
    page.wait_for_timeout(150)

def focus_ring(page):
    return page.evaluate("""() => { const e = document.activeElement; if (!e || e === document.body) return null; const s = getComputedStyle(e);
      const ring = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2; const shadow = s.boxShadow && s.boxShadow !== 'none';
      return { tag: e.tagName.toLowerCase() + (e.className ? '.' + String(e.className).split(' ')[0] : ''), ok: !!(ring || shadow), outline: s.outlineStyle + ' ' + s.outlineWidth }; }""")

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = new_ctx(b)
    # ---- every page: the rule audit
    for kind in ("public", "admin"):
        for path in cfg[kind]:
            page = ctx.new_page()
            try:
                r = page.goto(BASE + path, wait_until="load", timeout=20000)
                settle(page)
                if r is None or (r.status >= 400 and not path.endswith("404.html")):
                    check("%s %s answers" % (kind, path), False, "HTTP %s" % (r.status if r else "none"))
                    continue
                res = page.evaluate(AUDIT)
                # the same problem repeated many times on one page is reported once with a count
                agg = {}
                for v in res:
                    k = (v["rule"], v["msg"].split(":")[0] if v["rule"] == "contrast" else v["msg"])
                    agg.setdefault(k, [0, v])[0] += 1
                why = "; ".join("[%s x%d] %s | %s" % (k[0], n, v["msg"], v["el"]) for k, (n, v) in agg.items())
                check("%s page %s passes the accessibility audit" % (kind, path), not res, why[:1800])
            except Exception as e:
                check("%s %s loads" % (kind, path), False, str(e)[:300])
            finally:
                page.close()

    # ---- skip link, by keyboard, on a public page and on the dashboard
    for path in [cfg["public"][0], "/admin/"]:
        page = ctx.new_page(); page.goto(BASE + path); settle(page)
        page.keyboard.press("Tab")
        f = page.evaluate("() => { const e = document.activeElement; const r = e.getBoundingClientRect(); return { cls: e.className, top: r.top, left: r.left, text: e.textContent }; }")
        check("%s: first Tab stop is the skip link" % path, "tds-skip" in (f["cls"] or ""), str(f))
        check("%s: the skip link is on screen when focused" % path, f["top"] >= 0 and f["left"] >= 0, str(f))
        page.keyboard.press("Enter")
        a = page.evaluate("() => { const e = document.activeElement; return { id: e.id, tag: e.tagName }; }")
        check("%s: Enter on the skip link moves focus to the main content" % path, a["id"] == "main" and a["tag"] == "MAIN", str(a))
        page.keyboard.press("Tab")
        nxt = page.evaluate("() => { const e = document.activeElement; return !!(e && e.closest('main')) }")
        check("%s: the next Tab stop is inside the main content, not the header" % path, nxt, "")
        page.close()

    # ---- visible focus: Tab through the first stops of a public page and the dashboard
    for path in [cfg["public"][0], "/admin/"]:
        page = ctx.new_page(); page.goto(BASE + path); settle(page)
        miss = []
        for i in range(30):
            page.keyboard.press("Tab")
            f = focus_ring(page)
            if f and not f["ok"] and "tds-skip" not in f["tag"]:
                miss.append(f["tag"] + " " + f["outline"])
        check("%s: every one of the first 30 Tab stops shows a focus ring" % path, not miss, ", ".join(miss[:6]))
        page.close()

    # ---- the admin accordion by keyboard
    page = ctx.new_page(); page.goto(BASE + "/admin/"); settle(page)
    sums = page.locator(".adm-side summary")
    check("the sidebar has several groups", sums.count() >= 5, str(sums.count()))
    # reach the first summary with Tab, open it with Enter, close with Space
    page.focus(".adm-side summary")
    was = page.evaluate("() => document.activeElement.parentElement.open")
    page.keyboard.press("Enter")
    now = page.evaluate("() => document.activeElement.parentElement.open")
    check("Enter on a group opens or closes it", was != now, "%s -> %s" % (was, now))
    page.keyboard.press("Space")
    again = page.evaluate("() => document.activeElement.parentElement.open")
    check("Space on a group toggles it again", again == was, "%s" % again)
    page.keyboard.press("Enter")
    opened = page.evaluate("() => { const d = document.activeElement.parentElement; return d.open }")
    if opened:
        page.keyboard.press("Tab")
        inside = page.evaluate("() => document.activeElement.closest('.adm-grp ul') !== null")
        check("Tab goes from an open group's heading into its links", inside, "")
    page.close()

    # the page you are on is marked, and its group is open
    page = ctx.new_page(); page.goto(BASE + "/admin/theme/"); settle(page)
    cur = page.evaluate("() => { const a = document.querySelector('.adm-side a[aria-current=page]'); return a ? { text: a.textContent.trim(), open: a.closest('details').open } : null }")
    check("on Theme, the sidebar marks Theme as the current page", bool(cur) and "Theme" in cur["text"], str(cur))
    check("on Theme, its group is open", bool(cur) and cur["open"], str(cur))
    # custom CSS: low contrast is warned about live, and a good rule is not
    page.fill("#customcss", ".x{color:#777;background:#808080}")
    page.wait_for_timeout(200)
    msg = page.evaluate("() => document.getElementById('warn').textContent")
    check("typing low-contrast custom CSS shows a live warning", "Custom CSS" in msg and "contrast" in msg, msg[:200])
    page.fill("#customcss", ".x{color:#000;background:#fff}")
    page.wait_for_timeout(200)
    msg2 = page.evaluate("() => document.getElementById('warn').textContent")
    check("good custom CSS clears that warning", "Custom CSS" not in msg2, msg2[:200])
    page.close()

    # ---- phone width: nothing runs off the side (WCAG 1.4.10)
    ph = new_ctx(b, viewport={"width": 320, "height": 700})
    for path in ["/admin/", "/admin/theme/", "/admin/blog/", "/admin/settings/"] + cfg["public"][:2]:
        page = ph.new_page(); page.goto(BASE + path); settle(page)
        w = page.evaluate("() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })")
        wide = page.evaluate("() => Array.from(document.querySelectorAll('body *')).filter(e => e.getBoundingClientRect().right > window.innerWidth + 1 && !e.closest('[inert]')).slice(0, 4).map(e => e.tagName + '.' + e.className + '#' + e.id + ' ' + Math.round(e.getBoundingClientRect().right))") if w["sw"] > w["iw"] + 1 else []
        check("320px wide: %s has no sideways scrolling" % path, w["sw"] <= w["iw"] + 1, str(w) + " " + str(wide) + " " + str(page.evaluate("() => { const a = document.querySelector('.adm-shell'); const m = document.querySelector('main'); return a ? [getComputedStyle(a).gridTemplateColumns, a.getBoundingClientRect().width, m.getBoundingClientRect().width] : null }")))
        page.close()
    ph.close()

    # ---- reduced motion and high-contrast modes
    rm = new_ctx(b, reduced_motion="reduce")
    page = rm.new_page(); page.goto(BASE + cfg["public"][0]); settle(page)
    an = page.evaluate("() => { const e = document.querySelector('.bubble'); return e ? getComputedStyle(e).animationName : 'none'; }")
    check("reduced motion: the rainbow lettering stands still", an == "none", an)
    rm.close()
    fc = b.new_context(forced_colors="active")
    page = fc.new_page(); page.goto(BASE + cfg["public"][0]); settle(page)
    fill = page.evaluate("() => { const e = document.querySelector('.bubble'); return e ? getComputedStyle(e).webkitTextFillColor : ''; }")
    check("forced colours: the lettering is not transparent", "0, 0, 0, 0" not in fill and fill != "transparent", fill)
    fc.close()
    b.close()

print(json.dumps({"passed": passed, "failed": failed, "detail": detail}))
sys.exit(0 if not failed else 1)

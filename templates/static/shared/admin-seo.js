/* "Search and sharing" panel (0.28.0): length counters and two live previews, a search result and a share card, drawn from the typed fields.
   Everything is made with textContent, so nothing typed can become markup, and nothing is requested from any other address. */
(function () {
  var box = document.getElementById("seo-box"); if (!box) return;
  var form = box.form, q = function (n) { return form.elements[n]; };
  var site = box.getAttribute("data-site") || "", brand = box.getAttribute("data-brand") || "";
  var searchBox = box.querySelector('[data-preview="search"]'), shareBox = box.querySelector('[data-preview="share"]');
  var clip = function (s, n) { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, "") + "\u2026" : s; };
  var el = function (tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  var path = function () { var s = q("slug"), t = q("title"); var v = s && s.value.trim() ? s.value.trim() : (t ? t.value.trim() : ""); v = v.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""); return "/blog/" + (v || "your-post"); };
  var draw = function () {
    var title = (q("seoTitle").value.trim() || (q("title") ? q("title").value.trim() : "") || "Untitled");
    var desc = q("seoDesc").value.trim() || (q("body") ? clip(q("body").value.replace(/[#*_`>\[\]()!-]/g, " "), 160) : "");
    var shown = title + (brand ? " | " + brand : ""), can = q("canonical").value.trim() || site + path();
    searchBox.textContent = ""; searchBox.appendChild(el("span", "u", can.replace(/^https?:\/\//, "")));
    searchBox.appendChild(el("b", "", clip(shown, 60))); searchBox.appendChild(el("span", "", clip(desc, 160)));
    shareBox.textContent = "";
    var pic = q("ogImage").value; if (/^\/uploads\/[0-9a-f]{16}\.\w+$/.test(pic)) { var im = el("img"); im.src = pic; im.alt = ""; im.width = 480; shareBox.appendChild(im); }
    shareBox.appendChild(el("span", "u", (site || "").replace(/^https?:\/\//, "")));
    shareBox.appendChild(el("b", "", clip(title, 70))); shareBox.appendChild(el("span", "", clip(desc, 120)));
    box.querySelectorAll("[data-count-for]").forEach(function (c) {
      var f = q(c.getAttribute("data-count-for")), max = +c.getAttribute("data-max"), n = f.value.length;
      c.textContent = "(" + n + " of " + max + ")"; c.className = "count" + (n > max * 0.95 ? " over" : "");
    });
  };
  ["seoTitle", "seoDesc", "ogImage", "canonical", "title", "slug", "body"].forEach(function (n) { var f = q(n); if (f) { f.addEventListener("input", draw); f.addEventListener("change", draw); } });
  draw();
})();

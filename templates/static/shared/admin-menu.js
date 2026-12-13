/* Admin > Menu editor: a tree of rows. Each row has up / down, "under the link above" (->), "back up a level" (<-), add a link under it, and remove.
   The page posts one JSON text (field "nav") made from the rows when the form is sent. */
(function () {
  var list = document.getElementById("mlist"); if (!list) return;
  var max = +list.getAttribute("data-max") || 20, maxDepth = +list.getAttribute("data-depth") || 4, maxTotal = +list.getAttribute("data-total") || 100, items = [];
  try { items = JSON.parse(list.getAttribute("data-items") || "[]"); } catch (e) {}
  var live = document.createElement("p"); live.className = "meta"; live.setAttribute("role", "status"); live.style.minHeight = "1.2em"; list.parentNode.insertBefore(live, list.nextSibling);
  function say(t) { live.textContent = t; }
  function btn(act, text) { var b = document.createElement("button"); b.type = "button"; b.setAttribute("data-act", act); b.textContent = text; return b; }
  function items_(ul) { return Array.prototype.filter.call(ul.children, function (c) { return c.classList.contains("mitem"); }); }
  function subOf(li) { return li.querySelector(":scope > ul.msub"); }
  function levelOf(li) { var n = 1, p = li.parentNode; while (p && p !== list) { if (p.classList && p.classList.contains("mitem")) n++; p = p.parentNode; } return n; }
  function heightOf(li) { var s = subOf(li), h = 1; if (s) items_(s).forEach(function (c) { h = Math.max(h, 1 + heightOf(c)); }); return h; }
  function total() { return list.querySelectorAll(".mitem").length; }
  function nameOf(li) { var v = li.querySelector(":scope > .mrow input[data-f=label]").value.trim(); return v || "this link"; }
  function row(it) {
    it = it || {};
    var li = document.createElement("li"); li.className = "mitem";
    var r = document.createElement("div"); r.className = "mrow";
    var lev = document.createElement("span"); lev.className = "mlev";
    var a = document.createElement("input"); a.setAttribute("data-f", "label"); a.maxLength = 40; a.placeholder = "Label"; a.value = it.label || "";
    var h = document.createElement("input"); h.setAttribute("data-f", "href"); h.className = "mh"; h.maxLength = 300; h.placeholder = "/page/ or https://... (can be empty if links go under it)"; h.value = it.href || "";
    r.appendChild(lev); r.appendChild(a); r.appendChild(h);
    r.appendChild(btn("up", "\u2191")); r.appendChild(btn("down", "\u2193")); r.appendChild(btn("out", "\u2190")); r.appendChild(btn("in", "\u2192")); r.appendChild(btn("add", "+ Under")); r.appendChild(btn("del", "\u2715"));
    li.appendChild(r);
    if (it.children && it.children.length) { var u = document.createElement("ul"); u.className = "msub"; it.children.forEach(function (c) { u.appendChild(row(c)); }); li.appendChild(u); }
    return li;
  }
  /* refresh labels, level text and which buttons make sense */
  function refresh() {
    Array.prototype.forEach.call(list.querySelectorAll(".mitem"), function (li) {
      var r = li.querySelector(":scope > .mrow"), n = nameOf(li), d = levelOf(li), sib = li.parentNode, prev = li.previousElementSibling, next = li.nextElementSibling;
      r.querySelector(".mlev").textContent = d === 1 ? "Top" : "Level " + d;
      r.querySelector("input[data-f=label]").setAttribute("aria-label", "Label, level " + d);
      r.querySelector("input[data-f=href]").setAttribute("aria-label", "Address, " + n);
      var set = function (act, label, off) { var b = r.querySelector('[data-act="' + act + '"]'); b.setAttribute("aria-label", label + ": " + n); b.disabled = !!off; b.title = label; };
      set("up", "Move up", !prev); set("down", "Move down", !next);
      set("out", "Move out one level", d === 1);
      set("in", "Put under the link above", !prev || d + heightOf(li) > maxDepth);
      set("add", "Add a link under", d >= maxDepth);
      set("del", "Remove", false);
    });
    list.querySelectorAll("ul.msub").forEach(function (u) { if (!u.children.length) u.remove(); });
  }
  function build() { items.forEach(function (i) { list.appendChild(row(i)); }); refresh(); }
  function room(top) {
    if (total() >= maxTotal) { alert("The menu can hold " + maxTotal + " links in all."); return false; }
    if (top && list.children.length >= max) { alert("The top of the menu can hold " + max + " links. Put one under another to make a drop-down."); return false; }
    return true;
  }
  function focusAct(li, act) { var b = li.querySelector(':scope > .mrow [data-act="' + act + '"]'); if (b && !b.disabled) b.focus(); else li.querySelector(":scope > .mrow input").focus(); }
  list.addEventListener("input", function (e) { if (e.target.getAttribute("data-f") === "label") refresh(); });
  list.addEventListener("click", function (e) {
    var b = e.target.closest("button[data-act]"); if (!b) return;
    var li = b.closest(".mitem"), act = b.getAttribute("data-act"), n = nameOf(li), par = li.parentNode;
    if (act === "del") {
      var kids = subOf(li) ? items_(subOf(li)).length : 0;
      if (kids && !confirm("Remove \"" + n + "\" and the " + kids + " link" + (kids === 1 ? "" : "s") + " under it?")) return;
      var nx = li.nextElementSibling || li.previousElementSibling || par.closest(".mitem"); li.remove(); refresh(); say("Removed " + n + ".");
      if (nx) focusAct(nx, "del"); else document.getElementById("mblank").focus(); return;
    }
    if (act === "up" && li.previousElementSibling) { par.insertBefore(li, li.previousElementSibling); say("Moved " + n + " up."); }
    else if (act === "down" && li.nextElementSibling) { par.insertBefore(li.nextElementSibling, li); say("Moved " + n + " down."); }
    else if (act === "in" && li.previousElementSibling) {
      var p = li.previousElementSibling; if (levelOf(li) + heightOf(li) > maxDepth) return;
      var s = subOf(p); if (!s) { s = document.createElement("ul"); s.className = "msub"; p.appendChild(s); } s.appendChild(li); say("Put " + n + " under " + nameOf(p) + ".");
    }
    else if (act === "out" && levelOf(li) > 1) {
      var owner = par.closest(".mitem"); owner.parentNode.insertBefore(li, owner.nextElementSibling); say("Moved " + n + " out one level.");
    }
    else if (act === "add") {
      if (levelOf(li) >= maxDepth || !room(false)) return;
      var s2 = subOf(li); if (!s2) { s2 = document.createElement("ul"); s2.className = "msub"; li.appendChild(s2); }
      var c = row({}); s2.appendChild(c); refresh(); c.querySelector("input").focus(); say("Added a link under " + n + "."); return;
    }
    refresh(); focusAct(li, act);
  });
  document.getElementById("madd").addEventListener("click", function () {
    var s = document.getElementById("mpick"), o = s.options[s.selectedIndex]; if (!o || !room(true)) return;
    list.appendChild(row({ label: o.text.replace(/\s*\([^)]*\)\s*$/, ""), href: o.value })); refresh();
  });
  document.getElementById("mblank").addEventListener("click", function () { if (!room(true)) return; var r = row({}); list.appendChild(r); refresh(); r.querySelector("input").focus(); });
  function collect(ul) {
    return items_(ul).map(function (li) {
      var r = li.querySelector(":scope > .mrow"), o = { label: r.querySelector("input[data-f=label]").value, href: r.querySelector("input[data-f=href]").value }, s = subOf(li), c = s ? collect(s) : [];
      if (c.length) o.children = c; return o;
    });
  }
  document.getElementById("menuform").addEventListener("submit", function () { document.getElementById("mnav").value = JSON.stringify(collect(list)); });
  build();
})();

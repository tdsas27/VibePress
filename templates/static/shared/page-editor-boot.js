/* Starts the visual page editor on Admin > Pages > Edit / New. Kept in its own file because the admin only allows scripts from this site. */
(function () {
  var root = document.getElementById("pe-app"); if (!root || !window.PageEditor) return;
  var api = root.getAttribute("data-api"), id = root.getAttribute("data-id") || "", back = root.getAttribute("data-back");
  var token = function () { var i = document.querySelector("#pe-csrf [name=_csrf]"); return i ? i.value : ""; };
  var el = function (tag, attrs, kids) { var n = document.createElement(tag); Object.keys(attrs || {}).forEach(function (k) { if (k === "text") n.textContent = attrs[k]; else n.setAttribute(k, attrs[k]); }); (kids || []).forEach(function (c) { n.appendChild(c); }); return n; };
  var say = function (msg) { root.textContent = ""; root.appendChild(el("p", { style: "padding:1rem", text: msg })); root.appendChild(el("p", { style: "padding:0 1rem" }, [el("a", { href: back, text: "Back to Pages" })])); };

  function call(url, opts) {                                                   // one place that turns every failure into a plain sentence
    return fetch(url, Object.assign({ credentials: "same-origin" }, opts)).then(function (r) {
      var json = /json/.test(r.headers.get("content-type") || "");
      if (r.status === 403) throw new Error("This form expired. Copy your work, reload the page, and save again.");
      if (!json) throw new Error("You may have been signed out. Sign in again in another tab, then save.");
      return r.json().then(function (j) { if (!r.ok || !j.ok) { var e = new Error(j.error || "The server refused the request."); if (j.conflict) { e.conflict = true; e.updated = j.updated; } throw e; } return j; });
    });
  }

  call(api + (id ? "/page/" + encodeURIComponent(id) : "/new")).then(function (d) {
    var page = d.page, ed = null, base = page.base || "";
    var f = {};
    var field = function (name, label, node) { f[name] = node; return el("label", { class: "pe-f" }, [el("span", { text: label }), node]); };
    var input = function (v, max) { var n = el("input", { type: "text", maxlength: String(max) }); n.value = v; return n; };
    var select = function (opts, v) { var n = el("select"); opts.forEach(function (o) { var x = el("option", { value: o[0], text: o[1] }); if (o[0] === v) x.selected = true; n.appendChild(x); }); return n; };

    var side = el("div", { class: "pe-set" }, [
      el("a", { href: back, class: "pe-back", text: "\u2190 All pages" }),
      el("h2", { text: "Page settings" }),
      field("section", "Where should it go?", select(d.sections.map(function (s) { return [s.key, s.name]; }), page.section)),
      field("title", "Title", input(page.title, 100)),
      field("slug", "Web address name (blank = from title)", input(page.slug, 60)),
      field("description", "Short description (card and search results)", input(page.description, 200)),
      field("icon", "Card icon (an emoji, optional)", input(page.icon, 8)),
      field("status", "Status", select([["published", "Published"], ["draft", "Draft (hidden)"]], page.status)),
      field("wrap", "Site header, footer and theme", select([["1", "Added (recommended)"], ["0", "Not added: save exactly what I built"]], page.wrap ? "1" : "0")),
      el("p", { class: "pe-addr", text: "" }),
      el("a", { class: "pe-view", href: page.path || "#", target: "_blank", rel: "noopener", text: "View page" })
    ]);
    if (d.blocks && d.blocks.length) {                                         // reusable blocks (Admin > Blocks): insert a tag at the cursor
      var pick = select(d.blocks.map(function (b) { return [b.name, b.title]; }), d.blocks[0].name), ins = el("button", { type: "button", class: "pe-blk", text: "Insert at the cursor" });
      ins.addEventListener("click", function () { if (ed && pick.value) ed.insertText("{{block:" + pick.value + "}}"); });
      side.appendChild(el("h2", { text: "Reusable blocks" })); side.appendChild(pick); side.appendChild(ins);
      side.appendChild(el("p", { class: "pe-note", text: "A block is written once in Admin > Blocks and shows wherever its tag is. Put the tag on a line of its own to bring in the whole block." }));
    }
    if (page.kind === "text") side.appendChild(el("p", { class: "pe-note", text: "This page was written in Markdown. Saving it here turns it into an HTML page; the original Markdown is kept." }));
    var addr = side.querySelector(".pe-addr"), view = side.querySelector(".pe-view");
    var showAddr = function (p) { addr.textContent = p ? "Address: " + p : "Not saved yet"; if (p) { view.href = p; view.hidden = false; } else view.hidden = true; };
    showAddr(page.path);

    ed = PageEditor.mount(root, {
      pages: [{ id: page.id, title: page.title || "New page", path: page.path, html: page.html }],
      side: side,
      onSave: function (p) {
        var title = f.title.value.trim();
        return call(api + "/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
          _csrf: token(), id: p.id || "", base: base, html: p.html, title: title, section: f.section.value, slug: f.slug.value, description: f.description.value, icon: f.icon.value, status: f.status.value, wrap: f.wrap.value === "1" }) })
          .then(function (j) { if (j.updated) base = j.updated; showAddr(j.path); if (history.replaceState && !id) { id = j.id; history.replaceState(null, "", location.pathname.replace(/\/new\/?$/, "/edit/" + j.id)); } return { id: j.id, path: j.path, title: j.title }; })
          .catch(function (e) { if (e.conflict && e.updated) base = e.updated; throw e; });   // pressing Save again then replaces the other version (kept in History)
      },
      onUpload: function (file) {
        var fd = new FormData(); fd.append("_csrf", token()); fd.append("image", file);
        return call(api + "/upload", { method: "POST", body: fd }).then(function (j) { return j.url; });
      }
    });
    side.addEventListener("input", function () { ed.markDirty(); if (f.title.value.trim()) ed.setMeta({ title: f.title.value.trim() }); });
    side.addEventListener("change", function () { ed.markDirty(); });
    if (d.autosave && d.autosave.html) {                                       // unsaved text from an earlier visit (a private copy, never published)
      var a = d.autosave, t = new Date(a.savedAt).toISOString().slice(11, 16) + " UTC";
      var use = el("button", { type: "button", class: "pe-blk", text: "Use the unsaved text" });
      use.addEventListener("click", function () { ed.loadHTML(a.html); if (a.title) { f.title.value = a.title; ed.setMeta({ title: a.title }); } box.remove(); });
      var box = el("div", { class: "pe-note" }, [el("strong", { text: "Unsaved text found. " }), document.createTextNode("A copy kept automatically at " + t + " is newer than this page. "), use]);
      side.insertBefore(box, side.firstChild);
    }
    var lastKey = null;
    setInterval(function () {                                                  // every 30 seconds, if something changed: a private recovery copy
      if (!ed.isDirty()) return;
      var html = ed.getHTML(), key = html + "\u0001" + f.title.value.trim(); if (!html || key === lastKey) return; lastKey = key;
      call(api + "/autosave", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ _csrf: token(), id: id, base: base, html: html, title: f.title.value.trim() }) }).catch(function () { lastKey = null; });
    }, 30000);
    window.addEventListener("beforeunload", function (e) { if (ed.isDirty()) { e.preventDefault(); e.returnValue = ""; } });
  }).catch(function (e) { say(e.message || "The page could not be loaded."); });
})();

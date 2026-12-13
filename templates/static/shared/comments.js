/* Comments under a blog post. Part of VibePress; it talks to the "comments" plugin at /x-api/comments/r/.
   Everything the server sends is put on the page as plain text (textContent), never as HTML.
   After you send a comment this browser keeps a random edit key for a short time (localStorage, key "vpc-edit"); the server keeps only a one-way hash of it. */
(function () {
  var box = document.getElementById("vp-comments");
  if (!box || !/^[a-z0-9-]{1,80}$/.test(box.getAttribute("data-post") || "")) return;
  var post = box.getAttribute("data-post"), api = "/x-api/comments/r", tok = "", sitekey = "", open = false, hold = true, canEdit = false, total = 0, shown = [], more = false, keys = readKeys(), notice = "";

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function when(iso) { var d = new Date(iso); return isNaN(d) ? "" : d.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }); }
  function getJson(url) { return fetch(url, { headers: { Accept: "application/json" } }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, status: r.status, d: d }; }); }); }
  function postJson(path, body) { return fetch(api + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(function (r) { return r.json().then(function (x) { return { ok: r.ok, x: x }; }); }); }
  function readKeys() { try { var k = JSON.parse(localStorage.getItem("vpc-edit") || "{}"), now = Date.now(), out = {}; for (var id in k) if (k[id] && k[id].until > now && /^[a-f0-9]{10}$/.test(id)) out[id] = k[id]; return out; } catch (e) { return {}; } }
  function saveKeys() { try { localStorage.setItem("vpc-edit", JSON.stringify(keys)); } catch (e) {} }
  function mineKey(id) { var k = keys[id]; return k && k.post === post && k.until > Date.now() ? k : null; }

  function refreshToken() { return getJson(api + "/thread?post=" + encodeURIComponent(post)).then(function (r) { if (r.ok && r.d.tok) tok = r.d.tok; }).catch(function () {}); }
  function load() { shown = []; return fetch1(0, true); }
  function fetch1(skip, replace) {
    var pend = Object.keys(keys).filter(function (id) { return keys[id].post === post && keys[id].pending; }).slice(0, 10);
    return getJson(api + "/thread?post=" + encodeURIComponent(post) + (skip ? "&skip=" + skip : "") + (pend.length ? "&mine=" + pend.join(",") : "")).then(function (r) {
      if (!r.ok) return; var d = r.d;
      if (d.gone && d.gone.length) { d.gone.forEach(function (id) { delete keys[id]; }); saveKeys(); }      // comments that were deleted (or removed with their parent) are forgotten here too
      open = d.open; hold = d.hold; canEdit = d.edit; total = d.total; more = d.more; if (d.tok) { tok = d.tok; sitekey = d.sitekey || ""; }
      shown = replace ? d.items : d.items.concat(shown); render();
    }).catch(function () {});
  }

  function render() {
    keys = readKeys(); box.textContent = "";
    var waiting = Object.keys(keys).filter(function (id) { return keys[id].post === post && keys[id].pending && !seen(id); });
    if (!open && !shown.length && !waiting.length) return;                    // closed and nothing to show: leave the page alone
    box.appendChild(el("h2", "vp-c-title", total === 0 ? "Comments" : total === 1 ? "1 comment" : total + " comments"));
    if (more) { var older = el("button", "vp-c-more", "Show older comments"); older.type = "button"; older.addEventListener("click", function () { older.disabled = true; fetch1(shown.length, false); }); box.appendChild(older); }
    var list = el("ul", "vp-c-list");
    shown.forEach(function (c) { list.appendChild(item(c, false)); });
    if (shown.length) box.appendChild(list);
    waiting.forEach(function (id) { box.appendChild(waitingBox(id)); });
    if (!open) { box.appendChild(el("p", "meta", "Comments are closed.")); return; }
    box.appendChild(form({ parent: "" }));
  }
  function seen(id) { return shown.some(function (c) { return c.id === id || c.replies.some(function (r) { return r.id === id; }); }); }

  function item(c, isReply) {
    var li = el("li", "card vp-c-item" + (isReply ? " vp-c-reply" : "")), who = el("strong", "", c.name || "Anonymous");
    li.appendChild(who); li.appendChild(el("span", "meta", " \u00b7 " + when(c.at))); li.appendChild(el("p", "vp-c-text", c.message));
    var acts = el("p", "vp-c-acts"), slot = el("div", "vp-c-slot");
    if (open && !isReply) acts.appendChild(link("Reply", function () { toggle(slot, function () { return form({ parent: c.id, compact: true, done: function () { slot.textContent = ""; } }); }); }));
    var k = mineKey(c.id); if (k && canEdit) { acts.appendChild(link("Edit", function () { toggle(slot, function () { return form({ edit: c.id, text: c.message, name: c.name }); }); })); acts.appendChild(link("Delete", function () { remove(c.id); })); }
    if (acts.childNodes.length) li.appendChild(acts); li.appendChild(slot);
    if (c.replies && c.replies.length) { var ul = el("ul", "vp-c-list vp-c-replies"); c.replies.forEach(function (r) { ul.appendChild(item(r, true)); }); li.appendChild(ul); }
    return li;
  }
  function link(text, fn) { var b = el("button", "vp-c-link", text); b.type = "button"; b.addEventListener("click", fn); return b; }
  function toggle(slot, make) { if (slot.firstChild) { slot.textContent = ""; return; } slot.appendChild(make()); }
  function waitingBox(id) {
    var k = keys[id], d = el("div", "card vp-c-item vp-c-waiting"); d.appendChild(el("strong", "", k.name || "Anonymous")); d.appendChild(el("span", "meta", " \u00b7 waiting for approval (only you can see this)"));
    d.appendChild(el("p", "vp-c-text", k.message)); var acts = el("p", "vp-c-acts"), slot = el("div", "vp-c-slot");
    if (canEdit) { acts.appendChild(link("Edit", function () { toggle(slot, function () { return form({ edit: id, text: k.message, name: k.name }); }); })); acts.appendChild(link("Delete", function () { remove(id); })); }
    d.appendChild(acts); d.appendChild(slot); return d;
  }
  function remove(id) {
    var k = mineKey(id); if (!k || !window.confirm("Delete this comment?")) return;
    postJson("/remove", { post: post, id: id, tok: k.tok }).then(function (r) { if (r.ok || r.x.error) { delete keys[id]; saveKeys(); load(); } });
  }

  function form(o) {
    var editing = !!o.edit, f = el("form", "vp-c-form card"), msg = el("p", "meta vp-c-status"), widget = null; msg.setAttribute("aria-live", "polite"); if (!editing && !o.parent) msg.textContent = notice;   // the thank-you survives the list being redrawn
    f.appendChild(el("h3", "", editing ? "Change your comment" : o.parent ? "Reply" : "Leave a comment"));
    var l1 = el("label", "", "Name (optional)"), name = el("input"); name.name = "name"; name.maxLength = 60; name.autocomplete = "nickname"; name.value = o.name || ""; l1.appendChild(name);
    var l2 = el("label", "", "Comment"), text = el("textarea"); text.name = "message"; text.rows = o.compact ? 3 : 5; text.maxLength = 1000; text.required = true; text.value = o.text || ""; l2.appendChild(text);
    var hp = el("div", "hp"); hp.setAttribute("aria-hidden", "true"); var l3 = el("label", "", "Website"), site = el("input"); site.name = "website"; site.tabIndex = -1; site.autocomplete = "off"; l3.appendChild(site); hp.appendChild(l3);
    var go = el("button", "", editing ? "Save change" : "Send comment"); go.type = "submit";
    f.appendChild(l1); f.appendChild(l2); if (!editing) f.appendChild(hp);
    if (sitekey && !editing) { var cf = el("div", "vp-c-human"); f.appendChild(cf); human(cf, function (w) { widget = w; }); }
    f.appendChild(go); f.appendChild(msg);
    f.appendChild(el("p", "meta", (hold || editing ? "Comments are checked before they show. " : "") + "Plain text only; links are not made clickable."));
    f.addEventListener("submit", function (e) {
      e.preventDefault(); go.disabled = true; notice = ""; msg.textContent = "Sending...";
      var body = editing ? { post: post, id: o.edit, tok: (keys[o.edit] || {}).tok, name: name.value, message: text.value } : { post: post, name: name.value, message: text.value, website: site.value, tok: tok };
      if (!editing && o.parent) body.parent = o.parent;
      if (widget !== null && window.turnstile) body["cf-turnstile-response"] = window.turnstile.getResponse(widget) || "";
      postJson(editing ? "/edit" : "/submit", body).then(function (r) {
        go.disabled = false;
        if (!r.ok) { msg.textContent = r.x.error || "Something went wrong. Please try again."; if (r.x.retry) refreshToken(); if (widget !== null && window.turnstile) window.turnstile.reset(widget); return; }
        if (editing) { var k = keys[o.edit]; if (k) { k.name = name.value; k.message = text.value; k.pending = r.x.pending; saveKeys(); } notice = r.x.pending ? "Saved. It will show once it has been approved." : "Saved."; return load(); }
        if (r.x.edit && r.x.id) { keys[r.x.id] = { post: post, tok: r.x.edit, until: r.x.until, pending: !!r.x.pending, name: name.value, message: text.value }; saveKeys(); }
        text.value = ""; notice = msg.textContent = r.x.pending ? "Thank you! Your comment will show once it has been approved." : "Thank you! Your comment is now showing.";
        if (widget !== null && window.turnstile) window.turnstile.reset(widget);
        if (o.done) o.done(); load();
      }).catch(function () { go.disabled = false; msg.textContent = "The comment could not be sent. Check your connection and try again."; });
    });
    return f;
  }
  function human(holder, got) {                                              // optional Cloudflare Turnstile, the same check as the feedback form
    function draw() { got(window.turnstile.render(holder, { sitekey: sitekey })); }
    if (window.turnstile) return draw();
    var s = document.createElement("script"); s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; s.async = true; s.onload = draw; document.head.appendChild(s);
  }
  load();
})();

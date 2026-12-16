/* Autosave for the post editor (0.26.0): every 30 seconds, if the text changed, a private recovery copy is sent to the server.
   It never publishes anything and never enters History. Kept in its own file because the admin only allows scripts from this site. */
(function () {
  var form = document.querySelector("form[data-autosave]"); if (!form || !window.fetch) return;
  var url = form.getAttribute("data-autosave"), note = document.getElementById("autosave-note");
  var fields = ["oldSlug", "base", "title", "tags", "body", "_csrf"], last = null, busy = false, leaving = false;
  var snap = function () { var o = {}; fields.forEach(function (n) { var e = form.elements[n]; o[n] = e ? e.value : ""; }); return o; };
  var key = function (o) { return o.title + "\u0001" + o.tags + "\u0001" + o.body; };
  last = key(snap());                                                         // what is on screen when the page opens is not "changed"
  form.addEventListener("submit", function () { leaving = true; });
  var send = function () {
    if (busy || leaving) return; var o = snap(), k = key(o);
    if (k === last || (!o.title.trim() && !o.body.trim())) return;
    busy = true;
    var body = new URLSearchParams(); fields.forEach(function (n) { body.set(n, o[n]); });
    fetch(url, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: body.toString() })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok && j.ok }; }); })
      .then(function (r) { if (r.ok) { last = k; if (note) note.textContent = "Draft kept automatically at " + new Date().toTimeString().slice(0, 5) + " (only you can see this copy; press Save to keep it)."; } else if (note) note.textContent = "The automatic copy could not be kept. Press Save to keep your work."; })
      .catch(function () { if (note) note.textContent = "The automatic copy could not be kept (no connection?). Press Save to keep your work."; })
      .then(function () { busy = false; });
  };
  setInterval(send, 30000);
})();

/* Blog editor (Admin > Blog): shows the "Publish time" box only when Status is Scheduled, and for a post that has no time zone yet
   pre-selects the time zone of this browser. Without this script the form still works: the box is always shown and the server's zone is used. */
(function () {
  var status = document.getElementById("post-status"), box = document.getElementById("post-sched"), tz = document.getElementById("publish-tz"), when = document.getElementById("publish-local");
  if (!status || !box) return;
  function sync() { var on = status.value === "scheduled"; box.hidden = !on; if (when) when.required = on; }
  status.addEventListener("change", sync); sync();
  if (tz && tz.getAttribute("data-tz-auto")) {
    try {
      var mine = Intl.DateTimeFormat().resolvedOptions().timeZone;
      for (var i = 0; i < tz.options.length; i++) if (tz.options[i].value === mine) { tz.selectedIndex = i; break; }
    } catch (e) { /* keep the server's zone */ }
  }
})();

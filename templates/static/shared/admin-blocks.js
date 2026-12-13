/* Blog editor: the "Insert at the cursor" button puts the tag of the chosen reusable block into the text box. */
document.addEventListener("click", function (e) {
  var b = e.target.closest && e.target.closest("#vp-block-insert"); if (!b) return;
  var sel = document.getElementById("vp-block-pick"), box = document.querySelector("textarea[name=" + (b.getAttribute("data-target") || "body") + "]");
  if (!sel || !box || !sel.value) return;
  var tag = "{{block:" + sel.value + "}}", s = box.selectionStart, t = box.selectionEnd, v = box.value;
  if (typeof s !== "number") { s = t = v.length; }
  var before = v.slice(0, s), after = v.slice(t), lead = before && !/\n$/.test(before) ? "\n\n" : "", trail = after && !/^\n/.test(after) ? "\n\n" : "";   // on a line of its own, so the whole block comes in
  box.value = before + lead + tag + trail + after;
  var at = (before + lead + tag).length; box.focus(); box.setSelectionRange(at, at);
  box.dispatchEvent(new Event("input", { bubbles: true }));
});

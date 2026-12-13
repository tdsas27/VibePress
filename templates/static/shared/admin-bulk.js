/* Admin lists with tick boxes: one box ticks or unticks every entry on the page. Works without it too (tick each box). */
document.addEventListener("change", function (e) {
  var t = e.target;
  if (!t || !t.hasAttribute || !t.hasAttribute("data-select-all")) return;
  var boxes = document.querySelectorAll('input[type="checkbox"][name="e"]');
  for (var i = 0; i < boxes.length; i++) boxes[i].checked = t.checked;
});

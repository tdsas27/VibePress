/* Admin > Images: when pictures are chosen, show one row per picture with a preview, a description box and a "decorative" tick.
   Without this script the form still works: it has one description box that is used for every picture chosen. */
(function () {
  var input = document.getElementById("img-files"), box = document.getElementById("img-rows"), single = document.getElementById("img-single");
  if (!input || !box) return;
  var require_ = input.getAttribute("data-require") === "1", urls = [];
  function el(tag, attrs, text) { var e = document.createElement(tag); for (var k in attrs) e.setAttribute(k, attrs[k]); if (text) e.textContent = text; return e; }
  function sync(row) {
    var dec = row.querySelector("input[type=checkbox]"), alt = row.querySelector("input[type=text]");
    alt.disabled = dec.checked; if (dec.checked) alt.value = "";
    if (require_) alt.required = !dec.checked;
  }
  input.addEventListener("change", function () {
    urls.forEach(function (u) { URL.revokeObjectURL(u); }); urls = []; box.textContent = "";
    var files = input.files || [];
    if (single) single.style.display = files.length ? "none" : "";
    var s = document.getElementById("img-alt-all"); if (s) s.required = false;
    for (var i = 0; i < files.length; i++) {
      var f = files[i], row = el("div", { "class": "row imgrow" }), u = URL.createObjectURL(f); urls.push(u);
      var im = el("img", { src: u, alt: "", width: "64", height: "64", style: "object-fit:cover;border-radius:.6rem" });
      var name = el("span", { "class": "meta" }, f.name + " (" + Math.max(1, Math.round(f.size / 1024)) + " KB)");
      var alt = el("input", { type: "text", name: "alt_" + i, maxlength: "150", placeholder: "Describe the picture", "aria-label": "Description of " + f.name, size: "34" });
      var lab = el("label", { "class": "meta" }); var dec = el("input", { type: "checkbox", name: "decorative_" + i, value: "1" }); lab.appendChild(dec); lab.appendChild(document.createTextNode(" Decorative (nothing to describe)"));
      row.appendChild(im); row.appendChild(name); row.appendChild(alt); row.appendChild(lab); box.appendChild(row);
      dec.addEventListener("change", (function (r) { return function () { sync(r); }; })(row)); sync(row);
    }
  });
})();

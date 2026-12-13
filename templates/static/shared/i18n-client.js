/* VibePress admin language (0.22.0): translates the words that the admin's browser scripts draw (page editor, menu editor, schedule, ...).
   The server has already translated the page itself; this reads the dictionary the page carries (<script id="vp-dict" type="application/json">:
   English text -> translation) and does the same for text and attributes that appear later. It only ever sets textContent and attribute values. */
(function () {
  var el = document.getElementById("vp-dict"); if (!el) return;
  var dict; try { dict = JSON.parse(el.textContent); } catch (e) { return; }
  if (!dict || typeof dict !== "object") return;
  var SKIP = /^(SCRIPT|STYLE|TEXTAREA|PRE|CODE|NOSCRIPT)$/, ATTRS = ["placeholder", "title", "aria-label", "alt"], busy = false;
  var has = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
  function look(key) {
    if (has(dict, key)) return dict[key];
    var nums = key.match(/\d+/g); if (!nums) return undefined;
    var pat = key.replace(/\d+/g, "{n}"); if (!has(dict, pat)) return undefined;
    var i = 0; return dict[pat].replace(/\{(n|[1-9])\}/g, function (m, k) { var v = k === "n" ? nums[i++] : nums[+k - 1]; return v === undefined ? m : v; });
  }
  function skipped(n) { for (; n && n !== document.body; n = n.parentNode) { if (n.nodeType === 1 && (SKIP.test(n.nodeName) || n.hasAttribute("data-nolang") || n.id === "vp-dict")) return true; } return false; }
  function text(n) {
    var m = /^(\s*)([\s\S]*?)(\s*)$/.exec(n.nodeValue); if (!m[2] || !/[A-Za-z\u00c0-\u024f]/.test(m[2])) return;
    var v = look(m[2].replace(/\s+/g, " ")); if (v !== undefined && v !== m[2]) n.nodeValue = m[1] + v + m[3];
  }
  function attrs(e) {
    for (var i = 0; i < ATTRS.length; i++) { var a = e.getAttribute && e.getAttribute(ATTRS[i]); if (a) { var v = look(a.replace(/\s+/g, " ").trim()); if (v !== undefined && v !== a) e.setAttribute(ATTRS[i], v); } }
  }
  function walk(root) {
    if (!root || skipped(root.nodeType === 1 ? root : root.parentNode)) return;
    if (root.nodeType === 3) { text(root); return; }
    if (root.nodeType !== 1) return;
    attrs(root);
    for (var c = root.firstChild; c; c = c.nextSibling) { if (c.nodeType === 1 && (SKIP.test(c.nodeName) || c.hasAttribute("data-nolang"))) continue; walk(c); }
  }
  function run(nodes) { if (busy) return; busy = true; try { nodes.forEach(walk); } finally { busy = false; } }
  run([document.body]);
  if (window.MutationObserver) new MutationObserver(function (list) {
    if (busy) return; var todo = [];
    list.forEach(function (r) { if (r.type === "childList") r.addedNodes.forEach(function (n) { todo.push(n); }); else if (r.type === "characterData") todo.push(r.target); });
    if (todo.length) run(todo);
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
})();

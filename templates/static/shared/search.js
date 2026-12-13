/* VibePress site search: runs on /search/ only. It downloads /search-index.json (built by the app, see Admin > Search) and searches it in this
   browser: nothing about what you type is sent anywhere. Results are built from plain text nodes, never from HTML strings, so text found in a page
   or a PDF can never run as code. */
(function () {
  const box = document.getElementById("sq"), out = document.getElementById("sresults"), status = document.getElementById("sstatus"), more = document.getElementById("smore"), filt = document.getElementById("sfilters");
  if (!box || !out) return;
  const KINDS = { page: "Page", post: "Blog post", app: "App", pdf: "PDF" }, STEP = 20, MAXTERMS = 8;
  const T = (s, v) => (typeof window.tdsT === "function" ? window.tdsT(s, v) : v ? String(s).replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m)) : s);   // the header script translates (it knows the page language)
  let dl = "en", pageLang = "", allLangs = false, multi = false;
  let docs = null, ready = null, shown = 0, hits = [], terms = [], kind = "";
  const fold = s => String(s).toLowerCase().replace(/[\u00c0-\u024f]/g, c => c.normalize("NFD")[0]);   // lower case and no accents, one character for one character so positions still match the original text
  const word = c => !!c && /[a-z0-9\u0100-\uffff]/.test(c);
  const params = () => { const p = new URLSearchParams(location.search); return { q: (p.get("q") || "").slice(0, 200), t: p.get("t") || "", l: (p.get("lang") || "").slice(0, 20) }; };
  const prim = c => String(c || "").split("-")[0].toLowerCase();
  const parse = q => { const t = []; String(q).replace(/"([^"]+)"|(\S+)/g, (m, a, b) => { const s = fold(a || b).trim(); if (s && t.length < MAXTERMS) t.push(s); return m; }); return t; };
  const count = (hay, needle, cap) => { let n = 0, i = -1; while (n < cap && (i = hay.indexOf(needle, i + 1)) >= 0) n++; return n; };
  const dec = u => { try { return decodeURI(u); } catch (e) { return u; } };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const load = () => ready || (ready = fetch("/search-index.json", { cache: "no-cache" }).then(r => { if (!r.ok) throw new Error(r.status === 404 ? "off" : "bad"); return r.json(); }).then(j => {
    if (!j || !Array.isArray(j.docs)) throw new Error("bad");
    dl = typeof j.dl === "string" && j.dl ? j.dl : "en"; multi = j.docs.some(d => d && typeof d.l === "string" && d.l);
    docs = j.docs.filter(d => d && typeof d.u === "string" && /^\//.test(d.u) && !/^\/\//.test(d.u)).map(d => ({ u: d.u, l: typeof d.l === "string" && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/.test(d.l) ? d.l : "", t: String(d.t || ""), k: KINDS[d.k] ? d.k : "page", d: String(d.d || ""), x: String(d.x || ""), nt: !!(d.k === "pdf" && !d.h), _t: fold(d.t || ""), _d: fold(d.d || ""), _x: fold(d.x || "") }));
  }));

  const score = (doc, terms) => {
    let s = 0;
    for (const t of terms) {
      const it = doc._t.indexOf(t), id = doc._d.indexOf(t), nx = count(doc._x, t, 20);
      if (it < 0 && id < 0 && nx === 0) return 0;                 // every word must be somewhere in the page
      if (it >= 0) s += 10 + (!word(doc._t[it - 1]) && !word(doc._t[it + t.length]) ? 5 : 0) + (it === 0 ? 3 : 0);
      if (id >= 0) s += 4;
      s += nx;
    }
    if (terms.length > 1) { const all = terms.join(" "); if (doc._t.indexOf(all) >= 0) s += 8; if (doc._x.indexOf(all) >= 0) s += 6; }
    return s;
  };
  const snippet = (doc, terms) => {                                // { nodes, page } : a short piece of text around the first match, matches in <mark>
    let src = doc.x, low = doc._x, at = -1;
    for (const t of terms) { const i = low.indexOf(t); if (i >= 0 && (at < 0 || i < at)) at = i; }
    if (at < 0) { src = doc.d; low = doc._d; for (const t of terms) { const i = low.indexOf(t); if (i >= 0 && (at < 0 || i < at)) at = i; } }
    if (at < 0) return { nodes: [document.createTextNode((doc.d || doc.x).replace(/\f/g, " ").slice(0, 180))], page: 0 };
    const page = doc.k === "pdf" && src === doc.x ? doc.x.slice(0, at).split("\f").length : 0;
    let a = Math.max(0, at - 70), b = Math.min(src.length, at + 150);
    if (a > 0) { const j = src.indexOf(" ", a); if (j >= 0 && j < at) a = j + 1; }
    if (b < src.length) { const j = src.lastIndexOf(" ", b); if (j > at) b = j; }
    const text = src.slice(a, b), fl = low.slice(a, b), nodes = [];
    if (a > 0) nodes.push(document.createTextNode("\u2026 "));
    let pos = 0;
    while (pos < text.length) {
      let best = -1, len = 0;
      for (const t of terms) { const i = fl.indexOf(t, pos); if (i >= 0 && (best < 0 || i < best || (i === best && t.length > len))) { best = i; len = t.length; } }
      if (best < 0) { nodes.push(document.createTextNode(text.slice(pos).replace(/\f/g, " "))); break; }
      if (best > pos) nodes.push(document.createTextNode(text.slice(pos, best).replace(/\f/g, " ")));
      nodes.push(el("mark", "", text.slice(best, best + len).replace(/\f/g, " "))); pos = best + len;
    }
    if (b < src.length) nodes.push(document.createTextNode(" \u2026"));
    return { nodes, page };
  };
  const row = d => {
    const sn = snippet(d, terms), li = el("li", "sr-item"), a = el("a", "sr-title", d.t || d.u);
    if (d.l) { li.lang = d.l; }
    a.href = d.u + (sn.page > 1 ? "#page=" + sn.page : "");
    const meta = el("p", "sr-meta"); meta.appendChild(el("span", "sr-kind", T(KINDS[d.k]) + (sn.page ? ", " + T("Page").toLowerCase() + " " + sn.page : ""))); meta.appendChild(el("span", "sr-url", dec(d.u).replace(/^\//, "") || T("Home")));
    li.appendChild(a); li.appendChild(meta);
    const p = el("p", "sr-snip"); sn.nodes.forEach(n => p.appendChild(n)); if (d.nt && !p.textContent.trim()) p.textContent = T("No readable text in this PDF; found by its title."); li.appendChild(p);
    return li;
  };
  const showMore = () => { hits.slice(shown, shown + STEP).forEach(h => out.appendChild(row(h.d))); shown = Math.min(hits.length, shown + STEP); more.hidden = shown >= hits.length; };
  const chips = (all, q) => {
    filt.textContent = ""; const by = { "": all.length }; all.forEach(h => by[h.d.k] = (by[h.d.k] || 0) + 1);
    const kinds = Object.keys(by).filter(k => k);
    if (kinds.length < 2 && !(multi && pageLang)) { filt.hidden = true; return; }
    filt.hidden = false;
    [""].concat(kinds).forEach(k => { const b = el("button", "sr-chip" + (k === kind ? " on" : ""), (k ? T({ page: "Pages", post: "Blog posts", app: "Apps", pdf: "PDFs" }[k]) : T("All")) + " (" + by[k] + ")"); b.type = "button"; b.setAttribute("aria-pressed", k === kind ? "true" : "false");
      b.addEventListener("click", () => { kind = k; const u = new URL(location.href); if (k) u.searchParams.set("t", k); else u.searchParams.delete("t"); history.replaceState(null, "", u); run(q, true); }); filt.appendChild(b); });
    if (multi && pageLang) {                                    // the language chip: only this page's language (the default) or every language
      const lb = el("button", "sr-chip" + (allLangs ? " on" : ""), allLangs ? T("Only this language") : T("All languages")); lb.type = "button";
      lb.addEventListener("click", () => { allLangs = !allLangs; const u = new URL(location.href); if (allLangs) u.searchParams.set("lang", "all"); else u.searchParams.set("lang", pageLang); history.replaceState(null, "", u); run(q, true); }); filt.appendChild(lb);
    }
  };
  const run = (q, keepKind) => {
    out.textContent = ""; more.hidden = true; shown = 0; terms = parse(q);
    if (!terms.length) { status.textContent = T("Type a word or two above. Use quotes to find an exact phrase."); filt.hidden = true; return; }
    const inLang = d => allLangs || !pageLang || prim(d.l || dl) === prim(pageLang);              // search follows the language of the page the visitor came from
    const all = docs.filter(inLang).map(d => ({ d, s: score(d, terms) })).filter(h => h.s > 0).sort((a, b) => b.s - a.s || a.d.t.localeCompare(b.d.t));
    chips(all, q);
    hits = kind ? all.filter(h => h.d.k === kind) : all;
    status.textContent = hits.length ? T(hits.length === 1 ? "{n} result" : "{n} results", { n: hits.length }) + " \u201c" + q + "\u201d" : T("Nothing found. Try fewer or different words.") + " \u201c" + q + "\u201d";
    if (hits.length) showMore();
    document.title = "Search: " + q + " | " + document.title.replace(/^Search(: .*?)? \| /, "");
  };
  const go = () => {
    const p = params(); box.value = p.q; kind = KINDS[p.t] ? p.t : "";
    pageLang = p.l && p.l !== "all" ? p.l : ""; allLangs = p.l === "all";
    if (!p.q.trim()) { status.textContent = T("Type a word or two above. Use quotes to find an exact phrase."); load().catch(fail); return; }
    status.textContent = "Searching\u2026";
    load().then(() => run(p.q)).catch(fail);
  };
  const fail = e => { filt.hidden = true; status.textContent = e && e.message === "off" ? "Search is not switched on for this site." : "Search is not ready yet. Please try again in a minute."; };
  more.addEventListener("click", showMore);
  window.addEventListener("popstate", go);
  go();
})();

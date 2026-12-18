/* Revision history: the safety net behind Save.
   Every time a post or a page is saved with different text, the PREVIOUS title and text are pushed onto a short list kept inside the same
   record (a post's own JSON file, or the page's entry in data/pages.json). The list is newest first and capped (see limits()). Restoring a
   version is a normal save: the text being replaced goes onto the list first, so a restore can be undone too. Deleting an item deletes its
   record, and so its history. Backups copy the data folder, so history is inside every backup.
   The same functions work for any kind of text item. Kinds and what they remember:
     post  title, body            (blog post, Markdown)
     page  title, content, kind   (page, HTML; "kind" says whether the text is HTML or old Markdown)
     block title, body, format    (reusable block, see blocks.js; "format" says Markdown or HTML)
     css   text                   (a stylesheet file; no admin screen uses it in 0.8.6, the engine and its tests are ready for one)
   Nothing here reads or writes a file: callers own the storage. */
const crypto = require("crypto");

const FIELDS = { post: ["title", "body"], page: ["title", "content", "kind"], block: ["title", "body", "format"], css: ["text"] };
const SHOWN = { post: ["title", "body"], page: ["title", "content"], block: ["title", "body"], css: ["text"] };        // the fields the diff view compares
const LABEL = { title: "Title", body: "Text", content: "Page HTML", text: "Stylesheet" };
/* 0.28.0: the search and sharing fields (and, for posts, featured, series and the contents-list choice) are remembered too. They are kept as text under the
   same names, with meta: "1" saying "this version knows about them": a version made before 0.28.0 has no meta, and restoring it leaves these fields as they are. */
const EXTRA = { post: ["seoTitle", "seoDesc", "ogImage", "canonical", "noindex", "featured", "series", "seriesOrder", "toc"], page: ["seoTitle", "seoDesc", "ogImage", "canonical", "noindex"] };
const EXTRA_LABEL = { seoTitle: "Search title", seoDesc: "Search description", ogImage: "Sharing picture", canonical: "Canonical address", noindex: "Hidden from search engines", featured: "Featured", series: "Series", seriesOrder: "Part number", toc: "Contents list" };
const asText = (f, v) => f === "toc" ? (v === true ? "on" : v === false ? "off" : "") : f === "noindex" || f === "featured" ? (v === true ? "1" : "") : f === "seriesOrder" ? (Number.isInteger(v) ? String(v) : "") : (typeof v === "string" ? v : v === undefined || v === null ? "" : String(v));
const fromText = (f, s) => f === "toc" ? (s === "on" ? true : s === "off" ? false : undefined) : f === "noindex" || f === "featured" ? (s === "1" ? true : undefined) : f === "seriesOrder" ? (/^\d{1,3}$/.test(s) ? parseInt(s, 10) : undefined) : (s || undefined);
const isEntry = x => !!x && typeof x.at === "string" && /^[0-9a-f]{8}$/.test(String(x.id));

const DEFAULT_KEEP = 20, DEFAULT_KB = 2048;
// How many versions, and how much text, one item may keep. Environment settings are clamped so a typo cannot switch the net off or fill the disk.
const limits = () => {
  const k = parseInt(process.env.VP_HISTORY_KEEP, 10), kb = parseInt(process.env.VP_HISTORY_MAX_KB, 10);
  return { keep: k >= 1 && k <= 100 ? k : DEFAULT_KEEP, bytes: (kb >= 64 && kb <= 65536 ? kb : DEFAULT_KB) * 1024 };
};

const text = v => (typeof v === "string" ? v : v === undefined || v === null ? "" : String(v));
const snap = (kind, rec) => {                                                     // a version's content: from a stored version (strings) or from a record (typed values)
  const o = {}; for (const f of FIELDS[kind]) o[f] = text(rec && rec[f]);
  const ex = EXTRA[kind], entry = isEntry(rec);
  if (ex && (!entry || (rec && rec.meta === "1"))) { o.meta = "1"; for (const f of ex) o[f] = entry ? text(rec[f]) : asText(f, rec && rec[f]); }
  return o;
};
const sizeOf = (kind, e) => Object.keys(e).filter(k => k !== "id" && k !== "at" && k !== "meta").reduce((n, k) => n + Buffer.byteLength(text(e[k])), 0);
const same = (kind, a, b) => { const x = snap(kind, a), y = snap(kind, b); return Object.keys(x).every(k => k === "meta" || !(k in y) || x[k] === y[k]); };   // an old version (no meta) is compared on title and text only
const wellFormed = (kind, e) => !!e && typeof e === "object" && /^[0-9a-f]{8}$/.test(String(e.id)) && typeof e.at === "string" && FIELDS[kind].concat(EXTRA[kind] || []).every(f => e[f] === undefined || typeof e[f] === "string") && (e.meta === undefined || e.meta === "1");

// A list read from a file is never trusted: only well-formed, distinct entries survive, oldest ones beyond the caps are dropped.
const clean = (kind, list, lim = limits()) => {
  const seen = new Set(), out = [];
  for (const e of Array.isArray(list) ? list : []) { if (!wellFormed(kind, e) || seen.has(e.id)) continue; seen.add(e.id); out.push(Object.assign({ id: e.id, at: e.at }, snap(kind, e))); }
  return trim(kind, out, lim);
};
// Newest first. Drops the oldest until the count and the size fit. The newest version is always kept, even if it alone is over the size budget
// (so the last undo exists for the largest allowed post or page); everything older has to fit.
const trim = (kind, list, lim = limits()) => {
  const out = list.slice(0, lim.keep); let total = out.reduce((n, e) => n + sizeOf(kind, e), 0);
  while (out.length > 1 && total > lim.bytes) total -= sizeOf(kind, out.pop());
  return out;
};
// record(kind, history, prev, next): the new list to store with `next`, which replaces `prev`. If nothing the history remembers changed, or this exact
// text is already the newest version, the list comes back as it was. With no `prev` (a brand new item) there is nothing to remember yet.
const record = (kind, history, prev, next, now = Date.now(), lim = limits()) => {
  const base = clean(kind, history, lim);
  if (!prev || same(kind, prev, next)) return base;
  const s = snap(kind, prev); if (base[0] && same(kind, base[0], prev)) return base;
  return trim(kind, [Object.assign({ id: crypto.randomBytes(4).toString("hex"), at: new Date(now).toISOString() }, s)].concat(base), lim);
};
const find = (kind, history, id) => clean(kind, history).find(e => e.id === String(id)) || null;
const fieldsOf = (kind, entry) => { const o = {}; for (const f of FIELDS[kind]) o[f] = text(entry && entry[f]); return o; };   // what a restore copies back (never the address, status or schedule)
/* The extra fields of a stored version as real values (true, a number, text), or null for a version made before 0.28.0 (a restore then leaves them alone). */
const extrasOf = (kind, entry) => { if (!EXTRA[kind] || !entry || entry.meta !== "1") return null; const o = {}; for (const f of EXTRA[kind]) { const v = fromText(f, text(entry[f])); if (v !== undefined) o[f] = v; } return o; };
const detailLines = (kind, src) => { const entry = isEntry(src); if (!EXTRA[kind] || (entry && src.meta !== "1")) return null; return EXTRA[kind].map(f => (entry ? text(src[f]) : asText(f, src[f]))).map((v, i) => v ? EXTRA_LABEL[EXTRA[kind][i]] + ": " + v : "").filter(Boolean).join("\n"); };

/* ---------- a plain line diff (old -> new) ---------- */
const lines = s => text(s).replace(/\r\n?/g, "\n").split("\n");
const MAX_CELLS = 4e6;
function lineDiff(a, b) {
  const A = lines(a), B = lines(b), ops = []; let s = 0;
  while (s < A.length && s < B.length && A[s] === B[s]) s++;
  let ea = A.length, eb = B.length;
  while (ea > s && eb > s && A[ea - 1] === B[eb - 1]) { ea--; eb--; }
  for (let i = 0; i < s; i++) ops.push({ t: "=", s: A[i] });
  const m = ea - s, n = eb - s; let coarse = false;
  if (m === 0) for (let j = s; j < eb; j++) ops.push({ t: "+", s: B[j] });
  else if (n === 0) for (let i = s; i < ea; i++) ops.push({ t: "-", s: A[i] });
  else if (m * n > MAX_CELLS) { coarse = true; for (let i = s; i < ea; i++) ops.push({ t: "-", s: A[i] }); for (let j = s; j < eb; j++) ops.push({ t: "+", s: B[j] }); }
  else {
    const w = n + 1, L = new Uint32Array((m + 1) * w);                              // L[i][j] = longest common run of A[s+i..] and B[s+j..]
    for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) L[i * w + j] = A[s + i] === B[s + j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < m && j < n) {
      if (A[s + i] === B[s + j]) { ops.push({ t: "=", s: A[s + i] }); i++; j++; }
      else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) ops.push({ t: "-", s: A[s + i++] });
      else ops.push({ t: "+", s: B[s + j++] });
    }
    while (i < m) ops.push({ t: "-", s: A[s + i++] });
    while (j < n) ops.push({ t: "+", s: B[s + j++] });
  }
  for (let i = ea; i < A.length; i++) ops.push({ t: "=", s: A[i] });
  return { ops, coarse, added: ops.filter(o => o.t === "+").length, removed: ops.filter(o => o.t === "-").length };
}

/* ---------- admin screens shared by Blog and Pages ---------- */
const STYLE = `<style>.hx{width:100%;border-collapse:collapse;margin:1rem 0}.hx th,.hx td{padding:.5rem .6rem;border-bottom:1px solid var(--line);text-align:left;vertical-align:middle}
.hd{font:.85rem/1.45 ui-monospace,Menlo,Consolas,monospace;border:1px solid var(--line);border-radius:.6rem;overflow:auto;margin:.4rem 0 1.2rem}
.hd div{white-space:pre-wrap;word-break:break-word;padding:.05rem .6rem}.hd .a{background:color-mix(in srgb,var(--green) 22%,transparent)}.hd .r{background:color-mix(in srgb,var(--red) 22%,transparent)}
.hd .g{color:var(--muted);font-style:italic}.hv{white-space:pre-wrap;word-break:break-word;border:1px solid var(--line);border-radius:.6rem;padding:.6rem;max-height:30rem;overflow:auto;font:.85rem/1.45 ui-monospace,Menlo,Consolas,monospace}</style>`;
const when = iso => { const d = new Date(iso); return isNaN(d) ? "unknown time" : d.toISOString().slice(0, 16).replace("T", " ") + " UTC"; };
const kb = n => n < 1024 ? n + " bytes" : n < 1048576 ? (n / 1024).toFixed(1).replace(/\.0$/, "") + " KB" : (n / 1048576).toFixed(1).replace(/\.0$/, "") + " MB";
const capText = (lim = limits()) => `the newest ${lim.keep} versions, and no more than about ${kb(lim.bytes)} of older text, per item (the newest earlier version is always kept)`;

module.exports = Object.assign({ EXTRA, FIELDS, SHOWN, LABEL, extrasOf, detailLines, DEFAULT_KEEP, DEFAULT_KB, limits, snap, sizeOf, same, clean, trim, record, find, fieldsOf, lineDiff, capText, when, kb, STYLE }, {
  // diffHtml(esc, oldText, newText): coloured lines with 3 lines of context around each change and a note for each hidden run
  diffHtml(esc, a, b, ctx = 3) {
    const d = lineDiff(a, b), ops = d.ops, keep = new Array(ops.length).fill(false);
    ops.forEach((o, i) => { if (o.t !== "=") for (let k = Math.max(0, i - ctx); k <= Math.min(ops.length - 1, i + ctx); k++) keep[k] = true; });
    if (!d.added && !d.removed) return { html: '<p class="meta">No differences.</p>', added: 0, removed: 0, coarse: false };
    let h = '<div class="hd">', hidden = 0;
    const flush = () => { if (hidden) { h += `<div class="g">&hellip; ${hidden} unchanged line${hidden === 1 ? "" : "s"} &hellip;</div>`; hidden = 0; } };
    ops.forEach((o, i) => { if (!keep[i]) { hidden++; return; } flush(); h += `<div class="${o.t === "+" ? "a" : o.t === "-" ? "r" : ""}">${o.t === "=" ? "&nbsp;&nbsp;" : o.t + " "}${esc(o.s)}</div>`; });
    flush(); h += "</div>";
    return { html: h, added: d.added, removed: d.removed, coarse: d.coarse };
  },

  /* screens({ page, h1, esc, hidden }) -> { list(req, o), compare(req, o) }
     o = { kind, name (what it is called: "post"), title, back: { href, label }, base (history address of this item), restore (POST address), idField, idValue, versions, current, msg } */
  screens({ page, h1, esc, hidden }) {
    const list = (req, o) => {
      const lim = limits(), rows = o.versions.map((e, i) => `<tr><td>${esc(when(e.at))}</td><td>${esc(e.title || "(no title)")}</td><td>${esc(kb(sizeOf(o.kind, e)))}</td>
<td><a href="${esc(o.base)}/${esc(e.id)}">Compare</a></td><td><form class="inline" method="post" action="${esc(o.restore)}">${hidden(req)}<input type="hidden" name="${esc(o.idField)}" value="${esc(o.idValue)}"><input type="hidden" name="vid" value="${esc(e.id)}"><button>Restore</button></form></td></tr>`).join("");
      return page("History", `${h1("History")}${o.msg ? `<p class="note">${esc(o.msg)}</p>` : ""}<p><strong>${esc(o.title)}</strong> <span class="meta">${o.versions.length} earlier version${o.versions.length === 1 ? "" : "s"} kept</span></p>
${o.versions.length ? `<table class="hx"><thead><tr><th>Saved over on</th><th>Title then</th><th>Size</th><th></th><th></th></tr></thead><tbody>${rows}</tbody></table>` : `<p>No earlier versions yet. Each time you save a change, the text it replaces is kept here.</p>`}
<p class="meta">Restoring puts that version's title and text back (and, for a version saved since 0.28.0, its search and sharing details, series and featured choice) and saves the text it replaces as a new version, so a restore can be undone. ${esc(o.keepNote || "It does not change the web address, the status or the publish time.")} VibePress keeps ${esc(capText(lim))}. These versions are included in backups and are deleted together with the ${esc(o.name)}. <a href="${esc(o.back.href)}">&larr; ${esc(o.back.label)}</a></p>`, { head: STYLE });
    };
    const compare = (req, o) => {
      const e = o.entry, cur = o.current, full = o.full, shown = SHOWN[o.kind];
      let body = "", changed = 0;
      for (const f of shown) {
        const old = text(e[f]), now = text(cur[f]), d = old === now ? null : module.exports.diffHtml(esc, old, now); if (d) changed++;
        body += `<h3>${esc(LABEL[f] || f)}</h3>` + (full ? `<div class="hv">${esc(old)}</div>` : d ? `<p class="meta">${d.removed} line${d.removed === 1 ? "" : "s"} only in this old version, ${d.added} line${d.added === 1 ? "" : "s"} only in the current text.${d.coarse ? " The text is too different to compare line by line, so all of the old lines are shown, then all of the current lines." : ""}</p>${d.html}` : '<p class="meta">Same as now.</p>');
      }
      const dOld = detailLines(o.kind, e), dNow = dOld === null ? null : detailLines(o.kind, cur);                   // search and sharing fields, series and so on (versions made before 0.28.0 have none)
      if (dOld !== null && (dOld !== dNow || full)) { changed += dOld !== dNow ? 1 : 0; const d = dOld === dNow ? null : module.exports.diffHtml(esc, dOld, dNow);
        body += `<h3>Search, sharing and other details</h3>` + (full ? `<div class="hv">${esc(dOld || "(none set)")}</div>` : d ? d.html : ""); }
      return page("Compare versions", `${h1("Compare versions")}<p><strong>${esc(o.title)}</strong> <span class="meta">version saved over on ${esc(when(e.at))}</span></p>
<p class="meta">${full ? "The full text of this old version." : '<span style="background:color-mix(in srgb,var(--red) 22%,transparent);padding:0 .3rem">Red</span> is in this old version only: restoring brings it back. <span style="background:color-mix(in srgb,var(--green) 22%,transparent);padding:0 .3rem">Green</span> is in the current text only: restoring takes it out.'}</p>
${body}${!full && !changed ? '<p class="note">This version has the same title and text as the current one.</p>' : ""}
<form class="inline" method="post" action="${esc(o.restore)}">${hidden(req)}<input type="hidden" name="${esc(o.idField)}" value="${esc(o.idValue)}"><input type="hidden" name="vid" value="${esc(e.id)}"><button>Restore this version</button></form>
<a href="${esc(o.base)}${full ? "/" + esc(e.id) : ""}">${full ? "Show the differences" : "Back to the list"}</a>${full ? "" : ` &middot; <a href="${esc(o.base)}/${esc(e.id)}?full=1">Show the full old text</a>`}
<p class="meta">Restoring saves the current text as a new version first, so you can come back to it.</p>`, { head: STYLE });
    };
    return { list, compare };
  }
});

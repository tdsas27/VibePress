/* WordPress export (WXR) reader. No library, no network.
   - The file is read in chunks and one <item> at a time, so a very large export never has to fit in memory.
   - CDATA sections and comments are skipped properly, so a post that quotes "</item>" cannot cut an item short.
   - XML entities are NOT supported: a file that declares any (<!ENTITY) is refused, so "billion laughs" and external-entity tricks cannot happen.
     Only the five built-in entities and numeric references (&#8217;) are decoded. Nothing is ever fetched while reading. */
const fs = require("fs"), { StringDecoder } = require("string_decoder");

const MAX_ITEM = 32 * 1048576, MAX_HEADER = 64 * 1048576, MAX_DEPTH = 40;
const KEEP_META = new Set(["_thumbnail_id", "_yoast_wpseo_metadesc", "_wp_attachment_image_alt", "_wp_attached_file"]);
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

const decodeText = s => s.indexOf("&") < 0 ? s : s.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e) => {
  if (e[0] === "#") {
    const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    if (!(n > 0 && n <= 0x10ffff) || (n >= 0xd800 && n <= 0xdfff) || (n < 32 && n !== 9 && n !== 10 && n !== 13)) return "";
    return String.fromCodePoint(n);
  }
  const v = NAMED[e]; return v === undefined ? m : v;
});

// Where a CDATA section, comment or processing instruction that starts at i ends. i itself when none starts there, -1 when it is not finished yet.
function skipSpecial(s, i) {
  if (s.startsWith("<![CDATA[", i)) { const e = s.indexOf("]]>", i + 9); return e < 0 ? -1 : e + 3; }
  if (s.startsWith("<!--", i)) { const e = s.indexOf("-->", i + 4); return e < 0 ? -1 : e + 3; }
  if (s.startsWith("<?", i)) { const e = s.indexOf("?>", i + 2); return e < 0 ? -1 : e + 2; }
  return i;
}
const isItemTag = (s, i, closing) => { const t = closing ? "</item" : "<item", c = s[i + t.length]; return s.startsWith(t, i) && c !== undefined && /[\s>]/.test(c); };

// Find the next complete <item>...</item> at or after `from`. -> { start, end } | { need: indexToKeepFrom } | { none: true }
function scan(s, from) {
  let i = from, start = -1;
  for (;;) {
    i = s.indexOf("<", i); if (i < 0) return { need: s.length };
    const k = skipSpecial(s, i); if (k < 0) return { need: i };
    if (k > i) { i = k; continue; }
    if (s.startsWith("<item", i)) { if (s.length < i + 6) return { need: i }; if (isItemTag(s, i, false)) { start = i; break; } }
    i++;
  }
  let j = start + 5;
  for (;;) {
    j = s.indexOf("<", j); if (j < 0) return { need: start };
    const k = skipSpecial(s, j); if (k < 0) return { need: start };
    if (k > j) { j = k; continue; }
    if (s.startsWith("</item", j)) { if (s.length < j + 7) return { need: start }; if (isItemTag(s, j, true)) { const e = s.indexOf(">", j); return e < 0 ? { need: start } : { start, end: e + 1 }; } }
    j++;
  }
}

// A small, forgiving XML reader for ONE item or for the header. Returns a node { name, attrs, text, children }.
function parseNodes(s) {
  const root = { name: "#root", attrs: {}, children: [], text: "" }, stack = [root], n = s.length;
  let i = 0;
  while (i < n) {
    const cur = stack[stack.length - 1], lt = s.indexOf("<", i);
    if (lt < 0) { cur.text += decodeText(s.slice(i)); break; }
    if (lt > i) cur.text += decodeText(s.slice(i, lt));
    if (s.startsWith("<![CDATA[", lt)) { const e = s.indexOf("]]>", lt + 9), end = e < 0 ? n : e; cur.text += s.slice(lt + 9, end); i = e < 0 ? n : e + 3; continue; }
    if (s.startsWith("<!--", lt)) { const e = s.indexOf("-->", lt + 4); i = e < 0 ? n : e + 3; continue; }
    if (s.startsWith("<?", lt)) { const e = s.indexOf("?>", lt + 2); i = e < 0 ? n : e + 2; continue; }
    if (s.startsWith("<!", lt)) { const e = s.indexOf(">", lt); i = e < 0 ? n : e + 1; continue; }
    if (s[lt + 1] === "/") {
      const e = s.indexOf(">", lt), name = s.slice(lt + 2, e < 0 ? n : e).trim();
      if (stack.length > 1 && cur.name === name) stack.pop(); else { const k = stack.map(x => x.name).lastIndexOf(name); if (k > 0) stack.length = k; }
      i = e < 0 ? n : e + 1; continue;
    }
    let j = lt + 1, q = "";
    for (; j < n; j++) { const c = s[j]; if (q) { if (c === q) q = ""; } else if (c === '"' || c === "'") q = c; else if (c === ">") break; }
    const raw = s.slice(lt + 1, j), self = raw.endsWith("/"), body = self ? raw.slice(0, -1) : raw, m = /^([^\s/>]+)([\s\S]*)$/.exec(body);
    const node = { name: m ? m[1] : "", attrs: {}, children: [], text: "" };
    if (m) { const re = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g; let a; while ((a = re.exec(m[2]))) node.attrs[a[1]] = decodeText(a[2] !== undefined ? a[2] : a[3]); }
    cur.children.push(node);
    if (!self) { if (stack.length >= MAX_DEPTH) throw new Error("The file is nested too deeply to be a WordPress export."); stack.push(node); }
    i = j + 1;
  }
  return root;
}
const kid = (node, name) => node.children.find(c => c.name === name);
const txt = (node, name) => { const c = kid(node, name); return c ? c.text.trim() : ""; };

// The part of the file before the first <item>: site name and address, and the lists of categories and tags.
function parseHeader(text) {
  if (/<!ENTITY/i.test(text)) throw new Error("This file declares XML entities, which VibePress does not accept. A WordPress export never needs them.");
  const c = text.search(/<channel[\s>]/);
  if (c < 0) throw new Error("This does not look like a WordPress export: there is no <channel> in it.");
  const root = parseNodes(text.slice(text.indexOf(">", c) + 1)), terms = { categories: [], tags: [], other: [] };
  for (const n of root.children) {
    if (n.name === "wp:category") terms.categories.push({ slug: txt(n, "wp:category_nicename"), name: txt(n, "wp:cat_name"), parent: txt(n, "wp:category_parent") });
    else if (n.name === "wp:tag") terms.tags.push({ slug: txt(n, "wp:tag_slug"), name: txt(n, "wp:tag_name") });
    else if (n.name === "wp:term") terms.other.push({ taxonomy: txt(n, "wp:term_taxonomy"), slug: txt(n, "wp:term_slug"), name: txt(n, "wp:term_name") });
  }
  const authors = root.children.filter(n => n.name === "wp:author").map(n => txt(n, "wp:author_display_name") || txt(n, "wp:author_login")).filter(Boolean);
  const h = { title: txt(root, "title"), link: txt(root, "link"), description: txt(root, "description"), wxr: txt(root, "wp:wxr_version"), baseSite: txt(root, "wp:base_site_url"), baseBlog: txt(root, "wp:base_blog_url"), terms, authors };
  if (!h.wxr && !h.baseSite && !h.baseBlog) throw new Error("This does not look like a WordPress export: it has no WordPress version or site address (wp:wxr_version, wp:base_site_url).");
  return h;
}

const num = v => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : 0; };
// One <item> as plain data. Only what the importer needs is kept.
function toItem(node) {
  const meta = {}; let comments = 0;
  const terms = [];
  for (const c of node.children) {
    if (c.name === "wp:postmeta") { const k = txt(c, "wp:meta_key"); if (KEEP_META.has(k)) meta[k] = txt(c, "wp:meta_value"); }
    else if (c.name === "wp:comment") { if (txt(c, "wp:comment_approved") === "1") comments++; }
    else if (c.name === "category") terms.push({ d: c.attrs.domain || "category", n: c.attrs.nicename || "", t: c.text.trim() });
  }
  const g = n => { const c = kid(node, n); return c ? c.text : ""; };
  return { id: num(g("wp:post_id")), type: g("wp:post_type").trim(), status: g("wp:status").trim(), title: g("title").trim(), link: g("link").trim(), slug: g("wp:post_name").trim(), guid: g("guid").trim(),
    date: g("wp:post_date").trim(), dateGmt: g("wp:post_date_gmt").trim(), pubDate: g("pubDate").trim(), modifiedGmt: g("wp:post_modified_gmt").trim(), password: g("wp:post_password"), parent: num(g("wp:post_parent")),
    content: g("content:encoded"), excerpt: g("excerpt:encoded"), creator: g("dc:creator").trim(), terms, thumb: num(meta._thumbnail_id), desc: meta._yoast_wpseo_metadesc || "", alt: meta._wp_attachment_image_alt || "",
    file: meta._wp_attached_file || "", attachmentUrl: g("wp:attachment_url").trim(), comments };
}

/* parseFile(file, { onHeader(h), onItem(item), onProgress(bytes), shouldStop() }) -> { items, bytes }
   onHeader and onItem may be async; the file is not read further until they finish. */
async function parseFile(file, o) {
  const dec = new StringDecoder("utf8"), size = fs.statSync(file).size;
  let buf = "", headerDone = false, items = 0, bytes = 0;
  const drain = async eof => {
    for (;;) {
      if (o.shouldStop && o.shouldStop()) throw Object.assign(new Error("stopped"), { stopped: true });
      if (!headerDone) {
        const r = scan(buf, 0);
        if (r.start !== undefined) { const h = parseHeader(buf.slice(0, r.start)); headerDone = true; if (o.onHeader) await o.onHeader(h); }
        else if (eof) { const h = parseHeader(buf); headerDone = true; if (o.onHeader) await o.onHeader(h); buf = ""; return; }
        else { if (buf.length > MAX_HEADER) throw new Error("The start of this file is larger than " + MAX_HEADER / 1048576 + " MB without any posts in it, so it is not a WordPress export."); return; }
        continue;
      }
      const r = scan(buf, 0);
      if (r.start === undefined) {
        if (r.need !== undefined && r.need < buf.length) buf = buf.slice(r.need);
        else if (r.need !== undefined && r.need >= buf.length) buf = buf.slice(Math.max(0, buf.length - 16));
        if (!eof && buf.length > MAX_ITEM) throw new Error("One entry in this export is larger than " + MAX_ITEM / 1048576 + " MB. Export it separately or remove the huge embedded file.");
        return;
      }
      const xml = buf.slice(r.start, r.end); buf = buf.slice(r.end);
      items++; if (o.onItem) await o.onItem(toItem(parseNodes(xml).children[0] || { children: [], attrs: {}, text: "" }));
    }
  };
  for await (const data of fs.createReadStream(file, { highWaterMark: o.chunk || 1048576 })) {
    bytes += data.length; buf += dec.write(data);
    if (o.onProgress) o.onProgress(bytes, size);
    await drain(false);
  }
  buf += dec.end(); await drain(true);
  if (!headerDone) throw new Error("This does not look like a WordPress export.");
  return { items, bytes };
}

module.exports = { parseFile, parseHeader, parseNodes, toItem, decodeText, scan, MAX_ITEM };
